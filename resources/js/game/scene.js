/**
 * Three.js scene: ground, structure meshes, orbit camera, grid picking, hover
 * ghost and the selection coverage ring.
 *
 * Deliberately dumb about the game — it takes a Grid, draws it, and reports
 * which cell the pointer is over. No sim logic lives here, and no geometry
 * either: shapes come from buildings.js as plain descriptors.
 */
import * as THREE from 'three';
import { num } from './i18n.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PALETTE, describeCell, ghostBox } from './buildings.js';
import { createTap } from './gesture.js';

// One geometry per primitive type, scaled per mesh. Keeps allocation flat as
// the town grows instead of one geometry per box.
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_CYL = new THREE.CylinderGeometry(1, 1, 1, 12);
const UNIT_DOME = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);

const materials = new Map();

function materialFor(color) {
    if (!materials.has(color)) {
        materials.set(color, new THREE.MeshLambertMaterial({ color }));
    }
    return materials.get(color);
}

// Boundary/grid-line opacity, idle vs. while a build tool is selected — the
// border matters most exactly when the player is about to place something.
const EDGE_OPACITY = { idle: 0.75, building: 1 };
const GRID_OPACITY = { idle: 0.25, building: 0.45 };

const UNIT_PLATE = new THREE.PlaneGeometry(0.86, 0.86);

/*
 * The map's ground: one InstancedMesh each for the river, the hills and the
 * shade over land not owned, so 2,500 cells stay three draw calls. The offsets
 * keep the flat ones from z-fighting with the ground at full zoom out.
 */
const UNIT_FLAT = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const UNIT_HILL = new THREE.ConeGeometry(0.68, 1, 6).translate(0, 0.5, 0);
const UNIT_SQUARE = new THREE.BufferGeometry().setFromPoints(
    [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([x, z]) => new THREE.Vector3(x, 0, z)),
);
const FLAT = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 };
const RIVER = new THREE.MeshLambertMaterial({ color: PALETTE.water, ...FLAT });
const HILL = new THREE.MeshLambertMaterial({ color: 0xa98a63, flatShading: true });
const SHADE = new THREE.MeshBasicMaterial({
    color: 0x100d09, transparent: true, opacity: 0.4, depthWrite: false, ...FLAT,
});
const OFFER_OPEN = new THREE.LineBasicMaterial({ color: 0xeecd8c });
const OFFER_SHORT = new THREE.LineBasicMaterial({ color: 0xc96a52 });

function cellsWhere(grid, test) {
    const out = [];
    for (let y = 0; y < grid.h; y++) {
        for (let x = 0; x < grid.w; x++) {
            if (test(x, y)) out.push([x, y]);
        }
    }
    return out;
}

/** One InstancedMesh with a copy on each cell; `pose` adjusts each from the cell's centre. */
function overCells(geometry, material, cells, pose) {
    const mesh = new THREE.InstancedMesh(geometry, material, cells.length);
    const dummy = new THREE.Object3D();

    cells.forEach(([x, y], i) => {
        dummy.position.set(x + 0.5, 0, y + 0.5);
        pose(dummy, x, y);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
    });
    return mesh;
}

/** Centre and size of the box around the owned land: the whole map on an open grid. */
function ownedBox(grid) {
    const cells = cellsWhere(grid, (x, y) => grid.owns(x, y));
    const xs = cells.map(([x]) => x);
    const ys = cells.map(([, y]) => y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs) + 1, Math.min(...ys), Math.max(...ys) + 1];

    return { x: (x0 + x1) / 2, z: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}

/** A price drawn on a canvas, for a sprite that holds its size on screen at any zoom. */
function priceTag(price, affordable) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 96;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(11, 9, 6, 0.85)';
    ctx.fillRect(0, 0, 256, 96);
    ctx.font = '600 50px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = affordable ? '#e6c479' : '#c96a52';
    ctx.fillText(num(price), 128, 50);

    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;

    return new THREE.SpriteMaterial({ map, sizeAttenuation: false, depthTest: false, fog: false });
}

/**
 * One primitive from buildings.js into one mesh, in cell-local space.
 *
 * Exported so the build-panel thumbnails draw the town's own meshes rather
 * than a second interpretation of the same descriptors that can drift from it.
 *
 * @param {number} s     footprint multiplier from the size variant
 * @param {number} lift  height multiplier from the size variant
 */
