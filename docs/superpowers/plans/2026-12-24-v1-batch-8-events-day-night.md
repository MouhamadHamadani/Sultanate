# Batch 8: Events and Day/Night Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Robbers and sandstorms that are announced and can be prepared for, then a day/night cycle for the look of the town.

**Architecture:** The browser works events out from the town id and the day, like decay: a pure `events.js` decides when, who is exposed and what is lost, and `main.js` applies it in the day loop. The server only starts the clock (`state.events_from`) and stores the board-up (`state.boarded_for`). Day/night is a pure `sky.js` read by `Scene#setSky` every frame.

**Tech Stack:** Laravel 12 / PHPUnit, plain ES modules, Three.js, node `assert` self-checks.

**Spec:** `docs/superpowers/specs/2026-12-24-v1-batch-8-events-day-night-design.md`. Read it with this plan.

## Global Constraints

- The game page (`game.blade.php`, `resources/js/game/*`) is never a Livewire component.
- Game numbers live only in `config/sultanate.php` (keep its LF line endings). Colours and light strengths are look, not game numbers, and live in JS.
- The server never rejects a save and adds no checks for events; `save.js` treats any 4xx as fatal.
- Every player-readable text is in English and Arabic (`t()` / `__()` plus `lang/ar.json`). Arabic agrees with any number. Use `start`/`end` classes, never `left`/`right`.
- Nothing reads a mode name. Harm (stolen, damaged, wrecked) is gated on `modeRules.ruin`.
- Anything hashed from a cell's coordinates subtracts `grid.ox` / `grid.oy`.
- Values: `calm_days` 30, `every_days` 30, `spread_days` 9, `warning_days` 3, `board_share` 0.25, `loot_days` 3, `wreck_one_in` 5, `damage` 140, `slow_days` 5, `slow_max` 0.5, events from rank `village`, `days_per_cycle` 6.
- Commit by explicit path. Never commit `composer.lock`, `package-lock.json` or `.claude/observability/`. No push, no merge.
- Never play or reseed the dev town. A `public/hot` file means Mouhamad's Vite server is running: do not stop it.
- Branch `v1-batch-8-events-day-night`, cut from `main`. If another session is writing in this folder, use a worktree instead.

## Review Focus

Each has a test in the task named.

1. Robbers reach a treasury already below zero: nothing is taken and it is not raised to 0 (Task 2).
2. A house already badly worn when a storm hits: it ends at 239, still standing (Task 2).
3. Two clicks on Board up: charged once (Task 2).
4. A client posting `events_from`: ignored; its paid `boarded_for` survives a reload (Task 4).
5. An old town far past Village: the first strike is at least 30 days after its first save, never on opening (Tasks 1 and 4).

---

### Task 1: Config, schedule and who is exposed

**Files:**
- Create: `resources/js/game/events.js`, `tests/js/events.test.mjs`
- Modify: `config/sultanate.php`, `resources/js/game/grid.js`, `package.json` (`test` script)

**Interfaces — Produces:**
- `config('sultanate.events')`: `['rank' => 'village', 'calm_days' => 30, 'every_days' => 30, 'spread_days' => 9, 'warning_days' => 3, 'board_share' => 0.25, 'loot_days' => 3, 'wreck_one_in' => 5, 'damage' => 140, 'slow_days' => 5, 'slow_max' => 0.5]`; `config('sultanate.days_per_cycle')` = 6.
- `placeables.watchtower.protects = 'robbers'`, `placeables.garden.protects = 'sandstorm'`, `placeables.garden.rank = 'village'`.
- `Grid#shelter(kind: string): Uint8Array` — cells inside the reach of a building that `protects` this kind, research radius included (`_sources` + `_stamp`).
- `eventAt(townId, n, from, E): {n, day, kind}` — `kind` is `'robbers' | 'sandstorm'`, `day = from + n * every_days + offset`, offset `0..spread_days`, kind alternates with `townId + n` (even = robbers).
- `nextEvent(townId, from, tickCount, E)`: first event with `day > tickCount`, or null when `from` is null/undefined.
- `lastEvent(townId, from, tickCount, E)`: latest with `day <= tickCount`, or null.
- `exposed(grid, event, ruinedAt, boardedFor = null): {x, y}[]` — standing houses (`grid.homes`, rubble out) whose top-left cell is outside `grid.shelter(event.kind)`; `[]` for a sandstorm with `boardedFor === event.day`.

