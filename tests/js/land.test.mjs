/**
 * Self-check for the land a town stands on: terrain, owned blocks and river
 * water. Run with:  node tests/js/land.test.mjs
 */
import assert from 'node:assert/strict';
import { Grid } from '../../resources/js/game/grid.js';

const P = {
    road: { tile: 'road', building: null, radius: null, role: null, cost: 10, upkeep: 0 },
    housing: { tile: 'residential', building: null, radius: null, role: null, cost: 60, upkeep: 2, sizes: true },
    channel: { tile: 'water', building: null, radius: null, role: null, cost: 25, upkeep: 1 },
    well: { tile: 'service', building: 'well', radius: 9, role: 'water', cost: 350, upkeep: 10 },
};

const SIZES = {
    small: { households: 1, cost: 1, upkeep: 1, radius: 1, footprint: 1 },
    medium: { households: 5, cost: 5, upkeep: 5, radius: 2.2, footprint: 2 },
};

// A new town's starting square on the 50x50 map, 5 blocks a side.
const START = [6, 7, 8, 11, 12, 13, 16, 17, 18];

/** The boot JSON's `world`: `river` and `hills` are lists of [x, y]. */
const worldOf = (w, h, { river = [], hills = [], owned = START, bought = 0 } = {}) => {
    const terrain = Array(w * h).fill('.');
    for (const [x, y] of river) terrain[y * w + x] = 'r';
    for (const [x, y] of hills) terrain[y * w + x] = 'h';

    return { terrain: terrain.join(''), block: 10, owned, bought, priceStep: 2000, riverReach: 9 };
};

const town = (opts, placeables = P) => new Grid({
    w: 50, h: 50, placeables, sizes: SIZES, world: worldOf(50, 50, opts),
});

/** A river down x = 10, the west edge of the starting square. */
const riverside = (placeables = P) => town({ river: Array.from({ length: 50 }, (_, y) => [10, y]) }, placeables);

const channels = (g, y, from, to) => {
    for (let x = from; x <= to; x++) assert.equal(g.place(x, y, 'channel'), true, `channel at ${x},${y}`);
};

/** The x of every wet cell in [from, to] on row y. */
const wetRow = (g, y, from, to) => {
    const out = [];
    for (let x = from; x <= to; x++) if (g.wet[g.idx(x, y)]) out.push(x);
    return out;
};

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/* ── nothing is built on the river, a hill or land not owned ──────────── */
{
    const g = town({ river: [[12, 12]], hills: [[14, 14]] });

    assert.equal(g.terrainAt(12, 12), 'r');
    assert.equal(g.terrainAt(14, 14), 'h');
    assert.equal(g.terrainAt(15, 15), '.');
    assert.equal(g.blockAt(15, 15), 6);
    assert.equal(g.blockAt(49, 49), 24);
    assert.equal(g.owns(15, 15), true);
    assert.equal(g.owns(5, 5), false);
    assert.equal(g.owns(-1, 15), false, 'off the map is nobody’s land, not the row above');

    for (const [x, y, why] of [[12, 12, 'river'], [14, 14, 'hill'], [5, 5, 'not your land']]) {
        assert.equal(g.blockedReason(x, y), why);
        assert.equal(g.isOpen(x, y), false);
        assert.equal(g.isFree(x, y), false);
        assert.equal(g.isOccupied(x, y), false, 'blocked is not the same as built on');
        assert.equal(g.place(x, y, 'road'), false, why);
        assert.equal(g.at(x, y).type, 'empty');
        assert.equal(g.previewWater(x, y, 'channel'), null, why);
    }
    assert.equal(g.blockedReason(15, 15), null);

    // A 2x2 with one corner over the line is refused as a whole.
    assert.equal(g.place(39, 20, 'housing', 'medium'), false, 'over the edge of the owned land');
    assert.equal(g.place(11, 11, 'housing', 'medium'), false, 'over the river');
    assert.equal(g.place(13, 13, 'housing', 'medium'), false, 'over a hill');
    assert.deepEqual(g.serialize(), [], 'and no part of it landed');

    assert.equal(g.place(38, 20, 'housing', 'medium'), true);
    for (const [x, y] of [[38, 20], [39, 20], [38, 21], [39, 21]]) {
        assert.equal(g.isOccupied(x, y), true, 'the building covers the whole block');
        assert.equal(g.isFree(x, y), false);
        assert.equal(g.blockedReason(x, y), null);
    }
}

