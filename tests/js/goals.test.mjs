/**
 * Self-check that a goal reward reaches the treasury exactly once. Run with:
 *   node tests/js/goals.test.mjs
 *
 * The real createSaver, resumeSave and createClaims against a fake server. The
 * server stores the posted treasury as it is, with no ceiling, so a reward
 * added twice shows. `load()` glues them together as main.js does.
 */
import assert from 'node:assert/strict';
import { createClaims } from '../../resources/js/game/goals.js';
import { createSaver, resumeSave } from '../../resources/js/game/save.js';

const URL_ = '/api/towns/1/save';
const BASE = 1000;
const REWARD = 100;
const GOAL = { id: 'homes_10', title: 'Ten homes', reward: REWARD };

let server;
let network; // fate of the next request: 'deliver' | 'drop' | 'lose' | 'hold'
let held;
let onPageHide;

globalThis.document = { querySelector: () => ({ content: 'csrf' }) };
globalThis.addEventListener = (type, fn) => { if (type === 'pagehide') onPageHide = fn; };
globalThis.setInterval = () => 0; // autosaves are driven by hand, via flush()
globalThis.clearInterval = () => {};

const reply = (status, json) => ({ status, ok: status < 300, json: async () => json });
const goals = () => ({ pending: server.pending.map((r) => ({ ...r })) });

function handle(body) {
    if (body.save_version !== server.version) return reply(409, { message: 'taken over' });

    server.version++;
    server.treasury = body.treasury;
    server.homes = body.homes;
    server.pending = server.pending.filter((r) => !body.claimed?.includes(r.id));
    if (server.homes >= 10 && !server.done) {
        server.done = true;
        server.pending.push(GOAL);
    }

    return reply(200, { save_version: server.version, goals: goals() });
}

globalThis.fetch = (url, { body }) => {
    const sent = JSON.parse(body);
    const fate = network;
    network = 'deliver';
    const lost = () => Promise.reject(new TypeError('Failed to fetch'));

    if (fate === 'drop') return lost(); // never arrives
    if (fate === 'lose') { handle(sent); return lost(); } // stored, reply lost
    if (fate === 'hold') return new Promise((resolve) => held.push(() => resolve(handle(sent))));
    return Promise.resolve(handle(sent));
};

