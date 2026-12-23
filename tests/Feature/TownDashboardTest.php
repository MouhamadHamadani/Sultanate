<?php

namespace Tests\Feature;

use App\Livewire\TownDashboard;
use App\Models\Town;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Founding a town — specifically the size picker, which is the only part of
 * the dashboard that turns a UI choice into a column value the game then has
 * to live with for the town's whole life.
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

    public static function presets(): array
    {
        return [['small'], ['medium'], ['large']];
    }

    #[DataProvider('presets')]
    public function test_each_preset_founds_a_town_at_exactly_its_configured_size(string $preset): void
    {
        $user = User::factory()->create();
        $expected = config("sultanate.town_sizes.{$preset}");

        $this->found($user, ['name' => 'Qasr al-Malih', 'sizePreset' => $preset])
            ->assertHasNoErrors();

        $town = Town::firstWhere('user_id', $user->id);

        $this->assertNotNull($town);
        $this->assertSame($expected['w'], $town->grid_w);
        $this->assertSame($expected['h'], $town->grid_h);
        // The tile rows are what the game actually reads, so a right-sized
        // column with a wrong-sized grid behind it would still be broken.
        $this->assertSame($expected['w'] * $expected['h'], $town->tiles()->count());
    }

    public function test_a_custom_size_inside_the_bounds_persists_verbatim(): void
    {
        $user = User::factory()->create();

        $this->found($user, [
            'name' => 'Bir Sahra',
            'sizePreset' => 'custom',
            'customW' => 40,
            'customH' => 18,
        ])->assertHasNoErrors();

        $town = Town::firstWhere('user_id', $user->id);

        $this->assertSame(40, $town->grid_w);
        $this->assertSame(18, $town->grid_h);
        $this->assertSame(40 * 18, $town->tiles()->count());
    }

    /**
     * Data providers run before the framework boots, so the bound itself can't
     * be read here — only which end of it to step past.
     */
    public static function outOfBounds(): array
    {
        return [
            'width under the floor' => ['customW', 'min', -1],
            'width over the ceiling' => ['customW', 'max', 1],
            'height under the floor' => ['customH', 'min', -1],
            'height over the ceiling' => ['customH', 'max', 1],
        ];
    }

    /**
     * Rejected outright, not silently clamped — a player who typed 200 should
     * be told, not handed a 60-wide town they didn't ask for.
     */
    #[DataProvider('outOfBounds')]
    public function test_a_custom_size_outside_the_bounds_is_rejected(string $field, string $bound, int $step): void
    {
        $user = User::factory()->create();
        $value = config("sultanate.town_size_bounds.{$bound}") + $step;

        $this->found($user, [
            'name' => 'Bir Sahra',
            'sizePreset' => 'custom',
            'customW' => 24,
            'customH' => 20,
            $field => $value,
        ])->assertHasErrors($field);

        $this->assertSame(0, $user->towns()->count());
    }

    public function test_a_custom_size_needs_both_dimensions(): void
    {
        $user = User::factory()->create();

        $this->found($user, ['name' => 'Bir Sahra', 'sizePreset' => 'custom'])
            ->assertHasErrors(['customW', 'customH']);

        $this->assertSame(0, $user->towns()->count());
    }

    public function test_an_unknown_preset_is_rejected(): void
    {
        $user = User::factory()->create();

        $this->found($user, ['name' => 'Bir Sahra', 'sizePreset' => 'enormous'])
            ->assertHasErrors('sizePreset');

        $this->assertSame(0, $user->towns()->count());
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

    /** Same lesson as the size preset: $mode is client-supplied, so a bogus one must reach validation, not a render crash. */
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

    /** Regression guard: the size picker must not have loosened name validation. */
    public function test_a_town_still_needs_a_name(): void
    {
        $user = User::factory()->create();

        $this->found($user, ['name' => ''])->assertHasErrors('name');

        $this->assertSame(0, $user->towns()->count());
    }
}
