/**
 * Self-check for the rank ladder and the fall rule. Run with:
 *   node tests/js/progression.test.mjs
 *
 * The ladder and fall constants are inlined from config/sultanate.php so the
 * rules are asserted against the real shipped numbers without needing PHP.
 */
import assert from 'node:assert/strict';
import { emptyAtBoot, fallDaysLeft, fallStep, isUnlocked, lockReason, rankIndex, rankProgress, unlocksAt, upgradeBlocker } from '../../resources/js/game/progression.js';
import { Grid } from '../../resources/js/game/grid.js';

const ranks = [
    { id: 'hamlet', label: 'Hamlet', min_pop: 0 },
    { id: 'village', label: 'Village', min_pop: 100 },
    { id: 'town', label: 'Town', min_pop: 300 },
    { id: 'city', label: 'City', min_pop: 600 },
];
const fall = { grace_days: 5, min_peak: 12 };

/* ── rankIndex: highest rung whose threshold the peak has reached ─────── */
{
    assert.equal(rankIndex(0, ranks), 0);
    assert.equal(rankIndex(99, ranks), 0);
    assert.equal(rankIndex(100, ranks), 1);
    assert.equal(rankIndex(299, ranks), 1);
    assert.equal(rankIndex(300, ranks), 2);
    assert.equal(rankIndex(599, ranks), 2);
    assert.equal(rankIndex(600, ranks), 3);
    assert.equal(rankIndex(1e6, ranks), 3, 'far past the top stays on the top rung');
    assert.equal(rankIndex(-5, ranks), 0, 'a nonsense peak floors at the first rung');
    assert.equal(rankIndex(NaN, ranks), 0, 'NaN floors at the first rung');
    assert.equal(rankIndex(50, []), 0, 'an empty ladder must not crash the caller');
    assert.equal(rankIndex(50, undefined), 0, 'a missing ladder must not crash the caller');
}

/* ── rank never regresses: callers pass the peak, not the live population ─ */
{
    let peak = 0;
    const seen = [];
    for (const population of [40, 130, 90, 20, 0]) {
        peak = Math.max(peak, population);
        seen.push(rankIndex(peak, ranks));
    }
    assert.deepEqual(seen, [0, 1, 1, 1, 1], 'a population drop must not lower the rank');
    assert.equal(rankIndex(Math.max(130, 20), ranks), rankIndex(130, ranks));
}

/* ── rankProgress ─────────────────────────────────────────────────────── */
{
    const p = rankProgress(150, ranks);
    assert.equal(p.rank.id, 'village');
    assert.equal(p.next.id, 'town');
    assert.equal(p.pct, 25);

    const start = rankProgress(100, ranks);
    assert.equal(start.pct, 0, 'on the threshold itself, progress to the next rung is 0');

    const just = rankProgress(299, ranks);
    assert.equal(just.rank.id, 'village');
    assert.ok(just.pct >= 0 && just.pct < 100, 'one short of the next rung is still under 100');

    const top = rankProgress(700, ranks);
    assert.equal(top.rank.id, 'city');
    assert.equal(top.next, null);
    assert.equal(top.pct, 100);

    const exactTop = rankProgress(600, ranks);
    assert.equal(exactTop.next, null);
    assert.equal(exactTop.pct, 100);

    const fresh = rankProgress(0, ranks);
    assert.equal(fresh.rank.id, 'hamlet');
    assert.equal(fresh.next.id, 'village');
    assert.equal(fresh.pct, 0);

    const none = rankProgress(10, []);
    assert.equal(none.rank, null, 'an empty ladder has no rank');
    assert.equal(none.next, null);
    assert.equal(none.pct, 100);
}

/* ── isUnlocked ───────────────────────────────────────────────────────── */
{
    assert.equal(isUnlocked({ rank: 'city' }, 300, ranks), false);
    assert.equal(isUnlocked({ rank: 'city' }, 599, ranks), false);
    assert.equal(isUnlocked({ rank: 'city' }, 600, ranks), true);
    assert.equal(isUnlocked({ rank: 'town' }, 300, ranks), true);
    assert.equal(isUnlocked({ rank: 'village' }, 99, ranks), false);
    assert.equal(isUnlocked({}, 0, ranks), true, 'no rank means the first rung, open from the start');
    assert.equal(isUnlocked({ rank: null }, 0, ranks), true);
    assert.equal(isUnlocked({ rank: 'hamlet' }, 0, ranks), true);
    assert.equal(isUnlocked({ rank: 'nonesuch' }, 1e6, ranks), false, 'an unknown rank id fails closed');
    assert.equal(isUnlocked({ rank: 'city' }, 1e6, []), true, 'with no ladder nothing is gated');
}

