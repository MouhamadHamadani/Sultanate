<?php

use App\Http\Middleware\SetLocale;
use App\Http\Controllers\ClientErrorController;
use App\Http\Controllers\TownSaveController;
use App\Livewire\Auth\ForgotPassword;
use App\Livewire\Auth\Login;
use App\Livewire\Auth\Register;
use App\Livewire\Auth\ResetPassword;
use App\Livewire\Leaderboard;
use App\Livewire\TownDashboard;
use App\Models\Town;
use App\Support\TownState;
use App\Support\Words;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Route;

Route::view('/', 'landing')->name('landing');

Route::get('/locale/{locale}', fn (string $locale) => back()->withCookie(cookie()->forever('locale', $locale)))
    ->whereIn('locale', SetLocale::LOCALES)
    ->name('locale');

Route::middleware('guest')->group(function () {
    Route::get('/login', Login::class)->name('login');
    Route::get('/register', Register::class)->name('register');
    Route::get('/forgot-password', ForgotPassword::class)->name('password.request');
    Route::get('/reset-password/{token}', ResetPassword::class)->name('password.reset');
});

Route::middleware('auth')->group(function () {
    Route::get('/dashboard', TownDashboard::class)->name('dashboard');
    Route::post('/api/client-error', ClientErrorController::class)->middleware('throttle:10,1')->name('client-error');
    Route::get('/leaderboard', Leaderboard::class)->name('leaderboard');

    // The only non-Livewire authenticated page. Everything inside it is the
    // vanilla render loop.
    Route::get('/play/{town}', function (Town $town) {
        abort_unless($town->user_id === Auth::id(), 403);

        $tiles = $town->layout()->values();
        $state = TownState::sanitize(TownState::upgrade($town->state, $town->state_version));

        return view('game', [
            'town' => $town,
            // Everything the client sim needs to boot, in one JSON island.
            'boot' => [
                'town' => $town->only([
                    'id', 'name', 'grid_w', 'grid_h',
                    'treasury', 'population', 'peak_population', 'order_level', 'tick_count', 'save_version',
                ]),
                'mode' => $town->mode,
                // A mode string no longer in config (legacy or corrupt) plays by the
                // default mode's rules rather than crashing the page.
                'modeRules' => config('sultanate.modes.'.$town->mode)
                    ?? config('sultanate.modes.'.config('sultanate.default_mode')),
                'fallen' => $town->fallen_at !== null,
                // Cast so that an empty state reaches the client as `{}`, not `[]`.
                'state' => (object) $state,
                'goals' => $town->goalsView($state, $tiles->all()),
                // Only the practice town has steps; tutorial.js judges them.
                'tutorial' => $town->isTutorial() ? [
                    'buildings' => config('sultanate.tutorial.buildings'),
                    'steps' => Words::catalog(config('sultanate.tutorial.steps')),
                ] : null,
                // The game's words in the chosen language; `{}` in English.
                'words' => (object) Words::list(),
                'ranks' => Words::catalog(config('sultanate.ranks')),
                'fall' => config('sultanate.fall'),
                // `connected_to_*` are sent for completeness; the client recomputes
                // both from the grid on boot rather than trusting stored ones.
                'tiles' => $tiles,
                // Null is an open grid: everything buildable, nothing to buy.
                'world' => $town->map === null ? null : [
                    'terrain' => $town->map['terrain'],
                    'block' => $town->map['block'],
                    'owned' => $town->map['owned'],
                    'bought' => $town->map['bought'],
                    'priceStep' => config('sultanate.world.price_step'),
                    'riverReach' => config('sultanate.world.river_reach'),
                    // map.was is [w, h, ox, oy]: a town moved onto its map.
                    'origin' => array_slice($town->map['was'] ?? [0, 0, 0, 0], 2),
                ],
                'placeables' => Words::catalog(config('sultanate.placeables')),
                'sizes' => Words::catalog(config('sultanate.sizes')),
                'defaultSize' => config('sultanate.default_size'),
                'levels' => config('sultanate.levels'),
                'research' => Words::catalog(config('sultanate.research')),
                'events' => config('sultanate.events'),
                'tick' => [
                    ...config('sultanate.tick'),
                    'tax_levels' => Words::catalog(config('sultanate.tick.tax_levels')),
                ],
                // `state.supply_from` less this is the day a town got its grace.
                'supplyGraceDays' => config('sultanate.supply_grace_days'),
                'saveUrl' => route('towns.save', $town),
            ],
        ]);
    })->name('play');

    Route::post('/api/towns/{town}/save', TownSaveController::class)->name('towns.save');

    Route::post('/logout', function () {
        Auth::logout();
        session()->invalidate();
        session()->regenerateToken();

        return redirect()->route('landing');
    })->name('logout');
});