- [ ] **Step 0: Branch and commit what is already approved**

```powershell
git switch -c v1-batch-8-events-day-night
git add config/sultanate.php tests/Feature/PlayBootTest.php CLAUDE.md REPORT.md docs/superpowers/roadmap/v1-roadmap.md
git commit -m "feat: a day is 40 seconds"
git add docs/superpowers/specs/2026-12-24-v1-batch-8-events-day-night-design.md docs/superpowers/plans/2026-12-24-v1-batch-8-events-day-night.md
git commit -m "docs: batch 8 design and plan"
```

- [ ] **Step 1: Write the failing test** — `tests/js/events.test.mjs`; add `&& node tests/js/events.test.mjs` to the `test` script.

```js
import assert from 'node:assert/strict';
import { Grid } from '../../resources/js/game/grid.js';
import { eventAt, nextEvent, lastEvent, exposed } from '../../resources/js/game/events.js';

const P = {
    road: { tile: 'road', building: null, radius: null, role: null, cost: 10, upkeep: 0 },
    housing: { tile: 'residential', building: null, radius: null, role: null, cost: 60, upkeep: 2, sizes: true, levels: true },
    watchtower: { tile: 'service', building: 'watchtower', radius: 8, role: 'order', protects: 'robbers', cost: 480, upkeep: 24 },
    garden: { tile: 'service', building: 'garden', radius: 2, role: 'order', protects: 'sandstorm', cost: 45, upkeep: 2 },
};
const SIZES = {
    small: { households: 1, cost: 1, upkeep: 1, radius: 1, footprint: 1 },
    medium: { households: 5, cost: 5, upkeep: 5, radius: 2.2, footprint: 2 },
};
const LEVELS = { 2: { households: 1.5, tax: 1.5, upkeep: 1.5, radius: 1, trade: 1, cost: 0.75 } };
const E = {
    rank: 'village', calm_days: 30, every_days: 30, spread_days: 9, warning_days: 3,
    board_share: 0.25, loot_days: 3, wreck_one_in: 5, damage: 140, slow_days: 5, slow_max: 0.5,
};
const K = { tax_per_watered_home: 10, residents_per_home: 12, ruined_at: 240 };

const build = () => new Grid({ w: 30, h: 12, placeables: P, sizes: SIZES, levels: LEVELS });
const put = (g, tool, x, y, size) => assert.equal(g.place(x, y, tool, size), true, `${tool} at ${x},${y}`);
const at = (list) => list.map((h) => [h.x, h.y]);
const rob = { n: 0, day: 30, kind: 'robbers' };
const storm = { n: 0, day: 30, kind: 'sandstorm' };

// The schedule: fixed by the town and the number, 30 days apart, taking turns.
for (let n = 0; n < 20; n++) {
    const e = eventAt(7, n, 30, E);
    assert.ok(e.day >= 30 + 30 * n && e.day <= 39 + 30 * n, `event ${n} on day ${e.day}`);
    assert.deepEqual(eventAt(7, n, 30, E), e);
    assert.notEqual(e.kind, eventAt(7, n + 1, 30, E).kind);
}
assert.notEqual(eventAt(7, 0, 30, E).kind, eventAt(8, 0, 30, E).kind);
assert.ok(new Set(Array.from({ length: 50 }, (_, id) => eventAt(id, 0, 30, E).day)).size >= 5);

const first = eventAt(7, 0, 30, E);
assert.equal(nextEvent(7, null, 10, E), null);
assert.equal(nextEvent(7, 30, first.day - 1, E).day, first.day);
assert.equal(nextEvent(7, 30, first.day, E).n, 1);
assert.ok(nextEvent(7, 5030, 5000, E).day >= 5030, 'an old town gets its 30 days too');
assert.equal(lastEvent(7, 30, first.day - 1, E), null);
assert.equal(lastEvent(7, 30, first.day, E).n, 0);

// Exposure: watchtowers against robbers, gardens against sand.
{
    const g = build();
    put(g, 'housing', 2, 1);
    put(g, 'housing', 20, 1);
    put(g, 'watchtower', 3, 1);
    assert.deepEqual(at(exposed(g, rob, 240)), [[20, 1]]);
    assert.equal(exposed(g, storm, 240).length, 2, 'a tower shelters nothing from sand');
    put(g, 'garden', 1, 1);
    assert.deepEqual(at(exposed(g, storm, 240)), [[20, 1]]);
    assert.deepEqual(exposed(g, storm, 240, 30), [], 'boarded up for this storm');
    assert.equal(exposed(g, { ...storm, day: 60 }, 240, 30).length, 1, 'not for the next');
    assert.equal(exposed(g, rob, 240, 30).length, 1, 'boards stop no robber');
    g.at(20, 1).decay = 240;
    assert.deepEqual(exposed(g, rob, 240), [], 'rubble is not exposed');
}

// Research that widens watchtowers helps.
{
    const g = build();
    put(g, 'watchtower', 0, 1);
    put(g, 'housing', 10, 1);
    assert.equal(exposed(g, rob, 240).length, 1);
    g.setEffects({ radius: { watchtower: 2 }, upkeep: {}, feeds: 0, tax: 0, residents: 0, arrivals: 0 });
    assert.equal(exposed(g, rob, 240).length, 0);
}
console.log('events: all checks passed');
```

