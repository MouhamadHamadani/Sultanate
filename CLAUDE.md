# Sultanate — orientation for future sessions

A desert city-builder. Laravel + Livewire for everything except the game
itself, which is plain Three.js. Read `REPORT.md` first for the full
architecture, economy, data model and decisions log (dated 2026-08-12,
thorough) — this file is just the fast-start summary plus what's changed
since.

## The one hard rule

`resources/views/game.blade.php` + everything under `resources/js/game/*.js`
is a plain Blade page running a continuous `requestAnimationFrame` loop. It
must **never** become a Livewire component — Livewire's DOM diffing and a
live rAF loop can't coexist. Everything else (`app/Livewire/**`) is normal
server-rendered Livewire.

State crosses that boundary exactly twice, both one-way: in via a JSON island
(`#sultanate-boot`, written by the `play` route), out via
`POST /api/towns/{town}/save`.

## Source of truth

`config/sultanate.php` is the only place placeable costs, sizes, and tick
constants live. It's serialized into the boot JSON for the client sim *and*
used by `TownSaveController` to validate autosave payloads server-side — so
the two can't drift. Never hardcode a game number in JS; add it here.

## File map

- `grid.js` — pure sim state (no Three.js, no DOM). Runs under plain node,
  which is why `tests/js/grid-tick.test.mjs` can self-check it headlessly.
- `tick.js` — the daily tick formulas (income, order, population, decay).
- `progression.js` — rank ladder, build locks and the fall counter as pure
  functions (added 2026-12-23, see "Phase one" below). Node-testable.
- `buildings.js` — structure geometry as plain data (box/cyl/dome
  descriptors), no Three.js import. Also node-testable.
- `scene.js` — turns `buildings.js` descriptors into Three.js meshes, owns
  the camera/controls/raycasting. World-space distances (fog, camera max
  distance, pan bounds, the mountain ring) are derived from
  `span = max(grid.w, grid.h)`, not hardcoded — they have to scale because
  grid size is per town (a 50×50 map, or an older or open grid), not fixed.
- `main.js` — glue: boots the Grid + Scene, owns the rAF loop and the plain-
  DOM HUD bindings.
- `save.js` — autosave client (debounced POST, conflict/takeover handling, and
  `resumeSave()`, which `main.js` awaits before drawing so a reload cannot 409
  itself; `REPORT.md` §11 item 4q).

## Testing in this environment

`npm test` (node, pure logic — `grid.js`/`buildings.js`/`tick.js` self-checks)
runs fine here. `php artisan test` needs the WAMP MySQL setup and there's no
`php` binary in the Cowork sandbox, so PHP changes here are reviewed by eye,
not executed — confirm locally before trusting them. `npm run build` also
fails in-sandbox on a missing native rolldown binding unrelated to source
changes; not a signal either way, just re-check locally.

*Update 2026-12-23:* the phase-one batch below was built in a sandbox that **did**
have `php`, running the suite on in-memory SQLite, so its PHP tests were executed,
not reviewed by eye — but a different sandbox may not, so check `php -v` before
assuming either way. `npm run build` did **not** run for that batch (no
`node_modules` at all, `vite: not found`) and no browser was driven, so nothing
that needs a DOM or the bundle is verified; `REPORT.md` §9 item 5 is the hand
checklist, since done on the real machine (see the end of "Phase one").

## Recent changes (2026-08-13)

- **Configurable town size.** `Town::startFor()` now takes optional
  `$w, $h` (defaults to the medium preset, so existing callers are
  unaffected). Picked at founding on the dashboard: presets in
  `config('sultanate.town_sizes')` (small/medium/large) plus a custom
  width/height bounded by `config('sultanate.town_size_bounds')`.
- **Grid boundary was misleading.** The old `GridHelper` is always square, so
  on a non-square grid it either over- or under-shot the real edge. Replaced
  with lines built to the exact w×h, plus a bright edge outline on the last
  buildable row/column.
- **Terrain/camera.** Added a deterministic (seeded, not `Math.random`) ring
  of low-poly hills around the buildable area, and scaled fog + the
  OrbitControls max zoom distance + a pan-bounds clamp off `span` so the
  camera can no longer drift out to the flat plain past the hills. All of
  this now scales with whatever size town was founded.
