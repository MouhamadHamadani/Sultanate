/**
 * Self-check for the two pieces of game logic that are easy to get wrong:
 * water routing and the tick arithmetic. Run with:  node tests/js/grid-tick.test.mjs
 *
 * Deliberately no test framework — these two modules import nothing.
 */
import assert from 'node:assert/strict';
import { Grid } from '../../resources/js/game/grid.js';
import { tick, diagnose, advanceDecay, residentsOf } from '../../resources/js/game/tick.js';

// Trimmed mirror of config/sultanate.php.
const souk = (category) => ({
    tile: 'service', building: `souk_${category}`, radius: 4, role: 'tax', category,
    cost: 220, upkeep: 5, sizes: true,
});

const P = {
    road: { tile: 'road', building: null, radius: null, role: null, cost: 10, upkeep: 0 },
    housing: { tile: 'residential', building: null, radius: null, role: null, cost: 60, upkeep: 2, sizes: true },
    channel: { tile: 'water', building: null, radius: null, role: null, cost: 25, upkeep: 1 },
    well: { tile: 'service', building: 'well', radius: 9, role: 'water', cost: 350, upkeep: 10 },
    souk_meat: souk('meat'),
    souk_wool: souk('wool'),
    souk_dates: souk('dates'),
    watchtower: { tile: 'service', building: 'watchtower', radius: 8, role: 'order', cost: 480, upkeep: 24, sizes: true },
};

const SIZES = {
    small: { households: 0.5, cost: 0.55, upkeep: 0.5, radius: 0.7, min_pop: 0 },
    medium: { households: 1, cost: 1, upkeep: 1, radius: 1, min_pop: 0 },
    large: { households: 1.75, cost: 1.9, upkeep: 1.9, radius: 1.35, min_pop: 600 },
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
    growth_bonus_per_category: 0.15,
};

const build = () => new Grid({ w: 12, h: 12, tiles: [], placeables: P, sizes: SIZES });

/** A house that is fed AND on a road, which is what the tick actually pays. */
const served = (g, x, y, size = 'medium') => {
    g.place(x, y, 'housing', size);
    g.place(x + 1, y, 'road');
};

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

/* ── tick: a fed, roaded, souk-adjacent home earns tax and grows ──────── */
{
    const g = build();
    g.place(0, 0, 'well');
    g.place(1, 0, 'channel');
    g.place(1, 1, 'housing');
    g.place(2, 1, 'road');
    g.place(2, 2, 'souk_meat');
    g.place(3, 3, 'watchtower');

    const out = tick(g, { treasury: 1000, population: 0, order_level: 100, tick_count: 7 }, K);

    assert.equal(g.at(1, 1).watered, true);
    assert.equal(g.at(1, 1).roaded, true);
    assert.equal(out.income, 10, 'one served home inside a souk radius yields one unit of tax');
    // Everything standing bills: well 10 + channel 1 + house 2 + road 0 + souk 5 + tower 24.
    assert.equal(out.upkeep, 42, 'upkeep covers tiles as well as buildings');
    assert.equal(out.treasury, 1000 + 10 - 42);
    assert.equal(out.order_level, 100, 'the only home sits inside the tower radius');
    assert.equal(out.population, 1, '+1 per served home per tick');
    assert.equal(out.capacity, 12);
    assert.equal(out.water_pct, 100);
    assert.equal(out.tick_count, 8);
}

