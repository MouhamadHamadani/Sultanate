<div class="flex h-[calc(100vh-2.75rem)]">

    {{-- Design's split pane: the town on the left, the form on the right.
         The hero is hidden on narrow screens where there is no room for it. --}}
    <div class="relative hidden flex-1 overflow-hidden lg:block">
        {{-- Matches the lg: breakpoint this pane is hidden below, so narrow
             viewports never fetch Three.js for a panel they cannot see. --}}
        <div id="hero" class="absolute inset-0" data-hero-min-width="1024"
             style="background:linear-gradient(#a9c8dd 0%, #c9d6d5 34%, #d9cfb4 62%, #ddcaa4 100%)"></div>
        <div class="absolute inset-0" style="background:linear-gradient(180deg,#0b090640,#0b0906cc)"></div>

        <div class="absolute bottom-10 start-11 max-w-md">
            <p class="mb-2.5 font-display text-[30px] leading-tight text-parchment-bright">
                {{ __('The channel remembers who dug it.') }}
            </p>
            <p class="font-mono text-[10px] tracking-[.16em] text-dim">{{ __('QASR AL-MALIH · SEASON 3') }}</p>
        </div>
    </div>

    <div class="flex w-full flex-col justify-center px-8 lg:w-[412px] lg:flex-none lg:border-s lg:border-hairline lg:px-13">

        <h1 class="mb-2 font-display text-[32px] leading-tight text-parchment-bright">{{ __('Return to the town') }}</h1>
        <p class="mb-8 text-[13px] text-muted">{{ __('Your saves sync across devices.') }}</p>

        @if (session('status'))
            <p class="mb-5 border border-edge bg-panel px-4 py-3 text-[13px] text-parchment" role="status">{{ session('status') }}</p>
        @endif

        <form wire:submit="login" class="flex flex-col gap-4">
            <label class="flex flex-col gap-2">
                <span class="label-mono">{{ __('Email') }}</span>
                <input type="email" wire:model="email" autocomplete="email" required
                       class="border border-edge bg-ink px-3.5 py-3 text-sm text-parchment outline-none focus:border-gold">
                @error('email') <span class="text-xs text-rust">{{ $message }}</span> @enderror
            </label>

            <label class="flex flex-col gap-2">
                <span class="label-mono">{{ __('Password') }}</span>
                <input type="password" wire:model="password" autocomplete="current-password" required
                       class="border border-edge bg-ink px-3.5 py-3 text-sm text-parchment outline-none focus:border-gold">
                @error('password') <span class="text-xs text-rust">{{ $message }}</span> @enderror
            </label>

            <label class="flex items-center gap-2 text-xs text-muted">
                <input type="checkbox" wire:model="remember" class="accent-gold"> {{ __('Stay signed in') }}
            </label>

            <button class="mt-2 bg-gold px-4 py-3.5 text-sm font-semibold text-ink hover:bg-gold-bright">
                {{ __('Continue') }}
            </button>
        </form>

        <a href="{{ route('password.request') }}" class="mt-4 text-xs text-dim hover:text-gold">{{ __('Forgot your password?') }}</a>

        <p class="mt-7 text-xs text-dim">
            {{ __('No account?') }} <a href="{{ route('register') }}" class="text-gold hover:text-gold-bright">{{ __('Start a new town') }}</a>
        </p>
    </div>
</div>
