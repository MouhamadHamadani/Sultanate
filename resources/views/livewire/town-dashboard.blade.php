<div class="mx-auto max-w-3xl px-8 py-14">

    <h1 class="mb-1 font-display text-[30px] text-parchment-bright">Your towns</h1>
    <p class="mb-10 text-[13px] text-muted">Ticks run while you have the town open. Progress autosaves.</p>

    @if ($towns->isEmpty())
        <p class="mb-8 border border-edge bg-panel px-5 py-6 text-sm text-muted">
            Nothing founded yet. Name a town and the desert is yours.
        </p>
    @else
        <ul class="mb-12 divide-y divide-hairline border border-edge bg-panel">
            @foreach ($towns as $town)
                <li class="flex items-center gap-5 px-5 py-4">
                    <div class="flex-1">
                        <a href="{{ route('play', $town) }}" class="font-display text-lg text-parchment hover:text-gold">
                            {{ $town->name }}
                        </a>
                        {{-- ucfirst fallback: a stored mode the config no longer knows must still render. --}}
                        <span data-town-mode="{{ $town->mode }}"
                              class="label-mono ml-2 border border-edge px-1.5 py-0.5 align-middle">{{ $modes[$town->mode]['label'] ?? ucfirst($town->mode) }}</span>
                        @if ($town->fallen_at)
                            <span class="label-mono ml-1 border border-[#5a2f22] px-1.5 py-0.5 align-middle text-rust">Fallen</span>
                        @endif
                        <div class="label-mono mt-1">
                            {{-- A fallen town's live figures are all zero or moot; its record is what is left. --}}
                            @if ($town->fallen_at)
                                Stood {{ $town->tick_count }} days ·
                                Peak pop {{ number_format($town->peak_population) }}
                            @else
                                Day {{ $town->tick_count }} ·
                                Pop {{ number_format($town->population) }} ·
                                Treasury {{ number_format($town->treasury) }} ·
                                Order {{ $town->order_level }}
                            @endif
                        </div>
                    </div>
                    <a href="{{ route('play', $town) }}"
                       class="border border-edge px-4 py-2 text-xs text-parchment hover:border-gold hover:text-gold">{{ $town->fallen_at ? 'View' : 'Enter' }}</a>
                    <button wire:click="abandon({{ $town->id }})"
                            wire:confirm="Abandon {{ $town->name }}? Every tile is lost."
                            class="text-xs text-dim hover:text-rust">Abandon</button>
                </li>
            @endforeach
        </ul>
    @endif

    <form wire:submit="found" class="border border-edge bg-panel p-5">
        <label class="mb-4 flex flex-col gap-2">
            <span class="label-mono">Found a new town</span>
            <input type="text" wire:model="name" placeholder="Qasr al-Malih"
                   class="border border-edge bg-ink px-3.5 py-3 text-sm text-parchment outline-none focus:border-gold">
        </label>
        @error('name') <p class="mb-4 text-xs text-rust">{{ $message }}</p> @enderror

        <div class="mb-4">
            <span class="label-mono mb-2 block">Mode</span>
            <div class="flex gap-1.5">
                @foreach ($modes as $id => $m)
                    <button type="button" wire:click="selectMode('{{ $id }}')"
                            class="flex-1 border px-3 py-2 text-left {{ $mode === $id ? 'border-gold text-gold' : 'border-edge text-dim hover:border-gold' }}">
                        <span class="block text-[13px] font-medium">{{ $m['label'] }}</span>
                    </button>
                @endforeach
            </div>

            {{-- isset: $mode is client-supplied, and a bogus one has to survive
                 long enough to render its own validation error. --}}
            @if (isset($modes[$mode]))
                <p class="mt-2.5 text-[11px] leading-relaxed text-muted">{{ $modes[$mode]['desc'] }}</p>
            @endif

            @error('mode') <p class="mt-2.5 text-xs text-rust">{{ $message }}</p> @enderror
        </div>

        <p class="mb-4 text-[11px] leading-relaxed text-muted">Every town gets a map with a river and land to buy.</p>

        <button class="bg-gold px-6 py-3 text-sm font-semibold text-ink hover:bg-gold-bright">Found</button>
    </form>
</div>
