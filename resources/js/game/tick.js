/**
 * One sim tick = one day. Flat per-tile arithmetic, no curves, no per-citizen
 * modelling. Pure function of (grid, stats) so it is trivially testable.
 *
 * Mirrors config/sultanate.php `tick`; the constants arrive via the boot JSON so
 * there is only one place to edit them.
 */

import { t } from './i18n.js';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/* Quarter order is NW, NE, SW, SE — y=0 is north, +x is east, matching the
 * design's road map where the failing quarter sits top-right. */
const QUARTERS = ['north-west', 'north-east', 'south-west', 'south-east'];

/**
 * Rot the dry houses and mend the wet ones. Mutates the grid, so it is kept
 * apart from tick(): tick() is pure and gets called to refresh the HUD after
 * every placement, and advancing decay there would age the town each time you
 * laid a road.
 *
 * Rubble does not heal. Once a house is down the player has to clear the plot
 * and pay to build again — which is what stops neglect from being free.
 *
 * `ruin: false` is relaxed mode: decay stalls at `ruined_at - 1`, so a neglected
 * house is as bad as it can get without ever falling. It stays mendable, because
 * it never reaches the rubble state that the skip below treats as final.
 */
export function advanceDecay(grid, K, { ruin = true } = {}) {
    let collapsed = 0;
    let mended = 0;
    const ceiling = ruin ? K.ruined_at : K.ruined_at - 1;

    for (let y = 0; y < grid.h; y++) {
        for (let x = 0; x < grid.w; x++) {
            const cell = grid.at(x, y);
            if (cell.type !== 'residential' || cell.decay >= K.ruined_at) continue;

            if (cell.watered) {
                if (cell.decay > 0 && cell.decay <= K.repair_per_wet_tick) mended++;
                cell.decay = Math.max(0, cell.decay - K.repair_per_wet_tick);
                continue;
            }

            cell.decay = Math.min(ceiling, cell.decay + dryRate(x - grid.ox, y - grid.oy, K));
            if (ruin && cell.decay >= K.ruined_at) collapsed++;
        }
    }

    return { collapsed, mended };
}

/**
 * Per-house rot rate, 0.5x to 1.5x the base and stable for a given cell.
 *
 * Without the jitter every house in a quarter goes dry on the same tick and so
 * collapses on the same tick — a whole district flattening in one frame. The
 * design promises decline "one household at a time", and this is what buys it.
 */
function dryRate(x, y, K) {
    const hash = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0;
    return Math.max(1, Math.round(K.decay_per_dry_tick * (0.5 + ((hash % 256) / 255))));
}

/**
 * How many people a dwelling actually holds.
 *
 * A house with no channel or no road beside it is inert — it houses nobody,
 * whatever its size says — and rubble holds nobody at all. Shared with the
 * inspector so the panel cannot report residents the capacity maths never
 * counted.
 */
export function residentsOf(grid, cell, K) {
    if (cell.type !== 'residential' || cell.decay >= K.ruined_at) return 0;
    if (!cell.watered || !cell.roaded) return 0;

    return Math.round(K.residents_per_home * grid.multipliersOf(cell).households);
}

/**
 * What one dwelling pays in tax a day — if a souk is close enough to collect it.
 *
 * Deliberately silent on that last part: whether a stall is in reach is a
 * separate question with a separate answer, asked by tick() against the
 * coverage mask and reported by the inspector as "Outside souk reach". Folding
 * it in here would collapse the two states a player most needs told apart — a
 * house that earns nothing because nothing reaches it, and one that earns
 * nothing because nothing feeds it.
 *
 * Shared with the inspector for the same reason residentsOf is: the panel must
 * never print a figure the income maths did not count.
 *
 * @param {number} trade the covering souk's bonus, from Grid#tradeCoverage()
 * @param {number} rate the town's tax rate, from taxSetting()
 */
export function taxOf(grid, cell, K, trade = 1, rate = 1) {
    // A damaged house houses its people but pays nothing until it is mended.
    if (cell.type !== 'residential' || cell.decay > 0) return 0;
    if (!cell.watered || !cell.roaded) return 0;

    return Math.round(K.tax_per_watered_home * grid.multipliersOf(cell).tax * trade * rate);
}

/**
 * The tax setting in force: the row of `tax_levels` for `level`, or Normal when
 * no city hall stands or `level` names no row. `tax` scales what houses pay,
 * `arrivals` the cap on newcomers.
 */
export function taxSetting(grid, K, level) {
    const table = K.tax_levels ?? {};
    const id = Object.hasOwn(table, level) && grid.hall() ? level : 'normal';

    return { id, label: t('Normal'), tax: 1, arrivals: 1, ...table[id] };
}

