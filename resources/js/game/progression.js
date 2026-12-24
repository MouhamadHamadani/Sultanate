import { t } from './i18n.js';

/**
 * Rank ladder and the fall rule. Pure functions, no Three.js, no
 * DOM — runs under plain node like grid.js and tick.js, so it is self-checked
 * headlessly by tests/js/progression.test.mjs.
 *
 * Mirrors config/sultanate.php `ranks` and `fall`; both arrive via the boot
 * JSON, so the numbers live in exactly one place.
 *
 * Rank is a function of PEAK population, never live population. Callers pass
 * max(peak, population): a town that shrinks keeps what it unlocked.
 */

const num = (n) => (Number.isFinite(n) ? n : 0);

/**
 * Index of the highest rung whose `min_pop` the peak has reached. The ladder
 * is assumed ascending by `min_pop`. An empty or missing ladder returns 0 so a
 * caller that has not booted its config yet cannot crash.
 */
export function rankIndex(peak, ranks) {
    if (!Array.isArray(ranks) || ranks.length === 0) return 0;
    const p = num(peak);
    let idx = 0;
    for (let i = 0; i < ranks.length; i++) {
        if (ranks[i].min_pop <= p) idx = i;
    }
    return idx;
}

/**
 * Where the town stands on the ladder: its rung, the next one (null at the
 * top), and `pct` 0–100 of the way to it. The top rung reads 100, so a bar
 * bound to it simply fills. An empty ladder has no rank: `{ rank: null,
 * next: null, pct: 100 }`.
 */
export function rankProgress(peak, ranks) {
    if (!Array.isArray(ranks) || ranks.length === 0) {
        return { rank: null, next: null, pct: 100 };
    }
    const i = rankIndex(peak, ranks);
    const rank = ranks[i];
    const next = ranks[i + 1] ?? null;
    if (!next) return { rank, next: null, pct: 100 };

    const span = next.min_pop - rank.min_pop;
    const raw = span > 0 ? ((num(peak) - rank.min_pop) / span) * 100 : 100;
    // floor, not round: 99.6% must not read as a full bar before the rung is earned.
    return { rank, next, pct: Math.max(0, Math.min(100, Math.floor(raw))) };
}

/**
 * Whether a placeable is open at this peak. No `rank` means the first rung,
 * i.e. available from the start. A rank id that is not on the ladder fails
 * closed (locked) — that is a config typo, and silently opening it would hide
 * it. With no ladder at all nothing is gated.
 */
export function isUnlocked(placeable, peak, ranks) {
    if (!Array.isArray(ranks) || ranks.length === 0) return true;
    const id = placeable?.rank ?? ranks[0].id;
    const needed = ranks.findIndex((r) => r.id === id);
    if (needed < 0) return false;
    return rankIndex(peak, ranks) >= needed;
}

/**
 * The demands residents have at this peak: the `meets` id of every building
 * open by then, in the order their ranks ask for them. `placeables` is the
 * catalog object.
 */
export function activeNeeds(placeables, peak, ranks) {
    const rung = (p) => ranks?.findIndex((r) => r.id === p.rank) ?? 0;

    return Object.values(placeables)
        .filter((p) => p.meets && isUnlocked(p, peak, ranks))
        .sort((a, b) => rung(a) - rung(b))
        .map((p) => p.meets);
}

/**
 * Why a placeable is not on offer yet — "Unlocks at Town (300 population)" —
 * or null when it is. One string for both the button's tooltip and the status
 * line, so the two cannot disagree. A tool with no catalog entry (demolish) is
 * passed as undefined and is never locked.
 */
export function lockReason(placeable, peak, ranks) {
    if (isUnlocked(placeable, peak, ranks)) return null;
    const rung = ranks.find((r) => r.id === placeable.rank);
    // Only a config typo gets here without a rung; isUnlocked fails it closed.
    return rung ? t('Unlocks at :rank (:n population)', { rank: rung.label, n: rung.min_pop }) : t('Locked');
}

