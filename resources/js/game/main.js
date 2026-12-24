/**
 * Boot + glue for the game canvas. Owns the requestAnimationFrame loop and the
 * plain-DOM HUD bindings.
 *
 * This file and everything it imports must stay outside Livewire: Livewire's
 * DOM diffing and a continuous rAF loop cannot share a page.
 */
import { Grid } from './grid.js';
import {
    tick, diagnose, homelessAlert, advanceDecay, residentsOf, taxOf, previewUpgrade, supplyShare, taxSetting, lowTaxLoss,
    graceLeft, supplyRow, supplyNotice, trimRows, demandLine, demandNotice, slowedText, taxText, daysText,
} from './tick.js';
import {
    activeNeeds, emptyAtBoot, newRuleAtBoot, fallDaysLeft, fallStep, lockReason, rankIndex, rankProgress, unlocksAt,
    upgradeBlocker,
} from './progression.js';
import { Scene } from './scene.js';
import { thumbnails } from './thumbnails.js';
import { createSaver, resumeSave } from './save.js';
import { createClaims } from './goals.js';
import { createPurchase } from './land.js';
import { boardPrice, boardUp, exposed, forecast, lastEvent, nextEvent, slowFactor, strike, warningLines } from './events.js';
import { clockAt, resumeAt, skyAt } from './sky.js';
import { blocker, createResearch, effectsOf, pointsPerDay } from './research.js';
import { tutorialProgress } from './tutorial.js';
import { treeHtml } from './tree.js';
import { num, setWords, t } from './i18n.js';

const boot = JSON.parse(document.getElementById('sultanate-boot').textContent);
const { placeables, sizes, defaultSize, ranks, research: projects, tick: K } = boot;
// The practice town's steps and buildings, or null in a real town.
const tutorial = boot.tutorial;
// Set once the city-ready card has been closed, so it does not come back.
let readyClosed = false;

// Before anything below composes a sentence.
setWords(boot.words);
const rtl = document.documentElement.dir === 'rtl';

// After a reload this page can be older than the closing save of the one it
// replaced (see save.js). Settled before anything is drawn or ticks, so there is
// no play to lose by loading again.
if (await resumeSave({ url: boot.saveUrl, version: boot.town.save_version ?? 0 })) {
    location.reload();
    await new Promise(() => {}); // the stale page goes no further
}

const MS_PER_TICK = K.ms_per_day; // at speed 1; the ▶▶ buttons multiply this
const TOP_LEVEL = Math.max(1, ...Object.keys(boot.levels).map(Number));

/*
 * Demolish rides the same `tool` slot as the placeables rather than a parallel
 * `demolishMode` flag. It behaves like a tool in every way that matters — it is
 * selected from the panel, it stays held across repeated clicks, it owns the
 * ghost, and it is dropped by the same button/right-click/Escape path — so a
 * second state variable would only mean keeping the two in step by hand.
 *
 * It is not a placeable, though: nothing in `placeables` answers to this id, so
 * every lookup keyed by it (cost, sizes, geometry) must tolerate a miss.
 */
const DEMOLISH = 'demolish';
// Buying land rides the same slot, and is no placeable either.
const LAND = 'land';

// The words for a cell's type and a souk's good, by their stored ids.
const TYPES = {
    empty: t('empty'), road: t('road'), water: t('water'), residential: t('residential'), service: t('service'),
};
const GOODS = { meat: t('meat'), wool: t('wool'), dates: t('dates'), fish: t('fish') };
const EVENTS = { robbers: t('Robbers'), sandstorm: t('Sandstorm') };

const hud = (name) => document.querySelector(`[data-hud="${name}"]`);

const grid = new Grid({
    w: boot.town.grid_w,
    h: boot.town.grid_h,
    tiles: boot.tiles,
    placeables,
    sizes,
    levels: boot.levels,
    defaultSize,
    world: boot.world,
    effects: effectsOf(projects, boot.state.research_done ?? []),
});

const stats = {
    treasury: boot.town.treasury,
    population: boot.town.population,
    order_level: boot.town.order_level,
    tick_count: boot.town.tick_count,
};

// The tax setting chosen. Posted with every save, or the stored one is dropped.
let taxLevel = boot.state.tax_level ?? 'normal';

// Robbers and sandstorms (events.js). The server sets the first day they may
// come; the day of the storm boarded up for is ours, and posted with every save.
const E = boot.events;
const townId = boot.town.id;
let eventsFrom = boot.state.events_from ?? null;
let boardedFor = boot.state.boarded_for ?? null;
// The event whose warning has been looked at, and the one the clock slowed for.
let warnedOf = null;
let slowedFor = null;

// The demands the town's size has brought, and the days until they count: an
// older town gets a grace (`state.demands_from`).
const asked = () => (tutorial ? [] : activeNeeds(placeables, Math.max(peak, stats.population), ranks));
const demandGrace = () => Math.max(0, (boot.state.demands_from ?? 0) - stats.tick_count);

// What tick.js prices a day with. None of what is added here goes into `stats`,
// which is posted with every save.
const today = () => ({
    ...stats, supplyFrom: boot.state.supply_from, taxLevel, needs: demandGrace() ? [] : asked(),
});
// Whether an unfed souk is collecting short yet, which is when it looks it.
const starves = () => supplyShare(K, today()) < 1;

/*
 * The most people this town has ever held. Rank and every unlock read this and
 * never `stats.population`, so a bad week cannot take back what was earned. It
 * only ever rises. It is posted with every save; the server clamps it and keeps
 * the higher of that and its own copy.
 */
let peak = Math.max(boot.town.peak_population ?? 0, stats.population);

// Consecutive empty days, and whether they have ended the town. A fall is final,
// so `fallen` never goes back to false. Every edit below refuses once it is set.
let zeroDays = 0;
let fallen = boot.fallen;
// Whether the latest save request carried the fall. Only then may saving stop.
let fallSent = false;

// The last rung the player has been told about. Starting it at the boot value
// is what keeps the rank-up banner quiet on load.
let announcedRank = rankIndex(peak, ranks);
let rankupTimer = null;
let goalTimer = null;
const RANKUP_MS = 6000; // how long the rank-up banner and the goal notice stay

// Seed the HUD's derived figures without advancing anything — only the
// water/capacity/income fields are read from this first call.
let derived = tick(grid, today(), K);
let deltas = { water: null, order: null, population: null };
let tool = null;
/*
 * The tier a freshly picked tool starts on, from config('sultanate.default_size').
 *
 * It matters more than it used to. Every tier above the first now commits ground
 * the player never pointed at — a medium takes the three cells down and right of
 * the cursor, a large takes eight — and nothing is refunded. So the default is
 * the 1x1 tier, and growing is a deliberate click on a button that shows both
 * the price and the span.
 */
let size = defaultSize;
let speed = 1;
let selected = null;

// No GPU, no town. Say so plainly instead of dying on an uncaught exception —
// remote desktops and machines with the GPU disabled hit this.
let scene;
try {
    scene = new Scene(document.getElementById('stage'), grid, { ruinedAt: K.ruined_at, starves: starves() });
} catch (e) {
    document.getElementById('stage').innerHTML =
        '<div class="flex h-full items-center justify-center p-8 text-center text-sm text-rust">'
        + `${t('This browser could not start WebGL, so the town cannot be drawn.')}</div>`;
    hud('status').textContent = t('RENDERER UNAVAILABLE');
    throw e;
}

// Goal rewards this page has added to the treasury; every save names them.
const claims = createClaims();

// The block of land waiting for the server's answer, if any.
const purchase = createPurchase();
let landPick = null; // the block the buy-land card is asking about
// The tech tree as the server has it, and the project waiting for its answer.
const research = createResearch(boot.state, boot.town.tick_count);
let chosen = null; // the project the tree panel is spelling out
let researchTimer = null;
let offersShown = null; // what the blocks for sale were last drawn from