export function primitiveMesh(p, s = 1, lift = 1) {
    let mesh;

    if (p.t === 'box') {
        mesh = new THREE.Mesh(UNIT_BOX, materialFor(p.color));
        mesh.scale.set(p.w * s, p.h * lift, p.d * s);
        mesh.position.set(p.x * s, (p.y + p.h / 2) * lift, p.z * s);
    } else if (p.t === 'cyl') {
        mesh = new THREE.Mesh(UNIT_CYL, materialFor(p.color));
        mesh.scale.set(p.r * s, p.h * lift, p.r * s);
        mesh.position.set(p.x * s, (p.y + p.h / 2) * lift, p.z * s);
    } else {
        mesh = new THREE.Mesh(UNIT_DOME, materialFor(p.color));
        mesh.scale.set(p.r * s, p.r * lift, p.r * s);
        mesh.position.set(p.x * s, p.y * lift, p.z * s);
    }

    // Ground-hugging pads would only shadow-acne themselves.
    mesh.castShadow = (p.h ?? p.r) > 0.12;
    mesh.receiveShadow = true;
    return mesh;
}

/** Flat overlay tiles for the water-reach preview. */
const PREVIEW_GAINED = new THREE.MeshBasicMaterial({
    color: 0x62d0ff, transparent: true, opacity: 0.4, side: THREE.DoubleSide,
});
const PREVIEW_HELD = new THREE.MeshBasicMaterial({
    color: 0x2f7fae, transparent: true, opacity: 0.22, side: THREE.DoubleSide,
});

// Per-cell footprint pads, drawn only under a multi-cell ghost. "This 2x2 will
// not fit" is not a useful message on its own — the player needs to see which
// of the four cells is the one in the way.
const FOOTPRINT_FREE = new THREE.MeshBasicMaterial({
    color: 0xf2dca8, transparent: true, opacity: 0.3, side: THREE.DoubleSide,
});
const FOOTPRINT_BLOCKED = new THREE.MeshBasicMaterial({
    color: 0xb0574a, transparent: true, opacity: 0.5, side: THREE.DoubleSide,
});
const FOOTPRINT_PLATE = new THREE.PlaneGeometry(0.94, 0.94);

// The sky while sand is in the air, top to ground.
// Lamplight: unlit, so it stays bright when the town is dark.
const GLOW = new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0 });

// The mark over a house that a coming robbery or storm would reach.
const MARK = new THREE.OctahedronGeometry(0.18);
const MARK_RUST = new THREE.MeshBasicMaterial({ color: 0xb0574a });

export class Scene {
    /**
     * @param {HTMLElement} mount
     * @param {import('./grid.js').Grid} grid
     * @param {{hero?: boolean}} opts  hero = decorative backdrop for the
     *        landing and sign-in screens: slow auto-orbit, nothing clickable.
     */
    constructor(mount, grid, { hero = false, ruinedAt = Infinity, starves = false } = {}) {
        this.grid = grid;
        this.hero = hero;
        this.ruinedAt = ruinedAt;
        // Whether unfed souks are drawn dull. Set it, then rebuild().
        this.starves = starves;
        this.onPick = () => {};
        this.onHover = () => {};
        this.onCancel = () => {};

        // Transparent clear: the sky is a CSS gradient on #stage, which is a
        // gradient for free instead of a skybox shader.
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        this.renderer.setClearAlpha(0);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        mount.appendChild(this.renderer.domElement);

        this.scene = new THREE.Scene();

        // Every distance below is a multiple of the town's footprint, since
        // size is now chosen at founding instead of fixed at 24x20. Constant
        // terms were tried first and don't work: they dominate a small town
        // and vanish on a large one, so the two ends can't both look right.
        const span = Math.max(grid.w, grid.h);

        // Measured against the frustum, not guessed: framing all four corners
        // at the default pitch needs a shade under 1.9x the long side.
        const maxOrbit = span * 2;

        // Hills ring the town outside the camera's reach. At maxOrbit the
        // camera is only ~0.66x that out horizontally, so this clears the
        // hills' own bases and the camera can never end up standing in one.
        this.worldRing = maxOrbit * 1.35;
        const worldEdge = this.worldRing * 1.9;  // ground's true edge, past the ring's jitter

        // Fog opens past the furthest town corner so the town itself is never
        // hazed, and closes well inside worldEdge so the ground fades out
        // rather than ending on a visible seam.
        this.fogFar = worldEdge - 10;
        this.scene.fog = new THREE.Fog(0xd9cfb4, this.worldRing, this.fogFar);

        this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, Math.max(250, worldEdge * 1.5));
        // Opens on the land the town owns. Every other distance stays the map's,
        // so the camera can still reach all of it.
        const own = ownedBox(grid);
        this.camera.position.set(
            own.x + own.w * 0.25,
            hero ? own.w * 0.34 : own.w * 0.62,   // hero sits low, near the horizon
            own.z + own.h * 0.55,
        );

        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.target.set(own.x, 0, own.z);
        this.controls.enableDamping = true;
        this.controls.maxPolarAngle = Math.PI / 2.2;
        this.controls.minDistance = 6;
        // Was a flat 80, which framed the old fixed 24x20 and nothing else:
        // too far out for a small town, nowhere near enough to see a large
        // one. Still bounded, so the empty plain past the hills stays off
        // screen, but bounded to the town rather than to a constant.
        this.controls.maxDistance = maxOrbit;

