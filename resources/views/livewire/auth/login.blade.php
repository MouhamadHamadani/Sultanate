<div class="mx-auto flex min-h-[calc(100vh-2.75rem)] max-w-md flex-col justify-center px-8">

    <h1 class="mb-2 font-display text-[32px] leading-tight text-parchment-bright">Return to the town</h1>
    <p class="mb-8 text-[13px] text-muted">Your saves sync across devices.</p>

    <form wire:submit="login" class="flex flex-col gap-4">
        <label class="flex flex-col gap-2">
            <span class="label-mono">Email</span>
            <input type="email" wire:model="email" autocomplete="email" required
                   class="border border-edge bg-ink px-3.5 py-3 text-sm text-parchment outline-none focus:border-gold">
            @error('email') <span class="text-xs text-rust">{{ $message }}</span> @enderror
        </label>

        <label class="flex flex-col gap-2">
            <span class="label-mono">Password</span>
            <input type="password" wire:model="password" autocomplete="current-password" required
                   class="border border-edge bg-ink px-3.5 py-3 text-sm text-parchment outline-none focus:border-gold">
            @error('password') <span class="text-xs text-rust">{{ $message }}</span> @enderror
        </label>

        <label class="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" wire:model="remember" class="accent-gold"> Stay signed in
        </label>

        <button class="mt-2 bg-gold px-4 py-3.5 text-sm font-semibold text-ink hover:bg-gold-bright">
            Continue
        </button>
    </form>

    <p class="mt-7 text-xs text-dim">
        No account? <a href="{{ route('register') }}" class="text-gold hover:text-gold-bright">Start a new town</a>
    </p>
</div>
