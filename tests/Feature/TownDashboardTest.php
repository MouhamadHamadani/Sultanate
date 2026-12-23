<?php

namespace Tests\Feature;

use App\Livewire\TownDashboard;
use App\Models\Town;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Livewire\Livewire;
use Tests\TestCase;

/**
 * Founding a town — the part of the dashboard that turns a UI choice into a
 * column value the game then has to live with for the town's whole life.
 */
class TownDashboardTest extends TestCase
{
    use RefreshDatabase;

    private function found(User $user, array $set): \Livewire\Features\SupportTesting\Testable
    {
        $component = Livewire::actingAs($user)->test(TownDashboard::class);

        foreach ($set as $key => $value) {
            $component->set($key, $value);
        }

        return $component->call('found');
    }

    public function test_founding_gives_a_world(): void
    {
        $user = User::factory()->create();
        $side = config('sultanate.world.map');

        $this->found($user, ['name' => 'Qasr al-Malih'])->assertHasNoErrors();

        $town = Town::firstWhere('user_id', $user->id);

        $this->assertSame([$side, $side], [$town->grid_w, $town->grid_h]);
        // The tile rows are what the game actually reads, so a right-sized
        // column with a wrong-sized grid behind it would still be broken.
        $this->assertSame($side * $side, $town->tiles()->count());
        $this->assertNotNull($town->map);
    }

    public function test_the_founding_form_offers_no_size(): void
    {
        Livewire::actingAs(User::factory()->create())->test(TownDashboard::class)
            ->assertDontSeeText('Town size')
            ->assertSeeText('a river and land to buy');
    }

    public function test_a_town_can_be_founded_relaxed(): void
    {
        $user = User::factory()->create();

        Livewire::actingAs($user)->test(TownDashboard::class)
            ->set('name', 'A')
            ->call('selectMode', 'relaxed')
            ->call('found')
            ->assertHasNoErrors();

        $this->assertSame('relaxed', Town::firstWhere('user_id', $user->id)->mode);
    }

    public function test_mode_defaults_to_survival(): void
    {
        $user = User::factory()->create();

        $this->found($user, ['name' => 'A'])->assertHasNoErrors();

        $this->assertSame('survival', Town::firstWhere('user_id', $user->id)->mode);
    }

    /** $mode is client-supplied, so a bogus one must reach validation, not a render crash. */
    public function test_an_unknown_mode_is_a_validation_error_not_a_crash(): void
    {
        $user = User::factory()->create();

        $this->found($user, ['name' => 'A', 'mode' => 'bogus'])
            ->assertHasErrors('mode')
            ->assertOk();

        $this->assertSame(0, $user->towns()->count());
    }

    public function test_each_town_card_shows_its_mode_badge(): void
    {
        $user = User::factory()->create();
        Town::startFor($user, 'Alpha', null, null, 'relaxed');
        Town::startFor($user, 'Beta');

        Livewire::actingAs($user)->test(TownDashboard::class)
            ->assertSeeHtml('data-town-mode="relaxed"')
            ->assertSeeHtml('data-town-mode="survival"');
    }

    public function test_a_town_with_an_unknown_stored_mode_still_renders(): void
    {
        $user = User::factory()->create();
        $town = Town::startFor($user, 'Odd');
        $town->forceFill(['mode' => 'legacy'])->save();

        Livewire::actingAs($user)->test(TownDashboard::class)
            ->assertOk()
            ->assertSeeHtml('data-town-mode="legacy"')
            ->assertSeeHtml('>Legacy</span>');
    }

    public function test_a_fallen_town_shows_its_record(): void
    {
        $user = User::factory()->create();
        Town::startFor($user, 'Ruin')->forceFill([
            'fallen_at' => now(),
            'tick_count' => 87,
            'peak_population' => 240,
        ])->save();

        Livewire::actingAs($user)->test(TownDashboard::class)
            ->assertSeeText('Fallen')
            ->assertSeeText('87')
            ->assertSeeText('240')
            ->assertSeeHtml('>View</a>')
            ->assertDontSeeHtml('>Enter</a>');
    }

    public function test_a_standing_town_is_entered_and_not_called_fallen(): void
    {
        $user = User::factory()->create();
        Town::startFor($user, 'Alive');

        Livewire::actingAs($user)->test(TownDashboard::class)
            ->assertDontSeeText('Fallen')
            ->assertSeeHtml('>Enter</a>');
    }

    public function test_a_town_still_needs_a_name(): void
    {
        $user = User::factory()->create();

        $this->found($user, ['name' => ''])->assertHasErrors('name');

        $this->assertSame(0, $user->towns()->count());
    }
}
