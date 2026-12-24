/**
 * Structure geometry, as plain data.
 *
 * Every placeable is described as a list of primitives — box, cylinder, dome —
 * in cell-local space: the cell centre is (0,0) in X/Z, the ground is y=0, and
 * `y` on a primitive is its BASE, not its centre. scene.js turns these into
 * meshes; nothing here imports Three.js, so it runs (and is tested) under node.
 *
 * Forms and palette follow the Claude Design mockup's canvas renderer — the
 * parapets, setback upper storeys, dome-on-drum and minaret are what make the
 * town read as Sultanate rather than a box field.
 */

/* ── palette, lifted from the design ──────────────────────────────────── */

export const PALETTE = {
    ground: 0xd6c39a,
    road: 0xc2a87d,
    plaza: 0xcec2a2,
    parapet: 0xf0e3c3,
    wood: 0x6f4e33,
    dark: 0x3b2c20,
    stone: 0xcfc3a6,
    dome: 0xe8d7b2,
    gold: 0xc9a24a,
    indigo: 0x2f4d72,
    terra: 0xad5330,
    cream: 0xe6d6b6,
    water: 0x2f7fae,
    silt: 0x9c8869,
    trough: 0xb6a684,
    rubble: 0xa08e77,
    palmTrunk: 0x7a5b3a,
    palmLeaf: 0x6f7c46,
    herb: 0x6f7c46,
    dull: 0x857d72, // the awning of a souk with no supplies
};

const PLASTER = [0xecdcba, 0xe3d0ac, 0xd9c49f, 0xcbb188];
const FADED = [0xb3a082, 0xa5927a, 0xbcaa8d];

/* ── deterministic per-cell randomness ────────────────────────────────── */

/**
 * mulberry32. Seeded from the cell so a house keeps its shape across the full
 * scene rebuild that follows every placement — otherwise the town would
 * reshuffle itself every time you laid a road.
 */
