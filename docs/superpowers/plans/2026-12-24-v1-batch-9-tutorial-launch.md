# v1 batch 9: tutorial town and launch, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A skippable tutorial town, touch play, password reset, error reporting and a deployable server setup.

**Architecture:** The tutorial is a third town mode played by the existing game; its steps are judged in the browser from the live grid. Launch work is small Laravel pieces plus shell scripts and a guide.

**Tech Stack:** Laravel 13, Livewire 4, plain Three.js, node test scripts, PHPUnit on in-memory SQLite.

**Spec:** `docs/superpowers/specs/2026-12-24-v1-batch-9-tutorial-launch-design.md`

## Global Constraints

- The game page is never a Livewire component. `config/sultanate.php` holds every game number and stays LF.
- Every player-visible text is `__()` or `t()` with Arabic in `lang/ar.json`; `WordsTest` must pass.
- The save endpoint never answers 4xx for a new reason.
- No new npm or composer dependency. No migration, column or `state` key.
- Commit by explicit path. No merge, no push.

## Review Focus

- Reload in the middle of the tutorial: ticks come back from the saved layout.
- An account with a fallen city, or several old cities: may found / keeps them all, founding blocked.
- Two-finger pan or pinch on a tablet: never places.
- Reset request for an unknown email: same answer as a known one.
- Huge or odd client-error payload: trimmed, never a 500.

---

### Task 1: tutorial mode, founding, dashboard

**Files:** `config/sultanate.php`, `app/Models/Town.php`, `app/Models/User.php`, `app/Livewire/TownDashboard.php`, `resources/views/livewire/town-dashboard.blade.php`, `routes/web.php`, `app/Http/Controllers/TownSaveController.php`, `tests/Feature/TutorialTest.php`, `tests/Feature/WordsTest.php`, `lang/ar.json`

**Produces:**
- `config('sultanate.modes.tutorial')` = `label 'Tutorial'`, `ruin/can_fall/ranked false`, `tutorial true`.
- `config('sultanate.tutorial')` = `size 14`, `treasury 6000`, `buildings [road, housing, channel, well, souk_dates, date_grove, watchtower]`, `steps [{id,title,hint,kind,target}]` with ids `road, well, channel, homes, souk, supply, watch` and kinds `roads(3), wells(1), channels(3), homes(2), taxed(1), fed(1), watched(2)`, titles and hints from the spec.
- `Town::isTutorial(): bool`, `Town::startTutorial(User $user): Town` (reopens or makes), `User::standingCity(): ?Town`.
- Boot key `tutorial`: null, or `{buildings, steps}` with translated `title`/`hint`.

- [ ] Write `TutorialTest`: start makes a 14×14 town with `map` null, 6000 coins, mode `tutorial`; start twice keeps one; `found()` with `mode=tutorial` errors; `found()` with a standing city errors and adds no town; fallen city or tutorial town does not block; save of a tutorial town with 50+ people stores no `goals_done`, `goals_pending` or `events_from`; boot has `tutorial.steps` (7) and `goals.show` empty; neither leaderboard lists it. Run, expect FAIL.
- [ ] Implement. `found()` validates mode against non-tutorial modes; the dashboard shows the practice card, hides the form when `standingCity()` and says why.
- [ ] `php artisan test` passes (add step `title`/`hint` to `WordsTest::used()`).
- [ ] Commit `feat: a tutorial mode and one city per account`.

### Task 2: tutorial steps in the game

**Files:** create `resources/js/game/tutorial.js`, `tests/js/tutorial.test.mjs`; modify `resources/js/game/main.js`, `resources/views/game.blade.php`, `package.json`, `lang/ar.json`

**Produces:** `tutorialProgress(grid, steps, ruinedAt = Infinity): Array<{id, title, hint, done}>`.

