/**
 * Events: when robbers and sandstorms come, who is exposed, what a strike takes,
 * boarding up and the slowing of newcomers. Run with:
 *   node tests/js/events.test.mjs
 */
import assert from 'node:assert/strict';
import { Grid } from '../../resources/js/game/grid.js';
import { eventAt, nextEvent, lastEvent, exposed } from '../../resources/js/game/events.js';

// Trimmed mirror of config/sultanate.php.
const P = {
    road: { tile: 'road', building: null, radius: null, role: null, cost: 10, upkeep: 0 },
    housing: { tile: 'residential', building: null, radius: null, role: null, cost: 60, upkeep: 2, sizes: true, levels: true },
    watchtower: { tile: 'service', building: 'watchtower', radius: 8, role: 'order', protects: 'robbers', cost: 480, upkeep: 24 },
    garden: { tile: 'service', building: 'garden', radius: 2, role: 'order', protects: 'sandstorm', cost: 45, upkeep: 2 },
};
const SIZES = {
    small: { households: 1, cost: 1, upkeep: 1, radius: 1, footprint: 1 },
    medium: { households: 5, cost: 5, upkeep: 5, radius: 2.2, footprint: 2 },
};
const LEVELS = { 2: { households: 1.5, tax: 1.5, upkeep: 1.5, radius: 1, trade: 1, cost: 0.75 } };
const E = {
    rank: 'village', calm_days: 30, every_days: 30, spread_days: 9, warning_days: 3,
    board_share: 0.25, loot_days: 3, wreck_one_in: 5, damage: 140, slow_days: 5, slow_max: 0.5,
};

const build = () => new Grid({ w: 30, h: 12, placeables: P, sizes: SIZES, levels: LEVELS });
const put = (g, tool, x, y, size) => assert.equal(g.place(x, y, tool, size), true, `${tool} at ${x},${y}`);
const at = (list) => list.map((h) => [h.x, h.y]);
const rob = { n: 0, day: 30, kind: 'robbers' };
const storm = { n: 0, day: 30, kind: 'sandstorm' };

// The schedule: fixed by the town and the number, 30 days apart, taking turns.
for (let n = 0; n < 20; n++) {
    const e = eventAt(7, n, 30, E);
    assert.ok(e.day >= 30 + 30 * n && e.day <= 39 + 30 * n, `event ${n} on day ${e.day}`);
    assert.deepEqual(eventAt(7, n, 30, E), e);
    assert.notEqual(e.kind, eventAt(7, n + 1, 30, E).kind);
}
assert.notEqual(eventAt(7, 0, 30, E).kind, eventAt(8, 0, 30, E).kind);
assert.ok(new Set(Array.from({ length: 50 }, (_, id) => eventAt(id, 0, 30, E).day)).size >= 5);

const first = eventAt(7, 0, 30, E);
assert.equal(nextEvent(7, null, 10, E), null);
assert.equal(nextEvent(7, 30, first.day - 1, E).day, first.day);
assert.equal(nextEvent(7, 30, first.day, E).n, 1);
assert.ok(nextEvent(7, 5030, 5000, E).day >= 5030, 'an old town gets its 30 days too');
assert.equal(lastEvent(7, 30, first.day - 1, E), null);
assert.equal(lastEvent(7, 30, first.day, E).n, 0);

// Exposure: watchtowers against robbers, gardens against sand.
{
    const g = build();
    put(g, 'housing', 2, 1);
    put(g, 'housing', 20, 1);
    put(g, 'watchtower', 3, 1);
    assert.deepEqual(at(exposed(g, rob, 240)), [[20, 1]]);
    assert.equal(exposed(g, storm, 240).length, 2, 'a tower shelters nothing from sand');
    put(g, 'garden', 1, 1);
    assert.deepEqual(at(exposed(g, storm, 240)), [[20, 1]]);
    assert.deepEqual(exposed(g, storm, 240, 30), [], 'boarded up for this storm');
    assert.equal(exposed(g, { ...storm, day: 60 }, 240, 30).length, 1, 'not for the next');
    assert.equal(exposed(g, rob, 240, 30).length, 1, 'boards stop no robber');
    g.at(20, 1).decay = 240;
    assert.deepEqual(exposed(g, rob, 240), [], 'rubble is not exposed');
}

// Research that widens watchtowers helps.
{
    const g = build();
    put(g, 'watchtower', 0, 1);
    put(g, 'housing', 10, 1);
    assert.equal(exposed(g, rob, 240).length, 1);
    g.setEffects({ radius: { watchtower: 2 }, upkeep: {}, feeds: 0, tax: 0, residents: 0, arrivals: 0 });
    assert.equal(exposed(g, rob, 240).length, 0);
}

console.log('events: all checks passed');