/* ── a house with water but no road earns nothing and grows nothing ───── */
{
    // No pathfinding, no route to the centre: one road on one of the four
    // sides is the entire requirement, and without it the house is inert.
    const g = build();
    g.place(0, 0, 'well');
    g.place(1, 0, 'channel');
    g.place(1, 1, 'housing');
    g.place(2, 2, 'souk_meat');
    g.place(3, 3, 'watchtower');

    const dry = tick(g, { treasury: 0, population: 5, order_level: 100, tick_count: 0 }, K);

    assert.equal(g.at(1, 1).watered, true, 'the channel still reaches it');
    assert.equal(g.at(1, 1).roaded, false);
    assert.equal(dry.income, 0, 'nothing reaches it to collect tax');
    assert.equal(dry.capacity, 0, 'and nobody moves in');
    assert.equal(dry.stranded, 1);
    assert.equal(dry.population, 4, 'a house the carts cannot reach bleeds like an unfed one');

    // Water alone is still water: the house does not rot for want of a road.
    for (let i = 0; i < 40; i++) advanceDecay(g, K);
    assert.equal(g.at(1, 1).decay, 0, 'thirst rots a house, isolation does not');

    // One road tile is the whole fix.
    g.place(1, 2, 'road');
    const fixed = tick(g, { treasury: 0, population: 5, order_level: 100, tick_count: 0 }, K);
    assert.equal(fixed.income, 10);
    assert.equal(fixed.capacity, 12);
    assert.equal(fixed.stranded, 0);
    assert.equal(fixed.population, 6, 'and the same house starts filling');
}

/* ── the door turns to face the road, deterministically ───────────────── */
{
    const g = build();
    g.place(5, 5, 'housing');
    assert.equal(g.at(5, 5).rotation, 0, 'a house with no road faces south by default');

    // 0 south, 90 east, 180 north, 270 west — and south wins ties, so a house
    // on a corner does not spin every time a neighbour changes.
    g.place(5, 4, 'road');                       // north
    assert.equal(g.at(5, 5).rotation, 180);

    g.place(6, 5, 'road');                       // east as well — east outranks north
    assert.equal(g.at(5, 5).rotation, 90);

    g.place(5, 6, 'road');                       // south as well — south outranks all
    assert.equal(g.at(5, 5).rotation, 0);

    g.clear(5, 6);
    assert.equal(g.at(5, 5).rotation, 90, 'losing the south road falls back to east');

    // A road on the diagonal is not a road on a side.
    const corner = build();
    corner.place(2, 2, 'housing');
    corner.place(3, 3, 'road');
    assert.equal(corner.at(2, 2).roaded, false, 'diagonals do not count, for roads either');
    assert.equal(corner.at(2, 2).rotation, 0);
}

/* ── autotiling is a neighbour lookup, and it is not water-specific ───── */
{
    const g = build();
    for (const [x, y] of [[4, 4], [5, 4], [6, 4], [5, 3], [5, 5]]) g.place(x, y, 'channel');

    const water = (n) => n.type === 'water';

    // Bit order is south 1, east 2, north 4, west 8.
    assert.equal(g.autotileMask(5, 4, water), 0b1111, 'a cross connects on all four sides');
    assert.equal(g.autotileMask(4, 4, water), 0b0010, 'the west end connects east only');
    assert.equal(g.autotileMask(6, 4, water), 0b1000, 'the east end connects west only');
    assert.equal(g.autotileMask(5, 3, water), 0b0001, 'the north end connects south only');

    g.place(7, 7, 'channel');
    assert.equal(g.autotileMask(7, 7, water), 0, 'an isolated tile connects to nothing');

    // Corners and tees fall out of the same mask, with no variant table.
    const bend = build();
    bend.place(1, 1, 'channel');
    bend.place(1, 2, 'channel');
    bend.place(2, 2, 'channel');
    assert.equal(bend.autotileMask(1, 2, water), 0b0110, 'a corner is north + east');

    // The same call answers for roads, which is the point of taking a predicate.
    const streets = build();
    streets.place(3, 3, 'road');
    streets.place(3, 4, 'road');
    assert.equal(streets.autotileMask(3, 3, (n) => n.type === 'road'), 0b0001);
    assert.equal(streets.autotileMask(3, 3, water), 0, 'and it does not confuse the two');
}

