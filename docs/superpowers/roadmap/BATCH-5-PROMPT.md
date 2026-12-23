# Claude Code: Sultanate v1, Batch 5 "Civic life"

You are Claude Code on Mouhamad's machine, in `C:\wamp64\www\BuildSyntax\Sultanate`
(Laravel + Livewire + MySQL on WAMP, plain Three.js game page). Batches 1 to 4 are
merged into `main`. This batch gives a grown town wants of its own: residents ask
for services, and a town that ignores them grows slower. It is there so the player
keeps building after the houses and souks work, and it gives the late-game coins
more to go on.

**First read, in this order:** `CLAUDE.md`, `REPORT.md` (especially §6, §7, §9,
§11), `docs/superpowers/roadmap/v1-roadmap.md`, then the code you will touch:
`config/sultanate.php`, `resources/js/game/grid.js`, `tick.js`, `progression.js`,
`buildings.js`, `thumbnails.js`, `main.js`, `resources/views/game.blade.php`,
`routes/web.php`, `app/Support/SaveSpend.php`, `SaveCeilings.php`,
`TownState.php`, `scripts/pacing.mjs`. The roadmap's "Rules for every batch" bind
this prompt. Where this prompt and the code disagree, trust the code and say so.

Work on a new branch `v1-batch-5-civic` from `main`, and commit this file and the
roadmap change first. **Do not merge. Do not push.** Write a short plan with
`superpowers:writing-plans` and execute it with
`superpowers:subagent-driven-development` if they are available; otherwise go task
by task, test first, one commit per task.

**Leave alone:** uncommitted changes to `composer.lock` and `package-lock.json`, if
there are any, are Mouhamad's. Never run `migrate:fresh` or a seeder on the dev
database. A `public/hot` file means Mouhamad's dev server is running: do not stop it.

## The design

*Mouhamad approved this on 2026-12-23.*

- **Residents ask for services as the town grows:**

  | From rank | They ask for | Building |
  |---|---|---|
  | Village (100) | learning | School (new) |
  | Town (300) | health | Hakim's house |
  | City (600) | faith | Friday mosque |

- **An ignored demand slows new arrivals**, down to half speed when no house is
  reached. Nobody leaves and no money is lost.
- **A demands panel** shows the gap, for example "School: 34 of 80 houses not
  reached".
- **A city hall**, one per town, holds the census and a tax setting. Low tax brings
  less money and faster growth; high tax the reverse.
- **Safety stays the Order number** that the watchtower already serves. There is no
  separate police or clinic building.
- **The library waits for batch 6**, where research gives it a job.
- **Existing towns** get 100 days before demands count.
- **Both modes** behave the same.

### How it is built

Chosen: **each demand is one building's reach, and the only effect is on the
town-wide arrivals cap** (`tick.arrivals`). Rejected: less tax on unreached houses
(late money is plentiful, so it would not be felt, and souks already work that
way); a bonus with no penalty (nothing would have to be built); a happiness score
(a second Order number to explain and balance).

## Calls I made (Mouhamad can overturn any of them)

- A demand starts when the town's **peak** reaches the rank, like the unlocks, and
  never stops again.
- The arrivals cap is multiplied by `0.5 + 0.5 × share`, where `share` is the
  average, over the active demands, of the share of served houses that demand
  reaches. It touches only what the cap touches: growth above the town's peak.
- The school has sizes, like the hakim and the mosque, and no levels. It does not
  count toward Order. The hakim and the mosque keep counting toward Order as now.
- The demands panel shows **without** a city hall. The city hall is for the census
  (people, room, free places, houses) and the tax setting.
- Tax settings: Low is tax ×0.75 and arrivals ×1.25; High is tax ×1.25 and
  arrivals ×0.75. It can be changed at any time. Without a city hall standing, the
  town is at Normal.
- A town whose houses are full loses nothing by setting High, because there are no
  arrivals to slow. Accepted: it rewards attention, and building room ends it.
- No new goals: an existing town would be paid for them at once.
- Existing towns are told by a notice with the days left. They do **not** open
  paused: nothing is lost by playing on.