export function rng(seed) {
    let a = seed | 0;
    return function () {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export const seedFor = (x, y) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) | 0;

const pick = (r, list) => list[Math.floor(r() * list.length)];

/* ── primitive constructors ───────────────────────────────────────────── */

const box = (x, y, z, w, h, d, color) => ({ t: 'box', x, y, z, w, h, d, color });
const cyl = (x, y, z, r, h, color) => ({ t: 'cyl', x, y, z, r, h, color });
const dome = (x, y, z, r, color) => ({ t: 'dome', x, y, z, r, color });

/* ── the structures ───────────────────────────────────────────────────── */

/**
 * A collapsed house: three broken wall stubs and scattered rubble, following
 * the design's ruin geometry. No roof, no door, nothing standing above waist
 * height — it has to read as gone at a glance from across the map.
 */
function ruin(r) {
    const out = [
        box(0, 0, -0.36, 0.86, 0.75 + r() * 0.3, 0.14, FADED[1]),
        box(-0.36, 0, 0.05, 0.14, 0.5 + r() * 0.3, 0.68, FADED[2]),
        box(0.18, 0, 0.36, 0.43, 0.35, 0.14, FADED[0]),
    ];

    for (let i = 0; i < 4; i++) {
        const w = 0.2 + r() * 0.18;
        out.push(box(
            (r() - 0.5) * (0.82 - w),
            0,
            (r() - 0.5) * (0.82 - w),
            w,
            0.1 + r() * 0.12,
            w,
            PALETTE.rubble,
        ));
    }

    return out;
}

/**
 * Flat-roofed mudbrick house with a parapet, per the design.
 *
 * @param {number} wear 0..1 — how far through its decay the house is. Losing
 *        water bleaches it at once (that is the alarm), but the cracks arrive
 *        gradually, so decline reads as a process rather than a state flip.
 * @param {boolean} [lit] somebody lives here: its windows and door lantern are
 *        marked `lamp`, for the glow the scene gives them after dark
 */
function house(r, dry, wear = 0, lit = false) {
    const out = [];
    const lamp = (part) => (lit && !dry ? { ...part, lamp: true } : part);
    const pal = dry ? FADED : PLASTER;
    const w = 0.86;
    const d = 0.86;
    const stories = r() < 0.34 ? 2 : 1;
    const h = stories * 0.92 + r() * 0.12;

    out.push(box(0, 0, 0, w, h, d, pick(r, pal)));

    // Parapet: four thin walls ringing the roof. This silhouette is most of
    // what makes the roofline read as North African rather than suburban.
    const pc = dry ? FADED[2] : PALETTE.parapet;
    const t = 0.1;
    out.push(box(0, h, -(d - t) / 2, w, 0.2, t, pc));
    out.push(box(0, h, (d - t) / 2, w, 0.2, t, pc));
    out.push(box(-(w - t) / 2, h, 0, t, 0.2, d, pc));
    out.push(box((w - t) / 2, h, 0, t, 0.2, d, pc));

    // Setback upper volume on some two-storey houses.
    if (stories === 2 && r() < 0.6) {
        const uw = w * (0.45 + r() * 0.2);
        const ud = d * (0.5 + r() * 0.25);
        out.push(box((r() - 0.5) * (w - uw), h + 0.2, (r() - 0.5) * (d - ud), uw, 0.7, ud, pick(r, pal)));
    }

    // Door and windows as shallow dark insets on the outward faces.
    out.push(box(0, 0, d / 2, w * 0.24, 0.5, 0.04, PALETTE.dark));
    out.push(lamp(box(w / 2, 0.55, (r() - 0.5) * (d - 0.4), 0.04, 0.22, 0.18, PALETTE.dark)));
    if (r() < 0.6) {
        out.push(lamp(box((r() - 0.5) * (w - 0.4), 0.55, -d / 2, 0.18, 0.22, 0.04, PALETTE.dark)));
    }
    // A lantern by the door, left unlit where nobody is.
    if (!dry) out.push(lamp(box(w * 0.22, 0.46, d / 2 + 0.03, 0.07, 0.11, 0.05, PALETTE.wood)));

    // Past halfway the render starts to fail visibly: render falls off the
    // walls in patches, and the parapet loses teeth. Not a number in a panel —
    // the point is that a quarter in trouble looks wrong from across the map.
    if (wear >= 0.5) {
        const n = wear >= 0.8 ? 4 : 2;
        for (let i = 0; i < n; i++) {
            const hi = 0.18 + r() * (h - 0.3);
            out.push(box((r() - 0.5) * (w - 0.3), hi, d / 2, 0.1 + r() * 0.14, 0.1 + r() * 0.2, 0.03, FADED[i % 3]));
        }
        out.push(box((r() - 0.5) * (w - 0.24), h, (d - t) / 2, 0.16, 0.2, t * 1.02, PALETTE.rubble));
    }

    // A dry house is a house people are leaving — no roof life on it.
    if (dry) return out;

    const prop = r();
    if (prop < 0.4) {
        out.push(cyl((r() - 0.5) * 0.5, h + 0.2, (r() - 0.5) * 0.5, 0.09, 0.17, PALETTE.terra));
    } else if (prop < 0.62) {
        // Laundry line: two posts and a hanging sheet.
        out.push(box(-0.28, h + 0.2, 0, 0.04, 0.42, 0.04, PALETTE.wood));
        out.push(box(0.28, h + 0.2, 0, 0.04, 0.42, 0.04, PALETTE.wood));
        out.push(box(0, h + 0.44, 0, 0.24, 0.16, 0.02, r() < 0.5 ? PALETTE.indigo : PALETTE.terra));
    }
    if (r() < 0.12) out.push(dome(0, h + 0.2, 0, 0.26, PALETTE.dome));

    return out;
}

/** Stone well head: apron, ring, water, and the beam the bucket hangs from. */
function well() {
    return [
        box(0, 0, 0, 0.98, 0.04, 0.98, PALETTE.stone),
        cyl(0, 0.04, 0, 0.3, 0.34, PALETTE.stone),
        cyl(0, 0.38, 0, 0.25, 0.02, 0x123f5c),
        box(-0.3, 0, 0, 0.06, 1.1, 0.06, PALETTE.wood),
        box(0.3, 0, 0, 0.06, 1.1, 0.06, PALETTE.wood),
        box(0, 1.1, 0, 0.66, 0.06, 0.06, PALETTE.wood),
        box(0, 0.78, 0, 0.09, 0.14, 0.09, PALETTE.wood),
    ];
}

/**
 * Souk stall: counter, goods, four posts and a bright awning.
 *
 * @param {number} cloth awning colour — the one thing that separates the
 *        trade categories. A palette swap rather than three geometries: they
 *        are the same stall selling different things, and a distinct silhouette
 *        would imply a distinct building, which economically they are not.
 */
function souk(r, cloth) {
    const out = [
        box(0, 0, 0, 0.9, 0.02, 0.9, PALETTE.plaza),
        box(0, 0.02, -0.12, 0.62, 0.24, 0.36, PALETTE.wood),
        box(0, 0.26, -0.12, 0.62, 0.07, 0.3, [PALETTE.terra, PALETTE.gold, PALETTE.indigo][Math.floor(r() * 3)]),
    ];
    for (const [ox, oz] of [[-0.29, -0.28], [0.29, -0.28], [-0.29, 0.24], [0.29, 0.24]]) {
        out.push(box(ox, 0, oz, 0.04, 0.62, 0.04, PALETTE.wood));
    }
    out.push(box(0, 0.62, -0.02, 0.72, 0.05, 0.68, cloth));
    for (let i = 0; i < 2 + Math.floor(r() * 2); i++) {
        out.push(box((r() - 0.5) * 0.5, 0, 0.3 + r() * 0.1, 0.16, 0.14, 0.16, i % 2 ? PALETTE.wood : PALETTE.stone));
    }
    return out;
}

/* Producers: placeholder shapes, one silhouette each. */

/** Date grove: a low wall, palms in a row and the harvest in baskets. */
function dateGrove() {
    const out = [
        box(0, 0, 0, 0.96, 0.03, 0.96, PALETTE.ground),
        box(0, 0, -0.45, 0.96, 0.12, 0.05, PALETTE.trough),
    ];
    for (const x of [-0.28, 0, 0.28]) {
        out.push(cyl(x, 0.03, -0.18, 0.04, 0.9, PALETTE.palmTrunk));
        out.push(dome(x, 0.93, -0.18, 0.15, PALETTE.palmLeaf));
        out.push(cyl(x, 0.03, 0.26, 0.09, 0.14, PALETTE.terra));
    }
    return out;
}

/** Livestock farm: a fenced pen, a shed, and pale backs inside. */
function livestockFarm() {
    const out = [
        box(0, 0, 0, 0.96, 0.03, 0.96, PALETTE.trough),
        box(0, 0.03, -0.3, 0.8, 0.42, 0.28, PALETTE.wood),
    ];
    for (const s of [-0.45, 0.45]) {
        out.push(box(s, 0.03, 0, 0.04, 0.22, 0.94, PALETTE.wood));
    }
    out.push(box(0, 0.03, 0.45, 0.86, 0.22, 0.04, PALETTE.wood));
    for (const [x, z] of [[-0.22, 0.04], [0.14, 0.16], [0.24, -0.04]]) {
        out.push(box(x, 0.03, z, 0.2, 0.18, 0.13, PALETTE.cream));
        out.push(box(x + 0.12, 0.15, z, 0.07, 0.09, 0.07, PALETTE.dark));
    }
    return out;
}

/** Camel yard: a trough and two tall, humped animals. */
function camelYard() {
    const out = [
        box(0, 0, 0, 0.96, 0.03, 0.96, PALETTE.ground),
        box(0, 0.03, 0.36, 0.6, 0.1, 0.16, PALETTE.stone),
    ];
    for (const [x, z] of [[-0.18, -0.22], [0.16, 0.08]]) {
        for (const ox of [-0.11, 0.11]) out.push(box(x + ox, 0.03, z, 0.05, 0.3, 0.09, PALETTE.palmTrunk));
        out.push(box(x, 0.33, z, 0.34, 0.16, 0.14, PALETTE.rubble));
        out.push(dome(x, 0.49, z, 0.09, PALETTE.rubble));
        out.push(box(x + 0.2, 0.45, z, 0.07, 0.3, 0.07, PALETTE.rubble));
    }
    return out;
}

/** Fishing dock: a plank deck over water, a shed, and a boat's mast. */
function fishingDock() {
    return [
        box(0, 0, 0, 0.96, 0.02, 0.96, PALETTE.water),
        box(0, 0.02, -0.18, 0.9, 0.1, 0.5, PALETTE.wood),
        box(-0.24, 0.12, -0.26, 0.34, 0.36, 0.3, PALETTE.cream),
        box(0.06, 0.02, 0.28, 0.56, 0.14, 0.22, PALETTE.dark),
        box(0.06, 0.16, 0.28, 0.04, 0.7, 0.04, PALETTE.wood),
        box(0.18, 0.42, 0.28, 0.2, 0.34, 0.02, PALETTE.parapet),
    ];
}

/** Watchtower: tapering shaft, gallery, crenellations, banner. */
function watchtower() {
    const out = [
        cyl(0, 0, 0, 0.4, 4.6, PLASTER[2]),
        cyl(0, 2.6, 0, 0.44, 0.16, PALETTE.parapet),
        cyl(0, 4.6, 0, 0.5, 0.3, PALETTE.parapet),
    ];
    for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        out.push(box(Math.cos(a) * 0.44, 4.9, Math.sin(a) * 0.44, 0.12, 0.24, 0.12, PALETTE.parapet));
    }
    out.push(box(0, 0, 0.38, 0.2, 0.5, 0.05, PALETTE.dark));
    out.push(box(0, 5.14, 0, 0.04, 0.6, 0.04, PALETTE.wood));
    out.push(box(0.16, 5.5, 0, 0.3, 0.2, 0.03, PALETTE.terra));
    return out;
}

