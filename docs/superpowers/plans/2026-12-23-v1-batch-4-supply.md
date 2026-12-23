# Batch 4 "Supply" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A souk collects full tax only when a producer of its good is joined to it by road.

**Architecture:** `Grid#recompute` derives which souks are fed (never stored), by walking the road from each producer. `tick.js` turns "not fed" into a tax share. A server-owned `state.supply_from` day gives towns founded before this batch a grace period.

**Tech Stack:** Laravel 13 / PHP 8.3, Livewire 4, MySQL 8 (tests on in-memory SQLite), plain ES modules (node-testable), Three.js, Vite.

**Spec:** `docs/superpowers/roadmap/BATCH-4-PROMPT.md`

## Global Constraints

- Every game number lives in `config/sultanate.php` (LF line endings) and reaches the client through the boot JSON. Nothing hard-coded in JS.
- The game page is never a Livewire component.
- `save.js` treats **any** 4xx as fatal: the save endpoint clamps or ignores, never rejects. `save_validation.enforce` stays `false`.
- `Grid` stays structural, `tick.js` economic, pure logic stays node-testable.
- Both modes (relaxed, survival) behave the same.
- Never pigs, anywhere: names, descriptions, shapes.
- Tests first. One commit per task, by explicit path, never `git add -A`. Never stage `composer.lock`, `package-lock.json` or `.claude/`.
- Never run `migrate:fresh`, `migrate`, rollback or a seeder on the dev database. Tests run on their default in-memory SQLite.
- A `public/hot` file means the owner's dev server is running: do not stop it or delete the file. Do not merge or push.
- Run independent checks at the same time where possible (`php artisan test`, `npm test`, `npm run build` do not depend on each other).

**Names used by every task**

| Thing | Name |
|---|---|
| Producers (placeable id = `building`) | `date_grove` (dates), `livestock_farm` (meat), `camel_yard` (wool), `fishing_dock` (fish) |
| Their catalog keys | `tile => 'service'`, `role => 'supply'`, `supplies => <good>`, `feeds => 3`, `group => 'supply'`, `radius => null`, `cost => 250`, `upkeep => 4`; `needs_river => true` on the dock only |
| Ranks | `date_grove` hamlet; the other three and `souk_fish` village |
| Fourth souk | `souk_fish`, `category => 'fish'`, same figures as the other souks |
| Tick constants (`config('sultanate.tick')`) | `unsupplied_tax_share => 0.5`, `max_growth_goods => 3` |
| Grace | `config('sultanate.supply_grace_days') => 100`, boot key `supplyGraceDays`, `state.supply_from` (int, server-owned): the first day (`tick_count`) on which the rule applies |

## Review Focus

- A house reached by both a fed and a starved souk pays at the fed one's rate, whatever their levels.
- Demolishing one road tile starves the souks beyond it at once, and placing it back feeds them; the save payload carries no supply field.
- An old town inside its grace earns exactly what it earned before this batch, in the HUD, the inspector, the upgrade preview and the ledger.
- A town with no `state`, a null `map`, or a newer `state_version` still loads and saves.
- A large (3×3) souk whose road touches only its far side is fed.

---

### Task 1: Producers, fish souk and supply in the grid

**Files:** Modify `config/sultanate.php`, `resources/js/game/grid.js`, `resources/js/game/buildings.js`. Test `tests/js/grid-tick.test.mjs` (or a new `tests/js/supply.test.mjs` added to the `npm test` script), `tests/js/buildings.test.mjs`, `tests/Feature/ModeTest.php` if it pins the catalog.

