# Sultanate v1 roadmap

Written 2026-12-23 from a conversation with Mouhamad. Status: **direction agreed,
details settle batch by batch.** This file is the source for every batch prompt;
read it before starting any batch. When a batch settles something, update this file.

## Goal

Finish the **web** game from A to Z as version 1, with working mechanics and a
front end using placeholder box buildings. Version 2 then improves it: real 3D
models, better building structures, walking people and moving cars, and polish.
No desktop or mobile build for now.

## What v1 contains (Mouhamad's list)

- One city per player. Before it, a **tutorial town**: a small sandbox with only
  some buildings. Finishing it leads to the **real city** (medium or large, e.g.
  30x30 or more; size decided later).
- **Goals** that keep the player building, e.g. "build 10 buildings", "reach 1,000
  residents". They push the player to build more, upgrade, and extend the city.
- **Land expansion:** the player can buy more blocks later (e.g. start 30, add 4
  or 15).
- **Terrain:** hills, mountains, rivers.
- **Building upgrades:** buildings start small and can be upgraded to hold more
  residents.
- **Supply chains:** a souk needs supplies. Fish souk needs fishing boats / a
  dock; meat souk needs a farm (camels, sheep, goats, cows, never pigs); same for
  the other souks. For now supply is **abstract: connect the two buildings and the
  souk is supplied.** Moving carts and people come later (v2).
- **More buildings:** city hall (if it earns its place), library, school, etc.
- **Research:** a library/school opens a research department; some buildings or
  upgrades stay locked until researched.
- **Residents' demands:** police, hospital and so on; the player reads and
  answers the city's demands.
- **Day/night cycle.**
- **Events:** e.g. robbers when there is no police station, sandstorms that need
  preparation.
- Server checks the client (see "Server trust").

## Decisions

Mouhamad's decisions:
- Web only. One city per player for now. Supplies are abstract connections in v1.
- City hall: controls tax, shows the census (population count) and maybe a few
  other jobs. If it turns out not to be needed, remove it.
- v1 should contain "mostly everything" above; v2 improves buildings and adds
  models, people and cars.
- The server should check what the client sends (e.g. real building cost).
- Arabic and English, starting now (2026-12-24). Everything built after that
  comes in both languages.
- A town has one city hall (2026-12-24; already the rule since batch 5).
- Research needs **both coins and research points**, and takes time to finish
  (minutes or days). Without enough points it cannot start, however many coins
  the town has (2026-12-24).

My calls (flagged, he can overturn any of them):
- **Server trust, middle path.** Keep the client-side sim and the autosave. The
  server computes the exact cost of what was newly built in each save and
  subtracts it from the treasury ceiling, and checks legality (bounds, overlap,
  rank, level). Income stays bounded by the existing ceilings. Full
  server-authoritative simulation only if real money or prizes ever appear.
- **Terrain is flat.** Tiles are buildable, water, or blocked (hill/mountain).
  No building on varying heights.
- **Supplies:** four goods matching the four souk categories (meat, wool, dates
  and fish). A producer feeds the souks joined to it by road; a starved souk earns
  less. Visible carts are v2 decoration.
- **Research:** a small tree (about 10-15 nodes). Ranks (population) unlock
  buildings; research unlocks upgrades and some special buildings. Keep the two
  distinct.
- **Day/night is its own visual clock** (one cycle = a number of sim days), not
  tied to the sim day.
- **Events** are deterministic (seeded from town id and day), announced with a
  warning, have a counter-measure, and only destructive in survival mode. In
  relaxed mode they are cosmetic or soft.
- **Levels vs sizes.** A building's size (footprint 1/2/3) is chosen at placement
  and is unchanged. Upgrade **levels** (1-3) are separate, in place, same
  footprint.

## Batches

Each batch ships on its own branch, passes the tests, and is hand-checked in a
browser before the next one starts. Do not start a batch before the previous one
is merged by Mouhamad.

1. **Foundation.** Pacing audit and the "demolish every house" loophole fix;
   a versioned, growable per-town `state` container; spend accounting and
   legality checks on save; building levels for housing and souks.
   *Prompt: `BATCH-1-PROMPT.md`.*
2. **Goals engine and HUD.** Config-driven goals (chains, rewards in coins or
   unlocks), progress computed on the server from stored facts, a goals panel
   showing the next two or three, rewards accounted in the treasury ceiling.
   *Prompt: `BATCH-2-PROMPT.md`.* Built with coin rewards only; unlock rewards
   were left out. The climb was retuned first: 100 / 300 / 600 / 1,000 people on
   about days 30 / 120 / 300 / 600 (targets approved 2026-12-23). Money now piles
   up late in that climb, so a later batch needs something to spend it on.
