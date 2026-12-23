<?php

namespace App\Livewire;

use App\Models\Town;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Layout;
use Livewire\Attributes\Validate;
use Livewire\Component;

#[Layout('components.layouts.app')]
class TownDashboard extends Component
{
    #[Validate('required|string|max:60')]
    public string $name = '';

    /** A key of config('sultanate.modes') — client-supplied, so validated in found(). */
    public string $mode = 'survival';

    public function found()
    {
        $this->validate([
            'name' => 'required|string|max:60',
            'mode' => ['required', Rule::in(array_keys(config('sultanate.modes')))],
        ]);

        $town = Town::startFor(auth()->user(), $this->name, mode: $this->mode);

        return redirect()->route('play', $town);
    }

    public function selectMode(string $id): void
    {
        $this->mode = $id;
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
            'modes' => config('sultanate.modes'),
        ]);
    }
}