/* ── without a world the grid is open, as before ──────────────────────── */
{
    const g = new Grid({ w: 12, h: 12, placeables: P, sizes: SIZES });

    assert.equal(g.terrainAt(0, 0), '.');
    assert.equal(g.owns(11, 11), true);
    assert.equal(g.isOpen(0, 0), true);
    assert.equal(g.isOpen(12, 0), false);
    assert.equal(g.isFree(0, 0), true);
    assert.equal(g.blockedReason(0, 0), null);
    assert.deepEqual(g.buyable(), []);
    assert.equal(g.buy(1), false);
    assert.equal(g.place(0, 0, 'housing', 'medium'), true);
}

/* ── the river waters the channels beside it, riverReach cells out ────── */
{
    const g = riverside();
    channels(g, 20, 11, 20);

    assert.deepEqual(wetRow(g, 20, 11, 20), range(11, 19), 'nine cells from the bank, not the tenth');

    g.place(14, 21, 'housing');
    assert.equal(g.at(14, 21).watered, true, 'no well needed');

    g.place(11, 30, 'housing');
    assert.equal(g.at(11, 30).watered, false, 'the river does not water a house by itself');
    assert.equal(g.wet[g.idx(10, 30)], 0, 'and the river is not a wet tile');
}

/* ── the water preview shows a river-fed channel ──────────────────────── */
{
    const g = riverside();

    assert.equal(g.previewWater(11, 20, 'channel')[g.idx(11, 20)], 1);
    assert.equal(g.previewWater(15, 20, 'channel')[g.idx(15, 20)], 0, 'not one away from the bank');
    assert.equal(g.at(11, 20).type, 'empty', 'and nothing was placed');
}

/* ── two sources on one run: every cell within reach of either ────────── */
{
    const short = { ...P, well: { ...P.well, radius: 5 } };

    // The second well is mid-run, where the first has almost no reach left. Both
    // ways round, because the grid scan meets the upper well first.
    for (const [first, second] of [[19, 21], [21, 19]]) {
        const g = town({}, short);
        g.place(11, first, 'well');
        channels(g, 20, 11, 22);
        g.place(15, second, 'well');

        assert.deepEqual(wetRow(g, 20, 11, 22), range(11, 19), 'the second well carries the run on');
    }

    // River and a short well: the river reaches further.
    const near = riverside(short);
    channels(near, 20, 11, 22);
    near.place(12, 19, 'well');
    assert.deepEqual(wetRow(near, 20, 11, 22), range(11, 19));

    // River and a long well: the well reaches further.
    const far = riverside();
    channels(far, 20, 11, 30);
    far.place(18, 19, 'well');
    assert.deepEqual(wetRow(far, 20, 11, 30), range(11, 26));
}

/* ── buying land, block by block ──────────────────────────────────────── */
{
    const world = worldOf(50, 50);
    const g = new Grid({ w: 50, h: 50, placeables: P, sizes: SIZES, world });

    assert.deepEqual(g.buyable(), [1, 2, 3, 5, 9, 10, 14, 15, 19, 21, 22, 23], 'edges only, no corners');
    assert.equal(g.landPrice(), 2000);

    for (const id of [0, 24, 6, -1, 25, '1', 1.5]) assert.equal(g.buy(id), false, `buy ${id}`);
    assert.equal(g.world.bought, 0);

    assert.equal(g.place(5, 15, 'housing'), false);
    assert.equal(g.buy(5), true);
    assert.equal(g.owns(5, 15), true);
    assert.equal(g.place(5, 15, 'housing'), true, 'the bought land takes a building');
    assert.equal(g.buy(5), false, 'and cannot be bought twice');

    assert.equal(g.world.bought, 1);
    assert.equal(g.landPrice(), 4000);
    assert.ok(g.buyable().includes(0), 'the new block opens its own neighbours');
    assert.deepEqual(world.owned, START, 'the boot JSON is left as it arrived');

    // Block 4 ends a row; block 5 starts the next and does not share an edge.
    assert.deepEqual(town({ owned: [4] }).buyable(), [3, 9]);
}

console.log('land checks passed');