- [ ] **Step 2: Run it** — `node tests/js/events.test.mjs`. Expected: FAIL, `events.js` not found.
- [ ] **Step 3: Implement** the config keys, `Grid#shelter`, and the four functions. Use one local hash for every draw, so the low bits are mixed:

```js
const hash = (...ints) => {
    let h = 0x811c9dc5;
    for (const n of ints) {
        h = Math.imul(h ^ n, 0x5bd1e995);
        h ^= h >>> 15;
    }
    return h >>> 0;
};
```

- [ ] **Step 4: Run** `npm test` and `php artisan test`. Expected: all pass. A test that pins the garden's rank changes to `village`.
- [ ] **Step 5: Commit** — `git add resources/js/game/events.js tests/js/events.test.mjs config/sultanate.php resources/js/game/grid.js package.json` (plus any test updated), message `feat: when events come and which houses are exposed`.

---

### Task 2: The strike, boarding up and slowed newcomers

**Files:**
- Modify: `resources/js/game/events.js`
- Test: `tests/js/events.test.mjs`

**Interfaces — Consumes:** Task 1. **Produces:**
- `boardPrice(grid, houses, E): number` — sum of `Math.round(grid.costOf('housing', cell.size) * E.board_share)`.
- `boardUp(stats, price, day, boardedFor): number|null` — if `boardedFor !== day` and `stats.treasury >= price`, takes the price and returns `day`; else returns `boardedFor`, charging nothing.
- `forecast(grid, event, {townId, K, E, treasury = Infinity, boardedFor = null}): {houses, wrecked, stolen}` — pure. `houses` is `exposed(...)`. `wrecked` is `min(ceil(houses / wreck_one_in), standing - 1)` of them, those with the lowest `hash(townId, event.day, x - grid.ox, y - grid.oy)`. `stolen` is 0 for a sandstorm, else `min(Σ loot_days * Math.round(K.tax_per_watered_home * grid.multipliersOf(cell).tax), max(0, treasury))`.
- `strike(grid, event, sameOptions): {houses, wrecked, stolen, damaged}` — applies the forecast: wrecked `decay = K.ruined_at`; in a sandstorm every other exposed house `decay = max(decay, min(K.ruined_at - 1, decay + E.damage))`, and `damaged` counts them. The caller takes `stolen` off the treasury.
- `slowFactor(grid, {townId, from, tickCount, harm, K, E, boardedFor = null}): number` — for the day `tickCount + 1`: `1 - slow_max * exposed / standing` while that day is in `[last.day, last.day + slow_days)`, else 1. With `harm`, only a sandstorm slows.

- [ ] **Step 1: Add failing tests** (extend the import; `decay` helper as written):

