# Batch 7: Research tech tree Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Schools and a library earn research points; points and coins buy projects in a four-branch tech tree that upgrade the town for good.

**Architecture:** The server owns research: it counts points, starts projects and finishes them inside the autosave (`App\Support\Research`, pure), and takes the price the way land is bought. The client applies finished projects as a small `effects` object on `Grid`, so tax, capacity, upkeep, reach and supply keep their one path each.

**Tech Stack:** Laravel 13 / PHP 8.3 (tests on in-memory SQLite), plain ES modules tested with node, Three.js game page, Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-12-24-v1-batch-7-research-design.md`

## Global Constraints

- Every number lives in `config/sultanate.php` (LF line endings, keep them) and reaches the client through the boot JSON.
- The game page is never a Livewire component. State crosses only through the boot JSON and `POST /api/towns/{town}/save`.
- The save endpoint clamps or ignores; it never answers 4xx for anything research-related.
- Every text a player can read exists in English and Arabic (`__()` / `t()`, `lang/ar.json`). `start`/`end` classes, never `left`/`right`.
- Relaxed and survival behave the same.
- Branch `v1-batch-7-research` from `main`. Commit by explicit path, never `git add -A`. Do not merge or push.
- Leave `composer.lock` and `package-lock.json` alone. Never `migrate:fresh` or seed the dev database. A `public/hot` file means the owner's Vite server is running: do not stop it.
- Trailer on every commit: `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`
- Each task ends with `php artisan test` and `npm test` green.

## Review Focus

1. A save reply sent before a project finished arrives after it: the upgrade must stay, and the notice must not show twice (Task 4).
2. A land block and a project waiting at once: the posted treasury adds back both prices, and the server takes the land first (Tasks 3, 4).
3. The server has fewer points than the screen's estimate and refuses: the coins come back and nothing else changes (Task 4).
4. A save from a page opened before this shipped (no `research` key, a `state` with only `tax_level`): stored research survives (Task 3).
5. Courtyard houses: residents above the old capacity are neither counted homeless nor cut back by the server (Tasks 3, 4).

---

### Task 1: The library building

**Files:**
- Modify: `config/sultanate.php` (`placeables`), `resources/js/game/buildings.js`, `resources/js/game/main.js` (the two "one city hall is enough" places), `lang/ar.json`
- Test: `tests/js/buildings.test.mjs`, `tests/Feature/ModeTest.php` (only if it lists placeables)

**Interfaces:**
- Produces: placeable `library` with `'tile' => 'service', 'building' => 'library', 'radius' => null, 'role' => 'civic', 'group' => 'services', 'rank' => 'town', 'faces' => true, 'limit' => 1, 'cost' => 1200, 'upkeep' => 30, 'points' => 3, 'glyph' => '▤', 'label' => 'Library', 'desc' => 'Opens the library projects'`. `school` gains `'points' => 1, 'points_cap' => 10`.

- [ ] **Step 1:** Add to `buildings.test.mjs` an assertion that `library` yields a non-empty descriptor list, as for `school`. Run `node tests/js/buildings.test.mjs`; expected FAIL.
- [ ] **Step 2:** Add the config rows (note `points` and `points_cap` in the placeables comment), `function library()` in `buildings.js` with its `BUILDERS` entry, and replace the hall-only limit message with a per-tool map: `{ city_hall: t('one city hall is enough'), library: t('one library is enough') }`.
- [ ] **Step 3:** Add the Arabic for `Library`, its `desc` and `one library is enough`.
- [ ] **Step 4:** `npm test && php artisan test`; expected all pass.
- [ ] **Step 5:** Commit `feat: a town may build one library`.

---

### Task 2: Research rules on the server

**Files:**
- Create: `app/Support/Research.php`, `tests/Feature/ResearchTest.php`
- Modify: `config/sultanate.php` (new `research` table), `app/Support/TownState.php` (`schema()`), `app/Support/Words.php` only if `catalog()` cannot take the table as is, `tests/Feature/WordsTest.php` (add `$config['research']` to the translated tables), `lang/ar.json`

**Interfaces:**
- Produces: `config('sultanate.research')`, keyed by id in this order, each `['branch' => 'water'|'trade'|'homes'|'services', 'building' => 'school'|'library', 'label', 'desc', 'points', 'coins', 'days', 'requires' => ?string, 'effect' => array]`:

| id | branch | building | requires | points | coins | days | effect |
|---|---|---|---|---:|---:|---:|---|
| `deep_wells` | water | school | — | 80 | 800 | 8 | `radius: well 3` |
| `sealed_channels` | water | school | `deep_wells` | 450 | 5000 | 20 | `upkeep: channel 0` |
| `qanats` | water | library | `sealed_channels` | 1000 | 20000 | 30 | `radius: well 3` |
| `market_scales` | trade | school | — | 40 | 500 | 5 | `tax: 0.1` |
| `pack_saddles` | trade | school | `market_scales` | 300 | 3000 | 15 | `feeds: 1` |
| `tax_registers` | trade | library | `pack_saddles` | 1200 | 30000 | 40 | `tax: 0.1` |
| `lime_plaster` | homes | school | — | 220 | 2000 | 12 | `upkeep: housing 0.5` |
| `caravan_news` | homes | school | `lime_plaster` | 600 | 8000 | 25 | `arrivals: 0.1` |
| `courtyard_houses` | homes | library | `caravan_news` | 750 | 15000 | 30 | `residents: 0.15` |
| `watch_beacons` | services | school | — | 150 | 1500 | 10 | `radius: watchtower 2` |
| `herb_gardens` | services | school | `watch_beacons` | 375 | 4000 | 18 | `radius: hakim 2` |
| `great_teachers` | services | library | `herb_gardens` | 1500 | 40000 | 45 | `radius: school 2, mosque 2` |

  `effect` shape: `['radius' => [tool => cells], 'upkeep' => [tool => factor], 'feeds' => int, 'tax' => float, 'residents' => float, 'arrivals' => float]`, each key optional. `label` and `desc` are the spec's project name and effect.
- Produces: TownState keys, all `'owner' => 'server'`: `research_points` (int, min 0), `research_done` (list, max_items 100), `research_now` (string, max_length 40), `research_ends` (int, min 0).
- Produces, in `App\Support\Research` (no database, request or clock):
  - `pointsPerDay(array $tiles): int` — per placeable with `points`, `min(count, points_cap ?? count) * points`; a tile is `['type' => ..., 'building' => ?string]`.
  - `advance(array $state, mixed $ask, int $days, array $tiles, int $tick, int $treasury): array{state: array, coins: int}` — in this order: add `days * pointsPerDay`; if `research_now` set and `research_ends <= $tick`, move it to `research_done`; then start `$ask` if allowed. Keys are only added when there is something to hold.
  - `bonus(array $ids): array{tax: float, residents: float}` — summed over known ids; anything else ignored.

- [ ] **Step 1: Write the failing tests**

```php
private const SCHOOL = ['type' => 'service', 'building' => 'school'];
private const LIBRARY = ['type' => 'service', 'building' => 'library'];

