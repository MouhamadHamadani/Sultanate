<!DOCTYPE html>
<html lang="{{ app()->getLocale() }}" dir="{{ app()->isLocale('ar') ? 'rtl' : 'ltr' }}">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="csrf-token" content="{{ csrf_token() }}">
    <title>{{ $title ?? __('Sultanate') }}</title>
    {{-- The declared fonts, which carry the Arabic letters. --}}
    @if (app()->isLocale('ar'))
        @fonts
    @endif
    @vite(['resources/css/app.css', 'resources/js/app.js'])

    {{-- An import map is only a mapping — it costs nothing on pages that never
         import `three`, and hero.js only pulls the renderer in if #hero exists. --}}
    <script type="importmap">
    {
        "imports": {
            "three": "https://unpkg.com/three@0.169.0/build/three.module.js",
            "three/addons/": "https://unpkg.com/three@0.169.0/examples/jsm/"
        }
    }
    </script>

    <script type="application/json" id="hero-placeables">@json(config('sultanate.placeables'))</script>
    @vite(['resources/js/game/hero.js'])
</head>
<body class="min-h-screen bg-ink font-sans text-parchment antialiased">

    <header class="flex h-11 items-center gap-6 border-b border-hairline bg-panel px-4">
        <a href="{{ route('landing') }}" class="font-display text-[17px] tracking-[.06em] text-gold">{{ __('Sultanate') }}</a>

        @auth
            <nav class="flex gap-1 text-xs">
                <a href="{{ route('dashboard') }}" class="px-3 py-1 text-dim hover:bg-[#221b12] hover:text-parchment">{{ __('Towns') }}</a>
                <a href="{{ route('leaderboard') }}" class="px-3 py-1 text-dim hover:bg-[#221b12] hover:text-parchment">{{ __('Leaderboard') }}</a>
            </nav>
        @endauth

        <div class="ms-auto flex items-center gap-5">
            @php $other = app()->isLocale('ar') ? 'en' : 'ar'; @endphp
            {{-- Each language is named in itself, so it needs no translating. --}}
            <a href="{{ route('locale', $other) }}" lang="{{ $other }}" class="text-xs text-dim hover:text-gold">{{ $other === 'ar' ? 'عربي' : 'English' }}</a>

            @auth
                <form method="POST" action="{{ route('logout') }}">
                    @csrf
                    <button class="text-xs text-dim hover:text-parchment">{{ __('Sign out') }}</button>
                </form>
            @else
                <a href="{{ route('login') }}" class="text-xs text-dim hover:text-parchment">{{ __('Sign in') }}</a>
            @endauth
        </div>
    </header>

    <main>{{ $slot }}</main>

    {{-- Loads the Livewire runtime. NOT @livewireScriptConfig — that only emits
         the config island and suppresses auto-injection, which leaves every
         wire:model / wire:submit on the page inert. --}}
    @livewireScripts
</body>
</html>
