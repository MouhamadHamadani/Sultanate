<?php

namespace Tests\Feature;

use App\Livewire\TownDashboard;
use App\Models\Town;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Livewire\Livewire;
use Tests\TestCase;

/** The practice town, and the one standing city an account may have. */
class TutorialTest extends TestCase
{
    use RefreshDatabase;

    private function dashboard(User $user): \Livewire\Features\SupportTesting\Testable
    {
        return Livewire::actingAs($user)->test(TownDashboard::class);
    }

    private function found(User $user, string $mode = 'survival'): \Livewire\Features\SupportTesting\Testable
    {
        return $this->dashboard($user)->set('name', 'City')->set('mode', $mode)->call('found');
    }

    public function test_starting_the_tutorial_makes_one_small_town(): void
    {
        $user = User::factory()->create();

        $this->dashboard($user)->call('startTutorial');
        $this->dashboard($user)->call('startTutorial');

        $town = $user->towns()->sole();
        $this->assertSame('tutorial', $town->mode);
        $this->assertSame([14, 14, 6000], [$town->grid_w, $town->grid_h, $town->treasury]);
        $this->assertNull($town->map);
        $this->assertSame(14 * 14, $town->tiles()->count());
    }

    public function test_the_tutorial_cannot_be_founded_from_the_form(): void
    {
        $user = User::factory()->create();

        $this->found($user, 'tutorial')->assertHasErrors('mode');

        $this->assertSame(0, $user->towns()->count());
    }

    public function test_one_standing_city_an_account(): void
    {
        $user = User::factory()->create();
        $this->found($user)->assertHasNoErrors();

        $this->found($user, 'relaxed')->assertHasErrors('name');

        $this->assertSame(1, $user->towns()->count());
        $this->dashboard($user)
            ->assertDontSeeHtml('wire:submit="found"')
            ->assertSeeText('You have a city')
            ->assertSeeText('Play the tutorial');
    }

    public function test_a_fallen_city_or_a_tutorial_does_not_block_founding(): void
    {
        $user = User::factory()->create();
        Town::startFor($user, 'Ruin')->forceFill(['fallen_at' => now()])->save();
        Town::startTutorial($user);

        $this->found($user)->assertHasNoErrors();

        $this->assertSame(3, $user->towns()->count());
    }

    public function test_cities_already_held_are_kept(): void
    {
        $user = User::factory()->create();
        Town::startFor($user, 'One');
        Town::startFor($user, 'Two');

        $this->dashboard($user)->assertSeeText('One')->assertSeeText('Two');

        $this->assertSame(2, $user->towns()->count());
    }

    public function test_a_newcomer_is_offered_the_practice_town_and_the_founding_form(): void
    {
        $this->dashboard(User::factory()->create())
            ->assertSeeText('Learn with a practice town')
            ->assertSeeHtml('wire:submit="found"')
            // The mode picker offers no tutorial.
            ->assertDontSeeHtml("selectMode('tutorial')");
    }

    public function test_the_tutorial_earns_no_goals_events_or_ranking(): void
    {
        $user = User::factory()->create();
        $town = Town::startTutorial($user);
        $town->forceFill(['peak_population' => 700])->save();

        $houses = array_map(fn ($x) => [
            'x' => $x, 'y' => 2, 'type' => 'residential', 'connected_to_water' => true,
            'connected_to_road' => true, 'building' => null, 'size' => 'small', 'level' => 1, 'decay' => 0,
        ], range(0, 11));

        $reply = $this->actingAs($user)->postJson(route('towns.save', $town), [
            'treasury' => 0, 'population' => 0, 'order_level' => 100, 'tick_count' => 0, 'tiles' => $houses,
        ])->assertOk();

        $this->assertSame(['show' => [], 'pending' => []], $reply->json('goals'));
        $this->assertNull($reply->json('events_from'));
        $state = $town->refresh()->state;
        $this->assertArrayNotHasKey('goals_done', $state);
        $this->assertArrayNotHasKey('events_from', $state);
        $this->assertSame(0, Town::ranked()->count());
    }

    public function test_the_tutorial_boots_with_its_steps_and_buildings(): void
    {
        $user = User::factory()->create();
        $town = Town::startTutorial($user);

        $boot = $this->actingAs($user)->get(route('play', $town))->assertOk()->viewData('boot');

        $this->assertSame(
            ['road', 'well', 'channel', 'homes', 'souk', 'supply', 'watch'],
            array_column($boot['tutorial']['steps'], 'id'),
        );
        $this->assertContains('date_grove', $boot['tutorial']['buildings']);
        $this->assertSame([], $boot['goals']['show']);
    }

    public function test_the_tutorial_page_offers_only_its_buildings(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user)->get(route('play', Town::startTutorial($user)))
            ->assertSee('data-hud="tutorial-done"', false)
            ->assertSee('data-tool="date_grove"', false)
            ->assertDontSee('data-tool="mosque"', false)
            ->assertSee('Skip the tutorial');

        $this->actingAs($user)->get(route('play', Town::startFor($user, 'City')))
            ->assertDontSee('data-hud="tutorial-done"', false)
            ->assertSee('data-tool="mosque"', false);
    }

    public function test_a_real_town_boots_without_a_tutorial(): void
    {
        $user = User::factory()->create();
        $town = Town::startFor($user, 'City');

        $boot = $this->actingAs($user)->get(route('play', $town))->assertOk()->viewData('boot');

        $this->assertNull($boot['tutorial']);
        $this->assertNotSame([], $boot['goals']['show']);
    }
}