const saver = createSaver({
    url: boot.saveUrl,
    version: boot.town.save_version ?? 0,
    payload: () => {
        fallSent = fallen;
        const claimed = claims.ids();
        // `peak` is the in-memory high-water mark; the server clamps it like population.
        const body = {
            ...stats,
            peak_population: peak,
            tiles: grid.serialize(),
            state: { tax_level: taxLevel, ...(boardedFor !== null && { boarded_for: boardedFor }) },
            ...purchase.fields(stats),
            ...(claimed.length && { claimed }),
            ...(fallen && { fallen: true }),
        };
        // After the land's, which this adds its own price back onto.
        return Object.assign(body, research.fields(body));
    },
    onStatus: ({ ok, at, error, reply, fatal }) => {
        // Saving has stopped for good: the server's log should know.
        if (fatal) window.sultanateReport?.(`autosave stopped: ${error}`, 'save.js');
        // The fall is stored, so this session is done saving: the server refuses
        // any later write to a fallen town. Stopping here, not right after
        // flush(), is what lets a save that failed, or an ordinary one that was
        // still in flight when the town fell, be followed by one that counts.
        if (ok && fallSent) saver.stop();
        hud('save').textContent = ok
            ? t('SAVED :time', { time: new Date(at).toLocaleTimeString(rtl ? 'ar-u-nu-latn' : []) })
            : t('SAVE FAILED — :error', { error });
        hud('save').style.color = ok ? '' : 'var(--color-rust)';
        if (ok) {
            eventsFrom = reply.events_from ?? eventsFrom;
            pay(reply.goals);
            paintGoals(reply.goals?.show);
            settleLand(reply.land);
            settleResearch(reply.research);
        }
    },
    onConflict: ({ message }) => {
        // Stop the clock too. Letting the sim run on in a session that can no
        // longer save just piles up progress that is guaranteed to be lost.
        speed = 0;
        hud('save').textContent = t('SAVING STOPPED');
        hud('save').style.color = 'var(--color-rust)';
        showTakeover(message);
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
    el.textContent = t(value >= 0 ? '+:n/d' : '−:n/d', { n: Math.abs(value) });
    el.style.color = good ? '#7f9b6a' : 'var(--color-rust)';
}

// The time of day is the browser's to keep: the save holds only whole days.
const TIME_KEY = `sultanate.time.${townId}`;
const storedTime = () => {
    try { return JSON.parse(localStorage.getItem(TIME_KEY)); } catch { return null; }
};
let accumulator = resumeAt(storedTime(), stats.tick_count, MS_PER_TICK);
let shownTime = null;
// The night is lighter at the fastest speed, also once it is paused.
let softNight = false;

const keepTime = () => {
    try {
        localStorage.setItem(TIME_KEY, JSON.stringify({ day: stats.tick_count, at: accumulator }));
    } catch { /* storage is full or switched off: the day starts again at midnight */ }
};
window.addEventListener('pagehide', keepTime);

function paintClock() {
    shownTime = clockAt(accumulator / MS_PER_TICK);
    hud('clock').textContent = `${t('DAY :n', { n: stats.tick_count })} · ${shownTime}`;
}

function paint() {
    paintClock();

    hud('treasury').textContent = num(stats.treasury);
    delta('treasury', derived.income - derived.upkeep);
    bar('treasury', (stats.treasury / 10000) * 100);

    hud('water').textContent = `${derived.water_pct}%`;
    delta('water', deltas.water);
    bar('water', derived.water_pct);

    hud('order').textContent = stats.order_level;
    delta('order', deltas.order);
    bar('order', stats.order_level);

    hud('population').textContent = num(stats.population);
    bar('population', derived.capacity ? (stats.population / derived.capacity) * 100 : 0);
    delta('population', deltas.population);

    paintOffers();
    paintLandCard();
    paintGrace();
    paintDemands();
    paintHall();
    paintResearch();
    paintEvent();
    if (tutorial) paintTutorial();
}

/** The event still to come, once it is close enough to be announced. */
function comingEvent() {
    const event = fallen ? null : nextEvent(townId, eventsFrom, stats.tick_count, E);

    return event && event.day - stats.tick_count <= E.warning_days ? event : null;
}

/**
 * The warning card and the marks on the houses it speaks of. Nothing when every
 * house is protected. Returns how many are not.
 */
function paintEvent() {
    const box = hud('event');
    const event = comingEvent();
    const coming = event && forecast(grid, event, { townId, K, E, treasury: stats.treasury, boardedFor });
    const houses = coming?.houses ?? [];
    box.classList.toggle('hidden', !houses.length);
    scene.showExposed(houses);
    if (!houses.length) return 0;

    const storm = event.kind === 'sandstorm';
    const part = (name) => box.querySelector(`[data-part="${name}"]`);
    const days = daysText(event.day - stats.tick_count);
    part('title').textContent = `${EVENTS[event.kind]} · ${t('Coming in :days', { days })}`;

    part('lines').replaceChildren(...warningLines(event, coming, boot.modeRules.ruin).map((text) => {
        const row = document.createElement('div');
        row.textContent = text;

        return row;
    }));
    part('protect').textContent = storm
        ? t('Palm gardens shelter the houses near them. Boarding up covers the rest for this storm.')
        : t('A watchtower protects the houses it reaches.');

    const board = part('board');
    const price = storm ? boardPrice(grid, houses, E) : 0;
    board.classList.toggle('hidden', !storm);
    board.textContent = storm ? t('Board up — :cost', { cost: num(price) }) : '';
    board.disabled = stats.treasury < price;

    return houses.length;
}

/**
 * The loop's part of a warning, each once per event: say a protected town is
 * ready, and drop a fast clock to normal when there is something to do.
 */
function warn() {
    const event = comingEvent();
    if (!event) return;

    const atRisk = exposed(grid, event, K.ruined_at, boardedFor).length;
    if (warnedOf !== event.day) {
        warnedOf = event.day;
        const days = daysText(event.day - stats.tick_count);
        if (!atRisk) status(t(':event in :days — the town is ready', { event: EVENTS[event.kind], days }));
    }
    if (atRisk && slowedFor !== event.day) {
        slowedFor = event.day;
        if (speed > 1) setSpeed(1);
    }
}

/**
 * Let the event due on the day about to be counted strike, or null when none
 * is. A relaxed town is only told of it.
 */
function strikeToday() {
    const event = nextEvent(townId, eventsFrom, stats.tick_count, E);
    if (event?.day !== stats.tick_count + 1) return null;

    const options = { townId, K, E, treasury: stats.treasury, boardedFor };
    if (!boot.modeRules.ruin) {
        return { event, houses: exposed(grid, event, K.ruined_at, boardedFor), wrecked: [], stolen: 0, damaged: 0 };
    }
    const hit = strike(grid, event, options);
    stats.treasury -= hit.stolen;

    return { event, ...hit };
}

/** The status line for a strike. */
function sayStrike({ event, houses, wrecked, stolen, damaged }) {
    const storm = event.kind === 'sandstorm';
    if (!houses.length) status(t(':event: nothing was lost', { event: EVENTS[event.kind] }));
    else if (!boot.modeRules.ruin) {
        status(storm ? t('A sandstorm passed — newcomers are slowed') : t('Robbers are about — newcomers are slowed'));
    } else if (storm) {
        status(t('A sandstorm struck. Houses damaged: :damaged. Houses wrecked: :wrecked.', {
            damaged: num(damaged), wrecked: num(wrecked.length),
        }));
    } else {
        status(t('Robbers came. Coins taken: :coins. Houses wrecked: :wrecked.', {
            coins: num(stolen), wrecked: num(wrecked.length),
        }));
    }
}

/** An older town's countdowns to the supply rule and to demands; hidden for every other town. */
function paintGrace() {
    const notice = (name, text) => {
        const box = hud(name);
        box.textContent = fallen ? '' : text;
        box.classList.toggle('hidden', !box.textContent);
    };

    notice('supply-grace', supplyNotice(graceLeft(today()), K.unsupplied_tax_share));
    notice('demand-grace', demandNotice(demandGrace(), grid.demands(asked()).map((d) => d.label)));
}

/** What residents ask for and how far it reaches; listed through the grace too. */
function paintDemands() {
    const box = hud('demands');
    const demands = grid.demands(asked(), K.ruined_at);
    const line = (text, colour) => {
        const row = document.createElement('div');
        row.className = `border-b border-[#1a150e] px-3.5 py-2 text-[12px] leading-snug last:border-b-0 ${colour}`;
        row.textContent = text;

        return row;
    };
    // The factor tick() applied, so it is absent through the grace.
    const slowed = slowedText(derived.demandFactor);

    box.classList.toggle('hidden', fallen || !demands.length);
    box.querySelector('[data-part="list"]').replaceChildren(
        ...demands.map((d) => line(demandLine(d), 'text-parchment')),
        ...(slowed ? [line(slowed, 'text-rust')] : []),
    );
}

/** The inspector's cells, from rows of `[label, value, classes, needs fixing]`. */
const cellsHtml = (rows) => rows.map(([k, v, wide = '', bad = false]) => `<div class="bg-panel px-3.5 py-2.5 ${wide}">
    <div class="label-mono mb-1">${k}</div>
    <div class="text-[13px] ${bad ? 'text-rust' : 'text-parchment'}">${v}</div>
</div>`).join('');

/**
 * The city hall's census and which tax button is marked, repainted as the days
 * pass without rebuilding the buttons. Nothing unless a city hall is inspected.
 */
function paintHall() {
    const census = hud('census');
    if (!census) return;

    const homes = grid.homes(K.ruined_at).filter((h) => !h.ruined);
    const room = homes.reduce((n, h) => n + residentsOf(grid, grid.at(h.x, h.y), K), 0);
    census.innerHTML = cellsHtml(trimRows([
        [t('People'), num(stats.population)],
        [t('Room'), num(room)],
        [t('Free places'), num(Math.max(0, room - stats.population))],
        [t('Houses'), num(homes.length)],
        // Short enough not to wrap, so Demolish below does not move by the day.
        ...grid.demands(asked(), K.ruined_at).map((d) => [d.label, t(':reached of :n houses', { reached: d.reached, n: d.homes })]),
    ]));

    // Said before Low is chosen, as well as once it is.
    const short = hud('low-tax') && lowTaxLoss(grid, today(), K);
    if (hud('low-tax')) {
        hud('low-tax').textContent = short ? t('At Low tax the town would lose :n coins a day.', { n: num(short) }) : '';
    }

    const chosen = taxSetting(grid, K, taxLevel).id;
    document.querySelectorAll('[data-tax]').forEach((btn) => {
        const on = btn.dataset.tax === chosen;
        btn.setAttribute('aria-pressed', on);
        btn.classList.toggle('border-gold', on);
        btn.classList.toggle('text-gold', on);
        btn.classList.toggle('border-edge', !on);
        btn.classList.toggle('text-dim', !on);
    });
}

/** The rank strip: where the town stands, how far to the next rung, and why bother. */
function paintRank() {
    const { rank, next, pct } = rankProgress(peak, ranks);
    const news = unlocksAt(next, Object.values(placeables)).join(t(', '));
    const goal = next ? `${t(':rank at :n', { rank: next.label, n: next.min_pop })}${news ? `: ${news}` : ''}` : '';

    hud('rank').textContent = rank?.label ?? '—';
    bar('rank', pct);
    // Truncated to the strip's width, so the tooltip carries the whole of it.
    hud('rank-next').textContent = goal;
    hud('rank-next').title = goal;
}

/** Announce a rung the first time the peak reaches it; hides itself. */
function announceRankUp() {
    const reached = rankIndex(peak, ranks);
    if (tutorial || reached <= announcedRank) return;
    announcedRank = reached;

    const news = unlocksAt(ranks[reached], Object.values(placeables)).join(t(', '));
    const box = hud('rankup');
    box.querySelector('[data-part="rank"]').textContent = ranks[reached].label;
    box.querySelector('[data-part="unlocks"]').textContent = news ? t('Now available: :list', { list: news }) : '';
    box.classList.remove('hidden');

    // A second rank-up inside the window restarts the clock rather than being
    // cut short by the first one's timer.
    clearTimeout(rankupTimer);
    rankupTimer = setTimeout(() => box.classList.add('hidden'), RANKUP_MS);
}

/**
 * Another tab has taken this town over. Say so plainly and offer the only
 * useful action — reloading — rather than leaving the player building into a
 * session whose work can never be written.
 */
function showTakeover(message) {
    const box = hud('takeover');
    box.querySelector('[data-part="message"]').textContent = message;
    // `hidden` off, `flex` on — the panel centres its card with flexbox, so
    // simply dropping `hidden` would leave it display:block and off-centre.
    box.classList.remove('hidden');
    box.classList.add('flex');
}

/** Close the town to play and show its record. The map stays open to look at. */
function showFallen() {
    selectTool(null); // drops the held tool and its ghost
    setSpeed(0);
    hud('speeds').querySelectorAll('[data-speed]').forEach((btn) => {
        btn.disabled = true;
        btn.classList.add('opacity-35');
    });
    hud('build-panel').classList.add('hidden');
    hud('goals').classList.add('hidden');
    paintGrace();
    paintDemands();
    paintEvent(); // no events for a lost town
    paintInspector(); // its demolish button goes too

    const box = hud('fallen');
    box.querySelector('[data-part="days"]').textContent = num(stats.tick_count);
    box.querySelector('[data-part="peak"]').textContent = num(peak);
    box.classList.remove('hidden');
    status(t('the town has fallen'));
}

/** The day the town is lost: once, from the loop. The saver stops itself after. */
function declareFall() {
    fallen = true;
    showFallen();
    saver.touch();
    saver.flush();
}

/**
 * Add the goal rewards waiting on the server to the treasury, once each. The
 * next save carries the new treasury and names them, which retires them there.
 */
function pay(goals) {
    const { rewards, coins } = claims.pay(stats, goals?.pending, fallen);
    if (!rewards.length) return;

    saver.touch();
    paint();
    paintSizes();
    paintUpgrade();
    // Several titles would wrap the status bar; the notice lists each one.
    const what = rewards.length > 1
        ? t(':n goals reached', { n: rewards.length })
        : t('goal reached: :title', { title: rewards[0].title });
    status(`${what} — ${t('+:n', { n: coins })}`);
    announceGoals(rewards);
}

/** The open goals, as the server last judged them: nothing is worked out here. */
function paintGoals(show = []) {
    // The practice town's panel holds its steps instead; paint() fills it.
    if (tutorial) return;

    const box = hud('goals');
    // A save reply can arrive after the town has fallen.
    box.classList.toggle('hidden', fallen || !show.length);
    box.querySelector('[data-part="list"]').replaceChildren(...show.map((goal) => {
        const row = document.createElement('div');
        row.className = 'border-b border-[#1a150e] px-3.5 py-2 last:border-b-0';
        row.innerHTML = `<div class="text-[12px] leading-snug text-parchment"></div>
            <div class="mt-0.5 flex justify-between font-mono text-[11px]">
                <span class="text-muted" dir="ltr">${num(goal.progress)} / ${num(goal.target)}</span>
                <span class="text-gold">${t('+:n coins', { n: num(goal.reward) })}</span>
            </div>`;
        row.firstElementChild.textContent = goal.title;

        return row;
    }));
}

/** The practice town's steps in the goals panel, and the card once all are done. */
function paintTutorial() {
    const steps = tutorialProgress(grid, tutorial.steps, K.ruined_at);
    const next = steps.find((step) => !step.done);
    const box = hud('goals');

    box.classList.remove('hidden');
    box.querySelector('[data-part="list"]').replaceChildren(...steps.map((step) => {
        const row = document.createElement('div');
        row.className = `border-b border-[#1a150e] px-3.5 py-1.5 text-[12px] leading-snug ${step.done ? 'text-muted' : 'text-parchment'}`;
        row.textContent = `${step.done ? '✓' : '○'} ${step.title}`;
        // Only the step to do now says how.
        if (step === next) {
            const hint = document.createElement('div');
            hint.className = 'mt-0.5 text-[11px] text-gold';
            hint.textContent = step.hint;
            row.append(hint);
        }

        return row;
    }));
    hud('tutorial-done').classList.toggle('hidden', Boolean(next) || readyClosed);
}

/** Say which goals have just paid, one line each; hides itself. */
function announceGoals(rewards) {
    const box = hud('goal-done');
    box.querySelector('[data-part="list"]').replaceChildren(...rewards.map((r) => {
        const line = document.createElement('div');
        line.textContent = `${r.title} · ${t('+:n coins', { n: num(r.reward) })}`;

        return line;
    }));
    box.classList.remove('hidden');

    clearTimeout(goalTimer);
    goalTimer = setTimeout(() => box.classList.add('hidden'), RANKUP_MS);
}

/** The design's decline card: the homeless, else the quarter that is failing, or hides. */
function paintAlert() {
    const box = hud('alert');
    const worst = homelessAlert(grid, K, {
        population: stats.population, peak, canFall: boot.modeRules.can_fall, fall: boot.fall,
    }) ?? diagnose(grid, K);

    if (!worst) {
        box.classList.add('hidden');
        return;
    }

    box.classList.remove('hidden');
    box.innerHTML = `
        <div class="px-4 py-3">
            <div class="mb-1.5 flex items-center gap-2">
                <span class="size-1.5 animate-decline bg-rust"></span>
                <span class="font-mono text-[9px] tracking-[.15em] text-rust uppercase">${worst.title ?? t(':quarter quarter', { quarter: worst.quarter })}</span>
            </div>
            <p class="text-xs leading-relaxed text-[#d3b9a8]">${worst.message}</p>
        </div>`;
}

function paintInspector() {
    const box = hud('inspector');

    if (!selected) {
        box.innerHTML = `<div class="p-4">
            <div class="label-mono mb-2">${t('Nothing selected')}</div>
            <p class="text-xs leading-relaxed text-muted">${t('Click any tile to read its water, order and tax figures.')}</p>
        </div>`;
        scene.showCoverage(0, 0, 0);
        return;
    }

    const [x, y] = selected;
    const cell = grid.at(x, y);
    const p = cell.building ? grid.byBuilding[cell.building] : null;

    const home = cell.type === 'residential';
    const ruined = home && cell.decay >= K.ruined_at;
    const built = grid.placeableAt(cell);
    const label = ruined ? t('Abandoned house') : (p ? p.label : TYPES[cell.type]);

    // Name the state rather than print a raw number — "Cracking" tells you to
    // act, "62" does not.
    const condition = !home ? '—'
        : ruined ? t('Collapsed')
            : cell.decay === 0 ? t('Sound')
                : cell.decay < K.ruined_at / 2 ? t('Cracking')
                    : t('Failing');
    // The same line the word turns at, so red and "Failing" go together.
    const failing = home && (ruined || cell.decay >= K.ruined_at / 2);

    // Reach is size-scaled, so read it off the grid rather than off the catalog.
    const reach = p ? grid.sources(p.role).find((s) => s.x === x && s.y === y)?.radius : null;

    // A large building spans a block; say so, since the cell reference below is
    // its top-left corner rather than the whole of what is selected.
    const span = grid.footprintOf(cell);

    // Every structure bills every day, and until this row existed the only
    // evidence was the treasury delta going quiet after a placement.
    const upkeep = grid.upkeepAt(cell);

    /*
     * Why this house earns nothing, in three answers rather than two.
     *
     * A dwelling can be watered AND roaded — both rows above reading
     * "Connected" — and still collect no tax, because tax also needs a souk
     * within reach. That state had no name anywhere on screen, which made it
     * the one failure a player could stare straight at and not see.
     */
    // [value, needs fixing]
    const taxRow = () => {
        if (!home) return ['—'];
        if (ruined) return [t('Nothing — collapsed'), true];
        if (!cell.watered || !cell.roaded) return [t('Not served'), true];
        if (cell.decay > 0) return [t('Nothing — damaged'), true];
        // The same mask tick() collects against, not a second reading of it.
        const i = grid.idx(x, y);
        if (!grid.coverage('tax')[i]) return [t('Outside souk reach'), true];

        const rate = taxSetting(grid, K, today().taxLevel).tax;

        return [t(':n/day', { n: taxOf(grid, cell, K, grid.tradeCoverage(supplyShare(K, today()))[i], rate) })];
    };
    const [tax, untaxed] = taxRow();

    let rows = [
        // Kept left to right: in Arabic the pair would otherwise swap.
        [t('Cell'), `\u2066${span > 1 ? `${x}, ${y} — ${span}×${span}` : `${x}, ${y}`}\u2069`],
        [t('Type'), ruined ? t('ruin') : TYPES[cell.type]],
        [t('Size'), built?.sizes ? (sizes[cell.size]?.label ?? cell.size) : '—'],
        ...(built?.levels && !ruined ? [[t('Level'), t(':level of :top', { level: grid.levelOf(cell), top: TOP_LEVEL })]] : []),
        [t('Water'), home ? (cell.watered ? t('Connected') : t('Not connected')) : '—', '', home && !cell.watered],
        // A house needs a road as much as it needs water, so the inspector has
        // to name it — otherwise a fed house earning nothing is a mystery.
        [t('Road'), home ? (cell.roaded ? t('Connected') : t('Not connected')) : '—', '', home && !cell.roaded],
        [home ? t('Condition') : t('Coverage'), home ? condition : (reach ? t(':n cells', { n: reach }) : '—'), '', failing],
        // Not households x residents_per_home: a dry, unroaded or fallen house
        // houses nobody, and printing what it *would* hold would contradict the
        // capacity figure the HUD is showing at the same time.
        [t('Residents'), home ? String(residentsOf(grid, cell, K)) : '—'],
        [t('Tax'), tax, '', untaxed],
        [t('Upkeep'), upkeep ? t('−:n/day', { n: upkeep }) : '—'],
        // The trade good a souk deals in, or a producer sends it.
        [t('Goods'), GOODS[p?.category ?? p?.supplies] ?? '—'],
    ];

    // Once a town has events: is this house looked after?
    if (home && !ruined && eventsFrom !== null) {
        const i = grid.idx(x, y);
        const watched = grid.shelter('robbers')[i];
        const boarded = boardedFor !== null && nextEvent(townId, eventsFrom, stats.tick_count, E)?.day === boardedFor;
        const sheltered = grid.shelter('sandstorm')[i];
        rows.push(
            [t('Watched'), watched ? t('Yes') : t('No'), '', !watched],
            [t('Sheltered'), sheltered ? t('Yes') : boarded ? t('Boarded up') : t('No'), '', !sheltered && !boarded],
        );
    }

    // First and full width: it is a sentence, and what a half-tax souk is here for.
    // Only souks and producers have one; theirs also drop the rows with nothing to say.
    const supply = supplyRow(grid, x, y, graceLeft(today()));
    // In red only once the grace is over and the souk is collecting short.
    const short = p?.role === 'tax' && !grid.isFed(x, y) && !graceLeft(today());
    if (supply) rows = trimRows([[...supply, 'col-span-2', short], ...rows]);
    // Most of the city hall's rows would be empty, and its census follows.
    if (p?.hall) rows = trimRows(rows);

    // Which demands miss this house; none are counted through the grace. It
    // takes the place of the empty Goods cell, so the buttons below do not move.
    const missing = home && !ruined ? grid.unmet(x, y, today().needs) : [];
    if (missing.length) rows = [...rows.filter(([k]) => k !== t('Goods')), [t('Missing'), missing.join(t(', ')), 'col-span-2', true]];

    const taxButtons = () => Object.entries(K.tax_levels).map(([id, level]) => `
        <button data-tax="${id}" class="flex justify-between gap-2 border px-2.5 py-1.5 text-start text-[11px] hover:border-gold">
            <span>${level.label}</span><span class="text-muted">${taxText(level)}</span>
        </button>`).join('');
    // The buttons come first, so that nothing repainted by the day can move them.
    const seat = !p?.hall ? '' : `${fallen ? '' : `<div class="border-b border-hairline px-4 py-3">
            <div class="label-mono mb-2">${t('Tax')}</div>
            <div class="flex flex-col gap-1.5">${taxButtons()}</div>
            <p data-hud="low-tax" class="mt-2 h-9 overflow-hidden text-[11px] leading-snug text-rust"></p>
        </div>`}
        <div data-hud="census" class="grid grid-cols-2 gap-px border-b border-hairline bg-hairline"></div>`;

    box.innerHTML = `
        <div class="border-b border-hairline px-4 py-3">
            <div class="label-mono mb-1">${ruined ? t('ruin') : TYPES[cell.type]}</div>
            <div class="font-display text-xl text-parchment">${label}</div>
        </div>
        ${seat}
        <div class="grid grid-cols-2 gap-px bg-hairline">${cellsHtml(rows)}</div>
        ${!fallen && built?.levels ? `<button data-hud="upgrade" class="h-20 w-full overflow-hidden border-t border-hairline px-4 text-xs text-parchment enabled:hover:text-gold disabled:cursor-default disabled:text-dim"></button>` : ''}
        ${fallen ? '' : `<button data-hud="demolish" class="w-full border-t border-hairline px-4 py-2.5 text-xs text-muted hover:text-rust">
            ${t('Demolish — no refund')}
        </button>`}`;

    // The second click of a double-click lands on the repainted button, and
    // would buy another level with no refund.
    hud('upgrade')?.addEventListener('click', (e) => { if (e.detail < 2) upgrade(x, y); });
    hud('demolish')?.addEventListener('click', () => demolish(x, y));
    box.querySelectorAll('[data-tax]').forEach((btn) => {
        btn.addEventListener('click', () => setTax(btn.dataset.tax));
    });
    scene.showCoverage(x, y, reach ?? 0, span);
    paintUpgrade();
    paintHall();
}

/** Everything upgradeBlocker needs that changes as the days pass. */
const purse = () => ({ treasury: stats.treasury, peak, ranks, ruinedAt: K.ruined_at });

/**
 * The Upgrade button's text and disabled state. The rest of the inspector is a
 * snapshot, but this one spends money, so it is repainted every day and after
 * every edit.
 *
 * Its height is fixed, and it goes invisible rather than leaving the flow:
 * Demolish sits right below, and must never slide under a waiting pointer.
 */
function paintUpgrade() {
    const btn = hud('upgrade');
    if (!btn || !selected) return;

    const [x, y] = selected;
    const cell = grid.at(x, y);
    const home = cell.type === 'residential';
    // Rubble cannot be upgraded, and a house can collapse while it is inspected.
    btn.classList.toggle('invisible', home && cell.decay >= K.ruined_at);

    const reason = upgradeBlocker(grid, x, y, purse());
    const gain = previewUpgrade(grid, x, y, K, today()); // null at the top level
    btn.disabled = reason !== null;
    btn.innerHTML = [
        gain ? `<span class="block">${t('Upgrade to level :level — :cost', { level: grid.levelOf(cell) + 1, cost: grid.upgradeCost(cell) })}</span>
            <span class="block text-[11px] text-muted">${t('+:gain, +:tax tax/day', {
                gain: home ? t(':n residents', { n: gain.residents }) : t(':n cells reach', { n: gain.reach }),
                tax: gain.tax,
            })}</span>` : '',
        reason ? `<span class="block text-[11px] ${gain ? 'text-rust' : ''}">${reason}</span>` : '',
    ].join('');
}

/**
 * The building ledger: what is standing, and what it costs to keep standing.
 *
 * A snapshot taken when it opens, not a live view — the same contract
 * paintInspector() has, and the panel is meant to be opened, read and closed
 * rather than left up. It does not stop the clock or block the map: the numbers
 * simply age until it is reopened.
 *
 * Every figure here is one the sim already computed. The structural half —
 * counts, per-type upkeep, and how the housing splits — is `Grid#ledger()`; the
 * money is `derived`, the same object the top bar is painted from, so the
 * footer is literally the arithmetic behind the treasury delta rather than a
 * second opinion about it.
 */
function paintLedger() {
    const rows = grid.ledger(K.ruined_at);
    const net = derived.income - derived.upkeep;

    // The tick's income loop has exactly one source — housing tax — so this is
    // that figure, not a re-derivation of it. See the comment on it in tick.js.
    const tax = derived.income;

    const cell = (v, cls = 'text-parchment') =>
        `<td class="px-3 py-1.5 text-end font-mono text-[12px] ${cls}">${v}</td>`;

    const body = rows.map((r) => {
        const main = `<tr class="border-t border-hairline">
            <td class="px-3.5 py-1.5 text-[12px] text-parchment">${r.label}</td>
            ${cell(r.count, 'text-muted')}
            ${cell(r.upkeep ? `\u2066−${r.upkeep}\u2069` : '—', r.upkeep ? 'text-rust' : 'text-[#4a3d29]')}
        </tr>`;

        if (!r.homes) return main;

        // Housing is the only row that earns, so it is the only one that has to
        // explain itself. Three states, not two: a house can be fully served
        // and still be outside every souk's reach, which is the case a player
        // cannot otherwise see.
        const { served, unserved, taxed, untaxed, damaged, ruined } = r.homes;
        const note = (label, n, cls) => (n
            ? `<div class="flex justify-between ${cls}"><span>${label}</span><span class="font-mono">${n}</span></div>`
            : '');

        return `${main}
            <tr><td colspan="3" class="bg-[#150f0a] px-3.5 py-2 text-[11px] leading-relaxed">
                ${note(t('Served'), served, 'text-muted')}
                ${note(t('— earning tax'), taxed, 'ps-3 text-[#7f9b6a]')}
                ${note(t('— outside souk reach'), untaxed, 'ps-3 text-rust')}
                ${note(t('— damaged, paying nothing'), damaged, 'ps-3 text-rust')}
                ${note(t('Not served'), unserved, 'text-rust')}
                ${note(t('Collapsed'), ruined, 'text-rust')}
                <div class="mt-1 flex justify-between border-t border-hairline pt-1 text-parchment">
                    <span>${t('Tax collected')}</span><span class="font-mono">${t(':n/day', { n: tax })}</span>
                </div>
            </td></tr>`;
    }).join('');

    hud('ledger').querySelector('[data-part="body"]').innerHTML = `
        <div class="flex items-center justify-between border-b border-hairline px-4 py-3">
            <div>
                <div class="label-mono mb-1">${t('Ledger')}</div>
                <div class="font-display text-xl text-parchment">${t('Day :n', { n: stats.tick_count })}</div>
            </div>
            <button data-part="close" class="px-1 text-lg leading-none text-[#4a3d29] hover:text-parchment"
                    title="${t('Close')}">×</button>
        </div>

        ${rows.length ? `<table class="w-full">
            <thead><tr class="text-start">
                <th class="label-mono px-3.5 py-2">${t('Standing')}</th>
                <th class="label-mono px-3 py-2 text-end">${t('No.')}</th>
                <th class="label-mono px-3 py-2 text-end">${t('Upkeep')}</th>
            </tr></thead>
            <tbody>${body}</tbody>
        </table>` : `<p class="px-4 py-6 text-center text-xs text-muted">${t('Nothing built yet.')}</p>`}

        <div class="border-t border-hairline bg-[#150f0a] px-4 py-3 text-[12px]">
            <div class="flex justify-between py-0.5">
                <span class="text-muted">${t('Income')}</span>
                <span class="font-mono text-[#7f9b6a]">${t('+:n/day', { n: derived.income })}</span>
            </div>
            <div class="flex justify-between py-0.5">
                <span class="text-muted">${t('Upkeep')}</span>
                <span class="font-mono text-rust">${t('−:n/day', { n: derived.upkeep })}</span>
            </div>
            <div class="mt-1 flex justify-between border-t border-hairline pt-1.5">
                <span class="text-parchment">${t('Net')}</span>
                <span class="font-mono ${net >= 0 ? 'text-[#7f9b6a]' : 'text-rust'}">${t(net >= 0 ? '+:n/day' : '−:n/day', { n: Math.abs(net) })}</span>
            </div>
        </div>`;

    hud('ledger').querySelector('[data-part="close"]').addEventListener('click', () => toggleLedger(false));
}

/** @param {boolean} [open] force a state; omit to flip it. */
function toggleLedger(open) {
    const box = hud('ledger');
    const show = open ?? box.classList.contains('hidden');

    // `hidden` off, `flex` on — the wrapper centres its card with flexbox, so
    // dropping `hidden` alone would leave it display:block and off-centre.
    box.classList.toggle('hidden', !show);
    box.classList.toggle('flex', show);
    hud('ledger-toggle').classList.toggle('border-gold', show);
    hud('ledger-toggle').classList.toggle('text-gold', show);

    // Painted on the way in only: a snapshot, deliberately.
    if (show) {
        toggleResearch(false);
        paintLedger();
    }
}

const ledgerOpen = () => !hud('ledger').classList.contains('hidden');

/* ── research ─────────────────────────────────────────────────────────── */

const researchOpen = () => !hud('research').classList.contains('hidden');
const researchView = () => research.view(stats.tick_count, pointsPerDay(grid));
/** What stands, by building type: a project needs its school or library. */
const standing = () => new Set(grid.cells.map((c) => c.building));

/** The top bar's days left, and the tree when it is up. Unlike the ledger, live. */
function paintResearch() {
    const view = researchView();
    hud('research-toggle').querySelector('[data-part="days"]').textContent =
        view.now ? daysText(Math.max(0, view.ends - stats.tick_count)) : '';
    if (!researchOpen()) return;

    const body = hud('research').querySelector('[data-part="body"]');
    // Rewritten whole, so keyboard focus is carried over by hand.
    const held = body.contains(document.activeElement) ? document.activeElement.dataset : null;
    body.innerHTML = treeHtml(projects, view, {
        has: { treasury: stats.treasury, standing: standing() },
        day: stats.tick_count,
        rate: pointsPerDay(grid),
        chosen,
        waiting: research.waiting(),
        fallen,
    });
    if (held) {
        body.querySelector(held.project ? `[data-project="${held.project}"]` : `[data-part="${held.part}"]`)?.focus();
    }
}

/** @param {boolean} [open] force a state; omit to flip it. */
function toggleResearch(open) {
    const box = hud('research');
    const show = open ?? box.classList.contains('hidden');

    box.classList.toggle('hidden', !show);
    box.classList.toggle('flex', show);
    hud('research-toggle').classList.toggle('border-gold', show);
    hud('research-toggle').classList.toggle('text-gold', show);

    if (show) {
        toggleLedger(false);
        paintResearch();
    }
}

/**
 * Reserve the coins and ask the server to start the project: it takes the price
 * and the points itself, and its reply says whether it did (settleResearch).
 */
function startResearch(id) {
    if (fallen || !projects[id]) return;

    // Checked again, at the moment of spending.
    const why = blocker(id, projects, researchView(), { treasury: stats.treasury, standing: standing() });
    if (why || !research.start(stats, id, projects[id].coins)) return paintResearch();

    saver.touch();
    saver.flush();
    paint();
    paintSizes();
    paintUpgrade();
    status(t('starting the research…'));
}

/** What a save reply says about research: the points, and the project waiting. */
function settleResearch(reply) {
    const known = research.view(0, 0).done.length;
    const answer = research.settle(stats, reply);
    // The server can finish a project this page has not counted yet.
    research.view(0, 0).done.slice(known).forEach(finishResearch);

    // As for land: the reply is to a save sent before the click.
    if (answer?.result === 'waiting') {
        saver.touch();
        queueMicrotask(saver.flush);
        return;
    }
    if (answer) {
        status(answer.result === 'granted'
            ? t('research started')
            : t('the project could not be started — the coins are back'));
    }
    paint();
    paintSizes();
    paintUpgrade();
}

/** The build buttons' figures that research changes: the daily bill and the reach. */
function paintToolFigures() {
    document.querySelectorAll('[data-tool] [data-part="upkeep"]').forEach((el) => {
        const daily = grid.upkeepOf(el.closest('[data-tool]').dataset.tool);
        el.textContent = daily ? t('−:n/day', { n: daily }) : '';
    });
    document.querySelectorAll('[data-tool] [data-part="desc"]').forEach((el) => {
        const tool = el.closest('[data-tool]').dataset.tool;
        // boot's words are already translated, with the number still to fill in.
        el.textContent = placeables[tool].desc.replace(':n', () => grid.figureOf(tool));
    });
}

/** Put a finished project to work, and say so. */
function finishResearch(id) {
    grid.setEffects(effectsOf(projects, research.view(0, 0).done));
    refreshAfterEdit(); // the day's figures, the meshes, the HUD and a save
    paintToolFigures();
    paintInspector(); // new figures, and the ring at the new reach
    if (ledgerOpen()) paintLedger();

    const { label, desc } = projects[id];
    const box = hud('research-done');
    box.querySelector('[data-part="name"]').textContent = label;
    box.querySelector('[data-part="desc"]').textContent = desc;
    box.classList.remove('hidden');
    clearTimeout(researchTimer);
    researchTimer = setTimeout(() => box.classList.add('hidden'), RANKUP_MS);
    status(t('research finished: :name', { name: label }));
}

/* ── actions ──────────────────────────────────────────────────────────── */

/**
 * A tier is available once the town has been big enough to justify it. Peak,
 * like the ranks: the large tier arrives with City and must not leave without it.
 */
const unlocked = (id) => peak >= (sizes[id]?.min_pop ?? 0);

/**
 * Grey out what the town has not earned yet. This gates new placement only:
 * nothing already standing is touched, whatever rank it belongs to.
 */
function paintLocks() {
    document.querySelectorAll('[data-tool]').forEach((btn) => {
        const reason = lockReason(placeables[btn.dataset.tool], peak, ranks)
            ?? (grid.atLimit(btn.dataset.tool) ? ONE_ONLY[btn.dataset.tool] : null);
        btn.disabled = reason !== null;
        btn.title = reason ?? '';
        btn.classList.toggle('opacity-35', reason !== null);
    });
}

function paintSizes() {
    // The practice town builds small only.
    const sizable = !tutorial && Boolean(tool && placeables[tool]?.sizes);
    hud('sizes').classList.toggle('hidden', !sizable);

    hud('sizes').querySelectorAll('[data-size]').forEach((btn) => {
        const id = btn.dataset.size;
        const open = unlocked(id);
        const on = sizable && open && id === size;

        btn.disabled = !open;
        btn.title = open ? '' : t('Unlocks at :n population', { n: sizes[id].min_pop });
        btn.classList.toggle('border-gold', on);
        btn.classList.toggle('text-gold', on);
        btn.classList.toggle('border-edge', !on);
        btn.classList.toggle('text-dim', !on && open);
        btn.classList.toggle('opacity-35', !open);
        // Price and daily bill together, both read off the grid at this tier so
        // the pair on screen is the pair the sim will actually charge.
        const daily = grid.upkeepOf(tool, id);
        btn.querySelector('[data-part="price"]').textContent =
            sizable ? grid.costOf(tool, id) : '';
        btn.querySelector('[data-part="upkeep"]').textContent =
            sizable && daily ? t('−:n/d', { n: daily }) : '';
    });
}

function selectSize(id) {
    if (!unlocked(id)) {
        status(t(':size unlocks at :n population', { size: sizes[id].label.toLowerCase(), n: sizes[id].min_pop }));
        return;
    }
    size = id;
    paintSizes();
    // The ghost is drawn at the selected tier's scale, so switching tiers has
    // to redraw it — including while the pointer is already sitting on a cell.
    scene.setGhost(tool, placeables, sizes, size);
    if (tool) status(t('placing :size :label', { size: sizes[size].label.toLowerCase(), label: placeables[tool].label.toLowerCase() }));
}

const HINTS = {
    none: t('Pick a structure to preview it on the map.'),
    // Names the block explicitly: a tier above the first takes ground down and
    // to the right of the cell you click, and the pads under the ghost are the
    // only warning before the money is spent.
    place: t('Move over the map for a placement preview. Amber means it will land; a rust cell is one that is in the way. Bigger tiers claim a block down and right of the cursor — the bright amber border marks where the town ends.'),
    demolish: t('Click any built tile to clear it, as many as you like. Nothing is refunded. Right-click or Escape to stop.'),
    land: t('Blocks for sale are outlined beside your land, each with its price (rust while the treasury is short). Zoom out to see them all, and click one to buy it. Nothing is refunded. Right-click or Escape to stop.'),
};

function selectTool(id) {
    // Dropping a tool is always allowed; picking one up is not.
    if (fallen && id) return;

    const locked = lockReason(placeables[id], peak, ranks);
    if (locked) {
        status(`${placeables[id].label} ${locked}`);
        return;
    }

    tool = tool === id ? null : id;

    document.querySelectorAll('[data-tool]').forEach((btn) => {
        const on = btn.dataset.tool === tool;
        // Demolish wears rust rather than gold — it is the one control in the
        // panel that takes something away. Class names are spelled out rather
        // than built from a variable so Tailwind's scanner can still see them.
        const razing = btn.dataset.tool === DEMOLISH;
        const glyph = btn.querySelector('[data-part="glyph"]');

        btn.classList.toggle('border-s-gold', on && !razing);
        btn.classList.toggle('border-s-rust', on && razing);
        btn.classList.toggle('border-s-transparent', !on);
        btn.classList.toggle('bg-[#1f1810]', on && !razing);
        btn.classList.toggle('bg-[#231310]', on && razing);
        glyph.classList.toggle('text-gold', on && !razing);
        glyph.classList.toggle('border-gold', on && !razing);
        glyph.classList.toggle('text-rust', on && razing);
        glyph.classList.toggle('border-rust', on && razing);
    });

    scene.setGhost(tool, placeables, sizes, size);
    scene.showWaterPreview(null);
    paintSizes();
    closeLandCard();
    paintOffers();

    const mode = tool === DEMOLISH || tool === LAND ? tool : (tool ? 'place' : 'none');
    hud('hint').textContent = HINTS[mode];
    status({
        demolish: () => t('demolishing — no refund'),
        land: () => t('choose a block of land'),
        place: () => t('placing :label', { label: placeables[tool].label.toLowerCase() }),
        none: () => t('ready'),
    }[mode]());
}

/**
 * Drop whatever is in hand — the held tool (including demolish mode) and the
 * inspected tile both. One gesture, one meaning: right-click and Escape run
 * this, so neither leaves the player half-way out of something.
 */
function cancel() {
    if (tool) selectTool(null);
    if (selected) {
        selected = null;
        paintInspector();
    }
}

/**
 * Recompute the derived figures after the grid changes, without advancing a
 * day. Order is a pure function of coverage, so a watchtower has to register
 * the instant it lands — waiting for the next tick reads as a broken button.
 */
function refreshAfterEdit() {
    derived = tick(grid, today(), K);
    stats.order_level = derived.order_level;
    scene.rebuild();
    saver.touch();
    paint();
    paintAlert();
    // A tier can unlock as the town grows, and the price shown must follow the
    // selected tool.
    paintSizes();
    // The city hall's button greys out as it is built and returns as it goes.
    paintLocks();
    paintUpgrade();
}

// What a refused placement says, by Grid#refusalReason.
const REFUSALS = {
    river: t('that is river'), hill: t('that is a hill'), 'not your land': t('not your land'),
    'not on the river': t('that must touch the river'),
    'river not yours': t('that river is not yours — buy its land first'),
};

// The buildings a town has only one of, and what asking for a second says.
const ONE_ONLY = {
    city_hall: t('one city hall is enough'),
    library: t('one library is enough'),
};

function place(x, y) {
    if (fallen) return;

    const p = placeables[tool];
    const cost = grid.costOf(tool, size);

    // Before the price: no sum of coins would buy a second one.
    if (grid.refusalReason(x, y, tool, size) === 'one only') {
        status(ONE_ONLY[tool]);
        return;
    }
    if (stats.treasury < cost) {
        status(t('treasury short — :label costs :cost', { label: p.label, cost }));
        return;
    }
    if (!grid.place(x, y, tool, size)) {
        // A large building needs its whole block, and the ghost has already
        // shown which cell is in the way — this only has to say why. What no
        // clearing would fix comes first.
        const n = grid.footprintFor(tool, size);
        const why = grid.refusalReason(x, y, tool, size);
        status(REFUSALS[why] ?? (n > 1 ? t(':label needs a clear :side×:side', { label: p.label, side: n }) : t('cell occupied')));
        return;
    }

    stats.treasury -= cost;
    refreshAfterEdit();
    // Nothing left to place with it, so it is put down.
    if (grid.atLimit(tool)) selectTool(null);
    paintInspector(); // a road can supply the souk being inspected
    status(t(':label placed at :x, :y', { label: p.label, x, y }));
}

/** Raise the inspected building one level. Checked again here, at the moment of spending. */
function upgrade(x, y) {
    if (fallen) return;

    const reason = upgradeBlocker(grid, x, y, purse());
    if (reason) {
        status(reason);
        return;
    }

    const cell = grid.at(x, y);
    stats.treasury -= grid.upgradeCost(cell);
    grid.upgrade(x, y);
    refreshAfterEdit();
    paintInspector(); // new figures, and the coverage ring at the new reach
    status(t(':label upgraded to level :level', { label: grid.placeableAt(cell).label, level: grid.levelOf(cell) }));
}

/** The city hall's buttons. Refigured like an edit, which also saves the setting. */
function setTax(id) {
    if (fallen) return;

    taxLevel = id;
    refreshAfterEdit();
    status(t('tax set to :level', { level: K.tax_levels[id].label.toLowerCase() }));
}

/**
 * Clear one cell. The single path for all three ways in — the sticky toolbar
 * mode, the inspector's button and shift-click — so they cannot drift.
 */
function demolish(x, y) {
    if (fallen || !grid.clear(x, y)) return;
    selected = null;
    refreshAfterEdit();
    paintInspector();
    // Said every time rather than behind a confirmation dialog: the cost of a
    // mistake is one building, and a modal on every tile would make clearing a
    // quarter unbearable.
    status(t('cleared :x, :y — no refund', { x, y }));
}

/**
 * Show the blocks for sale while the land tool is held. Redrawn only when what
 * is on screen would change (a block bought, or the treasury crossing the
 * price), not every day.
 */
function paintOffers() {
    const ids = tool === LAND ? grid.buyable() : null;
    const price = grid.landPrice();
    const affordable = stats.treasury >= price;
    const key = ids && `${ids} ${price} ${affordable}`;
    if (key === offersShown) return;

    offersShown = key;
    scene.showLand(ids && ids.map((id) => ({ id, price, affordable })));
}

/** The buy-land card's price, and whether its Buy can be pressed. */
function paintLandCard() {
    if (landPick === null) return;

    const box = hud('buy-land');
    const price = grid.landPrice();
    box.querySelector('[data-part="price"]').textContent = t(':n coins', { n: num(price) });
    box.querySelector('[data-part="buy"]').disabled = purchase.waiting() || stats.treasury < price;
}

function closeLandCard() {
    landPick = null;
    hud('buy-land').classList.add('hidden');
}

/** A click on the map with the land tool: ask before spending, or say why not. */
function pickLand(x, y) {
    closeLandCard();
    if (fallen) return;

    const id = grid.blockAt(x, y);
    const price = grid.landPrice();

    if (grid.owns(x, y)) return status(t('that land is already yours'));
    if (!grid.buyable().includes(id)) return status(t('only a block beside your land can be bought'));
    if (!purchase.waiting() && stats.treasury < price) return status(t('treasury short — this block costs :n', { n: price }));

    landPick = id;
    hud('buy-land').classList.remove('hidden');
    paintLandCard();
    status(purchase.waiting() ? t('the last purchase is still being saved') : t('block for sale'));
}

/**
 * Reserve the price and ask the server for the block: it takes the price itself,
 * and the block joins the town when its reply says so (settleLand).
 */
function buyLand() {
    const id = landPick;
    const price = grid.landPrice();

    // Checked again, at the moment of spending.
    if (fallen || !grid.buyable().includes(id)) return closeLandCard();
    if (purchase.waiting()) return status(t('the last purchase is still being saved'));
    if (!purchase.reserve(stats, id, price)) return status(t('treasury short — this block costs :n', { n: price }));

    closeLandCard();
    saver.touch();
    saver.flush();
    paint();
    paintSizes();
    paintUpgrade();
    status(t('buying the block…'));
}

/** What a save reply says about the block that is waiting, if one is. */
function settleLand(land) {
    const answer = purchase.settle(stats, land);
    if (!answer) return;

    // The reply is to a save sent before the click. The saver is still busy
    // while it reports that, so the next save is queued behind it.
    if (answer.result === 'waiting') {
        saver.touch();
        queueMicrotask(saver.flush);
        return;
    }

    closeLandCard(); // the price may have just changed under it
    if (answer.result === 'granted') {
        grid.buy(answer.id);
        scene.drawLand();
        refreshAfterEdit();
        status(t('the block is yours'));
    } else {
        paint();
        paintSizes();
        paintUpgrade();
        status(t('the block could not be bought — the coins are back'));
    }
}

scene.onPick = ([x, y], shift) => {
    // Shift-click stays: it is the fast path for one tile without leaving the
    // tool you are holding. Demolish mode is the sticky version of it.
    if (shift || tool === DEMOLISH) return demolish(x, y);
    if (tool === LAND) return pickLand(x, y);
    if (tool) return place(x, y);

    // Clicking any quarter of a 2x2 inspects the building, not the empty-looking
    // cell it covers — the anchor is where all of its state lives.
    const a = grid.anchorOf(x, y);
    selected = a.cell.type === 'empty' ? null : [a.x, a.y];
    paintInspector();
};

scene.onCancel = cancel;

/**
 * Water-reach preview. Only the two placeables that move water raise it — for
 * anything else the ghost footprint already says everything there is to say.
 */
scene.onHover = (cell) => {
    const p = tool && placeables[tool];
    const movesWater = p && (p.tile === 'water' || p.role === 'water');

    scene.showWaterPreview(
        cell && movesWater ? grid.previewWater(cell[0], cell[1], tool) : null,
        grid.wet,
    );
};

function setSpeed(rate) {
    speed = rate;
    if (rate) softNight = rate >= 8;
    hud('speeds').querySelectorAll('[data-speed]').forEach((b) => {
        const on = Number(b.dataset.speed) === speed;
        b.classList.toggle('border-gold', on);
        b.classList.toggle('text-gold', on);
        b.classList.toggle('border-edge', !on);
        b.classList.toggle('text-dim', !on);
    });
    status(speed ? t('speed :rate', { rate: `${speed}x` }) : t('paused'));
}

/* ── wiring ───────────────────────────────────────────────────────────── */

document.querySelectorAll('[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => selectTool(btn.dataset.tool));
});

hud('event').querySelector('[data-part="board"]').addEventListener('click', (e) => {
    // The second click of a double-click could land on the next event's button.
    if (e.detail >= 2) return;

    const event = comingEvent();
    if (event?.kind !== 'sandstorm') return;
    const price = boardPrice(grid, exposed(grid, event, K.ruined_at, boardedFor), E);
    const was = boardedFor;
    boardedFor = boardUp(stats, price, event.day, boardedFor);
    if (boardedFor === was) return;

    saver.touch();
    saver.flush();
    paint();
    paintSizes();
    paintUpgrade();
    paintInspector();
    status(t('the town is boarded up'));
});

/*
 * Swap each button's glyph for a render of the actual structure.
 *
 * Deliberately not awaited and deliberately not fatal: the panel is fully usable
 * with the glyphs it ships with, so a machine that cannot render these keeps
 * them — same fallback the scene itself takes, one step further down. Every kind
 * is drawn once at boot and cached in the returned map.
 */
const kindOfTool = (id) => placeables[id]?.building ?? id;

thumbnails(Object.keys(placeables).map(kindOfTool)).then((art) => {
    document.querySelectorAll('[data-tool]').forEach((btn) => {
        const url = art[kindOfTool(btn.dataset.tool)];
        // Demolish has no geometry, and neither has anything if WebGL is out.
        if (!url) return;

        const glyph = btn.querySelector('[data-part="glyph"]');
        glyph.textContent = '';
        glyph.style.background = `center/contain no-repeat url(${url})`;
    });
});

hud('clear-tool').addEventListener('click', () => selectTool(null));
hud('tutorial-done')?.querySelector('[data-part="stay"]').addEventListener('click', () => {
    readyClosed = true;
    hud('tutorial-done').classList.add('hidden');
});

/*
 * Collapse a panel to its header. Purely a view state — nothing is persisted
 * and, deliberately, nothing is deselected: hiding the build panel to see the
 * ground underneath it is most useful precisely when you are mid-placement.
 */
function collapses(button, body, show, hide) {
    button.addEventListener('click', () => {
        const off = body.classList.toggle('hidden');
        // Folded away, the arrow points the way the text runs.
        button.textContent = off ? (rtl ? '◂' : '▸') : '▾';
        button.title = off ? show : hide;
    });
}

collapses(hud('collapse-panel'), hud('build-body'), t('Show the build panel'), t('Hide the build panel'));
collapses(hud('collapse-goals'), hud('goals').querySelector('[data-part="list"]'), t('Show the goals'), t('Hide the goals'));
collapses(hud('collapse-demands'), hud('demands').querySelector('[data-part="list"]'), t('Show the demands'), t('Hide the demands'));

hud('ledger-toggle').addEventListener('click', () => toggleLedger());
hud('research-toggle').addEventListener('click', () => toggleResearch());

// The tree is rewritten as the days pass, so its clicks are caught on the panel.
hud('research').addEventListener('click', (e) => {
    if (e.target.closest('[data-part="close"]')) return toggleResearch(false);

    const box = e.target.closest('[data-project]');
    if (box) {
        chosen = box.dataset.project;
        return paintResearch();
    }
    // A double-click's second click must not spend.
    if (e.target.closest('[data-part="start"]') && e.detail < 2) startResearch(chosen);
});

// The card can open under a double-click's pointer, whose second click must not buy.
hud('buy-land').querySelector('[data-part="buy"]').addEventListener('click', (e) => { if (e.detail < 2) buyLand(); });
hud('buy-land').querySelector('[data-part="cancel"]').addEventListener('click', closeLandCard);

window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;

    // Layered: Escape closes a panel if one is up, and only drops the held tool
    // once none is. Otherwise dismissing a panel would also throw away whatever
    // the player was in the middle of placing.
    if (researchOpen()) toggleResearch(false);
    else if (ledgerOpen()) toggleLedger(false);
    else cancel();
});

