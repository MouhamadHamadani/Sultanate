{{--
    The game canvas. This page is deliberately NOT a Livewire component and must
    never become one: it runs a continuous requestAnimationFrame loop, which
    Livewire's DOM diffing cannot coexist with.

    Everything dynamic below is driven by resources/js/game/*.js via plain DOM.
--}}
<!DOCTYPE html>
<html lang="{{ app()->getLocale() }}" dir="{{ app()->isLocale('ar') ? 'rtl' : 'ltr' }}">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="csrf-token" content="{{ csrf_token() }}">
    <title>{{ $town->name }} — {{ __('Sultanate') }}</title>
    @vite(['resources/css/app.css'])
    {{-- The declared fonts, which carry the Arabic letters. --}}
    @if (app()->isLocale('ar'))
        @fonts
    @endif

    {{-- Three.js from a CDN, not npm. Vite marks `three` external so the game
         bundle keeps the bare specifier and this map resolves it. --}}
    <script type="importmap">
    {
        "imports": {
            "three": "https://unpkg.com/three@0.169.0/build/three.module.js",
            "three/addons/": "https://unpkg.com/three@0.169.0/examples/jsm/"
        }
    }
    </script>

    <script type="application/json" id="sultanate-boot">@json($boot)</script>

    {{-- Before the game loads, so that a script which fails to load or start is
         reported too. A few a page are enough to find the fault. --}}
    <script>
        (function () {
            var left = 5;
            window.sultanateReport = function (message, where) {
                if (left-- <= 0) return;
                fetch(@json(route('client-error')), {
                    method: 'POST',
                    credentials: 'same-origin',
                    keepalive: true,
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json',
                        'X-CSRF-TOKEN': document.querySelector('meta[name="csrf-token"]').content,
                    },
                    body: JSON.stringify({ message: String(message), where: String(where || ''), town: {{ $town->id }} }),
                }).catch(function () {});
            };
            addEventListener('error', function (e) {
                var source = e.target && (e.target.src || e.target.href);
                sultanateReport(e.message || 'failed to load', e.filename ? e.filename + ':' + e.lineno : source);
            }, true);
            addEventListener('unhandledrejection', function (e) {
                var reason = e.reason || {};
                sultanateReport(reason.message || reason, reason.stack);
            });
        })();
    </script>

    @vite(['resources/js/game/main.js'])
</head>
<body class="overflow-hidden bg-ink font-sans text-parchment">

<div class="flex h-screen flex-col">

    <div class="relative min-h-0 flex-1">

        {{-- Three.js mounts its canvas here. The sky is this element's CSS
             gradient showing through a transparent clear colour. --}}
        <div id="stage" class="absolute inset-0"
             style="background:linear-gradient(#a9c8dd 0%, #c9d6d5 34%, #d9cfb4 62%, #ddcaa4 100%)"></div>

        {{-- ── top resource bar ───────────────────────────────────────── --}}
        <div class="absolute inset-x-0 top-0 flex h-14 items-stretch border-b border-edge bg-panel/95 backdrop-blur">
            <div class="flex items-center gap-2.5 border-e border-hairline px-4">
                <a href="{{ route('dashboard') }}"
                   class="flex size-6.5 items-center justify-center rounded-full border border-gold font-display text-[13px] text-gold">S</a>
                <div>
                    <div class="font-display text-sm leading-tight text-parchment">{{ $town->name }}</div>
                    <div class="label-mono whitespace-nowrap" data-hud="clock">{{ __('DAY :n', ['n' => $town->tick_count]) }}</div>
                </div>
            </div>

            <div class="flex flex-1 items-center gap-3.5 px-3 min-[1100px]:gap-7 min-[1100px]:px-6">
                @foreach ([
                    ['treasury', __('TREASURY'), 'var(--color-gold)'],
                    ['water', __('WATER'), 'var(--color-nile)'],
                    ['order', __('ORDER'), '#c2a37e'],
                    ['population', __('POPULATION'), 'var(--color-parchment)'],
                ] as [$key, $label, $color])
                    <div class="flex min-w-22 flex-col gap-1">
                        <div class="label-mono">{{ $label }}</div>
                        <div class="flex items-baseline gap-2">
                            <span class="font-mono text-[17px]" style="color:{{ $color }}" data-hud="{{ $key }}">—</span>
                            <span class="text-[10px] whitespace-nowrap" data-hud="{{ $key }}-delta"></span>
                        </div>
                        <div class="h-0.5 overflow-hidden rounded-sm bg-hairline">
                            <div class="h-full w-0" style="background:{{ $color }}" data-hud="{{ $key }}-bar"></div>
                        </div>
                    </div>
                @endforeach
            </div>

            {{-- Rank, a bar to the next one, and what it brings. Filled by
                 main.js from the ladder in the boot JSON; the last line goes
                 empty on the top rung. --}}
            {{-- The practice town has no rank to climb and nothing to study. --}}
            <div class="{{ $boot['tutorial'] ? 'hidden' : 'flex' }} w-52 min-w-0 min-[1100px]:flex-none flex-col justify-center gap-1 border-s border-hairline px-2.5">
                <div class="flex items-baseline justify-between gap-2">
                    <span class="label-mono">{{ __('Rank') }}</span>
                    <span class="font-display text-sm leading-tight text-gold" data-hud="rank">—</span>
                </div>
                <div class="h-0.5 overflow-hidden rounded-sm bg-hairline">
                    <div class="h-full w-0 bg-gold" data-hud="rank-bar"></div>
                </div>
                <div class="truncate text-[10px] leading-tight text-muted" data-hud="rank-next"></div>
            </div>

            <div class="flex items-center border-s border-hairline px-4" data-hud="speeds">
                {{-- Media controls keep their order right to left. --}}
                <div class="flex items-center gap-1.5" dir="ltr">
                    @foreach (['⏸' => 0, '▶' => 1, '▶▶' => 3, '▶▶▶' => 8] as $glyph => $rate)
                        <button data-speed="{{ $rate }}"
                                class="border border-edge px-2 py-1 text-[10px] text-dim hover:border-gold">{{ $glyph }}</button>
                    @endforeach
                </div>
            </div>

            {{-- The arithmetic behind the treasury delta. Its own section, same
                 treatment as the speed group beside it. Stacked with Research on a
                 narrow screen, where the two side by side crush the rank. --}}
            <div class="flex flex-col justify-center gap-1 border-s border-hairline px-2.5 min-[1100px]:flex-row min-[1100px]:items-center min-[1100px]:gap-1.5 min-[1100px]:px-4">
                <button data-hud="ledger-toggle" title="{{ __('What is standing, and what it costs to keep') }}"
                        class="label-mono border border-edge px-2.5 py-0.5 hover:border-gold hover:text-gold min-[1100px]:py-1.5">{{ __('Ledger') }}</button>
                <button data-hud="research-toggle" title="{{ __('What the school and the library are studying') }}"
                        class="label-mono border border-edge px-2.5 py-0.5 whitespace-nowrap hover:border-gold hover:text-gold min-[1100px]:py-1.5 {{ $boot['tutorial'] ? 'hidden' : '' }}">{{ __('Research') }} <span class="text-gold-bright" data-part="days"></span></button>
            </div>
        </div>

        {{-- ── build panel ────────────────────────────────────────────── --}}
        {{-- max-h rather than bottom-N: the panel has to shrink to its header
             when collapsed, which a pinned bottom edge would not let it do.
             70px clears the resource bar, 44px the status bar and a margin. --}}
        <div class="absolute start-3.5 top-[70px] flex max-h-[calc(100vh-114px)] w-58 flex-col border border-edge bg-panel/95 backdrop-blur"
             data-hud="build-panel">
            <div class="flex flex-none items-center justify-between border-b border-hairline px-3.5 py-2.5">
                <span class="label-mono">{{ __('Build') }}</span>
                <span class="flex items-center gap-3">
                    <button data-hud="clear-tool" class="text-[11px] text-[#4a3d29] hover:text-parchment">{{ __('clear') }}</button>
                    {{-- Stays visible when the body below is hidden: it is the
                         only way back. main.js swaps the glyph. --}}
                    <button data-hud="collapse-panel" title="{{ __('Hide the build panel') }}"
                            class="text-[11px] leading-none text-[#4a3d29] hover:text-parchment">▾</button>
                </span>
            </div>

            {{-- min-h-0 is what actually lets this scroll: a flex child will not
                 shrink below its content height without it. Scrollbar toned to
                 the panel — the platform default is a bright bar on near-black. --}}
            <div data-hud="build-body"
                 class="min-h-0 overflow-y-auto [scrollbar-color:var(--color-edge)_transparent] [scrollbar-width:thin]">
                {{-- Grouped by the catalog's `group` key, in catalog order, so
                     the headings need no second list to be kept in step with.
                     No per-group collapse: the whole body already folds away
                     with one button above, and five headings over sixteen rows
                     is not a list that needs two levels of hiding.

                     main.js replaces each glyph with a live render of the
                     structure once the thumbnails are ready — the glyph is what
                     stays on a machine that cannot draw them. --}}
                @php
                    $offered = collect(config('sultanate.placeables'));
                    if ($boot['tutorial']) {
                        $offered = $offered->only($boot['tutorial']['buildings']);
                    }
                @endphp
                @foreach ($offered->groupBy('group', true) as $group => $items)
                    <div class="sticky top-0 border-b border-[#1a150e] bg-[#150f0a] px-3.5 py-1.5">
                        <span class="label-mono">{{ __(ucfirst($group)) }}</span>
                    </div>

                    @foreach ($items as $id => $p)
                        <button data-tool="{{ $id }}"
                                class="flex w-full items-center gap-3 border-b border-[#1a150e] border-s-2 border-s-transparent px-3.5 py-2.5 text-start hover:bg-[#1a140d]">
                            <span class="flex size-7.5 flex-none items-center justify-center border border-edge text-[15px] text-muted"
                                  data-part="glyph">{{ $p['glyph'] }}</span>
                            <span class="flex-1">
                                <span class="block text-[13px] leading-tight font-medium text-parchment">{{ __($p['label']) }}</span>
                                <span class="mt-0.5 block text-[11px] leading-snug text-muted" data-part="desc">{{ __($p['desc'], ['n' => $p['feeds'] ?? $p['radius'] ?? '']) }}</span>
                            </span>
                            {{-- What it costs once, and what it costs every day
                                 after. The second figure is the one players were
                                 discovering only from the treasury delta going
                                 quiet — a well is 350 to build and 10/day to
                                 keep, and both belong on the button. Prices are
                                 catalog, i.e. the default (1×1) tier; the size
                                 buttons below carry the scaled pair. --}}
                            <span class="text-end whitespace-nowrap">
                                <span class="block font-mono text-[11px] leading-tight text-gold">{{ $p['cost'] }}</span>
                                @if ($p['upkeep'] > 0)
                                    <span class="block font-mono text-[10px] leading-tight text-rust" data-part="upkeep">{{ __('−:n/day', ['n' => $p['upkeep']]) }}</span>
                                @endif
                            </span>
                        </button>
                    @endforeach
                @endforeach

                {{-- Not a placeable: no cost, no size, and it rides the same
                     `tool` slot as the list above so selecting it drops
                     whatever was held. Set apart by the rule and the rust. --}}
                <button data-tool="demolish"
                        class="flex w-full items-center gap-3 border-b border-[#1a150e] border-t-2 border-t-[#241d14] border-s-2 border-s-transparent px-3.5 py-2.5 text-start hover:bg-[#1a140d]">
                    <span class="flex size-7.5 flex-none items-center justify-center border border-edge text-[15px] text-muted"
                          data-part="glyph">✕</span>
                    <span class="flex-1">
                        <span class="block text-[13px] leading-tight font-medium text-parchment">{{ __('Demolish') }}</span>
                        <span class="mt-0.5 block text-[11px] leading-snug text-muted">{{ __('Clears tiles, one after another') }}</span>
                    </span>
                    <span class="font-mono text-[11px] whitespace-nowrap text-[#4a3d29]">{{ __('no refund') }}</span>
                </button>

                {{-- Not a placeable either: the blocks and their prices are
                     drawn on the map. An open-grid town has no land to buy. --}}
                @if ($boot['world'])
                    <button data-tool="land"
                            class="flex w-full items-center gap-3 border-b border-[#1a150e] border-s-2 border-s-transparent px-3.5 py-2.5 text-start hover:bg-[#1a140d]">
                        <span class="flex size-7.5 flex-none items-center justify-center border border-edge text-[15px] text-muted"
                              data-part="glyph">▦</span>
                        <span class="flex-1">
                            <span class="block text-[13px] leading-tight font-medium text-parchment">{{ __('Buy land') }}</span>
                            <span class="mt-0.5 block text-[11px] leading-snug text-muted">{{ __('Grow the town, a block at a time') }}</span>
                        </span>
                        <span class="font-mono text-[11px] whitespace-nowrap text-[#4a3d29]">{{ __('no refund') }}</span>
                    </button>
                @endif

                {{-- Shown only while a placeable with size variants is selected;
                     main.js fills in each tier's price and greys the locked ones. --}}
                <div class="hidden border-t border-hairline px-3.5 py-2.5" data-hud="sizes">
                    <div class="label-mono mb-2">{{ __('Size') }}</div>
                    <div class="flex gap-1.5">
                        {{-- The span is on the button because every tier now
                             commits different ground, and there is no refund:
                             a medium takes the three cells down and right of
                             the one you click, a large takes eight. Straight
                             from config, so it cannot drift from the footprint
                             Grid#place actually enforces. --}}
                        @foreach (config('sultanate.sizes') as $id => $s)
                            <button data-size="{{ $id }}"
                                    class="flex-1 border border-edge px-1.5 py-1 text-center text-dim hover:border-gold">
                                <span class="block text-[11px] leading-tight">{{ __($s['label']) }}</span>
                                <span class="block text-[9px] leading-tight opacity-55">{{ $s['footprint'] }}×{{ $s['footprint'] }}</span>
                                <span class="block font-mono text-[10px] leading-tight" data-part="price"></span>
                                {{-- Both figures scale with the tier, so both
                                     are filled in by main.js rather than printed
                                     from config here — a tier's price and its
                                     daily bill must always be the pair the sim
                                     would actually charge. --}}
                                <span class="block font-mono text-[9px] leading-tight text-rust" data-part="upkeep"></span>
                            </button>
                        @endforeach
                    </div>
                </div>

                <div class="border-t border-hairline px-3.5 py-2.5 text-[11px] leading-snug text-muted" data-hud="hint">
                    {{ __('Pick a structure to preview it on the map.') }}
                </div>
            </div>
        </div>

        {{-- ── demands and goals ──────────────────────────────────────── --}}
        {{-- Beside the build panel, standing on the status bar, in one column so
             the two cannot overlap. No z-index, so the ledger and the takeover
             card cover them. --}}
        <div class="pointer-events-none absolute bottom-12 start-[260px] flex w-60 flex-col gap-3">
            {{-- Filled by main.js from Grid#demands(); hidden while residents ask
                 for nothing. --}}
            <div class="pointer-events-auto hidden border border-edge bg-panel/95 backdrop-blur" data-hud="demands">
                <div class="flex items-center justify-between border-b border-hairline px-3.5 py-2.5">
                    <span class="label-mono">{{ __('Demands') }}</span>
                    <button data-hud="collapse-demands" title="{{ __('Hide the demands') }}"
                            class="text-[11px] leading-none text-[#4a3d29] hover:text-parchment">▾</button>
                </div>
                <div data-part="list"></div>
            </div>

            {{-- Filled by main.js from the server's view of the goals; hidden
                 while there is none. --}}
            <div class="pointer-events-auto hidden border border-edge bg-panel/95 backdrop-blur" data-hud="goals">
                <div class="flex items-center justify-between border-b border-hairline px-3.5 py-2.5">
                    <span class="label-mono">{{ $boot['tutorial'] ? __('Tutorial') : __('Goals') }}</span>
                    <button data-hud="collapse-goals" title="{{ __('Hide the goals') }}"
                            class="text-[11px] leading-none text-[#4a3d29] hover:text-parchment">▾</button>
                </div>
                <div data-part="list"></div>
                @if ($boot['tutorial'])
                    <a href="{{ route('dashboard') }}"
                       class="block border-t border-hairline px-3.5 py-2 text-[11px] text-dim hover:text-gold">{{ __('Skip the tutorial') }}</a>
                @endif
            </div>
        </div>

        {{-- ── inspector, with the decline alert pinned below it ──────── --}}
        <div class="pointer-events-none absolute end-3.5 top-[70px] bottom-12 flex w-72 flex-col gap-3">
            <div class="pointer-events-auto min-h-0 overflow-y-auto border border-edge bg-panel/95 backdrop-blur" data-hud="inspector">
                <div class="p-4">
                    <div class="label-mono mb-2">{{ __('Nothing selected') }}</div>
                    <p class="text-xs leading-relaxed text-muted">
                        {{ __('Click any tile to read its water, order and tax figures. Coverage radius is drawn on the ground. Shift-click to demolish a single tile — nothing is refunded.') }}
                    </p>
                </div>
            </div>

            {{-- Filled by main.js from diagnose(); hidden while the town is well. --}}
            <div class="pointer-events-auto mt-auto hidden border border-[#5a2f22] border-s-2 border-s-[#a8574a] bg-[#1a0f0a]/95 backdrop-blur"
                 data-hud="alert"></div>
        </div>

        {{-- ── buy-land card, supply notice, rank-up banner and goal notice ── --}}
        {{-- The takeover card's shape in gold rather than rust: good news. The
             banner and the notice hide themselves after a few seconds and never
             take a click, so they cannot get between the player and the map.
             One column, so that whatever is up stacks rather than overlaps; the
             buy-land card comes first, so that nothing arriving can move its Buy
             under a waiting pointer. The ledger below shares its z-index and so
             covers all three. From 1024px it keeps to the lane between the left
             panels (which end 500px in) and the inspector (which starts 302px
             from the right edge), so it is narrower than w-80 on a small
             window. --}}
        <div class="pointer-events-none absolute inset-x-0 top-[70px] z-10 mx-auto flex w-80 flex-col gap-3
                    lg:start-[510px] lg:end-[312px] lg:w-auto lg:max-w-80">
            {{-- The practice town is finished; main.js shows it. --}}
            @if ($boot['tutorial'])
                <div class="pointer-events-auto hidden border border-edge border-s-2 border-s-gold bg-panel p-6"
                     role="status" data-hud="tutorial-done">
                    <div class="label-mono mb-3 text-gold">{{ __('Tutorial complete') }}</div>
                    <div class="font-display text-xl text-parchment">{{ __('You are ready for your city') }}</div>
                    <p class="mt-2 mb-4 text-xs leading-relaxed text-muted">{{ __('It has a river, land to buy and ranks to climb.') }}</p>
                    <div class="flex flex-wrap gap-3">
                        <a href="{{ route('dashboard') }}"
                           class="bg-gold px-5 py-2.5 text-sm font-semibold text-ink hover:bg-gold-bright">{{ __('Found your city') }}</a>
                        <button data-part="stay"
                                class="border border-edge px-4 py-2.5 text-sm text-muted hover:border-gold hover:text-gold">{{ __('Keep practising') }}</button>
                    </div>
                </div>
            @endif
            <div class="pointer-events-auto hidden border border-edge border-s-2 border-s-gold bg-panel p-6"
                 data-hud="buy-land">
                <div class="label-mono mb-3 text-gold">{{ __('Buy this block') }}</div>
                <div class="font-display text-xl text-parchment" data-part="price"></div>
                <p class="mt-2 mb-4 text-xs leading-relaxed text-muted">{{ __('Nothing is refunded.') }}</p>
                <div class="flex flex-wrap gap-3">
                    <button data-part="buy"
                            class="bg-gold px-5 py-2.5 text-sm font-semibold text-ink enabled:hover:bg-gold-bright disabled:cursor-default disabled:opacity-35">{{ __('Buy') }}</button>
                    <button data-part="cancel"
                            class="border border-edge px-4 py-2.5 text-sm text-muted hover:border-gold hover:text-gold">{{ __('Cancel') }}</button>
                </div>
            </div>
            {{-- An older town's days of full tax, filled and hidden by main.js.
                 Small, as it stays up for the whole grace. --}}
            <div class="hidden border border-edge border-s-2 border-s-gold bg-panel px-4 py-2.5 text-xs leading-relaxed text-parchment"
                 data-hud="supply-grace"></div>
            {{-- The same for residents' demands. --}}
            <div class="hidden border border-edge border-s-2 border-s-gold bg-panel px-4 py-2.5 text-xs leading-relaxed text-parchment"
                 data-hud="demand-grace"></div>
            {{-- A robbery or sandstorm on the way, filled and hidden by main.js. --}}
            <div class="pointer-events-auto hidden border border-edge border-s-2 border-s-rust bg-panel p-6"
                 role="status" data-hud="event">
                <div class="label-mono mb-3 text-rust" data-part="title"></div>
                <div class="flex flex-col gap-1 text-xs leading-relaxed text-parchment" data-part="lines"></div>
                <p class="mt-2 text-xs leading-relaxed text-muted" data-part="protect"></p>
                <button data-part="board"
                        class="mt-4 hidden bg-gold px-5 py-2.5 text-sm font-semibold text-ink enabled:hover:bg-gold-bright disabled:cursor-default disabled:opacity-35"></button>
            </div>
            <div class="hidden border border-edge border-s-2 border-s-gold bg-panel p-6"
                 role="status" data-hud="rankup">
                <div class="label-mono mb-3 text-gold">{{ __('New rank') }}</div>
                <div class="font-display text-xl text-parchment" data-part="rank"></div>
                <p class="mt-2 text-xs leading-relaxed text-muted" data-part="unlocks"></p>
            </div>
            <div class="hidden border border-edge border-s-2 border-s-gold bg-panel p-6"
                 role="status" data-hud="goal-done">
                <div class="label-mono mb-3 text-gold">{{ __('Goal reached') }}</div>
                <div class="flex flex-col gap-1 text-xs leading-relaxed text-parchment" data-part="list"></div>
            </div>
            <div class="hidden border border-edge border-s-2 border-s-gold bg-panel p-6"
                 role="status" data-hud="research-done">
                <div class="label-mono mb-3 text-gold">{{ __('Research finished') }}</div>
                <div class="font-display text-xl text-parchment" data-part="name"></div>
                <p class="mt-2 text-xs leading-relaxed text-muted" data-part="desc"></p>
            </div>
        </div>

        {{-- ── building ledger ────────────────────────────────────────── --}}
        {{-- Same centred card as the takeover panel below, deliberately — but
             pointer-events-none on the wrapper and no scrim, because this one
             is read-only: the clock keeps running, the map stays clickable, and
             nothing behind it is blocked. A scrim would promise modality the
             panel does not have. --}}
        <div class="pointer-events-none absolute inset-0 z-10 hidden items-center justify-center"
             data-hud="ledger">
            <div class="pointer-events-auto max-h-[calc(100vh-140px)] w-96 overflow-y-auto border border-edge bg-panel/97 shadow-2xl backdrop-blur
                        [scrollbar-color:var(--color-edge)_transparent] [scrollbar-width:thin]"
                 data-part="body"></div>
        </div>

        {{-- ── the tech tree ──────────────────────────────────────────── --}}
        {{-- The ledger's card, wide enough for four branches. Drawn by
             main.js from tree.js. --}}
        <div class="pointer-events-none absolute inset-0 z-10 hidden items-center justify-center"
             data-hud="research">
            <div class="pointer-events-auto max-h-[calc(100vh-100px)] w-[760px] max-w-[calc(100vw-28px)] overflow-y-auto border border-edge bg-panel/97 shadow-2xl backdrop-blur
                        [scrollbar-color:var(--color-edge)_transparent] [scrollbar-width:thin]"
                 data-part="body"></div>
        </div>

        {{-- ── the town has fallen ────────────────────────────────────── --}}
        {{-- The takeover card's look, but no scrim and not centred: a fallen
             town stays open to look round, so the map, the inspector and the
             ledger must all stay reachable. It stands where the build panel
             was, which main.js hides at the same moment. --}}
        <div class="absolute start-3.5 top-[70px] z-5 hidden w-80 border border-[#5a2f22] border-s-2 border-s-[#a8574a] bg-panel p-6"
             role="status" data-hud="fallen">
            <div class="label-mono mb-3 text-rust">{{ __('The end') }}</div>
            <div class="mb-5 font-display text-xl text-parchment">{{ __('Your town has fallen') }}</div>
            <div class="mb-5 grid grid-cols-2 gap-px bg-hairline">
                <div class="bg-panel py-2">
                    <div class="label-mono mb-1">{{ __('Days survived') }}</div>
                    <div class="font-mono text-[17px] text-parchment" data-part="days"></div>
                </div>
                <div class="bg-panel py-2 ps-3.5">
                    <div class="label-mono mb-1">{{ __('Peak population') }}</div>
                    <div class="font-mono text-[17px] text-parchment" data-part="peak"></div>
                </div>
            </div>
            <a href="{{ route('dashboard') }}"
               class="inline-block bg-gold px-5 py-2.5 text-sm font-semibold text-ink hover:bg-gold-bright">{{ __('Found a new town') }}</a>
        </div>

        {{-- ── another session took this town over ────────────────────── --}}
        <div class="absolute inset-0 z-10 hidden items-center justify-center bg-ink/80 backdrop-blur-sm"
             data-hud="takeover">
            <div class="max-w-md border border-[#5a2f22] border-s-2 border-s-[#a8574a] bg-panel p-6">
                <div class="label-mono mb-3 text-rust">{{ __('Saving stopped') }}</div>
                <p class="mb-5 text-sm leading-relaxed text-parchment" data-part="message"></p>
                <p class="mb-5 text-xs leading-relaxed text-muted">
                    {{ __('Nothing has been lost in the other session. This one has been paused so it cannot write over it.') }}
                </p>
                <button onclick="location.reload()"
                        class="bg-gold px-5 py-2.5 text-sm font-semibold text-ink hover:bg-gold-bright">
                    {{ __('Reload the town') }}
                </button>
            </div>
        </div>

        {{-- ── too narrow to play; the loop holds the clock meanwhile ─── --}}
        <div class="absolute inset-0 z-50 hidden flex-col items-center justify-center gap-4 bg-ink p-8 text-center max-[1000px]:flex">
            <div class="font-display text-xl text-parchment">{{ __('Turn your tablet sideways, or use a bigger screen.') }}</div>
            <a href="{{ route('dashboard') }}" class="text-xs text-dim hover:text-gold">{{ __('Back to your towns') }}</a>
        </div>

        {{-- ── status bar ─────────────────────────────────────────────── --}}
        <div class="absolute inset-x-0 bottom-0 flex h-9 items-center gap-5 border-t border-hairline bg-panel/95 px-4 backdrop-blur">
            <span class="font-mono text-[10px] tracking-[.12em] text-dim" data-hud="status">{{ __('READY') }}</span>
            <span class="font-mono text-[10px] tracking-[.12em] text-dim" data-hud="save">—</span>
            @php $other = app()->isLocale('ar') ? 'en' : 'ar'; @endphp
            <span class="ms-auto flex gap-4 text-[11px] text-[#6a5c46]">
                <span class="hidden lg:inline">{{ __('Drag — orbit') }}</span><span class="hidden lg:inline">{{ __('Scroll — zoom') }}</span><span class="hidden lg:inline">{{ __('Click — place / select') }}</span>
                <span class="hidden lg:inline">{{ __('Right-click / Esc — cancel') }}</span>
                <a href="{{ route('locale', $other) }}" lang="{{ $other }}" class="text-dim hover:text-gold">{{ $other === 'ar' ? 'عربي' : 'English' }}</a>
            </span>
        </div>
    </div>
</div>

</body>
</html>