public function test_schools_count_up_to_ten_and_a_library_adds_three(): void
{
    $this->assertSame(10, Research::pointsPerDay(array_fill(0, 12, self::SCHOOL)));
    $this->assertSame(13, Research::pointsPerDay([...array_fill(0, 10, self::SCHOOL), self::LIBRARY]));
}

public function test_a_start_takes_points_and_coins_once(): void
{
    $r = Research::advance(['research_points' => 100], 'deep_wells', 0, [self::SCHOOL], 50, 1000);
    $this->assertSame(800, $r['coins']);
    $this->assertSame(['research_points' => 20, 'research_now' => 'deep_wells', 'research_ends' => 58], $r['state']);

    $again = Research::advance($r['state'], 'deep_wells', 0, [self::SCHOOL], 50, 1000);
    $this->assertSame(0, $again['coins']);
}

public function test_a_finished_project_frees_the_next_in_the_same_save(): void
{
    $state = ['research_points' => 500, 'research_now' => 'deep_wells', 'research_ends' => 58];
    $r = Research::advance($state, 'sealed_channels', 0, [self::SCHOOL], 58, 6000);
    $this->assertSame(5000, $r['coins']);
    $this->assertSame(['deep_wells'], $r['state']['research_done']);
    $this->assertSame('sealed_channels', $r['state']['research_now']);
    $this->assertSame(50, $r['state']['research_points']);
}

public function test_nothing_to_hold_adds_no_keys(): void
{
    $this->assertSame([], Research::advance([], null, 5, [], 10, 0)['state']);
}
```

  Plus `test_a_start_is_refused` with a data provider, each asserting `coins === 0` and no `research_now`: no school; 79 points; 799 coins; `sealed_channels` without `deep_wells`; `qanats` with its earlier projects but no library; `'junk'`; `['array']` as the ask. Plus `test_another_project_cannot_start_while_one_runs`, and `test_bonus_adds_tax_and_residents`: `bonus(['market_scales', 'tax_registers', 'courtyard_houses', 'junk'])` is `tax` 0.2 and `residents` 0.15 (delta 1e-9).

- [ ] **Step 2:** `php artisan test --filter=ResearchTest`; expected FAIL, class not found.
- [ ] **Step 3:** Add the config table, the schema keys, `Research`, and the Arabic for 12 labels and 12 descs (WordsTest).
- [ ] **Step 4:** `php artisan test`; expected all pass.
- [ ] **Step 5:** Commit `feat: research points and projects, the server's rules`.

---

