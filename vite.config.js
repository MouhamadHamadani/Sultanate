import { defineConfig } from 'vite';
import laravel from 'laravel-vite-plugin';
import { bunny } from 'laravel-vite-plugin/fonts';
import tailwindcss from '@tailwindcss/vite';

// Keep the version in step with the import maps in game.blade.php and
// layouts/app.blade.php.
const THREE_CDN = 'https://unpkg.com/three@0.169.0/';

export default defineConfig(({ command }) => ({
    // `build.rollupOptions.external` below does nothing for `npm run dev`, which
    // would look for Three.js in node_modules. Send it to the same files the
    // import map names, so the addons and the game share one copy.
    resolve: {
        alias: command === 'serve' ? [
            { find: /^three$/, replacement: `${THREE_CDN}build/three.module.js` },
            { find: /^three\/addons\//, replacement: `${THREE_CDN}examples/jsm/` },
        ] : [],
    },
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
                bunny('Amiri', { weights: [400, 700], italics: true, subsets: ['latin', 'arabic'] }),
                bunny('Archivo', { weights: [400, 500, 600, 700] }),
                bunny('IBM Plex Mono', { weights: [400, 500] }),
                bunny('IBM Plex Sans Arabic', { weights: [400, 500, 600, 700], subsets: ['arabic'] }),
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
}));