/** Friday mosque: hall, dome on a drum, gold finial, and a minaret beside it. */
function mosque() {
    return [
        box(-0.08, 0, 0, 0.72, 0.9, 0.86, PLASTER[0]),
        box(-0.08, 0.9, -0.38, 0.72, 0.16, 0.1, PALETTE.parapet),
        box(-0.08, 0.9, 0.38, 0.72, 0.16, 0.1, PALETTE.parapet),
        box(-0.4, 0.9, 0, 0.1, 0.16, 0.86, PALETTE.parapet),
        box(0.24, 0.9, 0, 0.1, 0.16, 0.86, PALETTE.parapet),
        cyl(-0.08, 1.06, 0, 0.26, 0.14, PALETTE.parapet),
        dome(-0.08, 1.2, 0, 0.26, PALETTE.dome),
        cyl(-0.08, 1.46, 0, 0.03, 0.18, PALETTE.gold),
        box(-0.08, 0, 0.46, 0.5, 0.1, 0.06, PALETTE.stone),
        // Minaret — tall, not wide, so it stays inside the cell footprint.
        // The balcony is the widest part, so it sets how far out it can sit.
        cyl(0.33, 0, 0.3, 0.12, 0.12, PALETTE.stone),
        cyl(0.33, 0.12, 0.3, 0.09, 2.5, PLASTER[1]),
        cyl(0.33, 2.5, 0.3, 0.14, 0.1, PALETTE.parapet),
        dome(0.33, 2.6, 0.3, 0.1, PALETTE.dome),
    ];
}

