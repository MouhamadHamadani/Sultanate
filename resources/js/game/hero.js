/**
 * Decorative town for the landing and sign-in screens.
 *
 * Loaded on every Livewire page but inert unless the page has a #hero element
 * that is actually laid out. The Three.js chain is imported dynamically, so
 * pages without a visible hero never fetch the renderer at all.
 */

const mount = document.getElementById('hero');

/*
 * Decide from the viewport width, not from the element's box.
 *
 * Two approaches were tried and rejected. Reading clientWidth at module-eval
 * time always gives 0, because a deferred module can run before the stylesheet
 * applies. A ResizeObserver is worse: its callbacks ride the rendering
 * lifecycle, so it never fires in a background tab or a non-compositing view.
 * innerWidth needs neither layout nor a frame.
 *
 * The page states its own threshold, so this stays in step with whatever
 * Tailwind breakpoint the markup hides the panel at.
 *
 * ponytail: decided once at load. Widening a narrow window past the threshold
 * mid-session leaves the sky gradient showing — which is what the no-WebGL
 * path shows anyway. Re-check on resize if that ever matters.
 */
if (mount && window.innerWidth >= Number(mount.dataset.heroMinWidth || 0)) {
    boot();
}

async function boot() {
    const { Grid } = await import('./grid.js');
    const { Scene } = await import('./scene.js');

    // A postcard, not a save: small, hand-placed, always thriving. Nothing
    // behind it, so the marketing pages stay public and query-free.
    const placeables = JSON.parse(document.getElementById('hero-placeables').textContent);
    const grid = new Grid({ w: 14, h: 12, tiles: [], placeables });

    const lay = (x, y, tool) => grid.place(x, y, tool);

    for (let x = 1; x <= 12; x++) lay(x, 4, 'road');
    for (let y = 1; y <= 10; y++) lay(7, y, 'road');

    lay(3, 6, 'well');
    for (let x = 4; x <= 11; x++) lay(x, 6, 'channel');

    lay(2, 2, 'mosque');
    lay(11, 2, 'watchtower');
    lay(4, 9, 'hakim');
    // Two trades, two awning colours — a postcard wants the market to look
    // like a market rather than the same stall twice.
    lay(9, 8, 'souk_meat');
    lay(10, 9, 'souk_dates');

    for (const [x, y] of [
        [2, 5], [4, 5], [5, 5], [6, 5], [8, 5], [9, 5], [10, 5], [11, 5],
        [3, 7], [4, 7], [5, 7], [6, 7], [8, 7], [9, 7], [10, 7], [11, 7],
        [2, 3], [4, 3], [5, 3], [9, 3], [10, 3],
    ]) {
        lay(x, y, 'housing');
    }

    let scene;
    try {
        scene = new Scene(mount, grid, { hero: true });
    } catch {
        // No WebGL is not worth breaking a landing page over — the panel keeps
        // its CSS sky gradient and the copy on top reads exactly the same.
        mount.dataset.heroFailed = 'true';
        return;
    }

    mount.dataset.heroReady = 'true';

    const frame = () => {
        requestAnimationFrame(frame);
        scene.render();
    };
    requestAnimationFrame(frame);
}
