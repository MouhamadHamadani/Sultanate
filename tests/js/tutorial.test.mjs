/**
 * The practice town's steps, judged from what stands.
 * Run with:
 *   node tests/js/tutorial.test.mjs
 */
import assert from 'node:assert/strict';
import { Grid } from '../../resources/js/game/grid.js';
import { tutorialProgress } from '../../resources/js/game/tutorial.js';

// Trimmed mirror of config/sultanate.php.
const P = {
    road: { tile: 'road', building: null, radius: null, role: null, cost: 10, upkeep: 0 },
    housing: { tile: 'residential', building: null, radius: null, role: null, cost: 60, upkeep: 2, sizes: true },
    channel: { tile: 'water', building: null, radius: null, role: null, cost: 25, upkeep: 1 },
    well: { tile: 'service', building: 'well', radius: 9, role: 'water', cost: 350, upkeep: 10 },
    souk_dates: { tile: 'service', building: 'souk_dates', radius: 5, role: 'tax', category: 'dates', cost: 220, upkeep: 5, sizes: true },
    date_grove: { tile: 'service', building: 'date_grove', radius: null, role: 'supply', supplies: 'dates', feeds: 3, cost: 250, upkeep: 4 },
    watchtower: { tile: 'service', building: 'watchtower', radius: 6, role: 'order', cost: 180, upkeep: 6, sizes: true },
};
const SIZES = { small: { households: 1, cost: 1, upkeep: 1, radius: 1, footprint: 1 } };
const STEPS = [
    ['road', 'roads', 3], ['well', 'wells', 1], ['channel', 'channels', 3], ['homes', 'homes', 2],
    ['souk', 'taxed', 1], ['supply', 'fed', 1], ['watch', 'watched', 2],
].map(([id, kind, target]) => ({ id, kind, target, title: id, hint: `${id} hint` }));

const g = new Grid({ w: 14, h: 14, placeables: P, sizes: SIZES });
const put = (tool, x, y) => assert.equal(g.place(x, y, tool, 'small'), true, `${tool} at ${x},${y}`);
const done = () => tutorialProgress(g, STEPS).filter((s) => s.done).map((s) => s.id);

assert.deepEqual(done(), [], 'nothing stands, nothing is done');
assert.equal(tutorialProgress(g, STEPS)[0].hint, 'road hint');

for (let x = 2; x <= 9; x++) put('road', x, 5);
assert.deepEqual(done(), ['road']);

// A channel with no well is dry and counts for nothing.
for (let x = 3; x <= 6; x++) put('channel', x, 3);
assert.deepEqual(done(), ['road']);

put('well', 2, 3);
assert.deepEqual(done(), ['road', 'well', 'channel']);

// Water on one side (the channel above), road on the other (below).
put('housing', 4, 4);
assert.deepEqual(done(), ['road', 'well', 'channel'], 'one house of two');
put('housing', 5, 4);
assert.deepEqual(done(), ['road', 'well', 'channel', 'homes']);

put('souk_dates', 8, 4);
assert.deepEqual(done(), ['road', 'well', 'channel', 'homes', 'souk']);

put('date_grove', 9, 6);
assert.deepEqual(done(), ['road', 'well', 'channel', 'homes', 'souk', 'supply']);

put('watchtower', 7, 4);
assert.deepEqual(done(), STEPS.map((s) => s.id), 'all seven');

// A step unticks when what it counted is gone.
g.clear(2, 3);
assert.deepEqual(done(), ['road', 'supply'], 'no well: dry channels, unserved houses');

console.log('tutorial: all assertions passed');