/**
 * Hakim's house. Invented — the design has no clinic building — so it borrows
 * the domestic vocabulary and marks itself with a herb awning and a small dome.
 */
function hakim() {
    return [
        box(0, 0, 0, 0.8, 0.86, 0.8, PLASTER[1]),
        box(0, 0.86, -0.35, 0.8, 0.16, 0.1, PALETTE.parapet),
        box(0, 0.86, 0.35, 0.8, 0.16, 0.1, PALETTE.parapet),
        cyl(0, 1.02, 0, 0.22, 0.1, PALETTE.parapet),
        dome(0, 1.12, 0, 0.22, PALETTE.dome),
        box(0, 0, 0.4, 0.22, 0.5, 0.04, PALETTE.dark),
        // Awning stays inside the cell — neighbours butt straight up against it.
        box(-0.3, 0.5, 0.4, 0.06, 0.06, 0.1, PALETTE.wood),
        box(0.3, 0.5, 0.4, 0.06, 0.06, 0.1, PALETTE.wood),
        box(0, 0.56, 0.4, 0.7, 0.04, 0.18, PALETTE.herb),
        cyl(-0.28, 0, 0.3, 0.07, 0.16, PALETTE.terra),
        cyl(0.28, 0, 0.3, 0.07, 0.16, PALETTE.terra),
    ];
}