- **Build-mode border emphasis.** `Scene#setGhost()` brightens the grid lines
  and boundary outline (`GRID_OPACITY`/`EDGE_OPACITY` in `scene.js`) whenever
  a build tool is selected, and the build-panel hint text mentions the border
  while placing — the boundary was visible at rest already, this makes it
  obvious exactly when a player is deciding where to build.
- **Verified locally (2026-08-13).** The above was first written in a sandbox
  with no `php` and a broken `npm run build`; it has since been run for real —
  full suite green, Vite builds, and all four sizes founded and played in a
  browser. Four things were wrong and are fixed:
  - `maxDistance` was derived from the mountain ring, which carried a large
    constant term. That works out to 1.6× the town's long side on a small town
    but only 1.1× on a large one, while framing all four corners at the default
    pitch needs ~1.9× — so big towns could not be zoomed out far enough to see
    themselves. Every world distance is now a pure multiple of `span`
    (`maxOrbit = span * 2`, ring `= maxOrbit * 1.35`), and hill height/radius
    scale with the ring so the skyline holds its apparent size at every size.
  - The pan clamp moved the orbit target only. OrbitControls rebuilds the
    camera from target + offset each update, so clamping the target alone
    stretched that offset and rubber-banded the zoom; the camera now moves with
    the clamp.
  - The dashboard crashed rendering an unknown `sizePreset` (`$sizes[$preset]`
    on a client-supplied key) — the validation error could never be shown.
  - The `sizes` picker is validated twice over: the number inputs carry
    `min`/`max` so browsers reject out-of-range values inline, and
    `TownDashboard::resolveSize()` re-checks server-side for crafted requests.

  Coverage lives in `tests/Feature/TownDashboardTest.php` (presets, custom
  sizes, bounds, name regression) plus a `startFor()` default-size guard in
  `AuthTest`. The render layer is still verified by eye, per `REPORT.md` §9.

## Build UX + souk categories (2026-08-13, later)

- **Souks split three ways** — `souk_meat` / `souk_wool` / `souk_dates`, all
  identical on cost, upkeep, radius and tax, differing only in `category` and
  awning colour. Each carries its **own** `building_type`, not a shared
  `'souk'`: that string is the only thing a service tile persists, so sharing
  one would lose the category on every reload. Migration
  `split_souks_into_categories` rewrites existing rows to `souk_dates`.
  A tab open across that deploy will 422 on save until reloaded — see
  `REPORT.md` §11 item 2b.
- **Category coverage** — `Grid#coverageByCategory()` returns one mask per good,
  reusing the `_stamp()` helper `coverage(role)` now also uses. `tick()` folds
  the count into the growth pool as `1 + 0.15 × goods`, capped at 3. It touches
  nothing but growth speed: no tax term, no capacity change, no new stat. The
  reasoning is in `REPORT.md` §6 and beside the constant in `config/`.
- **Ghost previews at the selected tier.** `ghostBox(kind, size)` in
  `buildings.js` (not `scene.js`, so it is testable headlessly) applies the same
  `scale`/`lift` `Scene#rebuild` applies to the real mesh. `setGhost()` now
  re-runs the hover update itself, so switching tiers mid-hover redraws live.
  Footprint is still 1×1 — this is rendering only.
- **Demolish is a tool**, `tool = 'demolish'`, not a parallel flag. Sticky across
  clicks, rust ghost, cancelled like any other tool. Shift-click and the
  inspector's button still clear one tile and route through the same
  `demolish(x, y)`. Nothing is refunded, said in three places.
- **Right-click and Escape cancel** — both call `cancel()`, which drops the held
  tool *and* the inspected tile. `contextmenu` is preventDefault'd on the canvas.
- **The build panel collapses.** Pure client-side view state; the selected tool
  deliberately survives, since hiding the panel is most useful mid-placement.
- Verified: `npm test` and `php artisan test` both green here (73 tests / 405
  assertions), `npm run build` clean, landing hero boots the new souk kinds.