**Produces:**
- `Grid#recompute()` sets `grid.fed: Set<number>` (anchor `idx` of fed souks) and `grid.feeding: Map<number, number>` (producer `idx` → souks it feeds, absent means 0).
- `Grid#isFed(x, y): boolean` (any cell of a souk).
- `Grid#tradeCoverage(unsuppliedShare = 1)`: per cell, the best of `trade * (fed ? 1 : unsuppliedShare)` over souks in reach, 0 where none.
- `Grid#canPlace(x, y, toolId, size = this.defaultSize): boolean`: every footprint cell free, and for `needs_river` a side of the block touching terrain `r`. `place()` uses it; so does the placement ghost (`scene.js`, `main.js`) wherever it asks "can this go here".
- `Grid#refusalReason(x, y, toolId, size)`: the `blockedReason` string, or `'not on the river'`, or null.
- `buildings.js` `BUILDERS` entries for the four producers and `souk_fish` (placeholder boxes from the existing palette; the fish souk reuses `souk()` with its own awning).

**Rules:** Road tiles join orthogonally. A souk or producer is on a road when any side of its footprint touches it (`autotileMask` perimeter). A producer feeds only souks of its good, at most `feeds`; pairs are assigned nearest by road first (BFS steps from the producer), ties by souk `idx` then producer `idx`. No limit on road length. Every souk counts as one.

- [ ] Write failing tests: broken road starves; re-laying it feeds; two separate road networks; 4 souks on 1 grove feed exactly the 3 nearest; two groves feed 6; producer of the wrong good feeds nothing; large souk with road only on its far side is fed; no road at all feeds nothing; `tradeCoverage(0.5)` gives a house between a fed level-1 souk and a starved level-3 souk the value 1; dock refused away from the river, allowed beside it, refused on an open grid (no world); `serialize()` rows have no supply key.
- [ ] Run, see them fail; implement; run `npm test` and `npm run build`.
- [ ] Commit: `feat: producers feed souks along the road`.

### Task 2: Money and the grace period

**Files:** Modify `resources/js/game/tick.js`, `app/Support/TownState.php`, `routes/web.php`, `config/sultanate.php`, the call sites of `tick`/`previewUpgrade`/`tradeCoverage` in `resources/js/game/main.js`. Create `database/migrations/2026_12_23_140000_give_towns_a_supply_grace.php`. Test `tests/js/*.mjs`, `tests/Feature/TownStateTest.php`, `tests/Feature/TownSaveTest.php`, `tests/Feature/PlayBootTest.php`, a new `tests/Feature/SupplyGraceTest.php`.

**Consumes:** Task 1's `tradeCoverage(share)`.

**Produces:**
- `tick.js`: `supplyShare(K, { tick_count, supplyFrom }): number` = `tick_count < (supplyFrom ?? 0) ? 1 : (K.unsupplied_tax_share ?? 1)`. `tick()` reads `stats.supplyFrom` (optional). `previewUpgrade(grid, x, y, K, stats = { tick_count: 0 })` prices with the same share.
- Growth counts at most `K.max_growth_goods` goods: per house `min(reaching, 3)` in the pool, and in `arrivalsOn` only the three largest entries of `goods`.
- Migration `up()`: for every town, write `state.supply_from = tick_count + config('sultanate.supply_grace_days')`, keeping every other state key and `state_version` (a null state becomes an object with `state_version` = `TownState::VERSION`). `down()` removes the key.
- Boot JSON: `supplyGraceDays`; `state.supply_from` arrives through the existing sanitized `state`.

- [ ] Failing tests: an unfed souk's house pays 5 of 10 and a fed one 10; during grace an unfed one pays 10; on day `supply_from` it pays 5; `previewUpgrade` and `tick` agree during and after grace; a town with all four goods grows no faster than one with three; a save cannot set or remove `supply_from`; goals judging keeps it; the migration sets it for existing towns and a town founded afterwards has none; the boot JSON carries both.
- [ ] Implement; `main.js` passes `supplyFrom: boot.state.supply_from` wherever it calls `tick`, `previewUpgrade` or reads `tradeCoverage`.
- [ ] `php artisan test`, `npm test`, `npm run build`. Commit: `feat: unfed souks collect half, with a grace period for old towns`.

