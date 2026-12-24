<?php

namespace Tests\Feature;

use App\Models\Town;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class PlayBootTest extends TestCase
{
    use RefreshDatabase;

    /** Founds a town, opens the play page as its owner, returns the decoded boot island. */
    private function boot(?string $mode = null, array $attributes = []): array
    {
        $user = User::factory()->create();
        $town = Town::startFor($user, 'Boot', null, null, $mode);

        if ($attributes !== []) {
            $town->forceFill($attributes)->save();
        }

        $html = $this->actingAs($user)->get(route('play', $town))->assertOk()->getContent();

        $this->assertSame(1, preg_match('/id="sultanate-boot"[^>]*>(.*?)<\/script>/s', $html, $m), 'boot island not found');

        return json_decode($m[1], true, 512, JSON_THROW_ON_ERROR);
    }

    public function test_boot_carries_mode_rules_ranks_and_fall(): void
    {
        $boot = $this->boot('relaxed');

        $this->assertSame('relaxed', $boot['mode']);
        $this->assertFalse($boot['modeRules']['ruin']);
        $this->assertFalse($boot['fallen']);
        $this->assertCount(4, $boot['ranks']);
        $this->assertSame(5, $boot['fall']['grace_days']);
        $this->assertArrayHasKey('peak_population', $boot['town']);
    }

    public function test_boot_carries_the_research_tree(): void
    {
        $boot = $this->boot('survival');

        $this->assertSame(80, $boot['research']['deep_wells']['points']);
        $this->assertSame('Deep wells', $boot['research']['deep_wells']['label']);
    }

    public function test_the_page_carries_the_research_hooks_main_js_binds_to(): void
    {
        $user = User::factory()->create();
        $town = Town::startFor($user, 'Hooks', null, null, 'survival');
        $page = $this->actingAs($user)->get(route('play', $town))->assertOk();

        $page->assertSee('data-hud="research-toggle"', false)
            ->assertSee('data-hud="research"', false)
            ->assertSee('data-hud="research-done"', false);
        $html = $page->getContent();
        // The upkeep on a build button is repainted when research cuts it.
        $this->assertMatchesRegularExpression('/data-tool="housing"(?:(?!data-tool=).)*data-part="upkeep"/s', $html);
        $this->assertMatchesRegularExpression('/data-hud="goal-done".*?data-hud="research-done"/s', $html);
        // So is the reach or supply its description quotes.
        $this->assertMatchesRegularExpression('/data-tool="well"(?:(?!data-tool=).)*data-part="desc">Water reaches 9 cells</s', $html);
        $page->assertSee('Supplies 3 date souks by road')->assertSee('Order across 11 cells');
    }

    public function test_a_survival_town_boots_with_survival_rules(): void
    {
        $boot = $this->boot('survival');

        $this->assertSame('survival', $boot['mode']);
        $this->assertTrue($boot['modeRules']['ruin']);
        $this->assertTrue($boot['modeRules']['can_fall']);
    }

    public function test_a_fallen_town_boots_as_fallen(): void
    {
        $boot = $this->boot('survival', ['fallen_at' => now()]);

        $this->assertTrue($boot['fallen']);
    }

    public function test_an_unknown_stored_mode_falls_back_to_the_default_modes_rules(): void
    {
        $boot = $this->boot('survival', ['mode' => 'legacy-nonsense']);

        $this->assertSame(config('sultanate.modes.'.config('sultanate.default_mode')), $boot['modeRules']);
    }

    public function test_boot_carries_the_supply_rule_and_its_grace(): void
    {
        $boot = $this->boot();

        $this->assertSame(100, $boot['supplyGraceDays']);
        $this->assertSame(0.5, $boot['tick']['unsupplied_tax_share']);
        $this->assertSame(3, $boot['tick']['max_growth_goods']);
        $this->assertArrayNotHasKey('supply_from', $boot['state']);

        $this->assertSame(250, $this->boot(null, ['state' => ['supply_from' => 250]])['state']['supply_from']);
    }

    public function test_the_page_carries_the_rank_hooks_main_js_binds_to(): void
    {
        $user = User::factory()->create();
        $town = Town::startFor($user, 'Boot');

        $html = $this->actingAs($user)->get(route('play', $town))->assertOk()
            ->assertSee('data-hud="rank"', false)
            ->assertSee('data-hud="rank-bar"', false)
            ->assertSee('data-hud="rank-next"', false)
            ->getContent();

        $this->assertSame(1, preg_match('/<div[^>]*data-hud="rankup".*?<\/p>/s', $html, $m), 'rank-up banner not found');
        $this->assertStringContainsString('data-part="rank"', $m[0]);
        $this->assertStringContainsString('data-part="unlocks"', $m[0]);
    }

    /** A faster button than the server allows for would clamp every honest save made at that speed. */
    public function test_no_speed_button_outruns_the_save_ceiling(): void
    {
        $user = User::factory()->create();
        $town = Town::startFor($user, 'Boot');

        $html = $this->actingAs($user)->get(route('play', $town))->assertOk()->getContent();

        $this->assertGreaterThan(0, preg_match_all('/data-speed="([\d.]+)"/', $html, $m), 'no speed buttons found');
        $this->assertLessThanOrEqual(config('sultanate.save_limits.max_speed'), max(array_map('floatval', $m[1])));
    }

    public function test_the_page_carries_the_fall_hooks_main_js_binds_to(): void
    {
        $user = User::factory()->create();
        $town = Town::startFor($user, 'Boot');

        $html = $this->actingAs($user)->get(route('play', $town))->assertOk()
            ->assertSee('data-hud="build-panel"', false)
            ->getContent();

        // The parts are looked up inside the card, so they have to be in it:
        // a miss throws from within the frame loop.
        $this->assertSame(1, preg_match('/<div[^>]*data-hud="fallen".*?<\/a>/s', $html, $m), 'fallen card not found');
        $this->assertStringContainsString('data-part="days"', $m[0]);
        $this->assertStringContainsString('data-part="peak"', $m[0]);
        $this->assertStringContainsString('href="'.route('dashboard').'"', $m[0]);
        $this->assertStringContainsString('Found a new town', $m[0]);
    }

    public function test_the_page_carries_the_goal_hooks_main_js_binds_to(): void
    {
        $user = User::factory()->create();
        $town = Town::startFor($user, 'Boot');

        $html = $this->actingAs($user)->get(route('play', $town))->assertOk()->getContent();

        $this->assertSame(1, preg_match('/<div[^>]*data-hud="goals"[^>]*>/', $html, $m), 'goals panel not found');
        $this->assertStringContainsString('hidden', $m[0]);
        // It stands in a column beside the build panel, on the status bar.
        $this->assertSame(1, preg_match('/<div[^>]*start-\[260px\][^>]*>/', $html, $column), 'goals column not found');
        foreach (['absolute', 'bottom-12', 'w-60', 'flex-col'] as $class) {
            $this->assertStringContainsString($class, $column[0]);
        }
        // No z-index: the ledger and the takeover card have to cover it.
        $this->assertDoesNotMatchRegularExpression('/[" ]z-/', $column[0].$m[0]);
        $this->assertMatchesRegularExpression('/data-hud="goals".*?data-hud="collapse-goals".*?data-part="list"/s', $html);

        // The banner and the notice share one top-centre column, so they stack.
        $this->assertMatchesRegularExpression(
            '/<div[^>]*inset-x-0[^>]*flex-col[^>]*>.*?data-hud="rankup".*?role="status"\s+data-hud="goal-done".*?data-part="list"/s',
            $html,
        );
    }

    public function test_boot_carries_an_empty_state_as_an_object(): void
    {
        $user = User::factory()->create();
        $town = Town::startFor($user, 'Boot');
        // Junk that reached the column by some other road stays on the server.
        $town->forceFill(['state' => ['junk' => 1]])->save();

        $html = $this->actingAs($user)->get(route('play', $town))->assertOk()->getContent();

        // Checked on the raw text: decoded, `{}` and `[]` look the same, and in
        // the browser an array would drop every key set on it when re-posted.
        $this->assertStringContainsString('"state":{}', $html);
    }

    public function test_boot_tick_constants_carry_the_day_length(): void
    {
        $boot = $this->boot();

        $this->assertSame(40000, $boot['tick']['ms_per_day']);
    }

    public function test_boot_carries_the_goals(): void
    {
        $boot = $this->boot(null, [
            'peak_population' => 70,
            'state' => ['goals_done' => ['people_50'], 'goals_pending' => ['people_50' => 100]],
        ]);

        $this->assertSame(['people_100', 'homes_10', 'level2_1'], array_column($boot['goals']['show'], 'id'));
        $this->assertSame(70, $boot['goals']['show'][0]['progress']);
        $this->assertSame([['id' => 'people_50', 'title' => config('sultanate.goals.0.title'), 'reward' => 100]], $boot['goals']['pending']);
    }

    public function test_the_page_carries_the_land_hooks_main_js_binds_to(): void
    {
        $user = User::factory()->create();
        $town = Town::startFor($user, 'Boot');

        $html = $this->actingAs($user)->get(route('play', $town))->assertOk()
            ->assertSee('data-tool="land"', false)
            ->getContent();

        // The parts are looked up inside the card, so they have to be in it.
        $this->assertSame(1, preg_match('/<div[^>]*data-hud="buy-land".*?data-part="cancel"/s', $html, $m), 'buy-land card not found');
        $this->assertStringContainsString('data-part="price"', $m[0]);
        $this->assertStringContainsString('data-part="buy"', $m[0]);
        $this->assertStringContainsString('Nothing is refunded', $m[0]);
    }

    public function test_the_page_carries_the_supply_hooks_main_js_binds_to(): void
    {
        $user = User::factory()->create();
        $town = Town::startFor($user, 'Boot');

        $html = $this->actingAs($user)->get(route('play', $town))->assertOk()
            ->assertSee('>Supply</span>', false)
            ->assertSee('data-tool="date_grove"', false)
            ->assertSee('data-tool="fishing_dock"', false)
            ->getContent();

        // In the top-centre column: under the buy-land card, so its arrival and
        // going never move Buy, and clear of the inspector and the goals.
        $this->assertMatchesRegularExpression('/data-hud="buy-land".*?data-hud="supply-grace".*?data-hud="rankup"/s', $html);
        $this->assertSame(1, preg_match('/<div[^>]*data-hud="supply-grace"[^>]*>/', $html, $m), 'supply notice not found');
        $this->assertStringContainsString('hidden', $m[0]);
        // It never takes a click from the map.
        $this->assertStringNotContainsString('pointer-events-auto', $m[0]);
    }

    public function test_the_page_carries_the_demand_hooks_main_js_binds_to(): void
    {
        $user = User::factory()->create();
        $town = Town::startFor($user, 'Boot');

        $html = $this->actingAs($user)->get(route('play', $town))->assertOk()->getContent();

        // Above the goals in the same column, so the two cannot overlap.
        $this->assertMatchesRegularExpression(
            '/start-\[260px\].*?data-hud="demands".*?data-hud="collapse-demands".*?data-part="list".*?data-hud="goals"/s',
            $html,
        );
        $this->assertSame(1, preg_match('/<div[^>]*data-hud="demands"[^>]*>/', $html, $m), 'demands panel not found');
        $this->assertStringContainsString('hidden', $m[0]);
        $this->assertDoesNotMatchRegularExpression('/[" ]z-/', $m[0]);

        // The grace notice sits under the supply one and takes no click.
        $this->assertMatchesRegularExpression('/data-hud="supply-grace".*?data-hud="demand-grace".*?data-hud="rankup"/s', $html);
        $this->assertSame(1, preg_match('/<div[^>]*data-hud="demand-grace"[^>]*>/', $html, $m), 'demand notice not found');
        $this->assertStringContainsString('hidden', $m[0]);
        $this->assertStringNotContainsString('pointer-events-auto', $m[0]);
    }

    public function test_the_page_carries_the_event_hooks_main_js_binds_to(): void
    {
        $user = User::factory()->create();
        $town = Town::startFor($user, 'Boot');

        $html = $this->actingAs($user)->get(route('play', $town))->assertOk()->getContent();

        // Under the notices in the centre column, hidden until main.js has a warning.
        $this->assertMatchesRegularExpression(
            '/data-hud="demand-grace".*?data-hud="event".*?data-part="title".*?data-part="lines".*?data-part="protect".*?data-part="board".*?data-hud="rankup"/s',
            $html,
        );
        $this->assertSame(1, preg_match('/<div[^>]*data-hud="event"[^>]*>/', $html, $m), 'event card not found');
        $this->assertStringContainsString('hidden', $m[0]);
    }

    public function test_an_open_town_offers_no_land(): void
    {
        $user = User::factory()->create();
        $town = Town::startFor($user, 'Boot', 24, 20);

        $this->actingAs($user)->get(route('play', $town))->assertOk()
            ->assertDontSee('data-tool="land"', false);
    }

    public function test_boot_carries_the_building_levels(): void
    {
        $boot = $this->boot();

        $this->assertSame([1, 2, 3], array_keys($boot['levels']));
        $this->assertSame(0.75, $boot['levels'][2]['cost']);
        $this->assertSame('town', $boot['levels'][3]['rank']);
        $this->assertTrue($boot['placeables']['housing']['levels']);
    }
}