## Multi-cell footprints, menu, entrances (2026-08-13, batch 2)

- **Right-click used to place, then cancel.** `pointerdown`/`pointerup` in
  `scene.js` ignored `e.button`, so the right button ran the whole placement
  path and the `contextmenu` handler cancelled *after* it. Both listeners are
  now left-button-only. No headless coverage — `scene.js` needs a DOM and a
  GPU — so it lives in `REPORT.md` §9 "verified by hand".
- **Starting treasury 1,500 → 3,000.** One place: `config/sultanate.php`.
  `EconomyTest` now pins both a floor (must afford a well, channel, souk, street
  and six houses) and a ceiling (under 4× that).
- **Large is a real 2×2.** `footprint` per size tier in config. One **anchor**
  cell holds all the state; the covered cells stay `EMPTY` and carry
  `anchor: {x, y}`, which is what makes every existing grid walk (upkeep,
  `homes()`, `sources()`, `serialize()`) count a large building exactly once
  with no changes. Anchors are derived in `recompute()`, never stored — like
  rotation — so there is no migration and no new column. Go through
  `Grid#isFree` and `Grid#anchorOf` rather than assuming `at(x, y)` is
  self-contained. Placement anchors at the block's **top-left**.
- `autotileMask(x, y, matches, n)` is now the single footprint-perimeter walk:
  water reach, road connection and door rotation all use it.
- **Large-tier numbers were re-tuned** because 2×2 changed what they mean —
  ×2.5 households / ×2.67 cost / ×2.5 upkeep / ×1.6 radius, reasoning and the
  four-cottages comparison in `REPORT.md` §7 and beside the table in config.
- **Entrance rotation** extended from housing to souk, watchtower, hakim and
  mosque via a `faces` flag in the catalog. Well and garden deliberately excluded
  — nothing to point at a road.
- **Build panel is grouped** by a `group` key (`infrastructure`/`housing`/
  `trade`/`services`). Named `group`, *not* `category`: `category` is already the
  souks' trade good.
- **`thumbnails.js`** renders each placeable once at boot into a data URL for the
  panel buttons. Imports Three.js *dynamically* inside a try/catch — that is both
  the no-WebGL fallback (glyphs stay) and what makes the fallback testable under
  node, where `three` does not resolve.
- Verified here: `npm test` (three scripts) and `php artisan test` green
  (75 tests / 443 assertions), `npm run build` clean, and the whole batch driven
  in a real browser against the built bundle — scene graph, ghost states, panel
  grouping, thumbnails. No screenshot: the browser pane was never displayed, so
  the page never composited. See `REPORT.md` §9.

## Every tier has a footprint (2026-08-14, batch 3)

- **1×1 / 2×2 / 3×3** for small / medium / large. Pure config: the batch-2
  machinery (`block`, `autotileMask(…, n)`, `sources().cx`, `_stampAnchors`,
  `Scene#_mesh(…, n)`, the ghost) was already generic in N and needed no change.
  Audited before touching anything; nothing assumed `n <= 2`.
- **The ladder was rebased onto `small`.** `small` is now the ×1.0 anchor and
  carries exactly the absolute numbers `medium` used to (60 to build, 2 upkeep,
  12 residents, 10 tax); the old half-size tier is gone. This keeps the catalog
  price meaning "what one cell of this costs", which matters because the panel
  prints it and `small` is also the default tier.
- **Multipliers are f² + 25%** — medium ×5 (4 cells), large ×11 (9 cells) — and
  `cost`, `upkeep` and `households` all take the same one, so **payback is 7.5
  days on every tier**. A bigger building is denser and cheaper to patrol, never
  a better return. `radius` tracks cost by area instead (×2.2, ×3.3), since a
  service sells reach rather than people. Tables in `REPORT.md` §7.
- **Default tier is `small`**, from `config('sultanate.default_size')`, in the
  boot payload, and `Grid`'s `defaultSize` constructor option. Every tier above
  it claims ground down and right of the cursor with no refund, so the default
  is the one that lands exactly where you clicked. Size buttons show each tier's
  span next to its price.
