/**
 * Events: when robbers and sandstorms come, who is exposed, what a strike takes,
 * boarding up and the slowing of newcomers. Run with:
 *   node tests/js/events.test.mjs
 */
import assert from 'node:assert/strict';
import { Grid } from '../../resources/js/game/grid.js';
import {
    eventAt, nextEvent, lastEvent, exposed, boardPrice, boardUp, forecast, strike, slowFactor, warningLines,
} from '../../resources/js/game/events.js';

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
const K = { tax_per_watered_home: 10, residents_per_home: 12, ruined_at: 240 };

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

const row = (n) => { const g = build(); for (let i = 0; i < n; i++) put(g, 'housing', i * 2, 1); return g; };
const decays = (g) => g.homes().map((h) => h.decay);
const opts = { townId: 7, K, E };

// Boarding: a quarter of each house's price, paid once.
{
    const g = row(10);
    assert.equal(boardPrice(g, exposed(g, storm, 240), E), 150);
    const stats = { treasury: 200 };
    assert.equal(boardUp(stats, 150, 30, null), 30);
    assert.equal(stats.treasury, 50);
    assert.equal(boardUp(stats, 150, 30, 30), 30);
    assert.equal(stats.treasury, 50, 'a second click costs nothing');
    assert.equal(boardUp({ treasury: 10 }, 150, 60, 30), 30, 'too dear');
}

// Robbers take three days' tax from each and wreck one in five, rounded up.
{
    const g = row(10);
    const f = forecast(g, rob, { ...opts, treasury: 10000 });
    assert.equal(f.stolen, 300);
    assert.equal(f.wrecked.length, 2);
    assert.equal(forecast(g, rob, { ...opts, treasury: 100 }).stolen, 100);
    assert.equal(forecast(g, rob, { ...opts, treasury: -50 }).stolen, 0);
    assert.deepEqual(decays(g), Array(10).fill(0), 'a forecast touches nothing');
    assert.deepEqual(strike(g, rob, opts).wrecked, f.wrecked, 'the same houses every time');
    assert.equal(decays(g).filter((d) => d === 240).length, 2);
    assert.equal(decays(g).filter((d) => d === 0).length, 8);
    const sets = new Set(Array.from({ length: 11 }, (_, d) => JSON.stringify(forecast(row(10), { ...rob, day: 30 + d }, opts).wrecked)));
    assert.ok(sets.size > 1, 'another day, other houses');
}

// Loot grows with size and level.
{
    const g = build();
    put(g, 'housing', 0, 1, 'medium');
    put(g, 'housing', 4, 1);
    g.at(4, 1).level = 2;
    assert.equal(forecast(g, rob, opts).stolen, 150 + 45);
}

// A sandstorm damages every exposed house and wrecks one in five.
{
    const g = row(10);
    const hit = strike(g, storm, opts);
    assert.deepEqual([hit.wrecked.length, hit.damaged, hit.stolen], [2, 8, 0]);
    assert.equal(decays(g).filter((d) => d === 140).length, 8);
}

// The last standing house is never wrecked, and damage never collapses one.
{
    const g = row(1);
    g.at(0, 1).decay = 200;
    assert.deepEqual(strike(g, storm, opts).wrecked, []);
    assert.equal(g.at(0, 1).decay, 239);
    assert.equal(forecast(row(2), rob, opts).wrecked.length, 1);
    assert.equal(forecast(row(6), rob, opts).wrecked.length, 2);
}

// Newcomers slow for 5 days, by the share still exposed.
{
    const mine = (kind) => (eventAt(7, 0, 30, E).kind === kind ? 7 : 8);
    const run = (g, kind, more = {}, offset = 0) => {
        const townId = mine(kind);
        const day = eventAt(townId, 0, 30, E).day;
        return slowFactor(g, { townId, from: 30, tickCount: day - 1 + offset, harm: true, K, E, ...more });
    };
    const g = row(2);
    assert.equal(run(g, 'sandstorm'), 0.5);
    assert.equal(run(g, 'sandstorm', {}, -1), 1, 'not before it strikes');
    assert.equal(run(g, 'sandstorm', {}, 4), 0.5);
    assert.equal(run(g, 'sandstorm', {}, 5), 1);
    assert.equal(run(g, 'robbers'), 1, 'in survival robbers only take and wreck');
    assert.equal(run(g, 'robbers', { harm: false }), 0.5, 'in relaxed both kinds slow');
    assert.equal(run(g, 'sandstorm', { boardedFor: eventAt(mine('sandstorm'), 0, 30, E).day }), 1);
    put(g, 'garden', 4, 1); // reaches (2,1), not (0,1)
    assert.equal(run(g, 'sandstorm'), 0.75, 'one of two sheltered');
}

// The card says what a strike costs, the lost tax included.
{
    const coming = { houses: [1, 2, 3, 4, 5, 6], wrecked: [1, 2], stolen: 420 };
    assert.deepEqual(warningLines({ kind: 'sandstorm' }, coming, true), [
        'Houses unprotected: 6', 'Houses that would be damaged: 4', 'Damaged houses pay no tax until they mend',
        'Houses that would be wrecked: 2', 'Newcomers will slow',
    ]);
    assert.deepEqual(warningLines({ kind: 'robbers' }, coming, true), [
        'Houses unprotected: 6', 'Coins they would take: 420', 'Houses that would be wrecked: 2',
    ]);
    assert.deepEqual(warningLines({ kind: 'sandstorm' }, coming, false), ['Houses unprotected: 6', 'Newcomers will slow']);
    assert.deepEqual(warningLines({ kind: 'robbers' }, coming, false), ['Houses unprotected: 6', 'Newcomers will slow']);
}

console.log('events: all checks passed');
