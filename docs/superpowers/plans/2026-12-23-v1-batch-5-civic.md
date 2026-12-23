# Batch 5 "Civic life" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Residents ask for services as a town grows, ignoring them slows new arrivals, and a city hall adds a census and a tax setting.

**Architecture:** Demand reach is derived in `grid.js` from each service building's own radius; `tick.js` applies it as a factor on the town-wide arrivals cap and applies the tax setting; the server only stores one client-owned key (`tax_level`), one server-owned grace key (`demands_from`), and widens its ceiling and legality checks.

**Tech Stack:** Laravel/PHP 8.3, plain ES modules (node tests), Three.js page, Vite.

**Spec:** `docs/superpowers/roadmap/BATCH-5-PROMPT.md`

## Global Constraints

- Every number lives in `config/sultanate.php` (LF line endings) and reaches the client in `boot.tick` / `boot.placeables`. No game number in JS.
- The game page is never a Livewire component.
- The server never refuses a save: `save.js` treats every 4xx as fatal. Clamp, ignore or log. `save_validation.enforce` stays `false`.
- Both game modes behave the same.
- Nothing reads a building's name: behaviour comes from config flags (`meets`, `hall`, `limit`).
- `grid.js` stays structural, `tick.js` economic, both node-testable (no DOM, no Three.js).
- Demands: school from Village, hakim's house from Town, Friday mosque from City, judged by **peak** population (the rank that unlocks the building).
- Arrivals cap factor: `0.5 + 0.5 × share`, share = mean over active demands of the share of served houses reached; no active demand or no served house = 1. Only the cap: regrowth up to the peak is untouched. Nobody leaves over a demand.
- Tax setting: Low tax ×0.8, arrivals ×1.25; Normal ×1; High tax ×1.2, arrivals ×0.75. It applies only while a city hall stands.
- School: cost 400, upkeep 18, radius 7, sizes yes, levels no, rank village, not role `order`. City hall: cost 600, upkeep 20, radius null, one cell, one per town, rank village. Grace: 100 days.
- Never `migrate:fresh` or seed the dev database. Commit by explicit path; never `composer.lock`, `package-lock.json`, `.claude/`.
- Tests first. Never loosen an existing test or limit to get a pass. End every commit message with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`.
- Baseline: 255 PHP tests / 12,029 assertions; `npm test` 8 scripts.

## Review Focus

1. City hall demolished while tax is High → everything reads Normal at once (Task 2).
2. Demands active but no served house (all dry) → factor 1, no divide by zero, no NaN population (Task 1).
3. Town below its peak with demands unmet → regrowth is not slowed (Task 1).
4. A tab that posts no `state`, or a junk `tax_level` ("huge", 5) → stored setting kept or read as Normal; never a 4xx (Task 3).
5. An honest town on High tax saving repeatedly → no `save clamped` (Task 3).

---

### Task 1: Demands in the grid and the tick

**Files:**
- Modify: `config/sultanate.php`, `resources/js/game/grid.js`, `tick.js`, `progression.js`, `buildings.js`, `package.json`
- Create: `tests/js/civic.test.mjs` (append to `npm test`; follow `supply.test.mjs`'s style)

**Interfaces — Produces:**
- Config: placeables `school` (`tile` service, `building` `school`, `role` `civic`, `meets` `learning`, `sizes`, `faces`, group `services`) and `city_hall` (`building` `city_hall`, `role` `civic`, `hall` true, `limit` 1, `faces`, group `services`), listed in that order after `hakim`/`mosque` as fits the panel; `meets` `health` on hakim, `faith` on mosque; `tick.unmet_demand_floor` = 0.5.
- `activeNeeds(placeables, peak, ranks): string[]` in `progression.js` (`placeables` = the config object; returns the `meets` ids whose building `isUnlocked`, in catalog order).
- `Grid#demands(needs, ruinedAt): [{need, label, homes, reached}]` — `homes` = served, non-ruined houses; `reached` = those inside the radius of any building whose placeable meets `need`; `label` = that placeable's label.
- `Grid#hall(): boolean` — a building with `hall` stands.
- `Grid#refusalReason` returns `'one only'` when the town already holds `limit` of that building (so `canPlace`, `place` and the ghost all refuse).
- `tick()` takes `stats.needs` (optional array) and returns `demands` (as above) and `demandFactor` (1 when nothing is asked).
- `arrivalsOn(day, population, table, goods, b, most, factor = 1)`: factor multiplies the ten-day total.