### Task 3: Save, ceilings and boot

**Files:**
- Modify: `app/Http/Controllers/TownSaveController.php`, `app/Support/SaveCeilings.php`, `routes/web.php`
- Test: `tests/Feature/TownSaveTest.php`, `tests/Feature/SaveCeilingsTest.php`, `tests/Feature/PlayBootTest.php`

**Interfaces:**
- Consumes: `Research::advance`, `Research::bonus`.
- Produces: `SaveCeilings::clamp(..., array $added = [], array $bonus = [])`; `maxDailyTax(array $tiles, float $tax = 0)` and `capacity(array $tiles, float $residents = 0)`, each multiplying the level figure by `1 + bonus`, inside the brackets, as the client does.
- Produces: the save accepts `research: <id>` (read with `$request->input`, unvalidated, like `buy`) and replies `research: {points, done, now, ends, at, asked}`, where `at` is the stored `tick_count` and `asked` the id posted or null.
- Produces: boot JSON `research` = `Words::catalog(config('sultanate.research'))`.

- [ ] **Step 1: Write the failing tests**
  - `SaveCeilingsTest::test_finished_research_raises_the_tax_and_room_ceilings`: ten small homes; `maxDailyTax($tiles, 0.2)` is `120` against `100`; `capacity($tiles, 0.15)` is `140` against `120`.
  - `TownSaveTest::test_a_save_can_start_a_project`: a town with a stored school tile and `research_points` 100; post `research: 'deep_wells'` with the treasury unchanged at 3000 → stored treasury 2200; reply `research.now` `deep_wells`, `research.points` 20 plus the days accrued, `research.asked` `deep_wells`.
  - `test_a_block_and_a_project_in_one_save_are_both_paid`: the land is taken first; with coins for the block only, the project is refused and the block granted.
  - `test_a_save_without_research_keeps_it`: stored `research_done: ['deep_wells']`; post `state: {tax_level: 'high'}` and no `research` → still stored.
  - `test_research_bonuses_are_not_clamped`: stored `research_done: ['market_scales', 'courtyard_houses']`, a treasury and population earned with them → no `save clamped` log.
  - `PlayBootTest`: `$boot['research']['deep_wells']['points']` is 80.
- [ ] **Step 2:** Run them; expected FAIL.
- [ ] **Step 3:** In the controller: compute `$bonus` once from `$before`'s `research_done` plus `research_now` and pass it to both `clamp` calls; after the land purchase and the illegal-build block, and only when not `$newer`, call `Research::advance` on `$kept` with `max(0, $safe['tick_count'] - $current->tick_count)` days, the posted tiles and `$safe['treasury']`; take `coins` off `$safe['treasury']` and carry `state` on as `$kept`. Add the reply key and the boot key.
- [ ] **Step 4:** `php artisan test`; expected all pass.
- [ ] **Step 5:** Commit `feat: the autosave runs research`.

---

### Task 4: Research rules on the client

**Files:**
- Create: `resources/js/game/research.js`, `tests/js/research.test.mjs`
- Modify: `resources/js/game/grid.js`, `resources/js/game/tick.js` (arrivals only), `package.json` (`test` script)

**Interfaces:**
- Consumes: boot `research`, `state.research_*`, the save reply's `research`.
- Produces, in `research.js` (no DOM):
  - `effectsOf(projects, done) → {radius: {}, upkeep: {}, feeds: 0, tax: 0, residents: 0, arrivals: 0}` — `radius`, `feeds`, `tax`, `residents`, `arrivals` add; `upkeep` factors multiply.
  - `pointsPerDay(grid) → number`, the same rule as PHP.
  - `blocker(id, projects, view, {treasury, standing}) → 'done'|'running'|'busy'|'requires'|'building'|'points'|'coins'|null`; `standing` is a `Set` of building types.
  - `createResearch(state, tickCount)` returning `{ view(tick, rate) → {points, done, now, ends}, waiting(), start(town, id, coins) → bool, fields(town), settle(town, reply, tick) → null | {id, result: 'granted'|'refused'}, advance(tick) → id|null }`.
    `view.points` is the server's points plus `max(0, tick - at) * rate`. `fields` is `{}` or `{treasury: town.treasury + price, research: id}`. `settle` always takes the server's points and ends, keeps every id already done (union), and ignores a `now` that is already done.
- Produces: `new Grid({..., effects})` (default: none) and `grid.setEffects(effects)`, which recomputes. `multipliersOf` carries `tax` and `residents` (on `households`); `upkeepAt`/`upkeepOf` the upkeep factor; `_sources` adds the tool's radius cells; `_supply` and `supplyRow` use `feeds + effects.feeds`; `tick` multiplies the arrivals factor by `1 + effects.arrivals`.

