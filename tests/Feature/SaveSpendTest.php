<?php

namespace Tests\Feature;

use App\Support\SaveSpend;
use Tests\TestCase;

class SaveSpendTest extends TestCase
{
    private function tile(string $what, int $x = 0, int $y = 0, ?string $size = 'small', ?int $level = 1): array
    {
        $p = config("sultanate.placeables.$what");

        return ['x' => $x, 'y' => $y, 'type' => $p['tile'], 'building' => $p['building'], 'size' => $size, 'level' => $level];
    }

    private function without(array $tile, string ...$keys): array
    {
        return array_diff_key($tile, array_flip($keys));
    }

    public function test_an_unchanged_layout_adds_and_costs_nothing(): void
    {
        $tiles = [$this->tile('road', 0, 0, 'medium'), $this->tile('housing', 1, 0, 'large', 3), $this->tile('well', 2, 0, 'medium')];

        $this->assertSame([], SaveSpend::added($tiles, $tiles));
        $this->assertSame(0, SaveSpend::spend($tiles, $tiles));
        $this->assertSame(0, SaveSpend::spend($tiles, []), 'demolishing is never refunded');
    }

    public function test_size_is_nothing_on_a_placeable_without_tiers(): void
    {
        // Grid#clear and Grid#place store 'medium' there, the seeder 'small'.
        foreach (['road', 'channel', 'well', 'garden'] as $what) {
            $this->assertSame([], SaveSpend::added([$this->tile($what, 0, 0, 'small')], [$this->tile($what, 0, 0, 'medium')]), $what);
        }
    }

    public function test_a_new_tile_is_added_and_carries_where_it_came_from(): void
    {
        $house = $this->tile('housing', 3, 4);

        $added = SaveSpend::added([], [$house]);

        $this->assertCount(1, $added);
        $this->assertNull($added[0]['from']);
        $this->assertSame(60, SaveSpend::spend([], [$house]));
    }

    public function test_cost_matches_the_catalog_at_every_tier_and_level(): void
    {
        $this->assertSame(10, SaveSpend::cost($this->tile('road', 0, 0, 'large')));
        $this->assertSame(25, SaveSpend::cost($this->tile('channel', 0, 0, 'medium')));
        $this->assertSame(350, SaveSpend::cost($this->tile('well', 0, 0, 'large', 3)), 'no tiers, no levels');
        $this->assertSame(45, SaveSpend::cost($this->tile('garden', 0, 0, 'medium')));
        $this->assertSame(60, SaveSpend::cost($this->tile('housing')));
        $this->assertSame(105, SaveSpend::cost($this->tile('housing', 0, 0, 'small', 2)));
        $this->assertSame(165, SaveSpend::cost($this->tile('housing', 0, 0, 'small', 3)));
        $this->assertSame(1815, SaveSpend::cost($this->tile('housing', 0, 0, 'large', 3)), '660 + 495 + 660');
        $this->assertSame(605, SaveSpend::cost($this->tile('souk_wool', 0, 0, 'small', 3)), '220 + 165 + 220');
        $this->assertSame(5280, SaveSpend::cost($this->tile('watchtower', 0, 0, 'large')));
        $this->assertSame(0, SaveSpend::cost(['type' => 'service', 'building' => null, 'size' => 'small', 'level' => 1]));
    }

    public function test_an_upgrade_costs_only_the_steps_taken(): void
    {
        $from = $this->tile('housing', 0, 0, 'medium', 1);

        $this->assertSame(525, SaveSpend::spend([$from], [$this->tile('housing', 0, 0, 'medium', 3)]), '225 + 300');
        $this->assertSame(300, SaveSpend::spend([$this->tile('housing', 0, 0, 'medium', 2)], [$this->tile('housing', 0, 0, 'medium', 3)]));
    }

    public function test_a_replacement_or_a_rebuild_is_charged_in_full(): void
    {
        $stored = [$this->tile('housing', 0, 0, 'small', 3)];

        // Another placeable, another tier, and the same one rebuilt lower.
        $this->assertSame(350, SaveSpend::spend($stored, [$this->tile('well', 0, 0, 'medium')]));
        $this->assertSame(300, SaveSpend::spend($stored, [$this->tile('housing', 0, 0, 'medium')]));
        $this->assertSame(60, SaveSpend::spend($stored, [$this->tile('housing')]));
        // A different souk is a different building, level for level.
        $this->assertSame(385, SaveSpend::spend([$this->tile('souk_meat')], [$this->tile('souk_wool', 0, 0, 'small', 2)]));
    }

