<?php

namespace Tests\Feature;

use App\Support\SaveCeilings;
use App\Support\SaveSpend;
use Tests\TestCase;

class SaveCeilingsTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        // These post many days within seconds. 2 s a day keeps that honest,
        // whatever the game's real day is.
        config(['sultanate.tick.ms_per_day' => 2000]);
    }

    private function houses(int $n): array
    {
        return array_fill(0, $n, ['type' => 'residential', 'size' => 'small']);
    }

    private function state(int $treasury, int $population, int $ticks): array
    {
        return ['treasury' => $treasury, 'population' => $population, 'tick_count' => $ticks];
    }

    public function test_tick_count_is_capped_by_elapsed_time(): void
    {
        $stored = $this->state(0, 0, 100);

        $ok = SaveCeilings::clamp($this->state(0, 0, 170), $stored, [], [], 15);
        $this->assertSame(170, $ok['tick_count']);
        $this->assertNotContains('tick_count', $ok['clamped']);

        $over = SaveCeilings::clamp($this->state(0, 0, 171), $stored, [], [], 15);
        $this->assertSame(170, $over['tick_count']);
        $this->assertContains('tick_count', $over['clamped']);
    }

    public function test_max_speed_play_is_not_clamped(): void
    {
        // 15 s at 8x is 60 ticks; 100 + 60 = 160, well inside the ceiling.
        $r = SaveCeilings::clamp($this->state(0, 0, 160), $this->state(0, 0, 100), [], [], 15);

        $this->assertSame(160, $r['tick_count']);
        $this->assertSame([], $r['clamped']);
    }

    public function test_tick_count_going_backwards_is_not_clamped(): void
    {
        $r = SaveCeilings::clamp($this->state(0, 0, 50), $this->state(0, 0, 100), [], [], 15);

        $this->assertSame(50, $r['tick_count']);
        $this->assertSame([], $r['clamped']);
    }

    public function test_treasury_is_capped_by_best_case_tax(): void
    {
        $stored = $this->state(1000, 0, 0);
        $tiles = $this->houses(1);

        // 10 ticks * 10 tax * 1.25 slack = 125 over the stored 1000.
        $ok = SaveCeilings::clamp($this->state(1125, 0, 10), $stored, $tiles, $tiles, 60);
        $this->assertSame(1125, $ok['treasury']);
        $this->assertNotContains('treasury', $ok['clamped']);

        $over = SaveCeilings::clamp($this->state(1126, 0, 10), $stored, $tiles, $tiles, 60);
        $this->assertSame(1125, $over['treasury']);
        $this->assertContains('treasury', $over['clamped']);

        $low = SaveCeilings::clamp($this->state(40, 0, 10), $stored, $tiles, $tiles, 60);
        $this->assertSame(40, $low['treasury']);
        $this->assertNotContains('treasury', $low['clamped']);
    }

    public function test_treasury_uses_the_larger_of_stored_and_posted_layouts(): void
    {
        $stored = $this->state(1000, 0, 0);

        // Stored layout has 3 houses, posted has 1: the bound comes from 3.
        // 10 ticks * 30 tax * 1.25 = 375.
        $r = SaveCeilings::clamp($this->state(1375, 0, 10), $stored, $this->houses(3), $this->houses(1), 60);
        $this->assertSame(1375, $r['treasury']);

        $over = SaveCeilings::clamp($this->state(1376, 0, 10), $stored, $this->houses(3), $this->houses(1), 60);
        $this->assertSame(1375, $over['treasury']);
        $this->assertContains('treasury', $over['clamped']);

        // And the other way round: posted layout larger, bound still from 3.
        $rev = SaveCeilings::clamp($this->state(1376, 0, 10), $stored, $this->houses(1), $this->houses(3), 60);
        $this->assertSame(1375, $rev['treasury']);
    }

    public function test_growth_per_tick(): void
    {
        $this->assertSame(2, SaveCeilings::growthPerTick($this->houses(1)));
        $this->assertSame(5, SaveCeilings::growthPerTick($this->houses(3)));
    }

    public function test_growth_per_tick_counts_categories_from_the_placeables(): void
    {
        // Four shipped categories, of which three speed growth: ceil(20 * 1.45) = 29.
        $this->assertSame(29, SaveCeilings::growthPerTick($this->houses(20)));

        // The cap is config's: at four, all the shipped ones count: ceil(20 * 1.6) = 32.
        config(['sultanate.tick.max_growth_goods' => 4]);
        $this->assertSame(32, SaveCeilings::growthPerTick($this->houses(20)));

        // Under a higher cap, a fifth category in the catalog widens the bonus: ceil(20 * 1.75) = 35.
        config(['sultanate.tick.max_growth_goods' => 5]);
        config(['sultanate.placeables.souk_spice' => [
            'role' => 'tax', 'category' => 'spice',
        ]]);
        $this->assertSame(35, SaveCeilings::growthPerTick($this->houses(20)));

        // A second souk in an existing category adds no good.
        config(['sultanate.placeables.souk_spice' => [
            'role' => 'tax', 'category' => 'meat',
        ]]);
        $this->assertSame(32, SaveCeilings::growthPerTick($this->houses(20)));
    }

    public function test_population_is_capped_by_capacity(): void
    {
        $tiles = $this->houses(1);

        $r = SaveCeilings::clamp($this->state(0, 50, 100), $this->state(0, 0, 0), $tiles, $tiles, 60);

        $this->assertSame(12, $r['population']);
        $this->assertContains('population', $r['clamped']);
    }

    /** Capacity counts each building that can have stood: a level rise replaces, a rebuild adds. */
    public function test_the_window_is_bounded_per_cell(): void
    {
        $house = fn (int $level, string $size = 'small') => ['x' => 1, 'y' => 1, 'type' => 'residential',
            'building' => null, 'size' => $size, 'level' => $level];
        $held = fn (array $from, array $to) => SaveCeilings::clamp(
            $this->state(0, 999, 100), $this->state(0, 0, 0), [$from], [$to], 60, 0, SaveSpend::added([$from], [$to]),
        )['population'];

        $this->assertSame(24, $held($house(1), $house(3)), 'raised in place: once, at the new level');
        $this->assertSame(30, $held($house(2), $house(1)), 'demolished and bought again: both');
        $this->assertSame(72, $held($house(1), $house(1, 'medium')), 'replaced by another size: both');
    }

    public function test_population_declines_are_never_clamped(): void
    {
        $tiles = $this->houses(1);

        $r = SaveCeilings::clamp($this->state(0, 70, 100), $this->state(0, 80, 100), $tiles, $tiles, 60);

        $this->assertSame(70, $r['population']);
        $this->assertNotContains('population', $r['clamped']);
    }

    public function test_the_other_bounds_use_the_clamped_tick_count(): void
    {
        $tiles = $this->houses(1);

        // 0 s elapsed: the tick ceiling is 0 + 10 slack. The posted 1000 ticks
        // are cut to 10, and the treasury is bounded by those 10 ticks
        // (floor(10 * 10 * 1.25) = 125), not by the 1000 that were posted.
        $r = SaveCeilings::clamp($this->state(5000, 12, 1000), $this->state(0, 0, 0), $tiles, $tiles, 0);

        $this->assertSame(10, $r['tick_count']);
        $this->assertSame(125, $r['treasury']);
        $this->assertSame(12, $r['population']);
        $this->assertSame(['tick_count', 'treasury'], $r['clamped']);
    }

    public function test_max_daily_tax_and_capacity_scale_with_size(): void
    {
        $tiles = [['type' => 'residential', 'size' => 'medium'], ['type' => 'well', 'size' => null], ['type' => 'residential', 'size' => null]];

        // medium = 5 households, null = default (small = 1).
        $this->assertSame(60, SaveCeilings::maxDailyTax($tiles));
        $this->assertSame(72, SaveCeilings::capacity($tiles));
    }

    public function test_levels_raise_a_homes_tax_and_capacity(): void
    {
        $tiles = [
            ['type' => 'residential', 'size' => 'small', 'level' => 3],
            ['type' => 'residential', 'size' => 'medium', 'level' => 2],
            ['type' => 'residential', 'size' => 'small'],
        ];

        // 20 + 75 + 10, and 24 + 90 + 12.
        $this->assertSame(105, SaveCeilings::maxDailyTax($tiles));
        $this->assertSame(126, SaveCeilings::capacity($tiles));
        $this->assertSame(SaveCeilings::growthPerTick($this->houses(3)), SaveCeilings::growthPerTick($tiles));
    }

    public function test_the_best_souk_in_the_layout_multiplies_every_home_once(): void
    {
        $home = ['type' => 'residential', 'size' => 'small', 'level' => 3, 'building' => null];
        $souk = fn (int $level) => ['type' => 'service', 'size' => 'small', 'level' => $level, 'building' => 'souk_wool'];

        $this->assertSame(22, SaveCeilings::maxDailyTax([$home, $souk(2)]));
        $this->assertSame(24, SaveCeilings::maxDailyTax([$home, $souk(2), $souk(3), $souk(1)]), 'no stacking');

        // Only a souk trades: a level on anything else is worth nothing.
        $well = ['type' => 'service', 'size' => 'medium', 'level' => 3, 'building' => 'well'];
        $this->assertSame(20, SaveCeilings::maxDailyTax([$home, $well]));
    }

    /** Only a town with a seat can set High, so only its ceiling allows for it. */
    public function test_a_city_hall_raises_the_tax_ceiling_to_the_high_rate(): void
    {
        $home = ['type' => 'residential', 'size' => 'small', 'level' => 2, 'building' => null];
        $souk = ['type' => 'service', 'size' => 'small', 'level' => 2, 'building' => 'souk_wool'];
        $hall = ['type' => 'service', 'size' => 'small', 'level' => 1, 'building' => 'city_hall'];
        $layout = [...array_fill(0, 5, $home), $souk];

        // round(10 * 1.5 * 1.1) = 17 a house; at High round(19.8) = 20, house by
        // house: the town's total rounded once would be 99.
        $this->assertSame(85, SaveCeilings::maxDailyTax($layout));
        $this->assertSame(100, SaveCeilings::maxDailyTax([...$layout, $hall]));
    }

    public function test_finished_research_raises_the_tax_and_room_ceilings(): void
    {
        $tiles = $this->houses(10);

        $this->assertSame(100, SaveCeilings::maxDailyTax($tiles));
        $this->assertSame(120, SaveCeilings::maxDailyTax($tiles, 0.2));
        $this->assertSame(120, SaveCeilings::capacity($tiles));
        $this->assertSame(140, SaveCeilings::capacity($tiles, 0.15));
    }
}
