# Batch 2 Goals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Slow the population climb, then add config-driven goals that pay coins exactly once and a panel that shows them.

**Architecture:** A town-wide cap on daily arrivals slows the climb without touching money. Goals are pure server code (`app/Support/Goals.php`); progress and unclaimed rewards live in `towns.state` as server-owned keys. The client adds a pending reward to its treasury once and posts `claimed: [ids]`; the server raises the treasury ceiling only for ids still pending and removes them in the same transaction.

**Tech Stack:** Laravel 13 / PHP 8.3, plain ES modules, node for JS tests, PHPUnit on in-memory SQLite.

**Spec:** `docs/superpowers/roadmap/BATCH-2-PROMPT.md`

## Global Constraints

- The game page is never a Livewire component. State crosses only through the boot JSON and `POST /api/towns/{town}/save`.
- Every game number lives in `config/sultanate.php` (LF line endings) and reaches the client through the boot JSON.
- `save.js` treats **any** 4xx as fatal: the save endpoint clamps or ignores, never rejects an honest-looking payload. `claimed` and `state` are never validation rules.
- Both modes (relaxed, survival) have the same goals and rewards. A fallen town earns nothing.
- `save_validation.enforce` stays `false`.
- Commit by explicit path, never `git add -A`. Never stage `composer.lock` or `package-lock.json`. Do not push or merge.
- Never run `migrate:fresh` or a seeder against the dev database. Do not start or stop dev servers.
- Commit messages end with: `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`

## Review Focus

- A reward claimed in the same save as a purchase: the save must not be clamped.
- `claimed` that is not an array, holds non-strings or unknown ids: 200, no coins, no 422.
- A town that falls on the save that completes a goal: nothing is awarded.
- A town whose `state_version` is newer than the code: state untouched, nothing paid.
- A mixed town (served and dry houses): the arrivals cap must never turn growth into decline.

---

### Task 1: Slow the climb

**Files:**
- Modify: `config/sultanate.php` (new `tick.arrivals`; comments that claim 1 person/day/house), `resources/js/game/tick.js`, `scripts/pacing.mjs`
- Test: `tests/js/grid-tick.test.mjs`, `tests/Feature/EconomyTest.php`

**Interfaces:**
- Produces: `config('sultanate.tick.arrivals')` = list of `[from_population, newcomers_per_10_days]`, ascending, first `from` 0. `arrivalsOn(day, population, table, bonus = 1): int` exported from `tick.js`.

**Decisions:** The cap limits only the net **rise** of a day, so declines are computed exactly as before and money is untouched (tax is per house). `bonus` is `pool / served`, so trade goods still speed arrivals. Spread fractions over days with `floor((day+1)*rate) - floor(day*rate)`, `rate = per10 * bonus / 10`, `day = stats.tick_count`. A `K` without `arrivals` behaves as before. Starting values to tune: `[[0, 29], [100, 19], [300, 15], [600, 12]]`.

- [ ] **Step 1: Failing node tests** — `arrivalsOn` sums to `per10` over any 10 consecutive days (bonus 1); picks the band by population; a large served town grows by exactly the cap; a town with more dry than served houses declines by the same amount with and without `arrivals`; bonus 1.45 raises the cap; no `arrivals` key leaves growth unchanged.
- [ ] **Step 2: Implement** `arrivalsOn` and the one extra bound where `tick()` already clamps a rise to `capacity`.
- [ ] **Step 3: PHP guard** in `EconomyTest`: the table starts at 0, ascends, and every rate is at least 10 (one person a day).
- [ ] **Step 4: Pacing script** — add targets `{100: 30, 300: 120, 600: 300, 1000: 600}` days and `assert` each reached day is within 25% on all three sizes. Tune `arrivals` until it passes. Record the before table (days 4 / 10-11 / 20-21 / 30-31) and the new output in your report.
- [ ] **Step 5: Justify** the numbers in a comment beside the constant and fix the now-false "1/day per house" wording in the `sizes` and `growth_bonus_per_category` comments.
- [ ] **Step 6:** `npm test`, `php artisan test`, `node scripts/pacing.mjs` all pass. Commit.

