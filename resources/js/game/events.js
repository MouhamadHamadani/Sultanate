/**
 * Robbers and sandstorms, worked out from the town's id and the day, so that a
 * reload cannot change them. `E` is config('sultanate.events') and `from` is
 * `state.events_from`, the earliest day of the first one. Pure: no DOM, no
 * Three.js, and only strike() writes to the grid.
 */
import { num, t } from './i18n.js';

// Mixed, so that the low bits of a draw are as good as the high ones.
const hash = (...ints) => {
    let h = 0x811c9dc5;
    for (const n of ints) {
        h = Math.imul(h ^ n, 0x5bd1e995);
        h ^= h >>> 15;
    }
    return h >>> 0;
};

/** The n-th event of a town. They take turns, and the town's id says which comes first. */
export function eventAt(townId, n, from, E) {
    return {
        n,
        day: from + n * E.every_days + (hash(townId, n) % (E.spread_days + 1)),
        kind: (townId + n) % 2 === 0 ? 'robbers' : 'sandstorm',
    };
}

/** The first event still to strike after `tickCount` days, or null before a town has events. */
export function nextEvent(townId, from, tickCount, E) {
    if (from === null || from === undefined) return null;

    let n = Math.max(0, Math.floor((tickCount - from - E.spread_days) / E.every_days));
    while (eventAt(townId, n, from, E).day <= tickCount) n++;

    return eventAt(townId, n, from, E);
}

/** The latest event that has struck by `tickCount`, or null. */
export function lastEvent(townId, from, tickCount, E) {
    const next = nextEvent(townId, from, tickCount, E);

    return next && next.n > 0 ? eventAt(townId, next.n - 1, from, E) : null;
}

/**
 * The standing houses, by their top-left cell, that nothing protects against
 * `event`. `boardedFor` is the day of the storm the town has boarded up for.
 */
export function exposed(grid, event, ruinedAt, boardedFor = null) {
    if (event.kind === 'sandstorm' && boardedFor === event.day) return [];

    const safe = grid.shelter(event.kind);

    return grid.homes(ruinedAt)
        .filter((h) => !h.ruined && !safe[grid.idx(h.x, h.y)])
        .map(({ x, y }) => ({ x, y }));
}

/** What boarding up those houses against a storm costs. */
export const boardPrice = (grid, houses, E) => houses.reduce(
    (sum, h) => sum + Math.round(grid.costOf('housing', grid.at(h.x, h.y).size) * E.board_share),
    0,
);

/**
 * Board up for the storm striking on `day`, paid once. Returns the day the town
 * is boarded up for: unchanged when it already is, or cannot pay.
 */
export function boardUp(stats, price, day, boardedFor) {
    if (boardedFor === day || stats.treasury < price) return boardedFor;
    stats.treasury -= price;

    return day;
}

/**
 * What `event` would take if it struck now. Pure. Which houses it wrecks is
 * fixed by the town, the event's day and where they stand (from the town's own
 * origin), and it never takes the last one.
 */
export function forecast(grid, event, { townId, K, E, treasury = Infinity, boardedFor = null }) {
    const houses = exposed(grid, event, K.ruined_at, boardedFor);
    const standing = grid.homes(K.ruined_at).filter((h) => !h.ruined).length;
    const count = Math.max(0, Math.min(Math.ceil(houses.length / E.wreck_one_in), standing - 1));
    const draw = (h) => hash(townId, event.day, h.x - grid.ox, h.y - grid.oy);
    const wrecked = [...houses].sort((a, b) => draw(a) - draw(b)).slice(0, count);
    const loot = event.kind !== 'robbers' ? 0 : houses.reduce((sum, h) => {
        const { tax } = grid.multipliersOf(grid.at(h.x, h.y));
        return sum + E.loot_days * Math.round(K.tax_per_watered_home * tax);
    }, 0);

    return { houses, wrecked, stolen: Math.min(loot, Math.max(0, treasury)) };
}

/** The warning card's lines. A mode without `ruin` loses nothing: newcomers only slow. */
export function warningLines(event, { houses, wrecked, stolen }, ruin) {
    const storm = event.kind === 'sandstorm';
    const lines = [t('Houses unprotected: :n', { n: num(houses.length) })];
    if (ruin && storm) {
        lines.push(t('Houses that would be damaged: :n', { n: num(houses.length - wrecked.length) }));
        lines.push(t('Damaged houses pay no tax until they mend'));
    }
    if (ruin && !storm) lines.push(t('Coins they would take: :coins', { coins: num(stolen) }));
    if (ruin) lines.push(t('Houses that would be wrecked: :n', { n: num(wrecked.length) }));
    if (storm || !ruin) lines.push(t('Newcomers will slow'));

    return lines;
}

/** Let `event` strike: writes the decay. The caller takes `stolen` off the treasury. */
export function strike(grid, event, options) {
    const { K, E } = options;
    const hit = forecast(grid, event, options);
    let damaged = 0;

    for (const h of hit.houses) {
        const cell = grid.at(h.x, h.y);
        if (hit.wrecked.includes(h)) {
            cell.decay = K.ruined_at;
        } else if (event.kind === 'sandstorm') {
            cell.decay = Math.max(cell.decay, Math.min(K.ruined_at - 1, cell.decay + E.damage));
            damaged++;
        }
    }

    return { ...hit, damaged };
}

/**
 * The share of the newcomers' cap still arriving on the day `tickCount + 1`:
 * for `slow_days` after a strike, less by up to `slow_max` with the share of
 * houses still exposed. In a mode with harm only a sandstorm slows.
 */
export function slowFactor(grid, { townId, from, tickCount, harm, K, E, boardedFor = null }) {
    const day = tickCount + 1;
    const last = lastEvent(townId, from, day, E);
    if (!last || day >= last.day + E.slow_days || (harm && last.kind !== 'sandstorm')) return 1;

    const standing = grid.homes(K.ruined_at).filter((h) => !h.ruined).length;

    return standing ? 1 - E.slow_max * exposed(grid, last, K.ruined_at, boardedFor).length / standing : 1;
}
