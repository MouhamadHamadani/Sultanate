<?php

namespace Tests\Feature;

use App\Livewire\Auth\ForgotPassword;
use App\Livewire\Auth\Register;
use App\Livewire\Auth\ResetPassword;
use App\Models\User;
use Illuminate\Auth\Notifications\ResetPassword as ResetNotification;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Sleep;
use Livewire\Livewire;
use Tests\TestCase;

class PasswordResetTest extends TestCase
{
    use RefreshDatabase;

    private const SENT = 'If that address has an account, a link is on its way.';

    protected function setUp(): void
    {
        parent::setUp();
        // The reset form pads every answer; no need to really wait here.
        Sleep::fake();
    }

    private function ask(string $email): \Livewire\Features\SupportTesting\Testable
    {
        return Livewire::test(ForgotPassword::class)->set('email', $email)->call('send');
    }

    public function test_a_known_address_is_sent_a_link(): void
    {
        Notification::fake();
        $user = User::factory()->create();

        $this->ask($user->email)->assertSee(self::SENT);

        Notification::assertSentTo($user, ResetNotification::class, function ($notification) use ($user) {
            $mail = $notification->toMail($user);
            $html = view($mail->view, $mail->viewData)->render();

            return str_contains($html, '/reset-password/'.$notification->token);
        });
    }

    public function test_an_unknown_address_gets_the_same_answer_and_no_mail(): void
    {
        Notification::fake();

        $this->ask('nobody@example.com')->assertSee(self::SENT);

        Notification::assertNothingSent();
    }

    public function test_the_link_sets_a_new_password(): void
    {
        $user = User::factory()->create();

        Livewire::test(ResetPassword::class, ['token' => Password::createToken($user)])
            ->set('email', $user->email)
            ->set('password', 'a-new-password')
            ->set('password_confirmation', 'a-new-password')
            ->call('save')
            ->assertHasNoErrors()
            ->assertRedirect(route('login'));

        $this->assertTrue(Hash::check('a-new-password', $user->refresh()->password));
        $this->assertGuest();
    }

    public function test_a_broken_mail_setup_gives_the_same_answer(): void
    {
        config(['mail.from.address' => '']);
        Exceptions::fake();
        $user = User::factory()->create();

        $this->ask($user->email)->assertSee(self::SENT);

        Exceptions::assertReportedCount(1);
    }

    public function test_every_answer_waits_longer_than_a_mail_takes(): void
    {
        $this->ask('nobody@example.com');

        Sleep::assertSlept(fn ($slept) => $slept->totalMilliseconds > 1500);
    }

    public function test_a_reset_signs_out_a_session_already_open(): void
    {
        $user = User::factory()->create();
        $this->actingAs($user)->get(route('dashboard'))->assertOk();

        Livewire::test(ResetPassword::class, ['token' => Password::createToken($user)])
            ->set('email', $user->email)
            ->set('password', 'a-new-password')
            ->set('password_confirmation', 'a-new-password')
            ->call('save')
            ->assertHasNoErrors();

        $this->actingAs($user->fresh())->get(route('dashboard'))->assertRedirect(route('login'));
    }

    public function test_a_wrong_link_changes_nothing(): void
    {
        $user = User::factory()->create();
        $before = $user->password;

        Livewire::test(ResetPassword::class, ['token' => 'wrong'])
            ->set('email', $user->email)
            ->set('password', 'a-new-password')
            ->set('password_confirmation', 'a-new-password')
            ->call('save')
            ->assertHasErrors('email');

        $this->assertSame($before, $user->refresh()->password);
    }

    public function test_reset_requests_are_limited(): void
    {
        Notification::fake();

        foreach (range(1, 5) as $i) {
            $this->ask("a{$i}@example.com")->assertHasNoErrors();
        }

        $this->ask('a6@example.com')->assertHasErrors('email');
    }

    public function test_registration_is_limited(): void
    {
        $register = fn (int $i) => Livewire::test(Register::class)
            ->set('name', 'A')
            ->set('email', "a{$i}@example.com")
            ->set('password', 'a-new-password')
            ->set('password_confirmation', 'a-new-password')
            ->call('register');

        foreach (range(1, 5) as $i) {
            $register($i)->assertHasNoErrors();
        }

        $register(6)->assertHasErrors('email');
        $this->assertSame(5, User::count());
    }

    public function test_the_pages_open_and_sign_in_links_to_them(): void
    {
        $this->get(route('login'))->assertOk()->assertSee(route('password.request'), false);
        $this->get(route('password.request'))->assertOk();
        $this->get(route('password.reset', ['token' => 'abc', 'email' => 'a@example.com']))->assertOk();
    }
}