/** Days of full tax a town still has before unfed souks collect short; 0 after. */
export const graceLeft = ({ tick_count, supplyFrom }) => Math.max(0, (supplyFrom ?? 0) - tick_count);

/**
 * The share of its tax a souk with no supplies collects on day `tick_count`: all
 * of it before `supplyFrom`, a town's grace (`state.supply_from`), and
 * `unsupplied_tax_share` from that day on. With no `supplyFrom` the rule applies.
 * Everything on screen asks this with the day the next tick starts from, so it
 * agrees with that tick.
 */
export const supplyShare = (K, stats) => (graceLeft(stats) ? 1 : (K.unsupplied_tax_share ?? 1));

export const daysText = (n) => (n === 1 ? t('1 day') : t(':n days', { n }));

/**
 * The inspector's supply row for the building on (x, y), as `[label, value]`:
 * Supply for a souk, Feeding for a producer, null for anything else.
 *
 * @param {number} left days of full tax remaining, from graceLeft()
 */
export function supplyRow(grid, x, y, left) {
    const a = grid.anchorOf(x, y);
    const p = a && grid.placeableAt(a.cell);

    if (p?.role === 'supply') {
        return [t('Feeding'), t(':n of :m souks', { n: grid.feeding.get(grid.idx(a.x, a.y)) ?? 0, m: p.feeds + grid.effects.feeds })];
    }
    if (p?.role !== 'tax') return null;
    if (grid.isFed(a.x, a.y)) return [t('Supply'), t('Supplied')];

    const producer = Object.values(grid.placeables).find((q) => q.supplies === p.category);
    const grace = left ? ` ${t('(full tax for :days)', { days: daysText(left) })}` : '';

    return [t('Supply'), t('No supplies — needs a :producer with room, joined by road', { producer: producer.label.toLowerCase() }) + grace];
}

/**
 * The inspector rows a souk or producer shows: the "—" ones are dropped, so its
 * buttons stay above the panel's fold. Rows are `[label, value, classes]`; a
 * half-width one left alone at the end takes the whole line.
 */
export function trimRows(rows) {
    const kept = rows.filter(([, v]) => v !== '—');
    const halves = kept.filter(([, , wide]) => !wide);
    if (halves.length % 2) halves.at(-1)[2] = 'col-span-2';
    return kept;
}

/** The notice an old town carries through its grace, or '' when there is nothing to warn of. */
export function supplyNotice(left, share) {
    if (!left || !(share < 1)) return '';
    const short = share === 0.5 ? t('half') : `${Math.round(share * 100)}%`;

    return t('Souks with no producer joined by road will collect :short tax in :days.', { short, days: daysText(left) });
}

/** The demands panel's line for one row of Grid#demands(). */
export function demandLine({ label, homes, reached }) {
    if (!homes) return `${label}: ${t('no served houses yet')}`;
    const missed = homes - reached;

    return `${label}: ${missed ? t(':missed of :n houses not reached', { missed, n: homes }) : t('every house reached')}`;
}

/** The demands panel's last line, or '' when unmet demands slow nothing. */
export function slowedText(factor) {
    const pct = Math.round((1 - factor) * 100);

    return pct > 0 ? t('New arrivals slowed by :pct%', { pct }) : '';
}

/**
 * The notice an old town carries until demands count, or ''. `labels` name the
 * buildings that meet the demands asked so far.
 */
export function demandNotice(left, labels) {
    if (!left || !labels.length) return '';
    // Mid-sentence, so no capital, except on a day's name (Friday mosque).
    const names = labels.map((label) => label.replace(/^(?!Friday )./, (c) => c.toLowerCase()));
    const list = [names.slice(0, -1).join(t(', ')), names.at(-1)].filter(Boolean).join(t(' or '));

    return t('Residents will count a missing :list in :days.', { list, days: daysText(left) });
}

/** What a row of `tax_levels` does, as its button says it. */
export function taxText({ tax, arrivals }) {
    const change = (rate, up, down) => {
        const pct = Math.round((rate - 1) * 100);

        return pct ? (pct > 0 ? up : down).replace(':n', Math.abs(pct)) : '';
    };

    return [change(tax, t('+:n% tax'), t('−:n% tax')), change(arrivals, t('+:n% arrivals'), t('−:n% arrivals'))]
        .filter(Boolean).join(t(', ')) || t('no change');
}

