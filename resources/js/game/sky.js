/**
 * The day/night clock: one cycle per game day, which starts at midnight. It gives
 * the light, the sky and the lamps at a time of day, for the look only, and the
 * time to show. Pure; Scene#setSky applies the light.
 */

// sky: the backdrop's gradient, top to ground. Where the sun stands is not here:
// it goes by the hour alone (skyAt). Day is the look the town had before the cycle.
// lamps: how brightly lived-in houses glow, 0 to 1.
const DAY = {
    sky: ['#a9c8dd', '#c9d6d5', '#d9cfb4', '#ddcaa4'], fog: 0xd9cfb4,
    sun: 0xfff2d8, sunPower: 1.7, hemiPower: 1.5, lamps: 0,
    skyLight: 0xcfe2ef, groundLight: 0xb2a07c,
};
const DUSK = {
    sky: ['#5d6f9e', '#b98a8a', '#d9a06a', '#c99a70'], fog: 0xc99a70,
    sun: 0xffa860, sunPower: 1.1, hemiPower: 1.1, lamps: 0.6,
    skyLight: 0xcfe2ef, groundLight: 0xb2a07c,
};
const DARK = {
    sky: ['#080c1c', '#0f1630', '#1a1f38', '#242433'], fog: 0x1a1f38,
    sun: 0x8ea4e0, sunPower: 0.3, hemiPower: 0.42, lamps: 1,
    skyLight: 0x7f95d6, groundLight: 0x2c2f4a,
};
// The night at the fastest speed, where a day passes in seconds.
const SOFT = {
    sky: ['#1b2440', '#26314f', '#3a3f57', '#4a4652'], fog: 0x3a3f57,
    sun: 0x9fb4e8, sunPower: 0.7, hemiPower: 0.85, lamps: 1,
    skyLight: 0x7f95d6, groundLight: 0x2c2f4a,
};
const DAWN = {
    sky: ['#6d86b4', '#c2a5a0', '#e3b98a', '#d8b891'], fog: 0xd8b891,
    sun: 0xffc890, sunPower: 1.1, hemiPower: 1.15, lamps: 0.5,
    skyLight: 0xcfe2ef, groundLight: 0xb2a07c,
};

// The air on the day of a sandstorm.
const HAZE = { sky: ['#c2a87e', '#c8ae84', '#cfb58a', '#c8a878'], fog: 0xc8a878 };

// [hour, how it looks then]
const keys = (night) => [
    [0, night], [5, night], [6, DAWN], [7.5, DAY], [17, DAY],
    [18.25, DUSK], [19.5, night], [24, night],
];
const DARK_KEYS = keys(DARK);
const SOFT_KEYS = keys(SOFT);

const lerp = (a, b, t) => a + (b - a) * t;
// Channel by channel, on 0xrrggbb.
const colour = (a, b, t) => [16, 8, 0]
    .reduce((out, s) => out | (Math.round(lerp((a >> s) & 255, (b >> s) & 255, t)) << s), 0);
const hex = (s) => parseInt(s.slice(1), 16);
const css = (n) => `#${n.toString(16).padStart(6, '0')}`;

/**
 * @param {number} time  days; only the part past midnight counts
 * @param {{soft?: boolean, haze?: boolean}} [options]  soft = the lighter night
 *        of the fastest speed; haze = sand in the air, as dark as the hour is
 */
export function skyAt(time, { soft = false, haze = false } = {}) {
    const hour = (time % 1) * 24;
    const table = soft ? SOFT_KEYS : DARK_KEYS;
    const i = table.findIndex(([h]) => h > hour);
    const [from, a] = table[i - 1];
    const [to, b] = table[i];
    const t = (hour - from) / (to - from);
    const lamps = lerp(a.lamps, b.lamps, t);

    // The sun crosses at a steady pace from 5:00 to 19:00, and the moonlight
    // takes the same road back, so shadows never whip round.
    const isDay = hour >= 5 && hour < 19;
    const part = isDay ? (hour - 5) / 14 : ((hour + 5) % 24) / 10;

    // How far the sand is dimmed towards the night.
    const night = (soft ? SOFT : DARK);
    const dim = (sand, dark) => colour(sand, dark, 0.8 * lamps);

    return {
        sky: a.sky.map((c, k) => css(haze
            ? dim(hex(HAZE.sky[k]), hex(night.sky[k]))
            : colour(hex(c), hex(b.sky[k]), t))),
        fog: haze ? dim(HAZE.fog, night.fog) : colour(a.fog, b.fog, t),
        sun: colour(a.sun, b.sun, t),
        sunPower: lerp(a.sunPower, b.sunPower, t),
        hemiPower: lerp(a.hemiPower, b.hemiPower, t),
        skyLight: colour(a.skyLight, b.skyLight, t),
        groundLight: colour(a.groundLight, b.groundLight, t),
        // Round the town's centre, and above it.
        azimuth: lerp(2.0, 3.4, isDay ? part : 1 - part),
        height: 12 + (isDay ? 18 : 10) * Math.sin(Math.PI * part),
        lamps,
    };
}

/** The time to show, "HH:MM", in steps of ten game minutes so it can be read. */
export const clockAt = (time) => {
    const minutes = Math.floor((time % 1) * 144) * 10;

    return [Math.floor(minutes / 60), minutes % 60].map((n) => String(n).padStart(2, '0')).join(':');
};

/**
 * Where in day `day` to carry on, in ms, from what the browser kept: the time is
 * not part of the save. Anything else starts at midnight.
 */
export function resumeAt(stored, day, msPerDay) {
    const at = stored?.day === day ? Number(stored.at) : 0;

    return at > 0 && at < msPerDay ? at : 0;
}
