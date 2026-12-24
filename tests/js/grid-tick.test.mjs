/**
 * Self-check for the two pieces of game logic that are easy to get wrong:
 * water routing and the tick arithmetic. Run with:  node tests/js/grid-tick.test.mjs
 *
 * Deliberately no test framework — these two modules import nothing.
 */
import assert from 'node:assert/strict';
import { Grid } from '../../resources/js/game/grid.js';
import { tick, diagnose, homelessAlert, advanceDecay, residentsOf, taxOf, previewUpgrade, arrivalsOn } from '../../resources/js/game/tick.js';
import { emptyAtBoot, fallStep } from '../../resources/js/game/progression.js';

// Trimmed mirror of config/sultanate.php.
const souk = (category) => ({
    tile: 'service', building: `souk_${category}`, radius: 4, role: 'tax', category,
    cost: 220, upkeep: 5, sizes: true, faces: true, levels: true,
});

const P = {
    road: { tile: 'road', building: null, radius: null, role: null, cost: 10, upkeep: 0 },
    housing: { tile: 'residential', building: null, radius: null, role: null, cost: 60, upkeep: 2, sizes: true, faces: true, levels: true },
    channel: { tile: 'water', building: null, radius: null, role: null, cost: 25, upkeep: 1 },
    // No `faces`: a well head is the same from every side, so it never turns.
    well: { tile: 'service', building: 'well', radius: 9, role: 'water', cost: 350, upkeep: 10 },
    souk_meat: souk('meat'),
    souk_wool: souk('wool'),
    souk_dates: souk('dates'),
    watchtower: { tile: 'service', building: 'watchtower', radius: 8, role: 'order', cost: 480, upkeep: 24, sizes: true, faces: true },
    garden: { tile: 'service', building: 'garden', radius: 2, role: 'order', cost: 45, upkeep: 2 },
};

/*
 * Mirror of config('sultanate.sizes'). `small` is the 1.0 anchor and the base
 * 1x1 unit — the tier `place()` falls back to when a test names none — so every
 * layout below that does not ask for a tier is placing a single cell.
 */
const SIZES = {
    small: { households: 1, cost: 1, upkeep: 1, radius: 1, footprint: 1, min_pop: 0 },
    medium: { households: 5, cost: 5, upkeep: 5, radius: 2.2, footprint: 2, min_pop: 0 },
    large: { households: 11, cost: 11, upkeep: 11, radius: 3.3, footprint: 3, min_pop: 600 },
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
    homeless_leave_share: 0.25,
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

/* ── so does anything else with a front in its geometry ───────────────── */
{
    // Housing already turned its door. A souk's awning, a hakim's, a mosque's
    // portal and a watchtower's door all point somewhere too, and pointing them
    // at nothing while the house beside them faces the street reads as a bug.
    // Same SIDES order, same first-match-wins rule — one mechanism, not two.
    const g = build();
    g.place(5, 5, 'souk_meat');
    assert.equal(g.at(5, 5).rotation, 0, 'no road, no turn');

    g.place(5, 4, 'road');                       // north
    assert.equal(g.at(5, 5).rotation, 180, 'the stall turns to face the street');

    g.place(6, 5, 'road');                       // east outranks north, as for a house
    assert.equal(g.at(5, 5).rotation, 90);

    // Turning is rendering. It must not make a souk read as *served* by a road:
    // that is a housing rule, and `roaded` is what the save payload carries.
    assert.equal(g.at(5, 5).roaded, false, 'facing a road is not being connected to one');

    // A well is the same from every angle — there is nothing to put on the road,
    // so it is left alone rather than rotated for the sake of consistency.
    g.place(2, 2, 'well');
    g.place(2, 1, 'road');
    assert.equal(g.at(2, 2).rotation, 0, 'a well has no front');

    // Nor has a garden: palms scattered inside a low wall.
    g.place(8, 8, 'garden');
    g.place(8, 7, 'road');
    assert.equal(g.at(8, 8).rotation, 0);

    // A large service reads its whole perimeter, exactly as a large house does —
    // one footprint-neighbour walk, not two implementations of one.
    const wide = build();
    wide.place(5, 5, 'watchtower', 'large');     // block (5,5)-(7,7)
    wide.place(8, 6, 'road');                    // beside (7,6), the middle of the east side
    assert.equal(wide.at(5, 5).rotation, 90, 'found from a covered cell, on the east side');
}

/* ── a block still fits, and still refuses, on a small open grid ──────── */
{
    // On 12x12 a 3x3 is a real fraction of the map. Nothing about the block
    // maths is relative to the grid, but that is worth an assertion rather than
    // an assumption.
    const tiny = (w, h) => new Grid({ w, h, tiles: [], placeables: P, sizes: SIZES });

    for (const [w, h] of [[12, 12], [16, 14]]) {
        const g = tiny(w, h);

        assert.equal(g.place(0, 0, 'housing', 'large'), true, `[${w}x${h}] a 3x3 fits in the corner`);
        assert.equal(g.place(w - 3, h - 3, 'watchtower', 'large'), true, 'and in the far corner, exactly');
        assert.equal(g.place(w - 2, h - 3, 'housing', 'large'), false, 'one cell further east it does not');
        assert.equal(g.place(w - 1, h - 2, 'housing', 'medium'), false, 'nor does a 2x2 hanging off the east edge');

        // Two blocks, whole and separate: 2 x (9 - 1) covered cells and not one
        // more. Anything that wrapped around an edge — an idx() computed
        // without a bounds check — would show up as a surplus here.
        assert.deepEqual(g.at(2, 2).anchor, { x: 0, y: 0 }, 'the corner block claims its own cells');
        assert.equal(g.at(3, 0).anchor, null, 'and stops at its own edge');
        assert.equal(
            g.cells.filter((c) => c.anchor).length,
            16,
            `[${w}x${h}] exactly two 3x3 blocks' worth of covered cells`,
        );

        assert.equal(g.place(0, h - 2, 'housing', 'medium'), true, 'and a 2x2 that fits, fits');
    }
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
    // The large house owns the 3x3 block (1,1)-(3,3), so its road and its
    // neighbours have to sit clear of it — which is the footprint rule showing
    // up in the layout rather than in an assertion.
    const g = build();
    g.place(0, 0, 'well');
    for (let x = 1; x <= 5; x++) g.place(x, 0, 'channel');
    g.place(1, 1, 'housing', 'large');
    g.place(1, 4, 'road');                 // south side of the block
    g.place(5, 1, 'housing');              // the default tier: one cell
    g.place(6, 1, 'road');
    g.place(3, 4, 'souk_meat');

    const out = tick(g, { treasury: 0, population: 0, order_level: 100, tick_count: 0 }, K);

    assert.equal(out.capacity, 132 + 12, 'a large house holds 11x the base unit');
    assert.equal(out.income, 110 + 10, 'and pays tax in the same proportion');
    // well 10 + 5 channels 5 + large house 22 + small house 2 + souk 5.
    assert.equal(out.upkeep, 44, 'upkeep scales with the tier too');
    assert.equal(out.population, 2, 'growth is still one household a day per house');

    // Cost is catalog x tier, rounded once. Small is the 1.0 anchor, so the
    // catalog price is exactly what a small one costs — which is what makes the
    // figure the BUILD panel prints beside each placeable honest.
    assert.equal(g.costOf('housing', 'small'), 60);
    assert.equal(g.costOf('housing'), 60, 'and naming no tier means the base unit');
    assert.equal(g.costOf('housing', 'medium'), 300);
    assert.equal(g.costOf('housing', 'large'), 660);
    assert.equal(g.costOf('channel', 'large'), 25, 'a placeable with no tiers ignores the size');

    // Reach scales for service buildings instead of households.
    const wide = build();
    wide.place(4, 4, 'watchtower', 'large');
    assert.equal(wide.sources('order')[0].radius, 26, '8 x 3.3, rounded');
    wide.place(0, 0, 'watchtower', 'medium');
    assert.equal(wide.sources('order').find((s) => s.x === 0).radius, 18, '8 x 2.2, rounded');

    // A tier cannot be smuggled onto something that has no tiers — and that
    // includes the footprint, so a "large" well still takes exactly one cell.
    const forged = build();
    forged.place(6, 6, 'well', 'large');
    assert.equal(forged.at(6, 6).size, 'medium');
    assert.equal(forged.sources('water')[0].radius, 9);
    assert.equal(forged.footprintOf(forged.at(6, 6)), 1);
    assert.equal(forged.isFree(7, 6), true, 'and it covers nothing beside it');
}

/* ── a large building occupies a real 2x2, all of it or none of it ────── */
{
    const g = build();

    assert.equal(g.footprintFor('housing', 'small'), 1);
    assert.equal(g.footprintFor('housing', 'medium'), 2);
    assert.equal(g.footprintFor('housing', 'large'), 3);
    assert.equal(g.footprintFor('housing'), 1, 'no tier named means the base unit');
    assert.equal(g.footprintFor('channel', 'large'), 1, 'a tierless placeable is always 1x1');
    assert.equal(g.footprintFor('demolish', 'large'), 1, 'and so is a tool that is not a placeable');

    // Both multi-cell tiers, over the same assertions — the machinery is
    // written against an arbitrary N, and this is what says so.
    for (const [tier, n] of [['medium', 2], ['large', 3]]) {
        const t = build();
        const cells = [];
        for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) cells.push([4 + dx, 4 + dy]);

        assert.equal(t.place(4, 4, 'housing', tier), true, `[${tier}] lands on clear ground`);

        // One cell holds the building; the rest are marked as covered by it.
        const anchor = t.at(4, 4);
        assert.equal(anchor.type, 'residential');
        assert.equal(anchor.anchor, null, 'the anchor does not point at itself');

        for (const [x, y] of cells) {
            if (x === 4 && y === 4) continue;
            assert.deepEqual(t.at(x, y).anchor, { x: 4, y: 4 }, `[${tier}] (${x},${y}) points at the anchor`);
            assert.equal(t.at(x, y).type, 'empty', 'a covered cell carries no state of its own');
            assert.equal(t.isFree(x, y), false, 'but it is not free to build on');
        }

        // anchorOf resolves both kinds — the promise every caller relies on.
        for (const [x, y] of cells) {
            const a = t.anchorOf(x, y);
            assert.deepEqual([a.x, a.y], [4, 4], `[${tier}] anchorOf(${x},${y}) must find the anchor`);
            assert.equal(a.cell, anchor, 'and hand back the one cell that holds the data');
        }
        assert.equal(t.anchorOf(0, 0).cell, t.at(0, 0), 'a plain cell resolves to itself');

        assert.equal(t.place(5, 4, 'housing'), false, 'not even a 1x1 fits on a covered cell');
        assert.equal(t.place(5, 4, 'road'), false);
        assert.equal(t.previewWater(5, 4, 'channel'), null, 'and nothing previews there either');

        // Off the edge is refused exactly as an occupied cell is, and lands
        // nothing at all rather than the part that fits.
        assert.equal(t.place(13 - n, 0, 'housing', tier), false, `[${tier}] a block off the map is refused`);
        assert.equal(t.at(13 - n, 0).type, 'empty', 'and nothing is placed');
        assert.equal(t.place(12 - n, 0, 'housing', tier), true, 'one cell in, it fits');

        // Clearing any cell of it clears every cell of it.
        const [lastX, lastY] = cells[cells.length - 1];
        assert.equal(t.clear(lastX, lastY), true, `[${tier}] clearing a covered cell clears the building`);
        for (const [x, y] of cells) {
            assert.equal(t.at(x, y).type, 'empty');
            assert.equal(t.at(x, y).anchor, null, `(${x},${y}) is released, not merely emptied`);
            assert.equal(t.isFree(x, y), true);
        }
        assert.equal(t.at(4, 4).size, 'medium', 'and the tier goes with the building');
        assert.equal(t.clear(lastX, lastY), false, 'clearing it twice is a no-op');
    }
}