/* ── lockReason: the text on a greyed build button, null when it is open ─ */
{
    assert.equal(lockReason({ rank: 'town' }, 299, ranks), 'Unlocks at Town (300 population)');
    assert.equal(lockReason({ rank: 'town' }, 300, ranks), null);
    assert.equal(lockReason({ rank: 'hamlet' }, 0, ranks), null);
    assert.equal(lockReason(undefined, 0, ranks), null, 'demolish has no catalog entry and is never locked');
    assert.equal(lockReason({ rank: 'nonesuch' }, 1e6, ranks), 'Locked', 'a config typo is locked, and does not crash');
    assert.equal(lockReason({ rank: 'city' }, 0, []), null, 'with no ladder nothing is gated');
}

/* ── unlocksAt ────────────────────────────────────────────────────────── */
{
    const placeables = [
        { id: 'road', label: 'Road', rank: 'hamlet' },
        { id: 'mosque', label: 'Mosque', rank: 'town' },
        { id: 'hakim', label: 'Hakim', rank: 'town' },
        { id: 'garden', label: 'Garden', rank: 'city' },
    ];
    assert.deepEqual(unlocksAt(ranks[2], placeables), ['Mosque', 'Hakim']);
    assert.deepEqual(unlocksAt(ranks[3], placeables), ['Garden']);
    assert.deepEqual(unlocksAt(ranks[1], placeables), [], 'a rung that unlocks nothing returns an empty list');
    assert.deepEqual(unlocksAt(ranks[0], [{ id: 'x', label: 'X' }]), [], 'an unranked placeable is not listed as an unlock');
    assert.deepEqual(unlocksAt(ranks[2], []), []);
    assert.deepEqual(unlocksAt(ranks[2], undefined), []);
    assert.deepEqual(unlocksAt(null, placeables), []);
}

/* ── fallStep ─────────────────────────────────────────────────────────── */
{
    // A fresh town (nothing built, nobody ever lived there) can never fall.
    let z = 0;
    for (let day = 0; day < 100; day++) {
        const r = fallStep(z, 0, 0, fall);
        assert.equal(r.fallen, false, `fresh town fell on day ${day + 1}`);
        assert.equal(r.zeroDays, 0);
        z = r.zeroDays;
    }

    // Peak at the floor, then everyone leaves: falls on exactly the 5th empty day.
    z = 0;
    const log = [];
    for (let day = 1; day <= 6; day++) {
        const r = fallStep(z, 0, 12, fall);
        log.push([r.zeroDays, r.fallen]);
        z = r.zeroDays;
    }
    assert.deepEqual(log, [[1, false], [2, false], [3, false], [4, false], [5, true], [6, true]]);

    // A single resident resets the clock, and the count starts over.
    assert.deepEqual(fallStep(4, 1, 12, fall), { zeroDays: 0, fallen: false });
    const after = fallStep(0, 0, 12, fall);
    assert.equal(after.zeroDays, 1, 'counting restarts from one after a reset');
    assert.equal(after.fallen, false);

    // Below min_peak it never falls, however long the town sits empty.
    z = 0;
    for (let day = 0; day < 100; day++) {
        const r = fallStep(z, 0, 11, fall);
        assert.equal(r.fallen, false);
        assert.equal(r.zeroDays, 0);
        z = r.zeroDays;
    }

    // A stale non-zero counter on a town under the floor is cleared, not trusted.
    assert.deepEqual(fallStep(9, 0, 5, fall), { zeroDays: 0, fallen: false });

    // Population keeps the town alive however high the counter was.
    assert.deepEqual(fallStep(99, 40, 300, fall), { zeroDays: 0, fallen: false });

    // Input is not mutated and the config is read, not hardcoded.
    assert.equal(fallStep(0, 0, 3, { grace_days: 1, min_peak: 3 }).fallen, true);
    assert.equal(fallStep(0, 0, 3, { grace_days: 2, min_peak: 3 }).fallen, false);
}

