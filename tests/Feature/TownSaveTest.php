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

        // @vite rewrites the source path, so match the emitted module tag.
        $this->assertMatchesRegularExpression('~<script type="module" src="[^"]*main[^"]*\.js"~', $html);

        // A rAF loop and Livewire cannot share a page — keep this page clean.
        $this->assertStringNotContainsString('livewire', strtolower($html));

        $boot = json_decode(
            preg_replace('/.*id="sultanate-boot">(.*?)<\/script>.*/s', '$1', $html),
            true,
        );

        $this->assertSame($town->grid_w, $boot['town']['grid_w']);
        $this->assertSame(route('towns.save', $town), $boot['saveUrl']);
        $this->assertArrayHasKey('well', $boot['placeables']);
        $this->assertSame(9, $boot['placeables']['well']['radius']);
    }
}