- [ ] **Step 1: Failing tests** in `civic.test.mjs`, building grids with the literal placeables the other JS tests use: no needs below peak 100; `['learning']` at 100, `+health` at 300, `+faith` at 600; `demands` counts 1 of 2 houses for a school reaching one; factor 1 when all reached, 0.5 when none, 0.75 for one of two, mean of two demands; factor 1 with needs and zero served houses; a population below `stats.peak` regrows as fast with the demand unmet as met; arrivals over 10 days are halved at factor 0.5; second city hall refused with `'one only'`, and allowed again after demolishing; demolishing the school takes `reached` to 0 at once.
- [ ] **Step 2:** run `node tests/js/civic.test.mjs`, see it fail.
- [ ] **Step 3:** implement. `refusalReason`'s `'one only'` is returned before the ground checks' null fall-through, not instead of them.
- [ ] **Step 4:** add box/cyl/dome shapes `school()` (a low courtyard hall with a shaded bench/arches) and `cityHall()` (a two-storey hall with a flagpole) to `buildings.js` `BUILDERS`, inside the cell (|x|,|z| ≤ 0.48), doors facing south; `buildings.test.mjs` must stay green.
- [ ] **Step 5:** `npm test`, `php artisan test`, `npm run build`. A PHP test that lists every placeable may need the two new ones accounted for honestly (not loosened).
- [ ] **Step 6:** commit `feat: residents ask for services as the town grows`.

### Task 2: The tax setting

**Files:** Modify `config/sultanate.php`, `resources/js/game/tick.js`; test `tests/js/civic.test.mjs`.

**Interfaces — Consumes:** `Grid#hall()`, `tick()`'s `stats.needs`, `arrivalsOn(..., factor)`.
**Produces:**
- Config `tick.tax_levels` = `['low' => ['label' => 'Low', 'tax' => 0.8, 'arrivals' => 1.25], 'normal' => [..'Normal', 1.0, 1.0], 'high' => [..'High', 1.2, 0.75]]`.
- `taxSetting(grid, K, level): {id, tax, arrivals, label}` in `tick.js`: the row for `level`, or `normal` when `level` is unknown, no city hall stands, or `K.tax_levels` is absent (rates 1).
- `tick()` takes `stats.taxLevel`; `taxOf(grid, cell, K, trade = 1, rate = 1)`; the arrivals factor passed to `arrivalsOn` is `demandFactor × setting.arrivals`; `previewUpgrade` quotes with the same rate.

- [ ] **Step 1: Failing tests:** a small served house pays 8 / 10 / 12 at low / normal / high with a hall; 10 at high with no hall; after demolishing the hall, the next `tick` pays 10; junk level → 10; `previewUpgrade` of a house at high equals the difference `tick` then measures; arrivals over 10 days at Low are ≥ Normal ≥ High with a town held at its cap, and High with nobody able to move in (houses full) loses nothing but still earns ×1.2.
- [ ] **Step 2–4:** fail, implement, pass. Every place that computes a house's tax goes through `taxOf` or the same `rate`; grep for `tax_per_watered_home`.
- [ ] **Step 5:** `npm test`, `php artisan test`; commit `feat: a city hall sets the tax`.

### Task 3: Server

**Files:**
- Modify: `app/Support/TownState.php`, `SaveCeilings.php`, `SaveSpend.php`, `config/sultanate.php`
- Create: `database/migrations/2026_12_23_150000_give_towns_a_demand_grace.php` (mirror `2026_12_23_140000_give_towns_a_supply_grace.php`)
- Test: `tests/Feature/TownStateTest.php`, `SaveCeilingsTest.php`, `SaveSpendTest.php`, `TownSaveTest.php`, new `DemandGraceTest.php` (mirror `SupplyGraceTest.php`)

**Interfaces — Consumes:** config `hall`, `limit`, `tick.tax_levels`.
**Produces:** `state.tax_level` (string, client-owned, max_length 6), `state.demands_from` (int, server-owned, min 0); config `demand_grace_days` = 100.

