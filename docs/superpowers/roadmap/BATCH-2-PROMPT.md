# Claude Code: Sultanate v1, Batch 2 "Goals"

You are Claude Code on Mouhamad's machine, in `C:\wamp64\www\BuildSyntax\Sultanate`
(Laravel + Livewire + MySQL on WAMP, plain Three.js game page). Batch 1 (homeless
leave, building levels, `towns.state`, spend accounting, shadow legality), the
reload autosave fix and the `npm run dev` fix are merged into `main`. This batch
gives the player something to aim for: goals, rewards and a panel that shows them.

**First read, in this order:** `CLAUDE.md`, `REPORT.md` (especially §6, §7, §9, §11
items 4m to 4q), `docs/superpowers/roadmap/v1-roadmap.md`, then the code you will
touch: `app/Support/TownState.php`, `app/Http/Controllers/TownSaveController.php`,
`app/Support/SaveCeilings.php`, `routes/web.php`, `resources/js/game/save.js` and
`main.js`. The roadmap's "Rules for every batch" bind this prompt. Where this prompt
and the code disagree, trust the code and say so.

Work on a new branch `v1-batch-2-goals` from `main`. **Do not merge. Do not push.**
If the superpowers skills are available, write a short plan with
`superpowers:writing-plans` and execute it with `superpowers:subagent-driven-development`;
otherwise go task by task, test first, one commit per task.

**Leave alone:** uncommitted changes to `composer.lock` and `package-lock.json`, if
there are any, are Mouhamad's. Never run `migrate:fresh` or a seeder on the dev
database. A `public/hot` file means Mouhamad's dev server is running: do not stop it.

## Task 0: slow the climb (tune before pricing rewards)

*Mouhamad approved these targets on 2026-12-23.*

Batch 1 measured every rank climb as too fast: the scripted player reaches 1,000
people on day 30, about a minute at 1x. Goal rewards priced on that would have to
be redone, so tune first. Targets for `node scripts/pacing.mjs` at 1x, each within
25%, on all three starting sizes:

| Population | 100 | 300 | 600 | 1,000 |
|---|---:|---:|---:|---:|
| Day | 30 | 120 | 300 | 600 |
| Minutes at 1x | 1 | 4 | 10 | 20 |

Balance numbers are delegated: pick the levers in `config/sultanate.php`, justify
them beside the constants, and do not ask. Keep these true: payback is the same on
every size tier and level payback is as `REPORT.md` §7 states it; the seeded town
stays viable (`SeededTownTest`, `EconomyTest`); an existing town that earns money
today still does; the server ceilings still never clamp honest play. Update the §7
tables with before and after.

## Task 1: the goals engine (server)

- `config('sultanate.goals')`: the only place goals live. Each has `id`, `chain`,
  `title`, `kind`, `target` and `reward` (`['coins' => n]`). Coins only in this
  batch; unlock rewards wait until there is something to unlock (research, batch 5).
  Titles stay in config so a later translation has one place to work.
- About 12 to 15 goals in three chains: **people** (peak population), **building**
  (houses standing, one of each souk), **upgrading** (first level 2, several level
  2, first level 3). Only kinds the server can read from stored facts: tiles,
  buildings, levels, clamped population and peak, `tick_count`, mode. Nothing that
  needs coverage the server does not compute.
- `app/Support/Goals.php`, pure and unit-tested: progress per goal from a layout and
  stats, which goals are newly complete, and which to show (the first unfinished
  goal of each chain, three at most).
- A completed goal stays completed. Demolishing and rebuilding never pays twice.
- Towns that existed before this batch mark already-met goals done **without**
  paying. New towns are paid for everything they reach, including before their
  first save.
- Both modes have the same goals and rewards. A fallen town earns nothing.

Things in the current code that will bite:
- `state` is only written when the request carries a `state` object. The server must
  write goal progress whether or not the client sends one.
- `merge` keeps server-owned keys from storage, so change the stored copy first.
  Goal progress and pending rewards are server-owned.
- `TownState::defaults()` is not applied at boot, and an empty nested map is stored
  and sent as `[]`. Read `REPORT.md` §11 item 4o, and add the HTTP test it asks
  for: a server-owned value survives a client's post.