/* ── a 3x3 is refused if any ONE of its nine cells is taken ───────────── */
{
    // At 2x2 every cell of the block is a corner, so "all four are checked" and
    // "the corners are checked" are the same assertion and the difference could
    // never show. A 3x3 has four corners, four edges and a middle — this walks
    // every one of the nine and is the case that would catch a check that only
    // looked at the block's extremes.
    for (let dy = 0; dy < 3; dy++) {
        for (let dx = 0; dx < 3; dx++) {
            const g = build();
            g.place(4 + dx, 4 + dy, 'road');

            assert.equal(
                g.place(4, 4, 'housing', 'large'),
                false,
                `a road at offset (${dx},${dy}) of the block must refuse the 3x3`,
            );

            // And refusing must leave the grid exactly as it was — no partial
            // block, no anchors pointing at a building that was never built.
            assert.equal(g.homes().length, 0, 'nothing was placed');
            assert.ok(
                g.cells.every((c) => c.anchor === null),
                `a refused placement left an anchor behind (offset ${dx},${dy})`,
            );
        }
    }

    // The same nine offsets, but with the cell freed again, must all succeed —
    // otherwise the sweep above could be passing for the wrong reason.
    for (let dy = 0; dy < 3; dy++) {
        for (let dx = 0; dx < 3; dx++) {
            const g = build();
            g.place(4 + dx, 4 + dy, 'road');
            g.clear(4 + dx, 4 + dy);
            assert.equal(g.place(4, 4, 'housing', 'large'), true, `offset (${dx},${dy}) freed again`);
        }
    }
}

