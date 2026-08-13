<?php

namespace Tests\Feature;

use Tests\TestCase;

/**
 * Guards on the shape of the economy rather than on its exact numbers.
 *
 * The costs in config/sultanate.php are meant to be retuned freely; these are
 * the properties that must survive the retuning, each one standing for a bug
 * the balance pass actually fixed.
 */
class EconomyTest extends TestCase
{
    private function placeables(): array
    {
        return config('sultanate.placeables');
    }

    public function test_every_placeable_costs_something(): void
    {
        foreach ($this->placeables() as $id => $p) {
            $this->assertGreaterThan(0, $p['cost'], "[{$id}] must cost something to build");
            $this->assertGreaterThanOrEqual(0, $p['upkeep'], "[{$id}] cannot have negative upkeep");
        }
    }

    public function test_no_service_building_is_free_to_run(): void
    {
        // The bug this stands for: the souk cost 95, had no upkeep, and
        // multiplied tax over a radius — so the optimum was to carpet the map
        // in them. A structure that only ever gives must cost something to keep.
        foreach ($this->placeables() as $id => $p) {
            if ($p['building'] === null) {
                continue;
            }
            $this->assertGreaterThan(0, $p['upkeep'], "service building [{$id}] must have upkeep");
        }
    }

    public function test_a_served_house_is_worth_building(): void
    {
        $tax = config('sultanate.tick.tax_per_watered_home');
        $house = $this->placeables()['housing'];

        $this->assertGreaterThan(
            $house['upkeep'],
            $tax,
            'a fed, souk-covered house must earn more than it costs to run, or nothing is ever worth building',
        );

        // And it should pay for itself in a sensible span rather than instantly.
        $payback = $house['cost'] / ($tax - $house['upkeep']);
        $this->assertGreaterThanOrEqual(4, $payback, 'housing that repays instantly makes expansion a non-decision');
        $this->assertLessThanOrEqual(30, $payback, 'housing that never repays makes growth pointless');
    }

    public function test_an_unserved_house_is_a_liability(): void
    {
        // Sprawl has to cost something. A house outside every souk earns
        // nothing, so its upkeep is the entire price of building it badly.
        $this->assertGreaterThan(0, $this->placeables()['housing']['upkeep']);
    }

    public function test_a_new_town_can_afford_to_start(): void
    {
        $p = $this->placeables();
        $opening = $p['well']['cost'] + (3 * $p['channel']['cost']) + (5 * $p['housing']['cost']);

        $this->assertGreaterThanOrEqual(
            $opening,
            config('sultanate.starting_treasury'),
            'a new town must afford a well, a short channel and a few houses, or it cannot begin',
        );
    }

    public function test_order_buildings_are_priced_by_their_reach(): void
    {
        $p = $this->placeables();
        $order = array_filter($p, fn ($x) => $x['role'] === 'order');

        // Sort by radius; cost and upkeep must both rise with it, otherwise one
        // of them is strictly dominated and the choice is fake.
        uasort($order, fn ($a, $b) => $a['radius'] <=> $b['radius']);

        $prev = null;
        foreach ($order as $id => $x) {
            if ($prev) {
                $this->assertGreaterThan($prev['cost'], $x['cost'], "[{$id}] reaches further so must cost more");
                $this->assertGreaterThan($prev['upkeep'], $x['upkeep'], "[{$id}] reaches further so must cost more to run");
            }
            $prev = $x;
        }
    }

    public function test_a_small_house_is_not_simply_a_cheaper_full_house(): void
    {
        // The bug this stands for: scaling only cost and upkeep while tax stayed
        // a flat per-house figure. A small house then paid the same tax for half
        // the outlay, so the optimum was to build nothing else, and the tier
        // system became a strictly-dominant button rather than a trade.
        $sizes = config('sultanate.sizes');
        $tax = config('sultanate.tick.tax_per_watered_home');
        $house = $this->placeables()['housing'];

        $perDay = [];
        foreach ($sizes as $id => $s) {
            $income = round($tax * $s['households']);
            $cost = round($house['cost'] * $s['cost']);
            $upkeep = round($house['upkeep'] * $s['upkeep']);

            $this->assertGreaterThan($upkeep, $income, "[{$id}] housing must out-earn its own upkeep");
            $perDay[$id] = $cost / ($income - $upkeep);
        }

        // Payback must land in the same band for every tier — what a bigger
        // house buys is land, not a better return.
        $this->assertLessThan(
            2.5,
            max($perDay) - min($perDay),
            'one housing tier pays back far faster than the others: '.json_encode($perDay),
        );
    }

