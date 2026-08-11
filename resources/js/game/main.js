/**
 * Boot + glue for the game canvas. Owns the requestAnimationFrame loop and the
 * plain-DOM HUD bindings.
 *
 * This file and everything it imports must stay outside Livewire: Livewire's
 * DOM diffing and a continuous rAF loop cannot share a page.
 */
import { Grid } from './grid.js';
import { tick } from './tick.js';
import { Scene } from './scene.js';
import { createSaver } from './save.js';

const boot = JSON.parse(document.getElementById('sultanate-boot').textContent);
const { placeables, tick: K } = boot;

const MS_PER_TICK = 2000; // at speed 1; the ▶▶ buttons multiply this

const hud = (name) => document.querySelector(`[data-hud="${name}"]`);

const grid = new Grid({
    w: boot.town.grid_w,
    h: boot.town.grid_h,
    tiles: boot.tiles,
    placeables,
});

const stats = {
    treasury: boot.town.treasury,
    population: boot.town.population,
    order_level: boot.town.order_level,
    tick_count: boot.town.tick_count,
};

// Seed the HUD's derived figures without advancing anything — only the
// water/capacity/income fields are read from this first call.
let derived = tick(grid, stats, K);
let tool = null;
let speed = 1;
let selected = null;

// No GPU, no town. Say so plainly instead of dying on an uncaught exception —
// remote desktops and machines with the GPU disabled hit this.
let scene;
try {
    scene = new Scene(document.getElementById('stage'), grid);
} catch (e) {
    document.getElementById('stage').innerHTML =
        '<div class="flex h-full items-center justify-center p-8 text-center text-sm text-rust">'
        + 'This browser could not start WebGL, so the town cannot be drawn.</div>';
    hud('status').textContent = 'RENDERER UNAVAILABLE';
    throw e;
}

const saver = createSaver({
    url: boot.saveUrl,
    payload: () => ({ ...stats, tiles: grid.serialize() }),
    onStatus: ({ ok, at, error }) => {
        hud('save').textContent = ok
            ? `SAVED ${new Date(at).toLocaleTimeString()}`
            : `SAVE FAILED — ${error}`;
        hud('save').style.color = ok ? '' : 'var(--color-rust)';
    },
});

/* ── HUD ──────────────────────────────────────────────────────────────── */

function status(text) {
    hud('status').textContent = text.toUpperCase();
}

function bar(name, pct) {
    hud(`${name}-bar`).style.width = `${Math.max(0, Math.min(100, pct))}%`;
}

function delta(name, value, goodWhenPositive = true) {
    const el = hud(`${name}-delta`);
    if (value === null) { el.textContent = ''; return; }
    const good = goodWhenPositive ? value >= 0 : value <= 0;
    el.textContent = `${value >= 0 ? '+' : '−'}${Math.abs(value)}/d`;
    el.style.color = good ? '#7f9b6a' : 'var(--color-rust)';
}

function paint() {
    hud('clock').textContent = `DAY ${stats.tick_count}`;

    hud('treasury').textContent = stats.treasury.toLocaleString();
    delta('treasury', derived.income - derived.upkeep);
    bar('treasury', (stats.treasury / 10000) * 100);

    hud('water').textContent = `${derived.water_pct}%`;
    delta('water', null);
    bar('water', derived.water_pct);

    hud('order').textContent = stats.order_level;
    delta('order', null);
    bar('order', stats.order_level);

    hud('population').textContent = stats.population.toLocaleString();
    bar('population', derived.capacity ? (stats.population / derived.capacity) * 100 : 0);
    delta('population', null);
}

