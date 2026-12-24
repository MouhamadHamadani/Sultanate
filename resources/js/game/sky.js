/**
 * The day/night clock: the light and sky at a point in the cycle, for the look
 * only. Pure; Scene#setSky applies it.
 */

// sky: the backdrop's gradient, top to ground. sun: azimuth round the town's
// centre and height above it. Day is the look the town had before the cycle.
const DAY = {
    sky: ['#a9c8dd', '#c9d6d5', '#d9cfb4', '#ddcaa4'], fog: 0xd9cfb4,
    sun: 0xfff2d8, sunPower: 1.7, hemiPower: 1.5, height: 30,
};
const DUSK = {
    sky: ['#5d6f9e', '#b98a8a', '#d9a06a', '#c99a70'], fog: 0xc99a70,
    sun: 0xffa860, sunPower: 1.1, hemiPower: 1.1, azimuth: 3.7, height: 12,
};
// Light enough to build in.
const NIGHT = {
    sky: ['#1b2440', '#26314f', '#3a3f57', '#4a4652'], fog: 0x3a3f57,
    sun: 0x9fb4e8, sunPower: 0.7, hemiPower: 0.85, azimuth: 2.0, height: 22,
};
const DAWN = {
    sky: ['#6d86b4', '#c2a5a0', '#e3b98a', '#d8b891'], fog: 0xd8b891,
    sun: 0xffc890, sunPower: 1.1, hemiPower: 1.15, azimuth: 1.4, height: 12,
};
const MORNING = { ...DAY, azimuth: 2.44 };

// [phase of the cycle, how it looks then]
const KEYS = [
    [0, MORNING], [0.45, { ...DAY, azimuth: 3.4 }], [0.53, DUSK],
    [0.6, NIGHT], [0.85, NIGHT], [0.93, DAWN], [1, MORNING],
];

const lerp = (a, b, t) => a + (b - a) * t;
// Channel by channel, on 0xrrggbb.
const colour = (a, b, t) => [16, 8, 0]
    .reduce((out, s) => out | (Math.round(lerp((a >> s) & 255, (b >> s) & 255, t)) << s), 0);
const hex = (s) => parseInt(s.slice(1), 16);
const css = (n) => `#${n.toString(16).padStart(6, '0')}`;

/** @param {number} days may be fractional; one cycle lasts `perCycle` of them. */
export function skyAt(days, perCycle) {
    const phase = (days / perCycle) % 1;
    const i = KEYS.findIndex(([p]) => p > phase);
    const [from, a] = KEYS[i - 1];
    const [to, b] = KEYS[i];
    const t = (phase - from) / (to - from);

    return {
        sky: a.sky.map((c, k) => css(colour(hex(c), hex(b.sky[k]), t))),
        fog: colour(a.fog, b.fog, t),
        sun: colour(a.sun, b.sun, t),
        sunPower: lerp(a.sunPower, b.sunPower, t),
        hemiPower: lerp(a.hemiPower, b.hemiPower, t),
        azimuth: lerp(a.azimuth, b.azimuth, t),
        height: lerp(a.height, b.height, t),
    };
}
