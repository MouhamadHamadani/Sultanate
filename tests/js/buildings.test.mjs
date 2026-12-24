/**
 * Self-check for the structure geometry. Run with:
 *   node tests/js/buildings.test.mjs
 *
 * This exists because the geometry is the one part of the game I cannot see
 * rendered in a headless environment — so the shapes are asserted as data.
 */
import assert from 'node:assert/strict';
import { describe, describeCell, ghostBox, heightOf, KINDS, PALETTE, rng, seedFor } from '../../resources/js/game/buildings.js';

const finite = (n) => Number.isFinite(n);

/* ── every kind produces well-formed primitives ───────────────────────── */
{
    assert.deepEqual(
        KINDS,
        [
            'road', 'channel', 'housing', 'well',
            'souk_meat', 'souk_wool', 'souk_dates', 'souk_fish',
            'date_grove', 'livestock_farm', 'camel_yard', 'fishing_dock',
            'watchtower', 'hakim', 'mosque', 'school', 'library', 'city_hall', 'garden',
        ],
        'every building type in the catalog has geometry keyed to it',
    );

    for (const kind of KINDS) {
        const prims = describe(kind, { x: 3, y: 4, watered: true, mask: 0b1111, wear: 1 });
        assert.ok(prims.length > 0, `${kind} produced no geometry`);

        for (const p of prims) {
            assert.ok(['box', 'cyl', 'dome'].includes(p.t), `${kind}: bad primitive type ${p.t}`);
            assert.ok(finite(p.x) && finite(p.y) && finite(p.z), `${kind}: non-finite position`);
            assert.ok(Number.isInteger(p.color), `${kind}: colour must be a hex int`);
            assert.ok(p.y >= 0, `${kind}: primitive sits below ground at y=${p.y}`);

            const size = p.t === 'box' ? [p.w, p.h, p.d] : p.t === 'cyl' ? [p.r, p.h] : [p.r];
            assert.ok(size.every((n) => finite(n) && n > 0), `${kind}: non-positive dimension`);
        }
    }
}

/* ── nothing spills outside its own cell footprint ────────────────────── */
{
    // A structure wider than one cell would visibly overlap its neighbour,
    // since placement is strictly snap-to-grid one cell at a time.
    const variants = KINDS.flatMap((kind) => [
        [kind, { x: 1, y: 1 }],
        [kind, { x: 1, y: 1, watered: false }],
        [`${kind} (ruined)`, { x: 1, y: 1, ruined: true }],
        // Every autotile variant and every stage of wear has to stay inside the
        // cell too — an arm or a crack that overhangs is the same bug.
        ...[0, 0b0001, 0b0011, 0b0111, 0b1111, 0b1010].map((mask) => [`${kind} (mask ${mask})`, { x: 1, y: 1, mask }]),
        ...[0.5, 0.8, 1].map((wear) => [`${kind} (wear ${wear})`, { x: 1, y: 1, watered: false, wear }]),
    ]);

    for (const [name, opts] of variants) {
        const kind = name.split(' ')[0];
        // Sweep several cells: the rubble scatter is seeded per cell, so one
        // sample would not exercise the extremes of the random offsets.
        for (let x = 0; x < 24; x++) {
            for (const p of describe(kind, { ...opts, x })) {
                const halfX = p.t === 'box' ? p.w / 2 : p.r;
                const halfZ = p.t === 'box' ? p.d / 2 : p.r;
                assert.ok(
                    Math.abs(p.x) + halfX <= 0.5001 && Math.abs(p.z) + halfZ <= 0.5001,
                    `${name}: primitive escapes the cell (x=${p.x} z=${p.z})`,
                );
            }
        }
    }
}

