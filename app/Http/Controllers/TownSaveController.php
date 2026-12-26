<?php

namespace App\Http\Controllers;

use App\Models\Building;
use App\Models\Tile;
use App\Models\Town;
use App\Support\Goals;
use App\Support\Land;
use App\Support\Research;
use App\Support\SaveCeilings;
use App\Support\SaveSpend;
use App\Support\TownState;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Synchronous autosave. The client sim owns the tick; this just persists
 * whatever state it has reached. No queue, no broadcast.
 */
class TownSaveController extends Controller
{
    public function __invoke(Request $request, Town $town)
    {
        abort_unless($town->user_id === $request->user()->id, 403);

        // A fallen town is final. Decided before validation: the answer depends
        // on nothing in the payload but the flag, and a stale version must not
        // turn the repeat below into a 409.
        if ($town->fallen_at) {
            return $this->fallenResponse($request, $town);
        }

        $placeables = collect(config('sultanate.placeables'));
        $buildingTypes = $placeables->pluck('building')->filter()->values()->all();

        $data = $request->validate([
            'treasury' => 'required|integer|between:-2147483648,2147483647',
            'population' => 'required|integer|between:0,4294967295',
            'order_level' => 'required|integer|between:0,100',
            'tick_count' => 'required|integer|between:0,4294967295',

            // The highest population the client has seen this session. Held in
            // memory only, so a peak reached and lost between two autosaves
            // would otherwise never be recorded. Untrusted: clamped below with
            // the same ceiling as `population`. `sometimes` so a tab loaded
            // before this shipped keeps saving.
            'peak_population' => 'sometimes|integer|between:0,4294967295',

            // Only non-empty tiles are sent; an absent tile means "cleared".
            'tiles' => 'present|array|max:'.($town->grid_w * $town->grid_h),
            'tiles.*.x' => 'required|integer|min:0|lt:'.$town->grid_w,
            'tiles.*.y' => 'required|integer|min:0|lt:'.$town->grid_h,
            'tiles.*.type' => ['required', Rule::in(['road', 'residential', 'service', 'water'])],
            'tiles.*.connected_to_water' => 'required|boolean',
            'tiles.*.building' => ['nullable', Rule::in($buildingTypes)],

            // `sometimes`, not `required`: a client loaded before decay shipped
            // is still mid-session and must keep saving rather than start 422ing.
            'tiles.*.decay' => 'sometimes|nullable|integer|between:0,255',

            // Same transitional looseness, same reason — both shipped after
            // there were live sessions to break.
            // ponytail: make both `required` once no pre-v2 clients can be open.
            'tiles.*.connected_to_road' => 'sometimes|nullable|boolean',
            'tiles.*.size' => ['sometimes', 'nullable', Rule::in(array_keys(config('sultanate.sizes')))],
            // `sometimes`: a tab loaded before levels shipped sends none, and
            // its rows are stored at level 1.
            'tiles.*.level' => 'sometimes|integer|between:1,'.max(array_keys(config('sultanate.levels'))),

            // `sometimes` for the same reason as decay: a tab loaded before
            // versioning shipped keeps saving unguarded rather than losing the
            // player's session outright.
            // ponytail: drop the `sometimes` — make it required — once no
            // pre-versioning clients can still be open.
            'save_version' => 'sometimes|integer|min:0',

            // The client's claim that the town has fallen. Only a claim: the
            // server decides below, from the clamped figures, and ignores it
            // silently otherwise (a 4xx here would be fatal to the client).
            'fallen' => 'sometimes|boolean',
        ]);

        // Dedupe by coordinate so a malformed payload cannot violate the
        // one-building-per-tile constraint halfway through the insert.
        $tiles = collect($data['tiles'])->keyBy(fn ($t) => $t['x'].':'.$t['y']);

        foreach ($tiles as $key => $t) {
            if (! empty($t['building']) && $t['type'] !== 'service') {
                throw ValidationException::withMessages([
                    'tiles' => "Tile {$key} carries a building but is not a service tile.",
                ]);
            }
        }

        // Deliberately not validated: a rule could only turn a bad `state` into
        // a 422, which is fatal to the client. TownState drops what it does not
        // allow, and anything that is not an array leaves the stored one alone.
        $state = $request->input('state');
        // Ids of the goal rewards already in the posted treasury. Unvalidated
        // for the same reason; Goals::claim ignores what is not pending.
        $claimed = $request->input('claimed');
        // Ids of the land blocks asked for; the client names the one block it is
        // waiting on until a reply answers. Unvalidated too; Land::buy skips
        // what the town cannot have. The posted treasury still holds the price
        // of a block the client has had no answer for.
        $buy = $request->input('buy');
        // The id of the research project asked for, waiting like a block: the
        // posted treasury still holds its price. Unvalidated; Research::advance
        // starts only what the town can start.
        $ask = $request->input('research');

        $conflict = null;
        $fallenMeanwhile = null;
        $reply = null;

        DB::transaction(function () use ($town, $data, $tiles, $placeables, $state, $claimed, $buy, $ask, &$conflict, &$fallenMeanwhile, &$reply) {
            // Lock the row first. Checking the version outside the transaction
            // would let two simultaneous saves both read the same value, both
            // pass, and both write.
            $current = Town::whereKey($town->getKey())->lockForUpdate()->first();

            // Another tab may have felled the town between the unlocked check
            // above and this lock. Same rule, on the row that is now ours.
            if ($current->fallen_at) {
                $fallenMeanwhile = $current;

                return;
            }

            if (array_key_exists('save_version', $data) && $data['save_version'] !== $current->save_version) {
                $conflict = $current;

                return;
            }

            // Pull the stats back inside what an honest client could have
            // reached since the stored save. This clamps and carries on, never
            // rejects: save.js treats every 4xx as fatal and would stop saving
            // for the rest of the session. The stored layout has to be read
            // here, before the reset below wipes it.
            $now = now();
            $last = $current->last_saved_at ?? $current->created_at;
            // Whole seconds by timestamp subtraction, so the sign and the type
            // do not depend on the Carbon major (diffInSeconds is signed and
            // fractional in 3.x). A last save in the future gives no headroom.
            $elapsed = max(0, $now->getTimestamp() - $last->getTimestamp());

            $stored = [
                'treasury' => $current->treasury,
                'population' => $current->population,
                'tick_count' => $current->tick_count,
            ];
            // Keyed like the posted tiles, so enforcement can put one back.
            $storedTiles = $current->layout();

            // Built on the locked row, so server-owned keys are current. A state
            // from a newer version (the code was rolled back) is not upgraded.
            $newer = $current->state_version > TownState::VERSION;
            $before = $newer ? $current->state : TownState::upgrade($current->state, $current->state_version);

            // Claimed here, before the ceiling, so the reward raises it. Pending
            // and treasury are written together below, so a reward is in the
            // stored treasury exactly when it is no longer pending.
            [$kept, $bonus] = Goals::claim($before, $claimed);

            // The running project counts too: the client may finish it and earn
            // from it before this save records it.
            $studied = Research::bonus([...(array) ($before['research_done'] ?? []), $before['research_now'] ?? null]);

            // Ceilings for a given layout: the stats, then the posted peak.
            $limit = function ($layout) use ($data, $current, $stored, $storedTiles, $elapsed, $bonus, $studied) {
                $old = $storedTiles->values()->all();
                $new = $layout->values()->all();
                $added = SaveSpend::added($old, $new);

                $safe = SaveCeilings::clamp(
                    ['treasury' => $data['treasury'], 'population' => $data['population'], 'tick_count' => $data['tick_count']],
                    $stored, $old, $new, $elapsed,
                    SaveSpend::spend($old, $new) - $bonus, $added, $studied,
                );

                // The posted peak gets the population ceiling too: run it
                // through the same clamp as if it were the population, over the
                // same tick window (the already-clamped count), and read the
                // population back.
                //
                // Only a peak strictly above the stored one can change anything,
                // so only that one is examined. An honest client re-posts its
                // peak on every autosave, including after the town has shrunk
                // below it; a peak that cannot raise the stored value is
                // ignored, not clamped, so it neither flags nor logs.
                $peak = 0;
                if (isset($data['peak_population']) && $data['peak_population'] > $current->peak_population) {
                    $peak = SaveCeilings::clamp(
                        ['treasury' => $safe['treasury'], 'population' => $data['peak_population'], 'tick_count' => $safe['tick_count']],
                        $stored, $old, $new, $elapsed, 0, $added, $studied,
                    )['population'];

                    if ($peak !== (int) $data['peak_population']) {
                        $safe['clamped'][] = 'peak_population';
                    }
                }

                return [$safe, $peak];
            };

            [$safe, $peak] = $limit($tiles);

            // The server takes the price of land itself, out of the treasury it is
            // about to store: a block is granted only if that can pay for it,
            // and a refused one has cost nothing. An owned block is skipped, so
            // one is paid for once however often it is posted.
            [$map, $paid] = Land::buy(
                $current->map, $current->grid_w, $current->grid_h, $buy,
                config('sultanate.world.price_step'), $safe['treasury'],
            );
            $safe['treasury'] -= $paid;

            // Only the ints are echoed or logged, never what else was posted.
            $asked = is_array($buy) ? array_values(array_filter($buy, is_int(...))) : [];
            $ignored = array_values(array_diff($asked, $map['owned'] ?? []));
            if ($ignored) {
                Log::warning('save land ignored', ['town' => $town->id, 'blocks' => array_slice($ignored, 0, 20)]);
            }

            // Rank gates read the peak as this save leaves it: one reached
            // since the last save counts.
            $illegal = SaveSpend::illegal(
                $storedTiles->values()->all(), $tiles->values()->all(),
                $current->grid_w, $current->grid_h,
                max($current->peak_population, $peak, $safe['population']),
                // the map as bought: a block and a house on it may come together
                Land::open($map, $current->grid_w),
                Land::river($map, $current->grid_w),
            );

            if ($illegal) {
                Log::warning('save invalid', ['town' => $town->id, 'tiles' => array_slice($illegal, 0, 20)]);

                if (config('sultanate.save_validation.enforce')) {
                    foreach ($illegal as ['x' => $x, 'y' => $y]) {
                        $key = $x.':'.$y;
                        if ($storedTiles->has($key)) {
                            $tiles->put($key, $storedTiles->get($key));
                        } else {
                            $tiles->forget($key);
                        }
                    }

                    // What never landed raises no ceiling either.
                    [$safe, $peak] = $limit($tiles);
                    $safe['treasury'] -= $paid;
                }
            }

            // Research runs on the layout being stored and on what land left
            // of the treasury. A newer state is left alone, as goals leave it.
            if (! $newer) {
                ['state' => $kept, 'coins' => $coins] = Research::advance(
                    $kept, $ask, max(0, $safe['tick_count'] - $current->tick_count),
                    $tiles->values()->all(), $safe['tick_count'], $safe['treasury'],
                );
                $safe['treasury'] -= $coins;
            }

            if ($safe['clamped']) {
                Log::warning('save clamped', ['town' => $town->id, 'fields' => $safe['clamped']]);
            }

            // Server-owned high-water mark: never lowered, and every figure
            // feeding it has been through the population ceiling, so a
            // doctored payload cannot inflate it past what the homes hold.
            $storedPeak = max($current->peak_population, $peak, $safe['population']);

            // The fall is the server's call, made from the clamped figures. The
            // flag alone opens nothing: the mode must allow it, nobody may be
            // left, and the town must once have been big enough to lose. A mode
            // string no longer in config plays by the default mode's rules.
            $rules = config('sultanate.modes.'.$current->mode)
                ?? config('sultanate.modes.'.config('sultanate.default_mode'));
            $falls = ($data['fallen'] ?? false)
                && ($rules['can_fall'] ?? false)
                && $safe['population'] === 0
                && $storedPeak >= config('sultanate.fall.min_peak');

            // Goals are judged on what is about to be stored. The save that fells
            // the town awards nothing: nobody is left to claim it. A newer state
            // has keys this code would drop, so it is neither judged nor merged;
            // only its claim is written, or the reward would pay again on every
            // load.
            // The practice town earns no goals, and no events come to it.
            $tutorial = $current->isTutorial();
            $judged = $newer || $falls || $tutorial ? $kept : Goals::award($kept, $tiles->all(), $storedPeak);

            // Events begin `calm_days` after the first save at their rank, so a
            // town that was already grown gets the same warning as a new one.
            $events = config('sultanate.events');
            if (! $newer && ! $falls && ! $tutorial && ! isset($judged['events_from'])
                && $storedPeak >= collect(config('sultanate.ranks'))->firstWhere('id', $events['rank'])['min_pop']) {
                $judged['events_from'] = $safe['tick_count'] + $events['calm_days'];
            }
            $merge = ! $newer && is_array($state);

            // A save without a state still has goal progress to keep. It must
            // not go through merge(), which would read it as the client dropping
            // every key it owns.
            $stateUpdate = [];
            if ($merge || $judged !== $before) {
                // The object cast keeps an empty state stored as `{}`, not `[]`.
                $stateUpdate['state'] = (object) ($merge ? TownState::merge($judged, $state) : $judged);
                if (! $newer) {
                    $stateUpdate['state_version'] = TownState::VERSION;
                }
            }

            // Only what was bought is written: no save takes land away.
            $mapUpdate = $map === $current->map ? [] : ['map' => $map];

            $town->update($stateUpdate + $mapUpdate + [
                'save_version' => $current->save_version + 1,
                'treasury' => $safe['treasury'],
                'population' => $safe['population'],
                'peak_population' => $storedPeak,
                'order_level' => $data['order_level'],
                'tick_count' => $safe['tick_count'],
                'last_saved_at' => $now,
                'fallen_at' => $falls ? $now : null,
            ]);

            // Reset then re-apply. Cheaper and far less error-prone than
            // diffing, and the whole grid is only grid_w * grid_h rows.
            Building::whereIn('tile_id', $town->tiles()->select('id'))->delete();
            $town->tiles()->update([
                'type' => 'empty',
                'connected_to_water' => false,
                'connected_to_road' => false,
                'decay' => 0,
                'size' => 'medium',
                'level' => 1,
            ]);

            Tile::upsert(
                $tiles->map(fn ($t) => [
                    'town_id' => $town->id,
                    'x' => $t['x'],
                    'y' => $t['y'],
                    'type' => $t['type'],
                    'connected_to_water' => $t['connected_to_water'],
                    'connected_to_road' => $t['connected_to_road'] ?? false,
                    'decay' => $t['decay'] ?? 0,
                    // A payload with no tier means the base unit, not whichever
                    // tier happens to be called 'medium' — that string now
                    // names a 2x2, so a pre-tier client omitting the field
                    // would otherwise have every building quadruple its ground
                    // and multiply its upkeep on the way in.
                    'size' => $t['size'] ?? config('sultanate.default_size'),
                    'level' => $t['level'] ?? 1,
                ])->values()->all(),
                ['town_id', 'x', 'y'],
                ['type', 'connected_to_water', 'connected_to_road', 'decay', 'size', 'level'],
            );

            $built = $tiles->filter(fn ($t) => ! empty($t['building']));

            $ids = $town->tiles()->get(['id', 'x', 'y'])->keyBy(fn ($t) => $t->x.':'.$t->y);

            $sizes = config('sultanate.sizes');
            $levels = config('sultanate.levels');

            Building::insert($built->map(function ($t, $key) use ($ids, $placeables, $sizes, $levels) {
                $p = $placeables->firstWhere('building', $t['building']);
                // Radius is server-owned: it is derived from the catalog, the
                // tier and the level, never read off the request. A producer
                // covers nothing and stores none.
                $scale = ($p['sizes'] ?? false)
                    ? $sizes[$t['size'] ?? 'medium']['radius']
                    : 1;
                if ($p['levels'] ?? false) {
                    $scale *= $levels[$t['level'] ?? 1]['radius'];
                }

                return [
                    'tile_id' => $ids[$key]->id,
                    'building_type' => $t['building'],
                    'coverage_radius' => $p['radius'] === null ? null : (int) round($p['radius'] * $scale),
                ];
            })->values()->all());

            // Read while the row is still locked: after the commit another
            // page's claim could slip in, and this page would never be told of a
            // reward. Every successful save must reach this line.
            $reply = $this->savedResponse($town->refresh(), $asked, is_string($ask) ? $ask : null);
        });

        if ($fallenMeanwhile) {
            return $this->fallenResponse($request, $fallenMeanwhile);
        }

        if ($conflict) {
            // 409, not 422: nothing is wrong with the payload — this town just
            // belongs to a newer session now. The client stops saving rather
            // than retrying forever over the top of it.
            return response()->json([
                'message' => __('This town has been saved from another session. Reload to pick up where it left off.'),
                'save_version' => $conflict->save_version,
                'tick_count' => $conflict->tick_count,
                'saved_at' => $conflict->last_saved_at?->toIso8601String(),
            ], 409);
        }

        return $reply;
    }