        // Keep panning inside the valley. The camera moves with the clamp, not
        // just the target: OrbitControls rebuilds the camera position from
        // target + offset every update, so clamping the target on its own
        // stretches that offset and rubber-bands the zoom instead of stopping
        // the pan.
        const panMargin = span * 0.25;
        const clamp = (v, hi) => Math.min(hi + panMargin, Math.max(-panMargin, v));
        this.controls.addEventListener('change', () => {
            const t = this.controls.target;
            const [x, z] = [clamp(t.x, grid.w), clamp(t.z, grid.h)];
            if (x === t.x && z === t.z) return;

            this.camera.position.x += x - t.x;
            this.camera.position.z += z - t.z;
            t.set(x, t.y, z);
        });

        if (hero) {
            // OrbitControls already knows how to orbit on its own — no bespoke
            // yaw loop needed. Each input is disabled by its own flag rather
            // than via `enabled`, whose effect on autoRotate varies by version.
            this.controls.autoRotate = true;
            this.controls.autoRotateSpeed = 0.35;
            this.controls.enableZoom = false;
            this.controls.enablePan = false;
            this.controls.enableRotate = false;
        }

        this.hemi = new THREE.HemisphereLight(0xcfe2ef, 0xb2a07c, 1.5);
        this.scene.add(this.hemi);

        // Low, warm sun from the north-west, matching the design's shadows.
        const sun = new THREE.DirectionalLight(0xfff2d8, 1.7);
        sun.position.set(grid.w / 2 - 24, 30, grid.h / 2 + 20);
        sun.target.position.set(grid.w / 2, 0, grid.h / 2);
        sun.castShadow = true;
        sun.shadow.mapSize.set(2048, 2048);
        const shadowSpan = span * 0.8;
        Object.assign(sun.shadow.camera, { left: -shadowSpan, right: shadowSpan, top: shadowSpan, bottom: -shadowSpan, far: 120 });
        sun.shadow.camera.updateProjectionMatrix();
        sun.shadow.bias = -0.0008;
        this.scene.add(sun, sun.target);
        this.sun = sun;

        const ground = new THREE.Mesh(
            new THREE.PlaneGeometry(worldEdge * 2, worldEdge * 2),
            new THREE.MeshLambertMaterial({ color: PALETTE.ground }),
        );
        ground.rotation.x = -Math.PI / 2;
        ground.position.set(grid.w / 2, 0, grid.h / 2);
        ground.receiveShadow = true;
        this.scene.add(ground);
        this.ground = ground;

        // Ring of low-poly hills around the buildable footprint — trades the
        // old endless flat plain for a bounded valley, and doubles as a
        // visual answer to "where does the town end" alongside the boundary
        // line below.
        this._buildMountains(grid, this.worldRing);

        if (grid.world) {
            this._buildTerrain(grid);
        }

        // The build grid is a tool, not scenery — the hero screens omit it.
        if (!hero) {
            this.gridLines = new THREE.LineSegments(
                new THREE.BufferGeometry(),
                new THREE.LineBasicMaterial({ color: 0xc4ad82, transparent: true, opacity: GRID_OPACITY.idle }),
            );
            this.gridEdge = new THREE.LineSegments(
                new THREE.BufferGeometry(),
                new THREE.LineBasicMaterial({ color: 0xeecd8c, transparent: true, opacity: EDGE_OPACITY.idle }),
            );
            this.scene.add(this.gridLines, this.gridEdge);
            this.drawLand();
        }