```js
const row = (n) => { const g = build(); for (let i = 0; i < n; i++) put(g, 'housing', i * 2, 1); return g; };
const decays = (g) => g.homes().map((h) => h.decay);
const opts = { townId: 7, K, E };

// Boarding: a quarter of each house's price, paid once.
{
    const g = row(10);
    assert.equal(boardPrice(g, exposed(g, storm, 240), E), 150);
    const stats = { treasury: 200 };
    assert.equal(boardUp(stats, 150, 30, null), 30);
    assert.equal(stats.treasury, 50);
    assert.equal(boardUp(stats, 150, 30, 30), 30);
    assert.equal(stats.treasury, 50, 'a second click costs nothing');
    assert.equal(boardUp({ treasury: 10 }, 150, 60, 30), 30, 'too dear');
}

// Robbers take three days' tax from each and wreck one in five, rounded up.
{
    const g = row(10);
    const f = forecast(g, rob, { ...opts, treasury: 10000 });
    assert.equal(f.stolen, 300);
    assert.equal(f.wrecked.length, 2);
    assert.equal(forecast(g, rob, { ...opts, treasury: 100 }).stolen, 100);
    assert.equal(forecast(g, rob, { ...opts, treasury: -50 }).stolen, 0);
    assert.deepEqual(decays(g), Array(10).fill(0), 'a forecast touches nothing');
    assert.deepEqual(strike(g, rob, opts).wrecked, f.wrecked, 'the same houses every time');
    assert.equal(decays(g).filter((d) => d === 240).length, 2);
    assert.equal(decays(g).filter((d) => d === 0).length, 8);
    const sets = new Set(Array.from({ length: 11 }, (_, d) => JSON.stringify(forecast(row(10), { ...rob, day: 30 + d }, opts).wrecked)));
    assert.ok(sets.size > 1, 'another day, other houses');
}

// Loot grows with size and level.
{
    const g = build();
    put(g, 'housing', 0, 1, 'medium');
    put(g, 'housing', 4, 1);
    g.at(4, 1).level = 2;
    assert.equal(forecast(g, rob, opts).stolen, 150 + 45);
}

// A sandstorm damages every exposed house and wrecks one in five.
{
    const g = row(10);
    const hit = strike(g, storm, opts);
    assert.deepEqual([hit.wrecked.length, hit.damaged, hit.stolen], [2, 8, 0]);
    assert.equal(decays(g).filter((d) => d === 140).length, 8);
}

// The last standing house is never wrecked, and damage never collapses one.
{
    const g = row(1);
    g.at(0, 1).decay = 200;
    assert.deepEqual(strike(g, storm, opts).wrecked, []);
    assert.equal(g.at(0, 1).decay, 239);
    assert.equal(forecast(row(2), rob, opts).wrecked.length, 1);
    assert.equal(forecast(row(6), rob, opts).wrecked.length, 2);
}

// Newcomers slow for 5 days, by the share still exposed.
{
    const mine = (kind) => (eventAt(7, 0, 30, E).kind === kind ? 7 : 8);
    const run = (g, kind, more = {}, offset = 0) => {
        const townId = mine(kind);
        const day = eventAt(townId, 0, 30, E).day;
        return slowFactor(g, { townId, from: 30, tickCount: day - 1 + offset, harm: true, K, E, ...more });
    };
    const g = row(2);
    assert.equal(run(g, 'sandstorm'), 0.5);
    assert.equal(run(g, 'sandstorm', {}, -1), 1, 'not before it strikes');
    assert.equal(run(g, 'sandstorm', {}, 4), 0.5);
    assert.equal(run(g, 'sandstorm', {}, 5), 1);
    assert.equal(run(g, 'robbers'), 1, 'in survival robbers only take and wreck');
    assert.equal(run(g, 'robbers', { harm: false }), 0.5, 'in relaxed both kinds slow');
    assert.equal(run(g, 'sandstorm', { boardedFor: eventAt(mine('sandstorm'), 0, 30, E).day }), 1);
    put(g, 'garden', 4, 1); // reaches (2,1), not (0,1)
    assert.equal(run(g, 'sandstorm'), 0.75, 'one of two sheltered');
}
```

- [ ] **Step 2: Run** `node tests/js/events.test.mjs`. Expected: FAIL, `boardPrice` is not exported.
- [ ] **Step 3: Implement** the five functions in `events.js`. `strike` calls `forecast` and then writes `decay`; nothing else about wreck choice lives in it.
- [ ] **Step 4: Run** it again. Expected: `events: all checks passed`.
- [ ] **Step 5: Commit** `resources/js/game/events.js tests/js/events.test.mjs` — `feat: what robbers and sandstorms take`.

---

### Task 3: Damaged houses pay no tax

**Files:**
- Modify: `resources/js/game/tick.js`, `resources/js/game/grid.js` (`ledger`)
- Test: `tests/js/grid-tick.test.mjs`

