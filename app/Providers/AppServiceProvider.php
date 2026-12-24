<?php

namespace App\Providers;

use App\Models\User;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        // Our own message, in the language of whoever asked for it.
        ResetPassword::toMailUsing(fn (User $user, string $token) => (new MailMessage)
            ->subject(__('Reset your Sultanate password'))
            ->view('mail.reset', [
                'url' => route('password.reset', ['token' => $token, 'email' => $user->email]),
                'minutes' => config('auth.passwords.users.expire'),
            ]));
    }
}