    /**
     * @param list<int> $asked the block ids this request asked to buy
     * @param ?string $project the research project it asked to start
     */
    private function savedResponse(Town $town, array $asked = [], ?string $project = null)
    {
        $state = TownState::sanitize(TownState::upgrade($town->state, $town->state_version));

        return response()->json([
            // An id in `asked` and not in `owned` was refused: the client gives
            // itself the price back.
            'land' => $town->map === null ? null : ['owned' => $town->map['owned'], 'asked' => $asked],
            'saved_at' => $town->last_saved_at?->toIso8601String(),
            'save_version' => $town->save_version,
            'events_from' => $state['events_from'] ?? null,
            // `at` is the day the points are counted to. `asked` not in `done`
            // and not `now` was refused: the client gives itself the price back.
            'research' => [
                'points' => $state['research_points'] ?? 0,
                'done' => $state['research_done'] ?? [],
                'now' => $state['research_now'] ?? null,
                'ends' => $state['research_ends'] ?? null,
                'at' => $town->tick_count,
                'asked' => $project,
            ],
            'goals' => $town->goalsView($state, $town->layout()->all()),
        ]);
    }

    /**
     * What a save to an already-fallen town gets. Re-sending the fall is the
     * client retrying after a lost reply, so it is answered as the success it
     * already was, with nothing written; anything else is locked out.
     */
    private function fallenResponse(Request $request, Town $town)
    {
        return $request->boolean('fallen')
            ? $this->savedResponse($town)
            : response()->json(['message' => __('This town has fallen.')], 423);
    }
}
