/**
 * Pacing audit: how long a reasonable (not optimal) player takes to reach each
 * population milestone, on the starting square of a generated map. Fails when a milestone is more than 25%
 * off its target day; `tick.arrivals` in config is what to tune. Also fails when
 * the goal rewards add up to 15% or more of the tax taken on the way to 1,000.
 * Then reports, without judging them, the same days for a player who ignores
 * every demand and for one who sets Low tax. Last, it says when each research
 * project would finish for the same player and fails when the twelfth falls
 * outside `RESEARCH_DAYS`.
 *
 *     node scripts/pacing.mjs [seed ...]
 *
 * The player: hamlet placeables at the default tier, never upgrades. North to
 * south it lays bands of road / houses / channel / houses (the next road is
 * shared), filling each band west to east. The road rows are joined by one road
 * column near the west edge and laid outwards from it, unbroken. A souk that no
 * producer would reach is bought together with a date grove on a house cell by
 * the road: one grove for every three souks. A new town has no grace, so an
 * unfed souk would collect half; the run fails if the player ever has one, or
 * ever goes into debt.
 *
 * From Village it keeps a city hall, and it meets every demand: before the next
 * plot it buys, one at a time, the schools, hakims and mosques that leave no
 * served house unreached. It demolishes a house to make room for one when that
 * reaches at least two more houses than any free cell does, or no free cell
 * reaches any. The tax setting is Normal.
 *
 * From its first event it gets ready during each warning: it boards up for a
 * sandstorm when it can pay, and against robbers buys watchtowers until no house
 * is left outside their reach. It clears and rebuilds what a strike wrecked
 * before it buys anything else.
 *
 * It buys one plot at a time together with everything that plot needs first, or
 * nothing until it can afford all of it. A plot that river or hill cuts off from
 * the column or from its well, or lies under, is left empty, and so is one whose
 * new souk no grove can reach. It buys no land and
 * clicks infinitely fast: any number of purchases between two days.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Grid } from '../resources/js/game/grid.js';
import { tick, advanceDecay, taxSetting } from '../resources/js/game/tick.js';
import { activeNeeds, isUnlocked } from '../resources/js/game/progression.js';
import { boardPrice, boardUp, exposed, nextEvent, slowFactor, strike } from '../resources/js/game/events.js';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const php = (code) => JSON.parse(execFileSync('php', ['-r', code], { cwd }));

const config = php("echo json_encode(require 'config/sultanate.php');");
const { placeables, sizes, ranks, tick: K, world: W, events: E } = config;
const EVENTS_AT = ranks.find((r) => r.id === E.rank).min_pop;

// The city hall and whatever meets a demand.
const CIVIC = Object.keys(placeables).filter((id) => placeables[id].hall || placeables[id].meets);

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

const SEEDS = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [1, 2, 3];

// Population -> the day the scripted player should reach it, on every map.
const TARGETS = { 100: 30, 300: 120, 600: 300, 1000: 600 };
const TOLERANCE = 0.25;
const MILESTONES = Object.keys(TARGETS).map(Number);
const MAX_DAYS = 5000;
const RESEARCH_DAYS = [500, 900]; // when the last project should finish
const ORDER_KEPT = 60;
const BAND = 4; // rows per band: road, houses, channel, houses

function play({ seed, terrain, owned, square: [x0, y0, x1, y1] }, { meet = true, taxLevel = 'normal' } = {}) {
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
    const tops = [];
    for (let top = y0; top + BAND < y1; top += BAND) tops.push(top);

    // The road column: the westmost one that, from its first open cell, runs
    // unbroken to the last road row. Nothing west of it is built on.
    const opensAt = (x) => {
        let y = y0;
        while (y < y1 && !grid.isOpen(x, y)) y++;
        return y;
    };
    const openDown = (x, from, to) => {
        for (let y = from; y <= to; y++) if (!grid.isOpen(x, y)) return false;
        return true;
    };
    let colX = x0;
    while (colX < x1 && !openDown(colX, opensAt(colX), tops.at(-1) + BAND)) colX++;
    assert(colX < x1, 'no column can join the road rows');
    const colTop = opensAt(colX);

    const plots = [];
    for (const top of tops) {
        for (let x = colX + 1; x < x1; x++) {
            plots.push({ x, y: top + 1, roadY: top, channelY: top + 2 });
            plots.push({ x, y: top + 3, roadY: top + BAND, channelY: top + 2 });
        }
    }

    const houseCells = [...plots]; // a grove may also take one the player skipped
    let groves = 0;
    let civicBuilt = 0;
    let demolished = 0;
    const inReach = (a, b, r) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= r * r;

    /**
     * The house cell where a building of this radius reaches most of `wanted`,
     * which outweigh any number of plots still to come and not in `mask`.
     * `price` counts against a cell, in thousandths of a house (free cells only,
     * unless told), and a cell reaching fewer than `least` of `wanted` is passed
     * over. Undefined when no cell is left.
     */
    function site(cells, radius, mask, wanted, { price = (p) => (grid.isFree(p.x, p.y) ? 0 : Infinity), least = 0 } = {}) {
        let at;
        let top = -Infinity;
        for (const p of cells) {
            const cost = price(p);
            if (cost === Infinity) continue;
            const n = wanted.filter((w) => inReach(p, w, radius)).length;
            if (n < least) continue;
            const s = 1000 * n - cost
                + plots.filter((q) => !mask[grid.idx(q.x, q.y)] && grid.isFree(q.x, q.y) && inReach(p, q, radius)).length;
            if (s > top) [at, top] = [p, s];
        }
        return at;
    }

    // A house may make way, at the price of one and a half reached.
    const makeWay = (p) => {
        if (grid.isFree(p.x, p.y)) return 0;
        return grid.at(p.x, p.y).type === 'residential' ? 1500 : Infinity;
    };

    /** Place a building the coins cover, demolishing the house in its way; returns its price. */
    function buyAt(tool, at) {
        const cost = grid.costOf(tool);
        if (grid.at(at.x, at.y).type === 'residential') {
            grid.clear(at.x, at.y);
            demolished++;
        }
        assert(grid.place(at.x, at.y, tool), `could not place ${tool} at ${at.x},${at.y}`);
        stats.treasury -= cost;

        return cost;
    }

    let eventsFrom = null;
    let boardedFor = null;
    let peak = 0;
    const events = { robbers: 0, sandstorm: 0, stolen: 0, damaged: 0, wrecked: 0, boards: 0, towers: 0, rebuilt: 0 };

    /**
     * Get ready for the event announced this morning, if any. True while it is
     * still saving for it, and buys nothing else.
     */
    function prepare() {
        const event = nextEvent(seed, eventsFrom, stats.tick_count, E);
        if (!event || event.day - stats.tick_count > E.warning_days) return false;

        if (event.kind === 'sandstorm') {
            const bare = exposed(grid, event, K.ruined_at, boardedFor);
            if (!bare.length) return false;

            const had = stats.treasury;
            boardedFor = boardUp(stats, boardPrice(grid, bare, E), event.day, boardedFor);
            events.boards += had - stats.treasury;
            return boardedFor !== event.day;
        }

        for (;;) {
            const bare = exposed(grid, event, K.ruined_at);
            if (!bare.length) return false;
            if (stats.treasury < grid.costOf('watchtower')) return true;

            const at = site(houseCells, placeables.watchtower.radius, grid.shelter('robbers'), bare, { price: makeWay, least: 1 });
            if (!at) return false;
            events.towers += buyAt('watchtower', at);
        }
    }

    /** Clear and rebuild the rubble a strike left. False while it cannot pay. */
    function repair() {
        for (const h of grid.homes(K.ruined_at).filter((h) => h.ruined)) {
            const cost = grid.costOf('housing');
            if (stats.treasury < cost) return false;

            grid.clear(h.x, h.y);
            assert(grid.place(h.x, h.y, 'housing'), `could not rebuild at ${h.x},${h.y}`);
            stats.treasury -= cost;
            events.rebuilt += cost;
        }

        return true;
    }

    /**
     * The city hall once it unlocks, then one demand building at a time until
     * every served house is reached. 'built', 'saving' (buy nothing else first),
     * or null when nothing is wanted.
     */
    function buildCivic() {
        const buy = (tool, at) => {
            if (stats.treasury < grid.costOf(tool)) return 'saving';

            civicBuilt += buyAt(tool, at);
            return 'built';
        };

        if (!grid.hall() && isUnlocked(placeables.city_hall, peak, ranks)) {
            // Its ground does not matter: the far end, out of the way.
            return buy('city_hall', houseCells.findLast((p) => grid.isFree(p.x, p.y)));
        }

        for (const need of meet ? activeNeeds(placeables, peak, ranks) : []) {
            const reached = grid._demandMask(need);
            const missed = grid.homes().filter((h) => h.served && !reached[grid.idx(h.x, h.y)]);
            if (!missed.length) continue;

            const tool = CIVIC.find((id) => placeables[id].meets === need);
            const at = site(houseCells, placeables[tool].radius, reached, missed, { price: makeWay, least: 1 });
            assert(at, `no ${tool} site reaches the house at ${missed[0].x},${missed[0].y}`);
            return buy(tool, at);
        }

        return null;
    }

    /** Deal with the next plot. False when there is none, or it cannot be afforded yet. */
    function buildNext() {
        if (!plots.length) return false;
        const plot = plots[0];
        const { x, y, roadY, channelY } = plot;

        const wx = wells[Math.floor((x - x0) / stretch)];
        const run = [wx]; // the channel cells from the well to this plot
        for (let cx = x; cx !== wx; cx += Math.sign(wx - x)) run.push(cx);

        // Can the road be laid from the top of the column to (tx, ty), unbroken.
        const roadRuns = (tx, ty) => {
            for (let cx = colX + 1; cx <= tx; cx++) if (!grid.isOpen(cx, ty)) return false;
            return ty >= colTop && openDown(colX, colTop, ty);
        };

        // Something already took this plot, or its ground, road or channel is blocked: skipped.
        if (!grid.isFree(x, y) || !roadRuns(x, roadY) || !run.every((cx) => grid.isOpen(cx, channelY))) {
            return Boolean(plots.shift());
        }

        const buys = [];
        const taken = (p) => buys.some(([bx, by]) => bx === p.x && by === p.y);
        // Already standing, or already on the list: skipped on purpose.
        const need = (bx, by, tool) => {
            if (grid.placeableAt(grid.at(bx, by)) !== placeables[tool] && !taken({ x: bx, y: by })) {
                buys.push([bx, by, tool]);
            }
        };
        // Road to (tx, ty): down the column, then along the row.
        const roadTo = (tx, ty) => {
            for (let cy = colTop; cy <= ty; cy++) need(colX, cy, 'road');
            for (let cx = colX + 1; cx <= tx; cx++) need(cx, ty, 'road');
        };

        roadTo(x, roadY);
        need(wx, channelY, 'well');
        for (const cx of run.slice(1)) need(cx, channelY, 'channel');

        // A souk first if none reaches here, as far east as still covers this plot.
        let souk = null;
        if (!grid.coverage('tax')[grid.idx(x, y)]) {
            const d = [3, 2, 1, 0].find((n) => grid.isFree(x + n, y) && roadRuns(x + n, roadY));
            souk = { x: x + d, y };
            roadTo(souk.x, roadY);
            buys.push([souk.x, souk.y, 'souk_dates']);
        }

        // A watchtower first if this house would take order under the line.
        const ordered = grid.coverage('order');
        const bare = (p) => !ordered[grid.idx(p.x, p.y)];
        const unwatched = grid.homes().filter(bare);
        if (bare(plot) && 100 - K.order_penalty_per_uncovered * (unwatched.length + 1) < ORDER_KEPT) {
            // Nowhere else left: the tower takes this plot.
            const others = plots.filter((p) => p !== plot && !taken(p));
            const best = site(others, placeables.watchtower.radius, ordered, [...unwatched, plot]) ?? plot;
            buys.push([best.x, best.y, 'watchtower']);
        }

        if (!taken(plot)) buys.push([x, y, 'housing']);

        const cost = () => buys.reduce((sum, [, , tool]) => sum + grid.costOf(tool), 0);
        if (stats.treasury < cost()) return false;

        for (const [bx, by, tool] of buys) assert(grid.place(bx, by, tool), `could not place ${tool} at ${bx},${by}`);

        // A new souk may go unfed, or take an older one's place in the queue: then
        // a grove with it, on the first house cell by the road that leaves fewer
        // unfed. It needs no water, so a plot no channel reaches will do.
        const unfed = () => grid.sources('tax').filter((s) => !grid.isFed(s.x, s.y)).length;
        const byRoad = (p) => grid.isFree(p.x, p.y)
            && grid.neighbours(p.x, p.y).some(([nx, ny]) => grid.at(nx, ny).type === 'road');
        let left = souk ? unfed() : 0;
        while (left) {
            const at = houseCells.find((p) => {
                if (!byRoad(p)) return false;

                grid.place(p.x, p.y, 'date_grove');
                if (unfed() < left) return true;

                grid.clear(p.x, p.y);
                return false;
            });
            if (!at) {
                // Nowhere left for one: this plot is left empty, like one the
                // terrain cuts off, rather than opening a souk that goes unfed.
                for (const [bx, by] of buys) grid.clear(bx, by);
                return Boolean(plots.shift());
            }
            buys.push([at.x, at.y, 'date_grove']);
            left = unfed();
        }

        // Too dear with the grove: take it all back.
        if (stats.treasury < cost()) {
            for (const [bx, by] of buys) grid.clear(bx, by);
            return false;
        }

        stats.treasury -= cost();
        groves += buys.filter(([, , tool]) => tool === 'date_grove').length;
        plots.shift();
        return true;
    }

    const reached = {};
    const days = []; // what research has to work with, day by day
    let taxed = 0; // up to the last milestone, where the loop stops
    let groveUpkeep = 0; // likewise
    let lowest = stats.treasury;
    let civicPaid = 0; // up to the last milestone, like the groves'
    let unmetDays = 0;
    const civicCount = (id) => grid.cells.filter((c) => grid.placeableAt(c) === placeables[id]).length;
    const civicUpkeep = () => CIVIC.reduce((sum, id) => sum + civicCount(id) * grid.upkeepOf(id), 0);
    while (stats.tick_count < MAX_DAYS && stats.population < MILESTONES.at(-1)) {
        if (!prepare() && repair()) {
            for (;;) {
                const civic = buildCivic();
                if (civic === 'saving' || (!civic && !buildNext())) break;
            }
            prepare(); // the plots just bought may stand bare
        }

        const before = stats.population;
        advanceDecay(grid, K);
        const event = nextEvent(seed, eventsFrom, stats.tick_count, E);
        const struck = event?.day === stats.tick_count + 1
            ? strike(grid, event, { townId: seed, K, E, treasury: stats.treasury, boardedFor })
            : null;
        if (struck) {
            stats.treasury -= struck.stolen;
            events[event.kind]++;
            events.stolen += struck.stolen;
            events.damaged += struck.damaged;
            events.wrecked += struck.wrecked.length;
        }
        const eventFactor = slowFactor(grid, {
            townId: seed, from: eventsFrom, tickCount: stats.tick_count, harm: true, K, E, boardedFor,
        });
        const needs = activeNeeds(placeables, peak, ranks);
        const day = tick(grid, { ...stats, peak, needs, taxLevel, eventFactor }, K);
        taxed += day.income;
        groveUpkeep += groves * grid.upkeepOf('date_grove');
        civicPaid += civicUpkeep();
        unmetDays += Number(day.demandFactor < 1);
        days.push({
            schools: civicCount('school'), population: day.population, treasury: day.treasury, net: day.income - day.upkeep,
        });
        stats = {
            treasury: day.treasury,
            population: day.population,
            order_level: day.order_level,
            tick_count: day.tick_count,
        };

        peak = Math.max(peak, stats.population);
        if (eventsFrom === null && peak >= EVENTS_AT) eventsFrom = stats.tick_count + E.calm_days;

        // The player's promises: never in debt, every souk supplied, every house
        // watered, roaded and, unless damaged, taxed; order kept. Only a strike,
        // and the rubble it leaves, may cost people.
        // Only judged for the run held to the targets; the others report it.
        if (meet && taxLevel === 'normal') assert(stats.treasury >= 0, `in debt (${stats.treasury}) on day ${day.tick_count}`);
        lowest = Math.min(lowest, stats.treasury);
        assert(grid.sources('tax').every((s) => grid.isFed(s.x, s.y)), `unfed souk on day ${day.tick_count}`);
        const standing = grid.homes(K.ruined_at).filter((h) => !h.ruined);
        const sound = standing.filter((h) => !h.decay).length;
        assert.equal(day.served, standing.length);
        assert.equal(day.income, sound * Math.round(K.tax_per_watered_home * taxSetting(grid, K, taxLevel).tax));
        assert(day.order_level >= ORDER_KEPT, `order ${day.order_level} on day ${day.tick_count}`);
        assert(struck || standing.length < grid.homes().length
            || (day.population >= before && day.population <= day.capacity), `population on day ${day.tick_count}`);

        for (const m of MILESTONES) {
            if (!reached[m] && stats.population >= m) {
                reached[m] = {
                    day: stats.tick_count,
                    treasury: stats.treasury,
                    net: day.income - day.upkeep,
                    groves,
                    groveUpkeep: groves * grid.upkeepOf('date_grove'),
                    civicUpkeep: civicUpkeep(),
                    civic: CIVIC.map((id) => `${civicCount(id)} × ${placeables[id].label}`).join(', '),
                };
            }
        }

        // Map full and everyone moved in. Slowed arrivals can bring nobody on a day.
        if (!plots.length && stats.population >= day.capacity) break;
    }

    return {
        grid, stats, reached, taxed, lowest, unmetDays, demolished, days,
        groveSpend: { build: groves * grid.costOf('date_grove'), upkeep: groveUpkeep },
        civicSpend: { build: civicBuilt, upkeep: civicPaid },
        events,
    };
}