/**
 * Palm garden: a low wall, two or three date palms and some herb beds.
 *
 * Needs no water and no road — it is the one thing that can be dropped into
 * dead ground, which is exactly what makes it useful filler between quarters.
 */
function garden(r) {
    const out = [
        box(0, 0, 0, 0.96, 0.03, 0.96, PALETTE.plaza),
        box(0, 0, -0.46, 0.96, 0.14, 0.04, PALETTE.stone),
        box(0, 0, 0.46, 0.96, 0.14, 0.04, PALETTE.stone),
    ];

    for (let i = 0; i < 2 + Math.floor(r() * 2); i++) {
        const px = (r() - 0.5) * 0.5;
        const pz = (r() - 0.5) * 0.5;
        const trunk = 0.7 + r() * 0.5;

        out.push(cyl(px, 0, pz, 0.05, trunk, PALETTE.palmTrunk));
        // Fronds: a squashed dome reads as a canopy from the game's camera
        // angle and costs one primitive instead of eight leaf boxes.
        out.push(dome(px, trunk, pz, 0.2 + r() * 0.05, PALETTE.palmLeaf));
    }

    for (let i = 0; i < 3; i++) {
        out.push(box((r() - 0.5) * 0.6, 0.03, 0.28 + r() * 0.12, 0.18, 0.07, 0.14, PALETTE.herb));
    }

    return out;
}

/** School: a low hall behind an arched walk, with a bench in its shade. */
function school() {
    const out = [
        box(0, 0, 0, 0.96, 0.03, 0.96, PALETTE.plaza),
        box(0, 0.03, -0.2, 0.9, 0.62, 0.48, PLASTER[0]),
        box(0, 0.65, -0.2, 0.92, 0.1, 0.5, PALETTE.parapet),
        box(0, 0.03, 0.05, 0.18, 0.4, 0.03, PALETTE.dark),
        // The walk's roof, and the arches' posts under its front edge.
        box(0, 0.53, 0.2, 0.9, 0.08, 0.3, PALETTE.parapet),
        box(-0.27, 0.03, 0.3, 0.18, 0.1, 0.1, PALETTE.wood),
    ];
    for (const x of [-0.42, -0.14, 0.14, 0.42]) out.push(cyl(x, 0.03, 0.31, 0.035, 0.5, PALETTE.stone));
    return out;
}

/** Library: a tall hall under a dome, its door between two columns. */
function library() {
    return [
        box(0, 0, 0, 0.96, 0.03, 0.96, PALETTE.plaza),
        box(0, 0.03, -0.1, 0.82, 0.78, 0.66, PLASTER[1]),
        box(0, 0.81, -0.1, 0.88, 0.1, 0.72, PALETTE.parapet),
        dome(0, 0.91, -0.1, 0.27, PALETTE.indigo),
        box(0, 0.03, 0.24, 0.2, 0.5, 0.03, PALETTE.dark),
        cyl(-0.22, 0.03, 0.31, 0.045, 0.62, PALETTE.stone),
        cyl(0.22, 0.03, 0.31, 0.045, 0.62, PALETTE.stone),
        box(0, 0.65, 0.29, 0.62, 0.08, 0.14, PALETTE.parapet),
    ];
}

