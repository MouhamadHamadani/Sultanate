# Batch 3 "World" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use checkbox syntax.

**Goal:** A 50×50 map per town with a river and hills, a 30×30 starting square, and land bought block by block.

**Architecture:** Terrain is generated once in PHP and stored in `towns.map` (JSON); the client receives it in the boot JSON as `world`. `grid_w`/`grid_h` are the map's size, and ownership is a list of 10×10 block ids. A town with `map = NULL` is an open grid (everything buildable, nothing to buy): that is what `Town::startFor` makes when a size is passed, and what the hero and most tests use.

**Tech Stack:** Laravel 13 / PHP 8.3, MySQL 8 (dev), SQLite in memory (tests), plain Three.js game page, node tests.

**Spec:** `docs/superpowers/roadmap/BATCH-3-PROMPT.md`. Read it first.

## Global Constraints

- Every game number lives in `config/sultanate.php`. No game number in JS or PHP classes.
- `game.blade.php` and `resources/js/game/*.js` are never Livewire. State crosses only by the boot JSON and `POST /api/towns/{town}/save`.
- `save.js` treats any 4xx as fatal: the server ignores or clamps bad input, never rejects it.
- The tile type `water` already means *channel*. Terrain is one character per cell: `.` buildable, `r` river, `h` hill.
- Values: map 50, block 10, start 3×3 blocks, price step 2,000 (n-th block bought costs 2,000×n), river width 2, river reach 9, at least 0.8 of the starting square buildable.
- Block id = `by * cols + bx`, with `cols = intdiv(grid_w, block)`. A new town owns `[6,7,8,11,12,13,16,17,18]`.
- Commit by explicit path, never `git add -A`. Never commit `composer.lock`, `package-lock.json` or `.claude/`. End each message with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`. No push, no merge.
- Never run `migrate`, `migrate:fresh` or a seeder against the dev database (tests use SQLite in memory). `public/hot` means the owner's dev server is running: leave it alone.
- Do not loosen a test or a limit to make it pass. Run `php artisan test` and `npm test` green before each commit.

## Review Focus

- A 2×2 or 3×3 building partly over unowned land, river or hill: refused as a whole (Task 3).
- `buy` holding junk (a string, nested arrays, negative or huge ids) or sent for an open-grid town: 200, nothing changes, never a 500 (Task 2).
- River and well feeding the same channel run: the result must not depend on which is processed first (Task 3).
- A second click or a repeated save after a purchase must not charge twice (Tasks 2 and 4).
- Migrating a 60×12 town: the map grows to 60 wide, every tile and building survives (Task 5).

---

### Task 1: Terrain and the new map on the server

**Files:**
- Create: `app/Support/Terrain.php`, `app/Support/Land.php`, `database/migrations/2026_12_23_130000_add_map_to_towns_table.php`, `tests/Feature/WorldTest.php`
- Modify: `config/sultanate.php`, `app/Models/Town.php`, `routes/web.php`, tests that depend on open ground

**Interfaces (produces):**
- `config('sultanate.world')`: `['map' => 50, 'block' => 10, 'start' => 3, 'price_step' => 2000, 'river_width' => 2, 'river_reach' => 9, 'hills' => ['count' => 12, 'min_radius' => 1, 'max_radius' => 3], 'min_buildable' => 0.8]` (LF file, comment each number like its neighbours)
- `Land::startSquare(int $w, int $h, int $block, int $start): array` → `[x0, y0, x1, y1]`, x1/y1 exclusive; first block column is `intdiv(intdiv($w, $block) - $start, 2)`
- `Land::startBlocks(int $w, int $h, int $block, int $start): array` → sorted block ids
- `Terrain::generate(array $world, int $seed, int $w, int $h, ?array $keepOut = null): string` → `w*h` characters, row-major. Pure: no facades, so `php -r` with `vendor/autoload.php` can call it. Uses `new \Random\Randomizer(new \Random\Engine\Mt19937($seed))`.
- `towns.map`: nullable JSON, cast `array`: `['seed', 'terrain', 'block', 'owned', 'bought']`
- `Town::startFor($user, $name, ?int $w = null, ?int $h = null, ?string $mode = null, ?int $seed = null)`: both sizes null → 50×50 with a map (random seed when none given); a size given → open grid, `map` null.
- Boot JSON key `world`: `null`, or `{terrain, block, owned, bought, priceStep, riverReach}`

**Generator rules.** The river runs the whole map parallel to one side, chosen at random among sides with room. Measure `v` from that map edge; the river covers `v-width+1 .. v`; `v` wanders by at most 1 per step along the river. With `d` = distance from the map edge to the starting square (new town) or to the `keepOut` rectangle: new town `v ∈ [d-1, d+width-1]`; with `keepOut` `v ∈ [max(width-1, d-3), d-1]`, and a side has room only when `d >= width`. So it never enters `keepOut` and never cuts the starting square. Then try `hills.count` round blobs at random centres: keep a blob only if it touches no river or `keepOut` cell and, for a new town, the starting square stays ≥ `min_buildable` buildable with its buildable cells 4-connected and every block of the map keeps at least one buildable cell.

- [ ] **Step 1: Write `tests/Feature/WorldTest.php`** with:
  - `test_every_seed_gives_a_usable_start`: seeds 1–200 on 50×50: length 2500; ≥ 0.8 of the 900 start cells are `.`; those cells are 4-connected; at least one of them is orthogonally next to an `r`; all 25 blocks have a `.`.
  - `test_terrain_is_deterministic`: same seed, same string; seeds 1 and 2 differ.
  - `test_nothing_lands_in_the_kept_rectangle`: `keepOut [10,10,40,40]`, seeds 1–50: no `r`/`h` inside, and an `r` exists outside.
  - `test_no_room_means_no_terrain`: `keepOut [0,0,50,50]` → 2500 dots.
  - `test_a_founded_town_owns_the_middle`: 50×50, 2500 tile rows, `owned === [6,7,8,11,12,13,16,17,18]`, `bought === 0`; a town founded with `24, 20` has `map === null`.
  - `test_the_game_page_boots_the_world`: `world` present with the six keys for a founded town, `null` for an open one.
- [ ] **Step 2:** Run `php artisan test --filter=WorldTest`. Expected: FAIL (class `Terrain` not found).
- [ ] **Step 3:** Implement config, migration, `Land`, `Terrain`, `Town::startFor`, the boot key.
- [ ] **Step 4:** Run the whole suite. Where an existing test breaks only because `startFor` now founds a world and the test builds on arbitrary cells, pass `24, 20` in that call. Replace `AuthTest`'s "startFor without a size gives the medium preset" test with one for the world. List every changed call in the report.
- [ ] **Step 5:** Commit: `feat: generate a map with a river and hills for new towns`.

---

### Task 2: Land ownership and buying on the server

**Files:**
- Modify: `app/Support/Land.php`, `app/Support/SaveSpend.php`, `app/Support/SaveCeilings.php`, `app/Http/Controllers/TownSaveController.php`
- Create: `tests/Feature/LandTest.php`

**Interfaces:**
- Consumes: `towns.map`, `config('sultanate.world.price_step')`.
- Produces: the save request may carry `buy: int[]` (every block bought this session, in order).
  - `Land::buy(?array $map, int $w, int $h, mixed $ids, int $step, int $available): array` → `[$map, int $paid]`. In order, accept an id that is an int, on the map, not owned, edge-adjacent to an owned block (including ones accepted earlier in the list), and whose price `step * (bought + 1)` fits in `available - paid`. Anything else is skipped. `null` map or a non-array `$ids` → unchanged, 0.
  - `Land::open(?array $map, int $w): ?\Closure` → `fn (int $x, int $y): bool` (terrain `.` and block owned), `null` for an open grid.
  - `SaveSpend::illegal(..., int $peak, ?\Closure $open = null)`: a `new` build with any footprint cell not open adds kind `land`. Standing buildings and level-only changes are not checked.
  - `SaveCeilings::clamp()` also returns `ceiling` (int, the treasury ceiling it applied).

**Controller flow.** `buy` is read with `$request->input('buy')`, unvalidated. Inside the locked transaction: run the existing `$limit($tiles)`; call `Land::buy($current->map, ..., $safe['ceiling'])`; lower `treasury` to `ceiling - paid` if above it (adding `treasury` to `clamped` once); check legality with `Land::open()` of the **new** map; when enforcement re-runs `$limit`, apply the same charge again. Write `map` in the same `update()` as the treasury, only when it changed. `Log::warning('save land ignored', ...)` when a posted id is still not owned afterwards. A save never removes ownership.

- [ ] **Step 1: Write `tests/Feature/LandTest.php`** (found a town, then `forceFill` its `map.terrain` to 2500 dots except where a test needs river or hill, and set `treasury`/`last_saved_at`):
  - buying block 1 with stored 3000, posting 1000 → owned includes 1, `bought` 1, treasury 1000, no `save clamped`
  - posting an unchanged 3000 with `buy:[1]` → treasury clamped to 1000
  - stored 100 → block ignored, treasury stays 100
  - block 0 alone (not adjacent) ignored; `[1, 0]` with stored 10000 posting 4000 → both, `bought` 2
  - the same `buy` on the next save charges nothing more; a save without `buy` keeps the block
  - `buy` of `'x'`, `[[]]`, `[-1, 999, '1']` → 200, map unchanged; an open-grid town ignores `buy`
  - a house on unowned land, on `r` and on `h` logs `save invalid`; with `save_validation.enforce` true it is not stored; a house on a block bought in the same save is legal
  - a 3×3 mosque with one cell over the boundary is `land`
- [ ] **Step 2:** `php artisan test --filter=LandTest`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Whole suite green.
- [ ] **Step 5:** Commit: `feat: buy land blocks through the autosave`.

---

### Task 3: Placement and river water in the grid

**Files:**
- Modify: `resources/js/game/grid.js`, `package.json` (add the test to `test`)
- Create: `tests/js/land.test.mjs`

**Interfaces (produces):** `new Grid({..., world = null})`, `world` as in the boot JSON.
- `grid.terrainAt(x, y)` → `'.' | 'r' | 'h'` (`'.'` without a world)
- `grid.blockAt(x, y)` → id; `grid.owns(x, y)` → bool; `grid.isOpen(x, y)` → in bounds, `.`, owned
- `grid.isFree(x, y)` now also needs `isOpen`
- `grid.isOccupied(x, y)` → a building stands on or covers the cell
- `grid.blockedReason(x, y)` → `null | 'river' | 'hill' | 'not your land'`
- `grid.buyable()` → sorted ids not owned and edge-adjacent to an owned one (`[]` without a world)
- `grid.landPrice()` → `priceStep * (bought + 1)`
- `grid.buy(id)` → false unless `id` is in `buyable()`; else adds it and increments `world.bought`. Money is the caller's.
- `grid.world.owned` is a `Set`

**Water.** A channel orthogonally next to an `r` cell is wet and starts with `riverReach - 1` further steps (as if the river were a well beside it). Flood by remaining steps, keeping the highest per cell and re-expanding when a better value arrives, so source order cannot matter. Houses are never watered by the river directly.

- [ ] **Step 1: Write `tests/js/land.test.mjs`** covering: place refused on river, hill, unowned, and for a 2×2 straddling the boundary; an open grid behaves as before; a channel next to the river waters an adjacent house with no well; with reach 9 the ninth channel from the bank is wet and the tenth dry; a house next to river only is dry; two wells / river and well on one run wet every cell within reach of either; `previewWater` shows a river-fed channel; `buy` refuses non-adjacent, accepts adjacent, price 2000 then 4000, and the bought land takes a building.
- [ ] **Step 2:** `node tests/js/land.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test` green.
- [ ] **Step 5:** Commit: `feat: land, terrain and river water in the grid`.

---

### Task 4: Draw the map and buy land in the game

**Files:**
- Modify: `resources/js/game/scene.js`, `resources/js/game/main.js`, `resources/views/game.blade.php`, `tests/Feature/PlayBootTest.php`

**Interfaces:**
- Consumes: Task 3's `Grid` methods; boot `world`; the save field `buy`.

**Scene.** River cells, hill cells and unowned land are one `InstancedMesh` each (river: flat blue; hills: low cones, height varied deterministically by cell; unowned: a dark translucent plane). `drawLand()` (called in the constructor and after a purchase) redraws the unowned shade, the grid lines over owned land only and the bright boundary around owned land; an open grid looks as before. Camera target and start offset come from the owned bounding box; `maxDistance`, pan clamp, fog and mountain ring stay derived from the map's `span`. `showLand(offers)` with `offers = [{id, price, affordable}]` outlines each block and floats its price (canvas sprite, rust when unaffordable); `showLand(null)` clears. The demolish ghost turns rust from `isOccupied`, not `!isFree`. The land tool shows no ghost. Hero scenes are unchanged.

**HUD.** `tool = 'land'` rides the same slot as demolish: a "Buy land" button in the build panel, rendered only when `$boot['world']`. Selecting it shows the offers (refresh them when the treasury crosses the price, not every tick); clicking a block opens a DOM card `data-hud="buy-land"` with the price, "Nothing is refunded", Buy and Cancel. Not buyable → status says why; unaffordable → `treasury short — this block costs N`. Buy re-checks (fallen, buyable, treasury), subtracts, `grid.buy`, remembers the id, redraws, then `saver.flush()`. Escape, right-click and switching tools close the card. The payload carries `...(bought.length && { buy: bought })`. A refused placement says `that is river` / `that is a hill` / `not your land` when a footprint cell is blocked, else the current messages. No native `confirm()`.

The card and labels must not cover Demolish, Upgrade, the alert card, the goals panel or the ledger at 1280×600 and 1100 px wide.

- [ ] **Step 1:** Extend `PlayBootTest`: a founded town's page has `data-tool="land"` and `data-hud="buy-land"`; an open town's page has no `data-tool="land"`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement the blade hooks, `main.js`, `scene.js`.
- [ ] **Step 4:** `php artisan test`, `npm test`, `npm run build` all green. (The controller drives the browser later.)
- [ ] **Step 5:** Commit: `feat: draw river, hills and unowned land, and buy land from the game`.

---

### Task 5: Move existing towns, drop the size picker

**Files:**
- Create: `database/migrations/2026_12_23_130100_move_towns_onto_maps.php`, `tests/Feature/WorldMigrationTest.php`
- Modify: `app/Support/Land.php`, `app/Livewire/TownDashboard.php`, `resources/views/livewire/town-dashboard.blade.php`, `database/seeders/DatabaseSeeder.php`, `tests/Feature/TownDashboardTest.php`, `tests/Feature/SeededTownTest.php`

**Interfaces:**
- Produces: `Land::touching(int $x0, int $y0, int $w, int $h, int $block, int $cols): array` → ids of blocks the rectangle touches.

**Migration `up()`** (per town with `map` null, each in a transaction): `W = max(50, ceil(w/10)*10)`, same for H; offset `ox = intdiv(W - w, 2)`, `oy` likewise; owned = `startBlocks ∪ touching(ox, oy, w, h)` sorted; `keepOut` = the owned blocks' bounding box in cells; terrain seed = town id. Shift tiles in two statements so the unique `(town_id, x, y)` never collides (`x + 100`, then `x - 100 + ox, y + oy`), insert the missing empty rows in chunks, set `grid_w`, `grid_h`, `map` (plus `'was' => [w, h, ox, oy]`) and bump `save_version`. **`down()`**: for each town with `map.was` and no non-empty tile outside the old rectangle, delete the rows outside it, shift back, restore the size, clear `map`, bump `save_version`; a town with buildings outside keeps its bigger grid so nothing is lost.

**Seeder:** founds with no size, offsets its layout by `intdiv(grid - 24|20, 2)`, and turns any `h` inside that 24×20 footprint into `.` before placing.

**Dashboard:** remove `sizePreset`, `customW`, `customH`, `resolveSize`, `selectSize` and the picker; one short line says every town gets a map with a river and land to buy. Keep `config('sultanate.town_sizes')` itself until Task 6 rewrites the pacing script.

- [ ] **Step 1: Write `WorldMigrationTest`** (run it with `(require database_path('migrations/...'))->up()`): a 24×20 town with a road, a house and a well ends at +(13,15) with the building row still attached, 2500 rows, the 9 starting blocks, no `r`/`h` inside cells 10–39, `save_version` +1; a 34×28 town owns 15 blocks; a 60×12 town becomes 60×50 and owns 18 with all tiles present; `down()` restores positions, size and `map = null`; `down()` leaves a town with a building outside the old rectangle unshrunk.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement; replace the preset/custom/bounds tests in `TownDashboardTest` with `test_founding_gives_a_world` (and name each removed test in the report); add to `SeededTownTest` that no seeded tile sits on terrain or unowned land.
- [ ] **Step 4:** Whole suite, `npm test`, `npm run build` green.
- [ ] **Step 5:** Commit: `feat: move existing towns onto maps and drop the size picker`.

---

### Task 6: Pacing, speed and docs

**Files:**
- Modify: `scripts/pacing.mjs`, `config/sultanate.php`, `REPORT.md`, `CLAUDE.md`, `docs/superpowers/roadmap/v1-roadmap.md`

- [ ] **Step 1:** Rewrite `pacing.mjs` to play on the starting square of maps for seeds 1, 2 and 3 (get terrain with `php -r` calling `Terrain::generate` through `vendor/autoload.php`). The scripted player skips plots whose road, channel run or house cell is not open. Keep the targets (100/300/600/1,000 on days 30/120/300/600, within 25%), the promises it asserts and the reward-share check. If a target is missed, report it; do not move a target.
- [ ] **Step 2:** `node scripts/pacing.mjs` passes. Then delete `town_sizes`, `town_size_bounds` and `grid` from config (grep for readers first). Suite green.
- [ ] **Step 3:** Measure a full map with a throwaway node script in the scratchpad (not committed): fill the whole 50×50 (all owned) with a few hundred buildings; time `tick()`, `advanceDecay()`, `place()`, `serialize()`, and report `JSON.stringify(serialize()).length`. Report the numbers; frame rate and server save time are measured by the controller.
- [ ] **Step 4:** Docs in the style of batch 2: `REPORT.md` §6 (world, land, river water), §7 (prices), §10 (decisions), §11 (open items); a "Batch 3" section in `CLAUDE.md`; the roadmap entry marked built.
- [ ] **Step 5:** Commit: `docs: record batch 3 and pace on generated maps`.