- [ ] Write the node test: empty grid all `done:false`; build the seven things one by one and assert each step turns true in turn, with a dry channel not counting; demolishing the well unticks `well`. Run, expect FAIL.
- [ ] Implement; add the script to `npm test`.
- [ ] In `main.js` when `boot.tutorial`: goals panel paints the steps (tick, first open one's hint, "Skip tutorial" link); repaint after every edit and day; only listed build buttons plus demolish show; size row, rank strip, research button hidden; no demands, no rank-up banner; a `tutorial-done` card with **Found your city** and **Keep practising**.
- [ ] `npm test` and `php artisan test` pass. Commit `feat: the tutorial steps and the city-ready card`.

### Task 3: touch and narrow screens

**Files:** create `resources/js/game/gesture.js`, `tests/js/gesture.test.mjs`; modify `resources/js/game/scene.js`, `resources/js/game/main.js`, `resources/views/game.blade.php`, `package.json`, `lang/ar.json`

**Produces:** `createTap(): {down(id, x, y, type), up(id, x, y): boolean, cancel(id?)}`; slack 6 px mouse, 12 px touch (manhattan); any second pointer spoils the whole gesture until all are up.

- [ ] Write the node test for click, drag, touch drift, two fingers in both release orders, cancel. Run, expect FAIL.
- [ ] Implement; `scene.js` sets the pointer and hover from the up event before `onPick`; handles `pointercancel`.
- [ ] Under 1000 px: overlay with a dashboard link, and the clock pauses.
- [ ] `npm test` passes. Commit `feat: play by touch, and say when the screen is too narrow`.

### Task 4: password reset and rate limits

**Files:** create `app/Livewire/Auth/ForgotPassword.php`, `ResetPassword.php`, their views, `resources/views/mail/reset.blade.php`, `tests/Feature/PasswordResetTest.php`; modify `routes/web.php`, `app/Providers/AppServiceProvider.php`, `app/Livewire/Auth/Register.php`, `resources/views/livewire/auth/login.blade.php`, `lang/ar.json`

**Produces:** guest routes `password.request` `/forgot-password`, `password.reset` `/reset-password/{token}`.

- [ ] Write tests: link sent to a known address; the same message and no mail for an unknown one; the token sets a new password and signs in nothing; a bad token errors; 6th request or registration in a minute is refused. Run, expect FAIL.
- [ ] Implement with the `Password` broker; `ResetPassword::toMailUsing` uses our own blade so both languages are covered.
- [ ] `php artisan test` passes. Commit `feat: forgot password, and rate limits on registration`.

### Task 5: error reporting and the Low tax warning

**Files:** create `app/Http/Controllers/ClientErrorController.php`, `tests/Feature/ClientErrorTest.php`; modify `routes/web.php`, `config/logging.php`, `resources/views/game.blade.php`, `resources/js/game/main.js`, `resources/js/game/tick.js`, `tests/js/civic.test.mjs`, `lang/ar.json`

**Produces:** `POST /api/client-error` (auth, `throttle:10,1`, fields `message`, `where`, `town`; 204; `Log::error('client error', …)`); `window.sultanateReport(message, where)`; `lowTaxLoss(grid, stats, K): number`.

- [ ] Tests: logged and trimmed (500/300 chars); arrays do not 500; guest refused; `lowTaxLoss` is 0 for a paying town and the upkeep gap for a losing one. Run, expect FAIL.
- [ ] Implement: inline script in the game page, before the module, capture-phase `error` and `unhandledrejection`, 5 a page; a fatal save reports too; slack channel level `env('LOG_SLACK_LEVEL', 'error')`; the warning line under the tax buttons.
- [ ] Tests pass. Commit `feat: report errors to the log, and warn before Low tax loses money`.

### Task 6: deploy

**Files:** create `docs/deploy.md`, `scripts/deploy/setup.sh`, `update.sh`, `backup.sh`, `.env.production.example`; modify `database/seeders/DatabaseSeeder.php`, `tests/Feature/TownSaveTest.php`, `.gitattributes`

- [ ] Test: the seeder throws in production. Implement.
- [ ] Fix `test_a_save_without_state_leaves_the_stored_state_alone` to compare decoded JSON; run the suite on a throwaway MySQL database, then drop that database only.
- [ ] Write scripts and guide as the spec's Hosting section lists; `bash -n` each; `*.sh` stays LF.
- [ ] Commit `feat: deploy scripts and guide`.

### Task 7: browser checks

- [ ] Worktree server, throwaway SQLite: register, tutorial end to end by clicking the map, both languages, found a city, reset password from the logged mail, simulated touch, narrow overlay, a forced client error in the log, Low tax warning. Fix what is found.

### Task 8: docs

- [ ] `REPORT.md` (§6, §7 none, §9 checks, §10, §11), `CLAUDE.md` batch 9 section, roadmap. Commit `docs: batch 9`.
