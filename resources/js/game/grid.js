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

const SIZE_DEFAULT = { households: 1, cost: 1, upkeep: 1, radius: 1, min_pop: 0, footprint: 1 };
// Level 1, for a grid booted without the level table (hero, pacing script).
const LEVEL_DEFAULT = { households: 1, tax: 1, upkeep: 1, radius: 1, trade: 1 };
// No research done: see effectsOf() in research.js.
const NO_EFFECTS = { radius: {}, upkeep: {}, feeds: 0, tax: 0, residents: 0, arrivals: 0 };

export class Grid {
    /**
     * @param {string} defaultSize the tier used when a caller names none.
     *        Comes from config('sultanate.default_size') via the boot payload;
     *        the literal here is only the fallback for the two callers that do
     *        not care — the landing-page hero and the node self-checks — and it
     *        matches the config value on purpose. It must stay the base 1x1
     *        tier: `place(x, y, tool)` with no tier must never commit ground
     *        the caller did not ask for.
     * @param {object|null} world the boot payload's map: `terrain` (one
     *        character per cell: `.` buildable, `r` river, `h` hill), `block`,
     *        `owned`, `bought`, `priceStep`, `riverReach` and `origin`. Null is
     *        an open grid: everything buildable, nothing to buy.
     * @param {object} effects what finished research changes (effectsOf()).
     */
    constructor({
        w, h, tiles = [], placeables, sizes = {}, levels = {}, defaultSize = 'small', world = null, effects = NO_EFFECTS,
    }) {
        this.w = w;
        this.h = h;
        this.placeables = placeables;
        this.sizes = sizes;
        this.levels = levels;
        this.defaultSize = defaultSize;
        this.effects = effects;
        this.toolIds = new Map(Object.entries(placeables).map(([id, p]) => [p, id]));
        // Copied, so buying land never writes into the boot payload.
        this.world = world && { ...world, owned: new Set(world.owned) };
        // Where (0, 0) of a town moved onto a map now lies. Whatever is derived
        // from a cell's coordinates (its shape, how fast it rots) takes them
        // from here, so it may be given negative ones.
        [this.ox, this.oy] = world?.origin ?? [0, 0];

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

        /*
         * One cell per grid square. A building larger than 1x1 puts all of its
         * real state — type, building, size, decay — on a single *anchor* cell
         * and leaves the rest of its footprint EMPTY but carrying `anchor`,
         * which points back at it.
         *
         * That way round on purpose: every pass that walks the grid asking
         * "what stands here" (upkeep, homes, sources, serialize) already skips
         * EMPTY cells, so a building is counted, billed, taxed and saved
         * exactly once whether it spans one cell or nine, without any of them
         * learning what a footprint is. What does have to learn is the small
         * set of places that ask "is this cell free" or "what did I just
         * click", and those go through isFree() and anchorOf().
         */
        this.cells = Array.from({ length: w * h }, () => ({
            type: EMPTY,
            building: null,
            watered: false,
            roaded: false,
            rotation: 0,
            size: 'medium',
            level: 1,
            decay: 0,
            // Derived in recompute(), never stored — exactly like rotation.
            anchor: null,
        }));

        for (const t of tiles) {
            const c = this.at(t.x, t.y);
            if (!c) continue;
            c.type = t.type;
            c.building = t.building ?? null;
            c.decay = t.decay ?? 0;
            c.size = t.size ?? 'medium';
            c.level = t.level ?? 1;
        }

        this.recompute();
    }

