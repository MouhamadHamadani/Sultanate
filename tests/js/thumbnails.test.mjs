/**
 * Self-check for the build-panel thumbnail fallback. Run with:
 *   node tests/js/thumbnails.test.mjs
 *
 * There is no GPU here and no `three` on disk — it is loaded from a CDN through
 * the page's importmap — so this cannot assert what a thumbnail *looks* like.
 * What it can assert is the path that matters most: on a machine that cannot
 * render them, the panel must fall back to the glyph buttons it already has
 * rather than throw or leave broken images behind.
 *
 * That is the same fallback `main.js` takes around `new Scene(...)`, one step
 * further down, and it works here because thumbnails.js imports Three.js
 * *dynamically* — under node the import simply fails, which is exactly what a
 * browser with no WebGL context left does one line later.
 */
import assert from 'node:assert/strict';
import { thumbnails } from '../../resources/js/game/thumbnails.js';

const KINDS = ['road', 'housing', 'channel', 'well', 'souk_meat', 'watchtower', 'mosque'];

/* ── no renderer means no thumbnails, and nothing thrown ──────────────── */
{
    const art = await thumbnails(KINDS);

    assert.deepEqual(art, {}, 'with no renderer the cache comes back empty, not half-filled');

    // main.js keys off exactly this: a kind that is absent keeps its glyph. An
    // empty string or a truthy placeholder would paint a broken image instead.
    for (const kind of KINDS) {
        assert.equal(art[kind], undefined, `[${kind}] must be absent, not blank`);
    }
}

/* ── and it is a promise, so a slow or failed render cannot block boot ── */
{
    assert.ok(thumbnails([]) instanceof Promise, 'the panel is usable before the art arrives');
    assert.deepEqual(await thumbnails([]), {}, 'asking for nothing is not an error');
}

console.log('thumbnail fallback self-check passed');