/* ── a save from before footprints existed does not eat its neighbours ── */
{
    // Every tier was 1x1 once, and each batch that grows one lands
    // retroactively on saves written before it: a town saved earlier can have
    // anything standing exactly where a bigger building's block now falls. If
    // the block claimed it, that house would vanish from the renderer and be cut
    // off from water and roads for good — an invisible dwelling quietly rotting.
    //
    // Now with a 3x3, which covers eight neighbouring cells rather than three.
    const legacy = [
        { x: 5, y: 5, type: 'residential', building: null, decay: 0, size: 'large' },
        { x: 6, y: 5, type: 'residential', building: null, decay: 0, size: 'small' },
        { x: 6, y: 6, type: 'road', building: null, decay: 0, size: 'medium' },
        { x: 5, y: 4, type: 'water', building: null, decay: 0, size: 'medium' },
        { x: 4, y: 4, type: 'service', building: 'well', decay: 0, size: 'medium' },
    ];

    const g = new Grid({ w: 12, h: 12, tiles: legacy, placeables: P, sizes: SIZES });

    assert.equal(g.at(6, 5).type, 'residential', 'the neighbour keeps standing');
    assert.equal(g.at(6, 5).anchor, null, 'and is not swallowed by the block');
    assert.equal(g.at(6, 6).type, 'road', 'nor is the road');
    assert.equal(g.at(5, 6).anchor?.x, 5, 'the one genuinely empty cell is claimed');

    // Both houses still live: watered from the channel, roaded off the street.
    assert.equal(g.at(5, 5).watered, true, 'the large house reaches the channel');
    assert.equal(g.at(6, 5).roaded, true, 'and the neighbour still finds its road');
    assert.equal(g.homes().length, 2, 'two houses, both counted');

    // Demolishing the large one takes its own cells and nothing else.
    g.clear(5, 5);
    assert.equal(g.at(5, 5).type, 'empty');
    assert.equal(g.at(5, 6).anchor, null, 'its claimed cell is released');
    assert.equal(g.at(6, 5).type, 'residential', 'the neighbour survives the demolition');
    assert.equal(g.homes().length, 1);
}

/* ── a 3x3 is watered/roaded from any cell of its footprint ───────────── */
{
    const g = build();
    g.place(0, 4, 'well');
    for (let x = 1; x <= 5; x++) g.place(x, 4, 'channel');   // the row at y=4
    g.place(2, 1, 'housing', 'large');                        // block (2,1)-(4,3)

    // The channel row runs along the block's SOUTH side, touching (2,4), (3,4)
    // and (4,4) — the middle of that side as well as its corners, and none of
    // them adjacent to the anchor at (2,1). This is dry unless the neighbour
    // walk covers the whole perimeter, three cells to a side.
    assert.equal(g.at(2, 1).watered, true, 'the far side of the footprint reaches the channel');

    assert.equal(g.at(2, 1).roaded, false);
    // Beside (4,3), the corner of the block diagonally opposite the anchor —
    // as far from it as a cell of this footprint gets.
    g.place(5, 3, 'road');
    assert.equal(g.at(2, 1).roaded, true, 'and a road at the far corner still connects it');

    // A road beside the MIDDLE of a side counts too, which is the cell a walk
    // that only checked the block's corners would miss.
    const mid = build();
    mid.place(2, 1, 'housing', 'large');
    mid.place(3, 0, 'road');                 // north side, middle cell
    assert.equal(mid.at(2, 1).roaded, true, 'the middle of a 3-cell side is a side too');
    assert.equal(mid.at(2, 1).rotation, 180, 'and it is the side the door turns to');

    // And it then earns like any served house, off that one road tile.
    g.place(0, 1, 'souk_meat');
    const out = tick(g, { treasury: 0, population: 0, order_level: 100, tick_count: 0 }, K);
    assert.equal(out.stranded, 0);
    assert.equal(out.income, 110, 'one large served home, taxed at 11x the base unit');
    assert.equal(out.capacity, 132);

    // One house, not nine: everything that walks the grid counts the anchor and
    // never the cells it covers.
    assert.equal(g.homes().length, 1, 'a 3x3 house is one house');
    // well 10 + 5 channels 5 + large house 22 + souk 5.
    assert.equal(out.upkeep, 42, 'and is billed once, at its tier');
}

/* ── coverage radiates from the footprint centre, at every tier ───────── */
{
    // Stamping from the anchor corner would sit the circle half a cell off per
    // extra cell of span — a full cell out in both axes by the time a building
    // is 3x3. A tiny base radius so the disc has an edge inside a 12x12 grid;
    // the real watchtower reaches 26 at this tier and would cover everything.
    const tiny = { ...P, watchtower: { ...P.watchtower, radius: 1 } };
    const at = (tier) => {
        const g = new Grid({ w: 12, h: 12, tiles: [], placeables: tiny, sizes: SIZES });
        g.place(4, 4, 'watchtower', tier);
        return { g, s: g.sources('order')[0] };
    };

    // n=1 lands on the cell, n=2 between two cells, n=3 on the middle cell.
    // All three exact — nothing here is ever rounded or truncated.
    assert.deepEqual([at('small').s.cx, at('small').s.cy], [4, 4]);
    assert.deepEqual([at('medium').s.cx, at('medium').s.cy], [4.5, 4.5]);
    assert.deepEqual([at('large').s.cx, at('large').s.cy], [5, 5]);

    const { g, s } = at('large');
    assert.deepEqual([s.x, s.y], [4, 4], 'the anchor stays a real cell, for the flood and the inspector');
    assert.equal(s.radius, 3, '1 x 3.3, rounded');

    // The renderer places the mesh and the coverage ring at x + n/2 in *world*
    // space; sources() reports x + (n-1)/2 in *cell-index* space, which is what
    // _stamp compares against integer cell coordinates. Same point, stated two
    // ways: cell index c spans world [c, c+1], so its centre is c + 0.5.
    assert.equal(s.cx + 0.5, 4 + 3 / 2, 'the two coordinate systems describe one point');

    // Symmetric about the block — the whole reason for centring. Measured as
    // equal distances either side of the centre, not against the grid edges,
    // which are not equidistant from it.
    const mask = g.coverage('order');
    for (const d of [1, 2, 3, 4]) {
        assert.equal(mask[g.idx(5 - d, 5)], mask[g.idx(5 + d, 5)], `equal reach ${d} west and east`);
        assert.equal(mask[g.idx(5, 5 - d)], mask[g.idx(5, 5 + d)], `equal reach ${d} north and south`);
    }
    assert.equal(mask[g.idx(5, 5)], 1, 'the middle of the block is covered');
    assert.equal(mask[g.idx(5, 9)], 0, 'and the disc does have an edge');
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
    assert.equal(wide.sources('tax')[0].radius, 13, '4 x 3.3, rounded');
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
    g.place(1, 1, 'housing', 'large');   // fed, but no road yet — block (1,1)-(3,3)
    g.place(6, 6, 'housing');            // dry and unroaded

    assert.equal(residentsOf(g, g.at(1, 1), K), 0, 'an unroaded house holds nobody, whatever its size says');
    assert.equal(residentsOf(g, g.at(6, 6), K), 0, 'and neither does a dry one');

    g.place(1, 4, 'road');               // clear of the block, on its south side
    assert.equal(residentsOf(g, g.at(1, 1), K), 132, '12 x 11, rounded');
    assert.equal(
        tick(g, { treasury: 0, population: 0, order_level: 100, tick_count: 0 }, K).capacity,
        132,
        'which is exactly the figure capacity is built from — the panel cannot report residents the sim never counted',
    );

    // Rubble holds nobody either, however well served the plot is.
    g.clear(0, 0);
    while (g.at(1, 1).decay < K.ruined_at) advanceDecay(g, K);
    assert.equal(residentsOf(g, g.at(1, 1), K), 0, 'a collapsed house is not a full one');

    assert.equal(residentsOf(g, g.at(1, 4), K), 0, 'and a road is not a house');
    assert.equal(residentsOf(g, g.at(3, 3), K), 0, 'nor is a cell the house merely covers');
}