- **Watch the storage default.** Tiles store `size` as a string, so when a
  tier's footprint changes, every saved building carrying that string changes
  with it. The seeder used to lean on the column default `'medium'` and silently
  turned the whole starter town into 2×2s at ×5 upkeep — `SeededTownTest` caught
  it. Seeder and `TownSaveController` now both write/read
  `config('sultanate.default_size')` for "no tier named". Existing player saves
  still shift; `REPORT.md` §11 item 3c.
- Verified here: `npm test` and `php artisan test` green (75 tests / 460
  assertions), `npm run build` clean, and measured in a real browser against the
  built bundle — 13 meshes once per mosque at every tier, no overhang, set-back
  10.4%/14%/14% of the block, and the 3×3 ghost marking a blocked *middle* cell
  (the case that cannot exist at 2×2). Still no screenshot; pane never displayed.

## Upkeep visibility + building ledger (2026-08-14, addendum)

UI and derived data only — no schema change, no formula change. Every figure it
puts on screen was already being computed somewhere the player could not see it.

- **Upkeep now shows in four places**, all the same number: the BUILD panel
  button (`−N/day` under the cost, nothing at all for road), the size buttons
  (price *and* bill per tier, live), the inspector, and the ledger.
- **One formula.** `Grid#upkeepAt(cell)` is what `upkeep()` sums, what the
  inspector prints and what the ledger totals; `Grid#upkeepOf(tool, size)` is
  the same multiplier applied to a purchase not yet made. Same split as the
  existing `sizeOf(cell)` vs `costOf(tool, size)`.
- **The inspector's Tax row has three states, not two.** A house can read
  *Connected* on both Water and Road and still earn nothing, because tax also
  needs a souk in range — `Outside souk reach` is that state, and it was the
  reported bug. `taxOf(grid, cell, K)` in `tick.js` is deliberately silent about
  coverage so the two "earns nothing" cases stay tellable apart.
- **`Grid#ledger(ruinedAt)` is structural only** — counts, per-type upkeep, and
  the served/unserved/in-reach housing split. No tick constants, so it stays
  node-testable beside `upkeep()`/`homes()`. The money comes from `derived`, the
  same object the top bar paints from, so the ledger's footer *is* the treasury
  delta decomposed rather than a second opinion. Its upkeep column must always
  sum to `grid.upkeep()`; a test pins that.
- Ledger is a **snapshot on open**, does not stop the clock, and does not block
  the map (takeover's centred card, minus the scrim, `pointer-events-none` on the
  wrapper). Escape is layered — closes the ledger first, drops the held tool only
  once it is closed.
- **Note for future browser work in this environment:** with the pane not
  displayed there are *no* rAF callbacks, so the scene never renders, the camera
  matrices stay stale and canvas picking cannot be driven at all. Plain-DOM UI
  (panels, buttons, keyboard) is fully testable; anything behind a click on the
  map is not. See `REPORT.md` §9 item 1b.
- Verified here: `npm test` and `php artisan test` green (75 tests / 460
  assertions), `npm run build` clean, and the ledger opened against a real
  166-day save — 18 served / 11 taxed / 7 outside souk reach, upkeep column 96 =
  footer 96, footer Net +14/day = the top bar's delta.

## Phase one: modes, ranks, the fall (2026-12-23)

Adds a per-town mode, a rank ladder, an ending for one of the modes, and honest
autosaves. Design and reasoning: `docs/superpowers/specs/2026-12-22-phase-one-modes-fall-ranks-design.md`;
the rules and every figure are in `REPORT.md` §6 "Modes, ranks and the fall" and
the §10 decisions log; the numbers themselves are all in `config/sultanate.php`.

- **A mode is a rule switch on one engine, not a second game.** `towns.mode`
  (`relaxed` | `survival`, default survival, so every existing town is survival)
  is fixed at founding. `config('sultanate.modes')` gives each three flags —
  `ruin`, `can_fall`, `ranked` — and nothing reads a mode *name*: `Town::scopeRanked`
  reads `ranked`, the client reads `ruin`/`can_fall`. Relaxed is survival with the
  pressure off, so there is one set of numbers to tune. **Read `boot.modeRules`,
  not `boot.mode`**: `mode` is the raw stored string, and `modeRules` already falls
  back to the default mode's rules for a string config no longer knows.
