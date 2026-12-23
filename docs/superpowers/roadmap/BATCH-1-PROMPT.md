# Claude Code: Sultanate v1, Batch 1 "Foundation"

You are Claude Code on Mouhamad's machine, in `C:\wamp64\www\BuildSyntax\Sultanate`
(Laravel + Livewire + MySQL on WAMP, plain Three.js game page). Phase one (modes,
ranks, the fall, save ceilings) is merged. Batch 1 lays the base that every later
batch of v1 stands on.

**First read, in this order:** `CLAUDE.md`, `REPORT.md` (especially §6, §7, §9, §11),
`docs/superpowers/roadmap/v1-roadmap.md` (the whole v1 plan and the rules every
batch obeys), then the code you will touch. The roadmap's "Rules for every batch"
bind this prompt. Where this prompt and the code disagree, trust the code and say so.

Work on a new branch `v1-batch-1-foundation` from `main`. **Do not merge. Do not
push.** If the superpowers skills are available, write a short plan with
`superpowers:writing-plans` and execute it with `superpowers:subagent-driven-development`;
otherwise go task by task, test first, one commit per task.

## Task 0: pacing audit and the "no houses" loophole

**0a. Pacing audit (measure, do not tune).** Add `scripts/pacing.mjs` (node, no new
dependencies) that drives the real pure sim (`grid.js`, `tick.js`, config read from
`config/sultanate.php`) with a simple scripted "reasonable player": start with the
starting treasury, always build housing + water + road + souk coverage as cash
allows, never upgrade. Print a table: in-game days, and minutes at 1x and at 8x
(`tick.ms_per_day`), to reach population 100 / 300 / 600 / 1000, plus the treasury at each. Run it
for the three starting sizes. Do not change any config number in this batch; put the
table in `REPORT.md` as the baseline the next batches tune against, and say which
rank climbs feel too fast or too slow. If the script needs a small refactor to make
the sim callable headlessly, keep it to that.

**0b. Close REPORT §11 item 4j.** Demolishing every house freezes population, so a
dying town can dodge the fall. Fix it in the sim: a town whose housing capacity is
below its population must shrink toward capacity, including down to 0 when no
housing is left. Look at the shrinking rule in `tick.js` (`shrinking = all.length -
growing` at the time of writing). Keep it config-driven, add node tests (no
houses -> population reaches 0 and the fall counter runs; ordinary growth and decay
are unchanged; relaxed mode is unaffected because it cannot fall). Mouhamad has not
yet confirmed this fix: implement it and flag it clearly in your final message.

## Task 1: a per-town `state` container that can grow

`towns.save_version` is the optimistic-lock counter. Do not touch it. Add a separate
growable store for the per-town data later batches need (goals progress, research,
land bought, tutorial step, events seed...), so no feature needs its own migration.

- Migration: `towns.state` (JSON, not null, default `{}`) and `towns.state_version`
  (unsigned small int, default 1). Existing towns get `{}` / 1.
- `app/Support/TownState.php`, pure and unit-tested:
  - `defaults(): array`: the shape at the current version (empty for now; document
    that Batch 2 adds `goals`).
  - `upgrade(array $raw, int $fromVersion): array`: applies version steps in order.
    Ship the chain with **no real steps yet** and test it with an injected
    synthetic step so a future upgrade is proven to work.
  - `sanitize(array $raw): array`: drops unknown keys, enforces types, caps size
    (reject nothing: clamp or ignore).
- `Town` casts `state` to array; the boot payload (`routes/web.php`) carries it;
  `TownSaveController` accepts an optional `state` object, sanitises it, merges
  server-owned keys over client keys (client may never write server-owned ones).
  `sometimes`, so old tabs keep saving.
- Tests: defaults, upgrade chain, sanitise, unknown keys dropped, oversized state
  clamped, old payload without `state` still saves, existing towns migrate.

## Task 2: the server accounts for what was built

Today `TownSaveController` re-applies the posted tile map and clamps treasury,
population and ticks (`SaveCeilings`). It never checks that new buildings were paid
for or allowed. Close that, without ever making an honest save fail.

Add a pure class `app/Support/SaveSpend.php`:
- `added(array $storedTiles, array $postedTiles): array`: the tiles that are new or
  changed in the posted map (different coordinate occupant, building, size or level
  from what is stored). A tile that is unchanged adds nothing.
- `cost(array $tile): int`: exact cost from config: placeable `cost` x the size's
  `cost` multiplier x, for level L above 1, the cumulative level cost (Task 3; until
  then level is always 1). Replacing a building (different placeable or size) counts
  the **full** cost of the new one: nothing is refunded.
- `spend(...)`: total cost of the added tiles.

In the controller, the treasury ceiling becomes
`stored + floor(income_ceiling * treasury_slack) - spend(added)`.
The clamp stays a clamp: a treasury above the ceiling is lowered to it and logged
`save clamped` with field `treasury`. Never reject. Honest play must always land at
or below the ceiling: prove it in tests (buy, buy and demolish inside one autosave
window, upgrade, several purchases at once, a town with negative treasury from
upkeep).

