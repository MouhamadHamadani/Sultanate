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
            'mode' => ['required', Rule::in(array_keys($this->cityModes()))],
        ]);

        if (auth()->user()->standingCity()) {
            $this->addError('name', __('You have a city. Abandon it to found another.'));

            return;
        }

        $town = Town::startFor(auth()->user(), $this->name, mode: $this->mode);

        return redirect()->route('play', $town);
    }

    public function startTutorial()
    {
        return redirect()->route('play', Town::startTutorial(auth()->user()));
    }

    /** The modes a city can be founded in: all but the practice town's. */
    private function cityModes(): array
    {
        return array_diff_key(config('sultanate.modes'), array_flip(Town::tutorialModes()));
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
            'cityModes' => $this->cityModes(),
            'city' => auth()->user()->standingCity(),
        ]);
    }
}