- **Relaxed never ruins.** `advanceDecay(grid, K, { ruin })` caps decay at
  `ruined_at - 1` instead of `ruined_at`, so a neglected house bottoms out at
  *Failing* (the inspector label — not *Cracking*) and never reaches rubble, and
  water still mends it. A stalled house is dry, so it pays no tax and houses
  nobody; it still bills upkeep and still counts against order if unpatrolled.
  Relaxed towns are on neither leaderboard.
- **Ranks come from peak population, never current.** Hamlet 0 / Village 100 /
  Town 300 / City 600. Each placeable names its `rank`; `progression.js` is the
  pure rank/lock/fall logic and is node-tested (`tests/js/progression.test.mjs`).
  Callers must pass `max(peak, population)` and catalog *entries* (objects with
  `.rank`), not tool-name strings. Ranks gate **new placement only** and never
  remove a standing building. **The large size tier unlocks on peak too** — it
  used to compare live population, so a town that dipped below 600 lost it.
  Both gates are client-side; the server does not check rank (see `REPORT.md` §11
  item 4b).
- **The fall is final, and the server holds the lock.** In a mode with
  `can_fall`, the client counts empty days; at `fall.grace_days` (5) empty days
  with a peak of at least `fall.min_peak` (12) it posts `fallen: true`. The server
  re-validates (mode allows it, *clamped* population 0, peak at least 12) and
  silently ignores the flag otherwise — a 4xx would be fatal to the client. Once
  `towns.fallen_at` is set, every later save returns **423**, except a repeated
  `fallen: true`, which returns **200** and writes nothing (checked before the
  version check, so a lost reply on the fall save never surfaces as an error or a
  409). The client's saver stops only after the save carrying the fall
  *succeeds*, not right after `flush()`, which no-ops while an autosave is in
  flight. The empty-day counter is **not persisted**: reloading during the grace
  days postpones the fall. A town that is **already empty when opened** and could
  fall boots paused with a warning (`emptyAtBoot` in `progression.js`): at 1x the
  grace days last 300 seconds (ten when this was built, at 2 s a day).
- **`SaveCeilings` clamps; it never rejects — and that is the rule for any new
  save limit.** `save.js` treats every 4xx as fatal and stops autosaving, so a
  rejection on a bad estimate (a throttled tab, a clock skew, a top-speed
  fast-forward) would silently end an honest player's saves for the session.
  `App\Support\SaveCeilings` is pure maths (no DB, request or clock) and bounds
  `tick_count`, `treasury`, `population` and `peak_population` by what an honest
  client could have produced since the last save; the controller stores
  `min(posted, ceiling)` and logs `save clamped`. Only increases are limited, except that since
  batch 1 the price of what was built also comes off the treasury ceiling. The
  ceilings are deliberately upper bounds; nothing here is a replay of the sim.
- **Peak is posted, and clamped.** The client sends its in-memory
  `peak_population` with every autosave (otherwise a peak reached and lost inside
  one 15 s window is never recorded, and rank and the large tier can re-lock
  after a reload). The server examines it only when it is *above* the stored peak,
  because an honest client re-posts its peak after the town shrinks and clamping
  those would flood the log. "Cannot be inflated" is true only in the sense of the
  ceilings — a rate and a size bound, not proof.
- **Day length lives in config**: `tick.ms_per_day` (60000 since 2026-12-24; the
  save tests pin 2000 so they can post many days at once). `main.js` reads it from
  the boot payload; the server needs the same number for the tick ceiling.
- **Files to know:** `resources/js/game/progression.js` (new, pure),
  `app/Support/SaveCeilings.php` (new, pure), the migration
  `2026_12_22_120000_add_mode_and_fallen_at_to_towns_table`, and the new tests
  `ModeTest`, `PlayBootTest`, `SaveCeilingsTest` and `progression.test.mjs`.
  `PlayBootTest` pins the HUD hooks `main.js` binds to (rank strip, banner, fall
  card) — a missing one throws in the frame loop at the first rank-up.