    public function test_an_omitted_size_or_level_is_inherited_for_the_same_placeable(): void
    {
        $stored = [$this->tile('housing', 0, 0, 'large', 3)];
        $old = $this->without($this->tile('housing'), 'size', 'level');

        $this->assertSame([], SaveSpend::added($stored, [$old]));
        $this->assertSame([], SaveSpend::added($stored, [['size' => null] + $old]));

        // On new ground it is the default tier at level 1.
        $this->assertSame(60, SaveSpend::spend([], [$old]));
        // And nothing is inherited from a different building.
        $this->assertSame(60, SaveSpend::spend([$this->tile('souk_meat', 0, 0, 'large', 3)], [$old]));
    }

    private function kinds(array $stored, array $posted, int $peak, int $w = 12, int $h = 12): array
    {
        return array_map(fn ($i) => "{$i['kind']}@{$i['x']},{$i['y']}", SaveSpend::illegal($stored, $posted, $w, $h, $peak));
    }

    public function test_a_block_leaving_the_grid_is_outside(): void
    {
        $this->assertSame(['outside@11,0'], $this->kinds([], [$this->tile('housing', 11, 0, 'medium')], 0));
        $this->assertSame([], $this->kinds([], [$this->tile('housing', 10, 10, 'medium'), $this->tile('housing', 11, 0)], 0));
    }

    public function test_a_block_on_another_building_is_an_overlap(): void
    {
        $big = $this->tile('housing', 2, 2, 'medium');
        $inside = $this->tile('road', 3, 3, 'medium');
        $beside = $this->tile('road', 4, 3, 'medium');

        // The standing building wins, wherever it falls in y,x order.
        $this->assertSame(['overlap@3,3'], $this->kinds([$big], [$big, $inside, $beside], 0));
        $this->assertSame(['overlap@0,1'], $this->kinds(
            [$this->tile('road', 1, 2)],
            [$this->tile('housing', 0, 1, 'medium'), $this->tile('road', 1, 2)],
            0,
        ));
        // Two new ones: the first in y,x order stands.
        $this->assertSame(['overlap@3,3'], $this->kinds([], [$inside, $big], 0));
        $this->assertSame([], $this->kinds([], [$big, $beside], 0));
    }

    public function test_a_standing_block_that_leaves_the_grid_claims_only_its_anchor(): void
    {
        // Grid#_stampAnchors stamps nothing for such a legacy building, so the
        // client lets a player build beside it. It must not be flagged here.
        $legacy = $this->tile('housing', 11, 0, 'medium');

        $this->assertSame([], $this->kinds([$legacy], [$legacy, $this->tile('road', 11, 1, 'medium')], 0));
    }

    public function test_standing_buildings_are_never_checked(): void
    {
        $stored = [$this->tile('mosque', 0, 0, 'large'), $this->tile('housing', 1, 1, 'small', 3)];

        $this->assertSame([], $this->kinds($stored, $stored, 0));
    }

    public function test_a_placeable_above_the_rank_is_flagged(): void
    {
        $this->assertSame(['rank@0,0'], $this->kinds([], [$this->tile('mosque')], 599));
        $this->assertSame([], $this->kinds([], [$this->tile('mosque')], 600));
        $this->assertSame(['rank@0,0'], $this->kinds([], [$this->tile('souk_meat')], 99));
        $this->assertSame([], $this->kinds([], [$this->tile('souk_meat')], 100));
    }

    public function test_a_tier_above_the_peak_is_flagged(): void
    {
        $this->assertSame(['size@0,0'], $this->kinds([], [$this->tile('housing', 0, 0, 'large')], 599));
        $this->assertSame([], $this->kinds([], [$this->tile('housing', 0, 0, 'large')], 600));
        // Roads have no tiers, whatever string they carry.
        $this->assertSame([], $this->kinds([], [$this->tile('road', 0, 0, 'large')], 0));
    }