**Interfaces — Produces:**
- `taxOf(...)` returns 0 when `cell.decay > 0`. `residentsOf` is unchanged.
- `advanceDecay(grid, K, opts)` returns `{collapsed, mended}`; `mended` counts houses whose decay reached 0 on this call.
- `tick()` reads `stats.eventFactor` (default 1), one more factor on the arrivals cap: `demandFactor * setting.arrivals * (1 + grid.effects.arrivals) * eventFactor`.
- `grid.ledger()` housing row: `homes.damaged` = served and standing with `decay > 0`; those are in neither `taxed` nor `untaxed`.

- [ ] **Step 1: Write failing tests** in `grid-tick.test.mjs`, using that file's existing catalog and helpers, on one watered, roaded small house with a souk in reach:

```js
assert.equal(taxOf(g, house, K), 10);
house.decay = 1;
assert.equal(taxOf(g, house, K), 0, 'damaged pays nothing');
assert.equal(residentsOf(g, house, K), 12, 'but still houses its people');
assert.equal(tick(g, stats, K).income, 0);
const { homes } = g.ledger(K.ruined_at).find((r) => r.homes);
assert.deepEqual([homes.damaged, homes.taxed, homes.untaxed], [1, 0, 0]);

house.decay = K.repair_per_wet_tick;
assert.deepEqual(advanceDecay(g, K), { collapsed: 0, mended: 1 });
assert.deepEqual(advanceDecay(g, K), { collapsed: 0, mended: 0 });
```

and for the slow-down, with `K.arrivals = [[0, 10]]`, a town with room, `peak` equal to its population: ten days at `eventFactor: 0.5` add half what ten days at 1 add; with `peak` far above the population the two add the same (regrowth is not slowed).

- [ ] **Step 2: Run** `node tests/js/grid-tick.test.mjs`. Expected: FAIL on the damaged tax.
- [ ] **Step 3: Implement** the four changes above.
- [ ] **Step 4: Run** `npm test`. Expected: all pass. Where an existing test expects tax from a worn house, or `{collapsed}` alone from `advanceDecay`, update it to the new rule.
- [ ] **Step 5: Commit** those files — `feat: a damaged house pays no tax until mended`.

---

### Task 4: The server starts the clock

**Files:**
- Modify: `app/Support/TownState.php`, `app/Http/Controllers/TownSaveController.php`, `routes/web.php`
- Test: `tests/Feature/EventsTest.php` (create)

**Interfaces — Consumes:** `config('sultanate.events')`, `config('sultanate.days_per_cycle')`. **Produces:**
- State keys `events_from` (`int`, `server`, min 0) and `boarded_for` (`int`, `client`, min 0).
- After `$judged` in the controller: when the state is not newer, the town is not falling on this save, `events_from` is unset and `$storedPeak >=` the `min_pop` of the rank `events.rank`, set `$judged['events_from'] = $safe['tick_count'] + events.calm_days`.
- Save reply: `events_from: int|null`. Boot JSON: `events` (the config block) and `daysPerCycle`.

- [ ] **Step 1: Write the failing test**, `EventsTest`, with a helper `town(int $tick, int $peak)`: `Town::startFor($user, 'E', 24, 20)` then `update` of treasury 4120, population = peak, peak_population = peak, tick_count = tick. A `save($town, array $more = [])` helper posts treasury 4120, population 0, order_level 50, the stored tick_count, `tiles => []`, merged with `$more`, as the owner, `assertOk()`. Cases:

| Test | Do | Assert |
|---|---|---|
| `a_save_from_a_village_starts_the_clock` | tick 41, peak 100; save | `state['events_from'] === 71`, reply `events_from` 71 |
| `the_clock_is_set_once` | then update tick_count to 50; save | still 71 |
| `a_hamlet_has_none` | peak 99; save | no `events_from` key; reply null |
| `an_old_town_gets_the_same_thirty_days` | tick 5000, peak 700; save | 5030 |
| `the_client_cannot_move_it_and_keeps_its_boards` | save once; save with `state => ['events_from' => 1, 'boarded_for' => 75, 'tax_level' => 'normal']` | `events_from` 71, `boarded_for` 75; play page boot `state.boarded_for` 75 |
| `the_boot_carries_the_events_rules` | open play page | `events.calm_days` 30, `daysPerCycle` 6, watchtower `protects` robbers, garden `protects` sandstorm and `rank` village |