    /** Research finished: figures, reach and supply are worked out again. */
    setEffects(effects) {
        this.effects = effects;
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

    /**
     * A building's level: 1 for anything whose placeable has no levels, so a
     * doctored save cannot upgrade a well, and never above the table's top.
     */
    levelOf(cell) {
        if (!this.placeableAt(cell)?.levels) return 1;

        return Math.min(cell.level, Math.max(1, ...Object.keys(this.levels).map(Number)));
    }

    /**
     * What a standing building multiplies the base figures by: size tier times
     * level. `tax` follows the size's households, and `trade` is the level's
     * alone.
     */
    multipliersOf(cell) {
        const size = this.sizeOf(cell);
        const level = this.levels[this.levelOf(cell)] ?? LEVEL_DEFAULT;
        const { effects } = this;
        const tool = this.toolIds.get(this.placeableAt(cell));

        // Research's `residents` and `tax` sit inside the same product as the
        // server's ceilings (SaveCeilings), so the two round alike.
        return {
            households: size.households * level.households * (1 + effects.residents),
            tax: size.households * level.tax * (1 + effects.tax),
            upkeep: size.upkeep * level.upkeep * (effects.upkeep[tool] ?? 1),
            radius: size.radius * level.radius,
            trade: level.trade,
        };
    }

    /** Price of this building's next level, or null when there is none. */
    upgradeCost(cell) {
        const p = this.placeableAt(cell);
        const next = this.levels[this.levelOf(cell) + 1];
        if (!p?.levels || !next) return null;

        return Math.round(this.costOf(this.toolIds.get(p), cell.size) * next.cost);
    }

    /**
     * Raise the building on (x, y) — any cell of it — one level. Structural
     * only: money and rank belong to the caller (see upgradeBlocker).
     */
    upgrade(x, y) {
        const a = this.anchorOf(x, y);
        if (!a || this.upgradeCost(a.cell) === null) return false;

        a.cell.level = this.levelOf(a.cell) + 1;
        this.recompute();
        return true;
    }

    /**
     * Is the building doing its job: a house watered, roaded and standing, a
     * souk with at least one standing house in its reach.
     */
    isWorking(x, y, ruinedAt = Infinity) {
        const a = this.anchorOf(x, y);
        if (!a) return false;

        const { cell } = a;
        if (cell.type === 'residential') return cell.watered && cell.roaded && cell.decay < ruinedAt;

        const s = this.sources('tax').find((src) => src.x === a.x && src.y === a.y);
        if (!s) return false;

        const reach = this._stamp(new Uint8Array(this.w * this.h), s);
        return this.homes(ruinedAt).some((h) => !h.ruined && reach[this.idx(h.x, h.y)] === 1);
    }

    /** What a placeable costs to build at this size. */
    costOf(toolId, size = this.defaultSize) {
        const p = this.placeables[toolId];
        if (!p) return Infinity;

        return Math.round(p.cost * (p.sizes ? (this.sizes[size] ?? SIZE_DEFAULT).cost : 1));
    }

    /**
     * What a placeable would cost to *run* at this size, before it is built.
     *
     * The mirror of costOf, and the same split sizeOf/costOf already make: this
     * one answers "what would this purchase bill me", upkeepAt answers "what is
     * this cell billing me". The BUILD panel needs the first, the inspector and
     * the ledger need the second, and both have to be the figure the tick
     * actually charges — so there is one formula, in upkeepAt, and this is it
     * applied to a tier nothing is standing on yet.
     */
    upkeepOf(toolId, size = this.defaultSize) {
        const p = this.placeables[toolId];
        if (!p) return 0;

        const factor = this.effects.upkeep[toolId] ?? 1;

        return Math.round((p.upkeep ?? 0) * (p.sizes ? (this.sizes[size] ?? SIZE_DEFAULT).upkeep : 1) * factor);
    }

    /**
     * The number a build button's description quotes: the souks a producer
     * feeds, or else the cells a building reaches. Default tier, like upkeepOf.
     */
    figureOf(toolId) {
        const p = this.placeables[toolId];
        if (p.feeds) return p.feeds + this.effects.feeds;

        return p.radius + (this.effects.radius[toolId] ?? 0);
    }

    /** Daily running cost of one placed cell — 0 for empty ground. */
    upkeepAt(cell) {
        const p = this.placeableAt(cell);
        return p ? Math.round((p.upkeep ?? 0) * this.multipliersOf(cell).upkeep) : 0;
    }

    /** How many cells across a placed structure is: N of an NxN block. */
    footprintOf(cell) {
        return this.sizeOf(cell).footprint ?? 1;
    }

    /** The same figure, before anything is placed. Unknown tools are 1x1. */
    footprintFor(toolId, size = this.defaultSize) {
        const p = this.placeables[toolId];
        return p?.sizes ? (this.sizes[size] ?? SIZE_DEFAULT).footprint ?? 1 : 1;
    }

    idx(x, y) { return y * this.w + x; }

    inBounds(x, y) { return x >= 0 && x < this.w && y >= 0 && y < this.h; }

    at(x, y) { return this.inBounds(x, y) ? this.cells[this.idx(x, y)] : null; }

    neighbours(x, y) {
        return NEIGHBOURS
            .map(([dx, dy]) => [x + dx, y + dy])
            .filter(([nx, ny]) => this.inBounds(nx, ny));
    }

    /**
     * Every cell of the n-by-n block whose top-left corner is (x, y).
     *
     * Top-left, not centred on the cursor: the hover ghost already anchors at
     * the cell under the pointer, and a centred convention would put half of a
     * 2x2 above and left of where the player is actually pointing.
     *
     * @returns {Array<[number, number]>|null} null if any cell is off the grid
     */
    block(x, y, n = 1) {
        const out = [];
        for (let dy = 0; dy < n; dy++) {
            for (let dx = 0; dx < n; dx++) {
                if (!this.inBounds(x + dx, y + dy)) return null;
                out.push([x + dx, y + dy]);
            }
        }
        return out;
    }

    /** `.`, `r` or `h`. A grid without a world is all `.`. */
    terrainAt(x, y) {
        return (this.inBounds(x, y) && this.world?.terrain[this.idx(x, y)]) || '.';
    }

    /**
     * The id of the land block a cell is in, `by * cols + bx`, or null without a
     * world. App\Support\Land has the same block rules; keep the two in step.
     */
    blockAt(x, y) {
        if (!this.world) return null;

        const { block } = this.world;
        return Math.floor(y / block) * Math.floor(this.w / block) + Math.floor(x / block);
    }

    owns(x, y) {
        return this.inBounds(x, y) && (!this.world || this.world.owned.has(this.blockAt(x, y)));
    }

    /** Why the ground itself cannot be built on, or null when it can. */
    blockedReason(x, y) {
        const terrain = this.terrainAt(x, y);
        if (terrain === 'r') return 'river';
        if (terrain === 'h') return 'hill';

        return this.inBounds(x, y) && !this.owns(x, y) ? 'not your land' : null;
    }

    /** Buildable ground, whether or not something already stands on it. */
    isOpen(x, y) {
        return this.inBounds(x, y) && this.blockedReason(x, y) === null;
    }

    /** Does a building stand on this cell, or cover it from a neighbour. */
    isOccupied(x, y) {
        const c = this.at(x, y);
        return Boolean(c) && (c.type !== EMPTY || Boolean(c.anchor));
    }

    /** Can something be built here — open ground with nothing on it. */
    isFree(x, y) {
        return this.isOpen(x, y) && !this.isOccupied(x, y);
    }

    /** Ids of the blocks for sale: not owned, sharing an edge with one that is. */
    buyable() {
        if (!this.world) return [];

        const { block, owned } = this.world;
        const cols = Math.floor(this.w / block);
        const count = cols * Math.floor(this.h / block);

        return Array.from({ length: count }, (_, id) => id).filter((id) => !owned.has(id) && (
            (id % cols > 0 && owned.has(id - 1))
            || (id % cols < cols - 1 && owned.has(id + 1))
            || owned.has(id - cols)
            || owned.has(id + cols)
        ));
    }

    /** Price of the next block: each one bought costs a step more than the last. */
    landPrice() {
        return this.world ? this.world.priceStep * (this.world.bought + 1) : Infinity;
    }

    /** Add a block for sale to the town. The money is the caller's business. */
    buy(id) {
        if (!this.buyable().includes(id)) return false;

        this.world.owned.add(id);
        this.world.bought++;
        return true;
    }

    /**
     * Resolve any cell of a structure back to the one that holds its data.
     *
     * A 1x1 cell resolves to itself, so callers never need to know which kind
     * they are holding — which is the point. Anything that inspects, demolishes
     * or draws a cell must come through here rather than assume at(x, y) is
     * self-contained.
     *
     * @returns {{x: number, y: number, cell: object}|null}
     */
    anchorOf(x, y) {
        const c = this.at(x, y);
        if (!c) return null;
        if (!c.anchor) return { x, y, cell: c };

        const { x: ax, y: ay } = c.anchor;
        return { x: ax, y: ay, cell: this.at(ax, ay) };
    }

    /** Whether the town has as many of this building as it may (`limit` in config). */
    atLimit(tool) {
        const p = this.placeables[tool];

        return Boolean(p?.limit) && this.cells.filter((c) => this.placeableAt(c) === p).length >= p.limit;
    }

    /**
     * Why this spot refuses this placeable whatever is cleared off it: the
     * ground itself (see blockedReason), `'not on the river'`, or `'river not
     * yours'` when the only river beside it is on land the town does not own,
     * or `'one only'` when the town already has `limit` of it. Null otherwise,
     * including for a spot that is only occupied or runs off the map.
     */
    refusalReason(x, y, toolId, size = this.defaultSize) {
        const n = this.footprintFor(toolId, size);
        const ground = this.block(x, y, n)?.map(([cx, cy]) => this.blockedReason(cx, cy)).find(Boolean);
        if (ground) return ground;

        const p = this.placeables[toolId];
        if (this.atLimit(toolId)) return 'one only';

        if (!p?.needs_river) return null;

        const river = (_, nx, ny) => this.terrainAt(nx, ny) === 'r';
        const ours = (c, nx, ny) => river(c, nx, ny) && this.owns(nx, ny);
        if (this.autotileMask(x, y, ours, n)) return null;

        return this.autotileMask(x, y, river, n) ? 'river not yours' : 'not on the river';
    }

    /** Would place() accept this here. */
    canPlace(x, y, toolId, size = this.defaultSize) {
        if (!this.placeables[toolId]) return false;

        // All or nothing, exactly as the single-cell check always was: a block
        // that half-landed would leave cells paid for and unusable.
        const cells = this.block(x, y, this.footprintFor(toolId, size));

        return Boolean(cells) && cells.every(([cx, cy]) => this.isFree(cx, cy))
            && this.refusalReason(x, y, toolId, size) === null;
    }

    place(x, y, toolId, size = this.defaultSize) {
        if (!this.canPlace(x, y, toolId, size)) return false;

        const p = this.placeables[toolId];
        const c = this.at(x, y);
        c.type = p.tile;
        c.building = p.building ?? null;
        c.decay = 0;
        // A placeable with no tiers stores 'medium' — an inert placeholder, not
        // a tier: sizeOf() returns the neutral multipliers for it either way.
        // It matches the tiles table's column default, which is why it is that
        // string rather than the default tier.
        c.size = p.sizes ? size : 'medium';
        c.level = 1;
        // The other cells of the block are stamped by recompute(), from this
        // one — there is nothing to write here.
        this.recompute();
        return true;
    }

    clear(x, y) {
        const a = this.anchorOf(x, y);
        if (!a || a.cell.type === EMPTY) return false;

        // Clearing any cell of a large building clears all of it — but only the
        // cells that building actually claimed, which is what `anchor` records.
        // Walking its block geometrically instead would also wipe anything
        // standing inside that block, and a town saved before footprints existed
        // can legitimately have a neighbour there (see _stampAnchors).
        for (const c of this.cells) {
            if (c !== a.cell && (c.anchor?.x !== a.x || c.anchor?.y !== a.y)) continue;

            Object.assign(c, {
                type: EMPTY, building: null, decay: 0, size: 'medium', level: 1, anchor: null,
            });
        }

        this.recompute();
        return true;
    }

    /**
     * Bitmask of which sides of the n-by-n block at (x, y) have a neighbouring
     * cell satisfying `matches`, in SIDES order (1 south, 2 east, 4 north,
     * 8 west).
     *
     * Deliberately not water-specific: roads want exactly the same treatment,
     * and so will walls. Pass a predicate, get a 0-15 variant key back.
     *
     * This is also the one footprint-neighbour walk in the file — water reach,
     * road adjacency and door rotation all ask it the same question about the
     * same perimeter, so a large building cannot end up watered by one rule and
     * unroaded by another. A side counts once however many of its cells match,
     * which is the dedupe the perimeter needs.
     *
     * @param {(cell: object, x: number, y: number) => boolean} matches
     * @param {number} n footprint span. Walks n cells along each of the four
     *        sides, so a 3x3 checks nine neighbours and not just its corners.
     */
    autotileMask(x, y, matches, n = 1) {
        let mask = 0;

        SIDES.forEach(([dx, dy], bit) => {
            for (let i = 0; i < n; i++) {
                // Step one cell off the block: past its far edge in the
                // direction of travel, and along the side otherwise.
                const nx = x + (dx === 0 ? i : (dx > 0 ? n : -1));
                const ny = y + (dy === 0 ? i : (dy > 0 ? n : -1));
                const c = this.at(nx, ny);

                if (c && matches(c, nx, ny)) {
                    mask |= 1 << bit;
                    break;
                }
            }
        });

        return mask;
    }

    /**
     * Every placed building whose config role matches, with its radius and —
     * for souks — the trade good it deals in and its tax bonus.
     */
    sources(role) {
        return this._sources((p) => p.role === role);
    }

    /** sources(), for any test of the placeable. */
    _sources(match) {
        const out = [];
        for (let y = 0; y < this.h; y++) {
            for (let x = 0; x < this.w; x++) {
                const c = this.at(x, y);
                const p = c.building && this.byBuilding[c.building];
                if (p && match(p)) {
                    // Two points, deliberately. (x, y) is the anchor cell — a
                    // real grid square, which is what the water flood walks and
                    // what the inspector looks a building up by. (cx, cy) is the
                    // footprint's centre, which is where the coverage radius is
                    // measured from: stamping the circle from the top-left
                    // corner would sit it half a cell off per extra cell of
                    // span, so a 3x3 would be a full cell out in both axes.
                    //
                    // Note this centre is in *cell-index* space, which is what
                    // _stamp compares against, so it is x + (n-1)/2 and not the
                    // world-space x + n/2 the renderer uses. Both are exact at
                    // every n — 1x1 lands on x, 2x2 between two cells, 3x3 on
                    // the middle cell — and neither is ever rounded.
                    const n = this.footprintOf(c);
                    const m = this.multipliersOf(c);
                    out.push({
                        x,
                        y,
                        cx: x + (n - 1) / 2,
                        cy: y + (n - 1) / 2,
                        radius: Math.round(p.radius * m.radius) + (this.effects.radius[this.toolIds.get(p)] ?? 0),
                        category: p.category ?? null,
                        trade: m.trade,
                    });
                }
            }
        }
        return out;
    }

    /**
     * Water is a routing puzzle, not a radius check. It floods out of each well
     * along channel tiles only, spending at most `radius` steps. A channel on
     * the river bank is fed too, as if a well of `riverReach` stood beside it.
     *
     * Every cell keeps the most reach any source gives it, and is expanded again
     * when a better value arrives, so the order of the sources cannot matter.
     *
     * Pure over the current cell types, which is what lets previewWater() run it
     * against a hypothetical grid.
     */
    floodWater() {
        // Steps of reach left at each cell, plus one, so that 0 is dry.
        const reach = new Uint16Array(this.w * this.h);
        const queue = [];
        const wetten = (x, y, left) => {
            const i = this.idx(x, y);
            if (reach[i] > left) return;

            reach[i] = left + 1;
            queue.push([x, y]);
        };

        for (const src of this.sources('water')) wetten(src.x, src.y, src.radius);

        if (this.world) {
            this.cells.forEach((c, i) => {
                if (c.type !== 'water') return;

                const x = i % this.w;
                const y = Math.floor(i / this.w);
                if (this.neighbours(x, y).some(([nx, ny]) => this.terrainAt(nx, ny) === 'r')) {
                    wetten(x, y, this.world.riverReach - 1);
                }
            });
        }

        // The queue grows while it is walked; for...of picks up what is added.
        for (const [cx, cy] of queue) {
            const left = reach[this.idx(cx, cy)] - 1;
            if (left < 1) continue;

            for (const [nx, ny] of this.neighbours(cx, cy)) {
                if (this.cells[this.idx(nx, ny)].type === 'water') wetten(nx, ny, left - 1);
            }
        }

        return Uint8Array.from(reach, Boolean);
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
        if (!p || !this.isFree(x, y)) return null;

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
        this._stampAnchors();

        const wet = this.floodWater();
        this.wet = wet;

        for (let y = 0; y < this.h; y++) {
            for (let x = 0; x < this.w; x++) {
                const i = this.idx(x, y);
                const c = this.cells[i];

                // A covered cell holds nothing of its own — everything about
                // the building it belongs to lives on the anchor.
                if (c.anchor) {
                    c.watered = false;
                    c.roaded = false;
                    c.rotation = 0;
                    continue;
                }

                const home = c.type === 'residential';
                const n = this.footprintOf(c);

                // A large house is fed if *any* cell of its footprint touches a
                // wet tile — one channel along one side waters the whole block.
                c.watered = home
                    ? this.autotileMask(x, y, (_, nx, ny) => Boolean(wet[this.idx(nx, ny)]), n) !== 0
                    : Boolean(wet[i]);

                // Housing turns its door to the road. So do the structures whose
                // geometry actually has a front — see `faces` in the catalog. A
                // well or a garden has no entrance to point anywhere.
                if (!home && !this.placeableAt(c)?.faces) {
                    c.roaded = false;
                    c.rotation = 0;
                    continue;
                }

                // One neighbour check per side of the footprint — no
                // pathfinding, no route to the centre. Touching a road is the
                // whole requirement.
                const roads = this.autotileMask(x, y, (nb) => nb.type === 'road', n);
                // Only a dwelling's road connection is a game rule; a souk
                // facing the street is rendering. Keeping `roaded` home-only
                // also keeps the save payload saying what it always said.
                c.roaded = home && roads !== 0;
                // Door faces the first road side in SIDES order (south, east,
                // north, west), so a corner house picks deterministically and
                // stops rotating every time a neighbour changes.
                c.rotation = roads === 0 ? 0 : 90 * Math.log2(roads & -roads);
            }
        }

        this._supply();
    }

    /**
     * Which souks are supplied. A producer reaches a souk of its good when road
     * cells join a side of one to a side of the other, and feeds at most
     * `feeds` of them. The nearest pairs by road are taken first; ties go to the
     * lower souk cell, then the lower producer cell. Derived, never stored.
     *
     * Sets `fed` (souk anchor idx) and `feeding` (producer idx -> souks fed).
     */
    _supply() {
        // Every road cell along the sides of a building. The matcher never says
        // yes, so the walk does not stop at the first one on a side.
        const doors = (src) => {
            const out = [];
            this.autotileMask(src.x, src.y, (c, nx, ny) => {
                if (c.type === 'road') out.push(this.idx(nx, ny));
                return false;
            }, this.footprintOf(this.at(src.x, src.y)));
            return out;
        };
        const souks = this.sources('tax').map((s) => ({ ...s, id: this.idx(s.x, s.y), doors: doors(s) }));
        const pairs = [];

        for (const producer of this.sources('supply')) {
            const { supplies, feeds } = this.placeableAt(this.at(producer.x, producer.y));
            const from = this.idx(producer.x, producer.y);

            // Steps along the road; the queue grows while it is walked.
            const steps = new Map(doors(producer).map((i) => [i, 1]));
            for (const [i, d] of steps) {
                for (const [nx, ny] of this.neighbours(i % this.w, Math.floor(i / this.w))) {
                    const next = this.idx(nx, ny);
                    if (this.cells[next].type === 'road' && !steps.has(next)) steps.set(next, d + 1);
                }
            }

            for (const s of souks) {
                const d = Math.min(...s.doors.map((i) => steps.get(i) ?? Infinity));
                if (s.category === supplies && d < Infinity) pairs.push({ d, souk: s.id, from, feeds });
            }
        }

        this.fed = new Set();
        this.feeding = new Map();
        pairs.sort((a, b) => a.d - b.d || a.souk - b.souk || a.from - b.from);

        for (const { souk, from, feeds } of pairs) {
            const n = this.feeding.get(from) ?? 0;
            if (this.fed.has(souk) || n >= feeds + this.effects.feeds) continue;

            this.fed.add(souk);
            this.feeding.set(from, n + 1);
        }
    }

    /** Is the souk on this cell, or covering it, supplied. */
    isFed(x, y) {
        const a = this.anchorOf(x, y);
        return Boolean(a) && this.fed.has(this.idx(a.x, a.y));
    }

    /**
     * Work out which cells each multi-cell building covers.
     *
     * Anchors are derived, never stored — not between edits and not in the save
     * payload — for exactly the reason rotation is not: they are a pure function
     * of where the anchor cells are and how big each one is. So `serialize()`
     * keeps emitting one row per building rather than four or nine, and a town
     * saved before footprints existed comes back with its anchors filled in for
     * free, with no migration and no new column.
     */
    _stampAnchors() {
        for (const c of this.cells) c.anchor = null;

        for (let y = 0; y < this.h; y++) {
            for (let x = 0; x < this.w; x++) {
                const c = this.cells[this.idx(x, y)];
                if (c.type === EMPTY) continue;

                const n = this.footprintOf(c);
                if (n < 2) continue;

                /*
                 * Only ever claim empty ground.
                 *
                 * place() guarantees that for anything built since footprints
                 * existed. What it does not cover is a town saved before them,
                 * where a large building was 1x1 and a neighbour could stand
                 * where its block now falls. Claiming that neighbour would hide
                 * it from the renderer and cut it off from water and roads
                 * permanently — an invisible house quietly rotting. Leaving it
                 * alone costs a cosmetic overlap that fixes itself the moment
                 * either building is demolished.
                 *
                 * A block running off the edge is the same class of legacy or
                 * doctored data: stamp what is on the grid and let the rest go.
                 */
                for (const [cx, cy] of this.block(x, y, n) ?? []) {
                    if (cx === x && cy === y) continue;

                    const covered = this.cells[this.idx(cx, cy)];
                    if (covered.type === EMPTY) covered.anchor = { x, y };
                }
            }
        }
    }

    /**
     * Flag every cell within one source's radius of its footprint centre.
     * Overlapping stamps keep the highest value.
     */
    _stamp(mask, s, value = 1) {
        const r2 = s.radius * s.radius;
        for (let y = 0; y < this.h; y++) {
            for (let x = 0; x < this.w; x++) {
                const dx = x - s.cx;
                const dy = y - s.cy;
                if (dx * dx + dy * dy <= r2) {
                    const i = this.idx(x, y);
                    mask[i] = Math.max(mask[i], value);
                }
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

    /** Mask of cells inside the reach of a building that `protects` against this kind of event. */
    shelter(kind) {
        const mask = new Uint8Array(this.w * this.h);
        for (const s of this._sources((p) => p.protects === kind)) this._stamp(mask, s);

        return mask;
    }

    /**
     * How far each demand in `needs` (the `meets` ids) is answered: of the
     * served houses still standing, how many are inside the radius of a building
     * that meets it. `label` is that building's name.
     */
    demands(needs, ruinedAt = Infinity) {
        const homes = this.homes(ruinedAt).filter((h) => h.served && !h.ruined);

        return needs.map((need) => {
            const mask = this._demandMask(need);

            return {
                need,
                label: this._needLabel(need),
                homes: homes.length,
                reached: homes.filter((h) => mask[this.idx(h.x, h.y)]).length,
            };
        });
    }

    /** The labels of the buildings `needs` asks for that do not reach (x, y). */
    unmet(x, y, needs) {
        return needs.filter((need) => !this._demandMask(need)[this.idx(x, y)]).map((need) => this._needLabel(need));
    }

    _demandMask(need) {
        const mask = new Uint8Array(this.w * this.h);
        for (const s of this._sources((p) => p.meets === need)) this._stamp(mask, s);

        return mask;
    }

    _needLabel(need) {
        return Object.values(this.placeables).find((p) => p.meets === need)?.label;
    }

    /** Does the town's seat stand. */
    hall() {
        return this.cells.some((c) => this.placeableAt(c)?.hall);
    }

    /**
     * Per cell, the tax bonus of the best souk in reach, or 0 where none is.
     * Best, never the sum: souks do not stack. A souk with no supplies counts at
     * `unsuppliedShare` of its bonus.
     */
    tradeCoverage(unsuppliedShare = 1) {
        const mask = new Float64Array(this.w * this.h);
        for (const s of this.sources('tax')) {
            this._stamp(mask, s, s.trade * (this.fed.has(this.idx(s.x, s.y)) ? 1 : unsuppliedShare));
        }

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
                        households: this.multipliersOf(c).households,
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

            total += this.upkeepAt(c);
        }
        return total;
    }

    /**
     * What is standing, by type: one row per distinct thing on the map, with
     * how many of it there are and what they cost to run between them.
     *
     * Structural on purpose, like upkeep() and homes() beside it — no tick
     * constants, so it runs under plain node and cannot drift from the bill it
     * is explaining. It goes as far as the *counts* of housing that is served,
     * unserved and inside a souk's reach, because all three of those are
     * geometry; what it deliberately does not do is turn any of that into
     * money, which needs `tax_per_watered_home` and belongs with tick().
     *
     * Rows come back in catalog order — the order the BUILD panel lists them —
     * so a row here and a button there stay in the same relative place, and a
     * town does not reshuffle its ledger as it is built.
     *
     * @param {number} ruinedAt decay at which a dwelling counts collapsed
     * @returns {Array<{key, label, count, upkeep, homes?}>} `key` is
     *          `building ?? type`, the same resolution placeableAt() makes
     */
    ledger(ruinedAt = Infinity) {
        const taxable = this.coverage('tax');
        const rank = new Map(Object.values(this.placeables).map((p, i) => [p, i]));
        const rows = new Map();

        for (let y = 0; y < this.h; y++) {
            for (let x = 0; x < this.w; x++) {
                const c = this.at(x, y);
                if (c.type === EMPTY) continue;

                const p = this.placeableAt(c);
                if (!p) continue;

                const key = c.building ?? c.type;
                let row = rows.get(key);
                if (!row) {
                    row = { key, label: p.label, count: 0, upkeep: 0, order: rank.get(p) ?? 0 };
                    rows.set(key, row);
                }

                const ruined = c.type === 'residential' && c.decay >= ruinedAt;

                row.count++;
                // Nobody maintains rubble — the same exemption upkeep() makes,
                // so the column here sums to the figure in the HUD.
                if (!ruined) row.upkeep += this.upkeepAt(c);

                if (c.type !== 'residential') continue;

                // Why a house earns nothing is the whole question this panel
                // exists to answer, and there are three different answers.
                row.homes ??= { served: 0, unserved: 0, taxed: 0, untaxed: 0, damaged: 0, ruined: 0 };

                if (ruined) {
                    row.homes.ruined++;
                } else if (c.watered && c.roaded) {
                    row.homes.served++;
                    if (c.decay > 0) row.homes.damaged++;
                    else if (taxable[this.idx(x, y)]) row.homes.taxed++;
                    else row.homes.untaxed++;
                } else {
                    row.homes.unserved++;
                }
            }
        }

        return [...rows.values()].sort((a, b) => a.order - b.order);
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
                    level: c.level,
                });
            }
        }
        return out;
    }
}