### Task 2: Goals engine (server)

**Files:**
- Create: `app/Support/Goals.php`, `database/migrations/2026_12_23_120000_mark_goals_already_met.php`, `tests/Feature/GoalsTest.php`
- Modify: `config/sultanate.php` (`goals`), `app/Support/TownState.php`, `app/Models/Town.php`, `app/Http/Controllers/TownSaveController.php`, `routes/web.php`, `database/seeders/DatabaseSeeder.php`, `scripts/pacing.mjs`
- Test: `tests/Feature/GoalsTest.php`, `TownStateTest.php`, `TownSaveTest.php`, `PlayBootTest.php`

**Interfaces (produced):**
- `config('sultanate.goals')`: list of `['id','chain','title','kind','target','reward' => ['coins' => n]]`; kind `level` also has `'level' => n`.

| id | chain | kind | target | coins |
|---|---|---|---:|---:|
| people_50 / 100 / 300 / 600 / 1000 | people | peak | 50 / 100 / 300 / 600 / 1000 | 100 / 150 / 300 / 600 / 1200 |
| homes_10, homes_25, souks_3, homes_50 (this order) | building | homes, homes, souk_goods, homes | 10, 25, 3, 50 | 100, 200, 300, 400 |
| level2_1, level2_5, level3_1, level3_5 | upgrading | level 2, 2, 3, 3 | 1, 5, 1, 5 | 200, 400, 500, 900 |

- `Goals::progress(array $tiles, int $peak): array` — id => raw count. `homes`: residential tiles with `decay < tick.ruined_at`. `souk_goods`: distinct `category` among standing souk buildings. `level`: buildings on placeables with `levels` at `level >= N` (a ruined house does not count).
- `Goals::baseline(array $state, array $tiles, int $peak): array` — adds met ids to `goals_done`, pays nothing.
- `Goals::award(array $state, array $tiles, int $peak): array` — newly met ids go to `goals_done` and `goals_pending[id] = coins`. A done id is never added again.
- `Goals::view(array $state, array $tiles, int $peak): array` — `['show' => [['id','chain','title','progress','target','reward'(int)]...], 'pending' => [['id','title','reward']...]]`; `show` is the first not-done goal of each chain, at most 3, `progress` capped at `target`.
- `TownState::schema()`: `goals_done` (`list`, server, `max_items` 100), `goals_pending` (`map`, server, `max_items` 100).
- `Town::layout(): Collection` — non-empty tiles keyed `"x:y"`, each `['x','y','type','connected_to_water','connected_to_road','decay','size','level','building']`; used by the save controller and the boot route instead of their own queries.
- Boot JSON key `goals` and save reply key `goals`, both `Goals::view(...)`.

**Decisions:** Goals are judged on the layout as stored (after enforcement) with the clamped `$storedPeak`. The controller writes `state` when the request carries one **or** goal state changed; the server copy is updated before `TownState::merge`. Nothing is evaluated on a fall, or when `state_version > TownState::VERSION`. The migration runs `baseline` for every existing town from its stored layout with `max(peak_population, population)`; its `down()` removes both keys. The seeder baselines the town it lays out. The existing test `test_a_save_without_state_leaves_the_stored_state_alone` founds a town whose payload now earns goals: give that test a town that earns none.