- [ ] **Step 2: Run** `php artisan test --filter=EventsTest`. Expected: FAIL.
- [ ] **Step 3: Implement** the three changes.
- [ ] **Step 4: Run** `php artisan test`. Expected: all pass.
- [ ] **Step 5: Commit** those four files — `feat: the server starts a town's events`.

---

### Task 5: Events on screen

**Files:**
- Modify: `resources/js/game/main.js`, `resources/js/game/scene.js`, `resources/views/game.blade.php`, `lang/ar.json`
- Test: `tests/Feature/PlayBootTest.php`

**Interfaces — Consumes:** Tasks 1–4. **Produces:** `Scene#showExposed(houses: {x, y}[])` — one rust octahedron (radius 0.18, shared geometry and material, its own group) floating above each house, centred on its footprint; `[]` clears it.

- [ ] **Step 1: Write the failing test** in `PlayBootTest`: the play page has `data-hud="event"` and, inside it, `data-part="board"`. Run `php artisan test --filter=PlayBootTest`; expected FAIL.

- [ ] **Step 2: The card.** In `game.blade.php`, in the centre column after `demand-grace`: a hidden card with `data-hud="event"`, rust start border, parts `title`, `lines`, `protect`, and a button `data-part="board"` styled like the buy-land Buy.

- [ ] **Step 3: State and save** in `main.js`, where `E` is `boot.events` and `townId` is `boot.town.id`: `let eventsFrom = boot.state.events_from ?? null; let boardedFor = boot.state.boarded_for ?? null;`. The payload's `state` becomes `{ tax_level: taxLevel, ...(boardedFor !== null && { boarded_for: boardedFor }) }`. On an ok save, `eventsFrom = reply.events_from ?? eventsFrom`.

- [ ] **Step 4: The day loop.** Between `advanceDecay` and `tick`, when `boot.modeRules.ruin` and `nextEvent(...).day === stats.tick_count + 1`: `strike(...)` with the treasury and `boardedFor`, then `stats.treasury -= stolen`. Pass `eventFactor: slowFactor(..., harm: boot.modeRules.ruin)` into that `tick`. After the day: rebuild the scene if `collapsed || mended || struck`; call `saver.flush()` after a strike; say the strike's status line last (beside the fall's), from the table below.

- [ ] **Step 5: `paintEvent()`**, called from `paint()` and from `showFallen()`. The next event is shown when not fallen and `event.day - stats.tick_count <= warning_days`. With `forecast(...)` houses present: card up, `scene.showExposed(houses)`, lines per spec ("On screen"), board button only for a sandstorm, `disabled` when `stats.treasury < boardPrice(...)`. Otherwise card hidden and `showExposed([])`. In the loop only, once per event day: when the card first appears drop `speed > 1` to `setSpeed(1)`; when the warning starts with no house exposed, say the "ready" line.

- [ ] **Step 6: Board up.** The button (ignore `e.detail >= 2`): `boardedFor = boardUp(stats, price, event.day, boardedFor)`; if it changed: `saver.touch(); saver.flush();` then repaint (`paint`, `paintSizes`, `paintUpgrade`, `paintInspector`) and say the boarded line.

- [ ] **Step 7: Inspector and ledger.** For a house that is not rubble: in `taxRow`, `cell.decay > 0` gives `[t('Nothing — damaged'), true]`, after the "Not served" check. When `eventsFrom !== null`, add rows `Watched` (Yes/No) and `Sheltered` (Yes/No, or "Boarded up" while `boardedFor` is the coming storm), from `grid.shelter()`. The ledger's note list gets `homes.damaged` under `Served`, in rust.

- [ ] **Step 8: Words.** Every string goes through `t()`; add these to `lang/ar.json` (skip keys already there):

