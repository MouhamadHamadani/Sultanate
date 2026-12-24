<x-layouts.app :title="__('Sultanate — a city builder about water')">
    <div class="relative h-[calc(100vh-2.75rem)] overflow-hidden">

        {{-- Live town behind everything. Falls back to the bare sky gradient
             if WebGL is unavailable; the copy on top is unaffected.

             Phones get the gradient only: below 768px the wash covers most of
             the town anyway, and Three.js is not worth ~600 kB of mobile data
             for a backdrop nobody can make out. Drop the attribute to show it
             everywhere. --}}
        <div id="hero" class="absolute inset-0" data-hero-min-width="768"
             style="background:linear-gradient(#a9c8dd 0%, #c9d6d5 34%, #d9cfb4 62%, #ddcaa4 100%)"></div>

        {{-- The design's left-to-right wash, so the text stays legible over it. --}}
        <div class="absolute inset-0"
             style="background:linear-gradient({{ app()->isLocale('ar') ? '270deg' : '90deg' }},#0b0906e8 0%,#0b0906b0 38%,#0b090620 68%,#0b090600 100%)"></div>

        <div class="relative flex h-full flex-col overflow-auto px-8 py-6 sm:px-14">

            <div class="mt-auto max-w-xl pb-6">
                <p class="mb-4 font-mono text-[10px] tracking-[.22em] text-gold">{{ __('A CITY BUILDER ABOUT WATER') }}</p>

                <h1 class="mb-5 text-balance font-display text-[clamp(38px,6.4vh,66px)] leading-[1.02] font-normal text-parchment-bright">
                    {{ __('Every street you leave dry will empty.') }}
                </h1>

                <p class="mb-7 max-w-[470px] text-pretty text-base leading-relaxed text-[#b9a684]">
                    {{ __('Dig the channels, set the wells, watch where the water reaches. Quarters you neglect do not stall — they crack, silt up and are abandoned, one household at a time.') }}
                </p>

                <div class="flex flex-wrap items-center gap-4">
                    <a href="{{ auth()->check() ? route('dashboard') : route('register') }}"
                       class="bg-gold px-8 py-3.5 text-sm font-semibold text-ink hover:bg-gold-bright">
                        {{ auth()->check() ? __('Your towns') : __('Start a town') }}
                    </a>
                    <a href="{{ route('leaderboard') }}"
                       class="border border-[#4a3d29] px-6 py-3.5 text-sm text-parchment hover:border-gold hover:text-gold">
                        {{ __('Leaderboard') }}
                    </a>
                </div>
            </div>

            <div class="flex flex-none flex-wrap gap-10 border-t border-edge/40 pt-5">
                @foreach ([
                    [__('WATER FIRST'), __('Wells, channels and reach. Everything else follows the water.')],
                    [__('VISIBLE DECLINE'), __('Neglected quarters silt, crack and empty. You watch it happen.')],
                    [__('ONE TOWN'), __('One town, one tech tree, forty seasons of the choices you made.')],
                ] as [$k, $v])
                    <div class="max-w-[210px]">
                        <div class="mb-2 font-mono text-[9px] tracking-[.14em] text-gold">{{ $k }}</div>
                        <div class="text-xs leading-relaxed text-[#9c8a6c]">{{ $v }}</div>
                    </div>
                @endforeach
            </div>
        </div>
    </div>
</x-layouts.app>