- **Known gaps** (full list: `REPORT.md` §11 items 4b–4l; 4j, demolishing every house to
  dodge the fall, is an **owner decision**): a doctored payload can
  place above its rank; a second tab after a fall sees a generic "rejected
  (423)"; the rank-up banner names only the new rung's unlocks; an honest peak
  that the ceiling clamps can re-log `save clamped` on later saves.
- **Verified on the real machine (2026-12-23).** `php artisan test` **128 passed
  / 652 assertions** (`phpunit.xml` uses in-memory SQLite, so it needs no WAMP
  MySQL; the same numbers against a throwaway MySQL database), `npm test` all four
  scripts, `npm run build` clean, the migration run/rolled back/run on MySQL, and
  the whole `REPORT.md` §9 item 5 checklist driven in a browser. Two layout bugs
  found and fixed: the rank strip pushed the Ledger button off screen under
  ~1095 px (it now shrinks under 1100 px), and the fall card covered the ledger.
  The leaderboard
  now stamps FALLEN from `fallen_at`, not from population 0 (129 tests / 654).
  Still open for the owner: `REPORT.md` §11 item 4j.

## Batch 1: foundation (2026-12-23)

Branch `v1-batch-1-foundation`. Rules and figures are in `REPORT.md` §6, §7 and
§10; open items in §11 (4m–4q).

- **Homeless residents leave** (`tick.homeless_leave_share`), which closes 4j: a
  town with its houses demolished drains and can fall. The alert card says so, and
  a fallable town with people but no house opens paused. **The owner had not
  confirmed the rule when it was built.**
- **Building levels 1–3** for houses and souks (`config('sultanate.levels')`,
  `tiles.level`). One multiplier path, `Grid#multipliersOf`; go through
  `levelOf` / `upgradeCost` / `upgrade`, not `cell.level`.
- **`towns.state`** (JSON + `state_version`) through `App\Support\TownState`. A
  new key needs a schema entry with its owner (client/server).
- **The server diffs each autosave** (`App\Support\SaveSpend`): purchases come off
  the treasury ceiling, and illegal builds are logged but stored while
  `save_validation.enforce` is `false`. Read §11 item 4n before turning it on.
- `scripts/pacing.mjs` prints the rank-climb table; re-run it after tuning.
- Known older bug, not fixed: reloading a running town can stop its autosave
  (§11 item 4q).

## Batch 2: goals (2026-12-23)

Branch `v1-batch-2-goals`. Rules and figures are in `REPORT.md` §6 ("Population",
"Goals"), §7 and §10; open items in §11 (4r–4u).

- **The climb is paced by `config('sultanate.tick.arrivals')`**, a town-wide cap on
  newcomers that applies only above the peak. `tick()` takes `stats.peak`: pass it
  wherever the returned population is used, or losses and regrowth behave as for
  a town with no peak. Re-run `scripts/pacing.mjs` after any change to it.
- **Goals are config** (`config('sultanate.goals')`), judged by
  `App\Support\Goals` after each save. Progress comes only from the server (boot
  JSON and save reply); the client computes none.
- **Rewards are paid once by claim**: the client adds pending coins and records
  the id in one step (`resources/js/game/goals.js`), then sends `claimed`; the
  server retires the id in the same write as the treasury. Do not add coins to
  `towns.treasury` server-side: the next save overwrites them.
- **`goals_done` is never removed from.** A new goal is met retroactively by
  existing towns and paid, unless a migration baselines it (as
  `2026_12_23_120000_mark_goals_already_met` did for these).

## Batch 3: world (2026-12-23)

Branch `v1-batch-3-world`. Rules and figures are in `REPORT.md` §6 ("The map",
"Land", "River water"), §7 and §10; open items in §11 (4v–4z, 6).

- **A new town is a 50×50 map** with a river and hills, owning the middle 30×30;
  the rest is bought in 10×10 blocks (`config('sultanate.world')`). There is no
  size choice. `towns.map` NULL is an open grid (all buildable, nothing to buy):
  `Town::startFor` with a size makes one, and the hero and most tests use it.
