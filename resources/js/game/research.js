/**
 * The research tech tree in the browser. No DOM, so node can test it.
 *
 * The server owns research (App\Support\Research): it counts the points, takes
 * the price and starts and finishes projects. This applies what finished ones
 * do, and keeps the one project waiting for the server, as land.js does a block.
 */

/** What the finished projects add up to. `Grid` takes this as `effects`. */
export function effectsOf(projects, done = []) {
    const out = { radius: {}, upkeep: {}, feeds: 0, tax: 0, residents: 0, arrivals: 0 };

    for (const id of done) {
        const { radius = {}, upkeep = {}, ...sums } = projects[id]?.effect ?? {};
        for (const [tool, cells] of Object.entries(radius)) out.radius[tool] = (out.radius[tool] ?? 0) + cells;
        for (const [tool, factor] of Object.entries(upkeep)) out.upkeep[tool] = (out.upkeep[tool] ?? 1) * factor;
        for (const [key, n] of Object.entries(sums)) out[key] += n;
    }

    return out;
}

/** Points a day from what stands, as Research::pointsPerDay. */
export function pointsPerDay(grid) {
    let total = 0;
    for (const p of Object.values(grid.placeables)) {
        if (!p.points) continue;
        const n = grid.cells.filter((c) => c.building === p.building).length;
        total += Math.min(n, p.points_cap ?? n) * p.points;
    }

    return total;
}

/**
 * Why `id` cannot be started, or null when it can.
 *
 * @param {{points: number, done: string[], now: ?string}} view
 * @param {{treasury: number, standing: Set<string>}} town `standing` holds building types
 */
export function blocker(id, projects, view, { treasury, standing }) {
    const p = projects[id];
    if (view.done.includes(id)) return 'done';
    if (view.now === id) return 'running';
    if (view.now) return 'busy';
    if (p.requires && !view.done.includes(p.requires)) return 'requires';
    if (!standing.has(p.building)) return 'building';
    if (view.points < p.points) return 'points';
    if (treasury < p.coins) return 'coins';

    return null;
}

/**
 * The town's research as the server last told it, from the boot state.
 *
 * A click only reserves the coins: every save posts the figure from before and
 * names the project until a reply says what became of it. A finished project is
 * never taken back, so a reply older than the finish changes nothing.
 */
export function createResearch(state = {}, tickCount = 0) {
    const done = new Set(state.research_done ?? []);
    let points = state.research_points ?? 0;
    let at = tickCount; // the day `points` is counted to
    let now = state.research_now ?? null;
    let ends = state.research_ends ?? null;
    let pending = null; // { id, price }

    const finish = () => {
        done.add(now);
        const id = now;
        now = ends = null;

        return id;
    };

    return {
        /** Figures for the screen; `rate` is pointsPerDay() of the town as it stands. */
        view: (tick, rate) => ({ points: points + Math.max(0, tick - at) * rate, done: [...done], now, ends }),
        waiting: () => pending !== null,
        /** Set the price aside. False, changing nothing, while one waits or if short. */
        start(town, id, coins) {
            if (pending || town.treasury < coins) return false;

            town.treasury -= coins;
            pending = { id, price: coins };
            return true;
        },
        /** What a save posts over the figures so far while one waits. */
        fields: (town) => (pending ? { treasury: town.treasury + pending.price, research: pending.id } : {}),
        /**
         * Read a save reply's `research`. Null when nothing waits; otherwise the
         * project's `id` and a `result`, as land.js's settle. A reply without it
         * is refused: that server takes no price.
         */
        settle(town, reply) {
            if (reply) {
                points = reply.points;
                at = reply.at;
                for (const id of reply.done) done.add(id);
                now = reply.now && !done.has(reply.now) ? reply.now : null;
                ends = now ? reply.ends : null;
            }
            if (!pending) return null;

            const { id, price } = pending;
            const result = reply?.now === id || reply?.done.includes(id) ? 'granted'
                : !reply || reply.asked === id ? 'refused'
                    : 'waiting';

            if (result === 'refused') town.treasury += price;
            if (result !== 'waiting') pending = null;

            return { id, result };
        },
        /** The id of the project that finished by `tick`, once, else null. */
        advance: (tick) => (now && ends <= tick ? finish() : null),
    };
}
