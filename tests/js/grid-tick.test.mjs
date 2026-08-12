/**
 * Self-check for the two pieces of game logic that are easy to get wrong:
 * water routing and the tick arithmetic. Run with:  node tests/js/grid-tick.test.mjs
 *
 * Deliberately no test framework — these two modules import nothing.
 */
import assert from 'node:assert/strict';
import { Grid } from '../../resources/js/game/grid.js';
import { tick, diagnose, advanceDecay } from '../../resources/js/game/tick.js';

// Trimmed mirror of config/sultanate.php.
const P = {
    road: { tile: 'road', building: null, radius: null, role: null, cost: 10, upkeep: 0 },
    housing: { tile: 'residential', building: null, radius: null, role: null, cost: 60, upkeep: 2 },
    channel: { tile: 'water', building: null, radius: null, role: null, cost: 25, upkeep: 1 },
    well: { tile: 'service', building: 'well', radius: 9, role: 'water', cost: 350, upkeep: 10 },
    souk: { tile: 'service', building: 'souk', radius: 4, role: 'tax', cost: 220, upkeep: 5 },
    watchtower: { tile: 'service', building: 'watchtower', radius: 8, role: 'order', cost: 480, upkeep: 24 },
};

const K = {
    tax_per_watered_home: 10,
    residents_per_home: 12,
    order_penalty_per_uncovered: 2,
    order_floor_for_growth: 40,
    growth_per_tick: 1,
    decline_per_tick: 1,
    decay_per_dry_tick: 10,
    repair_per_wet_tick: 20,
    ruined_at: 240,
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
    assert.equal(out.income, 10, 'one fed home inside a souk radius yields one unit of tax');
    // Everything standing bills: well 10 + channel 1 + house 2 + souk 5 + tower 24.
    assert.equal(out.upkeep, 42, 'upkeep covers tiles as well as buildings');
    assert.equal(out.treasury, 1000 + 10 - 42);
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
    // Not clamped straight to capacity: the household leaves, it does not
    // vanish. Snapping to 0 here was what emptied a whole town in one tick.
    assert.equal(out.population, 4, 'the town sheds one resident per unfed home');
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
        { x: 4, y: 4, type: 'service', connected_to_water: true, building: 'well', decay: 0 },
    );
    assert.equal(rows.find((r) => r.y === 5).building, null, 'housing carries no building row');
}

/* ── diagnose: names the quarter that is actually failing ─────────────── */
{
    // A healthy town raises no alert at all.
    const ok = build();
    ok.place(0, 0, 'well');
    ok.place(1, 0, 'channel');
    ok.place(1, 1, 'housing');
    ok.place(2, 2, 'watchtower');
    assert.equal(diagnose(ok, K), null, 'a fed, patrolled town has nothing to report');

    // 12x12 grid: north-east is x>=6, y<6.
    const g = build();
    g.place(9, 2, 'housing');
    g.place(10, 3, 'housing');

    const worst = diagnose(g, K);
    assert.equal(worst.quarter, 'north-east', 'must name the quarter the houses are actually in');
    assert.equal(worst.dry, 2);
    assert.equal(worst.unpatrolled, 2);
    assert.match(worst.message, /2 of 2 households/);
    assert.match(worst.message, /not recover/);
}

/* ── diagnose picks the worst quarter, not merely the first ───────────── */
{
    const g = build();

    // South-west: one dry house. North-east: three. Thirst outweighs order,
    // so the north-east must win even though both are unpatrolled.
    g.place(1, 9, 'housing');
    g.place(8, 1, 'housing');
    g.place(9, 1, 'housing');
    g.place(10, 2, 'housing');

    assert.equal(diagnose(g, K).quarter, 'north-east');
    assert.equal(diagnose(g, K).dry, 3);
}

/* ── a watered but unpatrolled quarter reports order, not thirst ──────── */
{
    const g = build();
    g.place(8, 1, 'well');
    g.place(8, 2, 'channel');
    g.place(8, 3, 'housing');

    const worst = diagnose(g, K);
    assert.equal(worst.quarter, 'north-east');
    assert.equal(worst.dry, 0, 'the house is fed');
    assert.equal(worst.unpatrolled, 1);
    assert.match(worst.message, /outside every patrol/);
}

/* ── decay: a dry house rots, a fed one mends ─────────────────────────── */
{
    const g = build();
    g.place(0, 0, 'well');
    g.place(1, 0, 'channel');
    g.place(1, 1, 'housing');   // fed
    g.place(9, 9, 'housing');   // dry

    const fed = g.at(1, 1);
    const dry = g.at(9, 9);

    assert.equal(dry.decay, 0, 'a new house starts sound');

    for (let i = 0; i < 10; i++) advanceDecay(g, K);
    assert.ok(dry.decay >= 50 && dry.decay <= 150, `dry house rots, saw ${dry.decay}`);
    assert.equal(fed.decay, 0, 'a fed house never rots below sound');

    let collapsedOn = null;
    for (let i = 11; i <= 80 && !collapsedOn; i++) {
        if (advanceDecay(g, K).collapsed) collapsedOn = i;
    }
    assert.ok(collapsedOn >= 15 && collapsedOn <= 50, `collapses within the design span, saw ${collapsedOn}`);
    assert.equal(dry.decay, K.ruined_at);
}

