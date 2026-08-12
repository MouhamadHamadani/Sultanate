/**
 * Grid state. No Three.js, no DOM, no fetch — so this file also runs under node
 * for the self-check in tests/js/grid-tick.test.mjs.
 */

export const EMPTY = 'empty';

const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export class Grid {
    constructor({ w, h, tiles = [], placeables }) {
        this.w = w;
        this.h = h;
        this.placeables = placeables;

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
            decay: 0,
        }));

        for (const t of tiles) {
            const c = this.at(t.x, t.y);
            if (!c) continue;
            c.type = t.type;
            c.building = t.building ?? null;
            c.decay = t.decay ?? 0;
        }

        this.recomputeWater();
    }

    idx(x, y) { return y * this.w + x; }

    inBounds(x, y) { return x >= 0 && x < this.w && y >= 0 && y < this.h; }

    at(x, y) { return this.inBounds(x, y) ? this.cells[this.idx(x, y)] : null; }

    neighbours(x, y) {
        return NEIGHBOURS
            .map(([dx, dy]) => [x + dx, y + dy])
            .filter(([nx, ny]) => this.inBounds(nx, ny));
    }

    place(x, y, toolId) {
        const p = this.placeables[toolId];
        const c = this.at(x, y);
        if (!p || !c || c.type !== EMPTY) return false;

        c.type = p.tile;
        c.building = p.building ?? null;
        c.decay = 0;
        this.recomputeWater();
        return true;
    }

    clear(x, y) {
        const c = this.at(x, y);
        if (!c || c.type === EMPTY) return false;

        c.type = EMPTY;
        c.building = null;
        c.decay = 0;
        this.recomputeWater();
        return true;
    }

    /** Every placed building whose config role matches, with its radius. */
    sources(role) {
        const out = [];
        for (let y = 0; y < this.h; y++) {
            for (let x = 0; x < this.w; x++) {
                const c = this.at(x, y);
                const p = c.building && this.byBuilding[c.building];
                if (p && p.role === role) out.push({ x, y, radius: p.radius });
            }
        }
        return out;
    }

    /**
     * Water is a routing puzzle, not a radius check. It floods out of each well
     * along channel tiles only, spending at most `radius` steps, and a home
     * counts as fed when it touches a wet tile.
     */
    recomputeWater() {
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

        this.wet = wet;

        for (let y = 0; y < this.h; y++) {
            for (let x = 0; x < this.w; x++) {
                const i = this.idx(x, y);
                this.cells[i].watered = this.cells[i].type === 'residential'
                    ? this.neighbours(x, y).some(([nx, ny]) => wet[this.idx(nx, ny)])
                    : Boolean(wet[i]);
            }
        }
    }

    /** Mask of cells inside any radius of a building with this role. */
    coverage(role) {
        const mask = new Uint8Array(this.w * this.h);

        for (const s of this.sources(role)) {
            const r2 = s.radius * s.radius;
            for (let y = 0; y < this.h; y++) {
                for (let x = 0; x < this.w; x++) {
                    const dx = x - s.x;
                    const dy = y - s.y;
                    if (dx * dx + dy * dy <= r2) mask[this.idx(x, y)] = 1;
                }
            }
        }

        return mask;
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
                    out.push({ x, y, watered: c.watered, decay: c.decay, ruined: c.decay >= ruinedAt });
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

            const p = c.building ? this.byBuilding[c.building] : this.byTile[c.type];
            if (p) total += p.upkeep ?? 0;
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
                    building: c.building,
                    decay: c.decay,
                });
            }
        }
        return out;
    }
}
