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