/**
 * Why the building on (x, y) cannot be upgraded right now, or null when it can.
 * Checked in a fixed order, so the reason named is the first thing to fix.
 * `peak` is max(peak, population), as for every rank gate.
 */
export function upgradeBlocker(grid, x, y, { treasury, peak, ranks, ruinedAt }) {
    const a = grid.anchorOf(x, y);
    if (!a || !grid.placeableAt(a.cell)?.levels) return t('Cannot be upgraded');

    const cost = grid.upgradeCost(a.cell);
    if (cost === null) return t('Max level');

    const locked = lockReason(grid.levels[grid.levelOf(a.cell) + 1], peak, ranks);
    if (locked) return locked;

    if (!grid.isWorking(a.x, a.y, ruinedAt)) {
        return a.cell.type === 'residential' ? t('Needs water and a road') : t('No house in reach');
    }

    return treasury < cost ? t('Not enough coins') : null;
}

/**
 * Labels of the placeables that this rung unlocks, in catalog order, for the
 * "you reached Town — new: …" toast. Only placeables that name this rung
 * count; unranked ones belong to the first rung implicitly and are not news.
 */
export function unlocksAt(rank, placeables) {
    if (!rank || !Array.isArray(placeables)) return [];
    return placeables.filter((p) => p.rank === rank.id).map((p) => p.label);
}

/**
 * One day of the fall clock. A town falls once it has been empty for
 * `grace_days` consecutive days — but only if it ever mattered: below
 * `min_peak` nobody has really settled, so a fresh or abandoned-at-once town
 * never falls and the counter stays at 0. Any resident resets the clock.
 *
 * Returns the new counter and whether the town has fallen; the caller owns the
 * state and what "fallen" does.
 */
export function fallStep(zeroDays, population, peak, fall) {
    let z = 0;
    if (!(population > 0) && num(peak) >= fall.min_peak) {
        z = num(zeroDays) + 1;
    }
    return { zeroDays: z, fallen: z > 0 && z >= fall.grace_days };
}

/**
 * Whether a town being opened is already empty, or has people but no house at
 * all and is about to be, and is able to fall, so that simply starting the clock
 * would lose it. The caller opens it paused with a warning instead: at speed 1
 * the grace period is over in seconds, before a returning player has looked
 * round. For an empty town these are fallStep's conditions, asked before the
 * first day.
 *
 * @param {number} population live population
 * @param {number} peak       max(stored peak, population)
 * @param {boolean} canFall   the mode's `can_fall` flag
 * @param {boolean} fallen    already recorded as fallen
 * @param {{min_peak: number}} fall
 * @param {number} [houses]   residential plots standing, ruins included
 * @returns {boolean}
 */
export function emptyAtBoot(population, peak, canFall, fallen, fall, houses = Infinity) {
    return Boolean(canFall) && !fallen && (!(population > 0) || houses === 0) && num(peak) >= fall.min_peak;
}

/**
 * Whether this is an older town's first opening under the supply rule: the day
 * it was given its grace, with a souk standing for the rule to touch. It opens
 * paused, so the notice is read before any of the grace runs out.
 *
 * @param {number} tickCount the town's day as booted
 * @param {number|undefined} supplyFrom `state.supply_from`; absent for newer towns
 * @param {number} graceDays config's `supply_grace_days`
 * @param {number} souks souks standing
 */
export function newRuleAtBoot(tickCount, supplyFrom, graceDays, souks) {
    return souks > 0 && tickCount === supplyFrom - graceDays;
}

/**
 * Empty days a town can still take before it falls; never below 0.
 *
 * @param {number} zeroDays the counter fallStep returns
 * @param {{grace_days: number}} fall
 * @returns {number}
 */
export function fallDaysLeft(zeroDays, fall) {
    return Math.max(0, fall.grace_days - num(zeroDays));
}
