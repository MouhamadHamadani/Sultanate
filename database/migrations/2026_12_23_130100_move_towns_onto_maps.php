<?php

use App\Support\Land;
use App\Support\Terrain;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Towns founded before maps get one: a bigger grid with the town in the middle,
 * owning every block its old ground touches, with river and hills only outside
 * that land. Nothing on the town changes but its coordinates.
 *
 * One transaction a town, with the row locked against autosaves, so a town is
 * moved whole or not at all. A stopped run can be run again: a town with a map
 * is skipped. `save_version` goes up, so a tab left open gets a 409 and cannot
 * write the old coordinates back. `map.was` ([w, h, ox, oy]) is for down().
 */
return new class extends Migration
{
    public function up(): void
    {
        foreach (DB::table('towns')->whereNull('map')->orderBy('id')->pluck('id') as $id) {
            DB::transaction(fn () => $this->move($id));
        }
    }

    public function down(): void
    {
        foreach (DB::table('towns')->whereNotNull('map')->orderBy('id')->pluck('id') as $id) {
            DB::transaction(fn () => $this->moveBack($id));
        }
    }

    private function move(int $id): void
    {
        $town = DB::table('towns')->where('id', $id)->lockForUpdate()->first();
        if (! $town || $town->map !== null) {
            return;
        }

        $world = config('sultanate.world');
        $block = $world['block'];
        [$w, $h] = [(int) $town->grid_w, (int) $town->grid_h];
        $mapW = max($world['map'], (int) ceil($w / $block) * $block);
        $mapH = max($world['map'], (int) ceil($h / $block) * $block);
        $ox = intdiv($mapW - $w, 2);
        $oy = intdiv($mapH - $h, 2);

        $cols = intdiv($mapW, $block);
        $owned = array_values(array_unique(array_merge(
            Land::startBlocks($mapW, $mapH, $block, $world['start']),
            Land::touching($ox, $oy, $w, $h, $block, $cols),
        )));
        sort($owned);

        // The owned blocks' bounding box, in cells: nothing may appear in it.
        $across = array_map(fn (int $i) => $i % $cols, $owned);
        $downward = array_map(fn (int $i) => intdiv($i, $cols), $owned);
        $keepOut = [min($across) * $block, min($downward) * $block, (max($across) + 1) * $block, (max($downward) + 1) * $block];

        $this->shift($id, $mapW, $ox, $oy);

        $held = DB::table('tiles')->where('town_id', $id)->get(['x', 'y'])
            ->mapWithKeys(fn ($t) => [$t->x.':'.$t->y => true]);
        $rows = [];
        for ($y = 0; $y < $mapH; $y++) {
            for ($x = 0; $x < $mapW; $x++) {
                if (! isset($held[$x.':'.$y])) {
                    $rows[] = ['town_id' => $id, 'x' => $x, 'y' => $y];
                }
            }
        }
        foreach (array_chunk($rows, 1000) as $chunk) {
            DB::table('tiles')->insert($chunk);
        }

        DB::table('towns')->where('id', $id)->update([
            'grid_w' => $mapW,
            'grid_h' => $mapH,
            'map' => json_encode([
                'seed' => $id,
                'terrain' => Terrain::generate($world, $id, $mapW, $mapH, $keepOut),
                'block' => $block,
                'owned' => $owned,
                'bought' => 0,
                'was' => [$w, $h, $ox, $oy],
            ]),
            'save_version' => $town->save_version + 1,
        ]);
    }

    /**
     * Put a moved town back. One that has bought land, or built outside its old
     * ground, keeps its bigger grid so that nothing is lost.
     */
    private function moveBack(int $id): void
    {
        $town = DB::table('towns')->where('id', $id)->lockForUpdate()->first();
        $map = json_decode($town->map ?? 'null', true);
        if (! isset($map['was']) || $map['bought'] > 0) {
            return;
        }

        [$w, $h, $ox, $oy] = $map['was'];
        $outside = fn () => DB::table('tiles')->where('town_id', $id)->where(
            fn ($q) => $q->where('x', '<', $ox)->orWhere('x', '>=', $ox + $w)
                ->orWhere('y', '<', $oy)->orWhere('y', '>=', $oy + $h),
        );
        if ($outside()->where('type', '!=', 'empty')->exists() || $this->hangsOver($id, $ox + $w, $oy + $h)) {
            return;
        }

        $outside()->delete();
        $this->shift($id, (int) $town->grid_w, -$ox, -$oy);

        DB::table('towns')->where('id', $id)->update([
            'grid_w' => $w,
            'grid_h' => $h,
            'map' => null,
            'save_version' => $town->save_version + 1,
        ]);
    }

    /**
     * Whether a building's ground crosses the right or bottom edge (both
     * exclusive). Its tile is the top-left cell, so one can stand inside and
     * reach over. Only placeables with sizes are wider than a cell.
     */
    private function hangsOver(int $id, int $right, int $bottom): bool
    {
        $sized = collect(config('sultanate.placeables'))->where('sizes', true);

        return DB::table('tiles')->leftJoin('buildings', 'buildings.tile_id', '=', 'tiles.id')
            ->where('town_id', $id)->where('type', '!=', 'empty')
            ->get(['x', 'y', 'type', 'size', 'building_type'])
            ->contains(function ($t) use ($sized, $right, $bottom) {
                $n = $sized->contains(fn ($p) => $p['tile'] === $t->type && $p['building'] === $t->building_type)
                    ? config("sultanate.sizes.{$t->size}.footprint", 1)
                    : 1;

                return $t->x + $n > $right || $t->y + $n > $bottom;
            });
    }

    /**
     * Move every tile of a town by (dx, dy). Two statements, because MySQL
     * checks the unique (town_id, x, y) index row by row: the first parks them
     * all `$park` cells to the right, past every column in use before or after.
     * Buildings hang off the tile's id and come with it.
     */
    private function shift(int $id, int $park, int $dx, int $dy): void
    {
        DB::table('tiles')->where('town_id', $id)->update(['x' => DB::raw("x + {$park}")]);
        DB::table('tiles')->where('town_id', $id)->update([
            'x' => DB::raw("x - {$park} + ({$dx})"),
            'y' => DB::raw("y + ({$dy})"),
        ]);
    }
};
