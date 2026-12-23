/**
 * Self-check for autosave across a page reload. Run with:
 *   node tests/js/save.test.mjs
 *
 * The browser renders the new page before the old one's `pagehide` handler
 * runs, so a reload is: render, hide the old page, boot the new one. The fake
 * server below keeps only what matters — the version check and what was saved.
 */
import assert from 'node:assert/strict';
import * as save from '../../resources/js/game/save.js';

const URL_ = '/api/towns/1/save';
let server;
let network; // what happens to the next request: 'deliver' | 'hold' | 'drop'
let held;
let requests;
let onPageHide;

globalThis.document = { querySelector: () => ({ content: 'csrf' }) };
globalThis.addEventListener = (type, fn) => { if (type === 'pagehide') onPageHide = fn; };
globalThis.setInterval = () => 0; // autosaves are driven by hand, via flush()
globalThis.clearInterval = () => {};

function handle(body) {
    if (body.save_version !== server.version) return reply(409, { message: 'taken over' });
    server = { version: server.version + 1, play: body.play };
    return reply(200, { save_version: server.version });
}
const reply = (status, json) => ({ status, ok: status < 300, json: async () => json });

globalThis.fetch = (url, { body }) => {
    requests++;
    const sent = JSON.parse(body);
    const fate = network;
    network = 'deliver';
    if (fate === 'drop') return Promise.reject(new TypeError('Failed to fetch'));
    if (fate === 'hold') return new Promise((resolve) => held.push(() => resolve(handle(sent))));
    return Promise.resolve(handle(sent));
};

const fresh = () => {
    server = { version: 0, play: 0 };
    network = 'deliver';
    held = [];
    requests = 0;
};

/** One browser tab: its own sessionStorage, which outlives the pages in it. */
function newTab() {
    const data = new Map();
    return {
        getItem: (k) => data.get(k) ?? null,
        setItem: (k, v) => data.set(k, String(v)),
        removeItem: (k) => data.delete(k),
    };
}

const render = () => ({ ...server });

/** What main.js does at boot, with `location.reload()` as a recursive call. */
async function load(tab, boot = render()) {
    globalThis.sessionStorage = tab;
    if (await save.resumeSave?.({ url: URL_, version: boot.version })) return load(tab);

    const page = { tab, play: boot.play, conflicts: 0 };
    page.saver = save.createSaver({
        url: URL_,
        version: boot.version,
        payload: () => ({ play: page.play }),
        onConflict: () => { page.conflicts++; },
    });
    page.hide = onPageHide;
    page.build = (n) => { page.play += n; page.saver.touch(); };
    return page;
}

async function reload(page) {
    const boot = render();
    globalThis.sessionStorage = page.tab;
    page.hide();
    return load(page.tab, boot);
}

async function playsOn(page, total) {
    page.build(1);
    await page.saver.flush();
    assert.equal(page.conflicts, 0, 'the reloaded page is not locked out');
    assert.equal(server.play, total);
}

/* ── reloading a running town keeps saving, and keeps the play ────────── */
{
    fresh();
    const first = await load(newTab());
    first.build(5);
    const second = await reload(first);
    assert.equal(second.play, 5, 'the new page has what the old one had');
    await playsOn(second, 6);
}

/* ── the closing save is still on the wire when the new page boots ────── */
{
    fresh();
    const first = await load(newTab());
    first.build(5);
    network = 'hold';
    const second = await reload(first);
    assert.equal(second.play, 5);
    held.forEach((deliver) => deliver()); // arrives late, and is refused
    await playsOn(second, 6);
}

/* ── the closing save never arrives (keepalive refuses over 64 KiB) ───── */
{
    fresh();
    const first = await load(newTab());
    first.build(5);
    network = 'drop';
    const second = await reload(first);
    assert.equal(second.play, 5);
    await playsOn(second, 6);
}

/* ── an autosave is in flight when the page is reloaded ───────────────── */
{
    fresh();
    const first = await load(newTab());
    first.build(5);
    network = 'hold';
    first.saver.flush(); // never answered before the page goes
    const second = await reload(first);
    assert.equal(second.play, 5);
    held.forEach((deliver) => deliver());
    await playsOn(second, 6);
}

/* ── nothing unsaved: a reload sends nothing ──────────────────────────── */
{
    fresh();
    await reload(await load(newTab()));
    assert.equal(requests, 0);
}

/* ── a second tab still stops the stale one ───────────────────────────── */
{
    fresh();
    const stale = await load(newTab());
    const other = await load(newTab());
    other.build(7);
    await other.saver.flush();

    stale.build(2);
    await stale.saver.flush();
    assert.equal(stale.conflicts, 1);
    assert.equal(server.play, 7, 'and writes nothing');
}

/* ── reloading a stale tab never writes over the other session ────────── */
{
    fresh();
    const stale = await load(newTab());
    const other = await load(newTab());
    other.build(7);
    await other.saver.flush();

    stale.build(2); // has not noticed yet
    const again = await reload(stale);
    assert.equal(server.play, 7);
    assert.equal(again.play, 7, 'it picks up the other session');
}

/* ── nor does a closing save that was lost before the other tab saved ─── */
{
    fresh();
    const gone = await load(newTab());
    const other = await load(newTab());
    gone.build(2);
    network = 'drop';
    globalThis.sessionStorage = gone.tab;
    gone.hide();
    other.build(7);
    await other.saver.flush();

    const back = await load(gone.tab); // "reopen closed tab" restores sessionStorage
    assert.equal(server.play, 7);
    assert.equal(back.play, 7);
}

console.log('save: all assertions passed');
