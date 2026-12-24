/**
 * The tech tree in the browser: what finished projects change in the town, why
 * one cannot start, and the one waiting for the server. Run with:
 *   node tests/js/research.test.mjs
 */
import assert from 'node:assert/strict';
import { Grid } from '../../resources/js/game/grid.js';
import { tick, taxOf, residentsOf, supplyRow, homelessAlert } from '../../resources/js/game/tick.js';
import { createPurchase } from '../../resources/js/game/land.js';
import { effectsOf, pointsPerDay, blocker, createResearch } from '../../resources/js/game/research.js';
import { treeHtml } from '../../resources/js/game/tree.js';

// Trimmed mirror of config/sultanate.php.
const P = {
    road: { tile: 'road', building: null, radius: null, role: null, cost: 10, upkeep: 0 },
    housing: { tile: 'residential', building: null, radius: null, role: null, cost: 60, upkeep: 2, sizes: true, levels: true },
    channel: { tile: 'water', building: null, radius: null, role: null, cost: 25, upkeep: 1 },
    well: { tile: 'service', building: 'well', radius: 9, role: 'water', cost: 350, upkeep: 10 },
    souk_dates: { tile: 'service', building: 'souk_dates', radius: 8, role: 'tax', category: 'dates', cost: 220, upkeep: 5 },
    date_grove: { tile: 'service', building: 'date_grove', radius: null, role: 'supply', supplies: 'dates', feeds: 3, cost: 250, upkeep: 4 },
    school: { tile: 'service', building: 'school', radius: 7, role: 'civic', cost: 400, upkeep: 12, points: 1, points_cap: 10 },
    library: { tile: 'service', building: 'library', radius: null, role: 'civic', cost: 1200, upkeep: 30, points: 3, limit: 1 },
};

const project = (building, requires, points, coins, days, effect) => ({ building, requires, points, coins, days, effect });
const R = {
    deep_wells: project('school', null, 80, 800, 8, { radius: { well: 3 } }),
    sealed_channels: project('school', 'deep_wells', 450, 5000, 20, { upkeep: { channel: 0 } }),
    qanats: project('library', 'sealed_channels', 1000, 20000, 30, { radius: { well: 3 } }),
    market_scales: project('school', null, 40, 500, 5, { tax: 0.1 }),
    pack_saddles: project('school', 'market_scales', 300, 3000, 15, { feeds: 1 }),
    tax_registers: project('library', 'pack_saddles', 1200, 30000, 40, { tax: 0.1 }),
    lime_plaster: project('school', null, 220, 2000, 12, { upkeep: { housing: 0.5 } }),
    caravan_news: project('school', 'lime_plaster', 600, 8000, 25, { arrivals: 0.1 }),
    courtyard_houses: project('library', 'caravan_news', 750, 15000, 30, { residents: 0.15 }),
};

const K = {
    tax_per_watered_home: 10,
    residents_per_home: 12,
    order_penalty_per_uncovered: 2,
    order_floor_for_growth: 40,
    growth_per_tick: 1,
    decline_per_tick: 1,
    ruined_at: 240,
    arrivals: [[0, 10]],
};

const build = (more = {}) => new Grid({ w: 30, h: 12, placeables: P, ...more });
const put = (g, tool, x, y) => assert.equal(g.place(x, y, tool), true, `${tool} at ${x},${y}`);
const having = (...ids) => ({ effects: effectsOf(R, ids) });
/** `n` watered houses on a road: a well and two channels, then the row. */
const street = (n, more) => {
    const g = build(more);
    put(g, 'well', 0, 0);
    for (let x = 1; x <= Math.min(n, 9); x++) put(g, 'channel', x, 0);
    for (let x = 1; x <= n; x++) {
        put(g, 'housing', x, 1);
        put(g, 'road', x, 2);
    }
    return g;
};

/* ── projects add up ──────────────────────────────────────────────────── */
{
    assert.deepEqual(effectsOf(R, []), { radius: {}, upkeep: {}, feeds: 0, tax: 0, residents: 0, arrivals: 0 });
    assert.equal(effectsOf(R, ['deep_wells', 'qanats']).radius.well, 6);
    assert.ok(Math.abs(effectsOf(R, ['market_scales', 'tax_registers', 'gone']).tax - 0.2) < 1e-9);
}

/* ── the figure a build button quotes ─────────────────────────────────── */
{
    const g = build();
    assert.deepEqual(['well', 'school', 'date_grove'].map((id) => g.figureOf(id)), [9, 7, 3]);
    g.setEffects(effectsOf(R, ['deep_wells', 'qanats', 'market_scales', 'pack_saddles']));
    assert.deepEqual(['well', 'school', 'date_grove'].map((id) => g.figureOf(id)), [15, 7, 4]);
}

