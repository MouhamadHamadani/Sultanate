<div class="mx-auto flex min-h-[calc(100vh-2.75rem)] max-w-md flex-col justify-center px-8">

    <h1 class="mb-2 font-display text-[32px] leading-tight text-parchment-bright">{{ __('Found a town') }}</h1>
    <p class="mb-8 text-[13px] text-muted">{{ __('One account, one sultanate. For now.') }}</p>

    <form wire:submit="register" class="flex flex-col gap-4">
        <label class="flex flex-col gap-2">
            <span class="label-mono">{{ __('Name') }}</span>
            <input type="text" wire:model="name" autocomplete="name" required
                   class="border border-edge bg-ink px-3.5 py-3 text-sm text-parchment outline-none focus:border-gold">
            @error('name') <span class="text-xs text-rust">{{ $message }}</span> @enderror
        </label>

        <label class="flex flex-col gap-2">
            <span class="label-mono">{{ __('Email') }}</span>
            <input type="email" wire:model="email" autocomplete="email" required
                   class="border border-edge bg-ink px-3.5 py-3 text-sm text-parchment outline-none focus:border-gold">
            @error('email') <span class="text-xs text-rust">{{ $message }}</span> @enderror
        </label>

        <label class="flex flex-col gap-2">
            <span class="label-mono">{{ __('Password') }}</span>
            <input type="password" wire:model="password" autocomplete="new-password" required
                   class="border border-edge bg-ink px-3.5 py-3 text-sm text-parchment outline-none focus:border-gold">
            @error('password') <span class="text-xs text-rust">{{ $message }}</span> @enderror
        </label>

        <label class="flex flex-col gap-2">
            <span class="label-mono">{{ __('Confirm password') }}</span>
            <input type="password" wire:model="password_confirmation" autocomplete="new-password" required
                   class="border border-edge bg-ink px-3.5 py-3 text-sm text-parchment outline-none focus:border-gold">
        </label>

        <button class="mt-2 bg-gold px-4 py-3.5 text-sm font-semibold text-ink hover:bg-gold-bright">
            {{ __('Create account') }}
        </button>
    </form>

    <p class="mt-7 text-xs text-dim">
        {{ __('Already have one?') }} <a href="{{ route('login') }}" class="text-gold hover:text-gold-bright">{{ __('Sign in') }}</a>
    </p>
</div>