/* ── a ruin reads as gone, not as a house ─────────────────────────────── */
{
    const standing = describe('housing', { x: 4, y: 4, watered: true });
    const rubble = describe('housing', { x: 4, y: 4, ruined: true });

    assert.notDeepEqual(rubble, standing, 'a ruin must not draw as a house');
    assert.ok(rubble.length >= 7, 'three wall stubs plus scattered rubble');

    const tallest = rubble.reduce((m, p) => Math.max(m, p.y + (p.t === 'dome' ? p.r : p.h)), 0);
    assert.ok(tallest < 1.1, `nothing stands tall on a ruin, saw ${tallest}`);
    assert.ok(
        rubble.every((p) => p.t === 'box'),
        'no domes, cylinders or roof pots survive a collapse',
    );
    assert.ok(
        rubble.some((p) => p.color === PALETTE.rubble),
        'the scatter uses the rubble colour',
    );

    // Ruins are seeded per cell too, so they must be stable across rebuilds.
    assert.deepEqual(rubble, describe('housing', { x: 4, y: 4, ruined: true }));
}

/* ── shapes are stable across rebuilds, and vary between cells ────────── */
{
    // Every placement triggers a full scene rebuild, so a house must describe
    // itself identically each time or the town would reshuffle constantly.
    const a = describe('housing', { x: 7, y: 9, watered: true });
    const b = describe('housing', { x: 7, y: 9, watered: true });
    assert.deepEqual(a, b, 'same cell must yield identical geometry');

    const others = [[8, 9], [7, 10], [2, 2], [15, 3]]
        .map(([x, y]) => JSON.stringify(describe('housing', { x, y, watered: true })));
    assert.ok(new Set(others).size > 1, 'different cells should not all look identical');
}

/* ── a dry house reads as abandoned, not merely recoloured ────────────── */
{
    const wet = describe('housing', { x: 5, y: 5, watered: true });
    const dry = describe('housing', { x: 5, y: 5, watered: false });

    const plaster = [0xecdcba, 0xe3d0ac, 0xd9c49f, 0xcbb188];
    const faded = [0xb3a082, 0xa5927a, 0xbcaa8d];

    assert.ok(plaster.includes(wet[0].color), 'a fed house uses the plaster palette');
    assert.ok(faded.includes(dry[0].color), 'a dry house uses the faded palette');

    // Roof life is rolled at random, so compare over a sample rather than one
    // cell: a fed house may legitimately roll no props at all.
    let wetWithLife = 0;
    for (let x = 0; x < 24; x++) {
        for (let y = 0; y < 20; y++) {
            const fed = describe('housing', { x, y, watered: true });
            const parched = describe('housing', { x, y, watered: false });

            assert.ok(parched.length <= fed.length, `dry house at ${x},${y} gained geometry`);
            assert.ok(
                !parched.some((p) => p.t === 'dome' || p.color === PALETTE.terra || p.color === PALETTE.indigo),
                `dry house at ${x},${y} still has roof life on it`,
            );
            if (fed.some((p) => p.t === 'dome' || p.color === PALETTE.terra)) wetWithLife++;
        }
    }
    assert.ok(wetWithLife > 20, `fed houses should mostly show roof life, saw ${wetWithLife}`);
}

/* ── a dry channel silts up ───────────────────────────────────────────── */
{
    const wet = describe('channel', { x: 2, y: 2, watered: true });
    const dry = describe('channel', { x: 2, y: 2, watered: false });

    assert.equal(wet[1].color, PALETTE.water, 'a fed channel shows water');
    assert.equal(dry[1].color, PALETTE.silt, 'an unfed channel shows silt');
}

