/**
 * Pacing audit: how long a reasonable (not optimal) player takes to reach each
 * population milestone, on the starting square of a generated map. Fails when a milestone is more than 25%
 * off its target day; `tick.arrivals` in config is what to tune. Also fails when
 * the goal rewards add up to 15% or more of the tax taken on the way to 1,000.
 *
 *     node scripts/pacing.mjs
 *
 * The player: hamlet placeables at the default tier, never upgrades. North to
 * south it lays bands of road / houses / channel / houses (the next road is
 * shared), filling each band west to east. It buys one plot at a time together
 * with everything that plot needs first, or nothing until it can afford all of
 * it. A plot whose road, channel run or house cell is river or hill is left
 * empty. It buys no land and clicks infinitely fast: any number of purchases
 * between two days.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Grid } from '../resources/js/game/grid.js';
import { tick, advanceDecay } from '../resources/js/game/tick.js';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const php = (code) => JSON.parse(execFileSync('php', ['-r', code], { cwd }));

const config = php("echo json_encode(require 'config/sultanate.php');");
const { placeables, sizes, tick: K, world: W } = config;

/** The ground Town::startFor gives a new town for this terrain seed. */
const groundFor = (seed) => php(`
    require 'vendor/autoload.php';
    $w = (require 'config/sultanate.php')['world'];
    $m = $w['map'];
    echo json_encode([
        'terrain' => App\\Support\\Terrain::generate($w, ${seed}, $m, $m),
        'owned' => App\\Support\\Land::startBlocks($m, $m, $w['block'], $w['start']),
        'square' => App\\Support\\Land::startSquare($m, $m, $w['block'], $w['start']),
    ]);
`);

const SEEDS = [1, 2, 3];

// Population -> the day the scripted player should reach it, on every map.
const TARGETS = { 100: 30, 300: 120, 600: 300, 1000: 600 };
const TOLERANCE = 0.25;
const MILESTONES = Object.keys(TARGETS).map(Number);
const MAX_DAYS = 5000;
const ORDER_KEPT = 60;
const BAND = 4; // rows per band: road, houses, channel, houses

