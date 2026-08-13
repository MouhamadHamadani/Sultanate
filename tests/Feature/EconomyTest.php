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

        // The whole opening, not a fragment of it: a well, the channel to carry
        // it somewhere, a souk to collect from, a short street, and enough
        // houses to be worth collecting from. At 1,500 this bought the well and
        // two houses, and the opening minutes were spent waiting for tax rather
        // than building — which is the bug this figure now stands for.
        $opening = $p['well']['cost']
            + (4 * $p['channel']['cost'])
            + $p['souk_dates']['cost']
            + (8 * $p['road']['cost'])
            + (6 * $p['housing']['cost']);

        $this->assertGreaterThanOrEqual(
            $opening,
            config('sultanate.starting_treasury'),
            'a new town must afford a well, a channel, a souk, a street and a few houses, or it cannot begin',
        );

        // And not so much that it never has to earn. Treasury is the pressure
        // the whole economy runs on; four openings' worth removes it.
        $this->assertLessThan(
            $opening * 4,
            config('sultanate.starting_treasury'),
            'a town that opens rich never has to think about tax',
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
            foreach (['households', 'cost', 'upkeep', 'radius', 'footprint', 'min_pop', 'scale', 'lift'] as $key) {
                $this->assertArrayHasKey($key, $s, "[{$id}] is missing [{$key}]");
            }

            // A tier that held more people without costing more to run would
            // make every smaller tier pointless.
            if ($prev) {
                foreach (['households', 'cost', 'upkeep', 'radius'] as $key) {
                    $this->assertGreaterThan($prev[$key], $s[$key], "[{$id}] must scale [{$key}] upward");
                }

                // Footprint is the one column that may hold flat — small and
                // medium are both 1x1 — but it must never shrink, or a tier
                // upgrade could not be placed where the tier below it fits.
                $this->assertGreaterThanOrEqual(
                    $prev['footprint'],
                    $s['footprint'],
                    "[{$id}] must not take less ground than the tier below it",
                );
            }

            $this->assertGreaterThanOrEqual(1, $s['footprint'], "[{$id}] must occupy at least one cell");
            $prev = $s;
        }
    }

    public function test_a_large_house_is_worth_the_four_cells_it_now_costs(): void
    {
        // The bug this stands for: large occupies a real 2x2 as of this batch,
        // so the comparison that decides whether the tier is worth building is
        // against four small houses on the same ground — not against one
        // medium. Under the multipliers it inherited (1.75 households for 1.9x
        // cost) it lost that comparison outright: fewer people AND less income,
        // on four times the land. A tier nobody should ever choose is worse
        // than no tier at all.
        $sizes = config('sultanate.sizes');
        $tax = config('sultanate.tick.tax_per_watered_home');
        $house = $this->placeables()['housing'];

        $span = $sizes['large']['footprint'];
        $this->assertGreaterThan(1, $span, 'this comparison only means anything once large spans a block');

        $plot = fn (string $id, int $n) => [
            'cost' => $n * round($house['cost'] * $sizes[$id]['cost']),
            'households' => $n * $sizes[$id]['households'],
            'net' => $n * (round($tax * $sizes[$id]['households']) - round($house['upkeep'] * $sizes[$id]['upkeep'])),
        ];

        $large = $plot('large', 1);
        $small = $plot('small', $span ** 2);

        $this->assertGreaterThan($small['households'], $large['households'], 'a large house must hold more than the cottages it replaces');
        $this->assertGreaterThan($small['net'], $large['net'], 'and out-earn them, or the land it eats buys nothing');

        // It is not free, though, and both prices are deliberate: more money up
        // front, and — since growth is one household a day per *house*, whatever
        // its size — far longer to fill.
        $this->assertGreaterThan($small['cost'], $large['cost'], 'density has to be paid for up front');

        $residents = config('sultanate.tick.residents_per_home');
        $growth = config('sultanate.tick.growth_per_tick');
        $days = fn (float $households, int $houses) => ($households * $residents) / ($houses * $growth);

        $this->assertGreaterThan(
            $days($small['households'], $span ** 2),
            $days($large['households'], 1),
            'the whole trade is density against fill speed — if large also filled faster it would simply be better',
        );

        // And payback still lands in the band every other tier lands in.
        $payback = $large['cost'] / $large['net'];
        $this->assertGreaterThanOrEqual(4, $payback, 'housing that repays instantly makes expansion a non-decision');
        $this->assertLessThanOrEqual(30, $payback, 'housing that never repays makes growth pointless');
    }

    public function test_a_large_service_building_is_not_priced_out_by_its_own_footprint(): void
    {
        // The same pass that raised large's cost for housing's sake hits every
        // service building, which pays for reach rather than households. Reach
        // is area, so it has to scale against cost by area: leaving radius at
        // 1.35x while cost went to 2.67x would have made every large service a
        // strictly worse buy than two mediums, on top of the 4 cells it eats.
        $sizes = config('sultanate.sizes');

        $area = $sizes['large']['radius'] ** 2;
        $cost = $sizes['large']['cost'];

        $this->assertGreaterThan(
            $cost * 0.75,
            $area,
            'a large service building must not cost far more per covered cell than a medium one',
        );
        $this->assertLessThan(
            $cost,
            $area,
            'nor less — the extra ground it takes has to be the price of the reach, not a bonus on top',
        );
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

            // game.blade.php groups the BUILD panel straight off this key, so a
            // placeable without one renders under a blank heading.
            $this->assertContains(
                $p['group'] ?? null,
                ['infrastructure', 'housing', 'trade', 'services'],
                "[{$id}] needs a BUILD panel group",
            );
        }

        // `group` is the panel heading; `category` is the trade good a souk
        // carries. Two different things that would collide on one key, which is
        // why the second name exists — see the note in config/sultanate.php.
        $this->assertSame(
            ['meat', 'wool', 'dates'],
            array_values(array_filter(array_column($this->placeables(), 'category'))),
        );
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