const fresh = () => {
    server = { version: 0, homes: 0, treasury: BASE, pending: [], done: false };
    network = 'deliver';
    held = [];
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

const render = () => ({ ...server, goals: goals() });

async function load(tab, boot = render()) {
    globalThis.sessionStorage = tab;
    if (await resumeSave({ url: URL_, version: boot.version })) return load(tab);

    const claims = createClaims();
    const page = { tab, treasury: boot.treasury, homes: boot.homes, conflicts: 0 };
    const pay = ({ pending }) => {
        if (claims.pay(page, pending, false).rewards.length) page.saver.touch();
    };
    page.saver = createSaver({
        url: URL_,
        version: boot.version,
        payload: () => ({ treasury: page.treasury, homes: page.homes, claimed: claims.ids() }),
        onStatus: ({ ok, reply: saved }) => { if (ok) pay(saved.goals); },
        onConflict: () => { page.conflicts++; },
    });
    page.hide = onPageHide;
    page.build = (n) => { page.homes += n; page.saver.touch(); };
    pay(boot.goals);
    return page;
}

/** The browser renders the new page before the old one's `pagehide` runs. */
async function reload(page, closing = 'deliver', resend = 'deliver') {
    const boot = render();
    globalThis.sessionStorage = page.tab;
    network = closing;
    page.hide();
    network = resend;
    const next = await load(page.tab, boot);
    network = 'deliver'; // nothing was resent
    return next;
}

/** A page that has just been told its goal is reached and has not saved since. */
async function completed() {
    fresh();
    const page = await load(newTab());
    page.build(10);
    await page.saver.flush();
    assert.equal(page.treasury, BASE + REWARD, 'paid on the reply');
    return page;
}

/** Whatever happened, the next visit leaves the treasury holding it once. */
async function paidOnce(label) {
    for (const visit of [1, 2]) {
        const page = await load(newTab());
        await page.saver.flush();
        assert.equal(page.conflicts, 0, `${label}: visit ${visit} is not locked out`);
        assert.equal(page.treasury, BASE + REWARD, `${label}: on screen, visit ${visit}`);
        assert.equal(server.treasury, BASE + REWARD, `${label}: stored, visit ${visit}`);
        assert.deepEqual(server.pending, [], `${label}: nothing left pending`);
    }
}

/* ── take() hands each reward over once, and ids() remembers them all ─── */
{
    const claims = createClaims();
    const second = { id: 'people_50', reward: 100 };
    assert.deepEqual(claims.ids(), []);
    assert.deepEqual(claims.take([GOAL]), [GOAL]);
    assert.deepEqual(claims.take([GOAL, second]), [second]);
    assert.deepEqual(claims.take(undefined), []);
    assert.deepEqual(claims.ids(), ['homes_10', 'people_50']);
}

/* ── pay() adds to the treasury once, and never to a fallen town ──────── */
{
    const claims = createClaims();
    const town = { treasury: BASE };

    assert.deepEqual(claims.pay(town, [GOAL], true), { rewards: [], coins: 0 });
    assert.equal(town.treasury, BASE);
    assert.deepEqual(claims.ids(), [], 'nothing is claimed, so it stays pending');

    assert.deepEqual(claims.pay(town, [GOAL], false), { rewards: [GOAL], coins: REWARD });
    assert.deepEqual(claims.pay(town, [GOAL], false), { rewards: [], coins: 0 });
    assert.equal(town.treasury, BASE + REWARD);
}

/* ── the plain run: paid on one save, claimed on the next ─────────────── */
{
    const page = await completed();
    await page.saver.flush();
    page.build(1);
    await page.saver.flush();
    assert.equal(server.treasury, BASE + REWARD);
    await paidOnce('plain');
}

/* ── the reply to the completing save is lost ─────────────────────────── */
{
    fresh();
    const page = await load(newTab());
    page.build(10);
    network = 'lose';
    await page.saver.flush();
    assert.equal(page.treasury, BASE, 'it was never told');
    await page.saver.flush(); // the retry is a version behind
    assert.equal(page.conflicts, 1);
    await paidOnce('completing reply lost');
}

/* ── the reply to the claiming save is lost ───────────────────────────── */
{
    const page = await completed();
    network = 'lose';
    await page.saver.flush();
    await page.saver.flush();
    assert.equal(page.conflicts, 1);
    assert.equal(server.treasury, BASE + REWARD);
    await paidOnce('claiming reply lost');
}

/* ── the claiming save never arrives, then is retried ─────────────────── */
{
    const page = await completed();
    network = 'drop';
    await page.saver.flush();
    await page.saver.flush();
    assert.equal(server.treasury, BASE + REWARD);
    await paidOnce('claim retried');
}

/* ── a reload between being paid and saying so ────────────────────────── */
for (const closing of ['deliver', 'drop', 'lose', 'hold']) {
    for (const resend of ['deliver', 'drop', 'lose']) {
        const page = await reload(await completed(), closing, resend);
        await page.saver.flush();
        held.forEach((deliver) => deliver()); // late arrivals
        await paidOnce(`reload, closing ${closing}, resend ${resend}`);
    }
}

/* ── a reload while the claiming autosave is still on the wire ────────── */
{
    const first = await completed();
    network = 'hold';
    first.saver.flush();
    await reload(first);
    held.forEach((deliver) => deliver());
    await paidOnce('reload in flight');
}

/* ── the claim gets a 409: it stays pending, and the next load pays ───── */
{
    const page = await completed();
    server.version++; // something else saved
    await page.saver.flush();
    assert.equal(page.conflicts, 1);
    assert.equal(server.treasury, BASE);
    assert.deepEqual(server.pending, [GOAL]);
    await paidOnce('409');
}

/* ── two tabs both told of the same reward, in either order ───────────── */
for (const firstToSave of [0, 1]) {
    const one = await completed();
    const tabs = [one, await load(newTab())];
    assert.equal(tabs[1].treasury, BASE + REWARD);
    await tabs[firstToSave].saver.flush();
    await tabs[1 - firstToSave].saver.flush();
    assert.equal(tabs[1 - firstToSave].conflicts, 1);
    await reload(tabs[1 - firstToSave]);
    await paidOnce(`second tab, ${firstToSave} first`);
}

console.log('goals: all assertions passed');
