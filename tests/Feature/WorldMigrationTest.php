<?php

namespace Tests\Feature;

use App\Models\Building;
use App\Models\Town;
use App\Models\User;
use App\Support\Terrain;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The migration that moves standing towns onto maps. It rewrites players'
 * towns, so what matters is that nothing on them changes but where it sits.
 */
class WorldMigrationTest extends TestCase
{
    use RefreshDatabase;

    private function migration(): object
    {
        return require database_path('migrations/2026_12_23_130100_move_towns_onto_maps.php');
    }

    /** A town from before maps, with a road, a house and a well on it. */
    private function oldTown(int $w = 24, int $h = 20): Town
    {
        $town = Town::startFor(User::factory()->create(), 'Old', $w, $h);
        $tile = fn (int $x, int $y) => $town->tiles()->where(['x' => $x, 'y' => $y])->first();

        $tile(0, 0)->update(['type' => 'road']);
        $tile($w - 1, $h - 1)->update(['type' => 'residential', 'size' => 'small', 'level' => 2, 'decay' => 30, 'connected_to_road' => true]);
        $well = $tile(4, 2);
        $well->update(['type' => 'service', 'size' => 'small', 'connected_to_water' => true]);
        Building::create(['tile_id' => $well->id, 'building_type' => 'well', 'coverage_radius' => 9]);

        $town->update([
            'treasury' => 1234, 'population' => 40, 'peak_population' => 55, 'tick_count' => 99,
            'save_version' => 7, 'state' => ['goals_done' => ['people_50'], 'goals_pending' => ['people_50' => 100]],
        ]);

        return $town->fresh();
    }

    /** Every tile row that holds something, with its building, ids included. */
    private function built(Town $town, int $dx = 0, int $dy = 0): array
    {
        return $town->tiles()->where('type', '!=', 'empty')->with('building')->orderBy('id')->get()
            ->map(function ($t) use ($dx, $dy) {
                $row = $t->toArray();
                $row['x'] += $dx;
                $row['y'] += $dy;

                return $row;
            })->all();
    }

    /** Everything about a town the move must leave alone. */
    private function kept(Town $town): array
    {
        return $town->only(['treasury', 'population', 'peak_population', 'order_level', 'tick_count', 'state', 'state_version', 'mode', 'fallen_at']);
    }

    private function assertGridIsWhole(Town $town): void
    {
        $at = $town->tiles()->get(['x', 'y'])->map(fn ($t) => $t->x.':'.$t->y);

        $this->assertCount($town->grid_w * $town->grid_h, $at);
        $this->assertCount($town->grid_w * $town->grid_h, $at->unique());
        $this->assertSame($town->grid_w - 1, (int) $town->tiles()->max('x'));
        $this->assertSame($town->grid_h - 1, (int) $town->tiles()->max('y'));
    }

    public function test_a_town_moves_to_the_middle_with_everything_on_it(): void
    {
        $town = $this->oldTown();
        [$built, $kept] = [$this->built($town, 13, 15), $this->kept($town)];

        $this->migration()->up();
        $town->refresh();

        $this->assertSame([50, 50], [$town->grid_w, $town->grid_h]);
        $this->assertGridIsWhole($town);
        $this->assertSame($built, $this->built($town));
        $this->assertEquals($kept, $this->kept($town));
        $this->assertSame(8, $town->save_version);

        $this->assertSame([6, 7, 8, 11, 12, 13, 16, 17, 18], $town->map['owned']);
        $this->assertSame(0, $town->map['bought']);
        $this->assertSame(10, $town->map['block']);
        $this->assertSame($town->id, $town->map['seed']);
        $this->assertSame([24, 20, 13, 15], $town->map['was']);
        $this->assertSame(
            Terrain::generate(config('sultanate.world'), $town->id, 50, 50, [10, 10, 40, 40]),
            $town->map['terrain'],
        );
        $this->assertStringContainsString('r', $town->map['terrain']);
        for ($y = 10; $y < 40; $y++) {
            $this->assertSame(str_repeat('.', 30), substr($town->map['terrain'], $y * 50 + 10, 30), "row {$y}");
        }
    }

    /** The client draws and rots a house by where it stood before the move. */
    public function test_the_game_page_carries_where_a_moved_town_came_from(): void
    {
        $origin = function (Town $town): array {
            $html = $this->actingAs($town->user)->get(route('play', $town))->assertOk()->getContent();
            preg_match('/id="sultanate-boot"[^>]*>(.*?)<\/script>/s', $html, $m);

            return json_decode($m[1], true, 512, JSON_THROW_ON_ERROR)['world']['origin'];
        };
        $old = $this->oldTown();
        $this->migration()->up();

        $this->assertSame([13, 15], $origin($old->fresh()));
        $this->assertSame([0, 0], $origin(Town::startFor($old->user, 'New')));
    }

    public function test_a_second_run_moves_nothing(): void
    {
        $town = $this->oldTown();
        $this->migration()->up();
        $once = [$town->fresh()->getAttributes(), $this->built($town)];

        $this->migration()->up();

        $this->assertSame($once, [$town->fresh()->getAttributes(), $this->built($town)]);
    }

    /** A new town already has a map: neither direction touches it. */
    public function test_a_town_founded_on_a_map_is_left_alone(): void
    {
        $town = Town::startFor(User::factory()->create(), 'New')->fresh();
        $before = $town->getAttributes();

        $this->migration()->up();
        $this->migration()->down();

        $this->assertSame($before, $town->fresh()->getAttributes());
    }