### Task 3: Server checks

**Files:** Modify `app/Support/SaveSpend.php`, `app/Http/Controllers/TownSaveController.php`. Test `tests/Feature/SaveSpendTest.php`, `TownSaveTest.php`, `SaveCeilingsTest.php`, `EconomyTest.php`, `GoalsTest.php`.

**Produces:** `SaveSpend::illegal(..., ?\Closure $open = null, ?\Closure $river = null)`: a new `needs_river` building with no `$river(x, y)` neighbour of its cell adds `['kind' => 'river', 'x', 'y']`; a null `$river` means no river anywhere. The controller builds `$river` from `town->map` terrain.

- [ ] Failing tests: a dock away from the river (and on an open grid) is logged `save invalid` and still stored; a dock beside the river is not logged; a new producer's price comes off the treasury ceiling; an unfed town posting full tax is not clamped (ceilings stay upper bounds); the starting treasury covers well + date grove + date souk + roads/channels + six houses; the three-souk goal still counts distinct goods with `souk_fish` among them.
- [ ] Implement; `php artisan test`. Commit: `feat: check docks and count producers on save`.

### Task 4: What the player sees

**Files:** Modify `resources/js/game/main.js`, `scene.js`, `buildings.js`, `resources/views/game.blade.php`, `resources/css/*` only if needed. Test `tests/js/buildings.test.mjs`, `tests/Feature/PlayBootTest.php` (pin new `data-hud` hooks).

**Consumes:** `grid.isFed`, `grid.feeding`, `grid.canPlace`, `grid.refusalReason`, `supplyShare`, `boot.supplyGraceDays`, `boot.state.supply_from`.

- Souk inspector row **Supply**: `Supplied`, or `No supplies — join a <producer label> by road` (matched by the existing `FAULT` styling; during grace not styled as a fault and suffixed ` (full tax for N days)`).
- Producer inspector row **Feeding**: `N of 3 souks`. The `Goods` row shows `supplies` for producers.
- An unfed souk looks different on the map after the grace has ended: a dull awning (`describe` / `describeCell` take a `starved` flag). The mesh updates when a road is added or removed.
- Placing a dock away from the river says `THAT MUST TOUCH THE RIVER` and the ghost shows it as blocked.
- Panel group heading `Supply` (the Blade loop already groups by `group`).
- `data-hud="supply-grace"`: while `tick_count < supply_from`, one short notice: souks with no producer joined by road will collect half tax in N days. Hidden otherwise. It must not cover Demolish, Upgrade, the alert card, goals or the ledger.
- A town opened with `tick_count === supply_from - supplyGraceDays` boots paused (as `emptyAtBoot` does), if it has any souk.

- [ ] Failing tests where headless can reach (starved descriptor differs; HUD hooks exist). Implement. `php artisan test`, `npm test`, `npm run build`. Commit: `feat: show supply, the producers and the grace notice`.

### Task 5: Pacing and docs

**Files:** Modify `scripts/pacing.mjs`, `REPORT.md`, `CLAUDE.md`, `docs/superpowers/roadmap/v1-roadmap.md`, `config/sultanate.php` only if pacing needs a tune.

- The scripted player joins its road rows with one road column, buys a date grove for every three souks before it needs one, and new towns have no grace.
- Targets unchanged: days 30 / 120 / 300 / 600 for 100 / 300 / 600 / 1,000 people within 25% on seeds 1, 2, 3. Assert treasury never below 0.
- Print how many coins went on producers (build and upkeep) and the treasury at 1,000.
- Docs in the style of batch 3: rules and figures in `REPORT.md` §6/§7, decisions §10, known gaps §11; a short batch 4 summary in `CLAUDE.md`.

- [ ] Run `node scripts/pacing.mjs` until it passes without loosening a target. Commit: `docs: record batch 4 and pace with supply`.
