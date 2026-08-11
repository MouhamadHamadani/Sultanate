<x-layouts.app title="Sultanate — a city builder about water">
    <div class="mx-auto max-w-5xl px-14 py-20">

        <p class="mb-5 font-mono text-[10px] tracking-[.22em] text-gold">A CITY BUILDER ABOUT WATER</p>

        <h1 class="mb-6 max-w-2xl text-balance font-display text-[clamp(38px,6.4vw,66px)] leading-[1.02] font-normal text-parchment-bright">
            Every street you leave dry will empty.
        </h1>

        <p class="mb-8 max-w-[470px] text-pretty text-base leading-relaxed text-[#b9a684]">
            Dig the channels, set the wells, watch where the water reaches. Quarters you neglect do not
            stall — they crack, silt up and are abandoned, one household at a time.
        </p>

        <div class="mb-20 flex items-center gap-4">
            <a href="{{ auth()->check() ? route('dashboard') : route('register') }}"
               class="bg-gold px-8 py-3.5 text-sm font-semibold text-ink hover:bg-gold-bright">
                {{ auth()->check() ? 'Your towns' : 'Start a town' }}
            </a>
            <a href="{{ route('leaderboard') }}"
               class="border border-[#4a3d29] px-6 py-3.5 text-sm text-parchment hover:border-gold">Leaderboard</a>
        </div>

        <div class="flex flex-wrap gap-11 border-t border-edge/40 pt-6">
            @foreach ([
                ['WATER FIRST', 'Wells, channels and reach. Everything else follows the water.'],
                ['VISIBLE DECLINE', 'Neglected quarters silt, crack and empty. You watch it happen.'],
                ['ONE TOWN', 'No tech tree. One town, forty seasons, the choices you made.'],
            ] as [$k, $v])
                <div class="max-w-[210px]">
                    <div class="mb-2 font-mono text-[9px] tracking-[.14em] text-gold">{{ $k }}</div>
                    <div class="text-xs leading-relaxed text-[#9c8a6c]">{{ $v }}</div>
                </div>
            @endforeach
        </div>
    </div>
</x-layouts.app>
