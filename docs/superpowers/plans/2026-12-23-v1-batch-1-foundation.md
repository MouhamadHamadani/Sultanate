# v1 Batch 1 "Foundation" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Pacing baseline, close the "demolish every house" loophole, add a growable per-town `state`, building levels, and server-side spend accounting with shadow legality checks.

**Architecture:** All numbers in `config/sultanate.php`, reaching the client through the boot JSON. `grid.js` stays structural, `tick.js` economic, new PHP logic is pure classes in `app/Support`. The save endpoint clamps or ignores; it never rejects an honest payload.

**Tech Stack:** Laravel 13 / PHP 8.3, MySQL 8 (dev) + SQLite in-memory (tests), vanilla ES modules, Three.js (CDN), node 24 for tests.

**Spec:** `docs/superpowers/roadmap/BATCH-1-PROMPT.md` and `docs/superpowers/roadmap/v1-roadmap.md`.

## Global Constraints

- Read `CLAUDE.md` first. The game page is never a Livewire component.
- Every game number lives in `config/sultanate.php`; nothing hard-coded in JS.
- `save.js` treats **any** 4xx as fatal. The save endpoint clamps or ignores.
- Do not change any existing config number. Only add the keys named here.
- Do not loosen a test or a limit to make it pass. If an existing test's payload is dishonest under a new rule, make the payload honest and say so in your report.
- Line endings are LF (`.gitattributes`); keep them.
- Commit by explicit path, never `git add -A`. Do not merge, do not push. Branch is `v1-batch-1-foundation`.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`.
- `Grid`/`tick.js`/`progression.js`/`buildings.js` must keep running under plain node.
- A multi-cell building keeps its state on one anchor cell. Use `Grid#isFree` / `Grid#anchorOf`.
- PHP tests: `php artisan test` (SQLite). JS tests: `npm test`.

## Review Focus

1. An honest player who builds, demolishes or upgrades inside one 15 s autosave must never be clamped or flagged.
2. A tab loaded before this deploy (payload with no `level`, `state` or `size`) keeps saving and is not charged for what it already had.
3. Ordinary decay (dry houses, ruins) empties a town at exactly the same speed as before.
4. Souk/housing levels must not reopen "carpet the map" money exploits or break `ledger()` = `upkeep()`.
5. An upgrade button left open while the treasury/rank changes must show the current reason, not a stale one.

---

### Task 1: Pacing audit script (measure only)

**Files:** Create `scripts/pacing.mjs`. No config or sim changes.

**Interfaces:** Consumes `Grid` (`resources/js/game/grid.js`), `tick`, `advanceDecay` (`tick.js`). Config is read with no new dependency: `execFileSync('php', ['-r', "echo json_encode(require 'config/sultanate.php');"])` from the repo root.

- [ ] Write the script. A scripted "reasonable player" for each of `town_sizes` small/medium/large: starts with `starting_treasury`, default tier only (never larger sizes, never upgrades), hamlet placeables only (road, housing, channel, well, souk_dates, watchtower). It lays a repeating band: road row, house row, channel row (with its own well(s), radius 9 each way), house row, road row shared with the next band. It builds in small chunks west-to-east as cash allows: water and road and a souk before the houses they serve; souks and watchtowers take house plots; it buys a watchtower when order is near `order_floor_for_growth` (keep order ≥ 60). One day = `advanceDecay` then `tick`, as `main.js` does; it builds between days while affordable. It stops at population 1000, at a full map with population no longer growing, or at day 5000.
- [ ] Print a markdown table per town size: milestone 100 / 300 / 600 / 1000, day reached, minutes at 1x and at 8x (`days * tick.ms_per_day / 60000`, `/8`), treasury at that moment. Print "not reached" with the peak where it cannot be.
- [ ] Assert inside the script that every placement it asked for succeeded or was skipped on purpose (a silent `place() === false` would skew the baseline).
- [ ] Run: `node scripts/pacing.mjs`. Expected: three tables, no errors. Sanity: population never exceeds capacity, towns are watered (water_pct near 100).
- [ ] Commit `scripts/pacing.mjs`. Put the printed tables and the player's assumptions in your report (Task 6 copies them into REPORT.md).