/**
 * The most people who may arrive in town on `day`, from config's `tick.arrivals`
 * bands of `[from_population, newcomers_per_10_days]`. Days differ by one so
 * that any ten of them add up to the band's figure.
 *
 * `goods[g]` is how many served houses trade good `g` reaches. Each good adds
 * `b` of the rate, over at most as many houses as the rate has people in ten
 * days, so it only ever adds: a house no souk reaches changes nothing. Only the
 * `most` goods that reach the most houses count. `factor` scales the whole
 * figure: unmet demands bring it down, and the tax setting moves it either way.
 */
export function arrivalsOn(day, population, table, goods = [], b = 0, most = Infinity, factor = 1) {
    const per10 = table.findLast(([from]) => population >= from)[1];
    const best = [...goods].sort((x, y) => y - x).slice(0, most);
    const total = factor * (per10 + b * best.reduce((n, homes) => n + Math.min(homes * 10, per10), 0));
    // Divided last, so whole rates stay whole: no float drift across days.
    const by = (d) => Math.floor((d * total) / 10);

    return by(day + 1) - by(day);
}

/** People the houses in `homes` (grid.homes()) have roofs for, dry ones and ruins included. */
const roomIn = (homes, K) => homes.reduce((n, h) => n + Math.round(K.residents_per_home * h.households), 0);

/**
 * The alert card for people with no roof, or null when everyone has one. They
 * are leaving now, and with every house gone diagnose() has nothing to say, so
 * this is asked first.
 *
 * @param {{population: number, peak: number, canFall: boolean, fall: {grace_days: number, min_peak: number}}} town
 *        `peak` is max(peak, population); `canFall` is the mode's flag
 * @returns {null|{title: string, message: string}}
 */
export function homelessAlert(grid, K, { population, peak, canFall, fall }) {
    const homes = grid.homes(K.ruined_at);
    const n = population - roomIn(homes, K);
    if (n <= 0) return null;

    let message = n === 1 ? t('1 person has no home and is leaving.') : t(':n people have no home and are leaving.', { n });
    if (!homes.length && canFall && peak >= fall.min_peak) {
        message += ` ${t('The town falls after :days without people.', { days: daysText(fall.grace_days) })}`;
    }

    return { title: t('homeless'), message };
}

/**
 * `stats.peak`, optional, is the most people the town has held. Regrowth up to it
 * is not capped, and the daily loss is scaled by how full it ever made the houses.
 * `stats.supplyFrom`, optional, is the first day an unfed souk collects short.
 * `stats.needs`, optional, is the demands residents have (activeNeeds()).
 * `stats.taxLevel`, optional, is the tax setting chosen (taxSetting()).
 * `stats.eventFactor`, optional, slows newcomers after a strike (slowFactor()).
 */
