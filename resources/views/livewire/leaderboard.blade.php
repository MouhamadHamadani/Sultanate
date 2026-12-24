<div class="mx-auto max-w-4xl px-8 py-14">

    <h1 class="mb-1 font-display text-[30px] text-parchment-bright">{{ __('Leaderboard') }}</h1>
    <p class="mb-10 text-[13px] text-muted">
        {{ __("Size is measured at a town's height, not its present state. Survival counts only towns that still have people in them.") }}
    </p>

    <div class="grid gap-10 md:grid-cols-2">
        @foreach ([
            [__('Largest town'), $biggest, 'peak_population', ''],
            [__('Longest surviving'), $oldest, 'tick_count', __('d')],
        ] as [$heading, $rows, $stat, $suffix])
            <section>
                <h2 class="mb-4 font-display text-xl text-parchment-bright">{{ $heading }}</h2>

                <ol class="divide-y divide-hairline border border-edge bg-panel">
                    @forelse ($rows as $i => $town)
                        @php $mine = auth()->check() && $town->user_id === auth()->id(); @endphp
                        <li class="flex items-baseline gap-3 px-4 py-3 {{ $mine ? 'bg-[#1f1810]' : '' }}">
                            <span class="w-5 font-mono text-[11px] text-dim">{{ $i + 1 }}</span>

                            <span class="flex-1 truncate text-sm {{ $mine ? 'text-gold' : 'text-parchment' }}">
                                {{ $town->name }}
                                @if ($town->fallen_at)
                                    <span class="ms-1 font-mono text-[9px] tracking-[.12em] text-rust">{{ __('FALLEN') }}</span>
                                @endif
                            </span>

                            <span class="truncate text-xs text-muted">{{ $town->user->name }}</span>

                            <span class="font-mono text-[13px] text-gold">
                                {{ number_format($town->$stat) }}{{ $suffix }}
                            </span>
                        </li>
                    @empty
                        <li class="px-4 py-6 text-sm text-muted">
                            {{ $stat === 'tick_count' ? __('No towns still standing.') : __('No towns yet.') }}
                        </li>
                    @endforelse
                </ol>
            </section>
        @endforeach
    </div>
</div>
