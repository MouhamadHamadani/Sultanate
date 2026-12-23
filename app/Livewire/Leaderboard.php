<?php

namespace App\Livewire;

use App\Models\Town;
use Livewire\Attributes\Layout;
use Livewire\Component;

#[Layout('components.layouts.app')]
class Leaderboard extends Component
{
    public function render()
    {
        return view('livewire.leaderboard', [
            // Ranked on the high-water mark, not the live figure: a town that
            // reached nine hundred and then lost its water still reached nine
            // hundred.
            'biggest' => Town::with('user:id,name')
                ->ranked()
                ->orderByDesc('peak_population')
                ->orderBy('id')
                ->limit(20)
                ->get(),

            // Only towns that still have people in them. Ranking dead towns by
            // age would make abandonment the winning move.
            'oldest' => Town::with('user:id,name')
                ->ranked()
                ->standing()
                ->orderByDesc('tick_count')
                ->orderBy('id')
                ->limit(20)
                ->get(),
        ]);
    }
}