hud('sizes').querySelectorAll('[data-size]').forEach((btn) => {
    btn.addEventListener('click', () => selectSize(btn.dataset.size));
});

hud('speeds').querySelectorAll('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => setSpeed(Number(btn.dataset.speed)));
});

/* ── loop ─────────────────────────────────────────────────────────────── */

let last = performance.now();

/** True while game.blade.php covers a screen too narrow to play on. */
const narrow = window.matchMedia('(max-width: 999.98px)');

function frame(now) {
    requestAnimationFrame(frame);

    const dt = Math.min(100, now - last);
    last = now;

    // Behind the turn-your-tablet card no day passes.
    if (speed > 0 && !narrow.matches) {
        accumulator += dt * speed;
        // `speed` again: a fall part-way through a batch of days ends it there.
        while (speed > 0 && accumulator >= MS_PER_TICK) {
            accumulator -= MS_PER_TICK;

            const before = { water: derived.water_pct, order: stats.order_level, pop: stats.population };

            // Houses rot before the day is counted, so a collapse shows up in
            // the same tick that caused it.
            const { collapsed, mended } = advanceDecay(grid, K, { ruin: boot.modeRules.ruin });
            const struck = strikeToday();

            // For some days after a strike, fewer newcomers arrive.
            const eventFactor = slowFactor(grid, {
                townId, from: eventsFrom, tickCount: stats.tick_count,
                harm: boot.modeRules.ruin, K, E, boardedFor,
            });
            derived = tick(grid, { ...today(), peak, eventFactor }, K);
            stats.treasury = derived.treasury;
            stats.population = derived.population;
            stats.order_level = derived.order_level;
            stats.tick_count = derived.tick_count;
            // As the grace ends, the day just counted paid in full and the next
            // will not: the ledger and top bar must say what the inspector says.
            // Unfed souks turn dull the same day.
            if (stats.tick_count === boot.state.supply_from) {
                derived.income = tick(grid, today(), K).income;
                scene.starves = starves();
                scene.rebuild();
                paintInspector(); // else it still promises a day of full tax
            }
            peak = Math.max(peak, stats.population);
            // The grace has ended or a rank has brought a new demand: the panel
            // and the inspector must say what the next day will do with it.
            if (today().needs.length !== derived.demands.length) {
                const { demands, demandFactor } = tick(grid, today(), K);
                Object.assign(derived, { demands, demandFactor });
                paintInspector();
            }

            deltas = {
                water: derived.water_pct - before.water,
                order: stats.order_level - before.order,
                population: stats.population - before.pop,
            };

            saver.touch();
            paint();
            paintRank();
            paintAlert();
            paintSizes();
            paintLocks();
            paintUpgrade();
            announceRankUp();

            // Only redraw the town when a house actually falls — a full mesh
            // rebuild every tick would be wasted work on a stable town.
            // A house mended or struck looks different too.
            if (collapsed || mended || struck?.houses.length) scene.rebuild();
            if (collapsed) {
                status(collapsed === 1 ? t('1 house collapsed') : t(':n houses collapsed', { n: collapsed }));
            }
            const finished = research.advance(stats.tick_count);
            if (finished) finishResearch(finished);

            warn();
            if (struck) {
                // Saved at once: until then a reload would strike again.
                saver.flush();
                paintInspector();
                sayStrike(struck);
            }

            // Last, so the card and its status line have the final word on the
            // day. Asked only of a mode that can fall: `fallen` also locks
            // building, which must never happen to a relaxed town.
            if (boot.modeRules.can_fall) {
                const day = fallStep(zeroDays, stats.population, peak, boot.fall);
                const was = zeroDays;
                zeroDays = day.zeroDays;

                // Said as the count starts and as it ends, not daily, so it does
                // not talk over what the player is doing to stop it.
                if (day.fallen) declareFall();
                else if (zeroDays && !was) {
                    const left = fallDaysLeft(zeroDays, boot.fall);
                    status(t('the town is empty — it falls in :days without people', { days: daysText(left) }));
                } else if (was && !zeroDays) status(t('people are back'));
            }
        }
    }

    // The day/night clock runs between days too, and stops with them.
    const time = accumulator / MS_PER_TICK;
    if (clockAt(time) !== shownTime) {
        paintClock();
        keepTime();
    }
    const struckLast = lastEvent(townId, eventsFrom, stats.tick_count, E);
    const haze = struckLast?.kind === 'sandstorm' && struckLast.day === stats.tick_count;
    scene.setSky(skyAt(time, { soft: softNight, haze }), haze);
    scene.render();
}

