# Claude Code: Sultanate v1, Batch 3 "World"

You are Claude Code on Mouhamad's machine, in `C:\wamp64\www\BuildSyntax\Sultanate`
(Laravel + Livewire + MySQL on WAMP, plain Three.js game page). Batches 1 and 2
are merged into `main`. This batch gives the town a place to be: a bigger map with
a river and hills, and land the player buys block by block. It is there to keep
the player building once the current map is full, and to give the late-game coins
somewhere to go.

**First read, in this order:** `CLAUDE.md`, `REPORT.md` (especially §5, §6, §7,
§9, §11), `docs/superpowers/roadmap/v1-roadmap.md`, then the code you will touch:
`app/Models/Town.php`, `app/Http/Controllers/TownSaveController.php`,
`app/Support/SaveSpend.php`, `SaveCeilings.php`, `app/Livewire/TownDashboard.php`,
`database/seeders/DatabaseSeeder.php`, `routes/web.php`, `resources/js/game/grid.js`,
`scene.js`, `main.js`, `save.js`, `scripts/pacing.mjs`. The roadmap's "Rules for
every batch" bind this prompt. Where this prompt and the code disagree, trust the
code and say so.

Work on a new branch `v1-batch-3-world` from `main`. **Do not merge. Do not push.**
If the superpowers skills are available, write a short plan with
`superpowers:writing-plans` and execute it with `superpowers:subagent-driven-development`;
otherwise go task by task, test first, one commit per task.

**Leave alone:** uncommitted changes to `composer.lock` and `package-lock.json`, if
there are any, are Mouhamad's. Never run `migrate:fresh` or a seeder on the dev
database. A `public/hot` file means Mouhamad's dev server is running: do not stop it.

## The design

*Mouhamad approved this on 2026-12-23.*

- **Map.** Each new town gets a 50×50 map with a river and a few hills. The player
  owns the middle 30×30, which the river never cuts in two. Founding no longer
  asks for a size.
- **Buying land.** The map outside the starting square is 16 blocks of 10×10. A
  block can be bought once it touches owned land. The first costs 2,000 coins and
  each next one 2,000 more: 272,000 for all of them.
- **Terrain is flat.** A tile is buildable, river or hill. Nothing is built on
  river or hill.
- **The river supplies water.** A channel touching it carries water as a well
  would, with the same reach. Wells still matter inland.
- **Existing towns** keep every building and sit in the middle of a new map, with
  hills and river only outside the land they already have.
- **Both modes** behave the same.

### How it is built

Chosen: one map per town at its full size from the start, with the player owning
part of it. Coordinates never change when land is bought, and the player sees what
they are buying. Rejected: growing the grid as land is bought, which either moves
every saved coordinate or only lets the town grow right and down.

## Calls I made (Mouhamad can overturn any of them)

- Blocks are adjacent when they share an edge; a corner does not count.
- The river runs through or along the starting square, so a new player can use it.
- At least 80% of the starting square is buildable, and its buildable cells are
  one connected area. Every other block has some buildable land.
- Roads and channels cannot cross the river or a hill. No bridges.
- The river waters channels only, never a house directly.
- Buying a block asks for confirmation: it is expensive and nothing is refunded.
- An existing town of 30×30 or smaller is centred in the starting square and owns
  all of it. A larger one is centred and owns every block its land touches, free;
  its map is 50 wide and high, or larger where that needs it. The price of the
  next block counts only blocks bought, never free ones.

## Task 1: terrain (server)

- Terrain is generated **once**, in PHP, when a town is founded, stored on the
  town and sent in the boot JSON. No second generator in JS. It is never
  regenerated, so a later change to the generator leaves old towns as they are.
- Deterministic from a seed, so tests can check the guarantees above over many
  seeds.
- `grid_w` and `grid_h` become the map's size. Sizes, block size, prices, river
  reach and generator numbers live in `config/sultanate.php`.
- **Name trap:** the tile type `water` already means *channel*. Terrain must not
  reuse it, or the river becomes a channel with upkeep.

## Task 2: land and buying it

- The server records which blocks a town owns. A purchase takes the price off the
  treasury ceiling, the way `SaveSpend` does for buildings.