- Starting figures, to be tuned by `pacing.mjs`, all in `config/sultanate.php`:
  school cost 400, upkeep 18 a day, reach 7; city hall cost 600, upkeep 20 a day,
  one cell, unlocks at Village; worst demand factor 0.5; grace 100 days.

## Task 1: demands in the grid and the tick (client, pure)

- The school and the city hall join the placeables. The school, the hakim and the
  mosque name the demand they meet in config; nothing reads a building's name.
- `Grid` answers, per demand, which houses are reached. Derived, never stored.
- `tick` applies the factor to the arrivals cap. It takes the peak it already takes.
- A second city hall is refused, with a message.
- All node-tested: no demand below Village, each demand at its rank, partial reach,
  two demands averaged, factor 1 when all are met and 0.5 when none are, regrowth
  below the peak untouched, a demolished service counting again at once.

## Task 2: the tax setting

- Stored as a client-owned `state` key. An unknown value reads as Normal.
- One place applies the multipliers, so the tick, the inspector, the upgrade
  preview and the ledger print the same figures.

## Task 3: server

- The school and the city hall go through the existing legality and cost checks. A
  second city hall is logged `save invalid`; `enforce` stays `false`.
- The treasury ceiling allows for High tax, so an honest town is never clamped.
  Check that the population ceiling needs no change.
- Nothing new is refused: `save.js` treats any 4xx as fatal.
- The grace: a server-owned `state` value set by a migration for existing towns
  only, the same way `supply_from` is.

## Task 4: what the player sees

- Placeholder box shapes for the school and the city hall.
- The demands panel: one line per active demand with the houses not reached, and
  how much arrivals are slowed. Nothing to show below Village.
- City hall inspector: the census and the three tax settings.
- A house inspector says which demands it is missing.
- The grace notice. It and the supply notice may both be up; they must not overlap.
- Plain DOM, never Livewire. Check at 1280×600 and 1100 px wide, with the alert
  card up as well.

## Task 5: pacing and docs

- `scripts/pacing.mjs` builds the city hall and meets each demand, on map seeds 1
  to 3, keeps days 30 / 120 / 300 / 600 for 100 / 300 / 600 / 1,000 people within
  25%, and never goes into debt.
- It also reports the same days for a player who ignores every demand, and what Low
  tax changes.
- Say how much of the late surplus the new upkeep takes.
- `REPORT.md`, `CLAUDE.md` and `v1-roadmap.md` in the style of batch 4.

## Verification (this machine can run everything; do it)

Record real counts: `php artisan test`, `npm test`, `npm run build`,
`node scripts/pacing.mjs`, and `php artisan migrate` (dump the dev database first,
then rollback one step and migrate again). Before your first change the suite was
255 PHP tests and 12,029 assertions; say what it is at the end.

Then drive the game in a browser on throwaway towns (never play the dev town
itself: copy it, and delete the copies you made only if Mouhamad says so), noting
PASS / FAIL / COULD NOT CHECK for each:

- a new town shows no demands until it is a Village;
- the school demand appears at Village, and building schools shrinks its count;
- arrivals are visibly slower with the demand ignored than met;
- a city hall can be built once and no more;
- each tax setting changes the ledger's income, survives a reload, and goes back to
  Normal when the city hall is demolished;
- a copy of the dev town shows the notice and is not slowed until the days run out;
- ordinary play at 1x and 8x, with each tax setting, writes no `save clamped` or
  `save invalid` line;
- the new panel entries, panels and notices fit at the two sizes above.

If anything fails, write a failing test first when a test can catch it, fix it
small, and rerun. Do not loosen a test or a limit to make it pass. If a check needs
a design change, stop and say so.

## Out of scope

The library and research, events, day and night (batch 6), police or clinic
buildings, people leaving over demands, a happiness score, goals about demands,
Arabic text, turning on `save_validation.enforce`.

## Final report (your last message)

1. Branch name and `git log --oneline main..HEAD`.
2. Table of checks: **run** (with the real numbers) versus **not run**.
3. **Rulings I made** without asking: each with what it costs if wrong.
4. **Deferred minors**: every minor issue you saw and did not fix.
5. Anything for Mouhamad to decide.
6. The exact merge commands for Mouhamad. Do not run them.
