<?php

namespace Tests\Feature;

use App\Models\Town;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ModeTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_new_town_defaults_to_survival(): void
    {
        $town = Town::startFor(User::factory()->create(), 'A')->fresh();

        $this->assertSame('survival', $town->mode);
        $this->assertNull($town->fallen_at);
    }

    public function test_a_town_can_be_founded_relaxed(): void
    {
        $town = Town::startFor(User::factory()->create(), 'A', null, null, 'relaxed')->fresh();

        $this->assertSame('relaxed', $town->mode);
    }

    public function test_the_ranked_scope_excludes_relaxed_towns(): void
    {
        $user = User::factory()->create();
        Town::startFor($user, 'Survivor', null, null, 'survival');
        Town::startFor($user, 'Easygoing', null, null, 'relaxed');

        $this->assertSame(['Survivor'], Town::ranked()->pluck('name')->all());
    }

    public function test_hamlet_can_afford_the_whole_core_loop(): void
    {
        $hamlet = collect(config('sultanate.placeables'))
            ->filter(fn ($p) => ($p['rank'] ?? 'hamlet') === 'hamlet');

        foreach (['water', 'tax', 'order'] as $role) {
            $this->assertTrue(
                $hamlet->contains(fn ($p) => ($p['role'] ?? null) === $role),
                "A hamlet has no placeable with role '{$role}', so the core loop cannot be played at the lowest rank.",
            );
        }
    }

    public function test_every_placeable_rank_exists_in_the_ladder(): void
    {
        $ids = collect(config('sultanate.ranks'))->pluck('id')->all();

        $this->assertNotEmpty($ids);
        foreach (config('sultanate.placeables') as $key => $placeable) {
            $this->assertContains($placeable['rank'] ?? 'hamlet', $ids, "{$key} names a rank that is not in the ladder");
        }
    }
}