- [ ] **Step 1: Write the failing tests** in `research.test.mjs`, with the config rows written inline as the other JS tests do:
  - `effectsOf` of `deep_wells` + `qanats` gives `radius.well === 6`; of `market_scales` + `tax_registers` gives `tax` 0.2.
  - A grid with each effect: a well's source radius 12; `upkeepOf('housing') === 1`, `upkeepOf('channel') === 0`; a producer feeds a fourth souk; `taxOf` a small watered home is 11; `residentsOf` it is 14; `tick` with `arrivals: 0.1` brings 11 people over ten days where 10 came.
  - Twelve residents-bonus homes holding 168 people raise no `homelessAlert`.
  - `view`: stored 10 points at tick 100, rate 3 → 25 at tick 105.
  - `start` sets the coins aside; with a `createPurchase` reservation also waiting, applying both `fields` in turn posts the treasury with both prices back.
  - `settle` refused: `asked === id`, `now` null → coins returned.
  - A project finished by `advance`, then a stale reply still naming it `now` → still done, and the next `advance` returns null.
- [ ] **Step 2:** `node tests/js/research.test.mjs`; expected FAIL.
- [ ] **Step 3:** Implement, and add the file to `npm test`.
- [ ] **Step 4:** `npm test`; expected all pass, the older scripts unchanged.
- [ ] **Step 5:** Commit `feat: finished projects change the town`.

---

### Task 5: The tree on screen

**Files:**
- Modify: `resources/views/game.blade.php`, `resources/js/game/main.js`, `lang/ar.json`, `resources/css/app.css` only if a connector line cannot be done with utilities
- Test: `tests/Feature/PlayBootTest.php`

**Interfaces:**
- Consumes: everything Task 4 produces.
- Produces hooks: `data-hud="research-toggle"` (top bar, beside Ledger), `data-hud="research"` (panel, the ledger's wrapper and card classes, wide enough for four columns at 1024 px), `data-hud="research-done"` (notice, styled as `goal-done`), and `data-part="upkeep"` on each build button's upkeep line.

- [ ] **Step 1:** Add the four hooks to `PlayBootTest`'s HUD list. Run it; expected FAIL.
- [ ] **Step 2:** Markup, then `main.js`: build the grid with `effectsOf(boot.research, state.research_done ?? [])`; add `research.fields` to the save body after `purchase.fields`; `settle` in `onStatus` (on `refused`, a status line); call `advance` in the frame loop after the day is counted.
- [ ] **Step 3:** When a project finishes: `grid.setEffects`, `scene.rebuild()`, `refreshAfterEdit()`, repaint the build buttons' upkeep, the inspector, an open ledger, and show the notice.
- [ ] **Step 4:** The panel: a head with points and points a day; four columns headed Water, Trade, Homes, Services; three boxes each, joined by a line, with a "Library" divider above the bottom row. A box shows name, points, coins and one of done / open / days left / locked. Choosing a box shows its effect, days, and Start or the `blocker` sentence. Start ignores a second click of a double click, sets the coins aside, `touch()`es and `flush()`es. Repaint an open panel each day, keeping the chosen box. The top-bar button shows days left while one runs. Escape and opening the ledger close it; it closes the ledger.
- [ ] **Step 5:** Arabic for every new sentence; `npm test && php artisan test && npm run build`; expected all pass.
- [ ] **Step 6:** Commit `feat: the tech tree screen`.

---

### Task 6: Front page, pacing, notes, browser check

**Files:**
- Modify: `resources/views/landing.blade.php`, `lang/ar.json`, `scripts/pacing.mjs`, `REPORT.md`, `CLAUDE.md`, `docs/superpowers/roadmap/v1-roadmap.md`

- [ ] **Step 1:** The front page line becomes `One town, one tech tree, forty seasons of the choices you made.`, with its Arabic.
- [ ] **Step 2:** `pacing.mjs` prints when each project would finish for the scripted player: record schools and treasury each day; from them accrue points (schools up to 10, plus 3 once a library is bought at 300 people for 1,200) and take the projects cheapest first; after the run ends, carry on with its last figures to day 900. Assert the twelfth finishes between day 500 and 900. Run `node scripts/pacing.mjs`; expected PASS, milestone days unchanged.
- [ ] **Step 3:** Play it on a throwaway town (never the dev town) at 1024 and 1280 px, in both languages: earn points, start a project, reload while it runs, watch it finish, check the figure it changes, build the library, start a library project. Check `storage/logs/laravel.log` gained no `save clamped` or `save invalid` line.
- [ ] **Step 4:** `REPORT.md` (§6 "Research", §9 checklist with what was and was not checked, §10 decisions, §11 gaps), `CLAUDE.md` "Batch 7", and the roadmap's batch 7 with what was settled.
- [ ] **Step 5:** `php artisan test && npm test && npm run build`; expected all pass.
- [ ] **Step 6:** Commit `docs: research batch`.