/* ── the ledger reconciles with the bill the HUD is already showing ───── */
{
    // The whole point of the panel: it is the arithmetic behind the treasury
    // delta, not a second opinion about it. If its upkeep column can disagree
    // with grid.upkeep(), it is worse than showing nothing.
    const g = build();
    g.place(0, 0, 'well');
    for (let x = 1; x <= 5; x++) g.place(x, 0, 'channel');
    g.place(1, 1, 'housing');                 // served and in souk reach
    g.place(1, 2, 'road');
    g.place(3, 1, 'housing');                 // served, but no souk reaches it
    g.place(3, 2, 'road');
    g.place(5, 1, 'housing');                 // fed, no road — not served
    g.place(9, 9, 'housing');                 // dry and alone
    // Reaches (1,1) at distance² 10 and misses (3,1) at 18, against radius 4.
    g.place(0, 4, 'souk_meat');
    g.place(6, 6, 'watchtower');

    const rows = g.ledger(K.ruined_at);
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));

    // One row per distinct thing standing, keyed the way placeableAt resolves —
    // `building ?? type`, so housing comes back as 'residential' and a channel
    // as 'water'.
    assert.deepEqual(
        rows.map((r) => r.key),
        ['road', 'residential', 'water', 'well', 'souk_meat', 'watchtower'],
        'rows come back in catalog order, the order the BUILD panel lists them',
    );

    assert.equal(by.residential.count, 4);
    assert.equal(by.water.count, 5);
    assert.equal(by.road.count, 2);
    assert.equal(by.road.upkeep, 0, 'a road costs nothing to keep, and says so');

    // The column has to sum to the figure the HUD prints.
    const out = tick(g, { treasury: 0, population: 0, order_level: 100, tick_count: 0 }, K);
    assert.equal(
        rows.reduce((n, r) => n + r.upkeep, 0),
        out.upkeep,
        'the ledger column and grid.upkeep() are the same bill',
    );
    assert.equal(out.upkeep, g.upkeep(K.ruined_at));

    // Housing splits three ways, because there are three reasons to earn nothing.
    const homes = by.residential.homes;
    assert.equal(homes.served + homes.unserved + homes.ruined, by.residential.count);
    assert.equal(homes.unserved, 2, 'the roadless one and the dry one');
    assert.equal(homes.served, 2);
    assert.equal(homes.taxed + homes.untaxed, homes.served, 'every served home is one or the other');
    assert.equal(homes.taxed, 1, 'only the house the souk actually reaches pays');
    assert.equal(homes.untaxed, 1, 'and the other is served, connected, and earning nothing');

    // Which is exactly the income the tick counted — the panel prints that
    // figure rather than deriving tax a second time.
    assert.equal(out.income, taxOf(g, g.at(1, 1), K), 'one taxed house, at its tier');

    // Nothing standing, nothing to show.
    assert.deepEqual(build().ledger(K.ruined_at), []);
}

/* ── rubble is counted but not billed, in the ledger as in the bill ───── */
{
    const g = build();
    g.place(4, 4, 'housing');
    while (g.at(4, 4).decay < K.ruined_at) advanceDecay(g, K);

    const [row] = g.ledger(K.ruined_at);
    assert.equal(row.count, 1, 'a ruin is still a tile you have to clear');
    assert.equal(row.upkeep, 0, 'but nobody maintains rubble');
    assert.equal(row.homes.ruined, 1);
    assert.equal(row.homes.served, 0);
    assert.equal(g.upkeep(K.ruined_at), 0, 'which is what the bill says too');
}

/* ── upkeep is one formula, asked two ways ────────────────────────────── */
{
    // The BUILD panel asks "what would this cost me" before anything is placed;
    // the inspector and the ledger ask "what is this costing me". Both have to
    // be the figure the tick charges, so both come off the same multiplier.
    const g = build();

    assert.equal(g.upkeepOf('housing', 'small'), 2);
    assert.equal(g.upkeepOf('housing', 'medium'), 10, '2 x 5');
    assert.equal(g.upkeepOf('housing', 'large'), 22, '2 x 11');
    assert.equal(g.upkeepOf('housing'), 2, 'no tier named means the base unit');
    assert.equal(g.upkeepOf('road'), 0, 'a road is free to keep');
    assert.equal(g.upkeepOf('channel', 'large'), 1, 'a tierless placeable ignores the size');
    assert.equal(g.upkeepOf('demolish'), 0, 'and a tool that is not a placeable bills nothing');

    for (const tier of ['small', 'medium', 'large']) {
        const t = build();
        t.place(2, 2, 'housing', tier);
        assert.equal(
            t.upkeepAt(t.at(2, 2)),
            t.upkeepOf('housing', tier),
            `[${tier}] the quoted bill is the billed bill`,
        );
        assert.equal(t.upkeep(K.ruined_at), t.upkeepOf('housing', tier), 'and the town bill agrees');
        assert.equal(t.upkeepAt(t.at(9, 9)), 0, 'empty ground costs nothing');
    }
}

