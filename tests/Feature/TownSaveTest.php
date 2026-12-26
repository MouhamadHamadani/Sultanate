<?php

namespace Tests\Feature;

use App\Models\Building;
use App\Models\Town;
use App\Models\User;
use App\Support\TownState;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Tests\TestCase;

class TownSaveTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        // These post many days within seconds. 2 s a day keeps that honest,
        // whatever the game's real day is.
        config(['sultanate.tick.ms_per_day' => 2000]);
    }

    private function town(): Town
    {
        $town = Town::startFor(User::factory()->create(), 'Qasr al-Malih', 24, 20);

        // The default payload below claims a mature town. Autosaves are clamped
        // to what an honest client could have reached since the stored save, so
        // the stored stats have to be where that payload starts from.
        $town->update(['treasury' => 4120, 'population' => 1344, 'tick_count' => 41]);

        return $town;
    }

    /** A town whose last save was `$secondsAgo` ago, with the given stored stats. */
    private function townSavedAgo(int $secondsAgo, array $stored = []): Town
    {
        $town = $this->town();
        $town->update(array_merge([
            'population' => 0,
            'peak_population' => 0,
            'last_saved_at' => now()->subSeconds($secondsAgo),
        ], $stored));

        return $town;
    }

    private function house(): array
    {
        return ['x' => 4, 'y' => 4, 'type' => 'residential', 'connected_to_water' => true, 'building' => null];
    }

    private function payload(array $tiles, array $stats = []): array
    {
        return array_merge([
            'treasury' => 4120,
            'population' => 1344,
            'order_level' => 58,
            'tick_count' => 41,
        ], $stats, ['tiles' => $tiles]);
    }

    public function test_a_save_without_state_leaves_the_stored_state_alone(): void
    {
        // A town that reaches no goal: the server writes the state itself otherwise.
        $town = $this->townSavedAgo(15);
        DB::table('towns')->where('id', $town->id)->update(['state' => '{"kept":1}', 'state_version' => 0]);

        // A tab loaded before state shipped, then ones sending something that
        // is not an object at all.
        foreach ([[], ['state' => null], ['state' => 'banana'], ['state' => 5], ['state' => true], ['state' => '']] as $extra) {
            $this->actingAs($town->user)
                ->postJson(route('towns.save', $town), $this->payload([], $extra))
                ->assertOk();

            $row = DB::table('towns')->where('id', $town->id)->first();
            // Decoded: MySQL stores JSON as its own type and re-spaces it.
            $this->assertSame(['kept' => 1], json_decode($row->state, true));
            $this->assertEquals(0, $row->state_version);
        }
    }

    public function test_garbage_state_never_rejects_a_save_and_stores_nothing(): void
    {
        // A town that reaches no goal, so whatever is stored came from the post.
        $town = $this->townSavedAgo(15);

        $deep = 'x';
        for ($i = 0; $i < 100; $i++) {
            $deep = ['k' => $deep];
        }

        $garbage = [
            'object' => ['junk' => 1],
            'list' => [1, 2, 3],
            'empty' => [],
            'deep' => $deep,
            'huge' => ['junk' => str_repeat('x', 200000), 'more' => array_fill(0, 5000, 'y')],
        ];

        foreach ($garbage as $name => $state) {
            DB::table('towns')->where('id', $town->id)->update(['state' => '{"stale":1}', 'state_version' => 0]);

            $this->actingAs($town->user)
                ->postJson(route('towns.save', $town), $this->payload([], ['state' => $state]))
                ->assertOk();

            $row = DB::table('towns')->where('id', $town->id)->first();
            // An object, not `[]`, and with nothing the schema does not name.
            $this->assertSame('{}', $row->state, $name);
            $this->assertEquals(TownState::VERSION, $row->state_version, $name);
        }
    }

    /** The day the supply rule starts is the server's: a save can neither set, move nor remove it. */
    public function test_a_save_cannot_set_or_remove_the_supply_grace(): void
    {
        $town = $this->townSavedAgo(15);
        $houses = array_map(fn ($x) => ['x' => $x] + $this->house(), range(0, 9));
        $save = fn (array $extra) => $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload($houses, $extra))
            ->assertOk();

        $save(['state' => ['supply_from' => 999999]]);
        $this->assertArrayNotHasKey('supply_from', $town->refresh()->state);

        // Judging the goals rewrites `state`, so start again with none met.
        $town->forceFill(['state' => ['supply_from' => 141]])->save();

        foreach ([[], ['state' => ['supply_from' => 999999]], ['state' => ['supply_from' => null]], ['state' => []]] as $extra) {
            $save($extra);
            $this->assertSame(141, $town->refresh()->state['supply_from']);
        }

        $this->assertContains('homes_10', $town->state['goals_done']);
    }

    /** After a code rollback the stored state has keys this code cannot know: leave it be. */
    public function test_a_state_from_a_newer_version_is_not_overwritten(): void
    {
        $town = $this->town();
        $town->forceFill(['state' => ['newer' => 1], 'state_version' => TownState::VERSION + 1])->save();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([], ['state' => ['junk' => 2]]))
            ->assertOk();

        $town->refresh();
        $this->assertSame(['newer' => 1], $town->state);
        $this->assertSame(TownState::VERSION + 1, $town->state_version);
        $this->assertSame(1, $town->save_version, 'the rest of the save still lands');
    }

    public function test_a_new_town_starts_with_a_full_blank_grid(): void
    {
        $town = $this->town();

        $this->assertSame(
            $town->grid_w * $town->grid_h,
            $town->tiles()->count(),
        );
        $this->assertSame($town->grid_w * $town->grid_h, $town->tiles()->where('type', 'empty')->count());
    }

    public function test_it_persists_stats_tiles_and_buildings(): void
    {
        $town = $this->town();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([
                ['x' => 10, 'y' => 9, 'type' => 'service', 'connected_to_water' => true, 'building' => 'well'],
                ['x' => 10, 'y' => 10, 'type' => 'water', 'connected_to_water' => true, 'building' => null],
                ['x' => 11, 'y' => 10, 'type' => 'residential', 'connected_to_water' => true, 'building' => null],
            ], ['treasury' => 3685])) // 4120 less 350 + 25 + 60
            ->assertOk()
            ->assertJsonStructure(['saved_at']);

        $town->refresh();

        $this->assertSame(3685, $town->treasury);
        $this->assertSame(1344, $town->population);
        $this->assertSame(58, $town->order_level);
        $this->assertSame(41, $town->tick_count);
        $this->assertNotNull($town->last_saved_at);

        $this->assertSame('service', $town->tiles()->where(['x' => 10, 'y' => 9])->value('type'));
        $this->assertSame('residential', $town->tiles()->where(['x' => 11, 'y' => 10])->value('type'));

        // Radius is server-owned, taken from config rather than the request.
        $this->assertSame(1, Building::count());
        $this->assertSame(9, Building::first()->coverage_radius);
    }

    public function test_a_tile_missing_from_the_payload_is_cleared(): void
    {
        $town = $this->town();
        $tower = ['x' => 5, 'y' => 5, 'type' => 'service', 'connected_to_water' => false, 'building' => 'watchtower'];

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$tower], ['treasury' => 3640])) // less 480
            ->assertOk();

        $this->assertSame(1, Building::count());

        // Second save omits it — that is how a demolition reaches the server.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([], ['treasury' => 3640]))
            ->assertOk();

        $this->assertSame(0, Building::count());
        $this->assertSame('empty', $town->tiles()->where(['x' => 5, 'y' => 5])->value('type'));
    }

    public function test_it_persists_house_decay(): void
    {
        $town = $this->town();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([
                ['x' => 3, 'y' => 3, 'type' => 'residential', 'connected_to_water' => false, 'building' => null, 'decay' => 100],
                ['x' => 4, 'y' => 3, 'type' => 'residential', 'connected_to_water' => true, 'building' => null, 'decay' => 12],
            ], ['treasury' => 4000])) // less two houses
            ->assertOk();

        $this->assertSame(100, $town->tiles()->where(['x' => 3, 'y' => 3])->value('decay'));
        $this->assertSame(12, $town->tiles()->where(['x' => 4, 'y' => 3])->value('decay'));
    }

    public function test_it_persists_road_connection_and_building_size(): void
    {
        $town = $this->town();
        // A large house (660), a small one (60) and a large mosque (9350), which
        // take a City and do not stand on one another.
        $town->update(['treasury' => 20000, 'peak_population' => 600]);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([
                ['x' => 2, 'y' => 2, 'type' => 'residential', 'connected_to_water' => true,
                    'connected_to_road' => true, 'building' => null, 'size' => 'large'],
                ['x' => 5, 'y' => 2, 'type' => 'residential', 'connected_to_water' => true,
                    'connected_to_road' => false, 'building' => null, 'size' => 'small'],
                ['x' => 8, 'y' => 2, 'type' => 'service', 'connected_to_water' => false,
                    'connected_to_road' => true, 'building' => 'mosque', 'size' => 'large'],
            ], ['treasury' => 9930]))
            ->assertOk();

        $tile = fn ($x) => $town->tiles()->where(['x' => $x, 'y' => 2])->first();

        $this->assertTrue($tile(2)->connected_to_road);
        $this->assertSame('large', $tile(2)->size);
        $this->assertFalse($tile(5)->connected_to_road);
        $this->assertSame('small', $tile(5)->size);

        // Coverage is server-owned at the tier too: a large mosque's reach comes
        // from the catalog times the size table, never from the request.
        // 11 x 3.3, rounded.
        $this->assertSame(36, Building::first()->coverage_radius);
    }

    public function test_clearing_a_tile_resets_its_size(): void
    {
        $town = $this->town();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([
                ['x' => 6, 'y' => 6, 'type' => 'residential', 'connected_to_water' => true,
                    'connected_to_road' => true, 'building' => null, 'size' => 'large'],
            ], ['treasury' => 3460]))->assertOk(); // less 660

        // Demolishing must not leave a large plot behind for whatever is built
        // there next — the same trap decay had.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([], ['treasury' => 3460]))->assertOk();

        $tile = $town->tiles()->where(['x' => 6, 'y' => 6])->first();
        $this->assertSame('medium', $tile->size);
        $this->assertFalse($tile->connected_to_road);
    }

    public function test_it_rejects_an_unknown_size(): void
    {
        $town = $this->town();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([
                ['x' => 1, 'y' => 1, 'type' => 'residential', 'connected_to_water' => true,
                    'connected_to_road' => true, 'building' => null, 'size' => 'palatial'],
            ]))
            ->assertUnprocessable();
    }

    public function test_a_client_that_predates_decay_can_still_save(): void
    {
        $town = $this->town();

        // A tab opened before decay shipped keeps posting the old payload
        // shape. It must keep working rather than start failing validation
        // and silently lose the player's progress.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([
                ['x' => 3, 'y' => 3, 'type' => 'residential', 'connected_to_water' => true, 'building' => null],
            ], ['treasury' => 4060])) // less 60
            ->assertOk();

        $this->assertSame(0, $town->tiles()->where(['x' => 3, 'y' => 3])->value('decay'));
    }

    public function test_clearing_a_tile_resets_its_decay(): void
    {
        $town = $this->town();
        $ruin = ['x' => 5, 'y' => 5, 'type' => 'residential', 'connected_to_water' => false, 'building' => null, 'decay' => 100];

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$ruin], ['treasury' => 4060]))->assertOk();
        $this->assertSame(100, $town->tiles()->where(['x' => 5, 'y' => 5])->value('decay'));

        // Demolishing the plot must not leave the rot behind for whatever is
        // built there next.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([], ['treasury' => 4060]))->assertOk();

        $this->assertSame(0, $town->tiles()->where(['x' => 5, 'y' => 5])->value('decay'));
    }

    public function test_peak_population_is_a_high_water_mark_the_client_cannot_set(): void
    {
        $town = $this->town();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([], ['population' => 400]))
            ->assertOk();
        $this->assertSame(400, $town->fresh()->peak_population);

        // The town declines. The record must not decline with it.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([], ['population' => 12]))
            ->assertOk();

        $town->refresh();
        $this->assertSame(12, $town->population);
        $this->assertSame(400, $town->peak_population, 'the peak never falls');

        // And a doctored payload cannot inflate it — the server owns it.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), array_merge(
                $this->payload([], ['population' => 12]),
                ['peak_population' => 999999],
            ))
            ->assertOk();

        $this->assertSame(400, $town->fresh()->peak_population, 'the client cannot set its own record');
    }

    public function test_an_impossible_treasury_is_clamped_not_rejected(): void
    {
        $town = $this->townSavedAgo(100);

        // 100 s at 8x is 400 ticks of headroom; 141 - 41 = 100 ticks claimed.
        // One small house earns at most 10 a day, with the 25% slack on top, and
        // it cost 60: 4120 + floor(100 * 10 * 1.25) - 60 = 5310.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$this->house()], [
                'treasury' => 2000000000, 'population' => 0, 'tick_count' => 141,
            ]))
            ->assertOk();

        $this->assertSame(5310, $town->fresh()->treasury);
        $this->assertSame(141, $town->fresh()->tick_count);
    }

    public function test_a_doctored_population_cannot_inflate_the_peak(): void
    {
        $town = $this->townSavedAgo(100);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$this->house()], [
                'population' => 999999, 'tick_count' => 141,
            ]))
            ->assertOk();

        // One small house holds 12, whatever the payload says.
        $town->refresh();
        $this->assertSame(12, $town->population);
        $this->assertLessThanOrEqual(12, $town->peak_population);
    }

    public function test_a_clamp_is_logged_with_the_town_id(): void
    {
        Log::spy();
        $town = $this->townSavedAgo(100);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$this->house()], [
                'treasury' => 2000000000, 'population' => 0, 'tick_count' => 141,
            ]))
            ->assertOk();

        Log::shouldHaveReceived('warning')
            ->withArgs(fn ($message, $context = []) => $message === 'save clamped'
                && ($context['town'] ?? null) === $town->id
                && ($context['fields'] ?? null) === ['treasury'])
            ->once();
    }

    public function test_an_honest_save_is_not_logged_as_clamped(): void
    {
        Log::spy();
        $town = $this->town();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([]))
            ->assertOk();

        Log::shouldNotHaveReceived('warning');
    }

    public function test_an_honest_peak_above_the_stored_peak_is_stored_as_sent(): void
    {
        // Peak 11 was reached and lost between saves; population is 10 now.
        $town = $this->townSavedAgo(100, ['peak_population' => 5]);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$this->house()], [
                'population' => 10, 'tick_count' => 141, 'peak_population' => 11,
            ]))
            ->assertOk();

        $this->assertSame(11, $town->fresh()->peak_population);
    }

    public function test_a_doctored_peak_is_clamped_to_the_capacity_bound(): void
    {
        Log::spy();
        $town = $this->townSavedAgo(100, ['peak_population' => 5]);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$this->house()], [
                'population' => 10, 'tick_count' => 141, 'peak_population' => 999999,
            ]))
            ->assertOk();

        $this->assertSame(12, $town->fresh()->peak_population);

        Log::shouldHaveReceived('warning')
            ->withArgs(fn ($message, $context = []) => ($context['town'] ?? null) === $town->id
                && ($context['fields'] ?? null) === ['peak_population'])
            ->once();
    }

    public function test_a_save_without_a_peak_falls_back_to_the_clamped_population(): void
    {
        $town = $this->townSavedAgo(100, ['peak_population' => 5]);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$this->house()], [
                'population' => 10, 'tick_count' => 141,
            ]))
            ->assertOk();

        $this->assertSame(10, $town->fresh()->peak_population, 'max(stored 5, population 10)');

        // And a doctored population still cannot lift it past the capacity.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$this->house()], [
                'population' => 999999, 'tick_count' => 241,
            ]))
            ->assertOk();

        $this->assertSame(12, $town->fresh()->peak_population);
    }

    public function test_a_posted_peak_never_lowers_the_stored_peak(): void
    {
        $town = $this->townSavedAgo(100, ['peak_population' => 50, 'population' => 50]);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$this->house()], [
                'population' => 3, 'tick_count' => 141, 'peak_population' => 3,
            ]))
            ->assertOk();

        $this->assertSame(3, $town->fresh()->population);
        $this->assertSame(50, $town->fresh()->peak_population);
    }

    public function test_an_honest_peak_resent_below_the_current_population_is_not_clamped_or_logged(): void
    {
        // Stored peak 50, population 3: the town has shrunk, the client still
        // posts its all-time peak on every autosave.
        Log::spy();
        $town = $this->townSavedAgo(100, ['peak_population' => 50, 'population' => 3]);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$this->house()], [
                'population' => 3, 'tick_count' => 41, 'treasury' => 4060, 'peak_population' => 50,
            ]))
            ->assertOk();

        Log::shouldNotHaveReceived('warning');
        $this->assertSame(50, $town->fresh()->peak_population);
    }

    public function test_a_resent_peak_far_above_what_the_homes_could_hold_is_not_logged(): void
    {
        Log::spy();
        $town = $this->townSavedAgo(100, ['peak_population' => 400, 'population' => 100]);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$this->house()], [
                'population' => 100, 'tick_count' => 41, 'treasury' => 4060, 'peak_population' => 400,
            ]))
            ->assertOk();

        Log::shouldNotHaveReceived('warning');
        $this->assertSame(400, $town->fresh()->peak_population);
    }

    public function test_a_negative_or_oversized_peak_is_a_validation_error(): void
    {
        $town = $this->town();

        foreach ([-1, 4294967296, 'many'] as $bad) {
            $this->actingAs($town->user)
                ->postJson(route('towns.save', $town), $this->payload([], ['peak_population' => $bad]))
                ->assertUnprocessable();
        }
    }

    public function test_the_tick_window_runs_from_the_last_save_to_now(): void
    {
        Carbon::setTestNow('2026-12-23 12:00:00');
        try {
            // Last saved 15 s ago: 15 * 0.5 ticks/s * 8x = 60, plus 10 slack,
            // on top of the stored 41. A reversed sign would give a 0 s window
            // (ceiling 51); a float would not be an int at all.
            $town = $this->townSavedAgo(15);

            $this->actingAs($town->user)
                ->postJson(route('towns.save', $town), $this->payload([], ['tick_count' => 5000]))
                ->assertOk();

            $this->assertSame(111, $town->fresh()->tick_count);
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_a_town_never_saved_measures_from_its_creation(): void
    {
        Carbon::setTestNow('2026-12-23 12:00:00');
        try {
            $town = $this->town();
            $town->forceFill(['created_at' => now()->subSeconds(15), 'last_saved_at' => null])->save();

            $this->actingAs($town->user)
                ->postJson(route('towns.save', $town), $this->payload([], ['tick_count' => 5000]))
                ->assertOk();

            $this->assertSame(111, $town->fresh()->tick_count);
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_a_last_save_in_the_future_gives_no_headroom_not_negative_headroom(): void
    {
        Carbon::setTestNow('2026-12-23 12:00:00');
        try {
            $town = $this->townSavedAgo(-30);

            $this->actingAs($town->user)
                ->postJson(route('towns.save', $town), $this->payload([], ['tick_count' => 5000]))
                ->assertOk();

            $this->assertSame(51, $town->fresh()->tick_count, 'stored 41 + slack 10');
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_a_tile_size_that_is_not_a_string_never_reaches_the_clamp(): void
    {
        $town = $this->town();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([
                array_merge($this->house(), ['size' => ['small']]),
            ]))
            ->assertUnprocessable();
    }

    public function test_each_accepted_save_bumps_the_version(): void
    {
        $town = $this->town();
        $this->assertSame(0, $town->save_version);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([], ['save_version' => 0]))
            ->assertOk()
            ->assertJsonPath('save_version', 1);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([], ['save_version' => 1]))
            ->assertOk()
            ->assertJsonPath('save_version', 2);
    }

    public function test_a_stale_session_cannot_overwrite_a_newer_one(): void
    {
        $town = $this->town();

        // Tab A saves a watchtower.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([
                ['x' => 5, 'y' => 5, 'type' => 'service', 'connected_to_water' => false, 'building' => 'watchtower'],
            ], ['treasury' => 3640, 'save_version' => 0])) // less 480
            ->assertOk();

        // Tab B has been open since before that, still believes version 0, and
        // posts a grid with no watchtower in it. Accepting this would silently
        // destroy tab A's work.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([], ['save_version' => 0]))
            ->assertStatus(409)
            ->assertJsonPath('save_version', 1);

        $this->assertSame(1, Building::count(), 'the newer save survives untouched');
        $this->assertSame('service', $town->tiles()->where(['x' => 5, 'y' => 5])->value('type'));
    }

    public function test_a_conflicted_save_changes_nothing_at_all(): void
    {
        $town = $this->town();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([], ['treasury' => 999, 'save_version' => 0]))
            ->assertOk();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([], ['treasury' => 5, 'tick_count' => 9999, 'save_version' => 0]))
            ->assertStatus(409);

        $town->refresh();
        $this->assertSame(999, $town->treasury, 'the rejected stats were not written');
        $this->assertSame(41, $town->tick_count);
        $this->assertSame(1, $town->save_version, 'and a refused save does not burn a version');
    }

    public function test_a_client_that_predates_versioning_still_saves(): void
    {
        $town = $this->town();

        // No save_version in the payload at all — a tab opened before this
        // shipped. It keeps working rather than losing the player's session.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([]))
            ->assertOk();

        $this->assertSame(1, $town->fresh()->save_version, 'but it still advances the version');
    }

    /** A town in the given mode, saved 100s ago, with the given stored stats (population 0 by default). */
    private function modeTown(string $mode, array $stored = []): Town
    {
        $town = Town::startFor(User::factory()->create(), 'Qasr al-Malih', null, null, $mode);
        $town->update(array_merge([
            'treasury' => 4120, 'population' => 0, 'tick_count' => 41, 'peak_population' => 0,
            'last_saved_at' => now()->subSeconds(100),
        ], $stored));

        return $town;
    }

    private function fall(Town $town, array $stats = [], array $tiles = []): \Illuminate\Testing\TestResponse
    {
        return $this->actingAs($town->user)->postJson(route('towns.save', $town), $this->payload($tiles, array_merge([
            'population' => 0, 'tick_count' => 141, 'fallen' => true,
        ], $stats)));
    }

    public function test_a_valid_fall_marks_the_town_and_locks_it(): void
    {
        $town = $this->modeTown('survival', ['peak_population' => 20]);

        $this->fall($town)->assertOk();

        $town->refresh();
        $this->assertNotNull($town->fallen_at);
        // The fall save stores the real record in the same write.
        $this->assertSame(0, $town->population);
        $this->assertSame(141, $town->tick_count);
        $this->assertSame(20, $town->peak_population);
        $this->assertEquals($town->last_saved_at, $town->fallen_at);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([], ['treasury' => 9999, 'population' => 0, 'tick_count' => 141]))
            ->assertStatus(423);

        $this->assertSame(4120, $town->fresh()->treasury);
    }

    public function test_a_crafted_fall_is_ignored(): void
    {
        // Relaxed towns cannot fall, whatever the payload says.
        $relaxed = $this->modeTown('relaxed', ['peak_population' => 20]);
        $this->fall($relaxed)->assertOk();
        $this->assertNull($relaxed->fresh()->fallen_at);

        // Survival, but the (clamped) population is not 0.
        $alive = $this->modeTown('survival', ['peak_population' => 20, 'population' => 10]);
        $this->fall($alive, ['population' => 10], [$this->house()])->assertOk();
        $this->assertNull($alive->fresh()->fallen_at);

        // Survival and empty, but the peak never reached min_peak (12).
        $young = $this->modeTown('survival', ['peak_population' => 11]);
        $this->fall($young)->assertOk();
        $this->assertNull($young->fresh()->fallen_at);
    }

    public function test_a_peak_that_only_reaches_the_minimum_through_the_posted_peak_still_falls(): void
    {
        $town = $this->modeTown('survival', ['peak_population' => 5]);

        $this->fall($town, ['peak_population' => 12], [$this->house()])->assertOk();

        $town->refresh();
        $this->assertNotNull($town->fallen_at);
        $this->assertSame(12, $town->peak_population);
    }

    public function test_a_repeated_fall_on_a_fallen_town_is_a_quiet_success(): void
    {
        $town = $this->modeTown('survival', ['peak_population' => 20]);
        $this->fall($town)->assertOk();
        $before = $town->fresh();

        // A lost reply makes the client send the fall again, even carrying a
        // version that is now stale. It must not look rejected.
        $this->fall($town, ['treasury' => 9999, 'save_version' => 0])
            ->assertOk()
            ->assertJsonPath('save_version', $before->save_version)
            ->assertJsonPath('saved_at', $before->last_saved_at->toIso8601String());

        $after = $town->fresh();
        $this->assertSame($before->save_version, $after->save_version);
        $this->assertSame(4120, $after->treasury);
        $this->assertSame($before->tick_count, $after->tick_count);
        $this->assertSame($before->peak_population, $after->peak_population);
        $this->assertEquals($before->fallen_at, $after->fallen_at);
    }

    public function test_any_other_save_to_a_fallen_town_is_locked_and_changes_nothing(): void
    {
        $town = $this->modeTown('survival', ['peak_population' => 20]);
        $this->fall($town)->assertOk();
        $before = $town->fresh();

        foreach ([[], ['fallen' => false]] as $extra) {
            $this->actingAs($town->user)
                ->postJson(route('towns.save', $town), $this->payload([$this->house()], array_merge(
                    ['treasury' => 9999, 'population' => 5, 'tick_count' => 999, 'peak_population' => 12], $extra)))
                ->assertStatus(423)
                ->assertJsonPath('message', 'This town has fallen.');
        }

        $after = $town->fresh();
        $this->assertSame($before->save_version, $after->save_version);
        $this->assertSame(4120, $after->treasury);
        $this->assertSame(0, $after->population);
        $this->assertSame(141, $after->tick_count);
        $this->assertSame(20, $after->peak_population);
    }

    public function test_the_fallen_flag_must_be_a_boolean(): void
    {
        $town = $this->modeTown('survival', ['peak_population' => 20]);

        $this->fall($town, ['fallen' => 'banana'])->assertStatus(422);

        $this->assertNull($town->fresh()->fallen_at);
    }

    public function test_it_rejects_a_building_on_a_non_service_tile(): void
    {
        $town = $this->town();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([
                ['x' => 1, 'y' => 1, 'type' => 'residential', 'connected_to_water' => true, 'building' => 'well'],
            ]))
            ->assertUnprocessable();
    }

    public function test_it_rejects_coordinates_outside_the_grid(): void
    {
        $town = $this->town();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([
                ['x' => $town->grid_w, 'y' => 0, 'type' => 'road', 'connected_to_water' => false, 'building' => null],
            ]))
            ->assertUnprocessable();
    }

    public function test_it_rejects_an_unknown_building_type(): void
    {
        $town = $this->town();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([
                ['x' => 1, 'y' => 1, 'type' => 'service', 'connected_to_water' => false, 'building' => 'palace'],
            ]))
            ->assertUnprocessable();
    }

    public function test_it_refuses_to_save_someone_elses_town(): void
    {
        $town = $this->town();

        $this->actingAs(User::factory()->create())
            ->postJson(route('towns.save', $town), $this->payload([]))
            ->assertForbidden();
    }

    public function test_the_game_page_is_owner_only(): void
    {
        $town = $this->town();

        // Guest first: actingAs persists across requests inside one test.
        $this->get(route('play', $town))->assertRedirect(route('login'));
        $this->actingAs(User::factory()->create())->get(route('play', $town))->assertForbidden();
        $this->actingAs($town->user)->get(route('play', $town))->assertOk();
    }

    public function test_the_game_page_boots_the_renderer_without_livewire(): void
    {
        $town = $this->town();

        $html = $this->actingAs($town->user)->get(route('play', $town))->getContent();

        // Three.js comes from the CDN via an import map, not from npm.
        $this->assertStringContainsString('"three": "https://unpkg.com/three@', $html);
        $this->assertStringContainsString('id="sultanate-boot"', $html);
        $this->assertStringContainsString('csrf-token', $html);

        // Every HUD slot main.js writes into has to exist in the markup.
        foreach ([
            'clock', 'status', 'save', 'hint', 'inspector', 'alert', 'speeds', 'clear-tool', 'takeover', 'sizes',
            'treasury', 'treasury-delta', 'treasury-bar',
            'water', 'water-delta', 'water-bar',
            'order', 'order-delta', 'order-bar',
            'population', 'population-delta', 'population-bar',
        ] as $slot) {
            $this->assertStringContainsString("data-hud=\"{$slot}\"", $html, "HUD slot [{$slot}] is missing");
        }

        // @vite rewrites the source path, so match the emitted module tag.
        $this->assertMatchesRegularExpression('~<script type="module" src="[^"]*main[^"]*\.js"~', $html);

        // A rAF loop and Livewire cannot share a page. The invariant is that no
        // Livewire *component* mounts here — every rendered component emits a
        // wire:snapshot / wire:id pair, so their absence is the real check.
        //
        // Deliberately not asserting the page is free of the string "livewire":
        // asset auto-injection keys off a process-global static, so whether the
        // runtime script is present depends on whether an earlier test in the
        // same process rendered a component. In production each request is a
        // fresh bootstrap and nothing is injected here.
        $this->assertStringNotContainsString('wire:snapshot', $html);
        $this->assertStringNotContainsString('wire:id', $html);

        $boot = json_decode(
            preg_replace('/.*id="sultanate-boot">(.*?)<\/script>.*/s', '$1', $html),
            true,
        );

        $this->assertSame($town->grid_w, $boot['town']['grid_w']);
        $this->assertSame(route('towns.save', $town), $boot['saveUrl']);
        $this->assertArrayHasKey('well', $boot['placeables']);
        $this->assertSame(9, $boot['placeables']['well']['radius']);

        // The size table crosses the boundary in the same payload as the
        // catalog, so the client cannot price a tier the server does not know.
        $this->assertSame(['small', 'medium', 'large'], array_keys($boot['sizes']));
        // Loose comparison on purpose: a whole-number float leaves PHP's
        // json_encode as `11`, so what the client parses is an int.
        $this->assertEquals(11, $boot['sizes']['large']['households']);
        // The footprint crosses with it: Grid#place refuses a block that does
        // not fit, and it can only know that from this table.
        $this->assertSame([1, 2, 3], array_column($boot['sizes'], 'footprint'));
        // And the tier a fresh tool starts on, so the client cannot default to
        // a footprint the player never asked for.
        $this->assertSame('small', $boot['defaultSize']);

        // One button per tier, each with a slot for its scaled price.
        foreach (['small', 'medium', 'large'] as $id) {
            $this->assertStringContainsString("data-size=\"{$id}\"", $html);
        }
        $this->assertStringContainsString('data-part="price"', $html);
    }

    private function leveledHouse(int $x, int $level): array
    {
        return ['x' => $x, 'y' => 2, 'type' => 'residential', 'connected_to_water' => true,
            'connected_to_road' => true, 'building' => null, 'size' => 'small', 'level' => $level];
    }

    private function leveledSouk(int $level): array
    {
        return ['x' => 2, 'y' => 3, 'type' => 'service', 'connected_to_water' => false,
            'building' => 'souk_meat', 'size' => 'small', 'level' => $level];
    }

    private function levelAt(Town $town, int $x, int $y): int
    {
        return (int) $town->tiles()->where(['x' => $x, 'y' => $y])->value('level');
    }

    public function test_a_level_persists_and_comes_back_in_the_boot_json(): void
    {
        $town = $this->town();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload(
                [$this->leveledHouse(2, 3), $this->leveledSouk(2)],
                ['treasury' => 3570], // less 165 and 385
            ))
            ->assertOk();

        $this->assertSame(3, $this->levelAt($town, 2, 2));
        $this->assertSame(2, $this->levelAt($town, 2, 3));
        // 4 x 1.0 x 1.25: the souk's reach is server-owned at its level too.
        $this->assertSame(5, Building::first()->coverage_radius);

        $html = $this->actingAs($town->user)->get(route('play', $town))->assertOk()->getContent();
        preg_match('/id="sultanate-boot"[^>]*>(.*?)<\/script>/s', $html, $m);
        $tiles = collect(json_decode($m[1], true)['tiles'])->keyBy(fn ($t) => $t['x'].':'.$t['y']);

        $this->assertSame(3, $tiles['2:2']['level']);
        $this->assertSame(2, $tiles['2:3']['level']);
    }

    public function test_it_rejects_a_level_outside_the_table(): void
    {
        $town = $this->town();

        foreach ([0, 4, 'x'] as $level) {
            $this->actingAs($town->user)
                ->postJson(route('towns.save', $town), $this->payload([
                    array_merge($this->house(), ['level' => $level]),
                ]))
                ->assertUnprocessable();
        }
    }

    public function test_a_save_without_level_stores_1_even_over_an_upgrade(): void
    {
        $town = $this->town();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$this->leveledHouse(2, 3)], ['treasury' => 3955]))
            ->assertOk();

        // A tab loaded before levels shipped: it keeps saving, and every row is
        // reset and rewritten, so what it cannot name goes back to level 1.
        $old = $this->leveledHouse(2, 1);
        unset($old['level']);
        Log::spy();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$old], ['treasury' => 3955]))
            ->assertOk();

        $this->assertSame(1, $this->levelAt($town, 2, 2));
        // The level it could not name is not charged for again.
        $this->assertSame(3955, $town->fresh()->treasury);
        Log::shouldNotHaveReceived('warning');
    }

    public function test_demolishing_resets_the_level(): void
    {
        $town = $this->town();

        foreach ([[$this->leveledHouse(2, 3)], []] as $tiles) {
            $this->actingAs($town->user)
                ->postJson(route('towns.save', $town), $this->payload($tiles, ['treasury' => 3955]))
                ->assertOk();
        }

        $this->assertSame(1, $this->levelAt($town, 2, 2));
    }

    /**
     * Ten level 3 houses under a level 3 souk: 24 residents each, and
     * round(10 x 2 x 1.2) = 24 a day each. Thirty days of that is 7,200, and the
     * ceiling (x 1.25) is 9,000. Read as level 1 homes it would be 3,750 and a
     * capacity of 120. Building it cost 10 x 165 + 605 = 2,255.
     */
    public function test_an_honest_level_3_town_is_not_clamped(): void
    {
        Log::spy();
        // peak 300: level 3 needs the Town rank.
        $town = $this->townSavedAgo(60, ['treasury' => 1000, 'population' => 100, 'peak_population' => 300]);
        $tiles = array_merge(array_map(fn ($x) => $this->leveledHouse($x, 3), range(2, 11)), [$this->leveledSouk(3)]);

        // The posted layout is the only one that knows about the levels.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload($tiles, [
                'treasury' => 5945, 'population' => 240, 'tick_count' => 71,
            ]))
            ->assertOk();

        $town->refresh();
        $this->assertSame(5945, $town->treasury);
        $this->assertSame(240, $town->population);
        Log::shouldNotHaveReceived('warning');

        // And now the stored one is: everything is demolished in the same
        // window, and the tax earned before that still counts, to the coin.
        $town->update(['last_saved_at' => now()->subSeconds(60)]);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([], [
                'treasury' => 5945 + 9000, 'population' => 240, 'tick_count' => 101,
            ]))
            ->assertOk();

        $this->assertSame(14945, $town->fresh()->treasury);
        Log::shouldNotHaveReceived('warning');
    }

    private function smallHouse(int $x, int $level = 1): array
    {
        return $this->leveledHouse($x, $level);
    }

    private function road(int $x): array
    {
        return ['x' => $x, 'y' => 6, 'type' => 'road', 'connected_to_water' => false, 'building' => null,
            'size' => 'medium', 'level' => 1];
    }

    private function well(int $x): array
    {
        return ['x' => $x, 'y' => 8, 'type' => 'service', 'connected_to_water' => true, 'building' => 'well',
            'size' => 'medium', 'level' => 1];
    }

    /** Post a layout with the clock paused, so the treasury only moves by what was spent. */
    private function paused(Town $town, int $treasury, array $tiles): void
    {
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload($tiles, [
                'treasury' => $treasury, 'population' => 0, 'tick_count' => 41,
            ]))
            ->assertOk();

        $this->assertSame($treasury, $town->fresh()->treasury);
    }

    public function test_honest_building_is_neither_clamped_nor_flagged(): void
    {
        Log::spy();
        $town = $this->townSavedAgo(15, ['treasury' => 3000, 'peak_population' => 100]);

        // Several purchases at once: 350 + 10 + 60.
        $this->paused($town, 2580, [$this->well(1), $this->road(1), $this->smallHouse(1)]);
        // Buy and demolish inside one window: a road bought, the house gone.
        $this->paused($town, 2560, [$this->well(1), $this->road(1), $this->road(2)]);
        // Buy, then upgrade: 60, then 45 more.
        $this->paused($town, 2500, [$this->well(1), $this->road(1), $this->road(2), $this->smallHouse(1)]);
        $this->paused($town, 2455, [$this->well(1), $this->road(1), $this->road(2), $this->smallHouse(1, 2)]);

        // Upkeep alone can take the treasury below zero.
        $town->update(['treasury' => -40]);
        $this->paused($town, -40, [$this->well(1)]);

        Log::shouldNotHaveReceived('warning');
    }

    private function tileAt(Town $town, int $x, int $y)
    {
        return $town->tiles()->where(['x' => $x, 'y' => $y])->first();
    }

    /** A level 2 house (needs Village) and a mosque (needs City), posted by a hamlet. */
    private function postAboveRank(Town $town): void
    {
        $mosque = ['x' => 8, 'y' => 8, 'type' => 'service', 'connected_to_water' => false, 'building' => 'mosque',
            'size' => 'small', 'level' => 1];

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$this->smallHouse(2, 2), $mosque, $this->road(3)], [
                'treasury' => 100, 'population' => 0, 'tick_count' => 41,
            ]))
            ->assertOk();
    }

    public function test_shadow_mode_logs_an_illegal_build_and_stores_it(): void
    {
        $this->assertFalse(config('sultanate.save_validation.enforce'));
        $town = $this->townSavedAgo(15);
        $this->paused($town, 4060, [$this->smallHouse(2)]);
        Log::spy();

        $this->postAboveRank($town);

        $this->assertSame(2, $this->levelAt($town, 2, 2));
        $this->assertSame('service', $this->tileAt($town, 8, 8)->type);
        $this->assertSame(1, Building::count());

        Log::shouldHaveReceived('warning')
            ->withArgs(fn ($message, $context = []) => $message === 'save invalid'
                && $context['town'] === $town->id
                && $context['tiles'] === [['kind' => 'level', 'x' => 2, 'y' => 2], ['kind' => 'rank', 'x' => 8, 'y' => 8]])
            ->once();
    }

    public function test_enforce_mode_reverts_or_drops_an_illegal_build(): void
    {
        config(['sultanate.save_validation.enforce' => true]);
        $town = $this->townSavedAgo(15);
        $this->paused($town, 4060, [['decay' => 30] + $this->smallHouse(2)]);
        Log::spy();

        $this->postAboveRank($town);

        // The house goes back to what was stored, the mosque never lands, and
        // the legal road beside them is kept.
        $house = $this->tileAt($town, 2, 2);
        $this->assertSame([1, 30, 'residential'], [(int) $house->level, $house->decay, $house->type]);
        $this->assertSame('empty', $this->tileAt($town, 8, 8)->type);
        $this->assertSame('road', $this->tileAt($town, 3, 6)->type);
        $this->assertSame(0, Building::count());

        Log::shouldHaveReceived('warning')->withArgs(fn ($message) => $message === 'save invalid')->once();
    }

    public function test_a_dropped_house_raises_no_population_ceiling(): void
    {
        config(['sultanate.save_validation.enforce' => true]);
        $town = $this->townSavedAgo(100);
        $large = ['size' => 'large'] + $this->smallHouse(2);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$large], [
                'population' => 132, 'tick_count' => 141, 'peak_population' => 132,
            ]))
            ->assertOk();

        $this->assertSame(0, $town->fresh()->population);
        $this->assertSame(0, $town->fresh()->peak_population);
    }

    /** A 24x20 town on a map it owns 20x20 of, with a river down its west edge. */
    private function riverTown(): Town
    {
        $town = $this->townSavedAgo(15, ['peak_population' => 100]);
        $town->update(['map' => [
            'seed' => 0, 'terrain' => str_repeat('r'.str_repeat('.', 23), 20),
            'block' => 10, 'owned' => [0, 1, 2, 3], 'bought' => 0,
        ]]);

        return $town;
    }

    public function test_a_dock_beside_the_river_is_not_logged(): void
    {
        Log::spy();
        $town = $this->riverTown();

        $this->paused($town, 3870, [$this->built('fishing_dock', 1, 5)]);

        Log::shouldNotHaveReceived('warning');
    }

    public function test_a_dock_away_from_the_river_is_logged_and_still_stored(): void
    {
        foreach (['on a map' => $this->riverTown(), 'on an open grid' => $this->townSavedAgo(15, ['peak_population' => 100])] as $case => $town) {
            Log::spy();

            $this->paused($town, 3870, [$this->built('fishing_dock', 3, 5)]);

            $this->assertSame('service', $this->tileAt($town, 3, 5)->type, $case);
            Log::shouldHaveReceived('warning')
                ->withArgs(fn ($message, $context = []) => $message === 'save invalid'
                    && $context['town'] === $town->id
                    && $context['tiles'] === [['kind' => 'river', 'x' => 3, 'y' => 5]])
                ->once();
        }
    }

    public function test_a_dock_needs_the_river_on_the_towns_own_land(): void
    {
        // The river is the first column of blocks 1 and 3; the dock stands beside it.
        $dockOn = function (array $owned): Town {
            $town = $this->townSavedAgo(15, ['peak_population' => 100]);
            $town->update(['map' => [
                'seed' => 0, 'terrain' => str_repeat(str_repeat('.', 10).'r'.str_repeat('.', 13), 20),
                'block' => 10, 'owned' => $owned, 'bought' => 0,
            ]]);
            $this->paused($town, 3870, [$this->built('fishing_dock', 9, 5)]);
            $this->assertSame('service', $this->tileAt($town, 9, 5)->type);

            return $town;
        };
        Log::spy();

        $dockOn([0, 1, 2, 3]);
        Log::shouldNotHaveReceived('warning');

        $town = $dockOn([0, 2]);
        Log::shouldHaveReceived('warning')
            ->withArgs(fn ($message, $context = []) => $message === 'save invalid'
                && $context['town'] === $town->id
                && $context['tiles'] === [['kind' => 'river', 'x' => 9, 'y' => 5]])
            ->once();
    }

    public function test_a_producer_is_paid_for_and_stores_no_coverage_radius(): void
    {
        $this->assertPausedClamp($this->townHolding([]), 4120, [$this->built('date_grove', 2, 2)], 3870);

        $this->assertNull(Building::where('building_type', 'date_grove')->sole()->coverage_radius);
    }

    /** A souk with no producer collects less, so its full tax is still under the ceiling. */
    public function test_an_unfed_town_posting_full_tax_is_not_clamped(): void
    {
        $tiles = [$this->smallHouse(2), $this->built('souk_dates', 3, 2)];
        $town = $this->townHolding($tiles, 1000);
        Log::spy();

        // 30 ticks of 10 tax, as if the souk were fed.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload($tiles, [
                'treasury' => 1300, 'population' => 0, 'tick_count' => 71,
            ]))
            ->assertOk();

        $this->assertSame(1300, $town->fresh()->treasury);
        Log::shouldNotHaveReceived('warning');
    }

    public function test_the_peak_reached_in_this_window_unlocks_the_build(): void
    {
        Log::spy();
        $town = $this->townSavedAgo(100, ['population' => 96, 'peak_population' => 96]);
        $homes = array_map(fn ($x) => $this->smallHouse($x), range(2, 11));
        $souk = $this->leveledSouk(1);

        // 100 was reached and lost between saves; the meat souk needs it.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([...$homes, $souk], [
                'population' => 99, 'tick_count' => 141, 'peak_population' => 100,
            ]))
            ->assertOk();

        Log::shouldNotHaveReceived('warning');
    }

    private function built(string $what, int $x, int $y, string $size = 'small'): array
    {
        $p = config("sultanate.placeables.$what");

        return ['x' => $x, 'y' => $y, 'type' => $p['tile'], 'building' => $p['building'], 'size' => $size,
            'connected_to_water' => true, 'connected_to_road' => true, 'level' => 1];
    }

    /** A town already holding `$tiles`, saved `$secondsAgo` ago with `$treasury`. */
    private function townHolding(array $tiles, int $treasury = 4120, int $secondsAgo = 15): Town
    {
        $town = $this->townSavedAgo($secondsAgo, ['peak_population' => 300]);

        // Claiming no money at all is always under the ceiling.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload($tiles, ['treasury' => -100000, 'population' => 0]))
            ->assertOk();

        $town->refresh()->update(['treasury' => $treasury, 'last_saved_at' => now()->subSeconds($secondsAgo)]);

        return $town;
    }

    /** Post with the clock paused and expect the treasury to be cut back to `$to`. */
    private function assertPausedClamp(Town $town, int $claimed, array $tiles, int $to): void
    {
        Log::spy();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload($tiles, [
                'treasury' => $claimed, 'population' => 0, 'tick_count' => 41,
            ]))
            ->assertOk();

        $this->assertSame($to, $town->fresh()->treasury);
        Log::shouldHaveReceived('warning')
            ->withArgs(fn ($message, $context = []) => $message === 'save clamped'
                && $context['town'] === $town->id
                && $context['fields'] === ['treasury'])
            ->once();
    }

    public function test_a_paused_build_lands_exactly_on_the_ceiling(): void
    {
        $town = $this->townHolding([]);
        Log::spy();

        $this->paused($town, 4060, [$this->smallHouse(2)]);
        Log::shouldNotHaveReceived('warning');

        // One coin more than the price allows.
        $this->assertPausedClamp($this->townHolding([]), 4061, [$this->smallHouse(2)], 4060);
    }

    public function test_a_level_jump_is_charged_every_step(): void
    {
        $town = $this->townHolding([$this->smallHouse(2)]);
        Log::spy();

        // 45 into level 2, 60 into level 3.
        $this->paused($town, 4015, [$this->smallHouse(2, 3)]);
        Log::shouldNotHaveReceived('warning');

        $this->assertPausedClamp($this->townHolding([$this->smallHouse(2)]), 4016, [$this->smallHouse(2, 3)], 4015);
    }

    public function test_a_free_level_jump_is_clamped(): void
    {
        $this->assertPausedClamp($this->townHolding([$this->smallHouse(2)]), 4120, [$this->smallHouse(2, 3)], 4015);
    }

    public function test_an_unpaid_building_is_clamped(): void
    {
        $this->assertPausedClamp($this->townHolding([]), 4120, [$this->well(1)], 3770);
        // Spending something is not the same as spending the price.
        $this->assertPausedClamp($this->townHolding([]), 4110, [$this->smallHouse(2)], 4060);
    }

    /**
     * Build the replacements first, then clear the old homes, all between two
     * saves: both sets pay tax for a while, which neither end layout shows on
     * its own. 10,613 is what Grid and tick() give for this town after 7 days
     * (19 old homes, 4 medium ones built beside them, 1,200 spent).
     */
    public function test_homes_replaced_new_first_in_one_window_are_not_clamped(): void
    {
        [$kept, $old, $new] = $this->replacement();

        $town = $this->townHolding([...$kept, ...$old], 10000);
        Log::spy();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([...$kept, ...$new], [
                'treasury' => 10613, 'population' => 0, 'tick_count' => 48,
            ]))
            ->assertOk();

        $this->assertSame(10613, $town->fresh()->treasury);
        Log::shouldNotHaveReceived('warning');
    }

    /**
     * 19 small homes (228 people), 4 medium built beside them, 14 days, the 19
     * demolished, 3 more days: all inside one 15 s window at 8x. The town holds
     * 228 + 240 = 468 in between, which neither end layout shows. The posted
     * figures are what Grid and tick() give for this sequence.
     */
    public function test_a_peak_reached_while_homes_are_replaced_is_kept(): void
    {
        [$kept, $old, $new] = $this->replacement();

        $town = $this->townHolding([...$kept, ...$old], 10000);
        $town->update(['population' => 228, 'peak_population' => 228]);
        Log::spy();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([...$kept, ...$new], [
                'treasury' => 12747, 'population' => 240, 'tick_count' => 58, 'peak_population' => 468,
            ]))
            ->assertOk();

        $town->refresh();
        $this->assertSame(12747, $town->treasury);
        $this->assertSame(240, $town->population);
        $this->assertSame(468, $town->peak_population);
        Log::shouldNotHaveReceived('warning');
    }

    /** An upgraded cell holds one building: it is bounded at the new level, not at both. */
    public function test_an_upgrade_in_place_is_counted_once(): void
    {
        $town = $this->townSavedAgo(15);
        $this->paused($town, 4060, [$this->smallHouse(2)]);
        $town->refresh()->update(['last_saved_at' => now()->subSeconds(15)]);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$this->smallHouse(2, 2)], [
                'treasury' => 999999, 'population' => 30, 'tick_count' => 71, 'peak_population' => 30,
            ]))
            ->assertOk();

        $town->refresh();
        // 4060 + floor(30 ticks * 15 tax * 1.25) - 45 for level 2.
        $this->assertSame([4577, 18, 18], [$town->treasury, $town->population, $town->peak_population]);
    }

    /** The town the two replacement tests share: [what stays, the old homes, the new ones]. */
    private function replacement(): array
    {
        $kept = [$this->built('well', 9, 5)];
        foreach (range(0, 18) as $x) {
            array_push($kept, $this->built('road', $x, 3), $this->built('road', $x, 8));
            if ($x !== 9) {
                $kept[] = $this->built('channel', $x, 5);
            }
        }
        foreach ([[3, 2], [9, 2], [15, 2], [2, 9], [6, 9]] as [$x, $y]) {
            $kept[] = $this->built('souk_dates', $x, $y);
        }

        $old = array_map(fn ($x) => $this->built('housing', $x, 4), range(0, 18));
        $new = array_map(fn ($x) => $this->built('housing', $x, 6, 'medium'), [1, 3, 5, 7]);

        return [$kept, $old, $new];
    }

    /** The setting is the player's; the day the demands start is the server's. */
    public function test_the_tax_level_is_stored_and_the_demand_grace_cannot_be_set(): void
    {
        $town = $this->townSavedAgo(15);
        $town->update(['state' => ['demands_from' => 141]]);
        $save = fn (array $extra) => $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([], $extra))
            ->assertOk();

        $save(['state' => ['tax_level' => 'high', 'demands_from' => 999999]]);
        $this->assertEquals(['demands_from' => 141, 'tax_level' => 'high'], $town->refresh()->state);

        // A tab loaded before the setting shipped sends no state at all.
        $save([]);
        $this->assertEquals(['demands_from' => 141, 'tax_level' => 'high'], $town->refresh()->state);

        $save(['state' => ['tax_level' => 'huge']]);
        $this->assertEquals(['demands_from' => 141, 'tax_level' => 'huge'], $town->refresh()->state);

        $save(['state' => ['tax_level' => 5]]);
        $this->assertSame(['demands_from' => 141], $town->refresh()->state);
    }

    public function test_a_high_tax_town_posting_what_it_earned_is_not_clamped(): void
    {
        // No slack, so it is the High rate alone that covers the income.
        config(['sultanate.save_limits.treasury_slack' => 1]);
        $tiles = [$this->built('city_hall', 1, 1), $this->house()];
        $town = $this->townHolding($tiles);
        Log::spy();

        // 20 days at 12 a day, twice over.
        foreach ([1 => [4360, 61], 2 => [4600, 81]] as [$treasury, $ticks]) {
            $this->travel(15)->seconds();
            $this->actingAs($town->user)
                ->postJson(route('towns.save', $town), $this->payload($tiles, [
                    'treasury' => $treasury, 'population' => 0, 'tick_count' => $ticks,
                    'state' => ['tax_level' => 'high'],
                ]))
                ->assertOk();

            $this->assertSame($treasury, $town->fresh()->treasury);
        }

        Log::shouldNotHaveReceived('warning');
    }

    public function test_a_second_city_hall_is_logged_and_the_first_is_not(): void
    {
        $town = $this->townSavedAgo(15, ['treasury' => 3000, 'peak_population' => 100]);
        Log::spy();

        $this->paused($town, 2400, [$this->built('city_hall', 1, 1)]);
        $this->paused($town, 2400, [$this->built('city_hall', 1, 1)]);
        Log::shouldNotHaveReceived('warning');

        $this->paused($town, 1800, [$this->built('city_hall', 1, 1), $this->built('city_hall', 3, 3)]);

        Log::shouldHaveReceived('warning')
            ->withArgs(fn ($message, $context = []) => $message === 'save invalid'
                && $context['town'] === $town->id
                && $context['tiles'] === [['kind' => 'limit', 'x' => 3, 'y' => 3]])
            ->once();
    }

    private function school(): array
    {
        return ['x' => 1, 'y' => 1, 'type' => 'service', 'connected_to_water' => false, 'building' => 'school',
            'size' => 'small', 'level' => 1];
    }

    /** A town with a school standing and paid for, holding `$state`. */
    private function schooledTown(array $state): Town
    {
        $town = $this->townSavedAgo(15, ['treasury' => 3400, 'peak_population' => 100]);
        $this->paused($town, 3000, [$this->school()]);
        $town->forceFill(['state' => $state, 'state_version' => 1])->save();

        return $town->fresh();
    }

    public function test_a_save_can_start_a_project(): void
    {
        $town = $this->schooledTown(['research_points' => 100]);

        // The price is still in the posted treasury, as with land.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), ['research' => 'deep_wells'] + $this->payload([$this->school()], [
                'treasury' => 3000, 'population' => 0, 'tick_count' => 43,
            ]))
            ->assertOk()
            ->assertJsonPath('research.now', 'deep_wells')
            ->assertJsonPath('research.asked', 'deep_wells')
            ->assertJsonPath('research.points', 22)
            ->assertJsonPath('research.ends', 51)
            ->assertJsonPath('research.at', 43)
            ->assertJsonPath('research.done', []);

        $this->assertSame(2200, $town->fresh()->treasury);
    }

    public function test_a_refused_project_takes_nothing(): void
    {
        $town = $this->schooledTown(['research_points' => 10]);

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), ['research' => 'deep_wells'] + $this->payload([$this->school()], [
                'treasury' => 3000, 'population' => 0, 'tick_count' => 41,
            ]))
            ->assertOk()
            ->assertJsonPath('research.now', null)
            ->assertJsonPath('research.asked', 'deep_wells');

        $this->assertSame(3000, $town->fresh()->treasury);
    }

    public function test_a_save_without_research_keeps_it(): void
    {
        $town = $this->schooledTown(['research_done' => ['deep_wells'], 'research_points' => 7]);

        // A page opened before research shipped posts only what it knows.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$this->school()], [
                'treasury' => 3000, 'population' => 0, 'tick_count' => 41, 'state' => ['tax_level' => 'high'],
            ]))
            ->assertOk()
            ->assertJsonPath('research.done', ['deep_wells']);

        $this->assertSame(['deep_wells'], $town->fresh()->state['research_done']);
        $this->assertSame(7, $town->fresh()->state['research_points']);
    }

    public function test_research_bonuses_are_not_clamped(): void
    {
        $houses = array_map(fn ($x) => $this->smallHouse($x), range(0, 9));
        $town = $this->townSavedAgo(15, ['treasury' => 3000, 'peak_population' => 100]);
        $this->paused($town, 2400, $houses);
        $town->forceFill([
            'treasury' => 0, 'population' => 120, 'peak_population' => 140, 'last_saved_at' => now()->subSeconds(15),
            'state' => ['research_done' => ['market_scales', 'courtyard_houses']], 'state_version' => 1,
        ])->save();
        Log::spy();

        // One day: ten houses at 11 each with the slack, and room for 140.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload($houses, [
                'treasury' => 137, 'population' => 135, 'tick_count' => 42,
            ]))
            ->assertOk();

        $this->assertSame(137, $town->fresh()->treasury);
        $this->assertSame(135, $town->fresh()->population);
        Log::shouldNotHaveReceived('warning');
    }
}
