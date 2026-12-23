<?php

namespace Tests\Feature;

use App\Livewire\Leaderboard;
use App\Models\Town;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Livewire\Livewire;
use Tests\TestCase;

class LeaderboardTest extends TestCase
{
    use RefreshDatabase;

    private function town(string $name, array $stats): Town
    {
        $town = Town::startFor(User::factory()->create(['name' => "Owner of {$name}"]), $name);
        $town->update($stats);

        return $town;
    }

    public function test_size_is_ranked_on_the_peak_not_the_present(): void
    {
        // A town that reached 900 and then lost its water still reached 900,
        // and must not be outranked by a smaller town that never fell.
        $this->town('Fallen Glory', ['population' => 0, 'peak_population' => 900, 'tick_count' => 300]);
        $this->town('Steady Hamlet', ['population' => 120, 'peak_population' => 120, 'tick_count' => 50]);

        Livewire::test(Leaderboard::class)
            ->assertSeeInOrder(['Largest town', 'Fallen Glory', 'Steady Hamlet']);
    }

    public function test_a_fallen_town_is_marked_as_such(): void
    {
        $this->town('Fallen Glory', ['population' => 0, 'peak_population' => 900, 'fallen_at' => now()]);

        Livewire::test(Leaderboard::class)
            ->assertSee('Fallen Glory')
            ->assertSee('FALLEN');
    }

    public function test_an_empty_town_that_never_fell_is_not_marked_fallen(): void
    {
        $this->town('Fresh Camp', ['population' => 0, 'peak_population' => 0]);

        Livewire::test(Leaderboard::class)
            ->assertSee('Fresh Camp')
            ->assertDontSee('FALLEN');
    }

    public function test_survival_excludes_towns_with_nobody_left(): void
    {
        // The exploit this guards: leave a dead town ticking and it would top
        // a board called "longest surviving".
        $this->town('Ghost Town', ['population' => 0, 'peak_population' => 500, 'tick_count' => 9999]);
        $this->town('Still Standing', ['population' => 40, 'peak_population' => 40, 'tick_count' => 12]);

        $rendered = Livewire::test(Leaderboard::class)->html();

        $survival = substr($rendered, strpos($rendered, 'Longest surviving'));

        $this->assertStringContainsString('Still Standing', $survival);
        $this->assertStringNotContainsString('Ghost Town', $survival, 'a dead town must not rank for survival');
    }

    public function test_relaxed_towns_are_on_neither_board(): void
    {
        // A relaxed town cannot fall, so it would top both boards on sheer
        // size and age. Ranking is for survival towns only.
        $this->town('Relaxed Metropolis', [
            'mode' => 'relaxed', 'population' => 100, 'peak_population' => 5000, 'tick_count' => 900,
        ]);
        $this->town('Survival Hamlet', [
            'mode' => 'survival', 'population' => 40, 'peak_population' => 40, 'tick_count' => 12,
        ]);

        Livewire::test(Leaderboard::class)
            ->assertDontSee('Relaxed Metropolis')
            ->assertSee('Survival Hamlet');
    }

    public function test_it_says_so_when_no_town_is_left_standing(): void
    {
        $this->town('Ghost Town', ['population' => 0, 'peak_population' => 500, 'tick_count' => 9999]);

        Livewire::test(Leaderboard::class)->assertSee('No towns still standing.');
    }

    public function test_it_highlights_the_viewers_own_town(): void
    {
        $mine = $this->town('Qasr al-Malih', ['population' => 10, 'peak_population' => 10]);
        $this->town('Someone Elses', ['population' => 99, 'peak_population' => 99]);

        Livewire::actingAs($mine->user)
            ->test(Leaderboard::class)
            ->assertSee('Qasr al-Malih');
    }

    public function test_an_empty_board_does_not_break(): void
    {
        Livewire::test(Leaderboard::class)
            ->assertOk()
            ->assertSee('No towns yet.');
    }

    public function test_the_page_is_reachable_and_behind_auth(): void
    {
        $this->get(route('leaderboard'))->assertRedirect(route('login'));

        $this->actingAs(User::factory()->create())
            ->get(route('leaderboard'))
            ->assertOk()
            ->assertSee('Leaderboard');
    }
}
