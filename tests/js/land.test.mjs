/**
 * Self-check for the land a town stands on: terrain, owned blocks and river
 * water. Run with:  node tests/js/land.test.mjs
 */
import assert from 'node:assert/strict';
import { Grid } from '../../resources/js/game/grid.js';
import { createPurchase } from '../../resources/js/game/land.js';
import { createSaver } from '../../resources/js/game/save.js';
import { describe, describeCell } from '../../resources/js/game/buildings.js';
import { advanceDecay } from '../../resources/js/game/tick.js';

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

/* ── a purchase: set aside here, taken by the server ──────────────────── */
{
    const purchase = createPurchase();
    const stats = { treasury: 5000 };

    assert.equal(purchase.waiting(), false);
    assert.deepEqual(purchase.fields(stats), {}, 'nothing to add to a save');
    assert.equal(purchase.settle(stats, { owned: [1], asked: [1] }), null);

    assert.equal(purchase.reserve(stats, 1, 6000), false, 'the treasury is short');
    assert.equal(stats.treasury, 5000);
    assert.equal(purchase.waiting(), false);

    assert.equal(purchase.reserve(stats, 1, 2000), true);
    assert.equal(stats.treasury, 3000, 'the price leaves at once');
    assert.equal(purchase.waiting(), true);
    assert.deepEqual(purchase.fields(stats), { treasury: 5000, buy: [1] }, 'posted from before the price');

    assert.equal(purchase.reserve(stats, 2, 2000), false, 'one at a time');
    assert.equal(stats.treasury, 3000);

    // The days go on while it waits, and the posted figure follows them.
    stats.treasury += 40;
    assert.deepEqual(purchase.fields(stats), { treasury: 5040, buy: [1] });

    // Replies to saves sent before the click say nothing about it.
    for (const land of [{ owned: START, asked: [] }, { owned: START, asked: [2] }]) {
        assert.deepEqual(purchase.settle(stats, land), { id: 1, result: 'waiting' });
    }
    assert.equal(stats.treasury, 3040);

    assert.deepEqual(purchase.settle(stats, { owned: [1, ...START], asked: [1] }), { id: 1, result: 'granted' });
    assert.equal(stats.treasury, 3040, 'already paid');
    assert.equal(purchase.waiting(), false);
    assert.deepEqual(purchase.fields(stats), {});

    purchase.reserve(stats, 2, 3000);
    assert.deepEqual(purchase.settle(stats, { owned: START, asked: [2] }), { id: 2, result: 'refused' });
    assert.equal(stats.treasury, 3040, 'the price comes back');
    assert.equal(purchase.waiting(), false);
    assert.equal(purchase.settle(stats, { owned: START, asked: [2] }), null, 'and only once');

    // A reply with no land at all is from a server that takes no price for any:
    // waiting on it would post saves back to back until a reload.
    for (const land of [null, undefined]) {
        purchase.reserve(stats, 2, 3000);
        assert.deepEqual(purchase.settle(stats, land), { id: 2, result: 'refused' }, `land: ${land}`);
        assert.equal(stats.treasury, 3040);
        assert.equal(purchase.waiting(), false);
    }
}

/* ── a click while a save is on the wire still gets its own save soon ──── */
{
    globalThis.document = { querySelector: () => ({ content: 'csrf' }) };
    globalThis.addEventListener = () => {};

    const sent = [];
    const answer = [];
    globalThis.fetch = (url, { body }) => {
        sent.push(JSON.parse(body));
        const { buy = [] } = sent.at(-1);

        return new Promise((resolve) => answer.push(() => resolve({
            ok: true, status: 200, json: async () => ({ land: { owned: [...START, ...buy], asked: buy } }),
        })));
    };

    const purchase = createPurchase();
    const stats = { treasury: 5000 };
    let result = null;
    const saver = createSaver({
        url: '/save',
        version: 0,
        intervalMs: 1e9,
        payload: () => ({ ...stats, ...purchase.fields(stats) }),
        // As main.js: the saver is still busy inside onStatus, so the next
        // flush has to be queued behind it.
        onStatus: ({ reply }) => {
            result = purchase.settle(stats, reply.land)?.result;
            if (result === 'waiting') {
                saver.touch();
                queueMicrotask(saver.flush);
            }
        },
    });

    saver.touch();
    const first = saver.flush();
    purchase.reserve(stats, 1, 2000);
    saver.touch();
    saver.flush(); // no-op: the first is in flight

    answer.shift()();
    await first;
    await Promise.resolve();
    assert.equal(sent.length, 2, 'sent without waiting for the next interval');
    assert.deepEqual(sent[1].buy, [1]);

    answer.shift()();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(result, 'granted');
    assert.equal(sent.length, 2);
    saver.stop();
}