export function tick(grid, stats, K) {
    const trade = grid.tradeCoverage(supplyShare(K, stats)); // 0 where no souk reaches
    const ordered = grid.coverage('order');
    const setting = taxSetting(grid, K, stats.taxLevel);
    // One mask per trade good. Merged tax coverage cannot answer "how many
    // different goods reach this house", which is the whole mechanic.
    const goods = Object.values(grid.coverageByCategory());
    const goodHomes = goods.map(() => 0); // served houses each one reaches
    const all = grid.homes(K.ruined_at);

    // Rubble houses nobody, pays nothing, and cannot be blamed for disorder.
    const homes = all.filter((h) => !h.ruined);

    let income = 0;
    let uncovered = 0;
    let fed = 0;
    let served = 0;
    let capacity = 0;
    let pool = 0;

    for (const h of homes) {
        const i = grid.idx(h.x, h.y);
        if (h.watered) fed++;
        if (!h.served) continue;

        // Water AND a road on one of its four sides. A house the carts cannot
        // reach houses nobody, whatever the channel does.
        served++;
        capacity += residentsOf(grid, grid.at(h.x, h.y), K);

        // A served home only pays tax when a souk is close enough to collect
        // it, and pays in proportion to how many households it holds. Which
        // *kind* of souk makes no difference to the tax — deliberately, so a
        // second stall over the same houses is never a way to earn more.
        //
        // `income` has no other source than this line, which is what lets the
        // ledger print it as the housing row's tax without deriving it twice.
        if (trade[i]) income += taxOf(grid, grid.at(h.x, h.y), K, trade[i], setting.tax);

        // A quarter with meat, wool and dates all in reach fills faster than
        // one with a single stall. Strictly additive: a home no souk reaches
        // contributes exactly 1, as it did before categories existed.
        let reaching = 0;
        goods.forEach((m, g) => {
            if (!m[i]) return;
            goodHomes[g]++;
            reaching++;
        });
        pool += 1 + (K.growth_bonus_per_category ?? 0) * Math.min(reaching, K.max_growth_goods ?? Infinity);
    }

    // Blight counts against order whether the house is standing or fallen.
    // Excluding ruins here would mean a collapse *raised* your order score,
    // making neglect a strategy. Clearing the rubble is what fixes it.
    for (const h of all) {
        if (!ordered[grid.idx(h.x, h.y)]) uncovered++;
    }

    const orderLevel = clamp(100 - K.order_penalty_per_uncovered * uncovered, 0, 100);

    // Unmet demands slow newcomers, and nothing else: the mean share of served
    // houses reached, lifted onto `unmet_demand_floor`..1.
    const demands = grid.demands(stats.needs ?? [], K.ruined_at);
    const floor = K.unmet_demand_floor ?? 1;
    const demandFactor = demands.length && served
        ? floor + (1 - floor) * (demands.reduce((n, d) => n + d.reached / served, 0) / demands.length)
        : 1;

    // A home grows when it is served and the town is orderly enough; every
    // other home bleeds people, scaled by how full the town was at its best.
    const growing = orderLevel > K.order_floor_for_growth ? served : 0;
    // The same houses, weighted by how many trade goods reach them. Rounded
    // once at the end rather than per house, so the bonus is not lost to
    // rounding on a town of two or three homes.
    const growth = growing ? Math.round(pool) : 0;

    // Ruins bleed too — otherwise a town of pure rubble has nothing shrinking
    // and its population freezes instead of emptying.
    const shrinking = all.length - growing;
    if (!growing) capacity = 0;

    // A shrinking house loses in proportion to how full the town was at its
    // best, so houses laid and never filled do not drain it faster. Its best, not
    // today's count: that would shrink the loss as people leave and put off the
    // fall. With no peak given the houses count as full.
    const room = roomIn(all, K);
    const best = stats.peak === undefined ? room : Math.min(room, Math.max(stats.peak, stats.population));
    // Divided last, so an exact share is not rounded up by float drift.
    const loss = Math.ceil(room ? (K.decline_per_tick * shrinking * best) / room : K.decline_per_tick * shrinking);

    // Growth stops at what the fed houses hold. That ceiling applies only on a
    // day with net growth, and then a town above it drops to it at once. On any
    // other day it is not applied: the town moves by growth minus decline (and
    // the homeless share below can take more). A rise above the town's peak is
    // also held to what the whole town can take in (`arrivals`); regrowth up to
    // the peak is not, and nor is a fall.
    let population = stats.population + K.growth_per_tick * growth - loss;
    if (population > stats.population) {
        const arrivals = K.arrivals
            ? arrivalsOn(stats.tick_count, stats.population, K.arrivals, goodHomes,
                K.growth_bonus_per_category ?? 0, K.max_growth_goods,
                demandFactor * setting.arrivals * (1 + grid.effects.arrivals) * (stats.eventFactor ?? 1))
            : Infinity;
        population = Math.min(population, capacity, Math.max(stats.peak ?? 0, stats.population + arrivals));
    }

    // People with no roof at all leave. `shrinking` counts houses, so with the
    // houses demolished nothing shrank: the population froze and a dying town
    // never fell. Dry homes and ruins still count as roofs — they already bleed
    // above, so ordinary decay is untouched. A share of the overflow, rounded up,
    // guarantees a demolished town drains to nothing rather than freezing.
    if (stats.population > room) {
        const leaving = Math.ceil((stats.population - room) * (K.homeless_leave_share ?? 0));
        population = Math.min(population, stats.population - leaving);
    }
    population = Math.max(0, population);

    const upkeep = grid.upkeep(K.ruined_at);

    return {
        // persisted
        treasury: stats.treasury + income - upkeep,
        population,
        order_level: orderLevel,
        tick_count: stats.tick_count + 1,

        // HUD only — derived every tick, never stored
        income,
        upkeep,
        capacity,
        uncovered,
        served,
        demands,
        demandFactor,
        // Fed but cut off from the road network: earns nothing, grows nothing,
        // and is the failure the player is least likely to guess at.
        stranded: homes.filter((h) => h.watered && !h.roaded).length,
        ruined: all.length - homes.length,
        // Measured against every plot, ruins included — a collapsed house is
        // not a served household, so a dead town must not read as 100% watered.
        water_pct: all.length ? Math.round((100 * fed) / all.length) : 100,
    };
}

/**
 * What the next level of the building on (x, y) would add, or null when there
 * is no next level. A house is quoted at its potential — residents and tax as
 * if served, at the souk bonus it has now or 1x. A souk is quoted as the change
 * in the town's income and in its own reach. The grid is left as it was.
 * `stats` gives the day, `supplyFrom` and `taxLevel`, as for tick().
 */