    public function test_every_size_tier_scales_the_whole_bill(): void
    {
        $sizes = config('sultanate.sizes');

        $this->assertSame(['small', 'medium', 'large'], array_keys($sizes));
        $this->assertSame(1.0, $sizes['medium']['cost'], 'medium is the catalog price, unscaled');

        $prev = null;
        foreach ($sizes as $id => $s) {
            foreach (['households', 'cost', 'upkeep', 'radius', 'min_pop', 'scale', 'lift'] as $key) {
                $this->assertArrayHasKey($key, $s, "[{$id}] is missing [{$key}]");
            }

            // A tier that held more people without costing more to run would
            // make every smaller tier pointless.
            if ($prev) {
                foreach (['households', 'cost', 'upkeep', 'radius'] as $key) {
                    $this->assertGreaterThan($prev[$key], $s[$key], "[{$id}] must scale [{$key}] upward");
                }
            }
            $prev = $s;
        }
    }

    public function test_the_client_and_server_share_one_catalog(): void
    {
        // game.blade.php serialises this config straight into the boot payload,
        // so the sim cannot drift from what the server validates against.
        $ids = array_keys($this->placeables());

        $this->assertSame(
            [
                'road', 'housing', 'channel', 'well',
                'souk_meat', 'souk_wool', 'souk_dates',
                'watchtower', 'hakim', 'mosque', 'garden',
            ],
            $ids,
        );

        foreach ($this->placeables() as $id => $p) {
            $this->assertArrayHasKey('tile', $p, "[{$id}] needs a tile type");
            $this->assertArrayHasKey('role', $p, "[{$id}] needs a role");
            $this->assertContains($p['tile'], ['road', 'residential', 'water', 'service']);
            $this->assertContains($p['role'], ['water', 'tax', 'order', null]);
        }
    }

    /** The three souks, keyed by category. */
    private function souks(): array
    {
        return array_filter($this->placeables(), fn ($p) => ($p['category'] ?? null) !== null);
    }

    public function test_the_three_souks_are_one_building_in_three_flavours(): void
    {
        $souks = $this->souks();

        $this->assertSame(['meat', 'wool', 'dates'], array_column($souks, 'category'));

        // Every economic figure identical, deliberately. The moment one
        // category is cheaper or reaches further, the choice stops being "which
        // goods does this quarter want" and becomes "which souk is best".
        foreach (['cost', 'upkeep', 'radius', 'role', 'tile', 'sizes'] as $key) {
            $this->assertCount(
                1,
                array_unique(array_column($souks, $key)),
                "the souk variants must not differ on [{$key}]",
            );
        }

        // And each needs its own building_type: that string is all a service
        // tile persists, so variants sharing one would come back from a save as
        // whichever the catalog listed last, losing the category outright.
        $types = array_column($souks, 'building');
        $this->assertSame($types, array_unique($types), 'each souk variant needs a distinct building type');
    }

    public function test_a_second_souk_category_cannot_pay_for_itself(): void
    {
        // The exploit this stands for, in the shape the original souk had it:
        // if covering a house with more souks earned more, the optimum would be
        // to carpet the map again. Categories are bought out of profit — the
        // tax config has no per-category term at all, so three stalls over one
        // house collect exactly what one does while billing three upkeeps.
        $tick = config('sultanate.tick');
        $souks = $this->souks();

        $this->assertArrayNotHasKey('tax_per_category', $tick);
        $this->assertGreaterThan(0, array_sum(array_column($souks, 'upkeep')));

        // And the growth bonus is a bonus: never negative, and capped low
        // enough that all three together cannot double a quarter's growth.
        $bonus = $tick['growth_bonus_per_category'];
        $this->assertGreaterThan(0, $bonus, 'a zero bonus makes the whole mechanic invisible');
        $this->assertLessThan(
            1 / count($souks),
            $bonus,
            'covering a house with every good must not double its growth, or souks become the only building that matters',
        );
    }

    public function test_a_home_with_every_good_is_never_worse_off(): void
    {
        // Happiness may only ever add. A formula that penalised a quarter for
        // missing a good would read as an invisible tax on a player who has
        // simply not built that stall yet — the same complaint the pre-upkeep
        // souk economy generated, from the opposite direction.
        $bonus = config('sultanate.tick.growth_bonus_per_category');
        $base = config('sultanate.tick.growth_per_tick');

        $growth = fn (int $goods) => $base * (1 + $bonus * $goods);

        $this->assertSame($growth(0), (float) $base, 'no goods in reach must behave exactly as before categories existed');

        for ($goods = 1; $goods <= count($this->souks()); $goods++) {
            $this->assertGreaterThan($growth($goods - 1), $growth($goods), "[{$goods} goods] must not be worse than fewer");
        }
    }
}