/** City hall: two storeys, a wide door and a flag above the roof. */
function cityHall() {
    return [
        box(0, 0, 0, 0.96, 0.03, 0.96, PALETTE.stone),
        box(0, 0.03, -0.04, 0.84, 0.9, 0.76, PLASTER[0]),
        box(0, 0.93, -0.04, 0.9, 0.08, 0.82, PALETTE.parapet),
        box(0, 1.01, -0.04, 0.66, 0.72, 0.58, PLASTER[1]),
        box(0, 1.73, -0.04, 0.72, 0.14, 0.64, PALETTE.parapet),
        box(0, 0.03, 0.35, 0.26, 0.56, 0.03, PALETTE.dark),
        box(-0.16, 1.2, 0.26, 0.12, 0.28, 0.03, PALETTE.dark),
        box(0.16, 1.2, 0.26, 0.12, 0.28, 0.03, PALETTE.dark),
        cyl(0, 1.87, -0.04, 0.025, 0.9, PALETTE.wood),
        box(0.15, 2.5, -0.04, 0.28, 0.2, 0.02, PALETTE.indigo),
    ];
}

/** Dirt road: a flat pad just clear of the ground plane. */
function road() {
    return [box(0, 0, 0, 1, 0.03, 1, PALETTE.road)];
}

/**
 * Irrigation channel: a trough with water sitting inside it. When the channel
 * is out of a well's reach it silts up, which is the whole point of the game.
 *
 * Autotiled. Rather than a lookup table of 16 hand-authored variants, the mask
 * drives one arm per connected side out of a shared hub — which produces the
 * straight run, corner, T and cross for free, and the isolated basin too.
 *
 * @param {number} mask bitmask from Grid#autotileMask: 1 south, 2 east, 4 north, 8 west
 */
function channel(wet, mask = 0) {
    const lip = wet ? PALETTE.trough : 0xa8926f;
    const fill = wet ? PALETTE.water : PALETTE.silt;

    const HUB = 0.5;      // the basin, and the width of every arm
    const INNER = 0.3;    // the water running down the middle

    const out = [
        box(0, 0, 0, HUB, 0.06, HUB, lip),
        box(0, 0.04, 0, INNER, 0.04, INNER, fill),
    ];

    // SIDES order: south (+z), east (+x), north (−z), west (−x). Each arm runs
    // from the cell centre out to the cell edge, so it always meets both the
    // hub and the neighbour's arm without a seam to line up.
    [[0, 1], [1, 0], [0, -1], [-1, 0]].forEach(([dx, dz], bit) => {
        if (!(mask & (1 << bit))) return;

        out.push(box(dx * 0.25, 0, dz * 0.25, dx ? 0.5 : HUB, 0.06, dz ? 0.5 : HUB, lip));
        out.push(box(dx * 0.25, 0.04, dz * 0.25, dx ? 0.5 : INNER, 0.04, dz ? 0.5 : INNER, fill));
    });

    return out;
}

/* ── levels ───────────────────────────────────────────────────────────── */

const FLOOR_H = 0.55;

/**
 * One extra floor per level above the first, for houses and souks only. Stacked
 * on top of the finished shape, so level 1 is untouched and nothing here draws
 * from the cell's rng. Each floor is narrower than the one under it, or two
 * would read as one tall block.
 */
function addFloors(kind, prims, level, starved) {
    const stall = kind.startsWith('souk_');
    if (!stall && kind !== 'housing') return prims;

    // A house builds on its walls, in its parapet's colour so the new floor
    // stands out from the plaster; a stall builds above its awning.
    const base = stall ? 0.67 : prims[0].h;
    const z = stall ? -0.02 : 0;
    // A starved stall's floors dull with it: they cover most of the awning.
    const color = stall ? (starved ? PALETTE.dull : PALETTE.cream) : prims[1].color;

    for (let i = 0; i < level - 1; i++) {
        const w = 0.6 - 0.12 * i;
        prims.push(box(0, base + i * FLOOR_H, z, w, FLOOR_H, w, color));
    }

    return prims;
}

/* ── entry point ──────────────────────────────────────────────────────── */

/** A souk with its awning colour, dulled while it has no supplies. */
function stall(cloth) {
    return (r, c) => souk(r, c.starved ? PALETTE.dull : cloth);
}

