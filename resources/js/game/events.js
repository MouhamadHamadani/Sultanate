/**
 * Robbers and sandstorms, worked out from the town's id and the day, so that a
 * reload cannot change them. `E` is config('sultanate.events') and `from` is
 * `state.events_from`, the earliest day of the first one. Pure: no DOM, no
 * Three.js, and only strike() writes to the grid.
 */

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
