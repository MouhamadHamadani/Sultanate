<?php

namespace Tests\Feature;

use App\Models\Town;
use App\Models\User;
use App\Support\TownState;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** The migration that gives standing towns their days of full tax before the supply rule. */
class SupplyGraceTest extends TestCase
{
    use RefreshDatabase;

    private function migration(): object
    {
        return require database_path('migrations/2026_12_23_140000_give_towns_a_supply_grace.php');
    }

    private function town(int $tick, string $state = '{}', int $version = TownState::VERSION): Town
    {
        $town = Town::startFor(User::factory()->create(), 'Old', 4, 4);
        DB::table('towns')->where('id', $town->id)->update(['tick_count' => $tick, 'state' => $state, 'state_version' => $version]);

        return $town;
    }

    public function test_every_existing_town_gets_its_grace_from_the_day_it_is_on(): void
    {
        $played = $this->town(99, '{"goals_done":["people_50"],"goals_pending":{"people_50":100}}');
        $fresh = $this->town(0);
        $newer = $this->town(7, '{"newer":1}', TownState::VERSION + 1);
        $null = $this->town(3, 'null', 0);

        $this->migration()->up();

        $this->assertEquals(
            ['goals_done' => ['people_50'], 'goals_pending' => ['people_50' => 100], 'supply_from' => 199],
            $played->refresh()->state,
        );
        $this->assertSame(['supply_from' => 100], $fresh->refresh()->state);
        $this->assertEquals(['newer' => 1, 'supply_from' => 107], $newer->refresh()->state);
        $this->assertSame(TownState::VERSION + 1, $newer->state_version);
        $this->assertSame(['supply_from' => 103], $null->refresh()->state);
        $this->assertSame(TownState::VERSION, $null->state_version);

        $this->migration()->down();

        $this->assertEquals(
            ['goals_done' => ['people_50'], 'goals_pending' => ['people_50' => 100]],
            $played->refresh()->state,
        );
        $this->assertSame('{}', $fresh->refresh()->getRawOriginal('state'));
    }

    public function test_a_town_founded_afterwards_has_none(): void
    {
        $town = Town::startFor(User::factory()->create(), 'New')->refresh();

        $this->assertArrayNotHasKey('supply_from', $town->state);
    }
}
