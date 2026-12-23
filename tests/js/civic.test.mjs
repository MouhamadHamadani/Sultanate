/**
 * Civic life: the services residents ask for as the town grows, what ignoring
 * them does to new arrivals, and the one city hall. Run with:
 *   node tests/js/civic.test.mjs
 */
import assert from 'node:assert/strict';
import { Grid } from '../../resources/js/game/grid.js';
import { tick, arrivalsOn } from '../../resources/js/game/tick.js';
import { activeNeeds } from '../../resources/js/game/progression.js';
import { describe } from '../../resources/js/game/buildings.js';

// Trimmed mirror of config/sultanate.php.
const civic = (building, radius, extra) => ({
    tile: 'service', building, radius, role: 'civic', faces: true, rank: 'village', cost: 400, upkeep: 18, ...extra,
});

const P = {
    road: { tile: 'road', building: null, radius: null, role: null, cost: 10, upkeep: 0 },
    housing: { tile: 'residential', building: null, radius: null, role: null, cost: 60, upkeep: 2, sizes: true, faces: true },
    channel: { tile: 'water', building: null, radius: null, role: null, cost: 25, upkeep: 1 },
    well: { tile: 'service', building: 'well', radius: 9, role: 'water', cost: 350, upkeep: 10 },
    hakim: { label: "Hakim's house", tile: 'service', building: 'hakim', radius: 6, role: 'order', rank: 'town', meets: 'health', cost: 300, upkeep: 16, sizes: true },
    mosque: { label: 'Friday mosque', tile: 'service', building: 'mosque', radius: 11, role: 'order', rank: 'city', meets: 'faith', cost: 850, upkeep: 38, sizes: true },
    school: civic('school', 7, { label: 'School', meets: 'learning', sizes: true }),
    city_hall: civic('city_hall', null, { label: 'City hall', hall: true, limit: 1 }),
};

const SIZES = {
    small: { households: 1, cost: 1, upkeep: 1, radius: 1, footprint: 1 },
    medium: { households: 5, cost: 5, upkeep: 5, radius: 2.2, footprint: 2 },
};

const RANKS = [
    { id: 'hamlet', min_pop: 0 },
    { id: 'village', min_pop: 100 },
    { id: 'town', min_pop: 300 },
    { id: 'city', min_pop: 600 },
];

const K = {
    tax_per_watered_home: 10,
    residents_per_home: 12,
    order_penalty_per_uncovered: 2,
    order_floor_for_growth: 40,
    growth_per_tick: 1,
    decline_per_tick: 1,
    ruined_at: 240,
    unmet_demand_floor: 0.5,
};

const build = (more = {}) => new Grid({ w: 30, h: 12, placeables: P, sizes: SIZES, ...more });
const put = (g, tool, x, y, size) => assert.equal(g.place(x, y, tool, size), true, `${tool} at ${x},${y}`);
const stats = (more = {}) => ({ treasury: 0, population: 0, order_level: 100, tick_count: 0, ...more });

// Two served houses, at (2,1) and (18,1): too far apart for one school.
const town = () => {
    const g = build();
    for (const x of [2, 18]) {
        put(g, 'well', x - 2, 0);
        put(g, 'channel', x - 1, 0);
        put(g, 'channel', x, 0);
        put(g, 'housing', x, 1);
        put(g, 'road', x, 2);
    }
    return g;
};
const factor = (g, needs) => tick(g, stats({ needs }), K).demandFactor;

/* ── what is asked for follows the rank that unlocks its building ─────── */
{
    assert.deepEqual(activeNeeds(P, 0, RANKS), []);
    assert.deepEqual(activeNeeds(P, 99, RANKS), []);
    assert.deepEqual(activeNeeds(P, 100, RANKS), ['learning']);
    // Catalog order, not the order they unlock in.
    assert.deepEqual(activeNeeds(P, 300, RANKS), ['health', 'learning']);
    assert.deepEqual(activeNeeds(P, 600, RANKS), ['health', 'faith', 'learning']);
}

/* ── reach is counted in served houses ────────────────────────────────── */
{
    const g = town();
    const learning = (homes, reached) => [{ need: 'learning', label: 'School', homes, reached }];

    assert.deepEqual(g.demands([], K.ruined_at), []);
    assert.deepEqual(g.demands(['learning'], K.ruined_at), learning(2, 0));

    put(g, 'school', 4, 3);
    assert.deepEqual(g.demands(['learning'], K.ruined_at), learning(2, 1));

    put(g, 'housing', 25, 5); // dry and cut off: not counted
    assert.deepEqual(g.demands(['learning'], K.ruined_at), learning(2, 1));

    g.at(2, 1).decay = K.ruined_at; // nor is rubble
    assert.deepEqual(g.demands(['learning'], K.ruined_at), learning(1, 0));
    g.at(2, 1).decay = 0;

    g.clear(4, 3);
    assert.deepEqual(g.demands(['learning'], K.ruined_at), learning(2, 0), 'demolishing takes the reach at once');
}