function paintInspector() {
    const box = hud('inspector');

    if (!selected) {
        box.innerHTML = `<div class="p-4">
            <div class="label-mono mb-2">Nothing selected</div>
            <p class="text-xs leading-relaxed text-muted">Click any tile to read its water, order and tax figures.</p>
        </div>`;
        scene.showCoverage(0, 0, 0);
        return;
    }

    const [x, y] = selected;
    const cell = grid.at(x, y);
    const p = cell.building ? grid.byBuilding[cell.building] : null;
    const label = p ? p.label : cell.type;

    const rows = [
        ['Cell', `${x}, ${y}`],
        ['Type', cell.type],
        ['Water', cell.type === 'residential' ? (cell.watered ? 'Connected' : 'Not connected') : '—'],
        ['Coverage', p?.radius ? `${p.radius} cells` : '—'],
    ];

    box.innerHTML = `
        <div class="border-b border-hairline px-4 py-3">
            <div class="label-mono mb-1">${cell.type}</div>
            <div class="font-display text-xl text-parchment">${label}</div>
        </div>
        <div class="grid grid-cols-2 gap-px bg-hairline">
            ${rows.map(([k, v]) => `<div class="bg-panel px-3.5 py-2.5">
                <div class="label-mono mb-1">${k}</div>
                <div class="text-[13px] ${/not connected/i.test(v) ? 'text-rust' : 'text-parchment'}">${v}</div>
            </div>`).join('')}
        </div>
        <button data-hud="demolish" class="w-full border-t border-hairline px-4 py-2.5 text-xs text-muted hover:text-rust">
            Demolish
        </button>`;

    hud('demolish').addEventListener('click', () => demolish(x, y));
    scene.showCoverage(x, y, p?.radius ?? 0);
}

/* ── actions ──────────────────────────────────────────────────────────── */

function selectTool(id) {
    tool = tool === id ? null : id;

    document.querySelectorAll('[data-tool]').forEach((btn) => {
        const on = btn.dataset.tool === tool;
        btn.classList.toggle('border-l-gold', on);
        btn.classList.toggle('border-l-transparent', !on);
        btn.classList.toggle('bg-[#1f1810]', on);
        btn.querySelector('[data-part="glyph"]').classList.toggle('text-gold', on);
        btn.querySelector('[data-part="glyph"]').classList.toggle('border-gold', on);
    });

    scene.setGhost(tool, placeables);
    hud('hint').textContent = tool
        ? 'Move over the map for a placement preview. Amber footprint means the cell is free.'
        : 'Pick a structure to preview it on the map.';
    status(tool ? `placing ${tool}` : 'ready');
}

function place(x, y) {
    const p = placeables[tool];

    if (stats.treasury < p.cost) {
        status(`treasury short — ${p.label} costs ${p.cost}`);
        return;
    }
    if (!grid.place(x, y, tool)) {
        status('cell occupied');
        return;
    }

    stats.treasury -= p.cost;
    scene.rebuild();
    saver.touch();
    paint();
    status(`${p.label} placed at ${x}, ${y}`);
}

function demolish(x, y) {
    if (!grid.clear(x, y)) return;
    selected = null;
    scene.rebuild();
    saver.touch();
    paintInspector();
    paint();
    status(`cleared ${x}, ${y}`);
}

scene.onPick = ([x, y], shift) => {
    if (shift) return demolish(x, y);
    if (tool) return place(x, y);

    selected = grid.at(x, y).type === 'empty' ? null : [x, y];
    paintInspector();
};

/* ── wiring ───────────────────────────────────────────────────────────── */

document.querySelectorAll('[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => selectTool(btn.dataset.tool));
});

hud('clear-tool').addEventListener('click', () => selectTool(null));

hud('speeds').querySelectorAll('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
        speed = Number(btn.dataset.speed);
        hud('speeds').querySelectorAll('[data-speed]').forEach((b) => {
            const on = Number(b.dataset.speed) === speed;
            b.classList.toggle('border-gold', on);
            b.classList.toggle('text-gold', on);
            b.classList.toggle('border-edge', !on);
            b.classList.toggle('text-dim', !on);
        });
        status(speed ? `speed ${speed}x` : 'paused');
    });
});

/* ── loop ─────────────────────────────────────────────────────────────── */

let accumulator = 0;
let last = performance.now();

function frame(now) {
    requestAnimationFrame(frame);

    const dt = Math.min(100, now - last);
    last = now;

    if (speed > 0) {
        accumulator += dt * speed;
        while (accumulator >= MS_PER_TICK) {
            accumulator -= MS_PER_TICK;
            derived = tick(grid, stats, K);
            stats.treasury = derived.treasury;
            stats.population = derived.population;
            stats.order_level = derived.order_level;
            stats.tick_count = derived.tick_count;
            saver.touch();
            paint();
        }
    }

    scene.render();
}

selectTool(null);
hud('speeds').querySelector('[data-speed="1"]').click();
paint();
paintInspector();
requestAnimationFrame(frame);
