# Batch 7: research (design)

Written 2026-12-24. Status: **approved by Mouhamad on 2026-12-24.**

## What and why

Schools make research points. A project costs points and coins, takes some game
days, and gives the town a lasting upgrade. A library opens a second set of
projects. A university comes later. The aim (my reading): something to work
towards once every building is open.

Mouhamad's decisions: points come from school and library; a project needs both
coins and points; projects take time; a finished project is an upgrade; the
library is built now; research is a tech tree (not a list).

## Approaches considered

| Way | Trade-off | |
|---|---|---|
| Upgrades + library | 12 projects, one new building | **chosen** |
| Upgrades only | Less to build, research ends early | no |
| New buildings as rewards | More to see, far fewer projects | no |

For the shape, a flat list was the first draft; **a tech tree** is Mouhamad's
choice. Four straight branches (my call) keep it readable on a 1024 px screen.

How points are counted (my call): **the server counts them** from the buildings
in each save and the days that passed. The other way, the client counting and the
server capping, adds a number to cheat with and a limit to get wrong.

## Rules

- **Points per day:** 1 for each standing school, at most 10 schools counted;
  3 for the library. No road or reach needed. Points are kept with no limit.
- **Library:** new building. Town rank (300 people), one per town, 1,200 coins,
  30 a day upkeep, civic group. It answers no residents' demand.
- **One project at a time.** Starting takes the coins and points at once. No
  cancel, no refund, no queue.
- **Needs:** every project needs the one above it in its branch. School projects
  also need a school standing, library projects the library.
- **Choice:** any branch in any order. Nothing locks out another.
- **Time** is counted in game days, so it pauses with the game and fast forward
  speeds it up.
- A started project finishes even if the school or library is demolished.
  Finished upgrades are permanent.
- **Relaxed and survival:** identical.
- **Old towns:** start at 0 points; standing schools earn from the first save.
  No migration.
- Building levels stay tied to rank, unchanged.

## The tree

```
                          SCHOOL
       ┌───────────────┬────┴──────────┬───────────────┐
     WATER           TRADE           HOMES          SERVICES
   Deep wells    Market scales    Lime plaster    Watch beacons
       │               │               │               │
 Sealed channels   Pack saddles    Caravan news     Herb gardens
       │               │               │               │
  ─ ─ ─│─ ─ ─ ─ ─ ─ ─ │─ ─ ─ LIBRARY ─│─ ─ ─ ─ ─ ─ ─ ─│─ ─ ─
     Qanats        Tax registers  Courtyard houses  Great teachers
```

| Branch | Project | Effect | Points | Coins | Days |
|---|---|---|---:|---:|---:|
| Water | Deep wells | Wells water 3 cells further | 80 | 800 | 8 |
| Water | Sealed channels | Channels cost nothing to keep | 450 | 5,000 | 20 |
| Water | Qanats (library) | Wells water 3 cells further again | 1,000 | 20,000 | 30 |
| Trade | Market scales | Houses pay 10% more tax | 40 | 500 | 5 |
| Trade | Pack saddles | A producer feeds 4 souks, not 3 | 300 | 3,000 | 15 |
| Trade | Tax registers (library) | 10% more tax again (20% in all) | 1,200 | 30,000 | 40 |
| Homes | Lime plaster | House upkeep halved | 220 | 2,000 | 12 |
| Homes | Caravan news | Newcomers arrive 10% faster | 600 | 8,000 | 25 |
| Homes | Courtyard houses (library) | Houses hold 15% more people | 750 | 15,000 | 30 |
| Services | Watch beacons | Watchtowers cover 2 cells further | 150 | 1,500 | 10 |
| Services | Herb gardens | A hakim reaches 2 cells further | 375 | 4,000 | 18 |
| Services | Great teachers (library) | Schools and mosques reach 2 cells further | 1,500 | 40,000 | 45 |

All numbers are in `config('sultanate.research')`, sent in the boot JSON.

**Checked** with a throwaway run of the pacing player (it builds schools only to
meet demands, on maps 1 to 3): the first project finishes on day 50 to 80, the
twelfth on day 630 to 760 (3.5 to 4.2 hours at 1x), and the next project waits
on points more than twice as long as on coins. The run does not apply the
effects. A player who builds 10 schools early will be faster.
The point prices are higher than a first draft, where points piled up and never
held anything back.

## What the player sees

- A **Research** button in the top bar beside Ledger. It opens a panel over the
  map: points and points per day, then the tree, one column a branch, with lines
  joining each project to the next and a library line before the bottom row.
- A box shows its name and cost and whether it is done, open, running (days left)
  or locked. Choosing a box shows the effect, the days, and Start or the reason it
  cannot start. In Arabic the columns mirror.
- While a project runs the button shows the days left.
- A short notice when a project finishes, and the panels, inspector and map
  repaint with the new figures that day.
- Every text in Arabic and English.
- The front page says "No tech tree". It changes to "One town, one tech tree,
  forty seasons of the choices you made."

## How it works

- **State** (`towns.state`, all server-owned): `research_points` (int),
  `research_done` (list of ids), `research_now` (id), `research_ends` (day).
  Missing means none.
- **Starting:** the save posts `research: <id>`, the same way land is bought
  (`land.js`): the client sets the coins aside on the click, still posts the
  treasury as it was before, and the server takes the coins and points and
  replies. Refused means nothing changes and the coins come back; never a 4xx.
  A land block and a project can wait at once: the posted treasury adds both
  prices back, and the server takes the land first.
- **Each save:** add `days passed (clamped) x rate of the posted buildings` to the
  points, move a project whose end day has come into `research_done`, then
  handle a start. The reply carries the four values. Between saves the client
  shows an estimate and applies a finished project on its end day.
- **A state from a newer version** is left alone, as goals do.
- **Effects** go through the existing single paths: `Grid#multipliersOf` /
  `upkeepAt` / `sources` for upkeep and reach, `tick` for tax and arrivals.
  House capacity is computed in three places that must agree: `residentsOf`,
  `roomIn` (homelessness) and `SaveCeilings::capacity`.
- **Ceilings:** `SaveCeilings` counts the tax and capacity effects of finished
  **and running** projects, so an honest save is never cut back.

## Checks

- PHP: points accrue and cap at 10 schools; a start is refused without its
  building, points, coins or earlier project; a start takes both once; completion;
  ceilings rise with the tax and capacity projects; an old town has none.
- JS: each effect changes the figure it names, and nothing else.
- `pacing.mjs` also prints the research timeline and fails if the twelfth project
  falls outside day 500 to 900. Its milestone targets do not change.
- By hand in a browser, both languages, 1024 and 1280 px.

## Not in this batch

University, branches that lock each other out, cancelling, queuing, new
buildings besides the library, research goals.

## Left to the builder

The tree's styling (plain boxes and CSS lines, no graph library), the library's
box shape, the Arabic wording.