/* ── a served house outside every souk earns nothing, and can say why ── */
{
    // The reported bug: Water and Road both read "Connected" and the house
    // still earns nothing, because tax needs a souk in reach as well. taxOf is
    // deliberately silent on that last part so the two states stay tellable
    // apart — this pins that split.
    const g = build();
    g.place(0, 0, 'well');
    g.place(1, 0, 'channel');
    g.place(1, 1, 'housing');
    g.place(2, 1, 'road');

    const house = g.at(1, 1);
    assert.equal(house.watered, true);
    assert.equal(house.roaded, true);
    assert.equal(taxOf(g, house, K), 10, 'it would pay, if anything could collect');
    assert.equal(g.coverage('tax')[g.idx(1, 1)], 0, 'but nothing reaches it');
    assert.equal(tick(g, { treasury: 0, population: 0, order_level: 100, tick_count: 0 }, K).income, 0);

    // One stall is the whole fix, and then the two figures agree.
    g.place(3, 1, 'souk_meat');
    assert.equal(g.coverage('tax')[g.idx(1, 1)], 1);
    assert.equal(tick(g, { treasury: 0, population: 0, order_level: 100, tick_count: 0 }, K).income, 10);

    // An unserved or fallen house pays nothing whatever a souk is doing.
    g.place(5, 5, 'housing');
    assert.equal(taxOf(g, g.at(5, 5), K), 0, 'a dry house pays nothing');
    assert.equal(taxOf(g, g.at(2, 1), K), 0, 'and a road is not a house');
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
        g.place(4, 4, 'housing', 'large');   // block (4,4)-(6,6)
        g.place(7, 4, 'road');               // clear of it, on its east side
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
    g.place(4, 5, 'housing', 'large');   // block (4,5)-(6,7)
    g.place(7, 5, 'road');               // clear of it, on its east side

    const rows = g.serialize();
    // Three, not eleven: the large house sends one row, from its anchor.
    // Anything else would look like nine separate houses to the server, to the
    // upkeep bill and to the leaderboard's tile count.
    assert.equal(rows.length, 3, 'only non-empty tiles are sent, and a 3x3 sends one');
    assert.equal(rows.filter((r) => r.type === 'residential').length, 1);
    assert.deepEqual(
        rows.find((r) => r.x === 4 && r.y === 4),
        {
            x: 4, y: 4, type: 'service', connected_to_water: true, connected_to_road: false,
            building: 'well', decay: 0, size: 'medium', level: 1,
        },
    );

    const home = rows.find((r) => r.x === 4 && r.y === 5);
    assert.equal(home.building, null, 'housing carries no building row');
    assert.equal(home.connected_to_road, true);
    assert.equal(home.size, 'large');
    assert.ok(!('rotation' in home), 'rotation is derived on load, not sent');

    // The cells a large building covers are stamped back from the anchor's tier
    // on load — derived exactly like rotation, so a 3x3 survives a save with no
    // new column, no migration and no extra rows.
    const reloaded = new Grid({ w: 12, h: 12, tiles: rows, placeables: P, sizes: SIZES });
    assert.deepEqual(reloaded.at(6, 7).anchor, { x: 4, y: 5 }, 'the far corner comes back covered');
    assert.deepEqual(reloaded.at(5, 6).anchor, { x: 4, y: 5 }, 'and so does the middle');
    assert.equal(reloaded.isFree(5, 5), false, 'and nothing can be built inside it');
    assert.equal(reloaded.at(4, 5).size, 'large');
    assert.deepEqual(reloaded.serialize(), rows, 'and it round-trips to exactly what was sent');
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

/* ── relaxed mode: decay stalls one short of ruin, nothing collapses ──── */
{
    const g = build();
    g.place(5, 5, 'housing');
    const house = g.at(5, 5);

    for (let i = 0; i < 100; i++) {
        const { collapsed } = advanceDecay(g, K, { ruin: false });
        assert.equal(collapsed, 0, `relaxed mode never reports a collapse (tick ${i + 1})`);
    }
    assert.equal(house.decay, K.ruined_at - 1, 'a neglected house stalls one short of ruin');

    // The identical house under the default rules does fall.
    const h = build();
    h.place(5, 5, 'housing');
    for (let i = 0; i < 100; i++) advanceDecay(h, K);
    assert.equal(h.at(5, 5).decay, K.ruined_at, 'default still ruins it');

    // Explicit ruin: true is the default, spelled out.
    const e = build();
    e.place(5, 5, 'housing');
    for (let i = 0; i < 100; i++) advanceDecay(e, K, { ruin: true });
    assert.equal(e.at(5, 5).decay, K.ruined_at, 'ruin: true is the default behaviour');

    // A house parked at the relaxed ceiling is not rubble: water still mends it.
    g.place(4, 4, 'well');
    g.place(4, 5, 'channel');
    assert.equal(house.watered, true);
    advanceDecay(g, K, { ruin: false });
    assert.equal(house.decay, K.ruined_at - 1 - K.repair_per_wet_tick, 'water mends a stalled house');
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

/* ── people with no roof leave, so demolishing cannot dodge the fall ──── */
{
    const g = build();   // every house demolished: nothing left standing
    const fall = { grace_days: 5, min_peak: 12 };
    let s = { treasury: 0, population: 1000, order_level: 100, tick_count: 0 };

    assert.equal(tick(g, s, K).population, 750, 'a quarter of the homeless leave each day');

    let days = 0;
    while (s.population > 0 && days < 30) {
        const next = tick(g, s, K).population;
        assert.ok(next < s.population, `day ${days + 1}: ${s.population} -> ${next} must fall`);
        s = { ...s, population: next };
        days++;
    }
    assert.equal(s.population, 0, `an empty map empties within 30 days, still ${s.population}`);

    let zeroDays = 0;
    for (let d = 1; d <= fall.grace_days; d++) {
        s = { ...s, population: tick(g, s, K).population };
        assert.equal(s.population, 0, 'and never goes negative');
        const step = fallStep(zeroDays, s.population, 1000, fall);
        zeroDays = step.zeroDays;
        assert.equal(step.fallen, d === fall.grace_days, `empty day ${d}`);
    }
}

/* ── the overflow drains to what the remaining roofs hold ─────────────── */
{
    const g = build();
    g.place(5, 5, 'housing');   // one sound house, room 12, dry so not growing
    let s = { treasury: 0, population: 100, order_level: 100, tick_count: 0 };

    assert.equal(tick(g, s, K).population, 78, '100 - ceil(88 x 0.25)');

    for (let d = 0; d < 30 && s.population > 12; d++) {
        const next = tick(g, s, K).population;
        assert.ok(next < s.population && next >= 12, `${s.population} -> ${next}`);
        s = { ...s, population: next };
    }
    assert.equal(s.population, 12, 'it settles at the room there is, not below');
}

/* ── dry houses and ruins are still roofs: decay is exactly as before ─── */
{
    const g = build();
    g.place(1, 1, 'housing');
    g.place(5, 5, 'housing');
    g.place(9, 9, 'housing');
    g.at(9, 9).decay = K.ruined_at;   // room 36, ruin included
    const after = (grid, population) =>
        tick(grid, { treasury: 0, population, order_level: 100, tick_count: 0 }, K).population;

    assert.equal(after(g, 36), 33, 'one per house per day, at exactly the room there is');
    assert.equal(after(g, 30), 27, 'more than the standing houses hold, but the ruin counts');
    assert.equal(after(g, 2), 0, 'floored at zero');

    const big = build();
    big.place(1, 1, 'housing', 'large');
    assert.equal(after(big, 132), 131, 'room is measured in households, not houses');
}

/* ── a healthy town never notices the rule ────────────────────────────── */
{
    const g = build();
    g.place(0, 0, 'well');
    g.place(1, 0, 'channel');
    served(g, 1, 1, 'small');
    let population = 0;
    for (let d = 1; d <= 20; d++) {
        population = tick(g, { treasury: 0, population, order_level: 100, tick_count: 0 }, K).population;
        assert.equal(population, Math.min(d, 12), `day ${d}: one a day, up to the roof count`);
    }
}

/* ── relaxed mode empties too, but still cannot fall ──────────────────── */
{
    const g = build();
    g.place(5, 5, 'housing');
    g.clear(5, 5);
    let population = 200;
    for (let d = 0; d < 30; d++) {
        advanceDecay(g, K, { ruin: false });
        population = tick(g, { treasury: 0, population, order_level: 100, tick_count: 0 }, K).population;
    }
    assert.equal(population, 0);
    assert.equal(emptyAtBoot(0, 200, false, false, { grace_days: 5, min_peak: 12 }), false);
}

/* ── the alert card names the people with no home ─────────────────────── */
{
    const g = build();
    const town = { population: 100, peak: 100, canFall: true, fall: { grace_days: 5, min_peak: 12 } };
    const says = (over = {}) => homelessAlert(g, K, { ...town, ...over })?.message ?? null;

    assert.equal(diagnose(g, K), null, 'no house: the quarter diagnosis has nothing to say');
    assert.match(says(), /^100 people have no home and are leaving\./);
    assert.match(says(), /falls after 5 days without people/);
    assert.doesNotMatch(says({ canFall: false }), /falls/, 'relaxed: leaving, never falling');
    assert.doesNotMatch(says({ population: 11, peak: 11 }), /falls/, 'below min_peak nothing falls');
    assert.equal(says({ population: 0 }), null);

    g.place(5, 5, 'housing');   // dry, and still room for 12
    assert.equal(says(), '88 people have no home and are leaving.');
    g.at(5, 5).decay = K.ruined_at;
    assert.equal(says(), '88 people have no home and are leaving.', 'a ruin is still room');
    assert.equal(says({ population: 13 }), '1 person has no home and is leaving.');
    assert.equal(says({ population: 12 }), null, 'everyone has a roof');
}

/* ── a payload without the share is the old rule, never NaN ───────────── */
{
    const { homeless_leave_share, ...old } = K;
    const out = tick(build(), { treasury: 0, population: 1000, order_level: 100, tick_count: 0 }, old);
    assert.equal(out.population, 1000);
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

/* ── building levels ──────────────────────────────────────────────────── */

// Mirror of config('sultanate.levels').
const LEVELS = {
    1: { cost: 0, households: 1, tax: 1, upkeep: 1, radius: 1, trade: 1, rank: 'hamlet' },
    2: { cost: 0.75, households: 1.5, tax: 1.5, upkeep: 1.5, radius: 1.25, trade: 1.1, rank: 'village' },
    3: { cost: 1, households: 2, tax: 2, upkeep: 2, radius: 1.5, trade: 1.2, rank: 'town' },
};
const leveled = (tiles = []) => new Grid({ w: 12, h: 12, tiles, placeables: P, sizes: SIZES, levels: LEVELS });
const day0 = { treasury: 0, population: 0, order_level: 100, tick_count: 0 };

/** A watered, roaded house of this tier with its anchor on (1,1). */
const home = (g, size = 'small') => {
    g.place(0, 0, 'well');
    g.place(1, 0, 'channel');
    g.place(1, 1, 'housing', size);
    g.place(1 + SIZES[size].footprint, 1, 'road');
    return g.at(1, 1);
};

/* multipliers are size x level; level 1 changes nothing */
{
    for (const size of ['small', 'medium', 'large']) {
        const g = leveled();
        const s = SIZES[size];
        g.place(1, 1, 'housing', size);
        assert.deepEqual(
            g.multipliersOf(g.at(1, 1)),
            { households: s.households, tax: s.households, upkeep: s.upkeep, radius: s.radius, trade: 1 },
            `[${size}] level 1 is the size tier alone`,
        );

        for (const [level, households, tax, upkeep, radius, trade] of [
            [2, 1.5, 1.5, 1.5, 1.25, 1.1],
            [3, 2, 2, 2, 1.5, 1.2],
        ]) {
            assert.equal(g.upgrade(1, 1), true);
            assert.equal(g.levelOf(g.at(1, 1)), level);
            assert.deepEqual(g.multipliersOf(g.at(1, 1)), {
                households: s.households * households,
                tax: s.households * tax,
                upkeep: s.upkeep * upkeep,
                radius: s.radius * radius,
                trade,
            }, `[${size}] level ${level}`);
        }
        assert.equal(g.upgrade(1, 1), false, 'level 3 is the top');
        assert.equal(g.at(1, 1).level, 3);
    }
}

/* levelOf: only for placeables that have levels, clamped to the top */
{
    const tiles = [
        { x: 1, y: 1, type: 'residential', size: 'small', level: 9 },
        { x: 3, y: 3, type: 'service', building: 'well', size: 'medium', level: 3 },
    ];
    const g = leveled(tiles);
    assert.equal(g.levelOf(g.at(1, 1)), 3);
    assert.equal(g.levelOf(g.at(3, 3)), 1, 'a doctored level cannot upgrade a well');
    assert.equal(g.levelOf(g.at(9, 9)), 1);
    assert.equal(g.upgrade(3, 3), false);
    assert.equal(g.upgrade(9, 9), false, 'nothing there');

    // No `levels` option (the hero, the pacing script): everything reads level 1.
    const bare = new Grid({ w: 12, h: 12, tiles, placeables: P, sizes: SIZES });
    assert.equal(bare.levelOf(bare.at(1, 1)), 1);
    assert.equal(bare.upkeepAt(bare.at(1, 1)), 2);
    assert.equal(bare.upgradeCost(bare.at(1, 1)), null);
    assert.equal(bare.upgrade(1, 1), false);
}

/* residents and tax of a small house: 12/18/24 and 10/15/20 */
{
    const g = leveled();
    const cell = home(g);
    g.place(3, 2, 'souk_meat');

    for (const [residents, tax] of [[12, 10], [18, 15], [24, 20]]) {
        assert.equal(residentsOf(g, cell, K), residents);
        assert.equal(taxOf(g, cell, K), tax);
        const out = tick(g, day0, K);
        assert.equal(out.capacity, residents);
        g.upgrade(1, 1);
    }
}

/* upgrade cost: a multiple of the catalog cost at this size */
{
    for (const [tool, size, costs] of [
        ['housing', 'small', [45, 60]],
        ['housing', 'medium', [225, 300]],
        ['souk_dates', 'small', [165, 220]],
        ['souk_dates', 'medium', [825, 1100]],
    ]) {
        const g = leveled();
        g.place(1, 1, tool, size);
        for (const cost of costs) {
            assert.equal(g.upgradeCost(g.at(1, 1)), cost, `${size} ${tool}`);
            g.upgrade(1, 1);
        }
        assert.equal(g.upgradeCost(g.at(1, 1)), null, 'nothing above the top');
    }
    const g = leveled();
    g.place(1, 1, 'road');
    assert.equal(g.upgradeCost(g.at(1, 1)), null);
    assert.equal(g.upgradeCost(g.at(5, 5)), null);
}

/* marginal payback is 11.25 then 15 days on every size tier */
{
    for (const size of ['small', 'medium', 'large']) {
        const g = leveled();
        const cell = home(g, size);
        const net = () => taxOf(g, cell, K) - g.upkeepAt(cell);

        for (const days of [11.25, 15]) {
            const cost = g.upgradeCost(cell);
            const before = net();
            g.upgrade(1, 1);
            assert.equal(cost / (net() - before), days, `[${size}] ${cost} coins for ${net() - before}/day`);
        }
    }
}

/* upgraded buildings are billed once, and the ledger column is the bill */
{
    const g = leveled();
    g.place(1, 1, 'housing', 'medium');
    g.place(5, 5, 'souk_wool');
    g.place(7, 7, 'road');
    g.upgrade(1, 1);
    g.upgrade(1, 1);
    g.upgrade(5, 5);

    assert.equal(g.upkeepAt(g.at(1, 1)), 20, '2 x 5 x 2');
    assert.equal(g.upkeepAt(g.at(5, 5)), 8, '5 x 1.5, rounded');
    assert.equal(g.upkeep(K.ruined_at), 28);
    assert.equal(g.ledger(K.ruined_at).reduce((a, r) => a + r.upkeep, 0), g.upkeep(K.ruined_at));
}

/* a souk reaches further: 4, 5, 6 */
{
    const g = leveled();
    g.place(5, 5, 'souk_meat');
    for (const radius of [4, 5, 6]) {
        assert.equal(g.sources('tax')[0].radius, radius);
        g.upgrade(5, 5);
    }
}

/* the best trade bonus in reach wins; souks never stack */
{
    const g = leveled();
    home(g);
    const income = () => tick(g, day0, K).income;
    const at = () => g.tradeCoverage()[g.idx(1, 1)];

    assert.equal(at(), 0, 'no souk in reach');
    assert.equal(income(), 0);

    g.place(3, 2, 'souk_meat');
    assert.equal(at(), 1);
    assert.equal(income(), 10);

    g.place(2, 3, 'souk_wool');
    assert.equal(income(), 10, 'two plain souks are one bonus');

    g.upgrade(3, 2);
    g.upgrade(2, 3);
    assert.equal(at(), 1.1);
    assert.equal(income(), 11, 'two level 2 souks do not stack');

    g.upgrade(3, 2);
    assert.equal(at(), 1.2);
    assert.equal(income(), 12, 'the best one wins');
}

/* isWorking: what a building has to be doing before it is worth upgrading */
{
    const g = leveled();
    g.place(1, 1, 'housing');
    assert.equal(g.isWorking(1, 1, K.ruined_at), false, 'dry and roadless');
    g.place(2, 1, 'road');
    assert.equal(g.isWorking(1, 1, K.ruined_at), false, 'dry');
    g.place(0, 0, 'well');
    g.place(1, 0, 'channel');
    assert.equal(g.isWorking(1, 1, K.ruined_at), true);
    g.at(1, 1).decay = K.ruined_at;
    assert.equal(g.isWorking(1, 1, K.ruined_at), false, 'rubble');

    g.place(9, 9, 'souk_meat');
    assert.equal(g.isWorking(9, 9, K.ruined_at), false, 'no house in reach');
    g.place(9, 4, 'housing');
    assert.equal(g.isWorking(9, 9, K.ruined_at), false, 'five cells away, reach is four');
    g.place(9, 5, 'housing');
    assert.equal(g.isWorking(9, 9, K.ruined_at), true, 'a house counts whether or not it is served');
    g.at(9, 5).decay = K.ruined_at;
    assert.equal(g.isWorking(9, 9, K.ruined_at), false, 'a ruin is not a house');

    assert.equal(g.isWorking(0, 0, K.ruined_at), false);
    assert.equal(g.isWorking(5, 8, K.ruined_at), false);
}

/* level survives a save round-trip, and a demolished plot forgets it */
{
    const g = leveled();
    g.place(6, 6, 'housing', 'medium');
    g.upgrade(6, 6);
    g.upgrade(6, 6);

    const rows = JSON.parse(JSON.stringify(g.serialize()));
    assert.equal(rows.find((r) => r.x === 6 && r.y === 6).level, 3, 'serialize carries level to the server');

    const reloaded = leveled(rows);
    assert.equal(reloaded.levelOf(reloaded.at(6, 6)), 3);
    assert.deepEqual(reloaded.serialize(), rows);

    reloaded.clear(6, 6);
    assert.equal(reloaded.at(6, 6).level, 1);
    reloaded.place(6, 6, 'housing');
    assert.equal(reloaded.at(6, 6).level, 1);

    const old = leveled([{ x: 1, y: 1, type: 'residential', size: 'small' }]);
    assert.equal(old.at(1, 1).level, 1, 'a tile saved before levels');
}

/* a 2x2 upgrades from any cell it covers */
{
    const g = leveled();
    g.place(4, 4, 'housing', 'medium');
    assert.equal(g.upgrade(5, 5), true);
    assert.equal(g.at(4, 4).level, 2);
    assert.equal(g.at(5, 5).level, 1, 'the covered cell holds nothing');
    assert.equal(g.serialize().length, 1);
    g.clear(5, 5);
    assert.equal(g.at(4, 4).level, 1);
}

/* previewUpgrade: what the next level buys, without buying it */
{
    const g = leveled();
    home(g);
    assert.deepEqual(previewUpgrade(g, 1, 1, K), { residents: 6, tax: 5, reach: 0 }, 'no souk: quoted at 1x');

    g.place(3, 2, 'souk_meat');
    g.upgrade(3, 2);
    g.upgrade(3, 2);
    assert.deepEqual(previewUpgrade(g, 1, 1, K), { residents: 6, tax: 6, reach: 0 }, '18 - 12 at a 1.2 souk');
    assert.equal(g.at(1, 1).level, 1);
    assert.equal(previewUpgrade(g, 3, 2, K), null, 'top level');
    assert.equal(previewUpgrade(g, 0, 0, K), null, 'a well');
    assert.equal(previewUpgrade(g, 9, 9, K), null, 'empty ground');

    // A souk that would take in a second house, five cells away.
    const s = leveled();
    home(s);
    s.place(6, 1, 'souk_meat');
    assert.equal(tick(s, day0, K).income, 0, 'five away, reach is four');
    assert.deepEqual(previewUpgrade(s, 6, 1, K), { residents: 0, tax: 11, reach: 1 });
    assert.equal(s.at(6, 1).level, 1, 'and it is put back');
    assert.equal(s.sources('tax')[0].radius, 4);
}

/* an upgraded house has room for its extra people, so none of them are homeless */
{
    const g = leveled();
    home(g);
    g.upgrade(1, 1);
    g.upgrade(1, 1);

    // Level 1 holds 12. Were households blind to level, half of these would be
    // "homeless" and the town would drain.
    assert.equal(tick(g, { ...day0, population: 24 }, K).population, 24);
}

/* ── the town-wide cap on daily arrivals ──────────────────────────────── */
{
    const table = [[0, 29], [100, 19], [300, 15]];
    const total = (days, population, goods, b) => {
        let n = 0;
        for (let d = days.from; d < days.from + days.count; d++) n += arrivalsOn(d, population, table, goods, b);
        return n;
    };

    // Whole people a day, adding up to the band's figure over any ten days.
    for (let from = 0; from < 200; from++) {
        assert.equal(total({ from, count: 10 }, 0), 29, `ten days from ${from}`);
    }
    assert.equal(arrivalsOn(0, 0, table), 2);

    for (const [population, per10] of [[0, 29], [99, 29], [100, 19], [299, 19], [300, 15], [5000, 15]]) {
        assert.equal(total({ from: 7, count: 10 }, population), per10, `band at ${population}`);
    }

    assert.equal(total({ from: 0, count: 100 }, 0, [99, 99, 99], 0.15), 420, 'trade goods raise the cap: floor(100 x 2.9 x 1.45)');
    assert.equal(total({ from: 0, count: 100 }, 0, [1], 0.15), 305, 'a good in reach of one home: 29 + 0.15 x 10');
}

/* ── a served town grows by the cap, not by its house count ───────────── */
{
    const CAPPED = { ...K, arrivals: [[0, 29]] };
    const street = (n) => {
        const g = build();
        g.place(0, 0, 'well');
        for (let x = 1; x <= 11; x++) g.place(x, 0, 'channel');
        for (let x = 1; x <= n; x++) {
            g.place(x, 1, 'housing');
            g.place(x, 2, 'road');
        }
        return g;
    };
    const run = (g, k, days, population = 0, peak) => {
        let s = { treasury: 0, population, order_level: 100, tick_count: 0 };
        for (let d = 0; d < days; d++) s = tick(g, { ...s, peak }, k);
        return s.population;
    };

    assert.equal(run(street(8), CAPPED, 10), 29, 'eight houses, held to the cap');
    assert.equal(run(street(8), K, 10), 80, 'no arrivals key: one a day per house, as before');

    // Three souks over five houses: the cap rises with the goods in reach.
    const goods = street(5);
    goods.place(2, 3, 'souk_meat');
    goods.place(3, 3, 'souk_wool');
    goods.place(4, 3, 'souk_dates');
    assert.equal(run(goods, CAPPED, 10), 42, 'floor(10 x 2.9 x 1.45)');

    // The capacity ceiling still binds below the cap: one house, room 12.
    assert.equal(run(street(1), CAPPED, 20), 12);

    // Mixed town, net rise: eight served less three dry is +5, held to the cap,
    // never turned into a decline.
    const mixed = street(8);
    for (const x of [1, 3, 5]) mixed.place(x, 8, 'housing');
    assert.equal(run(mixed, K, 1, 40), 45);
    assert.equal(run(mixed, CAPPED, 1, 40), 42);

    // Net decline: exactly what it was before the cap.
    const dying = street(1);
    for (const x of [1, 3, 5]) dying.place(x, 8, 'housing');
    assert.equal(run(dying, K, 1, 30), 28);
    assert.equal(run(dying, CAPPED, 1, 30), 28);

    // The cap holds back only growth above the peak: a town that lost people
    // regrows at one a house a day.
    assert.equal(run(street(8), CAPPED, 1, 20, 90), 28, 'below the peak');
    assert.equal(run(street(8), CAPPED, 1, 20, 25), 25, 'up to the peak, no further that day');
    assert.equal(run(street(8), CAPPED, 1, 20, 20), 22, 'above the peak');

    // A house no souk reaches never slows the town.
    const unsouked = street(5);
    unsouked.place(2, 3, 'souk_meat');
    unsouked.place(3, 3, 'souk_wool');
    unsouked.place(4, 3, 'souk_dates');
    unsouked.place(10, 1, 'housing');
    unsouked.place(10, 2, 'road');
    assert(!Object.values(unsouked.coverageByCategory()).some((m) => m[unsouked.idx(10, 1)]));
    assert.equal(run(unsouked, CAPPED, 10), 42);

    // Each band brings its own rate.
    const banded = { ...K, arrivals: [[0, 29], [40, 11]] };
    assert.equal(run(street(8), banded, 10, 50), 61, 'the second band, not the first');
}

/* ── the daily loss follows how full the town was at its best ─────────── */
{
    const dry = (houses) => {
        const g = build();
        for (let i = 0; i < houses; i++) g.place(i % 12, Math.floor(i / 12), 'housing'); // room for 12 each
        return g;
    };
    const after = (g, population, peak) => tick(g, { ...day0, population, peak }, K).population;
    const daysToEmpty = (g, population, peak) => {
        let days = 0;
        for (; population > 0 && days < 500; days++) population = after(g, population, peak);
        assert.equal(population, 0, 'a town without service still empties');
        return days;
    };

    // A town that once filled its houses drains as it did before the peak counted.
    for (const houses of [3, 10, 84]) {
        const room = 12 * houses;
        assert.equal(daysToEmpty(dry(houses), room, room), 12, `${room} people, full`);
        assert.equal(daysToEmpty(dry(houses), room), 12, `${room} people, no peak given`);
    }

    // Four times the houses it ever filled: it still drains from its peak as fast.
    const overbuilt = dry(40); // room 480
    assert(Math.abs(daysToEmpty(overbuilt, 120, 120) - 12) <= 1);
    assert.equal(after(overbuilt, 120, 120), 110, 'a quarter of 40 houses');
    assert.equal(after(overbuilt, 60, 120), 50, 'the loss does not shrink as people leave');
    assert.equal(after(overbuilt, 120), 80, 'no peak given: one a house');
    assert.equal(after(overbuilt, 240, 120), 220, 'never judged below the people there now');
}

/* ── a damaged house: housed, untaxed until mended ───────────────────── */
{
    const g = build();
    served(g, 2, 2, 'small');
    g.place(5, 2, 'souk_dates');
    g.place(2, 1, 'channel');
    g.place(2, 0, 'well');
    const house = g.at(2, 2);
    const stats = { tick_count: 0, treasury: 0, population: 12, order_level: 100 };

    assert.equal(taxOf(g, house, K), 10);
    house.decay = 1;
    assert.equal(taxOf(g, house, K), 0, 'damaged pays nothing');
    assert.equal(residentsOf(g, house, K), 12, 'but still houses its people');
    assert.equal(tick(g, stats, K).income, 0);
    const { homes } = g.ledger(K.ruined_at).find((r) => r.homes);
    assert.deepEqual([homes.served, homes.damaged, homes.taxed, homes.untaxed], [1, 1, 0, 0]);

    house.decay = K.repair_per_wet_tick;
    assert.deepEqual(advanceDecay(g, K), { collapsed: 0, mended: 1 });
    assert.equal(taxOf(g, house, K), 10, 'mended pays again');
    assert.deepEqual(advanceDecay(g, K), { collapsed: 0, mended: 0 });

    // An event slows newcomers by `eventFactor`, and never slows regrowth.
    const capped = { ...K, arrivals: [[0, 29]] };
    const tenDays = (eventFactor, peak) => {
        const town = build(); // eight houses on one channel: room 96
        town.place(0, 0, 'well');
        for (let x = 1; x <= 11; x++) town.place(x, 0, 'channel');
        for (let x = 1; x <= 8; x++) {
            town.place(x, 1, 'housing');
            town.place(x, 2, 'road');
        }
        let s = { tick_count: 0, treasury: 0, population: 0, order_level: 100 };
        for (let i = 0; i < 10; i++) s = tick(town, { ...s, eventFactor, peak }, capped);
        return s.population;
    };
    assert.equal(tenDays(1, 0), 29);
    assert.equal(tenDays(0.5, 0), 14, 'half as many after a strike');
    assert.equal(tenDays(0.5, 96), 80, 'regrowth up to the peak is not slowed');
}

console.log('grid + tick self-check passed');