/* ── a channel grows one arm per connected side ───────────────────────── */
{
    const at = (mask) => describe('channel', { x: 2, y: 2, watered: true, mask });

    const basin = at(0);
    assert.equal(basin.length, 2, 'an isolated channel is just the basin');

    // Two primitives per arm — the lip and the water in it.
    for (const [mask, arms] of [[0b0001, 1], [0b0011, 2], [0b0111, 3], [0b1111, 4]]) {
        assert.equal(at(mask).length, 2 + arms * 2, `mask ${mask} should draw ${arms} arms`);
    }

    // A straight run and a corner are the same arm count but not the same shape:
    // the variant has to come from the mask, not from the number of neighbours.
    assert.notDeepEqual(at(0b0101), at(0b0011), 'a straight run must not draw as a corner');
    assert.deepEqual(at(0b1111), at(0b1111), 'and the same mask always draws the same tile');

    // Every arm must reach the cell edge, or neighbouring tiles show a seam.
    for (const p of at(0b1111).slice(2)) {
        const reach = Math.max(Math.abs(p.x) + p.w / 2, Math.abs(p.z) + p.d / 2);
        assert.ok(reach > 0.49, `an arm stops short of the cell edge at ${reach}`);
    }
}

/* ── a house cracks as it decays, rather than flipping to a ruin ──────── */
{
    const sound = describe('housing', { x: 6, y: 6, watered: false, wear: 0 });
    const cracking = describe('housing', { x: 6, y: 6, watered: false, wear: 0.6 });
    const failing = describe('housing', { x: 6, y: 6, watered: false, wear: 0.95 });

    assert.ok(cracking.length > sound.length, 'decay has to be visible on the walls');
    assert.ok(failing.length > cracking.length, 'and get worse, not merely appear');
    assert.ok(
        failing.some((p) => p.color === PALETTE.rubble),
        'the parapet loses teeth before the house falls',
    );

    // Still a house, though: the ruin is a different silhouette entirely.
    assert.ok(failing.some((p) => p.h > 0.8), 'a failing house is still standing');
    assert.notDeepEqual(failing, describe('housing', { x: 6, y: 6, ruined: true }));
}

/* ── a garden is green, low, and needs nothing ────────────────────────── */
{
    const g = describe('garden', { x: 3, y: 7 });

    assert.ok(g.some((p) => p.color === PALETTE.palmLeaf), 'palms');
    assert.ok(g.some((p) => p.color === PALETTE.herb), 'and herb beds');
    assert.ok(heightOf('garden') < 1.6, 'a garden is planting, not a landmark');
    assert.ok(heightOf('garden') < heightOf('mosque'), 'the skyline still belongs to the mosque');

    // Water and roads are the whole game; a garden is the one thing that reads
    // the same wherever it is dropped.
    assert.deepEqual(g, describe('garden', { x: 3, y: 7, watered: false }));
}

/* ── the landmarks carry their signature forms ────────────────────────── */
{
    const mosque = describe('mosque', { x: 0, y: 0 });
    assert.ok(mosque.some((p) => p.t === 'dome'), 'the mosque needs its dome');
    assert.ok(mosque.some((p) => p.color === PALETTE.gold), 'the mosque needs its gold finial');
    assert.ok(heightOf('mosque') > 2.5, 'the minaret should tower over the houses');

    const tower = describe('watchtower', { x: 0, y: 0 });
    const crenellations = tower.filter((p) => p.t === 'box' && p.y > 4.5 && p.w === 0.12);
    assert.equal(crenellations.length, 8, 'the watchtower has eight crenellations');
    assert.ok(heightOf('watchtower') > 5, 'the watchtower is the tallest thing in town');

    assert.ok(heightOf('watchtower') > heightOf('housing'), 'a tower outranks a house');
    assert.ok(heightOf('road') < 0.1, 'a road is flat');
}

/* ── the three souks are one stall in three awnings ───────────────────── */
{
    const meat = describe('souk_meat', { x: 2, y: 2 });
    const wool = describe('souk_wool', { x: 2, y: 2 });
    const dates = describe('souk_dates', { x: 2, y: 2 });

    // The awning is the widest thing above the counter.
    const awning = (prims) => prims.find((p) => p.t === 'box' && p.y > 0.6 && p.w > 0.7);
    assert.equal(awning(meat).color, PALETTE.terra);
    assert.equal(awning(wool).color, PALETTE.indigo);
    assert.equal(awning(dates).color, PALETTE.gold);

    // Economically the three are the same building — same cost, upkeep, radius
    // and tax — so they must not read as three different structures.
    const shape = (prims) => prims.map(({ color, ...rest }) => rest);
    assert.deepEqual(shape(meat), shape(wool), 'the categories differ in colour only, never in geometry');
    assert.deepEqual(shape(meat), shape(dates));
}