### Task 2: Homeless people leave (REPORT §11 item 4j)

**Files:** Modify `resources/js/game/tick.js`, `config/sultanate.php` (`tick.homeless_leave_share => 0.25`), `tests/js/grid-tick.test.mjs`.

**Rule:** `room` = sum of `round(residents_per_home * h.households)` over **all** `grid.homes()` entries, ruins and dry houses included (so ordinary decay is untouched). If `stats.population > room`, then after the existing growth/shrink arithmetic: `population = min(population, stats.population - ceil((stats.population - room) * K.homeless_leave_share))`, floored at 0. Applies in both modes (relaxed cannot fall). Comment why the share exists: demolition must not be slower than neglect.

- [ ] Failing node tests: (a) no houses, population 1000 → strictly decreasing every tick, reaches 0 within 30 ticks, and `fallStep` then reports `fallen` after `grace_days` more; (b) one sound house (room 12), population 100, not growing → shrinks toward 12; (c) a town with dry houses and ruins and population ≤ room ticks to exactly the same population as before the change (hand-computed: `-1 * homes`); (d) a healthy growing town is unchanged; (e) relaxed: `advanceDecay(..., {ruin:false})` + no houses still reaches 0, and `emptyAtBoot(0, peak, false, false, fall)` is false.
- [ ] Run `npm test`, see (a)/(b) fail. Implement. Run `npm test`, all pass. Commit.

### Task 3: Per-town `state` container

**Files:** Create `app/Support/TownState.php`, `database/migrations/2026_12_23_100000_add_state_to_towns_table.php`, `tests/Feature/TownStateTest.php`. Modify `app/Models/Town.php`, `routes/web.php`, `app/Http/Controllers/TownSaveController.php`, `config/sultanate.php` (`save_limits.state_max_bytes => 16384`), `tests/Feature/PlayBootTest.php`, `tests/Feature/TownSaveTest.php`.

**Interfaces (produces):**
- `TownState::VERSION = 1`
- `TownState::schema(): array` — `key => ['type' => 'int'|'bool'|'string'|'list'|'map', 'owner' => 'client'|'server', 'min'?, 'max'?, 'max_length'?, 'max_items'?]`; **empty** now, docblock says Batch 2 adds `goals`.
- `TownState::defaults(): array` (empty)
- `TownState::steps(): array` — `fromVersion => callable(array): array`; empty.
- `TownState::upgrade(array $raw, int $fromVersion, ?array $steps = null): array` — `for ($v = $from; isset($steps[$v]); $v++)`.
- `TownState::sanitize(array $raw, ?array $schema = null): array` — drops unknown keys and wrong types (drops the key), clamps ints to min/max, truncates strings/lists/maps (scalars only inside list/map), then drops keys from the end while `strlen(json_encode(...)) > state_max_bytes`. Never throws.
- `TownState::merge(array $stored, array $posted, ?array $schema = null): array` — sanitised client-owned keys from `$posted`, plus server-owned keys from `$stored`. A client value for a server key is discarded.

**Migration:** `state` JSON not null default `{}`, `state_version` unsignedSmallInteger default 1. MySQL needs an expression default (`new Expression("('{}')")`); SQLite cannot ADD COLUMN with a parenthesised default, so pass the literal `'{}'` when the driver is sqlite. `down()` drops both.

**Wiring:** `Town` fillable + cast `state => array`, `$attributes` `state => '{}'`, `state_version => 1`. Boot: `'state' => (object) TownState::sanitize(TownState::upgrade(...))` (must encode as `{}`, never `[]`). Controller: no validation rule for `state`; `if (is_array($request->input('state')))` set `state = merge(upgrade(stored, stored_version), posted)` and `state_version = VERSION` in the existing `$town->update()`; otherwise leave both untouched.

