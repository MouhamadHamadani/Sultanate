<?php

namespace App\Livewire\Auth;

use Illuminate\Support\Facades\Password;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Timebox;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Layout;
use Livewire\Component;

#[Layout('components.layouts.app')]
class ForgotPassword extends Component
{
    public string $email = '';

    public bool $sent = false;

    public function send(): void
    {
        $this->validate(['email' => 'required|email']);

        $key = 'reset:'.request()->ip();
        if (! RateLimiter::attempt($key, 5, fn () => true, 60)) {
            throw ValidationException::withMessages([
                'email' => __('Too many attempts. Try again in :seconds seconds.', ['seconds' => RateLimiter::availableIn($key)]),
            ]);
        }

        // The answer is the same whether or not the address has an account: a
        // mail that cannot go is only reported, and every answer waits as long.
        // ponytail: a send slower than this still shows; queue the mail once
        // the server runs a queue worker.
        (new Timebox)->call(fn () => rescue(fn () => Password::sendResetLink(['email' => $this->email])), 2_000_000);
        $this->sent = true;
    }

    public function render()
    {
        return view('livewire.auth.forgot-password');
    }
}