        // Blocks for sale, filled by showLand().
        this.offers = new THREE.Group();
        this.priceTags = new Map();
        this.scene.add(this.offers);

        this.structures = new THREE.Group();
        this.scene.add(this.structures);
        // The glow of lived-in houses; setSky() shows it after dark.
        this.lamps = new THREE.Group();
        this.lamps.visible = false;
        this.scene.add(this.lamps);

        this.preview = new THREE.Group();
        this.scene.add(this.preview);

        this.marks = new THREE.Group();
        this.scene.add(this.marks);

        this.ghost = new THREE.Mesh(
            UNIT_BOX,
            new THREE.MeshBasicMaterial({ color: 0xf2dca8, transparent: true, opacity: 0.45 }),
        );
        this.ghost.visible = false;
        this.scene.add(this.ghost);

        // Empty for every 1x1 placeable, so the common case draws exactly what
        // it drew before footprints existed.
        this.ghostCells = new THREE.Group();
        this.scene.add(this.ghostCells);

        this.ring = new THREE.Mesh(
            new THREE.RingGeometry(0.9, 1, 64),
            new THREE.MeshBasicMaterial({
                color: 0xeecd8c, transparent: true, opacity: 0.55, side: THREE.DoubleSide,
            }),
        );
        this.ring.rotation.x = -Math.PI / 2;
        this.ring.visible = false;
        this.scene.add(this.ring);

        this.raycaster = new THREE.Raycaster();
        this.pointer = new THREE.Vector2();
        this.hover = null;