selectTool(null);
paintSizes();
paintLocks();
paintToolFigures();
if (fallen) {
    // Already lost before this visit: nothing runs and nothing is ever saved.
    saver.stop();
    showFallen();
} else {
    // Running would lose an emptied town within seconds of opening it. Building
    // works while paused, so hold the clock until the player starts it.
    const emptied = emptyAtBoot(stats.population, peak, boot.modeRules.can_fall, fallen, boot.fall, grid.homes().length);
    // An older town's first opening under the supply rule is held too.
    const newRule = newRuleAtBoot(stats.tick_count, boot.state.supply_from, boot.supplyGraceDays, grid.sources('tax').length);
    setSpeed(emptied || newRule ? 0 : 1);
    // After the speed, which would overwrite what it says, and before the
    // warnings, which must not be overwritten by it.
    pay(boot.goals);
    if (newRule) status(t('souks now need supplies — read the notice, then press play'));
    if (emptied) {
        const trouble = stats.population ? t('No house stands') : t('This town is empty');
        status(t(':trouble. It falls after :days without people. Build homes, then press play.', {
            trouble, days: daysText(boot.fall.grace_days),
        }));
    }
}
paint();
paintRank();
paintGoals(boot.goals.show);
paintInspector();
paintAlert();
requestAnimationFrame(frame);
