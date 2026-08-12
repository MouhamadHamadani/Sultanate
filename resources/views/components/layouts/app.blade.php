<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="csrf-token" content="{{ csrf_token() }}">
    <title>{{ $title ?? 'Sultanate' }}</title>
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
        <a href="{{ route('landing') }}" class="font-display text-[17px] tracking-[.06em] text-gold">Sultanate</a>

        @auth
            <nav class="flex gap-1 text-xs">
                <a href="{{ route('dashboard') }}" class="px-3 py-1 text-dim hover:bg-[#221b12] hover:text-parchment">Towns</a>
                <a href="{{ route('leaderboard') }}" class="px-3 py-1 text-dim hover:bg-[#221b12] hover:text-parchment">Leaderboard</a>
            </nav>
            <form method="POST" action="{{ route('logout') }}" class="ml-auto">
                @csrf
                <button class="text-xs text-dim hover:text-parchment">Sign out</button>
            </form>
        @else
            <a href="{{ route('login') }}" class="ml-auto text-xs text-dim hover:text-parchment">Sign in</a>
        @endauth
    </header>

    <main>{{ $slot }}</main>

    {{-- Loads the Livewire runtime. NOT @livewireScriptConfig — that only emits
         the config island and suppresses auto-injection, which leaves every
         wire:model / wire:submit on the page inert. --}}
    @livewireScripts
</body>
</html>