function play({ terrain, owned, square: [x0, y0, x1, y1] }) {
    const grid = new Grid({
        w: W.map, h: W.map, placeables, sizes, defaultSize: config.default_size,
        world: { terrain, block: W.block, owned, bought: 0, priceStep: W.price_step, riverReach: W.river_reach },
    });
    let stats = { treasury: config.starting_treasury, population: 0, order_level: 100, tick_count: 0 };

    // One well per stretch of channel row it can wet, in the middle of it.
    const stretch = 2 * placeables.well.radius + 1;
    const wells = [];
    for (let s = x0; s < x1; s += stretch) wells.push(s + Math.floor((Math.min(stretch, x1 - s) - 1) / 2));

    // Rows left under the last whole band stay empty.
    const plots = [];
    for (let top = y0; top + BAND < y1; top += BAND) {
        for (let x = x0; x < x1; x++) {
            plots.push({ x, y: top + 1, roadY: top, channelY: top + 2 });
            plots.push({ x, y: top + 3, roadY: top + BAND, channelY: top + 2 });
        }
    }

    const inReach = (a, b, r) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= r * r;

    /** Deal with the next plot. False when there is none, or it cannot be afforded yet. */
    function buildNext() {
        if (!plots.length) return false;
        const plot = plots[0];
        const { x, y, roadY, channelY } = plot;

        const wx = wells[Math.floor((x - x0) / stretch)];
        const run = [wx]; // the channel cells from the well to this plot
        for (let cx = x; cx !== wx; cx += Math.sign(wx - x)) run.push(cx);

        // A souk or tower took this plot, or its ground is not open: skipped.
        if (!grid.isFree(x, y) || !grid.isOpen(x, roadY) || !run.every((cx) => grid.isOpen(cx, channelY))) {
            return Boolean(plots.shift());
        }

        const buys = [];
        // Already standing: skipped on purpose.
        const need = (bx, by, tool) => {
            if (grid.placeableAt(grid.at(bx, by)) !== placeables[tool]) buys.push([bx, by, tool]);
        };
        const taken = (p) => buys.some(([bx, by]) => bx === p.x && by === p.y);

        need(x, roadY, 'road');
        need(wx, channelY, 'well');
        for (const cx of run.slice(1)) need(cx, channelY, 'channel');

        // A souk first if none reaches here, as far east as still covers this plot.
        if (!grid.coverage('tax')[grid.idx(x, y)]) {
            const d = [3, 2, 1, 0].find((n) => grid.isFree(x + n, y));
            buys.push([x + d, y, 'souk_dates']);
        }

        // A watchtower first if this house would take order under the line.
        const ordered = grid.coverage('order');
        const bare = (p) => !ordered[grid.idx(p.x, p.y)];
        const exposed = grid.homes().filter(bare);
        if (bare(plot) && 100 - K.order_penalty_per_uncovered * (exposed.length + 1) < ORDER_KEPT) {
            const radius = placeables.watchtower.radius;
            // Standing houses (and this one) outweigh any number of future plots.
            const score = (at) => 1000 * [...exposed, plot].filter((p) => inReach(at, p, radius)).length
                + plots.filter((p) => bare(p) && grid.isFree(p.x, p.y) && inReach(at, p, radius)).length;

            let best = plot; // nowhere else left: the tower takes this plot
            let top = -1;
            for (const p of plots) {
                if (p === plot || !grid.isFree(p.x, p.y) || taken(p)) continue;
                const s = score(p);
                if (s > top) [best, top] = [p, s];
            }
            buys.push([best.x, best.y, 'watchtower']);
        }

        if (!taken(plot)) buys.push([x, y, 'housing']);

        if (stats.treasury < buys.reduce((sum, [, , tool]) => sum + grid.costOf(tool), 0)) return false;

        for (const [bx, by, tool] of buys) {
            assert(grid.place(bx, by, tool), `could not place ${tool} at ${bx},${by}`);
            stats.treasury -= grid.costOf(tool);
        }
        plots.shift();
        return true;
    }

    const reached = {};
    let taxed = 0; // up to the last milestone, where the loop stops
    while (stats.tick_count < MAX_DAYS && stats.population < MILESTONES.at(-1)) {
        while (buildNext());

        const before = stats.population;
        advanceDecay(grid, K);
        // This player never loses anyone, so the peak is the population.
        const day = tick(grid, { ...stats, peak: before }, K);
        taxed += day.income;
        stats = {
            treasury: day.treasury,
            population: day.population,
            order_level: day.order_level,
            tick_count: day.tick_count,
        };

        // The player's promises: every house watered, roaded and taxed, order kept.
        assert.equal(day.water_pct, 100);
        assert.equal(day.served, grid.homes().length);
        assert.equal(day.income, day.served * K.tax_per_watered_home);
        assert(day.order_level >= ORDER_KEPT, `order ${day.order_level} on day ${day.tick_count}`);
        assert(day.population >= before && day.population <= day.capacity, `population on day ${day.tick_count}`);

        for (const m of MILESTONES) {
            if (!reached[m] && stats.population >= m) reached[m] = { day: stats.tick_count, treasury: stats.treasury };
        }

        // Map full and everyone moved in.
        if (!plots.length && stats.population === before) break;
    }

    return { grid, stats, reached, taxed };
}

const rewards = config.goals.reduce((sum, goal) => sum + goal.reward.coins, 0);

const misses = [];
for (const seed of SEEDS) {
    const ground = groundFor(seed);
    const { grid, stats, reached, taxed } = play(ground);
    const [x0, y0, x1, y1] = ground.square;
    let blocked = 0;
    for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) blocked += Number(grid.terrainAt(x, y) !== '.');
    }

    console.log(`\n### Seed ${seed} (${blocked} of ${(x1 - x0) * (y1 - y0)} starting cells are river or hill)\n`);
    console.log('| Population | Day | Minutes at 1x | Minutes at 8x | Treasury |');
    console.log('|---:|---:|---:|---:|---:|');
    for (const m of MILESTONES) {
        const r = reached[m];
        if (!r) {
            console.log(`| ${m} | not reached (peak ${stats.population}) | - | - | - |`);
            continue;
        }
        const minutes = (r.day * K.ms_per_day) / 60000;
        console.log(`| ${m} | ${r.day} | ${minutes.toFixed(2)} | ${(minutes / 8).toFixed(2)} | ${r.treasury} |`);
    }
    console.log(`\nStopped on day ${stats.tick_count}, population ${stats.population}: `
        + `${grid.ledger().map((r) => `${r.count} × ${r.label}`).join(', ')}.`);
    console.log(`Goal rewards ${rewards} of ${taxed} tax: ${(100 * rewards / taxed).toFixed(1)}%.`);
    assert(rewards < 0.15 * taxed, `seed ${seed}: goal rewards ${rewards} are 15% or more of ${taxed} tax`);

    for (const m of MILESTONES) {
        const day = reached[m]?.day;
        if (!(Math.abs(day - TARGETS[m]) <= TARGETS[m] * TOLERANCE)) {
            misses.push(`seed ${seed}: ${m} people on day ${day ?? 'never'}, target ${TARGETS[m]}`);
        }
    }
}

assert.deepEqual(misses, [], 'pacing is off target');