| English | Arabic |
|---|---|
| Robbers | اللصوص |
| Sandstorm | عاصفة رملية |
| Coming in :days | تصل بعد :days |
| Houses unprotected: :n | البيوت غير المحمية: :n |
| Coins they would take: :coins | النقود المعرضة للسرقة: :coins |
| Houses that would be damaged: :n | البيوت المعرضة للضرر: :n |
| Houses that would be wrecked: :n | البيوت المعرضة للهدم: :n |
| Newcomers will slow | سيتباطأ وصول السكان الجدد |
| A watchtower protects the houses it reaches. | برج المراقبة يحمي البيوت التي يصل إليها. |
| Palm gardens shelter the houses near them. Boarding up covers the rest for this storm. | حدائق النخيل تحمي البيوت القريبة منها، وتحصين البيوت يغطي الباقي خلال هذه العاصفة. |
| Board up — :cost | حصّن البيوت — :cost |
| the town is boarded up | تم تحصين البلدة |
| :event in :days — the town is ready | :event بعد :days — البلدة مستعدة |
| Robbers came. Coins taken: :coins. Houses wrecked: :wrecked. | هاجم اللصوص. النقود المسروقة: :coins. البيوت المهدمة: :wrecked. |
| A sandstorm struck. Houses damaged: :damaged. Houses wrecked: :wrecked. | ضربت عاصفة رملية. البيوت المتضررة: :damaged. البيوت المهدمة: :wrecked. |
| Robbers are about — newcomers are slowed | اللصوص يجوبون المنطقة — تباطأ وصول السكان الجدد |
| A sandstorm passed — newcomers are slowed | مرّت عاصفة رملية — تباطأ وصول السكان الجدد |
| :event: nothing was lost | :event: لم تخسر البلدة شيئاً |
| Watched | المراقبة |
| Sheltered | الحماية من الرمل |
| Yes | نعم |
| No | لا |
| Boarded up | محصّن |
| Nothing — damaged | لا شيء — متضرر |
| — damaged, paying nothing | — متضررة، لا تدفع |

Status after a strike day: exposed empty → ":event: nothing was lost"; survival → the matching "came"/"struck" line; relaxed → the matching "slowed" line.

- [ ] **Step 9: Run** `npm test`, `php artisan test` (`WordsTest` catches a missing Arabic line) and `npm run build`. Expected: all pass, build clean. If `public/hot` exists, building is still safe: do not delete it.
- [ ] **Step 10: Commit** those files — `feat: event warnings, boarding up and strikes on screen`.

---

### Task 6: Day and night

**Files:**
- Create: `resources/js/game/sky.js`, `tests/js/sky.test.mjs`
- Modify: `resources/js/game/scene.js`, `resources/js/game/main.js`, `package.json`

**Interfaces — Produces:**
- `skyAt(days: number, perCycle: number): {sky: [hex4], fog: int, sun: int, sunPower, hemiPower, azimuth, height}` — `days` may be fractional; linear interpolation between these keyframes on `phase = (days / perCycle) % 1`:

| phase | sky (top → ground) | fog | sun colour, power | hemi | azimuth, height |
|---|---|---|---|---|---|
| 0.00, 0.45 (day) | `#a9c8dd #c9d6d5 #d9cfb4 #ddcaa4` | `0xd9cfb4` | `0xfff2d8`, 1.7 | 1.5 | 2.44, 30 → 3.4, 30 |
| 0.53 (dusk) | `#5d6f9e #b98a8a #d9a06a #c99a70` | `0xc99a70` | `0xffa860`, 1.1 | 1.1 | 3.7, 12 |
| 0.60, 0.85 (night) | `#1b2440 #26314f #3a3f57 #4a4652` | `0x3a3f57` | `0x9fb4e8`, 0.7 | 0.85 | 2.0, 22 |
| 0.93 (dawn) | `#6d86b4 #c2a5a0 #e3b98a #d8b891` | `0xd8b891` | `0xffc890`, 1.1 | 1.15 | 1.4, 12 |

  1.00 is 0.00. Colours interpolate per channel.
- `Scene#setSky(sky, haze: boolean)` — sun colour, intensity and position (`centre + (31 * cos(azimuth), height, 31 * sin(azimuth))`), hemisphere intensity, fog, and `mount.style.background`, written only when the string changes. With `haze`: fog `0xc8a878`, near `worldRing * 0.2`, far `worldRing * 1.2`, sandy background; without it, the constructor's near and far. Hero scenes never call it, so the landing page stays in daylight.

- [ ] **Step 1: Write the failing test**, `tests/js/sky.test.mjs`, and add it to `npm test`:

