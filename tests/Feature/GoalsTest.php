<?php

namespace Tests\Feature;

use App\Models\Town;
use App\Models\User;
use App\Support\Goals;
use App\Support\TownState;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class GoalsTest extends TestCase
{
    use RefreshDatabase;

    private function house(int $x, array $with = []): array
    {
        return $with + ['x' => $x, 'y' => 2, 'type' => 'residential', 'connected_to_water' => true,
            'connected_to_road' => true, 'building' => null, 'size' => 'small', 'level' => 1, 'decay' => 0];
    }

    private function houses(int $n, array $with = []): array
    {
        return array_map(fn ($x) => $this->house($x, $with), range(0, $n - 1));
    }

    private function souk(string $good, int $x, int $level = 1): array
    {
        return ['x' => $x, 'y' => 4, 'type' => 'service', 'connected_to_water' => false,
            'building' => "souk_{$good}", 'size' => 'small', 'level' => $level];
    }

    private function newTown(?string $mode = null): Town
    {
        return Town::startFor(User::factory()->create(), 'Goals', null, null, $mode);
    }

    private function save(Town $town, array $tiles, array $extra = []): TestResponse
    {
        return $this->actingAs($town->user)->postJson(route('towns.save', $town), $extra + [
            'treasury' => 0, 'population' => 0, 'order_level' => 100, 'tick_count' => 0, 'tiles' => $tiles,
        ]);
    }

    private function rawState(Town $town): string
    {
        return DB::table('towns')->where('id', $town->id)->value('state');
    }

    /** Ten houses laid straight into the town's rows, as if saved before goals shipped. */
    private function layHouses(Town $town): void
    {
        $town->tiles()->where('y', 2)->where('x', '<', 10)->update(['type' => 'residential', 'size' => 'small']);
    }

    public function test_the_catalog_of_goals(): void
    {
        $rows = array_map(
            fn ($g) => [$g['id'], $g['chain'], $g['kind'], $g['target'], $g['reward']['coins'], $g['level'] ?? null],
            config('sultanate.goals'),
        );

        $this->assertSame([
            ['people_50', 'people', 'peak', 50, 100, null],
            ['people_100', 'people', 'peak', 100, 150, null],
            ['people_300', 'people', 'peak', 300, 300, null],
            ['people_600', 'people', 'peak', 600, 600, null],
            ['people_1000', 'people', 'peak', 1000, 1200, null],
            ['homes_10', 'building', 'homes', 10, 100, null],
            ['homes_25', 'building', 'homes', 25, 200, null],
            ['souks_3', 'building', 'souk_goods', 3, 300, null],
            ['homes_50', 'building', 'homes', 50, 400, null],
            ['level2_1', 'upgrading', 'level', 1, 200, 2],
            ['level2_5', 'upgrading', 'level', 5, 400, 2],
            ['level3_1', 'upgrading', 'level', 1, 500, 3],
            ['level3_5', 'upgrading', 'level', 5, 900, 3],
        ], $rows);
    }

    public function test_progress_counts_each_kind(): void
    {
        $ruined = config('sultanate.tick.ruined_at');
        $tiles = [
            $this->house(0),
            $this->house(1, ['decay' => $ruined - 1, 'level' => 2]),
            // Rubble: no home, and its level counts for nothing.
            $this->house(2, ['decay' => $ruined, 'level' => 3]),
            $this->souk('meat', 0, 3),
            $this->souk('meat', 1),
            $this->souk('wool', 2),
            // Not a placeable with levels, whatever the row says.
            ['x' => 3, 'y' => 4, 'type' => 'service', 'building' => 'watchtower', 'level' => 3],
        ];

        $progress = Goals::progress($tiles, 70);

        $this->assertSame(70, $progress['people_50']);
        $this->assertSame(70, $progress['people_1000']);
        $this->assertSame(2, $progress['homes_10']);
        $this->assertSame(2, $progress['souks_3']);
        $this->assertSame(2, $progress['level2_1']);
        $this->assertSame(1, $progress['level3_1']);
        $this->assertCount(13, $progress);
    }

    public function test_progress_reads_a_row_without_level_or_decay_as_new(): void
    {
        $progress = Goals::progress([['x' => 0, 'y' => 0, 'type' => 'residential']], 0);

        $this->assertSame(1, $progress['homes_10']);
        $this->assertSame(0, $progress['level2_1']);
    }

    public function test_view_shows_the_first_open_goal_of_each_chain_with_progress_capped(): void
    {
        $view = Goals::view([], $this->houses(12, ['level' => 2]), 70);

        $this->assertSame(
            [['people_50', 50, 50, 100], ['homes_10', 10, 10, 100], ['level2_1', 1, 1, 200]],
            array_map(fn ($g) => [$g['id'], $g['progress'], $g['target'], $g['reward']], $view['show']),
        );
        $this->assertSame(['id', 'chain', 'title', 'progress', 'target', 'reward'], array_keys($view['show'][0]));
        $this->assertSame([], $view['pending']);
    }

    public function test_view_moves_along_each_chain_and_lists_what_is_pending(): void
    {
        $state = [
            'goals_done' => ['people_50', 'homes_10', 'homes_25', 'level2_1', 'level2_5', 'level3_1', 'level3_5'],
            // Out of order and with a goal config no longer knows.
            'goals_pending' => ['homes_10' => 100, 'gone' => 5, 'people_50' => 100],
        ];
        $view = Goals::view($state, [], 70);

        // The third goal of the building chain is the souks, not homes_50.
        $this->assertSame(['people_100', 'souks_3'], array_column($view['show'], 'id'));
        $this->assertSame(['people_50', 'homes_10'], array_column($view['pending'], 'id'));
        $this->assertSame(['id', 'title', 'reward'], array_keys($view['pending'][0]));
        $this->assertSame(100, $view['pending'][0]['reward']);
    }

    public function test_a_goal_is_awarded_once_even_after_demolishing_and_rebuilding(): void
    {
        $state = Goals::award(['kept' => 1], $this->houses(10), 0);

        $this->assertSame(['kept' => 1, 'goals_done' => ['homes_10'], 'goals_pending' => ['homes_10' => 100]], $state);

        // Claimed, so no longer pending; then everything goes and comes back.
        unset($state['goals_pending']['homes_10']);
        $demolished = Goals::award($state, [], 0);
        $rebuilt = Goals::award($demolished, $this->houses(10), 0);

        $this->assertSame($state, $demolished);
        $this->assertSame($state, $rebuilt);
    }

    public function test_baseline_marks_what_is_met_and_pays_nothing(): void
    {
        $state = Goals::baseline(['goals_done' => ['homes_10']], $this->houses(10), 100);

        $this->assertSame(['goals_done' => ['homes_10', 'people_50', 'people_100']], $state);
        $this->assertSame([], Goals::baseline([], [], 0));
    }

    public function test_the_first_save_awards_what_it_reaches(): void
    {
        $town = $this->newTown();

        // No `state` in the payload: the server keeps its own progress anyway.
        $this->save($town, $this->houses(10))
            ->assertOk()
            ->assertJsonPath('goals.pending.0.id', 'homes_10')
            ->assertJsonPath('goals.pending.0.reward', 100)
            ->assertJsonPath('goals.show.1.id', 'homes_25')
            ->assertJsonPath('goals.show.1.progress', 10);

        $town->refresh();
        $this->assertSame(['goals_done' => ['homes_10'], 'goals_pending' => ['homes_10' => 100]], $town->state);
        $this->assertSame(TownState::VERSION, $town->state_version);
        $this->assertSame(0, $town->treasury, 'nothing is paid out yet');

        // The same layout again earns nothing more.
        $this->save($town, $this->houses(10))->assertOk();
        $this->assertSame(['goals_done' => ['homes_10'], 'goals_pending' => ['homes_10' => 100]], $town->fresh()->state);
    }

    public function test_a_save_without_state_keeps_the_rest_of_the_stored_state(): void
    {
        $town = $this->newTown();
        $town->forceFill(['state' => ['kept' => 1]])->save();

        $this->save($town, $this->houses(10))->assertOk();

        $this->assertSame(1, $town->fresh()->state['kept']);
        $this->assertSame(['homes_10'], $town->fresh()->state['goals_done']);
    }

    public function test_a_client_cannot_write_its_own_goal_state(): void
    {
        $town = $this->newTown();
        $this->save($town, $this->houses(10))->assertOk();

        foreach ([
            ['goals_done' => ['people_1000'], 'goals_pending' => ['people_1000' => 999999]],
            ['goals_done' => [], 'goals_pending' => []],
            [],
        ] as $forged) {
            $this->save($town, $this->houses(10), ['state' => $forged])->assertOk();

            $this->assertSame(
                ['goals_done' => ['homes_10'], 'goals_pending' => ['homes_10' => 100]],
                $town->fresh()->state,
            );
        }

        // Nor can it seed goals on a town that has none.
        $empty = $this->newTown();
        $this->save($empty, [], ['state' => ['goals_done' => ['homes_10'], 'goals_pending' => ['homes_10' => 100]]])
            ->assertOk();
        $this->assertSame('{}', $this->rawState($empty));
    }

    public function test_a_doctored_peak_earns_no_goal(): void
    {
        $town = $this->newTown();

        $this->save($town, [$this->house(0)], ['peak_population' => 999999])->assertOk();

        $this->assertSame('{}', $this->rawState($town));
    }

    public function test_goals_are_judged_on_the_layout_as_stored(): void
    {
        config(['sultanate.save_validation.enforce' => true]);
        $town = $this->newTown();

        // A hamlet cannot upgrade, so the level 2 house is dropped.
        $this->save($town, [...$this->houses(10), $this->house(10, ['level' => 2])])->assertOk();

        $this->assertSame(['homes_10'], $town->fresh()->state['goals_done']);
    }

    public function test_the_save_that_fells_a_town_awards_nothing(): void
    {
        $town = $this->newTown('survival');
        $town->update(['peak_population' => 20]);

        $this->save($town, $this->houses(10), ['fallen' => true])
            ->assertOk()
            ->assertJsonPath('goals.pending', []);

        $this->assertNotNull($town->fresh()->fallen_at);
        $this->assertSame('{}', $this->rawState($town));
    }

    public function test_a_newer_state_is_not_evaluated(): void
    {
        $town = $this->newTown();
        $town->forceFill(['state' => ['newer' => 1], 'state_version' => TownState::VERSION + 1])->save();

        $this->save($town, $this->houses(10))->assertOk()->assertJsonPath('goals.pending', []);

        $this->assertSame(['newer' => 1], $town->fresh()->state);
        $this->assertSame(TownState::VERSION + 1, $town->fresh()->state_version);
    }

    public function test_the_migration_marks_existing_towns_without_paying_and_rolls_back(): void
    {
        $grown = $this->newTown();
        $this->layHouses($grown);
        // The higher of the two figures counts: an old row can have a low peak.
        $grown->forceFill(['population' => 130, 'peak_population' => 60, 'state' => ['kept' => 1]])->save();
        $blank = $this->newTown();
        $newer = $this->newTown();
        $this->layHouses($newer);
        $newer->forceFill(['state' => ['newer' => 1], 'state_version' => TownState::VERSION + 1])->save();

        $migration = require database_path('migrations/2026_12_23_120000_mark_goals_already_met.php');
        $migration->up();

        $this->assertSame(
            ['kept' => 1, 'goals_done' => ['people_50', 'people_100', 'homes_10']],
            $grown->fresh()->state,
        );
        $this->assertSame($grown->treasury, $grown->fresh()->treasury);
        $this->assertSame('{}', $this->rawState($blank));
        $this->assertSame(['newer' => 1], $newer->fresh()->state);

        $grown->forceFill(['state' => $grown->fresh()->state + ['goals_pending' => ['homes_25' => 200]]])->save();
        $migration->down();

        $this->assertSame(['kept' => 1], $grown->fresh()->state);
        $this->assertSame('{}', $this->rawState($blank));
    }

    public function test_the_seeded_town_starts_with_its_goals_marked(): void
    {
        $this->seed(DatabaseSeeder::class);

        // 39 houses, all three goods, 40 people.
        $this->assertSame(['goals_done' => ['homes_10', 'homes_25', 'souks_3']], Town::sole()->state);
    }
}
