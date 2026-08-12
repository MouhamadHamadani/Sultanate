import { defineConfig } from 'vite';
import laravel from 'laravel-vite-plugin';
import { bunny } from 'laravel-vite-plugin/fonts';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
    plugins: [
        laravel({
            // app.* is the Livewire/Tailwind side. game/main.js is the render
            // loop and never touches Livewire.
            input: [
                'resources/css/app.css',
                'resources/js/app.js',
                'resources/js/game/main.js',  // the game canvas
                'resources/js/game/hero.js',  // landing / sign-in backdrop
            ],
            refresh: true,
            fonts: [
                bunny('Amiri', { weights: [400, 700], italics: true }),
                bunny('Archivo', { weights: [400, 500, 600, 700] }),
                bunny('IBM Plex Mono', { weights: [400, 500] }),
            ],
        }),
        tailwindcss(),
    ],
    build: {
        rollupOptions: {
            // Three.js is loaded from a CDN via the import map in game.blade.php,
            // so leave the bare `three` specifier alone instead of bundling it.
            external: ['three', /^three\/addons\//],
        },
    },
    server: {
        watch: {
            ignored: ['**/storage/framework/views/**'],
        },
    },
});
