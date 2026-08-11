<div class="mx-auto grid max-w-4xl gap-10 px-8 py-14 md:grid-cols-2">

    @foreach ([['Largest population', $biggest, 'population'], ['Longest surviving', $oldest, 'tick_count']] as [$heading, $rows, $stat])
        <section>
            <h2 class="mb-4 font-display text-xl text-parchment-bright">{{ $heading }}</h2>

            <ol class="divide-y divide-hairline border border-edge bg-panel">
                @forelse ($rows as $i => $town)
                    <li class="flex items-baseline gap-3 px-4 py-3">
                        <span class="w-5 font-mono text-[11px] text-dim">{{ $i + 1 }}</span>
                        <span class="flex-1 text-sm text-parchment">{{ $town->name }}</span>
                        <span class="text-xs text-muted">{{ $town->user->name }}</span>
                        <span class="font-mono text-[13px] text-gold">
                            {{ number_format($town->$stat) }}{{ $stat === 'tick_count' ? 'd' : '' }}
                        </span>
                    </li>
                @empty
                    <li class="px-4 py-6 text-sm text-muted">No towns yet.</li>
                @endforelse
            </ol>
        </section>
    @endforeach
</div>