- **Terrain is generated once, in PHP** (`App\Support\Terrain`) and stored. No
  second generator in JS. The tile type `water` is the *channel*; terrain is
  `.`, `r`, `h`.
- **Block rules are in two places**, `App\Support\Land` and `Grid#blockAt` /
  `buyable`: keep them in step. Placement goes through `Grid#isFree` (open ground
  and empty); "is something standing here" is `Grid#isOccupied`.
- **The server takes the price of land.** A save posts the treasury without the
  price of the one block waiting (`land.js`), the server subtracts it, and the
  reply says whether it was granted. Do not deduct it on the client before
  posting: that charges twice.
- **Moved towns have `world.origin`** (`grid.ox`/`oy`). Anything hashed from a
  cell's coordinates must subtract it.
- The river waters channels next to it as a well would; never a house directly.
- Roll back the move migration with `--step=1` only (§11 4z).
- `scripts/pacing.mjs` plays terrain seeds 1–3 (it needs `php` for the maps).
  `town_sizes`, `town_size_bounds` and `grid` are gone from config.

## Batch 4: supply (2026-12-23)

Branch `v1-batch-4-supply`. Rules and figures are in `REPORT.md` §6 ("Supply"),
§7 and §10; open items in §11 (4aa–4ae). Checked in a browser on 2026-12-23 on
throwaway towns; the one box left open is in §9 item 7.

- **A souk with no producer of its good joined by road collects half tax**
  (`tick.unsupplied_tax_share`). Four goods: dates, meat, wool, fish (new souk).
  Producers are `role => 'supply'` placeables; one feeds `feeds` (3) souks. The
  fishing dock `needs_river`: a river cell **the town owns** beside it
  (`Grid#refusalReason` and `Land::river`, keep them in step). Never pigs.
- **Derived in `Grid#recompute`** (`fed`, `feeding`, `isFed`), never stored or
  saved. Ask `Grid#canPlace` / `refusalReason`, not only `isFree`, before placing.
- **Old towns have a grace day**, `state.supply_from` (server-owned, set by
  migration). Pass it as `stats.supplyFrom` to `tick` and `previewUpgrade`
  (`today()` in `main.js`); it is deliberately not on `stats`.
- **The server does not check which souks are fed**; its ceilings assume full tax.
- Growth counts at most `tick.max_growth_goods` (3) goods, in `tick.js` and
  `SaveCeilings`.
- `scripts/pacing.mjs` buys date groves and fails on an unfed souk or a debt.
  Producers take 2–3% of a late town's net, so the late surplus still has no sink.

## Batch 6: Arabic and English (2026-12-24)

Branch `v1-batch-6-arabic-english`. See `REPORT.md` §6 "Languages"; open items
in §11 (6a–6d).

- **Every text a player can read exists in both languages.** Write the English in
  `__()` / `trans_choice()` (PHP) or `t()` (JS, `i18n.js`) and add the Arabic to
  `lang/ar.json` under that sentence. Config `label`, `desc` and goal `title`
  need an entry too. `WordsTest` enforces this, but only sees literal text.
- Word Arabic so it agrees with any number and either gender, or give the six
  plural forms (`|` separated; picked by `n`).
- Use `start`/`end` classes, never `left`/`right`. Wrap signed numbers and
  `a / b` or `x, y` pairs so they stay left to right.
- The game's `t()` needs `setWords` first: `main.js` calls it before any
  module-level sentence is built.
- A town has one city hall; `Grid#atLimit` greys the button.

## Batch 5: civic life (2026-12-23)

Branch `v1-batch-5-civic`. Rules and figures are in `REPORT.md` §6 ("Demands",
"The city hall and the tax setting"), §7 and §10; open items in §11 (5a–5f).
Checked in a browser on 2026-12-23 on throwaway towns; the boxes left open are in
§9 item 8.

- **Residents ask for services:** learning (school) from Village, health (hakim)
  from Town, faith (mosque) from City, by the peak. A building names what it
  answers with `meets`; `activeNeeds()` lists them and `Grid#demands` counts the
  served houses reached, empty ones included.