    public function test_a_level_above_the_rank_is_flagged(): void
    {
        $at = fn (int $level) => [$this->tile('housing', 0, 0, 'small', $level)];

        $this->assertSame(['level@0,0'], $this->kinds($at(1), $at(2), 99));
        $this->assertSame([], $this->kinds($at(1), $at(2), 100));
        $this->assertSame(['level@0,0'], $this->kinds($at(1), $at(3), 299));
        $this->assertSame([], $this->kinds($at(1), $at(3), 300));
        // A new building at a locked level too.
        $this->assertSame(['level@0,0'], $this->kinds([], $at(2), 99));
        // Nothing without levels may pass 1.
        $this->assertSame(['level@0,0'], $this->kinds([], [$this->tile('well', 0, 0, 'medium', 2)], 600));
    }

    public function test_a_new_dock_must_have_the_river_beside_it(): void
    {
        $dock = fn (int $x, int $y) => $this->tile('fishing_dock', $x, $y);
        $at = fn (array $stored, array $posted, ?\Closure $river) => array_column(
            SaveSpend::illegal($stored, $posted, 12, 12, 100, null, $river), 'kind',
        );
        $river = fn (int $x, int $y) => $x === 5 && $y === 5;

        foreach ([[4, 5], [6, 5], [5, 4], [5, 6]] as [$x, $y]) {
            $this->assertSame([], $at([], [$dock($x, $y)], $river), "beside, at $x,$y");
        }
        // A corner is not a side.
        $this->assertSame(['river'], $at([], [$dock(4, 4)], $river));
        // No river anywhere: an open grid.
        $this->assertSame(['river'], $at([], [$dock(4, 5)], null));
        // Off the grid is never asked: a string offset would wrap round to another row.
        $outside = fn (int $x, int $y) => $x < 0 || $y < 0 || $x >= 12 || $y >= 12;
        $this->assertSame(['river'], $at([], [$dock(0, 0)], $outside));
        $this->assertSame(['river'], $at([], [$dock(11, 11)], $outside));
        // A standing dock is not checked, and nothing else needs the river.
        $this->assertSame([], $at([$dock(1, 1)], [$dock(1, 1)], null));
        $this->assertSame([], $at([], [$this->tile('date_grove', 1, 1)], null));
    }

    public function test_a_level_only_change_checks_only_the_level(): void
    {
        // A souk_meat standing at a peak of 0: upgrading it is one fault, not two.
        $at = fn (int $level) => [$this->tile('souk_meat', 0, 0, 'large', $level)];

        $this->assertSame(['level@0,0'], $this->kinds($at(1), $at(2), 0));
    }

    public function test_the_school_and_city_hall_are_charged(): void
    {
        $this->assertSame(400, SaveSpend::cost($this->tile('school')));
        $this->assertSame(2000, SaveSpend::cost($this->tile('school', 0, 0, 'medium')));
        $this->assertSame(600, SaveSpend::cost($this->tile('city_hall', 0, 0, 'medium')), 'one size');
        $this->assertSame(1000, SaveSpend::spend([], [$this->tile('school'), $this->tile('city_hall', 1, 0)]));
    }

    public function test_more_of_a_building_than_its_limit_is_flagged(): void
    {
        $hall = fn (int $x, int $y) => $this->tile('city_hall', $x, $y);

        // Two new ones: the first in y,x order stands.
        $this->assertSame(['limit@0,5'], $this->kinds([], [$hall(0, 5), $hall(5, 0)], 100));
        // The standing one wins, wherever the new one falls.
        $this->assertSame(['limit@0,0'], $this->kinds([$hall(5, 5)], [$hall(0, 0), $hall(5, 5)], 100));
        // Standing buildings are never checked, two of them included.
        $this->assertSame([], $this->kinds([$hall(0, 0), $hall(1, 0)], [$hall(0, 0), $hall(1, 0)], 100));
        // Demolished and built elsewhere in one window: still one.
        $this->assertSame([], $this->kinds([$hall(0, 0)], [$hall(5, 5)], 100));
        // Nothing without a limit is counted.
        $this->assertSame([], $this->kinds([], [$this->tile('school', 0, 0), $this->tile('school', 1, 0)], 100));
    }
}
