/**
 * Supply: which souks a producer reaches by road, and what an unfed one costs.
 * Run with:
 *   node tests/js/supply.test.mjs
 */
import assert from 'node:assert/strict';
import { Grid } from '../../resources/js/game/grid.js';
import {
    tick, supplyShare, previewUpgrade, arrivalsOn, graceLeft, supplyRow, supplyNotice, trimRows, FAULT,
} from '../../resources/js/game/tick.js';
import { newRuleAtBoot } from '../../resources/js/game/progression.js';
import { describeCell, PALETTE } from '../../resources/js/game/buildings.js';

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
    channel: { tile: 'water', building: null, radius: null, role: null, cost: 25, upkeep: 1 },
    well: { tile: 'service', building: 'well', radius: 9, role: 'water', cost: 350, upkeep: 10 },
    souk_meat: souk('meat'),
    souk_wool: souk('wool'),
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
    2: { households: 1.5, tax: 1.5, upkeep: 1.5, radius: 1.25, trade: 1.4, cost: 1.5 },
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

/* ── and only on a river the town owns ────────────────────────────────── */
{
    // River down x = 10, the first column of block 1. The town owns block 0.
    const terrain = Array.from({ length: 12 * 20 }, (_, i) => (i % 20 === 10 ? 'r' : '.')).join('');
    const g = build({ world: { terrain, block: 10, owned: [0], bought: 0, priceStep: 1, riverReach: 9, origin: [0, 0] } });

    assert.equal(g.refusalReason(9, 3, 'fishing_dock'), 'river not yours');
    assert.equal(g.canPlace(9, 3, 'fishing_dock'), false);
    assert.equal(g.refusalReason(8, 3, 'fishing_dock'), 'not on the river');

    assert.equal(g.buy(1), true);
    assert.equal(g.refusalReason(9, 3, 'fishing_dock'), null);
    put(g, 'fishing_dock', 9, 3);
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

/* ── money: an unfed souk collects half ───────────────────────────────── */

const K = {
    tax_per_watered_home: 10,
    residents_per_home: 12,
    order_penalty_per_uncovered: 2,
    order_floor_for_growth: 40,
    growth_per_tick: 1,
    decline_per_tick: 1,
    ruined_at: 240,
    growth_bonus_per_category: 0.15,
    unsupplied_tax_share: 0.5,
    max_growth_goods: 3,
};
const stats = (more = {}) => ({ treasury: 0, population: 12, order_level: 100, tick_count: 0, ...more });

// One served house at (3,1) and a date souk on its road; `fed` adds the grove.
const market = (fed = false) => {
    const g = build();
    put(g, 'well', 0, 0);
    for (let x = 1; x <= 3; x++) put(g, 'channel', x, 0);
    put(g, 'housing', 3, 1);
    street(g, 2, 0, 8);
    put(g, 'souk_dates', 5, 1);
    if (fed) put(g, 'date_grove', 8, 1);
    return g;
};
const income = (g, more) => tick(g, stats(more), K).income;

{
    assert.equal(income(market(false)), 5);
    assert.equal(income(market(true)), 10);

    assert.equal(supplyShare(K, { tick_count: 0 }), 0.5, 'no day named: the rule applies now');
    assert.equal(supplyShare({}, { tick_count: 0 }), 1, 'no constant: nothing is taken');

    assert.equal(income(market(), { tick_count: 99, supplyFrom: 100 }), 10, 'the last day of grace');
    assert.equal(income(market(), { tick_count: 100, supplyFrom: 100 }), 5, 'the day the rule starts');

    // A town migrated on day 40 collects in full for exactly 100 ticks.
    let s = stats({ tick_count: 40, supplyFrom: 140 });
    let full = 0;
    const g = market();
    for (let i = 0; i < 130; i++) {
        const day = tick(g, s, K);
        full += day.income === 10;
        s = { ...s, tick_count: day.tick_count };
    }
    assert.equal(full, 100);
}

/* ── the upgrade preview prices what the next tick will ───────────────── */
for (const [x, y, during, after] of [[3, 1, 5, 3], [5, 1, 4, 2]]) { // the house, then the souk
    for (const [tickCount, gain] of [[99, during], [100, after]]) {
        const day = { tick_count: tickCount, supplyFrom: 100 };
        const g = market();
        const before = income(g, day);
        assert.equal(previewUpgrade(g, x, y, K, stats(day)).tax, gain);
        assert.equal(g.upgrade(x, y), true);
        assert.equal(income(g, day) - before, gain);
    }
}

/* ── growth counts at most three goods ────────────────────────────────── */
{
    const ten = (goods, most) => Array.from({ length: 10 }, (_, d) => arrivalsOn(d, 0, [[0, 29]], goods, 0.15, most))
        .reduce((a, b) => a + b);
    assert.equal(ten([1, 5, 4, 9], 3), ten([9, 5, 4]), 'the three largest');
    assert.ok(ten([1, 5, 4, 9]) > ten([9, 5, 4]));

    const town = (goods) => {
        const g = build();
        put(g, 'well', 0, 0);
        for (let x = 1; x <= 3; x++) {
            put(g, 'channel', x, 0);
            put(g, 'housing', x, 1);
        }
        street(g, 2, 0, 8);
        goods.forEach((good, i) => put(g, `souk_${good}`, 2 + i, 3));
        return g;
    };
    const grown = (goods, more = {}) => {
        const g = town(goods);
        let population = 0;
        for (let day = 0; day < 10; day++) {
            population = tick(g, stats({ population, tick_count: day }), { ...K, ...more }).population;
        }
        return population;
    };
    const three = ['meat', 'wool', 'dates'];
    const four = [...three, 'fish'];

    // Per house: three homes at 1.45 grow by 4 a day, at 1.6 they would grow by 5.
    const firstDay = (goods) => tick(town(goods), stats({ population: 0 }), K).population;
    assert.equal(firstDay(three), 4);
    assert.equal(firstDay(four), 4);

    // And the town-wide cap on newcomers takes three goods, not four.
    const capped = { arrivals: [[0, 10]] };
    assert.equal(grown(four, capped), grown(three, capped));
    assert.ok(grown(four, { ...capped, max_growth_goods: 4 }) > grown(three, capped), 'the case can tell them apart');
}

/* ── what the player is told ──────────────────────────────────────────── */
{
    const named = {
        ...P,
        date_grove: { ...P.date_grove, label: 'Date grove' },
        fishing_dock: { ...P.fishing_dock, label: 'Fishing dock' },
    };
    const g = build({ placeables: named });
    put(g, 'date_grove', 0, 2);
    put(g, 'souk_dates', 4, 0, 'large');
    put(g, 'housing', 9, 1);

    const none = 'No supplies — needs a date grove with room, joined by road';
    assert.deepEqual(supplyRow(g, 4, 0, 0), ['Supply', none]);
    assert.deepEqual(supplyRow(g, 4, 0, 7), ['Supply', `${none} (full tax for 7 days)`]);
    assert.deepEqual(supplyRow(g, 4, 0, 1), ['Supply', `${none} (full tax for 1 day)`]);
    assert.deepEqual(supplyRow(g, 0, 2, 0), ['Feeding', '0 of 3 souks']);
    assert.equal(supplyRow(g, 9, 1, 0), null, 'a house has no supply row');
    assert.equal(supplyRow(g, 15, 9, 0), null, 'nor has empty ground');

    street(g, 3, 0, 6);
    assert.deepEqual(supplyRow(g, 4, 0, 7), ['Supply', 'Supplied']);
    assert.deepEqual(supplyRow(g, 6, 2, 0), ['Supply', 'Supplied'], 'any cell of a large souk');
    assert.deepEqual(supplyRow(g, 0, 2, 0), ['Feeding', '1 of 3 souks']);

    // Rust is for what needs fixing now.
    assert.equal(FAULT.test(none), true);
    assert.equal(FAULT.test(`${none} (full tax for 7 days)`), false);
    assert.equal(FAULT.test('Supplied'), false);
    assert.equal(FAULT.test('Not connected'), true);

    // A grove that is joined but already full: the same words are still true.
    const full = build({ placeables: named });
    put(full, 'date_grove', 0, 1);
    street(full, 2, 0, 8);
    for (const x of [2, 4, 6, 8]) put(full, 'souk_dates', x, 1);
    assert.deepEqual(supplyRow(full, 6, 1, 0), ['Supply', 'Supplied']);
    assert.deepEqual(supplyRow(full, 8, 1, 0), ['Supply', none]);
}

/* ── a souk or producer panel drops its empty rows ────────────────────── */
{
    const rows = (...values) => values.map((v, i) => [`k${i}`, v]);
    const wide = ['Supply', 'Supplied', 'col-span-2'];

    assert.deepEqual(trimRows([wide, ...rows('a', '—', 'b')]), [wide, ['k0', 'a'], ['k2', 'b']]);
    // An odd one out would sit beside a blank hairline cell, so it takes the row.
    assert.deepEqual(trimRows([wide, ...rows('a', '—', 'b', 'c')]),
        [wide, ['k0', 'a'], ['k2', 'b'], ['k3', 'c', 'col-span-2']]);
}

/* ── the grace notice, and the first opening under the rule ───────────── */
{
    assert.equal(graceLeft({ tick_count: 348, supplyFrom: 448 }), 100);
    assert.equal(graceLeft({ tick_count: 448, supplyFrom: 448 }), 0);
    assert.equal(graceLeft({ tick_count: 500, supplyFrom: 448 }), 0);
    assert.equal(graceLeft({ tick_count: 500 }), 0, 'a town with no grace');

    assert.equal(supplyNotice(100, 0.5), 'Souks with no producer joined by road will collect half tax in 100 days.');
    assert.equal(supplyNotice(1, 0.5), 'Souks with no producer joined by road will collect half tax in 1 day.');
    assert.equal(supplyNotice(3, 0.25), 'Souks with no producer joined by road will collect 25% tax in 3 days.');
    assert.equal(supplyNotice(0, 0.5), '');
    assert.equal(supplyNotice(100, 1), '', 'the rule switched off');

    assert.equal(newRuleAtBoot(348, 448, 100, 2), true);
    assert.equal(newRuleAtBoot(349, 448, 100, 2), false, 'only the first opening');
    assert.equal(newRuleAtBoot(348, 448, 100, 0), false, 'no souk, nothing to say');
    assert.equal(newRuleAtBoot(0, undefined, 100, 2), false, 'founded after the rule');
}

/* ── an unfed souk is drawn dull once it is collecting short ──────────── */
{
    const g = build();
    put(g, 'date_grove', 0, 1);
    put(g, 'souk_dates', 4, 1);
    const dull = (starves) => describeCell(g, 4, 1, 240, starves).some((p) => p.color === PALETTE.dull);

    assert.equal(dull(true), true);
    assert.equal(dull(false), false, 'not during the grace');
    assert.equal(dull(undefined), false, 'nor for a caller that says nothing, as the hero scene');
    assert.ok(!describeCell(g, 0, 1, 240, true).some((p) => p.color === PALETTE.dull), 'only souks');

    street(g, 2, 0, 4);
    assert.equal(dull(true), false, 'joined by road');
    g.clear(2, 2);
    assert.equal(dull(true), true, 'and starved again');
}

/* ── "no souk" and "a souk paying nothing" are different previews ─────── */
{
    const K0 = { ...K, unsupplied_tax_share: 0 };
    const g = build();
    put(g, 'housing', 0, 0);
    const alone = previewUpgrade(g, 0, 0, K0, stats()).tax;
    assert.ok(alone > 0, 'no souk in reach quotes the house at 1x');

    put(g, 'souk_dates', 1, 0);
    assert.equal(previewUpgrade(g, 0, 0, K0, stats()).tax, 0, 'an unfed souk at share 0 pays nothing');
}

console.log('supply self-check passed');
