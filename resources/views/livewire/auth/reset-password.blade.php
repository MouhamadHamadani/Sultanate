<div class="mx-auto max-w-md px-8 py-16">
    <h1 class="mb-8 font-display text-[28px] leading-tight text-parchment-bright">{{ __('Choose a new password') }}</h1>

    <form wire:submit="save" class="flex flex-col gap-4">
        <label class="flex flex-col gap-2">
            <span class="label-mono">{{ __('Email') }}</span>
            <input type="email" wire:model="email" autocomplete="email" required
                   class="border border-edge bg-ink px-3.5 py-3 text-sm text-parchment outline-none focus:border-gold">
            @error('email') <span class="text-xs text-rust">{{ $message }}</span> @enderror
        </label>
        <label class="flex flex-col gap-2">
            <span class="label-mono">{{ __('New password') }}</span>
            <input type="password" wire:model="password" autocomplete="new-password" required
                   class="border border-edge bg-ink px-3.5 py-3 text-sm text-parchment outline-none focus:border-gold">
            @error('password') <span class="text-xs text-rust">{{ $message }}</span> @enderror
        </label>
        <label class="flex flex-col gap-2">
            <span class="label-mono">{{ __('New password, again') }}</span>
            <input type="password" wire:model="password_confirmation" autocomplete="new-password" required
                   class="border border-edge bg-ink px-3.5 py-3 text-sm text-parchment outline-none focus:border-gold">
        </label>
        <button class="mt-2 bg-gold px-4 py-3.5 text-sm font-semibold text-ink hover:bg-gold-bright">{{ __('Save the password') }}</button>
    </form>

    <p class="mt-7 text-xs"><a href="{{ route('password.request') }}" class="text-gold hover:text-gold-bright">{{ __('Send a new link') }}</a></p>
</div>