Legality checks, **shadow mode first**. Add `save_validation` to config:
`['enforce' => false]`. A new tile is illegal if: outside the grid, its footprint
overlaps another building's footprint, its placeable's `rank` is above the rank for
`max(stored peak, clamped posted peak)`, its size's `min_pop` is above that peak, or
its level is above the allowed maximum. With `enforce` false: log
`save invalid` (town, kind, coordinates) and store the payload unchanged. With
`enforce` true: drop the illegal tile from the stored state and log. Test both
branches. Do not flip `enforce`; Mouhamad decides after reading real logs.

Out of scope: moving to a command-based protocol, a server-side tick sim.

## Task 3: building levels (housing and souks)

A building's **size** (footprint 1/2/3) stays as is. Add **level** 1-3: an in-place
upgrade, same footprint, which raises what the building gives.

- Config `levels`: per level: `cost` (multiplier of the building's current catalog
  cost), `households` and `tax` multipliers, `upkeep` multiplier, `rank` needed.
  Applies to the `housing` placeable and the three souks. Everything else is level 1
  and cannot be upgraded.
- Keep the established principle: **payback time is the same on every tier** (REPORT
  §7, 7.5 days). Levels may pay back slower if you have a reason, but choose the
  numbers with a script or node test, state the payback in REPORT, and pin it with a
  test. Souk levels raise tax and radius sensibly; housing levels raise residents and
  tax.
- Condition to level up (client-side): the building is currently working (watered
  and connected to a road for housing; for a souk, covering at least one house).
  The server does not recompute coverage: it checks cost and rank only; say so in
  REPORT §11.
- Data: `tiles.level` (unsigned tinyint, default 1) migration; the save payload
  `tiles.*.level` is `sometimes|integer|between:1,3`; the boot payload and
  `Grid#serialize()` carry it. The grid rule from `CLAUDE.md` stands: one anchor
  cell holds the state. Go through `Grid#isFree` / `anchorOf`.
- Grid: `Grid#levelOf(cell)`, `Grid#upgradeCost(cell)`, applied in `tick.js` through
  the same `sizeOf`-style multiplier path as size; upkeep and ledger follow
  automatically; `Grid#ledger()` must still sum to `grid.upkeep()` (the existing test).
- Client: an **Upgrade** button in the inspector showing the cost and the gain
  ("+N residents, +M tax/day"), disabled with the reason (not enough coins, rank
  locked, not working, max level); `main.js` spends from the treasury through the
  same path placement uses. Placeholder visuals only: add one extra box "floor" per
  level in `buildings.js`, and keep thumbnails working.
- Both modes: levels work the same in relaxed and survival. In relaxed mode the cost
  is real (coins), nothing else changes.
- Tests: node (level multipliers, payback invariant, upgrade cost, upkeep sums,
  rank gate), PHP feature (level persists and reloads; save with a level jump 1 to 3
  is charged the cumulative cost; a free level jump clamps the treasury; level above
  3 is invalid), PlayBootTest (config key reaches the boot JSON).

## Task 4: docs, verification, hand-checks

- `REPORT.md`: the pacing table, the 4j fix, the `state` container, the spend
  accounting and shadow validation (including the honest-play proof and the one
  thing it cannot see: income), levels and their numbers, known gaps.
- `CLAUDE.md`: a short "Batch 1" section in the fast-start style.
- Update `docs/superpowers/roadmap/v1-roadmap.md` if anything you learned changes
  the plan.

## Verification (this machine can run everything; do it)

Run and record real counts: `php artisan migrate` (then rollback one step, then
migrate), `php artisan test`, `npm test`, `npm run build`, `node scripts/pacing.mjs`.
Then drive the built game in a browser and check, with a note of PASS / FAIL / COULD
NOT CHECK for each:
- the Upgrade button: cost, gain, each disabled reason, spending, level persisting
  across reload;
- level visuals (extra floor) and thumbnails;
- the ledger still balances after upgrades;
- a tampered save (edit the posted treasury or add an unpaid building from the
  browser console) comes back clamped and `storage/logs/laravel.log` shows
  `save clamped` / `save invalid`;
- ordinary play for a few minutes at 1x and 8x writes **no** `save clamped` or
  `save invalid` lines;
- relaxed and survival towns both load and upgrade.

If anything fails, write a failing test first when a test can catch it, fix it
small, and rerun. Do not loosen a test or a limit to make it pass; do not change
config numbers outside this prompt's scope. If a check needs a design change, stop
and say so.

## Final report (your last message)

1. Branch name and `git log --oneline main..HEAD`.
2. Table of checks: **run** (with the real numbers) versus **not run**.
3. **Rulings I made** without asking: each with what it costs if wrong.
4. **Deferred minors**: every minor issue you saw and did not fix.
5. Anything for Mouhamad to decide, including the 4j fix and when to flip
   `save_validation.enforce`.
6. The exact merge commands for Mouhamad. Do not run them.