- [ ] **Step 1: Failing unit tests** for each kind, ordering/limit of `show`, capped progress, no second award after demolish and rebuild.
- [ ] **Step 2: Failing feature tests** — first save of a new town awards what it reaches; a save with no `state` still stores progress; a server-owned value survives a client posting its own `goals_done`/`goals_pending` (REPORT §11 4o); a fall save awards nothing; newer `state_version` untouched; migration baselines an existing town without paying and rolls back; boot and save reply carry `goals`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** In `pacing.mjs`, accumulate tax income to 1,000 people and `assert` the sum of all goal coins is under 15% of it, on each size.
- [ ] **Step 5:** `php artisan test`, `npm test`, `node scripts/pacing.mjs`. Commit.

### Task 3: Pay rewards exactly once

**Files:**
- Create: `resources/js/game/goals.js`, `tests/js/goals.test.mjs`
- Modify: `app/Support/Goals.php`, `app/Http/Controllers/TownSaveController.php`, `resources/js/game/save.js`, `resources/js/game/main.js`, `package.json` (only the `test` script line)
- Test: `tests/Feature/GoalsTest.php`, `tests/js/goals.test.mjs`

**Interfaces:**
- Consumes: Task 2's `Goals`, boot/reply `goals`.
- Produces: `Goals::claim(array $state, mixed $claimed): array{0: array, 1: int}` (new state, coins); `createClaims()` returning `{ take(pending): pending[] , ids(): string[] }`; `createSaver`'s `onStatus` success argument gains `reply` (the parsed response body).

**Decisions:** The controller claims **before** the ceiling and passes `spend - bonus` to `SaveCeilings::clamp`, so only the treasury ceiling moves. `take` returns the pending rewards this page has not yet added and remembers their ids; `ids()` returns all of them, and the payload sends `claimed` whenever non-empty (the server ignores ids no longer pending). At boot (not when fallen) and on every successful reply, `main.js` adds `take(goals.pending)` to `stats.treasury`, calls `saver.touch()`, repaints money-dependent UI (`paint`, `paintSizes`, `paintUpgrade`) and sets the status line.

- [ ] **Step 1: Failing feature tests** — claim once; claim again (no coins); unknown/non-array/non-string `claimed` (200, no coins); a claim that gets 409 leaves it pending; claim plus a purchase in one save is not clamped; a forged claim does not raise the ceiling.
- [ ] **Step 2: Failing node tests** driving the real `createSaver`/`resumeSave` with a fake server that keeps `pending` and `treasury`: reply to the completing save lost; reply to the claiming save lost; reload mid-claim; 409 then next load pays; second tab. In every case the server's final treasury holds the reward exactly once.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `php artisan test`, `npm test`, `npm run build`. Commit.

### Task 4: Goals panel

**Files:**
- Modify: `resources/views/game.blade.php`, `resources/js/game/main.js`
- Test: `tests/Feature/PlayBootTest.php`

**Interfaces:**
- Consumes: `boot.goals.show`, `reply.goals.show`, and the `take()` result from Task 3.

**Decisions:** Panel `data-hud="goals"` with `data-part="list"` and a `data-hud="collapse-goals"` button (same glyphs and behaviour as the build panel), `absolute bottom-12 left-[260px] w-60`, no z-index (ledger and takeover cover it). Each row: title, `progress / target`, `+reward` coins. Hidden when `show` is empty or the town has fallen. Notice `data-hud="goal-done"` (`role="status"`, `data-part="list"`): same style as the rank-up banner, one line per reward, "Title · +coins", hides after `RANKUP_MS`; put it and `rankup` in one top-centre flex column so they never overlap. Titles are inserted with `textContent`.

- [ ] **Step 1: Failing test** pinning the hooks above in `PlayBootTest`.
- [ ] **Step 2: Implement** `paintGoals(show)` and `announceGoals(rewards)`.
- [ ] **Step 3:** `php artisan test`, `npm test`, `npm run build`. Commit.

### Task 5: Docs and verification (controller)

`REPORT.md` (retune before/after, goal list and total, exactly-once, known gaps, hand checks), `CLAUDE.md` "Batch 2" section, roadmap if the plan changed; migrate / rollback / migrate; full suites; the prompt's browser checklist.