/* ── the water preview shows the reach without committing to it ───────── */
{
    const g = build();
    g.place(0, 0, 'well');
    g.place(1, 0, 'channel');
    g.place(2, 0, 'channel');

    const before = g.wet.slice();
    const after = g.previewWater(3, 0, 'channel');

    assert.equal(after[g.idx(3, 0)], 1, 'the previewed tile would be wet');
    assert.equal(g.at(3, 0).type, 'empty', 'but nothing was actually placed');
    assert.deepEqual(g.wet, before, 'and the live water map is untouched');

    // A channel that connects to nothing floods nothing — which is exactly the
    // mistake the preview exists to show before the money is spent.
    const orphan = g.previewWater(8, 8, 'channel');
    assert.equal(orphan[g.idx(8, 8)], 0, 'an unconnected channel stays dry');

    // Diagonals do not connect, and the preview must say so rather than the
    // player finding out after paying.
    const diag = g.previewWater(3, 1, 'channel');
    assert.equal(diag[g.idx(3, 1)], 0, 'a channel diagonal to the run is not reached');

    assert.equal(g.previewWater(0, 0, 'channel'), null, 'an occupied cell previews nothing');
}

/* ── size scales the whole bill, not just the payout ──────────────────── */
{
    const g = build();
    g.place(0, 0, 'well');
    g.place(1, 0, 'channel');
    g.place(2, 0, 'channel');
    g.place(1, 1, 'housing', 'large');
    g.place(2, 1, 'housing', 'small');
    g.place(1, 2, 'road');
    g.place(2, 2, 'road');
    g.place(3, 1, 'souk_meat');

    const out = tick(g, { treasury: 0, population: 0, order_level: 100, tick_count: 0 }, K);

    assert.equal(out.capacity, 21 + 6, 'a large house holds 1.75x and a small one half');
    assert.equal(out.income, 18 + 5, 'and pays tax in the same proportion');
    // well 10 + 2 channels 2 + large house 4 + small house 1 + souk 5.
    assert.equal(out.upkeep, 22, 'upkeep scales with the tier too');
    assert.equal(out.population, 2, 'growth is still one household a day per house');

    // Cost is catalog x tier, rounded once.
    assert.equal(g.costOf('housing', 'small'), 33);
    assert.equal(g.costOf('housing', 'medium'), 60);
    assert.equal(g.costOf('housing', 'large'), 114);
    assert.equal(g.costOf('channel', 'large'), 25, 'a placeable with no tiers ignores the size');

    // Reach scales for service buildings instead of households.
    const wide = build();
    wide.place(4, 4, 'watchtower', 'large');
    assert.equal(wide.sources('order')[0].radius, 11, '8 x 1.35, rounded');

    // A tier cannot be smuggled onto something that has no tiers.
    const forged = build();
    forged.place(6, 6, 'well', 'large');
    assert.equal(forged.at(6, 6).size, 'medium');
    assert.equal(forged.sources('water')[0].radius, 9);
}

/* ── souk coverage is per trade good, not merely per role ─────────────── */
{
    const g = build();
    g.place(2, 2, 'souk_meat');
    g.place(9, 9, 'souk_wool');

    const by = g.coverageByCategory();
    assert.deepEqual(Object.keys(by).sort(), ['meat', 'wool'], 'a good with no stall built has no mask at all');

    assert.equal(by.meat[g.idx(3, 3)], 1, 'the cell beside the meat souk has meat');
    assert.equal(by.wool[g.idx(3, 3)], 0, 'and the wool souk is nowhere near it');
    assert.equal(by.wool[g.idx(8, 8)], 1);
    assert.equal(by.meat[g.idx(8, 8)], 0);

    // The merged role mask cannot tell those two cells apart, which is exactly
    // why the split exists rather than reusing coverage('tax').
    const tax = g.coverage('tax');
    assert.equal(tax[g.idx(3, 3)], 1);
    assert.equal(tax[g.idx(8, 8)], 1);

    // Two stalls of one good merge into that good's single mask.
    g.place(4, 4, 'souk_meat');
    assert.deepEqual(Object.keys(g.coverageByCategory()).sort(), ['meat', 'wool']);

    // Reach scales with the tier here exactly as it does for coverage(role).
    const wide = build();
    wide.place(5, 5, 'souk_dates', 'large');
    assert.equal(wide.sources('tax')[0].radius, 5, '4 x 1.35, rounded');
    assert.equal(wide.sources('tax')[0].category, 'dates');
    assert.equal(wide.coverageByCategory().dates[wide.idx(10, 5)], 1, 'and the mask is drawn at the scaled radius');
}

