/**
 * Supply: which souks a producer reaches by road. Run with:
 *   node tests/js/supply.test.mjs
 */
import assert from 'node:assert/strict';
import { Grid } from '../../resources/js/game/grid.js';

// Trimmed mirror of config/sultanate.php.
const souk = (category) => ({
    tile: 'service', building: `souk_${category}`, radius: 4, role: 'tax', category,
    cost: 220, upkeep: 5, sizes: true, faces: true, levels: true,
});
const producer = (building, supplies, extra = {}) => ({
    tile: 'service', building, radius: null, role: 'supply', supplies, feeds: 3, cost: 250, upkeep: 4, ...extra,
});

const P = {
    road: { tile: 'road', building: null, radius: null, role: null, cost: 10, upkeep: 0 },
    housing: { tile: 'residential', building: null, radius: null, role: null, cost: 60, upkeep: 2, sizes: true, faces: true, levels: true },
    souk_dates: souk('dates'),
    souk_fish: souk('fish'),
    date_grove: producer('date_grove', 'dates'),
    livestock_farm: producer('livestock_farm', 'meat'),
    fishing_dock: producer('fishing_dock', 'fish', { needs_river: true }),
};

const SIZES = {
    small: { households: 1, cost: 1, upkeep: 1, radius: 1, footprint: 1 },
    large: { households: 11, cost: 11, upkeep: 11, radius: 3.3, footprint: 3 },
};
const LEVELS = {
    1: { households: 1, tax: 1, upkeep: 1, radius: 1, trade: 1 },
    3: { households: 2, tax: 2, upkeep: 2, radius: 1.5, trade: 1.2 },
};

const build = (more = {}) => new Grid({ w: 20, h: 12, placeables: P, sizes: SIZES, levels: LEVELS, ...more });
const put = (g, tool, x, y, size) => assert.equal(g.place(x, y, tool, size), true, `${tool} at ${x},${y}`);
const street = (g, y, from, to) => {
    for (let x = from; x <= to; x++) put(g, 'road', x, y);
};
const fedAt = (g, xs, y) => xs.filter((x) => g.isFed(x, y));
const feedingAt = (g, x, y) => g.feeding.get(g.idx(x, y)) ?? 0;

/* ── an unbroken road feeds; a gap starves; re-laying it feeds again ───── */
{
    const g = build();
    put(g, 'date_grove', 0, 1);
    put(g, 'souk_dates', 6, 1);
    assert.equal(g.isFed(6, 1), false, 'no road at all feeds nothing');
    assert.equal(g.feeding.size, 0);

    street(g, 2, 0, 6);
    assert.equal(g.isFed(6, 1), true);
    assert.equal(feedingAt(g, 0, 1), 1);

    g.clear(3, 2);
    assert.equal(g.isFed(6, 1), false, 'one missing road tile starves it');
    assert.equal(feedingAt(g, 0, 1), 0);

    put(g, 'road', 3, 2);
    assert.equal(g.isFed(6, 1), true);
}

/* ── standing side by side is not a road ──────────────────────────────── */
{
    const g = build();
    put(g, 'date_grove', 0, 0);
    put(g, 'souk_dates', 1, 0);
    assert.equal(g.isFed(1, 0), false);
}

/* ── two road networks do not share ───────────────────────────────────── */
{
    const g = build();
    put(g, 'date_grove', 0, 1);
    street(g, 2, 0, 3);
    put(g, 'souk_dates', 10, 1);
    street(g, 2, 9, 12);
    assert.equal(g.isFed(10, 1), false);

    put(g, 'date_grove', 12, 1);
    assert.equal(g.isFed(10, 1), true);
    assert.equal(feedingAt(g, 0, 1), 0);
    assert.equal(feedingAt(g, 12, 1), 1);
}

/* ── one producer feeds the three nearest by road ─────────────────────── */
{
    const g = build();
    // The grove is at the far end, so nearest is the opposite of grid order.
    put(g, 'date_grove', 12, 1);
    for (const x of [2, 4, 6, 8]) put(g, 'souk_dates', x, 1);
    street(g, 2, 2, 12);

    assert.deepEqual(fedAt(g, [2, 4, 6, 8], 1), [4, 6, 8]);
    assert.equal(feedingAt(g, 12, 1), 3);

    // A second grove takes the one left over, and two more.
    put(g, 'date_grove', 0, 1);
    street(g, 2, 0, 1);
    put(g, 'souk_dates', 10, 1);
    put(g, 'souk_dates', 11, 1);
    assert.deepEqual(fedAt(g, [2, 4, 6, 8, 10, 11], 1), [2, 4, 6, 8, 10, 11], 'two groves feed six');
    assert.equal(feedingAt(g, 0, 1) + feedingAt(g, 12, 1), 6);

    put(g, 'souk_dates', 5, 3);
    put(g, 'road', 5, 4);
    put(g, 'road', 4, 4);
    put(g, 'road', 4, 3);
    assert.equal([2, 4, 6, 8, 10, 11].filter((x) => g.isFed(x, 1)).length + Number(g.isFed(5, 3)), 6, 'and no seventh');
}