const BUILDERS = {
    road: () => road(),
    channel: (r, c) => channel(c.watered, c.mask),
    housing: (r, c) => (c.ruined ? ruin(r) : house(r, !c.watered, c.wear, c.lit)),
    well: () => well(),
    // One stall, four awnings. Keyed by building type, which is what a saved
    // service tile carries back.
    souk_meat: stall(PALETTE.terra),
    souk_wool: stall(PALETTE.indigo),
    souk_dates: stall(PALETTE.gold),
    souk_fish: stall(PALETTE.water),
    date_grove: () => dateGrove(),
    livestock_farm: () => livestockFarm(),
    camel_yard: () => camelYard(),
    fishing_dock: () => fishingDock(),
    watchtower: () => watchtower(),
    hakim: () => hakim(),
    mosque: () => mosque(),
    school: () => school(),
    library: () => library(),
    city_hall: () => cityHall(),
    garden: (r) => garden(r),
};

/**
 * Describe one structure as primitives.
 *
 * @param {string} kind  a key of BUILDERS
 * @param {{x:number, y:number, watered:boolean, ruined:boolean, wear:number, mask:number, level:number,
 *          starved:boolean, lit:boolean}} cell
 * @returns {Array<object>} primitives in cell-local space, empty if unknown
 */
export function describe(kind, cell = {}) {
    const builder = BUILDERS[kind];
    if (!builder) return [];

    const { x = 0, y = 0, watered = true, ruined = false, wear = 0, mask = 0, level = 1, starved = false, lit = false } = cell;
    const prims = builder(rng(seedFor(x, y)), { watered, ruined, wear, mask, starved, lit });

    return ruined ? prims : addFloors(kind, prims, level, starved);
}

export const KINDS = Object.keys(BUILDERS);

/** Which structure a cell should draw. */
function kindOf(cell) {
    if (cell.building) return cell.building;
    if (cell.type === 'road') return 'road';
    if (cell.type === 'water') return 'channel';
    if (cell.type === 'residential') return 'housing';
    return null;
}

/**
 * What the cell at (x, y) of a Grid draws, as describe() gives it.
 *
 * @param {boolean} [starves] unfed souks are collecting short, so draw them so.
 *        Off for the hero scene, which has no producers.
 */
export function describeCell(grid, x, y, ruinedAt, starves = false) {
    const cell = grid.at(x, y);

    return describe(kindOf(cell), {
        x: x - grid.ox,
        y: y - grid.oy,
        watered: cell.watered,
        // Water and a road: somebody lives there.
        lit: cell.type === 'residential' && cell.watered && cell.roaded,
        ruined: cell.decay >= ruinedAt,
        wear: Math.min(1, cell.decay / ruinedAt),
        // Channels merge with their neighbours. The mask is a pure neighbour
        // lookup, so nothing about it is stored.
        mask: cell.type === 'water' ? grid.autotileMask(x, y, (n) => n.type === 'water') : 0,
        level: grid.levelOf(cell),
        starved: starves && grid.placeableAt(cell)?.role === 'tax' && !grid.isFed(x, y),
    });
}

/** Tallest point of a structure — used for the placement ghost. */
export function heightOf(kind) {
    return describe(kind, { x: 0, y: 0 }).reduce(
        (max, p) => Math.max(max, p.y + (p.t === 'dome' ? p.r : p.h)),
        0,
    );
}

/** Ghost footprint, before the size multipliers. */
const GHOST_FOOTPRINT = 0.9;

/**
 * The placement ghost's box for one kind at one size tier.
 *
 * Lives here rather than in scene.js so it can be asserted without a GPU, and
 * because it has to apply exactly the multipliers Scene#rebuild applies to the
 * real mesh — a preview that is not the size of the thing it previews is worse
 * than no preview.
 *
 * @param {{scale?: number, lift?: number}} size a row of config('sultanate.sizes')
 * @returns {{w: number, h: number}} footprint (X and Z) and height
 */
export function ghostBox(kind, { scale = 1, lift = 1 } = {}) {
    return {
        w: GHOST_FOOTPRINT * scale,
        // Floor: a road is 0.03 tall and would preview as nothing at all.
        h: Math.max(0.3, heightOf(kind)) * lift,
    };
}
