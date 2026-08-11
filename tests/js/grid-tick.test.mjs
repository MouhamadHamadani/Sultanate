/**
 * Self-check for the two pieces of game logic that are easy to get wrong:
 * water routing and the tick arithmetic. Run with:  node tests/js/grid-tick.test.mjs
 *
 * Deliberately no test framework — these two modules import nothing.
 */
import assert from 'node:assert/strict';
import { Grid } from '../../resources/js/game/grid.js';
import { tick } from '../../resources/js/game/tick.js';

// Trimmed mirror of config/sultanate.php.
const P = {
    road: { tile: 'road', building: null, radius: null, role: null, cost: 5, upkeep: 0 },
    housing: { tile: 'residential', building: null, radius: null, role: null, cost: 40, upkeep: 0 },
    channel: { tile: 'water', building: null, radius: null, role: null, cost: 12, upkeep: 0 },
    well: { tile: 'service', building: 'well', radius: 9, role: 'water', cost: 180, upkeep: 0 },
    souk: { tile: 'service', building: 'souk', radius: 4, role: 'tax', cost: 95, upkeep: 0 },
    watchtower: { tile: 'service', building: 'watchtower', radius: 8, role: 'order', cost: 260, upkeep: 18 },
};

const K = {
    tax_per_watered_home: 8,
    residents_per_home: 12,
    order_penalty_per_uncovered: 2,
    order_floor_for_growth: 40,
    growth_per_tick: 1,
    decline_per_tick: 1,
};

const build = () => new Grid({ w: 12, h: 12, tiles: [], placeables: P });

/* ── water routes along channels, and only along channels ─────────────── */
{
    const g = build();
    g.place(0, 0, 'well');
    g.place(5, 5, 'housing');

    assert.equal(g.at(5, 5).watered, false, 'a home with no channel to it stays dry');

    // Dig an L of channels from the well to the home's doorstep.
    for (let x = 1; x <= 5; x++) g.place(x, 0, 'channel');
    for (let y = 1; y <= 4; y++) g.place(5, y, 'channel');

    assert.equal(g.at(5, 5).watered, true, 'a home adjacent to a fed channel is connected');
    assert.equal(g.at(3, 0).watered, true, 'channel tiles carry water themselves');

    // Break the chain in the middle: everything downstream goes dry.
    g.clear(5, 2);
    assert.equal(g.at(5, 5).watered, false, 'cutting the channel dries the home');
    assert.equal(g.at(5, 1).watered, true, 'upstream of the break stays fed');
}

/* ── water does not leak through non-channel tiles ────────────────────── */
{
    const g = build();
    g.place(0, 0, 'well');
    g.place(1, 0, 'road');      // a road is not a channel
    g.place(2, 0, 'channel');
    assert.equal(g.at(2, 0).watered, false, 'water will not cross a road tile');
}

/* ── the well radius caps how far a channel can carry ─────────────────── */
{
    const g = new Grid({ w: 20, h: 3, tiles: [], placeables: { ...P, well: { ...P.well, radius: 3 } } });
    g.place(0, 0, 'well');
    for (let x = 1; x <= 10; x++) g.place(x, 0, 'channel');

    assert.equal(g.at(3, 0).watered, true, 'within radius');
    assert.equal(g.at(4, 0).watered, false, 'beyond radius the channel runs dry');
}

/* ── tick: a fed, covered, souk-adjacent home earns tax and grows ─────── */
{
    const g = build();
    g.place(0, 0, 'well');
    g.place(1, 0, 'channel');
    g.place(1, 1, 'housing');
    g.place(2, 2, 'souk');
    g.place(3, 3, 'watchtower');

    const out = tick(g, { treasury: 1000, population: 0, order_level: 100, tick_count: 7 }, K);

    assert.equal(g.at(1, 1).watered, true);
    assert.equal(out.income, 8, 'one fed home inside a souk radius yields one unit of tax');
    assert.equal(out.upkeep, 18, 'the watchtower bills its upkeep');
    assert.equal(out.treasury, 1000 + 8 - 18);
    assert.equal(out.order_level, 100, 'the only home sits inside the tower radius');
    assert.equal(out.population, 1, '+1 per fed home per tick');
    assert.equal(out.capacity, 12);
    assert.equal(out.water_pct, 100);
    assert.equal(out.tick_count, 8);
}

/* ── tick: an uncovered home drags order down and bleeds people ───────── */
{
    const g = build();
    g.place(11, 11, 'housing');   // dry and outside every radius

    const out = tick(g, { treasury: 0, population: 5, order_level: 100, tick_count: 0 }, K);

    assert.equal(out.order_level, 98, '100 - 2 per uncovered home');
    assert.equal(out.capacity, 0, 'a dry home supports nobody');
    assert.equal(out.population, 0, 'population is clamped to capacity');
    assert.equal(out.income, 0);
    assert.equal(out.water_pct, 0);
}

/* ── serialize drops empty tiles and keeps building types ─────────────── */
{
    const g = build();
    g.place(4, 4, 'well');
    g.place(4, 5, 'housing');

    const rows = g.serialize();
    assert.equal(rows.length, 2, 'only non-empty tiles are sent');
    assert.deepEqual(
        rows.find((r) => r.x === 4 && r.y === 4),
        { x: 4, y: 4, type: 'service', connected_to_water: true, building: 'well' },
    );
    assert.equal(rows.find((r) => r.y === 5).building, null, 'housing carries no building row');
}

console.log('grid + tick self-check passed');
