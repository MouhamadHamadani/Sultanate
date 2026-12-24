/**
 * The day/night clock: one cycle per game day from midnight, the hour it shows,
 * and resuming it after a reload. Run with:
 *   node tests/js/sky.test.mjs
 */
import assert from 'node:assert/strict';
import { skyAt, clockAt, resumeAt } from '../../resources/js/game/sky.js';

const at = (hour, options) => skyAt(hour / 24, options);
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const light = (hex) => channels(hex).reduce((a, b) => a + b);

// One day is one cycle: the next midnight looks like this one.
assert.deepEqual(skyAt(0), skyAt(1));
assert.deepEqual(skyAt(40.25), skyAt(0.25));

const noon = at(12);
assert.deepEqual([noon.sunPower, noon.hemiPower, noon.fog, noon.sky[0]], [1.7, 1.5, 0xd9cfb4, '#a9c8dd'], 'noon is today’s look');
const night = at(0);
assert.deepEqual([noon.skyLight, noon.groundLight], [0xcfe2ef, 0xb2a07c], 'noon keeps the daylight colours');
for (const tint of [night.skyLight, night.groundLight]) {
    assert.ok((tint & 255) > (tint >> 16) + 20, 'night light is blue, not brown');
}
assert.deepEqual([night.sunPower, night.hemiPower], [0.3, 0.42], 'night is dark');
const soft = at(0, { soft: true });
assert.deepEqual([soft.sunPower, soft.hemiPower], [0.7, 0.85], 'at the fastest speed the night is lighter');

for (const h of [20, 22, 0, 2, 5]) assert.equal(at(h).lamps, 1, `lamps are lit at ${h}:00`);
for (const h of [8, 12, 17]) assert.equal(at(h).lamps, 0, `lamps are out at ${h}:00`);

const samples = Array.from({ length: 960 }, (_, i) => skyAt(i / 960));
samples.forEach((s, i) => {
    const next = samples[(i + 1) % samples.length];
    assert.ok(Math.abs(next.sunPower - s.sunPower) < 0.1, `sun jumps at ${i}`);
    assert.ok(Math.abs(next.lamps - s.lamps) < 0.1, `lamps jump at ${i}`);
    channels(next.sky[0]).forEach((c, k) => assert.ok(Math.abs(c - channels(s.sky[0])[k]) < 12, `sky jumps at ${i}`));
});

// The sun never whips round or drops all at once: at most this much in an hour.
for (let q = 0; q < 96; q++) {
    const [a, b] = [skyAt(q / 96), skyAt((q + 1) / 96)];
    assert.ok(Math.abs(b.azimuth - a.azimuth) * 4 < 0.15, `sun swings at ${q / 4}h`);
    assert.ok(Math.abs(b.height - a.height) * 4 < 10, `sun drops at ${q / 4}h`);
}

// Sand in the air does not turn night into day.
assert.equal(at(12, { haze: true }).sky[0], '#c2a87e');
assert.ok(light(at(0, { haze: true }).sky[0]) < light(at(12, { haze: true }).sky[0]) / 2, 'hazy night stays dark');

// The clock, in steps of ten game minutes.
assert.deepEqual([0, 0.5, 0.9999, 1, 39.75].map(clockAt), ['00:00', '12:00', '23:50', '00:00', '18:00']);
assert.deepEqual([9, 10, 399].map((minute) => clockAt((minute + 0.5) / 1440)), ['00:00', '00:10', '06:30']);

// A reload keeps the time of the same day; anything else starts at midnight.
assert.equal(resumeAt({ day: 7, at: 30000 }, 7, 40000), 30000);
for (const stored of [{ day: 6, at: 30000 }, { day: 7, at: 40000 }, { day: 7, at: -1 }, { day: 7, at: 'x' }, null, 5]) {
    assert.equal(resumeAt(stored, 7, 40000), 0, `starts at midnight for ${JSON.stringify(stored)}`);
}

console.log('sky: all checks passed');
