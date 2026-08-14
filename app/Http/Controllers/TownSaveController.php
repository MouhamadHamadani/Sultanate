<?php

namespace App\Http\Controllers;

use App\Models\Building;
use App\Models\Tile;
use App\Models\Town;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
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

        $placeables = collect(config('sultanate.placeables'));
        $buildingTypes = $placeables->pluck('building')->filter()->values()->all();

        $data = $request->validate([
            'treasury' => 'required|integer|between:-2147483648,2147483647',
            'population' => 'required|integer|between:0,4294967295',
            'order_level' => 'required|integer|between:0,100',
            'tick_count' => 'required|integer|between:0,4294967295',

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

            // `sometimes` for the same reason as decay: a tab loaded before
            // versioning shipped keeps saving unguarded rather than losing the
            // player's session outright.
            // ponytail: drop the `sometimes` — make it required — once no
            // pre-versioning clients can still be open.
            'save_version' => 'sometimes|integer|min:0',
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

        $conflict = null;

        DB::transaction(function () use ($town, $data, $tiles, $placeables, &$conflict) {
            // Lock the row first. Checking the version outside the transaction
            // would let two simultaneous saves both read the same value, both
            // pass, and both write.
            $current = Town::whereKey($town->getKey())->lockForUpdate()->first();

            if (array_key_exists('save_version', $data) && $data['save_version'] !== $current->save_version) {
                $conflict = $current;

                return;
            }

            $town->update([
                'save_version' => $current->save_version + 1,
                'treasury' => $data['treasury'],
                'population' => $data['population'],
                // Server-owned high-water mark. The client never sends this, so
                // it cannot be inflated by a doctored payload.
                'peak_population' => max($current->peak_population, $data['population']),
                'order_level' => $data['order_level'],
                'tick_count' => $data['tick_count'],
                'last_saved_at' => now(),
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
            ]);

            if ($tiles->isEmpty()) {
                return;
            }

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
                ])->values()->all(),
                ['town_id', 'x', 'y'],
                ['type', 'connected_to_water', 'connected_to_road', 'decay', 'size'],
            );

            $built = $tiles->filter(fn ($t) => ! empty($t['building']));

            if ($built->isEmpty()) {
                return;
            }

            $ids = $town->tiles()->get(['id', 'x', 'y'])->keyBy(fn ($t) => $t->x.':'.$t->y);

            $sizes = config('sultanate.sizes');

            Building::insert($built->map(function ($t, $key) use ($ids, $placeables, $sizes) {
                $p = $placeables->firstWhere('building', $t['building']);
                // Radius is server-owned: it is derived from the catalog and the
                // tier, never read off the request.
                $scale = ($p['sizes'] ?? false)
                    ? $sizes[$t['size'] ?? 'medium']['radius']
                    : 1;

                return [
                    'tile_id' => $ids[$key]->id,
                    'building_type' => $t['building'],
                    'coverage_radius' => (int) round($p['radius'] * $scale),
                ];
            })->values()->all());
        });

        if ($conflict) {
            // 409, not 422: nothing is wrong with the payload — this town just
            // belongs to a newer session now. The client stops saving rather
            // than retrying forever over the top of it.
            return response()->json([
                'message' => 'This town has been saved from another session. Reload to pick up where it left off.',
                'save_version' => $conflict->save_version,
                'tick_count' => $conflict->tick_count,
                'saved_at' => $conflict->last_saved_at?->toIso8601String(),
            ], 409);
        }

        $town->refresh();

        return response()->json([
            'saved_at' => $town->last_saved_at?->toIso8601String(),
            'save_version' => $town->save_version,
        ]);
    }
}