/* ── an unfed souk has a dull awning, and nothing else changes ────────── */
{
    const SOUKS = ['souk_meat', 'souk_wool', 'souk_dates', 'souk_fish'];
    const awning = (prims) => prims.find((p) => p.t === 'box' && p.y > 0.6 && p.w > 0.7);

    for (const kind of KINDS) {
        const plain = describe(kind, { x: 2, y: 2 });
        const starved = describe(kind, { x: 2, y: 2, starved: true });

        if (!SOUKS.includes(kind)) {
            assert.deepEqual(starved, plain, `${kind} cannot starve`);
            continue;
        }

        assert.equal(awning(starved).color, PALETTE.dull);
        assert.notEqual(awning(plain).color, PALETTE.dull);
        const shape = (prims) => prims.map(({ color, ...rest }) => rest);
        assert.deepEqual(shape(starved), shape(plain), `${kind}: starving must only recolour`);

        // The floors of an upgraded stall sit over the awning, so they dull too.
        const floors = describe(kind, { x: 2, y: 2, starved: true, level: 3 }).slice(plain.length);
        assert.ok(floors.every((p) => p.color === PALETTE.dull), `${kind}: a bright floor hides the dull awning`);
    }
}

/* ── the placement ghost is the size of the thing it previews ─────────── */
{
    // Mirrors config('sultanate.sizes') — the two rendering multipliers, plus
    // the footprint they have to sit inside.
    const TIERS = [
        { footprint: 1, scale: 0.88, lift: 1 },
        { footprint: 2, scale: 1.6, lift: 1.2 },
        { footprint: 3, scale: 2.4, lift: 1.5 },
    ];

    // The bug this stands for: the ghost was built from heightOf() alone and
    // never read the size multipliers, so hovering with "small" selected drew
    // exactly the same amber box as "large" and the tier picker looked dead.
    const boxes = TIERS.map((t) => ghostBox('housing', t));
    for (let i = 1; i < boxes.length; i++) {
        assert.ok(boxes[i].w > boxes[i - 1].w, 'a bigger tier previews a bigger footprint');
        assert.ok(boxes[i].h > boxes[i - 1].h, 'and a taller one');
    }

    // The same multipliers Scene#rebuild applies to the real mesh: a preview
    // that is not the size of what it previews is worse than none.
    assert.equal(ghostBox('housing', TIERS[0]).h, heightOf('housing'));
    assert.equal(ghostBox('housing', TIERS[2]).h, heightOf('housing') * 1.5);
    assert.equal(ghostBox('housing').w, 0.9, 'a placeable with no tiers previews unscaled');

    // Every tier now stands on a real block, so `scale` is read against that
    // block and not against one cell. Each has to leave a set-back inside it:
    // a structure filling its footprint edge to edge reads as a seam against
    // its neighbours rather than as one bigger building — and the margin has to
    // stay proportional, or a 3x3 would look like a slab while a 1x1 rattles
    // around its plot.
    for (const t of TIERS) {
        const w = ghostBox('housing', t).w;
        const margin = (t.footprint - w) / 2 / t.footprint;

        assert.ok(
            w > t.footprint - 1,
            `a ${t.footprint}x${t.footprint} must visibly outgrow the tier below it, saw ${w}`,
        );
        assert.ok(
            margin > 0.08 && margin < 0.2,
            `[${t.footprint}x${t.footprint}] set-back is ${(margin * 100).toFixed(0)}% of the block, want 8-20%`,
        );
    }

    // A road is 0.03 tall and would otherwise preview as nothing at all.
    assert.ok(ghostBox('road').h >= 0.3, 'flat structures still get a visible ghost');
    assert.ok(ghostBox('watchtower').h > ghostBox('housing').h, 'and a tower still previews taller than a house');
}