/* ── categories speed growth, and only ever speed it ──────────────────── */
{
    // One block of four served homes, with room beside it for up to four
    // stalls — every one of which reaches every one of the homes, so the only
    // thing changing between these four towns is how many goods are on offer.
    const town = (...souks) => {
        const g = build();
        g.place(0, 5, 'well');
        for (let x = 1; x <= 4; x++) g.place(x, 5, 'channel');
        for (const y of [4, 6]) {
            g.place(3, y, 'housing');
            g.place(4, y, 'housing');
        }
        for (const x of [3, 4]) {
            g.place(x, 3, 'road');
            g.place(x, 7, 'road');
        }
        [[6, 5], [6, 4], [6, 6], [5, 5]].forEach(([x, y], i) => souks[i] && g.place(x, y, souks[i]));

        return tick(g, { treasury: 0, population: 0, order_level: 100, tick_count: 0 }, K);
    };

    const none = town();
    const one = town('souk_meat');
    const all = town('souk_meat', 'souk_wool', 'souk_dates');
    const doubled = town('souk_meat', 'souk_wool', 'souk_dates', 'souk_meat');

    assert.equal(none.population, 4, 'four served homes grow by four a day with no souk at all');
    assert.equal(one.population, 5, 'one good in reach adds 15% a home');
    assert.equal(all.population, 6, 'all three add 45%');
    assert.equal(doubled.population, all.population, 'a second stall of a good already on offer adds nothing');

    // Strictly positive, which is the property that stops this reading as an
    // invisible tax on a town that ignores souks.
    assert.ok(all.population > none.population);
    assert.ok(one.population >= none.population);

    // It buys speed, and only speed.
    assert.equal(all.capacity, none.capacity, 'the ceiling is unchanged — categories fill houses, they do not enlarge them');
    assert.equal(all.income, one.income, 'and three stalls collect exactly the tax one does');
    assert.equal(all.upkeep - one.upkeep, 10, 'while costing two more stalls to run');
}

/* ── the inspector's resident figure is the one the tick counts ───────── */
{
    const g = build();
    g.place(0, 0, 'well');
    g.place(1, 0, 'channel');
    g.place(1, 1, 'housing', 'large');   // fed, but no road yet
    g.place(5, 5, 'housing');            // dry and unroaded

    assert.equal(residentsOf(g, g.at(1, 1), K), 0, 'an unroaded house holds nobody, whatever its size says');
    assert.equal(residentsOf(g, g.at(5, 5), K), 0, 'and neither does a dry one');

    g.place(1, 2, 'road');
    assert.equal(residentsOf(g, g.at(1, 1), K), 21, '12 x 1.75, rounded');
    assert.equal(
        tick(g, { treasury: 0, population: 0, order_level: 100, tick_count: 0 }, K).capacity,
        21,
        'which is exactly the figure capacity is built from — the panel cannot report residents the sim never counted',
    );

    // Rubble holds nobody either, however well served the plot is.
    g.clear(0, 0);
    while (g.at(1, 1).decay < K.ruined_at) advanceDecay(g, K);
    assert.equal(residentsOf(g, g.at(1, 1), K), 0, 'a collapsed house is not a full one');

    assert.equal(residentsOf(g, g.at(1, 2), K), 0, 'and a road is not a house');
}

