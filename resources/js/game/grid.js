/**
 * Grid state. No Three.js, no DOM, no fetch — so this file also runs under node
 * for the self-check in tests/js/grid-tick.test.mjs.
 */

export const EMPTY = 'empty';

const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/**
 * Autotile sides, in bit order, and the rotation that faces each one.
 *
 * y=0 is north and +z is south, so a mesh drawn facing south needs no rotation
 * at all — which is why south is bit 0 and the preferred door side.
 */
const SIDES = [[0, 1, 'south'], [1, 0, 'east'], [0, -1, 'north'], [-1, 0, 'west']];

const SIZE_DEFAULT = { households: 1, cost: 1, upkeep: 1, radius: 1, min_pop: 0 };

export class Grid {
    constructor({ w, h, tiles = [], placeables, sizes = {} }) {
        this.w = w;
        this.h = h;
        this.placeables = placeables;
        this.sizes = sizes;

        // Buildings are stored by their building_type; the BUILD panel keys by
        // tool id. They happen to match today, so map explicitly rather than
        // rely on that holding.
        this.byBuilding = {};
        this.byTile = {};
        for (const p of Object.values(placeables)) {
            if (p.building) this.byBuilding[p.building] = p;
            // Roads, housing and channels carry no Building row, so their only
            // route back to a placeable — and therefore to an upkeep cost — is
            // the tile type they produce.
            else this.byTile[p.tile] = p;
        }

        this.cells = Array.from({ length: w * h }, () => ({
            type: EMPTY,
            building: null,
            watered: false,
            roaded: false,
            rotation: 0,
            size: 'medium',
            decay: 0,
        }));

        for (const t of tiles) {
            const c = this.at(t.x, t.y);
            if (!c) continue;
            c.type = t.type;
            c.building = t.building ?? null;
            c.decay = t.decay ?? 0;
            c.size = t.size ?? 'medium';
        }

        this.recompute();
    }

    /** The placeable a cell was built from, or null. */
    placeableAt(cell) {
        return (cell.building ? this.byBuilding[cell.building] : this.byTile[cell.type]) ?? null;
    }

    /**
     * Size multipliers for a cell. Anything whose placeable has no size
     * variants reads as 1x whatever the stored value says, so a doctored save
     * cannot make a well large.
     */
    sizeOf(cell) {
        return this.placeableAt(cell)?.sizes ? (this.sizes[cell.size] ?? SIZE_DEFAULT) : SIZE_DEFAULT;
    }

    /** What a placeable costs to build at this size. */
    costOf(toolId, size = 'medium') {
        const p = this.placeables[toolId];
        if (!p) return Infinity;

        return Math.round(p.cost * (p.sizes ? (this.sizes[size] ?? SIZE_DEFAULT).cost : 1));
    }

    idx(x, y) { return y * this.w + x; }

    inBounds(x, y) { return x >= 0 && x < this.w && y >= 0 && y < this.h; }

    at(x, y) { return this.inBounds(x, y) ? this.cells[this.idx(x, y)] : null; }

    neighbours(x, y) {
        return NEIGHBOURS
            .map(([dx, dy]) => [x + dx, y + dy])
            .filter(([nx, ny]) => this.inBounds(nx, ny));
    }

    place(x, y, toolId, size = 'medium') {
        const p = this.placeables[toolId];
        const c = this.at(x, y);
        if (!p || !c || c.type !== EMPTY) return false;

        c.type = p.tile;
        c.building = p.building ?? null;
        c.decay = 0;
        c.size = p.sizes ? size : 'medium';
        this.recompute();
        return true;
    }

    clear(x, y) {
        const c = this.at(x, y);
        if (!c || c.type === EMPTY) return false;

        c.type = EMPTY;
        c.building = null;
        c.decay = 0;
        c.size = 'medium';
        this.recompute();
        return true;
    }

    /**
     * Bitmask of which orthogonal neighbours satisfy `matches`, in SIDES order
     * (1 south, 2 east, 4 north, 8 west).
     *
     * Deliberately not water-specific: roads want exactly the same treatment,
     * and so will walls. Pass a predicate, get a 0-15 variant key back.
     *
     * @param {(cell: object, x: number, y: number) => boolean} matches
     */
    autotileMask(x, y, matches) {
        let mask = 0;
        SIDES.forEach(([dx, dy], bit) => {
            const n = this.at(x + dx, y + dy);
            if (n && matches(n, x + dx, y + dy)) mask |= 1 << bit;
        });

        return mask;
    }

    /**
     * Every placed building whose config role matches, with its radius and —
     * for souks — the trade good it deals in.
     */
    sources(role) {
        const out = [];
        for (let y = 0; y < this.h; y++) {
            for (let x = 0; x < this.w; x++) {
                const c = this.at(x, y);
                const p = c.building && this.byBuilding[c.building];
                if (p && p.role === role) {
                    out.push({
                        x,
                        y,
                        radius: Math.round(p.radius * this.sizeOf(c).radius),
                        category: p.category ?? null,
                    });
                }
            }
        }
        return out;
    }

    /**
     * Water is a routing puzzle, not a radius check. It floods out of each well
     * along channel tiles only, spending at most `radius` steps.
     *
     * Pure over the current cell types, which is what lets previewWater() run it
     * against a hypothetical grid.
     */
    floodWater() {
        const wet = new Uint8Array(this.w * this.h);

        for (const src of this.sources('water')) {
            wet[this.idx(src.x, src.y)] = 1;
            let frontier = [[src.x, src.y]];

            for (let step = 0; step < src.radius && frontier.length; step++) {
                const next = [];
                for (const [cx, cy] of frontier) {
                    for (const [nx, ny] of this.neighbours(cx, cy)) {
                        const i = this.idx(nx, ny);
                        if (wet[i] || this.cells[i].type !== 'water') continue;
                        wet[i] = 1;
                        next.push([nx, ny]);
                    }
                }
                frontier = next;
            }
        }

        return wet;
    }

