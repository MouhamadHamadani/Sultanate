<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Log;
use Tests\TestCase;

/** What the game page reports when something breaks in a player's browser. */
class ClientErrorTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_report_is_logged_and_trimmed(): void
    {
        $user = User::factory()->create();
        Log::shouldReceive('error')->once()->withArgs(fn ($message, $context) => $message === 'client error'
            && $context['user'] === $user->id
            && $context['town'] === 7
            && $context['message'] === str_repeat('x', 500)
            && $context['where'] === str_repeat('y', 300));

        $this->actingAs($user)->postJson(route('client-error'), [
            'message' => str_repeat('x', 900), 'where' => str_repeat('y', 900), 'town' => 7,
        ])->assertNoContent();
    }

    public function test_odd_values_are_logged_not_refused(): void
    {
        Log::shouldReceive('error')->once()->withArgs(fn ($message, $context) => $context['message'] === ''
            && $context['where'] === ''
            && $context['town'] === 0);

        $this->actingAs(User::factory()->create())
            ->postJson(route('client-error'), ['message' => ['a'], 'where' => null, 'town' => 'x'])
            ->assertNoContent();
    }

    /** A report cannot write a second line into the log, or pose as one. */
    public function test_line_breaks_are_flattened(): void
    {
        Log::shouldReceive('error')->once()->withArgs(fn ($message, $context) => $context['message'] === 'a [fake] b'
            && $context['where'] === 'at x at y');

        $this->actingAs(User::factory()->create())
            ->postJson(route('client-error'), ['message' => "a\n[fake]\r\nb", 'where' => "at x\n    at y"])
            ->assertNoContent();
    }

    public function test_a_guest_cannot_report(): void
    {
        $this->postJson(route('client-error'), ['message' => 'x'])->assertUnauthorized();
    }

    public function test_reports_are_throttled(): void
    {
        $this->actingAs(User::factory()->create());

        foreach (range(1, 10) as $i) {
            $this->postJson(route('client-error'), ['message' => 'x'])->assertNoContent();
        }

        $this->postJson(route('client-error'), ['message' => 'x'])->assertTooManyRequests();
    }
}