/* ── emptyAtBoot: open paused only when pressing on would start the countdown ─ */
{
    assert.equal(emptyAtBoot(0, 12, true, false, fall), true, 'peak on the floor');
    assert.equal(emptyAtBoot(0, 240, true, false, fall), true);
    assert.equal(emptyAtBoot(0, 11, true, false, fall), false, 'one under the floor cannot fall');
    assert.equal(emptyAtBoot(0, 0, true, false, fall), false, 'a fresh town starts running');
    assert.equal(emptyAtBoot(1, 12, true, false, fall), false, 'one resident is enough');
    assert.equal(emptyAtBoot(0, 12, true, true, fall), false, 'already fallen has its own screen');
    assert.equal(emptyAtBoot(0, 12, false, false, fall), false, 'relaxed never falls');
    assert.equal(emptyAtBoot(0, 3, true, false, { grace_days: 5, min_peak: 3 }), true, 'the floor is read from config');

    // It must agree with the rule it warns about: true exactly when day one counts.
    for (const peak of [0, 11, 12, 13]) {
        for (const pop of [0, 1]) {
            assert.equal(emptyAtBoot(pop, peak, true, false, fall), fallStep(0, pop, peak, fall).zeroDays === 1);
        }
    }
}

/* ── emptyAtBoot: people but no house at all is about to be empty ─────── */
{
    assert.equal(emptyAtBoot(30, 30, true, false, fall, 0), true);
    assert.equal(emptyAtBoot(30, 30, true, false, fall, 1), false, 'one house, standing or not, holds it');
    assert.equal(emptyAtBoot(30, 30, false, false, fall, 0), false, 'relaxed');
    assert.equal(emptyAtBoot(30, 30, true, true, fall, 0), false, 'already fallen');
    assert.equal(emptyAtBoot(11, 11, true, false, fall, 0), false, 'below min_peak');
}

/* ── fallDaysLeft ─────────────────────────────────────────────────────── */
{
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((z) => fallDaysLeft(z, fall)), [5, 4, 3, 2, 1, 0, 0]);
    assert.equal(fallDaysLeft(1, { grace_days: 3, min_peak: 12 }), 2, 'the grace period is read from config');
}

/* ── upgradeBlocker: why the next level is not on offer ───────────────── */
{
    const g = new Grid({
        w: 12, h: 12,
        placeables: {
            road: { tile: 'road', building: null, cost: 10, upkeep: 0 },
            housing: { tile: 'residential', building: null, cost: 60, upkeep: 2, sizes: true, levels: true },
            channel: { tile: 'water', building: null, cost: 25, upkeep: 1 },
            well: { tile: 'service', building: 'well', radius: 9, role: 'water', cost: 350, upkeep: 10 },
            souk: { tile: 'service', building: 'souk', radius: 4, role: 'tax', cost: 220, upkeep: 5, sizes: true, levels: true },
        },
        sizes: { small: { households: 1, cost: 1, upkeep: 1, radius: 1, footprint: 1 } },
        levels: {
            1: { cost: 0, households: 1, tax: 1, upkeep: 1, radius: 1, trade: 1, rank: 'hamlet' },
            2: { cost: 0.75, households: 1.5, tax: 1.5, upkeep: 1.5, radius: 1.25, trade: 1.1, rank: 'village' },
            3: { cost: 1, households: 2, tax: 2, upkeep: 2, radius: 1.5, trade: 1.2, rank: 'town' },
        },
    });
    const why = (x, y, over = {}) => upgradeBlocker(g, x, y, { treasury: 10000, peak: 1000, ranks, ruinedAt: 240, ...over });

    g.place(1, 1, 'housing');
    g.place(9, 9, 'souk');
    g.place(0, 0, 'well');

    assert.equal(why(0, 0), 'Cannot be upgraded');
    assert.equal(why(5, 5), 'Cannot be upgraded', 'empty ground');
    assert.equal(why(-1, 0), 'Cannot be upgraded', 'off the grid');

    // Order matters: rank is named before the water and road it is also missing.
    assert.equal(why(1, 1, { peak: 99, treasury: 0 }), 'Unlocks at Village (100 population)');
    assert.equal(why(1, 1, { peak: 100, treasury: 0 }), 'Needs water and a road');
    assert.equal(why(9, 9, { treasury: 0 }), 'No house in reach');

    g.place(1, 0, 'channel');
    g.place(2, 1, 'road');
    g.place(9, 8, 'housing');

    for (const [x, y, cost] of [[1, 1, 45], [9, 9, 165]]) {
        assert.equal(why(x, y, { treasury: cost - 1, peak: 100 }), 'Not enough coins');
        assert.equal(why(x, y, { treasury: cost, peak: 100 }), null);
    }

    g.upgrade(1, 1);
    assert.equal(why(1, 1, { peak: 299 }), 'Unlocks at Town (300 population)');
    assert.equal(why(1, 1, { peak: 300 }), null);

    g.upgrade(1, 1);
    assert.equal(why(1, 1, { peak: 0, treasury: 0 }), 'Max level', 'named before anything else about money or rank');

    g.at(9, 8).decay = 240;
    assert.equal(why(9, 9), 'No house in reach', 'rubble is not a house');
}

console.log('progression self-check passed');
