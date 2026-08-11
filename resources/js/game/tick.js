/**
 * One sim tick = one day. Flat per-tile arithmetic, no curves, no per-citizen
 * modelling. Pure function of (grid, stats) so it is trivially testable.
 *
 * Mirrors config/sultanate.php `tick`; the constants arrive via the boot JSON so
 * there is only one place to edit them.
 */

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export function tick(grid, stats, K) {
    const taxable = grid.coverage('tax');
    const ordered = grid.coverage('order');
    const homes = grid.homes();

    let income = 0;
    let uncovered = 0;
    let fed = 0;

    for (const h of homes) {
        const i = grid.idx(h.x, h.y);
        if (!ordered[i]) uncovered++;
        if (h.watered) fed++;
        // A fed home only pays tax when a souk is close enough to collect it.
        if (h.watered && taxable[i]) income += K.tax_per_watered_home;
    }

    const orderLevel = clamp(100 - K.order_penalty_per_uncovered * uncovered, 0, 100);

    // A home grows when it is fed and the town is orderly enough; every other
    // home bleeds people at the same flat rate.
    const growing = orderLevel > K.order_floor_for_growth
        ? homes.filter((h) => h.watered).length
        : 0;
    const shrinking = homes.length - growing;
    const capacity = growing * K.residents_per_home;

    const population = clamp(
        stats.population + K.growth_per_tick * growing - K.decline_per_tick * shrinking,
        0,
        capacity,
    );

    const upkeep = grid.upkeep();

    return {
        // persisted
        treasury: stats.treasury + income - upkeep,
        population,
        order_level: orderLevel,
        tick_count: stats.tick_count + 1,

        // HUD only — derived every tick, never stored
        income,
        upkeep,
        capacity,
        uncovered,
        water_pct: homes.length ? Math.round((100 * fed) / homes.length) : 100,
    };
}