export function previewUpgrade(grid, x, y, K, stats = { tick_count: 0 }) {
    const a = grid.anchorOf(x, y);
    if (!a || grid.upgradeCost(a.cell) === null) return null;

    const { cell } = a;
    const home = cell.type === 'residential';
    // No souk in reach quotes 1x. A souk there paying nothing stays nothing.
    const i = grid.idx(a.x, a.y);
    const bonus = grid.coverage('tax')[i] ? grid.tradeCoverage(supplyShare(K, stats))[i] : 1;
    const rate = taxSetting(grid, K, stats.taxLevel).tax;

    const measure = () => {
        if (home) {
            const m = grid.multipliersOf(cell);
            return {
                residents: Math.round(K.residents_per_home * m.households),
                tax: Math.round(K.tax_per_watered_home * m.tax * bonus * rate),
                reach: 0,
            };
        }

        // Only `income` is read, which of the stats depends on the day alone.
        const out = tick(grid, { treasury: 0, population: 0, order_level: 100, ...stats }, K);
        return {
            residents: 0,
            tax: out.income,
            reach: grid.sources('tax').find((s) => s.x === a.x && s.y === a.y).radius,
        };
    };

    const before = measure();
    const was = cell.level;
    cell.level = grid.levelOf(cell) + 1;
    grid.recompute();
    const after = measure();
    cell.level = was;
    grid.recompute();

    return {
        residents: after.residents - before.residents,
        tax: after.tax - before.tax,
        reach: after.reach - before.reach,
    };
}

/**
 * Find the quarter of town in the worst trouble, for the alert panel.
 *
 * Aggregate stats say the town is declining; they never say *where*. This
 * answers that, which is the whole loop: read the warning, go look, dig.
 *
 * @returns {null|{quarter:string, homes:number, dry:number, unpatrolled:number, message:string}}
 */
export function diagnose(grid, K) {
    const ordered = grid.coverage('order');
    const halfW = grid.w / 2;
    const halfH = grid.h / 2;

    const tally = QUARTERS.map((quarter) => ({ quarter, homes: 0, dry: 0, stranded: 0, unpatrolled: 0, ruined: 0 }));

    for (const h of grid.homes(K.ruined_at)) {
        const q = tally[(h.y < halfH ? 0 : 2) + (h.x < halfW ? 0 : 1)];
        q.homes++;
        if (h.ruined) q.ruined++;
        else if (!h.watered) q.dry++;
        else if (!h.roaded) q.stranded++;
        if (!ordered[grid.idx(h.x, h.y)]) q.unpatrolled++;
    }

    // Houses already lost weigh heaviest, then thirst, then isolation, then
    // disorder. A stranded house is between the two: it is not dying, but it is
    // earning nothing and the player has no way to see that from the map.
    const score = (q) => q.ruined * 3 + q.dry * 2 + q.stranded * 2 + q.unpatrolled;
    const worst = tally.filter((q) => score(q) > 0).sort((a, b) => score(b) - score(a))[0];

    if (!worst) return null;

    const { dry, stranded, unpatrolled, ruined, homes } = worst;
    let message;

    if (ruined) {
        message = t(':ruined of :n houses have collapsed. Rubble does not mend — clear the plots and build again, once water reaches them.', { ruined, n: homes });
    } else if (stranded && !dry) {
        message = t(':stranded of :n houses have water but no road on any side. Nothing reaches them to collect tax and nobody moves in. One road tile alongside is the whole fix.', { stranded, n: homes });
    } else if (dry && unpatrolled) {
        message = t(':dry of :n households sit beyond the channels, and no watchtower, mosque or hakim reaches them. It will not recover on its own.', { dry, n: homes });
    } else if (dry) {
        message = t(':dry of :n households have no channel within reach. They are packing.', { dry, n: homes });
    } else {
        message = t(':unpatrolled of :n households sit outside every patrol. Order is bleeding here first.', { unpatrolled, n: homes });
    }

    const names = {
        'north-west': t('north-west'), 'north-east': t('north-east'),
        'south-west': t('south-west'), 'south-east': t('south-east'),
    };

    return { ...worst, quarter: names[worst.quarter], message };
}

/** Coins a day a town with a city hall would be short at Low tax; 0 when it would not. */
export function lowTaxLoss(grid, stats, K) {
    const day = tick(grid, { ...stats, taxLevel: 'low' }, K);

    return Math.max(0, day.upkeep - day.income);
}