    public function test_a_larger_town_owns_every_block_it_touches(): void
    {
        $large = $this->oldTown(34, 28);
        $wide = $this->oldTown(60, 12);
        [$onLarge, $onWide] = [$this->built($large, 8, 11), $this->built($wide, 0, 19)];

        $this->migration()->up();
        $large->refresh();
        $wide->refresh();

        $this->assertSame([50, 50], [$large->grid_w, $large->grid_h]);
        $this->assertCount(15, $large->map['owned']);
        $this->assertSame($onLarge, $this->built($large));
        $this->assertGridIsWhole($large);

        $this->assertSame([60, 50], [$wide->grid_w, $wide->grid_h]);
        $this->assertCount(18, $wide->map['owned']);
        $this->assertSame(3000, strlen($wide->map['terrain']));
        $this->assertSame($onWide, $this->built($wide));
        $this->assertGridIsWhole($wide);
    }

    /** Stopped part way through, a town is as it was, and the next run moves it. */
    public function test_an_interrupted_move_leaves_the_town_untouched(): void
    {
        $town = $this->oldTown();
        $before = [$town->getAttributes(), $this->built($town)];
        $fail = true;
        // Thrown once the tiles have been shifted and the new rows are going in.
        DB::listen(function ($query) use (&$fail) {
            // quoted `tiles` on MySQL, "tiles" on SQLite
            if ($fail && preg_match('/^insert into .tiles./', $query->sql)) {
                throw new \RuntimeException('stopped');
            }
        });

        try {
            $this->migration()->up();
            $this->fail('the migration never inserted a tile');
        } catch (\RuntimeException $e) {
            $this->assertStringContainsString('stopped', $e->getMessage());
        }

        $this->assertSame($before, [$town->fresh()->getAttributes(), $this->built($town)]);
        $this->assertSame(480, $town->tiles()->count());

        $fail = false;
        $this->migration()->up();

        $this->assertSame(2500, $town->tiles()->count());
    }

    public function test_down_puts_a_town_back(): void
    {
        $town = $this->oldTown();
        [$built, $kept] = [$this->built($town), $this->kept($town)];

        $this->migration()->up();
        $this->migration()->down();
        $town->refresh();

        $this->assertSame([24, 20], [$town->grid_w, $town->grid_h]);
        $this->assertNull($town->map);
        $this->assertGridIsWhole($town);
        $this->assertSame($built, $this->built($town));
        $this->assertEquals($kept, $this->kept($town));
        // Up once and down once: a tab from either side of it is out of date.
        $this->assertSame(9, $town->save_version);
    }

    public function test_down_keeps_a_town_that_built_outside_its_old_ground(): void
    {
        $town = $this->oldTown();
        $this->migration()->up();
        // one cell left of where the old grid begins
        $town->tiles()->where(['x' => 12, 'y' => 15])->update(['type' => 'road']);
        $after = [$town->fresh()->getAttributes(), $this->built($town)];

        $this->migration()->down();

        $this->assertSame($after, [$town->fresh()->getAttributes(), $this->built($town)]);
        $this->assertSame(2500, $town->tiles()->count());
    }

    /** The anchor is the top-left cell, so a big building can stand inside and reach over. */
    public function test_down_keeps_a_town_with_a_building_over_its_old_edge(): void
    {
        // The old ground is x 13..36, y 15..34 once moved.
        foreach ([[36, 20, 'medium', null], [20, 33, 'large', 'souk_dates']] as [$x, $y, $size, $building]) {
            $town = $this->oldTown();
            $this->migration()->up();
            $tile = $town->tiles()->where(['x' => $x, 'y' => $y])->first();
            $tile->update(['type' => $building ? 'service' : 'residential', 'size' => $size]);
            if ($building) {
                Building::create(['tile_id' => $tile->id, 'building_type' => $building, 'coverage_radius' => 9]);
            }
            $after = [$town->fresh()->getAttributes(), $this->built($town)];

            $this->migration()->down();

            $this->assertSame($after, [$town->fresh()->getAttributes(), $this->built($town)], "{$size} at {$x},{$y}");
        }
    }

    /** Right up to the edge is not over it; and a road has no footprint, whatever size its row says. */
    public function test_down_puts_back_a_town_built_up_to_its_old_edge(): void
    {
        $town = $this->oldTown();
        $this->migration()->up();
        $town->tiles()->where(['x' => 35, 'y' => 33])->update(['type' => 'residential', 'size' => 'medium']);
        $town->tiles()->where(['x' => 36, 'y' => 20])->update(['type' => 'road', 'size' => 'medium']);

        $this->migration()->down();

        $this->assertSame([24, 20], [$town->fresh()->grid_w, $town->fresh()->grid_h]);
        $this->assertGridIsWhole($town->fresh());
    }

    /** down() reads `map.was`, so a purchase must not drop it; and land paid for stays. */
    public function test_down_keeps_a_town_that_bought_land(): void
    {
        $town = $this->oldTown();
        $this->migration()->up();
        $town->refresh()->update(['treasury' => 5000]);

        $this->actingAs($town->user)->postJson(route('towns.save', $town), [
            'treasury' => 5000, 'population' => 40, 'order_level' => 100, 'tick_count' => 99,
            'tiles' => [], 'buy' => [1],
        ])->assertOk();
        $town->refresh();

        $this->assertSame(1, $town->map['bought']);
        $this->assertSame([24, 20, 13, 15], $town->map['was']);

        $this->migration()->down();

        $this->assertSame([50, 50], [$town->fresh()->grid_w, $town->fresh()->grid_h]);
        $this->assertContains(1, $town->fresh()->map['owned']);
    }
}
