<?php

use App\Http\Controllers\TownSaveController;
use App\Livewire\Auth\Login;
use App\Livewire\Auth\Register;
use App\Livewire\Leaderboard;
use App\Livewire\TownDashboard;
use App\Models\Tile;
use App\Models\Town;
use App\Support\TownState;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Route;

Route::view('/', 'landing')->name('landing');

Route::middleware('guest')->group(function () {
    Route::get('/login', Login::class)->name('login');
    Route::get('/register', Register::class)->name('register');
});

Route::middleware('auth')->group(function () {
    Route::get('/dashboard', TownDashboard::class)->name('dashboard');
    Route::get('/leaderboard', Leaderboard::class)->name('leaderboard');

    // The only non-Livewire authenticated page. Everything inside it is the
    // vanilla render loop.
    Route::get('/play/{town}', function (Town $town) {
        abort_unless($town->user_id === Auth::id(), 403);

        $tiles = $town->tiles()
            ->where('type', '!=', 'empty')
            ->with('building:id,tile_id,building_type')
            ->get(['id', 'x', 'y', 'type', 'connected_to_water', 'connected_to_road', 'decay', 'size', 'level']);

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
                'state' => (object) TownState::sanitize(TownState::upgrade($town->state, $town->state_version)),
                'ranks' => config('sultanate.ranks'),
                'fall' => config('sultanate.fall'),
                'tiles' => $tiles->map(fn (Tile $t) => [
                    'x' => $t->x,
                    'y' => $t->y,
                    'type' => $t->type,
                    // Sent for completeness; the client recomputes both from the
                    // grid on boot rather than trusting stored connectivity.
                    'connected_to_water' => $t->connected_to_water,
                    'connected_to_road' => $t->connected_to_road,
                    'building' => $t->building?->building_type,
                    'decay' => $t->decay,
                    'size' => $t->size,
                    'level' => $t->level,
                ]),
                'placeables' => config('sultanate.placeables'),
                'sizes' => config('sultanate.sizes'),
                'defaultSize' => config('sultanate.default_size'),
                'levels' => config('sultanate.levels'),
                'tick' => config('sultanate.tick'),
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