3. **World.** Seeded terrain (river, hills, mountains, blocked tiles), bigger
   default town, buy-more-land expansion, the grid growing without breaking saves.
   Settled with Mouhamad on 2026-12-23: a 50×50 map per town, the middle 30×30
   owned at founding, 16 blocks of 10×10 to buy (2,000 coins, then 2,000 more
   each), and the river waters channels that touch it. No size choice at founding.
   *Prompt: `BATCH-3-PROMPT.md`.* Built: river and hills only (no mountains on
   the map, only the ring outside it); existing towns were moved onto maps. All
   the land costs 272,000, which takes only part of the late surplus.
4. **Supply chains.** Producer buildings feed the souks along the road; fish is the
   fourth good. Settled with Mouhamad on 2026-12-23: a souk with no supplies
   collects half tax, one producer feeds three souks, "connected" means an unbroken
   road. Old towns get a grace period (my call).
   *Prompt: `BATCH-4-PROMPT.md`.* Built, and checked in a browser on
   2026-12-23 (`REPORT.md` §9 item 7 marks what was not). Old towns get 100 days. Pacing is unchanged, and producers take only 2 to 3% of a late
   town's surplus, so the late money still needs a sink.
5. **Civic life.** City hall (census and tax setting) and residents' demands.
   Settled with Mouhamad on 2026-12-23: school, health and faith are asked for from
   Village, Town and City, and an ignored demand slows new arrivals. The watchtower
   and hakim serve as police and clinic; the library moves to the research batch.
   *Prompt: `BATCH-5-PROMPT.md`.* Built, and checked in a browser on
   2026-12-23 (`REPORT.md` §9 item 8 marks what was not). School upkeep was lowered to 12 by the pacing script.
   The demand buildings take 32 to 55% of a late town's surplus, so money still
   piles up, and Low tax can bankrupt a small town (§11 5a, owner's call).
6. **Arabic and English.** Every page and the game in both languages, with the
   layout mirrored for Arabic. Also: the city hall button greys out once a hall
   stands.
7. **Research.** The tree, paid in coins and points, finishing after a while.
   Open: where points come from, and whether the wait is game days or real
   minutes. Level upgrades already open by rank, so research unlocks only new
   things (my call).
   Settled with Mouhamad on 2026-12-24: a tech tree; schools and a new library
   make the points; the wait is game days; a day is 20 seconds (60 since
   2026-12-24, after batch 8). Spec:
   `specs/2026-12-24-v1-batch-7-research-design.md`. Built, and checked in a
   browser on 2026-12-24 (`REPORT.md` §9 item 9). A university is left for later.
8. **Events and day/night.** Events and the visual clock, in that order.
   Settled with Mouhamad on 2026-12-24: robbers and sandstorms, announced; at
   worst they wreck a few houses; sand is met with palm gardens or by boarding
   up. Events start at Town rank (my call, from the pacing run). Spec:
   `specs/2026-12-24-v1-batch-8-events-day-night-design.md`. Built.
9. **Tutorial and launch hardening.** Scripted tutorial town built on the goals
   engine; launch checklist (hosting, accounts, error reporting, touch input
   check). Settled with Mouhamad on 2026-12-24: the tutorial is its own small
   town; hosting starts on a Google Cloud free trial and may move to Hetzner.
   Spec: `specs/2026-12-24-v1-batch-9-tutorial-launch-design.md`. Built; the
   browser judges the steps, not the server. Still his: the server, domain and
   mail account, and a try on a real tablet (`docs/deploy.md`, `REPORT.md` §11
   9a-9i).

## Rules for every batch

- Read `CLAUDE.md` and `REPORT.md` first. The hard rule stands: the game page is
  never a Livewire component. State crosses only through the boot JSON (in) and
  `POST /api/towns/{town}/save` (out).
- Every game number lives in `config/sultanate.php` and reaches the client through
  the boot JSON. Nothing hard-coded in JS. `config/sultanate.php` is LF: keep it.
- `save.js` treats **any** 4xx as fatal and stops autosaving. The save endpoint
  clamps or ignores; it never rejects an honest-looking payload.
- Numbers are simulation-verified, not guessed: tests or a script prove the
  balance claims (payback, pacing).
- Both modes: say what every new system does in **relaxed** and in **survival**.
- From batch 6 on, every text a player can read exists in Arabic and English.
- `Grid` stays structural, `tick.js` economic, pure logic stays node-testable.
- Commit by explicit path, never `git add -A`. New branch per batch. Do not merge
  or push.
- Update `REPORT.md` (decisions, known gaps, what was verified by hand) and
  `CLAUDE.md` (the fast-start summary) in the same batch.
- Finish with: branch, commit list, a table of checks **run** versus **not run**,
  the rulings you made without asking, and any minor issues you deferred.

## Open questions

- Is a second, specialised city in v2, and does it share the supply system?

## Not in v1

3D models and art pass, walking people, moving cars, extra cities, desktop or
mobile builds, real-money coins.