- Judge goals on the layout as it is stored, after enforcement. While
  `save_validation.enforce` is off, an illegal build is stored and can count:
  record that in §11, do not flip the switch.

## Task 2: paying rewards exactly once

The client owns the treasury figure, and a reply can be lost: `resumeSave()` in
`save.js` discards the reply after a reload, a 409 carries no goals, and the network
can drop. So a reward must not depend on any single reply.

**Required:** every earned reward reaches the treasury once, through a lost reply, a
reload, a second tab and a retried request, and never twice.

Suggested design (use another if you can show it meets the line above):
- A completed goal puts its coins in a server-owned `pending` map in `state`.
- The boot JSON and the save reply both carry pending rewards and progress.
- The client adds a pending reward to its treasury once, marks the save dirty, and
  sends `claimed: [ids]` with that treasury. Like `state`, `claimed` is not
  validated into a 422: unknown or repeated ids are ignored.
- On that save the server raises the treasury ceiling by the coins of the ids that
  are still pending, then removes them from `pending`, inside the same transaction.

Tests (PHP feature, plus node for the client side in `tests/js/save.test.mjs` style):
claim once; claim again (no coins); claim an unknown id; a claim that conflicts
(409) is paid on the next load; the reply to the completing save is lost; a reload
mid-claim; an honest claim is not clamped; a forged claim does not raise the ceiling.

## Task 3: the goals panel

- Plain DOM in `game.blade.php`, never Livewire. It shows the next two or three goals
  with title, progress (`7 / 10`) and reward, and collapses like the build panel.
- **Progress comes from the server only** (boot JSON, then each save reply), so
  there is one implementation. Being up to one autosave behind is accepted.
- A short notice on completion, in the style of the rank-up banner, saying what was
  earned. Several completions at once show together.
- It must not cover Demolish, Upgrade, the alert card or the ledger. Check at
  1280x600 and at 1100 px wide; the top bar is already tight there.
- Pin its hooks in `PlayBootTest`, like the rank strip and fall card.

## Task 4: docs, verification, hand-checks

- `REPORT.md`: the retune with before and after, the goal list with total coins, how
  payment stays exactly-once, known gaps, what was checked by hand.
- `CLAUDE.md`: a short "Batch 2" section in the fast-start style.
- `v1-roadmap.md`: update if anything here changed the plan.
- Total reward coins must stay under 15% of what the scripted player earns in tax on
  the way to 1,000 people, so goals help the economy without replacing it. Pin it
  with a test or in the pacing script.

## Verification (this machine can run everything; do it)

Record real counts: `php artisan test`, `npm test`, `npm run build`,
`node scripts/pacing.mjs`, and `php artisan migrate` if you added a migration (then
rollback one step and migrate again). Before your first change the suite was 183
PHP tests and 900 assertions; say what it is at the end.

Then drive the game in a browser on throwaway towns, noting PASS / FAIL / COULD NOT
CHECK for each:
- a new town shows its first goals; building toward one moves the progress;
- completing a goal shows the notice and adds the coins once, and they are still
  there after a reload;
- reloading a running town right after a completion neither loses nor doubles it;
- an existing town is not paid for what it already had;
- a forged `claimed` from the browser console adds nothing;
- ordinary play at 1x and 8x writes **no** `save clamped` or `save invalid` line
  (filter `storage/logs/laravel.log` for `local.`; the test suite writes there too);
- relaxed and survival towns both show and pay goals;
- the panel fits at the two sizes above.

Seed a throwaway town with its game tab closed, or the open page saves over your
data. Test the dev server too (`npm run dev`) as well as the built bundle.

If anything fails, write a failing test first when a test can catch it, fix it
small, and rerun. Do not loosen a test or a limit to make it pass. If a check needs
a design change, stop and say so.

## Out of scope

Unlock rewards, research, daily or repeating goals, the tutorial town (batch 6
builds it on this engine), terrain and land, turning on `save_validation.enforce`,
a server-side sim.

## Final report (your last message)

1. Branch name and `git log --oneline main..HEAD`.
2. Table of checks: **run** (with the real numbers) versus **not run**.
3. **Rulings I made** without asking: each with what it costs if wrong.
4. **Deferred minors**: every minor issue you saw and did not fix.
5. Anything for Mouhamad to decide, including the pacing numbers you chose.
6. The exact merge commands for Mouhamad. Do not run them.