- A purchase is counted **exactly once** through a lost reply, a reload, a second
  tab and a retried request. An owned block is never taken back by a save.
- `save.js` treats any 4xx as fatal: a purchase that is not adjacent, unknown or
  repeated is ignored, never refused.
- A build on unowned land, river or hill is illegal: handle it like the other
  legality checks (logged as `save invalid`; `enforce` stays `false`).

## Task 3: placement and water (client)

- `Grid` refuses to place on unowned, river or hill cells, for every cell of a
  footprint. Demolish, upgrade, coverage and the ledger keep working.
- River water goes through the same flood as wells, including the placement
  preview.
- All of it node-tested.

## Task 4: what the player sees

- River and hills drawn across the whole map; unowned land visibly different from
  owned land; the hills that ring the world stay outside the map.
- A way to buy land: it shows each buyable block and its price on the map, says
  when the player cannot afford it, and asks before spending.
- The camera starts on the player's land and can reach the whole map.
- Plain DOM, never Livewire. It must not cover Demolish, Upgrade, the alert card,
  the goals panel or the ledger. Check at 1280×600 and 1100 px wide.
- The landing and sign-in scenes still work.

## Task 5: existing towns, founding and the dashboard

- A migration places every existing town on its new map as described above. Tile
  coordinates are unique per town, so move them safely. Bump `save_version`, so a
  tab left open cannot write the old coordinates back.
- **Dump the dev database before running it**, and say where the dump is.
- Remove the size picker. Its tests in `TownDashboardTest` and the size tests in
  `AuthTest` describe behaviour this batch removes: replace them, and name each
  one you replaced. That is not loosening a test.
- The seeder puts its starter town in the middle of a generated map.

## Task 6: pacing, speed, docs

- `scripts/pacing.mjs` plays on several generated maps and keeps days
  30 / 120 / 300 / 600 for 100 / 300 / 600 / 1,000 people within 25% on each.
- Measure a full 50×50 map: tick and edit time, frame rate with a few hundred
  buildings, save size and server save time on MySQL. Report the numbers. If the
  game stutters, stop and say so rather than shrinking the map yourself.
- A full map's save is larger than the browser's 64 KB limit for the send on tab
  close (large towns already are; see `REPORT.md` §11). Report the size; do not
  redesign saving in this batch.
- `REPORT.md`, `CLAUDE.md` and `v1-roadmap.md` in the style of batch 2.

## Verification (this machine can run everything; do it)

Record real counts: `php artisan test`, `npm test`, `npm run build`,
`node scripts/pacing.mjs`, and `php artisan migrate` (then rollback one step and
migrate again). Before your first change the suite was 213 PHP tests and 1,067
assertions; say what it is at the end.

Then drive the game in a browser on throwaway towns, noting PASS / FAIL / COULD NOT
CHECK for each:
- a new town has river and hills, and nothing can be built on them or on unowned
  land;
- a channel touching the river waters a house with no well in the town;
- buying a block takes the price once, survives a reload, and can be built on;
- a block that does not touch owned land cannot be bought;
- a purchase forged from the browser console grants nothing;
- the existing dev town has the same buildings, people, treasury and goals after
  the migration;
- ordinary play, including a purchase, at 1x and 8x writes no `save clamped` or
  `save invalid` line;
- the new controls fit at the two sizes above.

If anything fails, write a failing test first when a test can catch it, fix it
small, and rerun. Do not loosen a test or a limit to make it pass. If a check needs
a design change, stop and say so.

## Out of scope

Supply chains and producer buildings (batch 4), new buildings, bridges, terrain
heights, selling land, land-related goals, one city per player and the tutorial
town, turning on `save_validation.enforce`.

## Final report (your last message)

1. Branch name and `git log --oneline main..HEAD`.
2. Table of checks: **run** (with the real numbers) versus **not run**.
3. **Rulings I made** without asking: each with what it costs if wrong.
4. **Deferred minors**: every minor issue you saw and did not fix.
5. Anything for Mouhamad to decide.
6. The exact merge commands for Mouhamad. Do not run them.
