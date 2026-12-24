<?php

namespace Tests\Feature;

use App\Models\Town;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/** The server's part in events: the earliest day of a town's first one, and the boot. */
class EventsTest extends TestCase
{
    use RefreshDatabase;

    private User $user;

    private function town(int $tick, int $peak): Town
    {
        $this->user = User::factory()->create();
        $town = Town::startFor($this->user, 'E', 24, 20);
        $town->update(['treasury' => 4120, 'population' => $peak, 'peak_population' => $peak, 'tick_count' => $tick]);

        return $town;
    }

    /** Saves as the owner and returns the reply. */
    private function save(Town $town, array $more = []): array
    {
        $town->refresh();

        return $this->actingAs($this->user)->postJson(route('towns.save', $town), $more + [
            'save_version' => $town->save_version,
            'treasury' => 4120,
            'population' => 0,
            'order_level' => 50,
            'tick_count' => $town->tick_count,
            'tiles' => [],
        ])->assertOk()->json();
    }

    private function boot(Town $town): array
    {
        $html = $this->actingAs($this->user)->get(route('play', $town))->assertOk()->getContent();
        $this->assertSame(1, preg_match('/id="sultanate-boot"[^>]*>(.*?)<\/script>/s', $html, $m), 'boot island not found');

        return json_decode($m[1], true, 512, JSON_THROW_ON_ERROR);
    }

    public function test_a_save_from_a_village_starts_the_clock(): void
    {
        $town = $this->town(41, 100);
        $reply = $this->save($town);

        $this->assertSame(71, $town->refresh()->state['events_from'] ?? null);
        $this->assertSame(71, $reply['events_from'] ?? null);
    }

    public function test_the_clock_is_set_once(): void
    {
        $town = $this->town(41, 100);
        $this->save($town);
        $town->update(['tick_count' => 50]);
        $this->save($town);

        $this->assertSame(71, $town->refresh()->state['events_from']);
    }

    public function test_a_hamlet_has_none(): void
    {
        $town = $this->town(41, 99);
        $reply = $this->save($town);

        $this->assertArrayNotHasKey('events_from', $town->refresh()->state);
        $this->assertArrayHasKey('events_from', $reply);
        $this->assertNull($reply['events_from']);
    }

    public function test_an_old_town_gets_the_same_thirty_days(): void
    {
        $town = $this->town(5000, 700);
        $this->save($town);

        $this->assertSame(5030, $town->refresh()->state['events_from'] ?? null);
    }

    public function test_the_client_cannot_move_it_and_keeps_its_boards(): void
    {
        $town = $this->town(41, 100);
        $this->save($town);
        $this->save($town, ['state' => ['events_from' => 1, 'boarded_for' => 75, 'tax_level' => 'normal']]);

        $state = $town->refresh()->state;
        $this->assertSame(71, $state['events_from'] ?? null);
        $this->assertSame(75, $state['boarded_for'] ?? null);
        $this->assertSame(75, $this->boot($town)['state']['boarded_for'] ?? null);
    }

    public function test_the_boot_carries_the_events_rules(): void
    {
        $boot = $this->boot($this->town(0, 0));

        $this->assertSame(30, $boot['events']['calm_days'] ?? null);
        $this->assertSame(6, $boot['daysPerCycle'] ?? null);
        $this->assertSame('robbers', $boot['placeables']['watchtower']['protects'] ?? null);
        $this->assertSame('sandstorm', $boot['placeables']['garden']['protects'] ?? null);
        $this->assertSame('village', $boot['placeables']['garden']['rank']);
    }
}