/* ── every way to demolish lands on the same grid.clear() ─────────────── */
{
    // main.js routes the sticky toolbar mode, the inspector's button and
    // shift-click through one demolish(x, y). This is what that promise means
    // at grid level: whichever the player reached for, the plot ends up in the
    // same state — and grid.clear() takes no treasury, which is the mechanism
    // behind the "no refund" copy beside all three.
    const lay = () => {
        const g = build();
        g.place(4, 4, 'housing', 'large');
        g.place(5, 4, 'road');
        g.place(4, 3, 'souk_wool');
        return g;
    };

    const viaMode = lay();
    const viaInspector = lay();

    assert.equal(viaMode.clear(4, 4), true);
    assert.equal(viaInspector.clear(4, 4), true);
    assert.deepEqual(viaMode.serialize(), viaInspector.serialize());

    // Cleared means cleared: the tier and the rot go with the building, so a
    // rebuilt plot cannot inherit the old house's decay.
    assert.equal(viaMode.at(4, 4).type, 'empty');
    assert.equal(viaMode.at(4, 4).size, 'medium');
    assert.equal(viaMode.at(4, 4).decay, 0);

    assert.equal(viaMode.clear(4, 4), false, 'clearing an already-empty plot is a no-op');
    assert.equal(viaMode.clear(11, 11), false);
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
    g.place(4, 5, 'housing', 'large');
    g.place(5, 5, 'road');

    const rows = g.serialize();
    assert.equal(rows.length, 3, 'only non-empty tiles are sent');
    assert.deepEqual(
        rows.find((r) => r.x === 4 && r.y === 4),
        {
            x: 4, y: 4, type: 'service', connected_to_water: true, connected_to_road: false,
            building: 'well', decay: 0, size: 'medium',
        },
    );

    const home = rows.find((r) => r.x === 4 && r.y === 5);
    assert.equal(home.building, null, 'housing carries no building row');
    assert.equal(home.connected_to_road, true);
    assert.equal(home.size, 'large');
    assert.ok(!('rotation' in home), 'rotation is derived on load, not sent');
}

/* ── diagnose: names the quarter that is actually failing ─────────────── */
{
    // A healthy town raises no alert at all.
    const ok = build();
    ok.place(0, 0, 'well');
    ok.place(1, 0, 'channel');
    ok.place(1, 1, 'housing');
    ok.place(2, 1, 'road');
    ok.place(2, 2, 'watchtower');
    assert.equal(diagnose(ok, K), null, 'a fed, roaded, patrolled town has nothing to report');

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
    g.place(9, 3, 'road');

    const worst = diagnose(g, K);
    assert.equal(worst.quarter, 'north-east');
    assert.equal(worst.dry, 0, 'the house is fed');
    assert.equal(worst.stranded, 0, 'and it is on a road');
    assert.equal(worst.unpatrolled, 1);
    assert.match(worst.message, /outside every patrol/);
}

/* ── a fed quarter with no roads is named as such ─────────────────────── */
{
    // The failure a player is least likely to guess at: everything looks
    // watered and nothing is dying, but the quarter earns nothing.
    const g = build();
    g.place(8, 1, 'well');
    g.place(8, 2, 'channel');
    g.place(8, 3, 'housing');
    g.place(7, 2, 'housing');
    g.place(9, 2, 'watchtower');

    const worst = diagnose(g, K);
    assert.equal(worst.quarter, 'north-east');
    assert.equal(worst.dry, 0);
    assert.equal(worst.stranded, 2);
    assert.match(worst.message, /no road on any side/);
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
    g.place(1, 1, 'housing');    // fed and roaded, will survive
    g.place(2, 1, 'road');
    g.place(2, 2, 'souk_meat');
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
    for (let x = 1; x <= 6; x++) g.place(x, 2, 'road');   // the street they front onto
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