```js
assert.deepEqual(skyAt(0, 6), skyAt(6, 6));
const day = skyAt(0, 6);
assert.deepEqual([day.sunPower, day.hemiPower, day.fog, day.sky[0]], [1.7, 1.5, 0xd9cfb4, '#a9c8dd'], 'day is today’s look');
const night = skyAt(4.2, 6);
assert.deepEqual([night.sunPower, night.hemiPower], [0.7, 0.85], 'night is dim, not black');

const samples = Array.from({ length: 600 }, (_, i) => skyAt((i * 6) / 600, 6));
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
samples.forEach((s, i) => {
    const next = samples[(i + 1) % samples.length];
    assert.ok(Math.abs(next.sunPower - s.sunPower) < 0.1, `sun jumps at ${i}`);
    channels(next.sky[0]).forEach((c, k) => assert.ok(Math.abs(c - channels(s.sky[0])[k]) < 12, `sky jumps at ${i}`));
});
const dark = samples.filter((s) => s.sunPower <= 0.9).length / samples.length;
assert.ok(dark > 0.28 && dark < 0.4, `night is about a third, was ${dark}`);
```

- [ ] **Step 2: Run** `node tests/js/sky.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `skyAt`, then `setSky` (keep `sun`, `hemi` and the fog distances on `this`).
- [ ] **Step 4: Wire** it in `frame()` before `scene.render()`: `scene.setSky(skyAt(stats.tick_count + accumulator / MS_PER_TICK, boot.daysPerCycle), haze)`, where `haze` is true when `lastEvent(...)` is a sandstorm whose `day === stats.tick_count`.
- [ ] **Step 5: Run** `npm test` and `npm run build`. Expected: pass, clean.
- [ ] **Step 6: Commit** those files — `feat: day and night, and sand haze`.

---

### Task 7: Pacing with events, and the documents

**Files:**
- Modify: `scripts/pacing.mjs`, `REPORT.md`, `CLAUDE.md`, `docs/superpowers/roadmap/v1-roadmap.md`

**Interfaces — Consumes:** `nextEvent`, `exposed`, `boardPrice`, `boardUp`, `strike`, `slowFactor`, `config.events`.

- [ ] **Step 1: Teach the player.** In `play()`: `townId` is the map seed; `events_from` is the first day population reaches 100 plus `calm_days`. During a warning it boards up for a sandstorm when it can pay, and for robbers buys watchtowers (free cells, `site()`) until no house is exposed or it cannot pay. On the strike day it calls `strike` before `tick` and passes `eventFactor`. Before buying a new plot it clears and rebuilds any wrecked house, paying for it.
- [ ] **Step 2: Fix the promises** the loop asserts: compare `served` with standing houses, income with standing undamaged houses, and allow population to fall or exceed capacity only on a strike day.
- [ ] **Step 3: Report** per seed: strikes by kind, coins stolen, houses damaged and wrecked, coins spent boarding up, on towers for robbers and on rebuilding.
- [ ] **Step 4: Run** `node scripts/pacing.mjs` in the background (it needs `php`). Expected: no assertion, never in debt, every milestone within 25% of its target on all three seeds. If one misses, first check the player's logic; then tune `events` (raise `every_days`, then lower `loot_days`), and say in the report what was changed and why. Do not move the targets.
- [ ] **Step 5: Documents.** `REPORT.md`: §6 "Events" and "Day and night", §7 figures with the pacing results, §10 a row per decision in the spec, §11 the known limits plus anything found (items `8a`…). `CLAUDE.md`: a "Batch 8" section in the style of the others (files, the two state keys, the no-tax rule, `protects`). Roadmap: batch 8 status.
- [ ] **Step 6: Run** `npm test` and `php artisan test`, then commit the four files — `docs: batch 8, events and day/night`.

---

### Task 8: Check it in a browser

**Files:** none unless something is broken (fix it test-first and commit).

Use throwaway users and towns only, on the built page or Mouhamad's Vite server. To reach a strike quickly, on the throwaway town alone set `tick_count`, `peak_population` and `state.events_from` with `php artisan tinker`, so that the next event is 4 days off. Remove the throwaway towns afterwards.

- [ ] Survival, English: the warning appears 3 days out, speed drops to 1×, marks and card agree; a watchtower built during the warning lowers the count; the inspector says watched and sheltered.
- [ ] Sandstorm: board up once, the treasury drops by the price on the button, survives a reload, and the strike takes nothing.
- [ ] An unprepared strike: status line, rubble, battered houses that pay nothing and mend; haze that day.
- [ ] Relaxed: nothing is damaged or stolen; arrivals slow.
- [ ] Arabic: the card, inspector rows, ledger and status lines read right to left, numbers intact, at 1024 px width.
- [ ] Day and night: a full cycle at 8×, the map readable and buildable at night, paused time stands still, the landing page unchanged.