/* ── each effect changes its figure ───────────────────────────────────── */
{
    const g = street(1);
    assert.equal(g.sources('water')[0].radius, 9);
    g.setEffects(effectsOf(R, ['deep_wells']));
    assert.equal(g.sources('water')[0].radius, 12);

    const thrifty = street(1, having('lime_plaster', 'sealed_channels'));
    assert.equal(thrifty.upkeepOf('housing'), 1);
    assert.equal(thrifty.upkeepOf('channel'), 0);
    assert.equal(thrifty.upkeepAt(thrifty.at(1, 1)), 1);
    assert.equal(thrifty.upkeepOf('well'), 10, 'nothing else gets cheaper');

    const plain = street(1);
    const rich = street(1, having('market_scales', 'courtyard_houses'));
    assert.equal(taxOf(plain, plain.at(1, 1), K, 1, 1), 10);
    assert.equal(taxOf(rich, rich.at(1, 1), K, 1, 1), 11);
    assert.equal(residentsOf(plain, plain.at(1, 1), K), 12);
    assert.equal(residentsOf(rich, rich.at(1, 1), K), 14);
}

/* ── a producer feeds a fourth souk ───────────────────────────────────── */
{
    const g = build();
    put(g, 'date_grove', 0, 1);
    for (let x = 1; x <= 4; x++) put(g, 'souk_dates', x, 1);
    for (let x = 0; x <= 4; x++) put(g, 'road', x, 2);
    assert.equal(g.fed.size, 3);
    g.setEffects(effectsOf(R, ['pack_saddles']));
    assert.equal(g.fed.size, 4);
    assert.equal(supplyRow(g, 0, 1, 0)[1], '4 of 4 souks');
}

/* ── newcomers arrive faster ──────────────────────────────────────────── */
{
    const arrived = (g) => {
        let population = 0;
        for (let day = 0; day < 10; day++) {
            ({ population } = tick(g, { treasury: 0, order_level: 100, tick_count: day, population, peak: population }, K));
        }
        return population;
    };
    assert.equal(arrived(street(4)), 10);
    assert.equal(arrived(street(4, having('caravan_news'))), 11);
}

/* ── people in the extra room are not homeless ────────────────────────── */
{
    const town = { population: 168, peak: 168, canFall: true, fall: { grace_days: 5, min_peak: 12 } };
    assert.notEqual(homelessAlert(street(12), K, town), null);
    assert.equal(homelessAlert(street(12, having('courtyard_houses')), K, town), null);
}

/* ── points, and why a project cannot start ───────────────────────────── */
{
    const g = build();
    put(g, 'school', 0, 0);
    put(g, 'school', 1, 0);
    assert.equal(pointsPerDay(g), 2);
    put(g, 'library', 2, 0);
    assert.equal(pointsPerDay(g), 5);

    const view = createResearch({ research_points: 10 }, 100).view(105, 3);
    assert.equal(view.points, 25);
    assert.equal(createResearch({}, 100).view(100, 3).points, 0);

    const has = { treasury: 100000, standing: new Set(['school']) };
    const at = (more) => ({ points: 5000, done: [], now: null, ...more });
    assert.equal(blocker('deep_wells', R, at(), has), null);
    assert.equal(blocker('deep_wells', R, at({ done: ['deep_wells'] }), has), 'done');
    assert.equal(blocker('deep_wells', R, at({ now: 'deep_wells' }), has), 'running');
    assert.equal(blocker('deep_wells', R, at({ now: 'market_scales' }), has), 'busy');
    assert.equal(blocker('sealed_channels', R, at(), has), 'requires');
    assert.equal(blocker('qanats', R, at({ done: ['deep_wells', 'sealed_channels'] }), has), 'building');
    assert.equal(blocker('deep_wells', R, at({ points: 79 }), has), 'points');
    assert.equal(blocker('deep_wells', R, at(), { ...has, treasury: 799 }), 'coins');
}