- [ ] Failing tests: defaults; upgrade with an injected two-step chain applies 1→2→3 in order and from 2 applies only the second; sanitise with an injected schema (unknown key dropped, wrong type dropped, int clamped, string/list truncated, oversize clamped under `state_max_bytes`); merge (client cannot write a server key, stored server key survives); a new town has `state === []`, `state_version === 1`; save without `state` leaves it; save with `state` `{junk:1}` or `"banana"` returns 200 and stores `{}`; boot JSON has `"state":{}`.
- [ ] Implement, `php artisan test`, commit.

### Task 4: Building levels — config, sim, persistence

**Files:** Modify `config/sultanate.php`, `resources/js/game/grid.js`, `tick.js`, `progression.js`, `app/Models/Tile.php`, `TownSaveController.php`, `app/Support/SaveCeilings.php`, `routes/web.php`; create `database/migrations/2026_12_23_100100_add_level_to_tiles_table.php`; tests `tests/js/grid-tick.test.mjs`, `tests/js/progression.test.mjs`, `tests/Feature/TownSaveTest.php`, `SaveCeilingsTest.php`, `PlayBootTest.php`, `EconomyTest.php`.

**Config (exact):** add `'levels' => true` to `housing`, `souk_meat`, `souk_wool`, `souk_dates`, and:

```php
'levels' => [
    1 => ['cost' => 0.0,  'households' => 1.0, 'tax' => 1.0, 'upkeep' => 1.0, 'radius' => 1.0,  'trade' => 1.0, 'rank' => 'hamlet'],
    2 => ['cost' => 0.75, 'households' => 1.5, 'tax' => 1.5, 'upkeep' => 1.5, 'radius' => 1.25, 'trade' => 1.1, 'rank' => 'village'],
    3 => ['cost' => 1.0,  'households' => 2.0, 'tax' => 2.0, 'upkeep' => 2.0, 'radius' => 1.5,  'trade' => 1.2, 'rank' => 'town'],
],
```
`cost` is the price of the step **into** that level, as a multiple of the building's catalog cost at its size. Comment the reasoning beside it: marginal payback of an upgrade is 11.25 days (L2) and 15 days (L3) against 7.5 for a new house, on every size tier, because an upgrade needs no land, road, channel, souk or patrol. `households` = residents (housing), `tax` = tax a home pays, `radius` = souk reach, `trade` = tax bonus a souk gives the homes it covers (best one wins, never stacks).

**Interfaces (produces):**
- `Grid` constructor option `levels = {}`; cell field `level` (default 1; from `tiles[].level`; reset by `place` and `clear`; in `serialize()`).
- `grid.levelOf(cell)`: 1 unless the placeable has `levels`; clamped to the highest key.
- `grid.multipliersOf(cell)` → `{households, tax, upkeep, radius, trade}` = size×level (`households = size.households*level.households`, `tax = size.households*level.tax`, `upkeep`, `radius` size×level, `trade = level.trade`). `homes()`, `upkeepAt()`, `sources()` (radius, plus a new `trade` field), `residentsOf`, `taxOf` go through it.
- `grid.upgradeCost(cell)` → `Math.round(costOf(tool, size) * levels[next].cost)`, or `null` when not upgradable or at max.
- `grid.upgrade(x, y)` → boolean (resolves through `anchorOf`, increments, `recompute()`); no money or rank logic.
- `grid.isWorking(x, y, ruinedAt)` → housing: watered && roaded && not ruined; souk: at least one non-ruined home within its radius of `(cx, cy)`, tested at the home's anchor cell exactly as `coverage()` does.
- `grid.tradeCoverage()` → `Float64Array`, 0 = no souk, else best `trade` in reach.
- `taxOf(grid, cell, K, trade = 1)` = `round(tax_per_watered_home * m.tax * trade)`; `tick()` income uses `tradeCoverage()`. Update `main.js`'s inspector call to pass the bonus so the panel prints what the tick counts.
- `previewUpgrade(grid, x, y, K)` in `tick.js` → `{residents, tax, reach}` or null. Housing: difference in potential residents and potential tax (with the current trade bonus, or 1). Souk: `residents: 0`, `tax` = `tick().income` after minus before (temporarily set level, `recompute()`, restore), `reach` = radius difference.
- `upgradeBlocker(grid, x, y, {treasury, peak, ranks, ruinedAt})` in `progression.js` (stays import-free) → null or string, checked in this order: not upgradable `'Cannot be upgraded'`; max `'Max level'`; rank → `lockReason(grid.levels[next], peak, ranks)`; not working `'Needs water and a road'` (housing) / `'No house in reach'` (souk); `'Not enough coins'`.
- Boot: `'levels' => config('sultanate.levels')`, tiles carry `level`. `main.js` passes `levels` to `new Grid`.
- Migration: `tiles.level` unsignedTinyInteger default 1. `Tile` fillable.
- Controller: rule `'tiles.*.level' => 'sometimes|integer|between:1,3'`; upsert `level ?? 1`; reset sets 1; `coverage_radius` = `round(radius * size.radius * level.radius)` for leveled placeables.
- `SaveCeilings`: tile shape gains optional `level` and `building`; a home's households/tax/capacity include the level multipliers; `maxDailyTax` multiplies each home by the best `trade` of any souk tile **in that layout** (1.0 if none). Controller passes `level`/`building` for stored and posted tiles (stored query now loads all non-empty tiles with their building).