/* ── a town moved onto a map looks and rots as it did ─────────────────── */
{
    const K = { decay_per_dry_tick: 10, repair_per_wet_tick: 20, ruined_at: 240 };
    const house = (x, y, more = {}) => ({ x, y, type: 'residential', size: 'small', ...more });
    const tiles = [
        // dry houses all over the old grid, its corners included
        ...range(0, 23).map((x) => house(x, 3)),
        house(0, 0), house(23, 19), house(5, 7, { size: 'medium' }),
        house(9, 7, { decay: 100 }), house(11, 7, { decay: 240 }),
        { x: 4, y: 12, type: 'service', building: 'well' },
        { x: 5, y: 12, type: 'water' }, { x: 6, y: 12, type: 'water' },
        { x: 5, y: 13, type: 'road' }, house(6, 11),
    ];
    const [ox, oy] = [13, 15];
    const before = new Grid({ w: 24, h: 20, tiles, placeables: P, sizes: SIZES });
    const after = new Grid({
        w: 50,
        h: 50,
        tiles: tiles.map((t) => ({ ...t, x: t.x + ox, y: t.y + oy })),
        placeables: P,
        sizes: SIZES,
        world: { ...worldOf(50, 50), origin: [ox, oy] },
    });

    // Without a world, a cell draws from its own coordinates, as it always has.
    assert.deepEqual(describeCell(before, 7, 3, K.ruined_at), describe('housing', { x: 7, y: 3, watered: false }));

    const same = (day) => {
        for (let y = 0; y < before.h; y++) {
            for (let x = 0; x < before.w; x++) {
                const at = `${x},${y} on day ${day}`;
                assert.equal(after.at(x + ox, y + oy).decay, before.at(x, y).decay, `decay at ${at}`);
                assert.deepEqual(
                    describeCell(after, x + ox, y + oy, K.ruined_at),
                    describeCell(before, x, y, K.ruined_at),
                    `shape at ${at}`,
                );
            }
        }
    };
    same(0);
    for (let day = 1; day <= 20; day++) {
        advanceDecay(before, K);
        advanceDecay(after, K);
        same(day);
    }
}

/* ── land left of or above the old square has negative coordinates there ── */
{
    const K = { decay_per_dry_tick: 10, repair_per_wet_tick: 20, ruined_at: 240 };
    const cells = [[0, 0], [1, 0], [0, 1], [12, 14], [49, 0], [0, 49]];
    const g = new Grid({
        w: 50,
        h: 50,
        tiles: cells.map(([x, y]) => ({ x, y, type: 'residential', size: 'small' })),
        placeables: P,
        sizes: SIZES,
        world: { ...worldOf(50, 50), origin: [13, 15] },
    });

    for (const [x, y] of cells) {
        const shape = describeCell(g, x, y, K.ruined_at);
        assert.ok(shape.length > 0, `a house at ${x},${y}`);
        for (const p of shape) {
            for (const [key, v] of Object.entries(p)) {
                if (key !== 't') assert.ok(Number.isFinite(v), `${key} at ${x},${y}`);
            }
        }
        assert.deepEqual(shape, describe('housing', { x: x - 13, y: y - 15, watered: false }));
    }

    advanceDecay(g, K);
    for (const [x, y] of cells) {
        const rate = g.at(x, y).decay;
        assert.ok(Number.isInteger(rate) && rate >= 5 && rate <= 15, `rate ${rate} at ${x},${y}`);
    }
}

console.log('land checks passed');
