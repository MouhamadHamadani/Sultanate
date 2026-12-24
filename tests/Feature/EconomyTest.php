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
        // it somewhere, a souk to collect from and the grove that supplies it, a
        // short street, and enough houses to be worth collecting from. At 1,500 this bought the well and
        // two houses, and the opening minutes were spent waiting for tax rather
        // than building — which is the bug this figure now stands for.
        //
        // Priced at the tier a player is actually given, not at the catalog
        // number: those are the same today, because the default tier is the 1.0
        // anchor, and this is what will notice if that ever stops being true.
        $sizes = config('sultanate.sizes');
        $tier = $sizes[config('sultanate.default_size')];
        $at = fn (array $x, int $n = 1) => $n * round($x['cost'] * (($x['sizes'] ?? false) ? $tier['cost'] : 1));

        $opening = $at($p['well'])
            + $at($p['channel'], 4)
            + $at($p['souk_dates'])
            + $at($p['date_grove'])
            + $at($p['road'], 8)
            + $at($p['housing'], 6);

        $this->assertGreaterThanOrEqual(
            $opening,
            config('sultanate.starting_treasury'),
            'a new town must afford a well, a channel, a supplied souk, a street and a few houses, or it cannot begin',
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

        // The 1.0 anchor is the base 1x1 unit, and the base unit is the tier a
        // tool starts on — which is what makes the price the BUILD panel prints
        // beside each placeable the price you actually pay for it.
        $this->assertSame(config('sultanate.default_size'), array_key_first($sizes));
        $this->assertSame(1, $sizes['small']['footprint'], 'the anchor tier must be the one-cell one');

        foreach (['cost', 'upkeep', 'households', 'radius'] as $key) {
            $this->assertSame(1.0, $sizes['small'][$key], "small is the catalog {$key}, unscaled");
        }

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

    public function test_every_tier_is_worth_the_cells_it_stands_on(): void
    {
        // The bug this stands for: every tier now occupies a real NxN block, so
        // the comparison that decides whether a tier is worth building is
        // against N² base units on the same ground. The first time large grew a
        // footprint it kept the multipliers it had had as a 1x1 and lost that
        // comparison outright — fewer people AND less income, on four times the
        // land. A tier nobody should ever choose is worse than no tier at all,
        // and there is now more than one tier that can fall into it.
        $sizes = config('sultanate.sizes');
        $tax = config('sultanate.tick.tax_per_watered_home');
        $residents = config('sultanate.tick.residents_per_home');
        $growth = config('sultanate.tick.growth_per_tick');
        $house = $this->placeables()['housing'];

        $plot = fn (string $id, int $n) => [
            'cost' => $n * round($house['cost'] * $sizes[$id]['cost']),
            'households' => $n * $sizes[$id]['households'],
            'net' => $n * (round($tax * $sizes[$id]['households']) - round($house['upkeep'] * $sizes[$id]['upkeep'])),
            // A house takes one person a day whatever its size, so a block of
            // cottages fills faster than one big plot. Only until the town-wide
            // `tick.arrivals` cap binds, which this leaves out.
            'days' => ($n * $sizes[$id]['households'] * $residents) / ($n * $growth),
        ];

        $base = array_key_first($sizes);

        foreach ($sizes as $id => $s) {
            if ($id === $base) {
                continue;
            }

            $span = $s['footprint'];
            $this->assertGreaterThan(1, $span, "[{$id}] sits above the base tier so it must span a block");

            $big = $plot($id, 1);
            $cottages = $plot($base, $span ** 2);
            $why = "[{$id}] against {$span}x{$span} = ".($span ** 2)." base units on the same ground";

            $this->assertGreaterThan($cottages['households'], $big['households'], "{$why}: must hold more people");
            $this->assertGreaterThan($cottages['net'], $big['net'], "{$why}: must out-earn them, or the land buys nothing");

            // And it is not free. Both prices are deliberate: more money up
            // front, and far longer to fill.
            $this->assertGreaterThan($cottages['cost'], $big['cost'], "{$why}: density is paid for up front");
            $this->assertGreaterThan(
                $cottages['days'],
                $big['days'],
                "{$why}: the trade is density against fill speed — if it also filled faster it would simply be better",
            );

            // And payback still lands in the band every other tier lands in.
            $payback = $big['cost'] / $big['net'];
            $this->assertGreaterThanOrEqual(4, $payback, "[{$id}] repaying instantly makes expansion a non-decision");
            $this->assertLessThanOrEqual(30, $payback, "[{$id}] that never repays makes growth pointless");
        }
    }

    public function test_no_service_tier_is_priced_out_by_its_own_footprint(): void
    {
        // The same multipliers that price housing by households price every
        // service building by reach, and reach is area — so radius² has to
        // track the cost multiplier. Leave radius flat while cost climbs for
        // housing's sake and every bigger service becomes a strictly worse buy
        // than several smaller ones, on top of the cells it eats.
        $sizes = config('sultanate.sizes');
        $base = array_key_first($sizes);

        foreach ($sizes as $id => $s) {
            if ($id === $base) {
                continue;
            }

            $area = $s['radius'] ** 2;

            $this->assertGreaterThan(
                $s['cost'] * 0.75,
                $area,
                "[{$id}] must not cost far more per covered cell than the tier below it",
            );
            $this->assertLessThan(
                $s['cost'],
                $area,
                "[{$id}] must not cost less per covered cell either — the ground it takes is the price of the reach, not a bonus on top",
            );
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
                'souk_meat', 'souk_wool', 'souk_dates', 'souk_fish',
                'date_grove', 'livestock_farm', 'camel_yard', 'fishing_dock',
                'watchtower', 'hakim', 'mosque', 'school', 'library', 'city_hall', 'garden',
            ],
            $ids,
        );

        foreach ($this->placeables() as $id => $p) {
            $this->assertArrayHasKey('tile', $p, "[{$id}] needs a tile type");
            $this->assertArrayHasKey('role', $p, "[{$id}] needs a role");
            $this->assertContains($p['tile'], ['road', 'residential', 'water', 'service']);
            $this->assertContains($p['role'], ['water', 'tax', 'order', 'supply', 'civic', null]);

            // game.blade.php groups the BUILD panel straight off this key, so a
            // placeable without one renders under a blank heading.
            $this->assertContains(
                $p['group'] ?? null,
                ['infrastructure', 'housing', 'trade', 'supply', 'services'],
                "[{$id}] needs a BUILD panel group",
            );
        }

        // `group` is the panel heading; `category` is the trade good a souk
        // carries. Two different things that would collide on one key, which is
        // why the second name exists — see the note in config/sultanate.php.
        $this->assertSame(
            ['meat', 'wool', 'dates', 'fish'],
            array_values(array_filter(array_column($this->placeables(), 'category'))),
        );
    }

    /** The four souks, keyed by category. */
    private function souks(): array
    {
        return array_filter($this->placeables(), fn ($p) => ($p['category'] ?? null) !== null);
    }

    public function test_the_four_souks_are_one_building_in_four_flavours(): void
    {
        $souks = $this->souks();

        $this->assertSame(['meat', 'wool', 'dates', 'fish'], array_column($souks, 'category'));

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

        // With no producer a souk sits at half tax for good; with two, the
        // inspector names only the first.
        $producers = array_count_values(array_filter(array_column($this->placeables(), 'supplies')));

        foreach ($souks as $id => $souk) {
            $this->assertSame(1, $producers[$souk['category']] ?? 0, "[{$id}] needs exactly one producer of its good");
        }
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

    public function test_the_arrivals_table_is_readable_and_never_stalls_a_town(): void
    {
        // arrivalsOn() in tick.js takes the last band the population has reached.
        $table = config('sultanate.tick.arrivals');
        $this->assertSame(0, $table[0][0], 'an empty town needs a rate too');

        $from = array_column($table, 0);
        $ascending = array_unique($from);
        sort($ascending);
        $this->assertSame($ascending, $from, 'bands must ascend');

        foreach ($table as [$population, $per10]) {
            // Under one person a day some days bring nobody, and a town with
            // room and order would look stuck.
            $this->assertGreaterThanOrEqual(10, $per10, "band from {$population}");
        }
    }

    public function test_only_housing_and_souks_have_levels(): void
    {
        $leveled = array_keys(array_filter($this->placeables(), fn ($p) => $p['levels'] ?? false));

        $this->assertSame(['housing', 'souk_meat', 'souk_wool', 'souk_dates', 'souk_fish'], $leveled);

        $ranks = array_column(config('sultanate.ranks'), 'id');
        foreach (config('sultanate.levels') as $level) {
            $this->assertContains($level['rank'], $ranks);
        }
    }

    public function test_an_upgrade_pays_back_slower_than_a_new_house(): void
    {
        $levels = config('sultanate.levels');
        $house = $this->placeables()['housing'];
        $tax = config('sultanate.tick.tax_per_watered_home');

        // An upgrade needs no land, road, channel, souk or patrol, so it has to
        // be the slower return — against 7.5 days for a new house.
        foreach ([2 => 11.25, 3 => 15.0] as $n => $days) {
            $step = $levels[$n];
            $prev = $levels[$n - 1];
            $net = $tax * ($step['tax'] - $prev['tax']) - $house['upkeep'] * ($step['upkeep'] - $prev['upkeep']);

            $this->assertEqualsWithDelta($days, $house['cost'] * $step['cost'] / $net, 1e-9, "level {$n}");
        }
    }

    public function test_a_souks_reach_never_outgrows_what_was_paid_for_it(): void
    {
        $paid = 1.0;
        foreach (config('sultanate.levels') as $n => $level) {
            $paid += $level['cost'];
            $this->assertLessThanOrEqual($paid, $level['radius'] ** 2, "level {$n}");
        }
    }
}