/* ── any building that meets a need counts, at its own size's radius ──── */
{
    const g = town();
    put(g, 'school', 10, 3); // 8.2 cells from each house, past a small one's 7
    assert.equal(g.demands(['learning'])[0].reached, 0);
    g.clear(10, 3);
    put(g, 'school', 10, 3, 'medium'); // radius 15
    assert.equal(g.demands(['learning'])[0].reached, 2);
}

/* ── the factor on new arrivals ───────────────────────────────────────── */
{
    const g = town();
    const none = tick(g, stats(), K);
    assert.deepEqual(none.demands, []);
    assert.equal(none.demandFactor, 1, 'nothing asked');

    assert.equal(factor(g, ['learning']), 0.5, 'none reached');
    put(g, 'school', 4, 3);
    assert.equal(factor(g, ['learning']), 0.75, 'one house of two');
    assert.equal(factor(g, ['learning', 'health']), 0.625, 'the mean of two demands');
    assert.equal(tick(g, stats({ needs: ['learning'] }), K).demands[0].reached, 1);
    put(g, 'school', 16, 3);
    assert.equal(factor(g, ['learning']), 1, 'all reached');

    assert.equal(tick(town(), stats({ needs: ['learning'] }), { ...K, unmet_demand_floor: undefined }).demandFactor, 1,
        'no constant: nothing is taken');
}

/* ── no served house: nothing to divide by ────────────────────────────── */
{
    const dry = build();
    put(dry, 'housing', 2, 1);
    for (const g of [build(), dry]) {
        const out = tick(g, stats({ needs: ['learning'], population: 5 }), { ...K, arrivals: [[0, 20]] });
        assert.equal(out.demandFactor, 1);
        assert.ok(Number.isFinite(out.population));
    }
}

/* ── only new arrivals are slowed ─────────────────────────────────────── */
{
    const ten = (f) => Array.from({ length: 10 }, (_, d) => arrivalsOn(d, 0, [[0, 20]], [], 0, Infinity, f))
        .reduce((a, b) => a + b);
    assert.equal(ten(undefined), 20);
    assert.equal(ten(0.5), 10);

    const capped = { ...K, arrivals: [[0, 20]] };
    const grow = (g, more, days = 10) => {
        let population = 0;
        for (let day = 0; day < days; day++) {
            population = tick(g, stats({ ...more, population, tick_count: day }), capped).population;
        }
        return population;
    };
    const met = () => {
        const g = town();
        put(g, 'school', 4, 3);
        put(g, 'school', 16, 3);
        return g;
    };
    const needs = ['learning'];

    assert.equal(grow(met(), { needs }), 20);
    assert.equal(grow(town(), { needs }), 10, 'halved');

    // Below the peak, people come back at the per-house rate either way.
    assert.equal(grow(town(), { needs, peak: 24 }), 20);
    assert.equal(grow(town(), { needs, peak: 24 }), grow(met(), { needs, peak: 24 }));

    // And an unmet demand sends nobody away.
    assert.equal(tick(town(), stats({ needs, population: 24, peak: 24 }), capped).population, 24);
}

/* ── one city hall ────────────────────────────────────────────────────── */
{
    const g = build();
    assert.equal(g.hall(), false);
    assert.equal(g.refusalReason(5, 5, 'city_hall'), null);
    put(g, 'city_hall', 5, 5);
    assert.equal(g.hall(), true);

    assert.equal(g.refusalReason(8, 5, 'city_hall'), 'one only');
    assert.equal(g.canPlace(8, 5, 'city_hall'), false);
    assert.equal(g.place(8, 5, 'city_hall'), false);
    assert.equal(g.canPlace(8, 5, 'school'), true, 'nothing else is limited');

    g.clear(5, 5);
    assert.equal(g.hall(), false);
    put(g, 'city_hall', 8, 5);

    // The ground still answers first.
    const terrain = Array.from({ length: 12 * 20 }, (_, i) => (i % 20 === 10 ? 'r' : '.')).join('');
    const river = build({ w: 20, world: { terrain, block: 20, owned: [0], bought: 0, priceStep: 1, riverReach: 9, origin: [0, 0] } });
    put(river, 'city_hall', 2, 2);
    assert.equal(river.refusalReason(10, 2, 'city_hall'), 'river');
    assert.equal(river.refusalReason(4, 2, 'city_hall'), 'one only');
}

/* ── the two new shapes keep to their cell, door to the south ─────────── */
{
    for (const kind of ['school', 'city_hall']) {
        const prims = describe(kind, { x: 1, y: 1 });
        assert.ok(prims.length, `${kind} has geometry`);
        for (const p of prims) {
            const [hx, hz] = p.t === 'box' ? [p.w / 2, p.d / 2] : [p.r, p.r];
            assert.ok(Math.abs(p.x) + hx <= 0.48 && Math.abs(p.z) + hz <= 0.48, `${kind} spills over`);
        }
    }
}

console.log('civic self-check passed');
