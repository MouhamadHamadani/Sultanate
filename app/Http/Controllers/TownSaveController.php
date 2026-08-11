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

        DB::transaction(function () use ($town, $data, $tiles, $placeables) {
            $town->update([
                'treasury' => $data['treasury'],
                'population' => $data['population'],
                'order_level' => $data['order_level'],
                'tick_count' => $data['tick_count'],
                'last_saved_at' => now(),
            ]);

            // Reset then re-apply. Cheaper and far less error-prone than
            // diffing, and the whole grid is only grid_w * grid_h rows.
            Building::whereIn('tile_id', $town->tiles()->select('id'))->delete();
            $town->tiles()->update(['type' => 'empty', 'connected_to_water' => false]);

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
                ])->values()->all(),
                ['town_id', 'x', 'y'],
                ['type', 'connected_to_water'],
            );

            $built = $tiles->filter(fn ($t) => ! empty($t['building']));

            if ($built->isEmpty()) {
                return;
            }

            $ids = $town->tiles()->get(['id', 'x', 'y'])->keyBy(fn ($t) => $t->x.':'.$t->y);

            Building::insert($built->map(fn ($t, $key) => [
                'tile_id' => $ids[$key]->id,
                'building_type' => $t['building'],
                // Radius is server-owned. Never trust a client-sent coverage value.
                'coverage_radius' => $placeables->firstWhere('building', $t['building'])['radius'],
            ])->values()->all());
        });

        return response()->json([
            'saved_at' => $town->fresh()->last_saved_at?->toIso8601String(),
        ]);
    }
}