/* ── a quarter dies house by house, not all at once ───────────────────── */
{
    // The design promises decline "one household at a time". Uniform decay
    // would flatten a whole district in a single tick, so the rot is jittered
    // per house — this is the assertion that keeps that true.
    const g = new Grid({ w: 20, h: 20, tiles: [], placeables: P });
    for (let x = 0; x < 20; x++) {
        for (let y = 0; y < 20; y++) g.place(x, y, 'housing');
    }

    const days = [];
    for (let d = 1; d <= 80; d++) {
        const { collapsed } = advanceDecay(g, K);
        if (collapsed) days.push([d, collapsed]);
    }

    const worstDay = Math.max(...days.map(([, n]) => n));
    assert.ok(days.length >= 8, `collapses spread over many days, saw ${days.length}`);
    assert.ok(worstDay < 400 * 0.5, `no single day takes out half the town, saw ${worstDay}`);
    assert.equal(days.reduce((a, [, n]) => a + n, 0), 400, 'but every house does eventually fall');
}

/* ── water arriving in time saves a house ─────────────────────────────── */
{
    const g = build();
    g.place(5, 5, 'housing');

    const house = g.at(5, 5);
    while (house.decay < K.ruined_at * 0.75) advanceDecay(g, K);   // let it get bad

    assert.ok(house.decay < K.ruined_at, 'still standing');

    // Dig to it just in time.
    g.place(4, 4, 'well');
    g.place(4, 5, 'channel');
    assert.equal(house.watered, true);

    for (let i = 0; i < 20; i++) advanceDecay(g, K);
    assert.equal(house.decay, 0, 'water mends it all the way back to sound');
}

/* ── rubble does not heal itself ──────────────────────────────────────── */
{
    const g = build();
    g.place(5, 5, 'housing');
    for (let i = 0; i < 60; i++) advanceDecay(g, K);
    assert.equal(g.at(5, 5).decay, K.ruined_at, 'collapsed');

    g.place(4, 4, 'well');
    g.place(4, 5, 'channel');
    for (let i = 0; i < 40; i++) advanceDecay(g, K);

    assert.equal(g.at(5, 5).decay, K.ruined_at, 'water alone does not raise a ruin');

    // Clearing the plot and rebuilding is the only way back.
    g.clear(5, 5);
    g.place(5, 5, 'housing');
    assert.equal(g.at(5, 5).decay, 0, 'a rebuilt house starts sound');
}

/* ── a ruin holds nobody, pays nothing, and is not blamed for disorder ── */
{
    const g = build();
    g.place(0, 0, 'well');
    g.place(1, 0, 'channel');
    g.place(1, 1, 'housing');    // fed, will survive
    g.place(2, 2, 'souk');
    g.place(3, 3, 'watchtower');
    g.place(11, 11, 'housing');  // dry, far outside every radius

    const alive = tick(g, { treasury: 0, population: 0, order_level: 100, tick_count: 0 }, K);
    assert.equal(alive.uncovered, 1, 'the far house drags order while it stands');
    assert.equal(alive.ruined, 0);

    for (let i = 0; i < 60; i++) advanceDecay(g, K);

    const after = tick(g, { treasury: 0, population: 99, order_level: 100, tick_count: 0 }, K);
    assert.equal(after.ruined, 1, 'the far house is now rubble');
    assert.equal(after.capacity, 12, 'only the standing fed house holds anyone');
    assert.equal(after.income, 10, 'rubble pays no tax');
    assert.equal(after.water_pct, 50, 'and counts against the water figure');

    // Letting a house fall must never be a way to improve your order score.
    assert.equal(after.uncovered, 1, 'a ruin is still blight on the quarter');
    assert.ok(after.order_level < 100, 'so order does not recover by itself');

    // Clearing the plot is what fixes it — a deliberate player action.
    g.clear(11, 11);
    const cleared = tick(g, { treasury: 0, population: 12, order_level: 98, tick_count: 0 }, K);
    assert.equal(cleared.uncovered, 0);
    assert.equal(cleared.order_level, 100, 'clearing the rubble restores order');
}

/* ── a town that loses its water empties gradually, not instantly ─────── */
{
    const g = build();
    g.place(0, 0, 'well');
    for (let x = 1; x <= 6; x++) g.place(x, 0, 'channel');
    for (let x = 1; x <= 6; x++) g.place(x, 1, 'housing');
    g.place(0, 2, 'watchtower');

    let s = { treasury: 0, population: 0, order_level: 100, tick_count: 0 };
    for (let i = 0; i < 100; i++) {
        const o = tick(g, s, K);
        s = { ...s, population: o.population, order_level: o.order_level, tick_count: o.tick_count };
    }
    assert.equal(s.population, 72, 'six fed houses fill to capacity');

    // The well fails.
    g.clear(0, 0);
    const firstDay = tick(g, s, K);
    assert.ok(
        firstDay.population > 0,
        `a town must not evaporate the day its well dies, saw ${firstDay.population}`,
    );
    assert.ok(firstDay.population < 72, 'but it does start emptying at once');

    let pop = firstDay.population;
    let days = 1;
    while (pop > 0 && days < 500) {
        advanceDecay(g, K);
        pop = tick(g, { ...s, population: pop }, K).population;
        days++;
    }
    assert.ok(days > 5, `emptying takes time, saw ${days} days`);
}

/* ── decay survives a save round-trip ─────────────────────────────────── */
{
    const g = build();
    g.place(6, 6, 'housing');
    for (let i = 0; i < 5; i++) advanceDecay(g, K);

    const rotted = g.at(6, 6).decay;
    assert.ok(rotted > 0, 'the house has rotted some');

    const row = g.serialize().find((r) => r.x === 6 && r.y === 6);
    assert.equal(row.decay, rotted, 'serialize carries decay to the server');

    const reloaded = new Grid({ w: 12, h: 12, tiles: g.serialize(), placeables: P });
    assert.equal(reloaded.at(6, 6).decay, rotted, 'and it comes back on load');
}

console.log('grid + tick self-check passed');
