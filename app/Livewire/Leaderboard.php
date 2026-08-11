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
            'biggest' => Town::with('user:id,name')
                ->orderByDesc('population')->limit(20)->get(),
            'oldest' => Town::with('user:id,name')
                ->orderByDesc('tick_count')->limit(20)->get(),
        ]);
    }
}
