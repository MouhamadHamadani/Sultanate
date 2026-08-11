<?php

namespace App\Livewire;

use App\Models\Town;
use Livewire\Attributes\Layout;
use Livewire\Attributes\Validate;
use Livewire\Component;

#[Layout('components.layouts.app')]
class TownDashboard extends Component
{
    #[Validate('required|string|max:60')]
    public string $name = '';

    public function found()
    {
        $this->validate();

        $town = Town::startFor(auth()->user(), $this->name);

        return redirect()->route('play', $town);
    }

    public function abandon(Town $town)
    {
        abort_unless($town->user_id === auth()->id(), 403);

        $town->delete();
        $this->reset('name');
    }

    public function render()
    {
        return view('livewire.town-dashboard', [
            'towns' => auth()->user()->towns()->latest()->get(),
        ]);
    }
}
