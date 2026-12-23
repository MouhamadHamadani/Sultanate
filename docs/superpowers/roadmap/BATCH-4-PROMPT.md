# Claude Code: Sultanate v1, Batch 4 "Supply"

You are Claude Code on Mouhamad's machine, in `C:\wamp64\www\BuildSyntax\Sultanate`
(Laravel + Livewire + MySQL on WAMP, plain Three.js game page). Batches 1 to 3 are
merged into `main`. This batch makes a town's parts depend on each other: a souk
sells what a producer sends it along the road. It is there so the player builds a
connected town instead of dropping souks anywhere, and it gives the late-game coins
more to go on.

**First read, in this order:** `CLAUDE.md`, `REPORT.md` (especially §6, §7, §9,
§11), `docs/superpowers/roadmap/v1-roadmap.md`, then the code you will touch:
`config/sultanate.php`, `resources/js/game/grid.js`, `tick.js`, `buildings.js`,
`scene.js`, `main.js`, `resources/views/game.blade.php`, `app/Support/SaveSpend.php`,
`SaveCeilings.php`, `TownState.php`, `scripts/pacing.mjs`. The roadmap's "Rules for
every batch" bind this prompt. Where this prompt and the code disagree, trust the
code and say so.

Work on a new branch `v1-batch-4-supply` from `main`, and commit this file first.
**Do not merge. Do not push.** Write a short plan with `superpowers:writing-plans`
and execute it with `superpowers:subagent-driven-development` if they are
available; otherwise go task by task, test first, one commit per task.

**Leave alone:** uncommitted changes to `composer.lock` and `package-lock.json`, if
there are any, are Mouhamad's. Never run `migrate:fresh` or a seeder on the dev
database. A `public/hot` file means Mouhamad's dev server is running: do not stop it.

## The design

*Mouhamad approved this on 2026-12-23.*

- **A souk needs supplies.** Without them it collects **half** the tax.
- **Four goods**, with fish added as the fourth souk:

  | Good | Souk | Producer |
  |---|---|---|
  | dates | Date souk | Date grove |
  | meat | Meat souk | Livestock farm (sheep, goats; never pigs) |
  | wool | Wool souk | Camel yard |
  | fish | Fish souk | Fishing dock, on the river bank |

- **Connected** means an unbroken road from the producer to the souk, the way water
  runs along channels.
- **One producer supplies up to three souks.**
- Selecting a souk says whether it is supplied and, if not, what is missing.
- **Both modes** behave the same.
- A new town can still afford its first date souk and date grove.

### How it is built

Chosen: **a road route**. Rejected: a producer that supplies every souk within a
radius (the same as service buildings, so nothing new to lay out), and a link the
player draws between two buildings (a new control, and lines to keep and save).

## Calls I made (Mouhamad can overturn any of them)

- **Existing towns get a grace period.** The dev town takes 250 coins a day and
  spends 242; at half tax it would lose 117 a day and be broke in 48 days, about
  96 seconds at 1x. So a town founded before this batch keeps full tax for its next
  100 days, opens paused the first time with a notice saying what changed, and
  shows the days left. New towns have no grace.
- Supply changes **tax only**. The growth bonus for trade goods stays as it is. Make
  it count at most three goods, so a fourth does not speed up the climb (nothing
  caps it in code today, because there are only three).
- A souk or producer is "on the road" when any side of its footprint touches it.
- The road between them may be any length.
- When a road network has more souks than its producers can feed, the nearest by
  road are fed first, ties broken by position, so the answer never flickers.
- Every souk counts as one, whatever its size or level.
- Producers are one cell, with no sizes and no levels.
- The fish souk and dock unlock at Village, like meat and wool. Date souk and grove
  stay at Hamlet.
- A town with no river on its land cannot build a dock until it buys a block that
  has one (some large old towns own their whole map and have none; their fish souk
  stays at half tax).