    /**
     * The wet mask this grid *would* have if `toolId` were placed at (x,y).
     *
     * Water connects orthogonally and only along channels, which is correct but
     * invisible — a house one diagonal step from a channel is dry and looks
     * connected. Rather than soften the rule, show the reach before the player
     * commits. Nothing is written: the cell is restored before returning.
     *
     * @returns {Uint8Array|null} null when the cell cannot take this placeable
     */
    previewWater(x, y, toolId) {
        const p = this.placeables[toolId];
        const c = this.at(x, y);
        if (!p || !c || c.type !== EMPTY) return null;

        const was = { type: c.type, building: c.building };
        c.type = p.tile;
        c.building = p.building ?? null;

        const wet = this.floodWater();
        Object.assign(c, was);

        return wet;
    }

    /**
     * Every derived tile flag in one pass: water reach, road adjacency, and the
     * side a house faces. All three are pure functions of the grid, so they are
     * recomputed together after any edit rather than patched incrementally.
     */
    recompute() {
        const wet = this.floodWater();
        this.wet = wet;

        for (let y = 0; y < this.h; y++) {
            for (let x = 0; x < this.w; x++) {
                const i = this.idx(x, y);
                const c = this.cells[i];
                const home = c.type === 'residential';

                c.watered = home
                    ? this.neighbours(x, y).some(([nx, ny]) => wet[this.idx(nx, ny)])
                    : Boolean(wet[i]);

                if (!home) {
                    c.roaded = false;
                    c.rotation = 0;
                    continue;
                }

                // One orthogonal neighbour check — no pathfinding, no route to
                // the centre. Touching a road is the whole requirement.
                const roads = this.autotileMask(x, y, (n) => n.type === 'road');
                c.roaded = roads !== 0;
                // Door faces the first road side in SIDES order (south, east,
                // north, west), so a corner house picks deterministically and
                // stops rotating every time a neighbour changes.
                c.rotation = roads === 0 ? 0 : 90 * Math.log2(roads & -roads);
            }
        }
    }

    /** Flag every cell within one source's radius. */
    _stamp(mask, s) {
        const r2 = s.radius * s.radius;
        for (let y = 0; y < this.h; y++) {
            for (let x = 0; x < this.w; x++) {
                const dx = x - s.x;
                const dy = y - s.y;
                if (dx * dx + dy * dy <= r2) mask[this.idx(x, y)] = 1;
            }
        }
        return mask;
    }

    /** Mask of cells inside any radius of a building with this role. */
    coverage(role) {
        const mask = new Uint8Array(this.w * this.h);
        for (const s of this.sources(role)) this._stamp(mask, s);

        return mask;
    }

    /**
     * One coverage mask per trade good, rather than the single merged mask
     * coverage('tax') gives.
     *
     * Tax only ever asks "is any souk in reach", which is why that one merged
     * mask was enough. Categories ask "how many *different* goods reach this
     * house", and that cannot be recovered from a merged mask — four meat
     * souks and one of each look identical in it.
     *
     * @returns {Object<string, Uint8Array>} keyed by category; a category with
     *          nothing built for it is simply absent
     */
    coverageByCategory() {
        const out = {};

        for (const s of this.sources('tax')) {
            if (!s.category) continue;
            out[s.category] ??= new Uint8Array(this.w * this.h);
            this._stamp(out[s.category], s);
        }

        return out;
    }

    /**
     * @param {number} ruinedAt decay value at which a dwelling counts collapsed
     */
    homes(ruinedAt = Infinity) {
        const out = [];
        for (let y = 0; y < this.h; y++) {
            for (let x = 0; x < this.w; x++) {
                const c = this.at(x, y);
                if (c.type === 'residential') {
                    out.push({
                        x,
                        y,
                        watered: c.watered,
                        roaded: c.roaded,
                        // A house is only functionally connected when it has
                        // both. Everything that pays or grows keys off this.
                        served: c.watered && c.roaded,
                        households: this.sizeOf(c).households,
                        decay: c.decay,
                        ruined: c.decay >= ruinedAt,
                    });
                }
            }
        }
        return out;
    }

    /**
     * Daily running cost of everything standing.
     *
     * @param {number} ruinedAt decay at which a dwelling counts collapsed —
     *        nobody maintains rubble, so ruins cost nothing (and earn nothing).
     */
    upkeep(ruinedAt = Infinity) {
        let total = 0;
        for (const c of this.cells) {
            if (c.type === EMPTY) continue;
            if (c.type === 'residential' && c.decay >= ruinedAt) continue;

            const p = this.placeableAt(c);
            if (p) total += Math.round((p.upkeep ?? 0) * this.sizeOf(c).upkeep);
        }
        return total;
    }

    /** Autosave payload: only non-empty tiles. An absence means "cleared". */
    serialize() {
        const out = [];
        for (let y = 0; y < this.h; y++) {
            for (let x = 0; x < this.w; x++) {
                const c = this.at(x, y);
                if (c.type === EMPTY) continue;
                out.push({
                    x,
                    y,
                    type: c.type,
                    connected_to_water: c.watered,
                    connected_to_road: c.roaded,
                    building: c.building,
                    decay: c.decay,
                    // Rotation is not sent: it is a pure function of the road
                    // neighbours, so it comes back for free on load.
                    size: c.size,
                });
            }
        }
        return out;
    }
}