/**
 * When each project would finish: cheapest first (which keeps every branch in
 * order), the library bought at Town as soon as it is affordable. Coins come out
 * of the player's treasury; what the projects do is not fed back into the run.
 * After the run ends the last day's schools and net carry on.
 */
function studies(days) {
    const library = placeables.library;
    const queue = Object.entries(config.research).sort(([, a], [, b]) => a.points - b.points);
    const done = [];
    let points = 0;
    let spent = 0;
    let built = false;
    let free = 0; // the day the running project finishes
    let last = days[0];
    for (let d = 0; d < RESEARCH_DAYS[1] && done.length < queue.length; d++) {
        const now = days[d] ?? { ...last, treasury: last.treasury + last.net };
        last = now;
        if (!built && isUnlocked(library, now.population, ranks) && now.treasury - spent >= library.cost) {
            built = true;
            spent += library.cost;
        }
        if (built) spent += library.upkeep;
        points += Math.min(now.schools, placeables.school.points_cap) * placeables.school.points
            + (built ? library.points : 0);

        const [id, p] = queue[done.length];
        if (d >= free && now.schools && (p.building !== 'library' || built)
            && points >= p.points && now.treasury - spent >= p.coins) {
            points -= p.points;
            spent += p.coins;
            free = d + p.days;
            done.push([id, free]);
        }
    }

    return done;
}

