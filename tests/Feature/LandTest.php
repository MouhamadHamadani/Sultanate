<?php

namespace Tests\Feature;

use App\Models\Town;
use App\Models\User;
use App\Support\Land;
use App\Support\SaveSpend;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Log;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class LandTest extends TestCase
{
    use RefreshDatabase;

    /**
     * A town on a map with no river or hills but what `$terrain` puts at its
     * offsets. It owns the middle 30x30: blocks 6-8, 11-13 and 16-18.
     */
    private function town(int $treasury = 3000, array $terrain = []): Town
    {
        $town = Town::startFor(User::factory()->create(), 'Land');

        $cells = str_repeat('.', 2500);
        foreach ($terrain as $offset => $char) {
            $cells[$offset] = $char;
        }
        $town->forceFill([
            'map' => ['terrain' => $cells] + $town->map,
            'treasury' => $treasury,
            'last_saved_at' => now(),
        ])->save();

        return $town->fresh();
    }

    private function save(Town $town, int $treasury, array $extra = [], array $tiles = []): TestResponse
    {
        return $this->actingAs($town->user)->postJson(route('towns.save', $town), $extra + [
            'treasury' => $treasury,
            'population' => 0,
            'order_level' => 50,
            'tick_count' => 0,
            'tiles' => $tiles,
        ]);
    }

    private function house(int $x, int $y): array
    {
        return ['x' => $x, 'y' => $y, 'type' => 'residential', 'connected_to_water' => false];
    }

    public function test_a_bought_block_takes_its_price_off_the_treasury(): void
    {
        $town = $this->town();
        Log::spy();

        $this->save($town, 1000, ['buy' => [1]])->assertOk();

        $town->refresh();
        $this->assertSame([1, 6, 7, 8, 11, 12, 13, 16, 17, 18], $town->map['owned']);
        $this->assertSame(1, $town->map['bought']);
        $this->assertSame(1000, $town->treasury);
        Log::shouldNotHaveReceived('warning');
    }

    public function test_a_treasury_that_did_not_pay_is_clamped(): void
    {
        $town = $this->town();
        Log::spy();

        $this->save($town, 3000, ['buy' => [1]])->assertOk();

        $this->assertSame(1000, $town->fresh()->treasury);
        Log::shouldHaveReceived('warning')
            ->once()
            ->with('save clamped', ['town' => $town->id, 'fields' => ['treasury']]);
    }

    public function test_a_block_the_town_cannot_afford_is_ignored(): void
    {
        $town = $this->town(100);
        $before = $town->map;
        Log::spy();

        $this->save($town, 100, ['buy' => [1]])->assertOk();

        $this->assertSame($before, $town->fresh()->map);
        $this->assertSame(100, $town->fresh()->treasury);
        Log::shouldHaveReceived('warning')
            ->once()
            ->with('save land ignored', ['town' => $town->id, 'blocks' => [1]]);
    }

    public function test_blocks_must_touch_owned_land_in_the_order_bought(): void
    {
        $town = $this->town(10000);

        // Block 0 touches only blocks 1 and 5, neither of them owned.
        $this->save($town, 10000, ['buy' => [0]])->assertOk();
        $this->assertSame(0, $town->fresh()->map['bought']);

        $this->save($town, 4000, ['buy' => [1, 0]])->assertOk();

        $town->refresh();
        $this->assertSame([0, 1, 6, 7, 8, 11, 12, 13, 16, 17, 18], $town->map['owned']);
        $this->assertSame(2, $town->map['bought']);
        // 2,000 for the first and 4,000 for the second.
        $this->assertSame(4000, $town->treasury);
    }

    public function test_the_last_block_of_a_row_does_not_reach_the_next_row(): void
    {
        $map = ['owned' => [4], 'bought' => 0, 'block' => 10];

        // 5 starts the second row: next to 4 by id, not on the map.
        $this->assertSame([$map, 0], Land::buy($map, 50, 50, [8], 2000, 100000));
        $this->assertSame([4, 9], Land::buy($map, 50, 50, [9], 2000, 100000)[0]['owned']);
        $this->assertSame([4, 9], Land::buy($map, 50, 50, [9, 5], 2000, 100000)[0]['owned']);
    }

    public function test_a_block_is_paid_for_once_and_never_taken_back(): void
    {
        $town = $this->town();
        $this->save($town, 1000, ['buy' => [1]])->assertOk();
        $owned = $town->fresh()->map;

        // A reload or a lost reply posts the same list again.
        $this->save($town, 1000, ['buy' => [1]])->assertOk();
        $this->assertSame($owned, $town->fresh()->map);
        $this->assertSame(1000, $town->fresh()->treasury);

        $this->save($town, 1000)->assertOk();
        $this->assertSame($owned, $town->fresh()->map);
        $this->assertSame(1000, $town->fresh()->treasury);
    }

    public function test_garbage_is_ignored_and_never_rejects_the_save(): void
    {
        $town = $this->town(100000);
        $before = $town->map;

        foreach (['x', 5, [[]], [-1, 999, '1'], [1.5, null, true, 25]] as $buy) {
            $this->save($town, 100000, ['buy' => $buy])->assertOk();
        }

        $this->assertSame($before, $town->fresh()->map);
        $this->assertSame(100000, $town->fresh()->treasury);
    }

    public function test_an_open_grid_has_no_land_to_buy(): void
    {
        $town = Town::startFor(User::factory()->create(), 'Open', 24, 20);
        $town->update(['treasury' => 3000, 'last_saved_at' => now()]);

        $this->save($town, 3000, ['buy' => [1]], [$this->house(4, 4)])->assertOk();

        $this->assertNull($town->fresh()->map);
        $this->assertSame(3000 - 60, $town->fresh()->treasury);
    }

    public function test_building_off_owned_or_open_ground_is_logged_but_stored(): void
    {
        // A river cell at 20,20 and a hill at 22,20, both on owned land.
        $town = $this->town(3000, [20 * 50 + 20 => 'r', 20 * 50 + 22 => 'h']);
        Log::spy();

        $this->save($town, 2820, [], [$this->house(4, 4), $this->house(20, 20), $this->house(22, 20)])->assertOk();

        Log::shouldHaveReceived('warning')->once()->with('save invalid', ['town' => $town->id, 'tiles' => [
            ['kind' => 'land', 'x' => 4, 'y' => 4],
            ['kind' => 'land', 'x' => 20, 'y' => 20],
            ['kind' => 'land', 'x' => 22, 'y' => 20],
        ]]);
        $this->assertSame(3, $town->layout()->count());
    }

    public function test_enforced_the_illegal_build_is_dropped_and_the_bought_block_is_not(): void
    {
        config(['sultanate.save_validation.enforce' => true]);
        $town = $this->town(3000, [20 * 50 + 20 => 'r', 20 * 50 + 22 => 'h']);

        // 12,5 is in block 1, bought by this very save.
        $this->save($town, 3000, ['buy' => [1]], [
            $this->house(4, 4), $this->house(20, 20), $this->house(22, 20), $this->house(12, 5),
        ])->assertOk();

        $town->refresh();
        $this->assertSame(['12:5'], $town->layout()->keys()->all());
        // The house and the block were paid for; the dropped houses were not.
        $this->assertSame(3000 - 60 - 2000, $town->treasury);
    }

    public function test_every_cell_of_a_footprint_must_be_on_owned_land(): void
    {
        $map = $this->town()->map;
        // With 1 and 5 bought, 9,9 is the only cell of the block at 9,9 not owned.
        $map['owned'] = [1, 5, ...$map['owned']];
        $mosque = fn (int $at) => [
            'x' => $at, 'y' => $at, 'type' => 'service', 'building' => 'mosque', 'size' => 'large',
        ];
        $illegal = fn (array $stored, array $posted) => SaveSpend::illegal($stored, $posted, 50, 50, 1000, Land::open($map, 50));

        $this->assertSame([['kind' => 'land', 'x' => 9, 'y' => 9]], $illegal([], [$mosque(9)]));
        $this->assertSame([], $illegal([], [$mosque(10)]));

        // Standing buildings and upgrades are not asked where they stand.
        $house = $this->house(4, 4) + ['size' => 'small', 'level' => 1];
        $this->assertSame([], $illegal([$house], [$house]));
        $this->assertSame([], $illegal([$house], [['level' => 2] + $house]));

        $this->assertNull(Land::open(null, 50));
    }
}
