<?php

namespace Tests\Feature;

use App\Livewire\Auth\Login;
use App\Livewire\Auth\Register;
use App\Livewire\TownDashboard;
use App\Models\Town;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Livewire\Livewire;
use Tests\TestCase;

class AuthTest extends TestCase
{
    use RefreshDatabase;

    private const PASSWORD = 'correct-horse-battery';

    private function user(): User
    {
        return User::factory()->create(['password' => Hash::make(self::PASSWORD)]);
    }

    /* ── the runtime actually reaches the page ───────────────────────── */

    /**
     * One request per test method on purpose: FrontendAssets::scripts() returns
     * '' once it has emitted, and that flag outlives a request inside a single
     * test process — two GETs in one method would false-fail the second.
     */
    public function test_the_login_page_loads_the_livewire_runtime(): void
    {
        $html = $this->get(route('login'))->assertOk()->getContent();

        // @livewireScriptConfig alone leaves every wire:model/wire:submit inert.
        $this->assertStringContainsString('livewire.js', $html);
        $this->assertStringContainsString('wire:submit="login"', $html);
    }

    public function test_the_register_page_loads_the_livewire_runtime(): void
    {
        $html = $this->get(route('register'))->assertOk()->getContent();

        $this->assertStringContainsString('livewire.js', $html);
        $this->assertStringContainsString('wire:submit="register"', $html);
    }

    public function test_the_hero_screens_carry_the_import_map_and_a_mount(): void
    {
        $html = $this->get(route('landing'))->assertOk()->getContent();

        $this->assertStringContainsString('id="hero"', $html);
        $this->assertStringContainsString('"three": "https://unpkg.com/three@', $html);
        // Phones get the CSS gradient instead of ~600 kB of renderer.
        $this->assertStringContainsString('data-hero-min-width="768"', $html);
    }

    public function test_pages_without_a_hero_still_ship_no_mount(): void
    {
        // hero.js is on every page but must stay inert without a #hero element,
        // so the dashboard never pulls the renderer down.
        $html = $this->actingAs($this->user())->get(route('dashboard'))->assertOk()->getContent();

        $this->assertStringNotContainsString('id="hero"', $html);
        $this->assertStringContainsString('hero', $html, 'the hero bundle is still loaded, just inert');
    }

    /* ── register ────────────────────────────────────────────────────── */

    public function test_a_visitor_can_register_and_lands_on_the_dashboard(): void
    {
        Livewire::test(Register::class)
            ->set('name', 'Zayd')
            ->set('email', 'zayd@example.com')
            ->set('password', self::PASSWORD)
            ->set('password_confirmation', self::PASSWORD)
            ->call('register')
            ->assertRedirect(route('dashboard'));

        $this->assertTrue(Auth::check());
        $this->assertSame('Zayd', Auth::user()->name);
        $this->assertTrue(Hash::check(self::PASSWORD, Auth::user()->password));
    }

    public function test_register_rejects_a_mismatched_confirmation(): void
    {
        Livewire::test(Register::class)
            ->set('name', 'Zayd')
            ->set('email', 'zayd@example.com')
            ->set('password', self::PASSWORD)
            ->set('password_confirmation', 'something-else')
            ->call('register')
            ->assertHasErrors('password');

        $this->assertGuest();
    }

    public function test_register_rejects_a_duplicate_email(): void
    {
        $existing = $this->user();

        Livewire::test(Register::class)
            ->set('name', 'Zayd')
            ->set('email', $existing->email)
            ->set('password', self::PASSWORD)
            ->set('password_confirmation', self::PASSWORD)
            ->call('register')
            ->assertHasErrors('email');

        $this->assertGuest();
    }

    /* ── login ───────────────────────────────────────────────────────── */

    public function test_a_user_can_log_in(): void
    {
        $user = $this->user();

        Livewire::test(Login::class)
            ->set('email', $user->email)
            ->set('password', self::PASSWORD)
            ->call('login')
            ->assertRedirect(route('dashboard'));

        $this->assertAuthenticatedAs($user);
    }

    public function test_login_rejects_a_bad_password(): void
    {
        $user = $this->user();

        Livewire::test(Login::class)
            ->set('email', $user->email)
            ->set('password', 'wrong')
            ->call('login')
            ->assertHasErrors('email');

        $this->assertGuest();
    }

    public function test_login_is_rate_limited(): void
    {
        $user = $this->user();

        $attempt = fn (string $password) => Livewire::test(Login::class)
            ->set('email', $user->email)
            ->set('password', $password)
            ->call('login');

        for ($i = 0; $i < 5; $i++) {
            $attempt('wrong')->assertHasErrors('email');
        }

        // Sixth attempt is refused even though the password is now correct.
        $attempt(self::PASSWORD)->assertHasErrors('email');
        $this->assertGuest();
    }

    /* ── the flow the dashboard hands off to the game ────────────────── */

    public function test_founding_a_town_builds_a_grid_and_redirects_to_play(): void
    {
        $user = $this->user();

        $component = Livewire::actingAs($user)
            ->test(TownDashboard::class)
            ->set('name', 'Qasr al-Malih')
            ->call('found');

        $town = Town::firstWhere('user_id', $user->id);

        $this->assertNotNull($town);
        $component->assertRedirect(route('play', $town));
        $this->assertSame($town->grid_w * $town->grid_h, $town->tiles()->count());
        $this->assertSame(config('sultanate.starting_treasury'), $town->treasury);
    }

    /**
     * startFor() grew optional size arguments; every caller that predates them
     * (the seeder, the other test files) must keep landing on the same town it
     * always founded.
     */
    public function test_founding_without_a_size_still_uses_the_medium_preset(): void
    {
        $town = Town::startFor($this->user(), 'Qasr al-Malih');
        $medium = config('sultanate.town_sizes.medium');

        $this->assertSame($medium['w'], $town->grid_w);
        $this->assertSame($medium['h'], $town->grid_h);
        $this->assertSame(config('sultanate.grid.w'), $town->grid_w);
        $this->assertSame(config('sultanate.grid.h'), $town->grid_h);
    }

    public function test_a_user_may_hold_more_than_one_town(): void
    {
        $user = $this->user();

        Town::startFor($user, 'First');
        Town::startFor($user, 'Second');

        // No unique constraint on towns.user_id — multi-town is a v2 feature
        // that must not need a schema change.
        $this->assertSame(2, $user->towns()->count());
    }

    public function test_the_dashboard_is_behind_auth(): void
    {
        $this->get(route('dashboard'))->assertRedirect(route('login'));
        $this->get(route('leaderboard'))->assertRedirect(route('login'));
    }
}
