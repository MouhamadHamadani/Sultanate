<div class="mx-auto max-w-md px-8 py-16">
    <h1 class="mb-2 font-display text-[28px] leading-tight text-parchment-bright">{{ __('Forgot your password?') }}</h1>

    @if ($sent)
        <p class="mt-6 border border-edge bg-panel px-4 py-3 text-[13px] text-parchment" role="status">{{ __('If that address has an account, a link is on its way.') }}</p>
    @else
        <p class="mb-8 text-[13px] text-muted">{{ __('We will email you a link to choose a new one.') }}</p>
        <form wire:submit="send" class="flex flex-col gap-4">
            <label class="flex flex-col gap-2">
                <span class="label-mono">{{ __('Email') }}</span>
                <input type="email" wire:model="email" autocomplete="email" required
                       class="border border-edge bg-ink px-3.5 py-3 text-sm text-parchment outline-none focus:border-gold">
                @error('email') <span class="text-xs text-rust">{{ $message }}</span> @enderror
            </label>
            <button class="mt-2 bg-gold px-4 py-3.5 text-sm font-semibold text-ink hover:bg-gold-bright">{{ __('Send the link') }}</button>
        </form>
    @endif

    <p class="mt-7 text-xs"><a href="{{ route('login') }}" class="text-gold hover:text-gold-bright">{{ __('Back to sign in') }}</a></p>
</div>