        this.rebuild();
        this._bind(mount);
        this.resize();
    }

    /**
     * Low-poly rock/hill silhouette ringing the buildable footprint. Built
     * once from a fixed seed rather than Math.random so a given town's
     * skyline is stable across reloads instead of reshuffling itself.
     */
    _buildMountains(grid, ringRadius) {
        const cx = grid.w / 2;
        const cz = grid.h / 2;
        const count = Math.round(28 + ringRadius * 0.9);
        const matA = new THREE.MeshLambertMaterial({ color: 0xa98a63 });
        const matB = new THREE.MeshLambertMaterial({ color: 0x8f7350 });

        // Hills are sized off the ring they sit on, so they hold the same
        // apparent height whatever the town's size — at fixed sizes a large
        // town's skyline shrank to a distant pebble line. 64.8 is the ring a
        // medium (24x20) town gets, i.e. the size these numbers were drawn at.
        const k = ringRadius / 64.8;

        let seed = 1337 + grid.w * 31 + grid.h;
        const rand = () => {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            return seed / 0x7fffffff;
        };

        const group = new THREE.Group();
        for (let i = 0; i < count; i++) {
            const a = (i / count) * Math.PI * 2 + rand() * 0.15;
            const r = ringRadius + rand() * ringRadius * 0.55;
            const h = (9 + rand() * 26) * k;
            const rad = (6 + rand() * 11) * k;

            const hill = new THREE.Mesh(new THREE.ConeGeometry(rad, h, 6), rand() > 0.5 ? matA : matB);
            // Sunk slightly so the cone's flat base never shows as a seam.
            hill.position.set(cx + Math.cos(a) * r, h / 2 - 1.5 * k, cz + Math.sin(a) * r);
            hill.rotation.y = rand() * Math.PI;
            hill.receiveShadow = true;
            group.add(hill);
        }

        this.scene.add(group);
        this.mountains = group;
    }

    /** River and hills, across the whole map. They never change, so this runs once. */
    _buildTerrain(grid) {
        const river = overCells(UNIT_FLAT, RIVER, cellsWhere(grid, (x, y) => grid.terrainAt(x, y) === 'r'), (o) => {
            o.position.y = 0.006;
        });
        river.receiveShadow = true;

        const hills = overCells(UNIT_HILL, HILL, cellsWhere(grid, (x, y) => grid.terrainAt(x, y) === 'h'), (o, x, y) => {
            // Varied by cell, not by Math.random, so a reload draws the same hills.
            const r = (((x - grid.ox + 1) * 73856093 ^ (y - grid.oy + 1) * 19349663) >>> 0) % 997 / 997;
            o.scale.set(1, 0.35 + r * 0.65, 1);
            o.rotation.y = r * Math.PI * 2;
        });
        hills.castShadow = true;
        hills.receiveShadow = true;

        this.scene.add(river, hills);
    }

    /**
     * Everything that follows who owns what: the shade over land not owned, the
     * grid lines over owned land and the bright boundary around it. An open grid
     * owns everything, so it gets every line and no shade. Call again after a
     * purchase. Hero scenes show none of it.
     *
     * Not a GridHelper, which is always square and so overshoots or falls short
     * of the edge — exactly the "where can I build" confusion this answers.
     */
    drawLand() {
        if (!this.gridLines) return;

        const { grid } = this;
        const lines = [];
        const edge = [];
        // One cell side: drawn if either neighbour is owned, bright if only one
        // is. Off the map counts as not owned.
        const side = (a, b, x1, z1, x2, z2) => {
            if (a || b) lines.push(new THREE.Vector3(x1, 0.012, z1), new THREE.Vector3(x2, 0.012, z2));
            if (a !== b) edge.push(new THREE.Vector3(x1, 0.02, z1), new THREE.Vector3(x2, 0.02, z2));
        };

        for (let y = 0; y <= grid.h; y++) {
            for (let x = 0; x <= grid.w; x++) {
                const here = grid.owns(x, y);
                if (y < grid.h) side(grid.owns(x - 1, y), here, x, y, x, y + 1);
                if (x < grid.w) side(grid.owns(x, y - 1), here, x, y, x + 1, y);
            }
        }

        for (const [object, points] of [[this.gridLines, lines], [this.gridEdge, edge]]) {
            object.geometry.dispose();
            object.geometry = new THREE.BufferGeometry().setFromPoints(points);
        }

        if (this.shade) {
            this.scene.remove(this.shade);
            this.shade.dispose(); // its instance buffer; geometry and material are shared
        }
        this.shade = overCells(UNIT_FLAT, SHADE, cellsWhere(grid, (x, y) => !grid.owns(x, y)), (o) => {
            o.position.y = 0.015;
        });
        this.shade.renderOrder = -1; // under the ghost and the other see-through things
        this.scene.add(this.shade);
    }

    /**
     * Outline each block for sale and float its price over it; null clears.
     *
     * @param {Array<{id: number, price: number, affordable: boolean}>|null} offers
     */
    showLand(offers) {
        this.offers.clear();
        this.priceTags.forEach((m) => { m.map.dispose(); m.dispose(); });
        this.priceTags.clear();

        if (!offers) return;

        const { block } = this.grid.world;
        const cols = Math.floor(this.grid.w / block);

        for (const { id, price, affordable } of offers) {
            const x = (id % cols + 0.5) * block;
            const z = (Math.floor(id / cols) + 0.5) * block;

            const outline = new THREE.LineLoop(UNIT_SQUARE, affordable ? OFFER_OPEN : OFFER_SHORT);
            outline.scale.set(block - 0.4, 1, block - 0.4);
            outline.position.set(x, 0.07, z);

            // Every block costs the same at any one moment, so they share a tag.
            const key = `${price}:${affordable}`;
            if (!this.priceTags.has(key)) this.priceTags.set(key, priceTag(price, affordable));

            const label = new THREE.Sprite(this.priceTags.get(key));
            label.scale.set(0.11, 0.041, 1);
            label.position.set(x, 0.1, z);

            this.offers.add(outline, label);
        }
    }

    /**
     * Rebuild every structure from the grid.
     *
     * ponytail: one mesh per primitive, rebuilt wholesale on each placement.
     * At 24x20 that is low thousands of meshes and holds fine; if the grid or
     * the detail grows, merge per-cell geometry or move to InstancedMesh keyed
     * by (colour, primitive) before optimising anything else.
     */
    rebuild() {
        // No dispose pass: every mesh shares one of the three unit geometries,
        // so disposing them here only forced a re-upload of the whole town on
        // the very next frame.
        this.structures.clear();
        this.lamps.clear();

        for (let y = 0; y < this.grid.h; y++) {
            for (let x = 0; x < this.grid.w; x++) {
                const cell = this.grid.at(x, y);
                // A large building is drawn once, at its anchor. The cells it
                // covers hold no type of their own, so describeCell() would
                // already give nothing — this says why out loud.
                if (cell.anchor) continue;

                const shape = describeCell(this.grid, x, y, this.ruinedAt, this.starves);
                if (!shape.length) continue;

                const { scale = 1, lift = 1 } = this.grid.sizeOf(cell);
                const turn = (cell.rotation * Math.PI) / 180;
                const n = this.grid.footprintOf(cell);

                for (const p of shape) {
                    this.structures.add(this._mesh(p, x, y, turn, scale, lift, n));
                    if (!p.lamp) continue;

                    // Drawn over the dark window, a little proud of it.
                    const glow = this._mesh(p, x, y, turn, scale, lift, n);
                    glow.material = GLOW;
                    glow.scale.multiplyScalar(1.35);
                    glow.castShadow = glow.receiveShadow = false;
                    this.lamps.add(glow);
                }
            }
        }
    }

    /**
     * One primitive → one mesh, positioned in world space.
     *
     * @param {number} turn  radians about Y — the door side, from Grid#recompute
     * @param {number} s     footprint multiplier from the size variant
     * @param {number} lift  height multiplier from the size variant
     * @param {number} n     footprint span in cells: the structure is drawn once,
     *                       centred on its whole n-by-n block
     */
    _mesh(p, cellX, cellY, turn = 0, s = 1, lift = 1, n = 1) {
        const mesh = primitiveMesh(p, s, lift);

        // Spin the primitive about the cell centre so the whole structure turns
        // as one — the door has to end up on the road side, not just the mesh.
        if (turn) {
            const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
            const { x, z } = mesh.position;
            mesh.position.x = x * cos + z * sin;
            mesh.position.z = -x * sin + z * cos;
            mesh.rotation.y = turn;
        }

        // Cell-local → world. The anchor cell (x,y) spans [x, x+1], so an n-cell
        // block spans [x, x+n] and its centre is x + n/2 — which is the old
        // +0.5 for everything that is still 1x1.
        mesh.position.x += cellX + n / 2;
        mesh.position.z += cellY + n / 2;

        return mesh;
    }

    /**
     * Arm the placement preview for a tool, or clear it with a null toolId.
     *
     * @param {string|null} toolId  a placeable id, 'demolish' or 'land'
     * @param {object} placeables   the catalog, from the boot payload
     * @param {object} sizes        config('sultanate.sizes'), for the multipliers
     * @param {string} size         the selected tier
     */
    setGhost(toolId, placeables, sizes = {}, size = 'medium') {
        // Buying land previews nothing under the pointer: showLand() does its drawing.
        this.ghostTool = toolId === 'land' ? null : toolId;
        this.ghost.visible = false;
        this.ghostCells.clear();

        // Building is exactly when the border matters most — brighten the
        // boundary line and the interior grid so it reads at a glance instead
        // of requiring a close look. Absent on hero scenes, which skip
        // _buildGridLines() entirely.
        if (this.gridEdge) {
            this.gridEdge.material.opacity = toolId ? EDGE_OPACITY.building : EDGE_OPACITY.idle;
            this.gridLines.material.opacity = toolId ? GRID_OPACITY.building : GRID_OPACITY.idle;
        }

        if (!this.ghostTool) return;

        const p = placeables[toolId];

        // Demolish is a tool but not a placeable — nothing to preview, so the
        // ghost becomes a low rust pad sitting over whatever is being removed.
        this.ghostRemove = !p;
        this.ghostBox = p
            ? ghostBox(p.building ?? toolId, p.sizes ? (sizes[size] ?? {}) : {})
            : { w: 0.9, h: 0.14 };
        // Read off the grid rather than the size row directly, so the ghost and
        // Grid#place cannot disagree about how much room this needs.
        this.ghostSpan = this.grid.footprintFor(toolId, size);
        this.ghostSize = size;

        // The tier can change while the pointer is already sitting on a cell,
        // and a preview that only catches up on the next mouse move is the same
        // bug as no preview at all.
        if (this.hover) this._updateHover();
    }

    /**
     * Light up which cells a water source would actually reach.
     *
     * Water only connects orthogonally along channels, so a house one diagonal
     * step from a channel is genuinely dry — correct, but impossible to see.
     * This shows the reach before the money is spent instead of relaxing the
     * rule into diagonals, which would make the whole routing puzzle mush.
     *
     * @param {Uint8Array|null} after  wet mask if the tool were placed here
     * @param {Uint8Array|null} before the current wet mask
     */
    showWaterPreview(after, before) {
        // Nothing to dispose: every plate shares UNIT_PLATE and the two
        // preview materials.
        this.preview.clear();

        if (!after) return;

        for (let i = 0; i < after.length; i++) {
            if (!after[i]) continue;

            const plate = new THREE.Mesh(
                UNIT_PLATE,
                before?.[i] ? PREVIEW_HELD : PREVIEW_GAINED,
            );
            plate.rotation.x = -Math.PI / 2;
            plate.position.set((i % this.grid.w) + 0.5, 0.05, Math.floor(i / this.grid.w) + 0.5);
            this.preview.add(plate);
        }
    }

    /**
     * Light and sky for sky.js's clock; `haze` is the sand in the air on the day
     * of a sandstorm. Never called for a backdrop, which stays in daylight.
     */
    setSky(sky, haze) {
        const { w, h } = this.grid;
        this.sun.color.set(sky.sun);
        this.sun.intensity = sky.sunPower;
        this.sun.position.set(w / 2 + 31 * Math.cos(sky.azimuth), sky.height, h / 2 + 31 * Math.sin(sky.azimuth));
        this.hemi.intensity = sky.hemiPower;
        this.hemi.color.set(sky.skyLight);
        this.hemi.groundColor.set(sky.groundLight);

        GLOW.opacity = sky.lamps;
        this.lamps.visible = sky.lamps > 0;

        const { fog } = this.scene;
        fog.color.set(sky.fog);
        fog.near = haze ? this.worldRing * 0.2 : this.worldRing;
        fog.far = haze ? this.worldRing * 1.2 : this.fogFar;

        const [a, b, c, d] = sky.sky;
        const background = `linear-gradient(${a} 0%, ${b} 34%, ${c} 62%, ${d} 100%)`;
        // Most frames are full day or night: no style write then.
        if (background !== this.background) {
            this.background = background;
            this.mount.style.background = background;
        }
    }

    /**
     * Float a mark over each house left unprotected; `[]` clears them.
     *
     * @param {{x: number, y: number}[]} houses top-left cells
     */
    showExposed(houses) {
        this.marks.clear();

        for (const { x, y } of houses) {
            const n = this.grid.footprintOf(this.grid.at(x, y));
            const mark = new THREE.Mesh(MARK, MARK_RUST);
            mark.position.set(x + n / 2, 1.2 + 0.4 * (n - 1), y + n / 2);
            this.marks.add(mark);
        }
    }

    /**
     * Draw the coverage circle for a selected building, or hide it.
     *
     * @param {number} n footprint span — the ring is centred on the whole block,
     *        matching where Grid#sources measures the radius from.
     */
    showCoverage(x, y, radius, n = 1) {
        if (!radius) {
            this.ring.visible = false;
            return;
        }
        this.ring.geometry.dispose();
        this.ring.geometry = new THREE.RingGeometry(radius - 0.12, radius, 96);
        this.ring.position.set(x + n / 2, 0.06, y + n / 2);
        this.ring.visible = true;
    }

    _bind(mount) {
        this.mount = mount;
        this._ro = new ResizeObserver(() => this.resize());
        this._ro.observe(mount);

        // A hero backdrop takes no input at all, so it wires up no pointer
        // handlers — clicks fall through to the copy sitting on top of it.
        if (this.hero) return;

        const el = this.renderer.domElement;
        const tap = createTap();
        let touching = false;
        const aim = (e) => {
            const r = el.getBoundingClientRect();
            this.pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
            this.pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
            this._updateHover();
        };

        el.addEventListener('pointermove', aim);
        el.addEventListener('pointerdown', (e) => { touching = e.pointerType === 'touch'; });
        el.addEventListener('pointercancel', (e) => tap.cancel(e.pointerId));

        /*
         * Left button only, on both ends of the gesture.
         *
         * Without this the right button ran the whole placement path and *then*
         * the contextmenu handler below cancelled the tool — events fire
         * pointerdown → pointerup → contextmenu, so "right-click to cancel" put
         * a building down before it cancelled anything. The button has to be
         * rejected at the source rather than guarded inside onPick: pointerup is
         * where the click is decided, and there is exactly one of it.
         */
        const leftOnly = (fn) => (e) => { if (e.button === 0) fn(e); };

        el.addEventListener('pointerdown', leftOnly((e) => {
            tap.down(e.pointerId, e.clientX, e.clientY, e.pointerType, e.isPrimary);
        }));

        el.addEventListener('pointerup', leftOnly((e) => {
            if (!tap.up(e.pointerId, e.clientX, e.clientY)) return;
            // A finger never hovers, so the cell is found where it lifted.
            aim(e);
            if (this.hover) this.onPick(this.hover, e.shiftKey);
        }));

        // Right-click drops whatever tool is held, and is now the *only* thing
        // the right button does here. The browser menu over a game canvas is
        // never what was wanted, and cancelling is the gesture every builder
        // already has in their fingers.
        el.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            // A long press also lands here; on a touch screen it cancels nothing.
            if (!touching) this.onCancel();
        });

        el.addEventListener('pointerleave', () => {
            this.hover = null;
            this.ghost.visible = false;
            this.ghostCells.clear();
            this.onHover(null);
        });
    }

    _updateHover() {
        const was = this.hover;
        // Only tell the listener when the cell under the pointer actually
        // changes — the preview is a full grid walk, not something to redo on
        // every pixel of mouse movement.
        const changed = (next) => {
            if (String(was) !== String(next)) this.onHover(next);
        };

        this.raycaster.setFromCamera(this.pointer, this.camera);
        const hit = this.raycaster.intersectObject(this.ground)[0];

        if (!hit) {
            this.hover = null;
            this.ghost.visible = false;
            this.ghostCells.clear();
            changed(null);
            return;
        }

        const x = Math.floor(hit.point.x);
        const y = Math.floor(hit.point.z);

        if (!this.grid.inBounds(x, y)) {
            this.hover = null;
            this.ghost.visible = false;
            this.ghostCells.clear();
            changed(null);
            return;
        }

        this.hover = [x, y];
        changed(this.hover);

        if (!this.ghostTool) {
            this.ghost.visible = false;
            this.ghostCells.clear();
            return;
        }

        // Every cell of the footprint has to be clear, and a block hanging off
        // the edge of the map is refused the same way an occupied one is.
        const n = this.ghostSpan ?? 1;
        const free = this.grid.canPlace(x, y, this.ghostTool, this.ghostSize);
        this.ghostCells.clear();

        for (let dy = 0; dy < n; dy++) {
            for (let dx = 0; dx < n; dx++) {
                const [cx, cy] = [x + dx, y + dy];

                if (n === 1 || !this.grid.inBounds(cx, cy)) continue;

                const open = this.grid.isFree(cx, cy);

                // Which cell is in the way, not merely that one is.
                const pad = new THREE.Mesh(
                    FOOTPRINT_PLATE,
                    open ? FOOTPRINT_FREE : FOOTPRINT_BLOCKED,
                );
                pad.rotation.x = -Math.PI / 2;
                pad.position.set(cx + 0.5, 0.045, cy + 0.5);
                this.ghostCells.add(pad);
            }
        }

        // Demolish spans one cell (it is not a placeable, so it has no tier), and
        // a cell covered by a 2x2 is occupied — so hovering any quarter of one
        // shows rust, which is exactly what clicking there does. Occupied, not
        // "not free": river, hill and unowned cells are neither.
        const { w, h } = this.ghostBox;
        this.ghost.scale.set(w, h, w);
        // Centred on the whole block — the same x + n/2 the real mesh uses.
        this.ghost.position.set(x + n / 2, h / 2, y + n / 2);
        // Amber means "this will land here"; rust means "this cell will change
        // in a way you cannot undo" — occupied while placing, and the target
        // itself while demolishing. An empty cell in demolish mode is inert.
        this.ghost.material.color.setHex(
            this.ghostRemove
                ? (this.grid.isOccupied(x, y) ? 0xb0574a : 0x6a5c46)
                : (free ? 0xf2dca8 : 0xb0574a),
        );
        this.ghost.visible = true;
    }

    resize() {
        const { clientWidth: w, clientHeight: h } = this.mount;
        if (!w || !h) return;
        this.renderer.setSize(w, h);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
    }

    render() {
        this.controls.update();
        this.renderer.render(this.scene, this.camera);
    }
}