const rewards = config.goals.reduce((sum, goal) => sum + goal.reward.coins, 0);

const misses = [];
for (const seed of SEEDS) {
    const ground = { seed, ...groundFor(seed) };
    const { grid, stats, reached, taxed, lowest, unmetDays, demolished, groveSpend, civicSpend, days, events } = play(ground);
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
    const last = reached[MILESTONES.at(-1)];
    if (last) {
        console.log(`Producers up to then: ${groveSpend.build} to build (${last.groves} date groves) `
            + `and ${groveSpend.upkeep} in upkeep, ${(100 * (groveSpend.build + groveSpend.upkeep) / taxed).toFixed(1)}% of the tax. At ${MILESTONES.at(-1)} people: ${last.groveUpkeep} a day against a net of `
            + `${last.net} (${(100 * last.groveUpkeep / last.net).toFixed(1)}%), treasury ${last.treasury}.`);
    }
    if (last) {
        console.log(`City hall and demand buildings up to then: ${last.civic}; ${civicSpend.build} to build and `
            + `${civicSpend.upkeep} in upkeep, ${(100 * (civicSpend.build + civicSpend.upkeep) / taxed).toFixed(1)}% of the tax. At ${MILESTONES.at(-1)} people: `
            + `${last.civicUpkeep} a day against a net of ${last.net}, ${(100 * last.civicUpkeep / (last.net + last.civicUpkeep)).toFixed(1)}% of the surplus before it.`);
    }
    console.log(`Days with a demand unmet: ${unmetDays}. Houses demolished to make room: ${demolished}.`);
    console.log(`Never in debt: the treasury ends no day below ${lowest}.`);
    console.log(`Events: ${events.robbers} robberies and ${events.sandstorm} sandstorms; ${events.stolen} coins stolen, `
        + `${events.damaged} houses damaged, ${events.wrecked} wrecked; ${events.boards} coins boarding up, `
        + `${events.towers} on watchtowers against robbers, ${events.rebuilt} rebuilding.`);
    console.log(`Goal rewards ${rewards} of ${taxed} tax: ${(100 * rewards / taxed).toFixed(1)}%.`);
    const studied = studies(days);
    console.log(`Research finished on day: ${studied.map(([id, day]) => `${id} ${day}`).join(', ')}.`);
    const twelfth = studied[Object.keys(config.research).length - 1]?.[1];
    if (!(twelfth >= RESEARCH_DAYS[0] && twelfth <= RESEARCH_DAYS[1])) {
        misses.push(`seed ${seed}: the last research on day ${twelfth ?? 'never'}, wanted ${RESEARCH_DAYS.join(' to ')}`);
    }
    assert(rewards < 0.15 * taxed, `seed ${seed}: goal rewards ${rewards} are 15% or more of ${taxed} tax`);

    const runs = [
        ['Demands met, Normal tax', { reached, lowest, stats }],
        ['Every demand ignored, Normal tax', play(ground, { meet: false })],
        ['Demands met, Low tax', play(ground, { taxLevel: 'low' })],
    ];
    console.log(`\n| Day of each population | ${MILESTONES.join(' | ')} | Treasury at the end | Lowest |`);
    console.log(`|---|${MILESTONES.map(() => '---:|').join('')}---:|---:|`);
    for (const [name, run] of runs) {
        const days = MILESTONES.map((m) => run.reached[m]?.day ?? '-').join(' | ');
        console.log(`| ${name} | ${days} | ${run.stats.treasury} | ${run.lowest} |`);
    }

    for (const m of MILESTONES) {
        const day = reached[m]?.day;
        if (!(Math.abs(day - TARGETS[m]) <= TARGETS[m] * TOLERANCE)) {
            misses.push(`seed ${seed}: ${m} people on day ${day ?? 'never'}, target ${TARGETS[m]}`);
        }
    }
}

assert.deepEqual(misses, [], 'pacing is off target');