/* ── levels add floors to houses and souks, and to nothing else ───────── */
{
    const top = (p) => p.y + (p.t === 'dome' ? p.r : p.h);
    const UPGRADABLE = ['housing', 'souk_meat', 'souk_wool', 'souk_dates', 'souk_fish'];

    for (const kind of KINDS) {
        for (let x = 0; x < 24; x++) {
            for (const watered of [true, false]) {
                const opts = { x, y: 3, watered };
                const plain = describe(kind, opts);
                assert.deepEqual(describe(kind, { ...opts, level: 1 }), plain, `${kind}: level 1 must be unchanged`);

                for (const level of [2, 3]) {
                    const up = describe(kind, { ...opts, level });
                    if (!UPGRADABLE.includes(kind)) {
                        assert.deepEqual(up, plain, `${kind} has no levels`);
                        continue;
                    }

                    // An unchanged prefix is also the proof that a level draws
                    // nothing from the cell's rng.
                    assert.deepEqual(up.slice(0, plain.length), plain, `${kind}: level ${level} reshaped the building`);
                    const added = up.slice(plain.length);
                    assert.equal(added.length, level - 1, `${kind}: level ${level} adds ${level - 1} floors`);

                    // A house builds on its walls (the first box), a stall above its awning.
                    const roof = kind === 'housing' ? plain[0].h : top(plain.find((p) => p.y > 0.6 && p.w > 0.7));
                    added.forEach((p, i) => {
                        assert.equal(p.t, 'box');
                        assert.ok(p.y >= (i ? top(added[i - 1]) : roof) - 1e-9, `${kind}: floor ${i + 1} is not stacked`);
                        assert.ok(p.w <= 0.6 && p.d <= 0.6, `${kind}: floor too wide`);
                        assert.ok(Math.abs(p.x) + p.w / 2 <= 0.5 && Math.abs(p.z) + p.d / 2 <= 0.5, `${kind}: floor escapes the cell`);
                    });
                }
            }
        }
    }

    for (const level of [2, 3]) {
        assert.deepEqual(
            describe('housing', { x: 4, y: 4, ruined: true, level }),
            describe('housing', { x: 4, y: 4, ruined: true }),
            'rubble has no floors',
        );
    }
}

/* ── the seeded rng is deterministic and in range ─────────────────────── */
{
    const a = rng(seedFor(4, 8));
    const b = rng(seedFor(4, 8));
    for (let i = 0; i < 50; i++) {
        const v = a();
        assert.equal(v, b(), 'same seed must yield the same stream');
        assert.ok(v >= 0 && v < 1, 'rng must stay in [0,1)');
    }
    assert.notEqual(seedFor(4, 8), seedFor(8, 4), 'seed must not be symmetric in x/y');
}

/* ── lamps: only a house with people in it ────────────────────────────── */
{
    const house = (cell) => describe('housing', { x: 3, y: 4, watered: true, ...cell });
    assert.ok(house({ lit: true }).filter((p) => p.lamp).length >= 2, 'a window and a door lantern');
    for (const cell of [{}, { lit: true, watered: false }, { lit: true, ruined: true }]) {
        assert.equal(house(cell).filter((p) => p.lamp).length, 0, `dark for ${JSON.stringify(cell)}`);
    }
    // Lighting a house does not change the house.
    assert.deepEqual(house({ lit: true }).map(({ lamp, ...p }) => p), house({}));

    const lamps = (roaded) => {
        const cell = { type: 'residential', watered: true, roaded, decay: 0, rotation: 0 };
        const grid = { ox: 0, oy: 0, at: () => cell, levelOf: () => 1, placeableAt: () => null };

        return describeCell(grid, 1, 1, 240).filter((p) => p.lamp).length;
    };
    assert.ok(lamps(true) > 0, 'water and a road: somebody is home');
    assert.equal(lamps(false), 0, 'no road: nobody lives there');
}

console.log('buildings self-check passed');
