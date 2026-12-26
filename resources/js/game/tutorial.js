/**
 * The practice town's steps (config('sultanate.tutorial.steps')), judged from
 * what stands, so a demolished building unticks its step and nothing has to be
 * saved. Pure, so it runs under node.
 */
export function tutorialProgress(grid, steps, ruinedAt = Infinity) {
    const served = grid.homes(ruinedAt).filter((h) => h.served && !h.ruined);
    const within = (role) => {
        const mask = grid.coverage(role);

        return served.filter((h) => mask[grid.idx(h.x, h.y)]).length;
    };
    const count = {
        roads: () => grid.cells.filter((c) => c.type === 'road').length,
        wells: () => grid.sources('water').length,
        channels: () => grid.cells.filter((c) => c.type === 'water' && c.watered).length,
        homes: () => served.length,
        taxed: () => within('tax'),
        fed: () => grid.fed.size,
        watched: () => within('order'),
    };

    return steps.map(({ id, title, hint, kind, target }) => ({ id, title, hint, done: count[kind]() >= target }));
}