- [ ] Failing tests first. Node: multipliers per level and size; L1 numbers unchanged; residents 12/18/24 and tax 10/15/20 for a small house; upgrade cost 45 then 60 (house), 165 then 220 (souk), ×5 at medium; payback invariant for every size: `(cost step) / (net step) === 11.25` (L2) and `15` (L3) for housing; upkeep sums and `ledger()` column === `upkeep()` with upgraded buildings; souk L2 radius 5, L3 6; covered-home income uses the best trade bonus, two souks do not stack; `isWorking`; `upgradeBlocker` each reason including rank gate at peak 99/100 and 299/300; level survives `serialize()` → `new Grid`; 2×2 upgrade from a covered cell.
- [ ] PHP: level persists and reloads in the boot JSON; level 4 → 422; a save without `level` stores 1; ceilings count levels (a full L3 town's honest tax/population is not clamped); `levels` reaches boot JSON; `EconomyTest`: marginal payback pinned from config, and each level's souk `radius²` multiplier ≤ its cumulative cost multiplier.
- [ ] Implement; `npm test`, `php artisan test` green; commit.

### Task 5: Building levels — client button and visuals

**Files:** Modify `resources/js/game/main.js`, `buildings.js`, `scene.js`, `resources/views/game.blade.php` (only if a hook is needed), `tests/js/buildings.test.mjs`, `tests/Feature/PlayBootTest.php` (only if a blade hook is added).

**Interfaces (consumes):** everything Task 4 produces.

- Inspector: a `Level` row (`2 of 3`) for upgradable buildings, and an **Upgrade** button (`data-hud="upgrade"`) above Demolish showing `Upgrade to level N — <cost>` and `+N residents, +M tax/day` (souk: `+R cells reach, +M tax/day`); when `upgradeBlocker` returns a reason the button is disabled and shows it. A `paintUpgrade()` updates only that button's text/disabled state, called from the frame loop each day and after edits (do not re-render the whole inspector each tick).
- `upgrade(x, y)` in `main.js`: refuse if `fallen`; `upgradeBlocker` → `status(reason)`; else `stats.treasury -= grid.upgradeCost(cell)`, `grid.upgrade`, `refreshAfterEdit()`, `paintInspector()`, status. Same path as `place`. The inspector re-renders, and the coverage ring shows the new reach.
- No Upgrade button on a fallen town, a ruin, or a non-upgradable tile.
- `describe(kind, {..., level = 1})`: for `housing` (not ruined) and the three souks, append `level - 1` "floor" boxes — on the house's main roof (the wall volume's top), on the souk above its awning. Width ≤ 0.6, within the cell. Level 1 output is byte-for-byte unchanged, and the level must not consume extra `rng()` calls before existing ones. Thumbnails keep calling without a level. `Scene#rebuild` passes `grid.levelOf(cell)`.