/* ── the project waiting for the server ───────────────────────────────── */
const reply = (more) => ({ points: 20, done: [], now: null, ends: null, at: 10, asked: null, ...more });
{
    const research = createResearch({ research_points: 100 }, 10);
    const town = { treasury: 1000 };
    assert.deepEqual(research.fields(town), {});
    assert.equal(research.start(town, 'deep_wells', 800), true);
    assert.equal(town.treasury, 200);
    assert.equal(research.waiting(), true);
    assert.equal(research.start(town, 'market_scales', 100), false, 'one at a time');
    assert.deepEqual(research.fields(town), { treasury: 1000, research: 'deep_wells' });

    // A reply to a save sent before the click settles nothing.
    assert.deepEqual(research.settle(town, reply()), { id: 'deep_wells', result: 'waiting' });
    assert.equal(town.treasury, 200);

    assert.deepEqual(research.settle(town, reply({ asked: 'deep_wells' })), { id: 'deep_wells', result: 'refused' });
    assert.equal(town.treasury, 1000);
    assert.equal(research.waiting(), false);
    assert.equal(research.view(10, 0).points, 20, "the server's points");

    // A server with no research takes no price.
    research.start(town, 'deep_wells', 800);
    assert.equal(research.settle(town, undefined).result, 'refused');
    assert.equal(town.treasury, 1000);
}

/* ── a block and a project waiting at once ────────────────────────────── */
{
    const purchase = createPurchase();
    const research = createResearch({}, 0);
    const town = { treasury: 3000 };
    purchase.reserve(town, 4, 2000);
    research.start(town, 'deep_wells', 800);

    const body = { treasury: town.treasury };
    Object.assign(body, purchase.fields(body));
    Object.assign(body, research.fields(body));
    assert.deepEqual(body, { treasury: 3000, buy: [4], research: 'deep_wells' });
}

/* ── finishing, and a reply that is older than the finish ─────────────── */
{
    const research = createResearch({}, 10);
    const town = { treasury: 1000 };
    research.start(town, 'deep_wells', 800);
    const granted = reply({ now: 'deep_wells', ends: 18, asked: 'deep_wells' });
    assert.equal(research.settle(town, granted).result, 'granted');
    assert.equal(town.treasury, 200);
    assert.equal(research.view(10, 0).now, 'deep_wells');
    assert.equal(research.advance(17), null);
    assert.equal(research.advance(18), 'deep_wells');
    assert.deepEqual(research.view(18, 0).done, ['deep_wells']);

    assert.equal(research.settle(town, granted), null);
    assert.equal(research.view(18, 0).now, null);
    assert.deepEqual(research.view(18, 0).done, ['deep_wells']);
    assert.equal(research.advance(19), null, 'announced once');

    // A town loaded with a project running, and one already done.
    const loaded = createResearch({ research_done: ['market_scales'], research_now: 'deep_wells', research_ends: 30 }, 20);
    assert.deepEqual(loaded.view(20, 0).done, ['market_scales']);
    assert.equal(loaded.advance(30), 'deep_wells');
}

/* ── the tree on screen ───────────────────────────────────────────────── */
{
    const branches = {
        water: ['deep_wells', 'sealed_channels', 'qanats'],
        trade: ['market_scales', 'pack_saddles', 'tax_registers'],
        homes: ['lime_plaster', 'caravan_news', 'courtyard_houses'],
    };
    const tree = Object.fromEntries(Object.entries(branches).flatMap(
        ([branch, ids]) => ids.map((id) => [id, { ...R[id], branch, label: id, desc: `about ${id}` }]),
    ));
    const view = { points: 500, done: ['market_scales'], now: 'deep_wells', ends: 18 };
    const at = (more = {}, seen = view) => treeHtml(tree, seen, {
        has: { treasury: 100000, standing: new Set(['school']) }, day: 10, rate: 2, chosen: 'lime_plaster', ...more,
    });
    const states = Object.fromEntries(
        [...at().matchAll(/data-project="(\w+)" data-state="(\w+)"/g)].map((m) => [m[1], m[2]]),
    );

    assert.equal(Object.keys(states).length, 9, 'one box a project');
    assert.equal(states.market_scales, 'done');
    assert.equal(states.deep_wells, 'running');
    assert.equal(states.pack_saddles, 'open');
    assert.equal(states.lime_plaster, 'open');
    assert.equal(states.sealed_channels, 'locked', 'the one above is not done');
    assert.equal(states.courtyard_houses, 'locked');
    assert.match(at(), /8 days/, 'the running box counts down');

    const idle = { ...view, now: null, ends: null };
    assert.ok(!at().includes('data-part="start"'), 'one project at a time');
    assert.match(at(), /another project is running/);
    assert.ok(at({}, idle).includes('data-part="start"'));
    assert.ok(!at({ waiting: true }, idle).includes('data-part="start"'));
    assert.ok(!at({ fallen: true }, idle).includes('data-part="start"'));
    assert.match(at({ chosen: 'sealed_channels' }, idle), /first research deep_wells/);
    assert.match(at({ chosen: null }), /Choose a project/);
    assert.match(at({ rate: 0 }), /Build a school/);
}

console.log('research self-check passed');
