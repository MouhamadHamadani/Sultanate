/**
 * The day/night clock: today's look at noon, a dim night, no jumps. Run with:
 *   node tests/js/sky.test.mjs
 */
import assert from 'node:assert/strict';
import { skyAt } from '../../resources/js/game/sky.js';

assert.deepEqual(skyAt(0, 6), skyAt(6, 6));
const day = skyAt(0, 6);
assert.deepEqual([day.sunPower, day.hemiPower, day.fog, day.sky[0]], [1.7, 1.5, 0xd9cfb4, '#a9c8dd'], 'day is today’s look');
const night = skyAt(4.2, 6);
assert.deepEqual([night.sunPower, night.hemiPower], [0.7, 0.85], 'night is dim, not black');

const samples = Array.from({ length: 600 }, (_, i) => skyAt((i * 6) / 600, 6));
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
samples.forEach((s, i) => {
    const next = samples[(i + 1) % samples.length];
    assert.ok(Math.abs(next.sunPower - s.sunPower) < 0.1, `sun jumps at ${i}`);
    channels(next.sky[0]).forEach((c, k) => assert.ok(Math.abs(c - channels(s.sky[0])[k]) < 12, `sky jumps at ${i}`));
});
const dark = samples.filter((s) => s.sunPower <= 0.9).length / samples.length;
assert.ok(dark > 0.28 && dark < 0.4, `night is about a third, was ${dark}`);

console.log('sky: all checks passed');