- [ ] Failing tests in `buildings.test.mjs`: level 1 output equals the no-level output; levels 2 and 3 add exactly 1 and 2 boxes, each taller than the last, inside cell bounds; well/road ignore level; ruins ignore level.
- [ ] Implement; `npm test`, `php artisan test`, `npm run build` green; commit.

### Task 6: Server accounts for what was built

**Files:** Create `app/Support/SaveSpend.php`, `tests/Feature/SaveSpendTest.php`. Modify `SaveCeilings.php`, `TownSaveController.php`, `config/sultanate.php`, `tests/Feature/TownSaveTest.php`.

**Interfaces:** tile = `['x','y','type','building' => ?string,'size' => ?string,'level' => ?int]`.
- `SaveSpend::added(array $stored, array $posted): array` — posted tiles whose occupant (placeable = `building ?? road|housing|channel` by type; size, only for sized placeables; level) differs from the stored tile at that coordinate; each returned tile carries `'from'` (stored tile or null). A posted tile that omits `size` or `level` inherits the stored value for the same placeable (old tabs are not charged).
- `SaveSpend::cost(array $tile): int` — `base = round(placeable.cost * size.cost)`, plus `round(base * levels[L].cost)` for L = 2..level on leveled placeables; unknown occupant 0.
- `SaveSpend::spend(array $stored, array $posted): int` — per added tile: same placeable and size with a higher level → `cost(new) - cost(from)`; otherwise `cost(new)` (replacement and rebuild are never refunded).
- `SaveSpend::illegal(array $stored, array $posted, int $w, int $h, int $peak): array` — `[['kind','x','y'], ...]` over added tiles only. New occupant: `outside` (block leaves the grid), `overlap` (block hits another posted building's footprint; check unchanged/level-only buildings' cells first, then new ones in y,x order), `rank` (placeable rank above the rank at `$peak`), `size` (`min_pop > $peak`), `level` (above the highest level whose rank `$peak` reaches; 1 for unleveled). Level-only change: only `level`. Unchanged tiles are never checked.
- `SaveCeilings::clamp(..., int $elapsedSeconds, int $spend = 0)` — treasury ceiling = `stored + floor(dTicks * maxTax * treasury_slack) - spend`.
- Config: `'save_validation' => ['enforce' => false]`.

**Controller:** read stored non-empty tiles (with building, level, decay, flags) before the reset. Peak for legality = `max(stored peak, clamped posted peak, clamped population)`. `illegal()`; if any, `Log::warning('save invalid', ['town' => id, 'tiles' => first 20])` once. When `enforce` is true, each illegal coordinate reverts to the stored tile if there was one, else is dropped. Final clamp (with `spend` of the kept layout) and persistence use the kept tiles.

- [ ] Failing tests. Unit-style (SaveSpendTest): added/cost/spend cases incl. replacement, rebuild at lower level, omitted size/level, non-sized `medium`/`small` placeholders; each illegal kind and the legal neighbour of each. Feature (TownSaveTest): honest play lands at or under the ceiling and logs nothing — buy; buy and demolish inside one window; upgrade; several purchases at once; a negative treasury from upkeep; paused building with 0 ticks landing exactly on the ceiling. Level jump 1→3 charged the cumulative level cost; a free level jump and an unpaid building are clamped with `save clamped` / `treasury`; shadow mode logs `save invalid` and stores the payload unchanged; enforce mode drops/reverts and logs.
- [ ] Existing tests that post unpaid buildings: make the payload honest (subtract the cost) instead of touching the rule; the exact-ceiling test `test_an_impossible_treasury_is_clamped_not_rejected` moves 5370 → 5310 (the new house is unpaid). List every changed assertion in your report.
- [ ] Implement; `php artisan test`, `npm test` green; commit.

### Task 7: Docs, verification, browser hand-checks (controller does this)

`REPORT.md`, `CLAUDE.md`, roadmap; `migrate` / rollback / `migrate` on dev MySQL, full suites, build, pacing; browser checklist from the prompt on throwaway towns.
