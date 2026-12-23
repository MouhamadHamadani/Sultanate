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

    /** 'small' | 'medium' | 'large' | 'custom' — keyed against config('sultanate.town_sizes'). */
    public string $sizePreset = 'medium';

    public ?int $customW = null;

    public ?int $customH = null;

    public function found()
    {
        $this->validate([
            'name' => 'required|string|max:60',
            'mode' => ['required', Rule::in(array_keys(config('sultanate.modes')))],
            'sizePreset' => ['required', Rule::in([...array_keys(config('sultanate.town_sizes')), 'custom'])],
        ]);

        [$w, $h] = $this->resolveSize();

        $town = Town::startFor(auth()->user(), $this->name, $w, $h, $this->mode);

        return redirect()->route('play', $town);
    }

    /** @return array{0: int, 1: int} */
    protected function resolveSize(): array
    {
        $presets = config('sultanate.town_sizes');

        if ($this->sizePreset !== 'custom') {
            return [$presets[$this->sizePreset]['w'], $presets[$this->sizePreset]['h']];
        }

        $bounds = config('sultanate.town_size_bounds');

        $this->validate([
            'customW' => "required|integer|min:{$bounds['min']}|max:{$bounds['max']}",
            'customH' => "required|integer|min:{$bounds['min']}|max:{$bounds['max']}",
        ], attributes: ['customW' => 'width', 'customH' => 'height']);

        return [$this->customW, $this->customH];
    }

    public function selectMode(string $id): void
    {
        $this->mode = $id;
    }

    public function selectSize(string $id): void
    {
        $this->sizePreset = $id;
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
            'sizes' => config('sultanate.town_sizes'),
            'sizeBounds' => config('sultanate.town_size_bounds'),
        ]);
    }
}