- **The only effect is on the arrivals cap**, from `tick.unmet_demand_floor`
  (0.5) to 1. Pass `stats.needs` and `stats.taxLevel` to `tick`; `today()` in
  `main.js` does, and neither goes into `stats`.
- **A city hall** (`hall`, `limit: 1`) holds the census and the tax setting
  (`tick.tax_levels`, 0.8 / 1 / 1.2). Read it through `taxSetting`: it is Normal
  without a hall. The setting is `state.tax_level`, client-owned, so **every save
  must post it** or the stored one is dropped.
- **Old towns have a grace**, `state.demands_from` (server-owned, set by
  migration).
- The server prices a layout with a hall at High tax and logs a second hall.
- School upkeep is 12, tuned by `scripts/pacing.mjs`, which now builds the civic
  buildings and also reports ignored demands and Low tax. On two of three maps
  its Low tax player goes broke (§11 5a). Demand buildings take 32–55% of a late
  town's net.

## Batch 7: research (2026-12-24)

Branch `v1-batch-7-research`. Rules in `REPORT.md` §6 ("Research"), figures in §7,
open items in §11 (7a–7i); design in
`docs/superpowers/specs/2026-12-24-v1-batch-7-research-design.md`.

- **Projects are config** (`config('sultanate.research')`). The server's rules are
  `App\Support\Research`; the client's are `research.js` (effects, the purchase)
  and `tree.js` (the panel, a string builder tested under node).
- **A new effect** goes in `effectsOf` and through an existing `Grid` / `tick`
  path. If it raises tax or capacity, add it to `Research::bonus` too, or the
  server cuts honest saves back.
- **A start is bought like land:** `research.fields()` adds the price back onto
  the posted treasury, after `purchase.fields()`. Keep that order.
- **State is server-owned** (`research_points`, `_done`, `_now`, `_ends`).
- Under 1100 px the Ledger and Research buttons stack, or the rank is crushed.

## Batch 8: events and day/night (2026-12-24)

Branch `v1-batch-8-events-day-night`. Rules in `REPORT.md` §6 ("Events and
day/night"), figures in §7, open items in §11 (8a–8k); design in
`docs/superpowers/specs/2026-12-24-v1-batch-8-events-day-night-design.md`.

- **A day is 60 seconds.**
- **Robbers and sandstorms** from Town rank, warned 3 days ahead. All of it is
  `events.js` (pure), from the town's id, so never use `Math.random` there.
  `main.js` calls `strike` between `advanceDecay` and `tick`.
- **A damaged house pays no tax** (`taxOf`, any `decay`).
- **A building protects** by naming it: `protects => 'robbers' | 'sandstorm'`,
  read through `Grid#shelter`.
- **State:** `events_from` (server) and `boarded_for` (client, post it every
  save). The server checks no strike.
- **Day and night** is `sky.js`, look only: one cycle per game day, from
  midnight, with a clock (ten-minute steps) in the top bar. The part of the day that has passed is
  kept by the browser, not the save. A primitive marked `lamp` in `buildings.js`
  glows after dark.
- `scripts/pacing.mjs [seed ...]` plays events; it takes one map per run, so
  three can run side by side.

## Batch 9: tutorial and launch (2026-12-24)

Branch `v1-batch-9-tutorial-launch`. Rules in `REPORT.md` §6 ("The tutorial town
and one city" to "Accounts and error reports"), open items in §11 (9a-9i); design
in `docs/superpowers/specs/2026-12-24-v1-batch-9-tutorial-launch-design.md`.

- **The practice town is a mode with `tutorial => true`.** Ask
  `Town::isTutorial()` / `tutorialModes()`, never the mode name. A new system
  must say what it does there (goals and events are off).
- **Steps are config** (`config('sultanate.tutorial.steps')`), judged by
  `tutorial.js`. A new `kind` is a new entry there.
- **One standing city per account** (`User::standingCity()`).
- **Taps go through `gesture.js`**; the game page is unplayable under 1000 px.
- `window.sultanateReport` logs browser faults via `/api/client-error`.
- **Putting it online:** `docs/deploy.md` and `scripts/deploy/`, not yet run on a
  real server.