- Starting figures, to be tuned by `pacing.mjs`, all in `config/sultanate.php`:
  producer cost 250, upkeep 4 a day, feeds 3 souks, unsupplied tax share 0.5,
  grace 100 days.

## Task 1: supply in the grid (client, pure)

- Producers and the fish souk join the placeables, with their good and capacity in
  config. A new BUILD panel group holds the producers.
- `Grid` answers which souks are supplied, from the road network. It is derived,
  never stored, and recomputed with the rest of the derived flags.
- A dock is refused unless a side touches the river.
- All node-tested: a broken road, two networks, more souks than capacity, a large
  souk touching the road on its far side, a producer of the wrong good.

## Task 2: money

- An unsupplied souk's houses pay the unsupplied share. Where several souks reach a
  house, the best supplied one counts, as the best level bonus does now.
- The inspector, the upgrade preview and the ledger must print the same figures the
  tick counts.
- The grace period: stored per town in `state` as a server-owned value, set by a
  migration for existing towns only. A client cannot extend it.

## Task 3: server

- Producers go through the existing legality and cost checks. A dock away from the
  river is logged `save invalid`, like other illegal builds; `enforce` stays `false`.
- Nothing new is refused: `save.js` treats any 4xx as fatal.
- The savings ceilings stay upper bounds (full tax).

## Task 4: what the player sees

- Placeholder box shapes for the four producers and the fish souk.
- Souk inspector: supplied, or which producer is missing. Producer inspector: how
  many souks it is feeding, out of how many.
- An unsupplied souk is visibly different on the map.
- The notice and days left for an old town.
- Plain DOM, never Livewire. Check at 1280×600 and 1100 px wide.
- The landing and sign-in scenes still work.

## Task 5: pacing and docs

- `scripts/pacing.mjs` builds producers and supplies its souks, on map seeds 1 to 3,
  and keeps days 30 / 120 / 300 / 600 for 100 / 300 / 600 / 1,000 people within 25%.
  It also shows that a new town never goes into debt on the way.
- Say how much of the late surplus producers take up.
- `REPORT.md`, `CLAUDE.md` and `v1-roadmap.md` in the style of batch 3.

## Verification (this machine can run everything; do it)

Record real counts: `php artisan test`, `npm test`, `npm run build`,
`node scripts/pacing.mjs`, and `php artisan migrate` (dump the dev database first,
then rollback one step and migrate again). Before your first change the suite was
242 PHP tests and 11,882 assertions; say what it is at the end.

Then drive the game in a browser on throwaway towns (never play the dev town
itself: copy it), noting PASS / FAIL / COULD NOT CHECK for each:
- a souk with no producer says so and collects half;
- joining it to a producer by road supplies it, and removing one road tile starves
  it again;
- a fourth souk on one producer is not supplied;
- a dock can be built on the river bank and nowhere else;
- a new town can found, supply a date souk and earn more than it spends;
- a copy of the dev town opens paused with the notice, keeps full tax for the grace
  days and drops to half after them;
- ordinary play at 1x and 8x writes no `save clamped` or `save invalid` line;
- the new panel entries and messages fit at the two sizes above.

If anything fails, write a failing test first when a test can catch it, fix it
small, and rerun. Do not loosen a test or a limit to make it pass. If a check needs
a design change, stop and say so.

## Out of scope

City hall, residents' demands and new services (the next batch), carts and people
moving goods (v2), goals about supply, sizes or levels for producers, stored stock
or production rates, turning on `save_validation.enforce`.

## Final report (your last message)

1. Branch name and `git log --oneline main..HEAD`.
2. Table of checks: **run** (with the real numbers) versus **not run**.
3. **Rulings I made** without asking: each with what it costs if wrong.
4. **Deferred minors**: every minor issue you saw and did not fix.
5. Anything for Mouhamad to decide.
6. The exact merge commands for Mouhamad. Do not run them.