- [ ] **Step 1: Failing tests:** state keeps `tax_level` from the client and ignores a posted `demands_from`; a save without `state` keeps the stored `tax_level`; `tax_level` "huge" and 5 save with 200; `maxDailyTax` of a layout holding a city hall is the High figure, rounded per house in the order `round(perHome × (households × level.tax) × trade × rate)`, and unchanged without one; a High-tax town posting honest income after N days is not clamped; a second new city hall in one save is logged `save invalid` with kind `limit`, a standing one is not; schools and the hall are charged by `SaveSpend::cost`; migration gives `demands_from = tick_count + 100`, keeps other keys, and rolls back.
- [ ] **Step 2–4:** fail, implement, pass. Population ceiling: confirm in your report that arrivals only cap growth below `growthPerTick`, so it needs no change.
- [ ] **Step 5:** `php artisan test`; commit `feat: the server allows for the tax setting and a grace`. Do **not** run `php artisan migrate` on the dev database (the controller does, after a dump).

### Task 4: What the player sees

**Files:** Modify `resources/js/game/main.js`, `tick.js` (only pure text helpers), `resources/views/game.blade.php`; test `tests/js/civic.test.mjs`, `tests/Feature/PlayBootTest.php` (new `data-hud` hooks).

**Interfaces — Consumes:** `activeNeeds`, `Grid#demands/hall`, `tick()`'s `demands`/`demandFactor`, `taxSetting`, `state.tax_level`, `state.demands_from`.
**Produces:** client keeps `taxLevel` from `boot.state.tax_level` (default `normal`); every save posts `state: {tax_level: taxLevel}`; `today()` carries `taxLevel` and `needs` (empty while `tick_count < demands_from`; `needs` from `max(peak, population)`). `taxLevel` and `needs` never go into `stats`.

- [ ] **Demands panel** (`data-hud="demands"`): stacked above the goals panel in one column so they cannot overlap; hidden while no demand is unlocked; one line per demand, `School: 34 of 80 houses not reached` / `School: every house reached`; a last line `New arrivals slowed by N%` when `demandFactor < 1`; collapsible with the existing `collapses()` helper; repainted each day and after every edit. During the grace it lists the demands but no slowing line.
- [ ] **City hall inspector:** census (people, room, free places, houses, each demand's reach) repainted each day without rebuilding the buttons; three buttons Low / Normal / High showing what each does (`−20% tax, +25% arrivals`, text built from config), the chosen one marked. A click sets `taxLevel`, refreshes the figures and `saver.touch()`es. No buttons on a fallen town.
- [ ] **House inspector:** a `Missing` row naming the unlocked demands that do not reach it; omitted when none, or during the grace.
- [ ] **Grace notice** (`data-hud="demand-grace"`, under `supply-grace` in the same flex column): `Residents will count a missing school in 37 days.` (names the active demands' buildings); hidden when nothing is unlocked, at 0 days, or fallen. It does not pause the town.
- [ ] **Placing a second city hall** says `one city hall is enough` (add to `REFUSALS`).
- [ ] Put sentence-building in pure functions in `tick.js` beside `supplyNotice` (`demandLine`, `demandNotice`, `taxText`) with node tests.
- [ ] `npm test`, `php artisan test`, `npm run build`; commit `feat: show demands, the census and the tax setting`.

### Task 5: Pacing and docs

**Files:** Modify `scripts/pacing.mjs`, `REPORT.md` (§6, §7, §9, §10, §11), `CLAUDE.md`, `docs/superpowers/roadmap/v1-roadmap.md`; `config/sultanate.php` only to tune, with its comments.

- [ ] The scripted player builds a city hall once Village, and before each house buys whatever school / hakim / mosque is needed so every served house is reached (same plot-picking as its watchtower); it passes `needs` and `taxLevel` to `tick`; the income assertion uses `Math.round(tax_per_watered_home × rate)`.
- [ ] Seeds 1–3, milestones 100/300/600/1000 within 25% of days 30/120/300/600 with demands met at Normal, never in debt. Tune `school` cost/upkeep or `tick.arrivals` only if a milestone misses; say what changed.
- [ ] Also report (not asserted against the targets): days with every demand ignored, and with Low tax. Say how much of the late surplus the new upkeep takes.
- [ ] Docs in the style of batch 4; mark browser checks as not yet done.
- [ ] `node scripts/pacing.mjs`, `npm test`, `php artisan test`; commit `docs: batch 5 civic life`.