/* ── equal distances go to the lower cell, so the answer never flickers ── */
{
    const g = build();
    put(g, 'date_grove', 5, 1);
    for (const x of [3, 4, 6, 7]) put(g, 'souk_dates', x, 1);
    street(g, 2, 3, 7);
    assert.deepEqual(fedAt(g, [3, 4, 6, 7], 1), [3, 4, 6]);
}

/* ── a producer of another good feeds nothing ─────────────────────────── */
{
    const g = build();
    put(g, 'livestock_farm', 0, 1);
    put(g, 'souk_dates', 4, 1);
    street(g, 2, 0, 4);
    assert.equal(g.isFed(4, 1), false);
    assert.equal(g.feeding.size, 0);
}

/* ── any side of a large souk will do, and every cell of it answers ───── */
{
    const g = build();
    put(g, 'date_grove', 0, 6);
    put(g, 'souk_dates', 4, 2, 'large'); // (4,2)-(6,4)
    street(g, 6, 1, 7);
    for (let y = 2; y <= 5; y++) put(g, 'road', 7, y); // touches the east side only
    assert.equal(g.isFed(4, 2), true);
    assert.equal(g.isFed(6, 4), true);
    assert.equal(g.isFed(0, 6), false, 'a producer is not a souk');
}

/* ── one side of a large souk can touch two separate roads ────────────── */
{
    const g = build();
    put(g, 'souk_dates', 4, 2, 'large'); // (4,2)-(6,4)
    put(g, 'road', 4, 5);                // a stub under the west end
    put(g, 'road', 6, 5);                // the live road under the east end
    street(g, 5, 7, 10);
    put(g, 'date_grove', 10, 4);
    assert.equal(g.isFed(4, 2), true);
}

/* ── the best supplied souk in reach sets the rate ────────────────────── */
{
    const g = build();
    put(g, 'souk_dates', 2, 1);
    put(g, 'housing', 4, 1);
    put(g, 'souk_dates', 6, 1);
    g.at(6, 1).level = 3;
    g.recompute();
    const at = (share) => g.tradeCoverage(share)[g.idx(4, 1)];

    assert.equal(at(), 1.2, 'by default supply changes nothing');
    assert.equal(at(0.5), 0.6, 'both starved: half the better bonus');

    put(g, 'date_grove', 0, 1);
    street(g, 2, 0, 2);
    assert.equal(g.isFed(2, 1), true);
    assert.equal(g.isFed(6, 1), false);
    assert.equal(at(0.5), 1, 'a fed level 1 beats a starved level 3');
    assert.equal(g.tradeCoverage(0.5)[g.idx(19, 11)], 0, 'no souk in reach is still 0');
}

/* ── a dock stands on the river bank and nowhere else ─────────────────── */
{
    // River down x = 5, a hill at (0,0).
    const terrain = Array.from({ length: 12 * 20 }, (_, i) => (i % 20 === 5 ? 'r' : i === 0 ? 'h' : '.')).join('');
    const g = build({ world: { terrain, block: 20, owned: [0], bought: 0, priceStep: 1, riverReach: 9, origin: [0, 0] } });

    assert.equal(g.refusalReason(8, 3, 'fishing_dock'), 'not on the river');
    assert.equal(g.canPlace(8, 3, 'fishing_dock'), false);
    assert.equal(g.place(8, 3, 'fishing_dock'), false);
    assert.equal(g.refusalReason(5, 3, 'fishing_dock'), 'river', 'the ground itself comes first');
    assert.equal(g.refusalReason(0, 0, 'fishing_dock'), 'hill');
    assert.equal(g.refusalReason(8, 3, 'date_grove'), null);

    assert.equal(g.refusalReason(6, 3, 'fishing_dock'), null);
    assert.equal(g.canPlace(6, 3, 'fishing_dock'), true);
    put(g, 'fishing_dock', 6, 3);
    assert.equal(g.canPlace(6, 3, 'fishing_dock'), false, 'occupied');
    assert.equal(g.canPlace(8, 3, 'demolish'), false, 'not a placeable');

    put(g, 'souk_fish', 9, 3);
    street(g, 4, 6, 9);
    assert.equal(g.isFed(9, 3), true);

    const open = build();
    assert.equal(open.canPlace(6, 3, 'fishing_dock'), false, 'an open grid has no river');
    assert.equal(open.refusalReason(6, 3, 'fishing_dock'), 'not on the river');
}

/* ── supply is derived, never saved ───────────────────────────────────── */
{
    const g = build();
    put(g, 'date_grove', 0, 1);
    put(g, 'souk_dates', 2, 1);
    street(g, 2, 0, 2);
    const rows = g.serialize();
    const keys = ['x', 'y', 'type', 'connected_to_water', 'connected_to_road', 'building', 'decay', 'size', 'level'];
    for (const row of rows) assert.deepEqual(Object.keys(row), keys);

    assert.equal(build({ tiles: rows }).isFed(2, 1), true, 'and comes back on load');
}

console.log('supply self-check passed');
