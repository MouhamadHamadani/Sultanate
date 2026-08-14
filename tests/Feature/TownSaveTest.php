<?php

namespace Tests\Feature;

use App\Models\Building;
use App\Models\Town;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class TownSaveTest extends TestCase
{
    use RefreshDatabase;

    private function town(): Town
    {
        return Town::startFor(User::factory()->create(), 'Qasr al-Malih');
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
            ]))
            ->assertOk()
            ->assertJsonStructure(['saved_at']);

        $town->refresh();

        $this->assertSame(4120, $town->treasury);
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
            ->postJson(route('towns.save', $town), $this->payload([$tower]))
            ->assertOk();

        $this->assertSame(1, Building::count());

        // Second save omits it — that is how a demolition reaches the server.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([]))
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
            ]))
            ->assertOk();

        $this->assertSame(100, $town->tiles()->where(['x' => 3, 'y' => 3])->value('decay'));
        $this->assertSame(12, $town->tiles()->where(['x' => 4, 'y' => 3])->value('decay'));
    }

    public function test_it_persists_road_connection_and_building_size(): void
    {
        $town = $this->town();

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([
                ['x' => 2, 'y' => 2, 'type' => 'residential', 'connected_to_water' => true,
                    'connected_to_road' => true, 'building' => null, 'size' => 'large'],
                ['x' => 3, 'y' => 2, 'type' => 'residential', 'connected_to_water' => true,
                    'connected_to_road' => false, 'building' => null, 'size' => 'small'],
                ['x' => 4, 'y' => 2, 'type' => 'service', 'connected_to_water' => false,
                    'connected_to_road' => true, 'building' => 'mosque', 'size' => 'large'],
            ]))
            ->assertOk();

        $tile = fn ($x) => $town->tiles()->where(['x' => $x, 'y' => 2])->first();

        $this->assertTrue($tile(2)->connected_to_road);
        $this->assertSame('large', $tile(2)->size);
        $this->assertFalse($tile(3)->connected_to_road);
        $this->assertSame('small', $tile(3)->size);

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
            ]))->assertOk();

        // Demolishing must not leave a large plot behind for whatever is built
        // there next — the same trap decay had.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([]))->assertOk();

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
            ]))
            ->assertOk();

        $this->assertSame(0, $town->tiles()->where(['x' => 3, 'y' => 3])->value('decay'));
    }

    public function test_clearing_a_tile_resets_its_decay(): void
    {
        $town = $this->town();
        $ruin = ['x' => 5, 'y' => 5, 'type' => 'residential', 'connected_to_water' => false, 'building' => null, 'decay' => 100];

        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([$ruin]))->assertOk();
        $this->assertSame(100, $town->tiles()->where(['x' => 5, 'y' => 5])->value('decay'));

        // Demolishing the plot must not leave the rot behind for whatever is
        // built there next.
        $this->actingAs($town->user)
            ->postJson(route('towns.save', $town), $this->payload([]))->assertOk();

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
            ], ['save_version' => 0]))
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
}
