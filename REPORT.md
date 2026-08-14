# Sultanate — build report

A city-builder about water, scoped to the v1 brief. This report records what
exists, what is proven to work, what is **not** proven, and every judgement call
made along the way.

Generated 2026-08-12 against the working tree and the live dev database.

---

## 1. Verify it yourself

```bash
php artisan test        # 57 passing, 318 assertions
npm test                # 2 self-checks (grid/tick, geometry)
npm run build           # Vite bundle
php artisan serve       # then log in as test@example.com / password
```

Everything below is reproducible from those four commands. Where a claim could
not be verified, it says so explicitly in §9.

---

## 2. Stack

| | |
|---|---|
| PHP | 8.3.14 |
| Laravel | 13.25.0 |
| Livewire | 4.4.0 (class components in `app/Livewire/`) |
| MySQL | 8.0.42 via WAMP, **InnoDB forced** |
| Three.js | 0.169.0, **CDN + import map** — not an npm dependency |
| Build | Vite 8 (Livewire assets + game bundle), Tailwind 4 |

**InnoDB is pinned in `config/database.php`.** WAMP ships
`default_storage_engine=MyISAM`, which caps index keys at 1000 bytes — that is
how it was discovered — but the real danger is that MyISAM *silently ignores
foreign keys*. Every relation in this schema depends on them.

---

## 3. Architecture: the one hard rule

The brief states Livewire cannot coexist with a continuous `requestAnimationFrame`
loop. The codebase enforces that as a structural boundary, not a convention.

```
resources/views/game.blade.php     ← the ONLY page with the render loop.
                                     Plain Blade. No Livewire component.
resources/js/game/*.js             ← vanilla ES modules, no Livewire imports

app/Livewire/**                    ← auth, dashboard, leaderboard.
resources/views/livewire/**          Server-rendered. No rAF.
```

`TownSaveTest::test_the_game_page_boots_the_renderer_without_livewire` asserts
the game page contains no `wire:snapshot` / `wire:id` — the markers every
rendered Livewire component emits. Verified independently by issuing a real
request in a clean process: no `livewire.js`, no component, import map present.

State crosses the boundary exactly twice, both one-way:

- **In:** a JSON island (`#sultanate-boot`) written by the `play` route.
- **Out:** `POST /api/towns/{town}/save`.

---

## 4. Routes

| Method | URI | Handler | Auth |
|---|---|---|---|
| GET | `/` | `landing` view | guest ok |
| GET | `/login` | `App\Livewire\Auth\Login` | guest only |
| GET | `/register` | `App\Livewire\Auth\Register` | guest only |
| GET | `/dashboard` | `App\Livewire\TownDashboard` | auth |
| GET | `/leaderboard` | `App\Livewire\Leaderboard` | auth |
| GET | `/play/{town}` | closure → `game` view | auth + owner |
| POST | `/api/towns/{town}/save` | `TownSaveController` | auth + owner |
| POST | `/logout` | closure | auth |

The save endpoint lives in `web.php` under session auth + CSRF rather than
behind Sanctum: the client is a same-origin, session-authenticated page, so
adding a token layer would be ceremony with no security gain.

---

## 5. Data model

Live schema, read back from MySQL:

### `towns`
```
id              bigint unsigned  PRI
user_id         bigint unsigned  MUL   → users (cascade)
name            varchar(255)
era             varchar(255)           default 'medieval_me'
grid_w          smallint unsigned      default 24
grid_h          smallint unsigned      default 20
treasury        int
population      int unsigned     MUL
peak_population int unsigned     MUL   high-water mark, server-owned
order_level     tinyint unsigned
tick_count      int unsigned     MUL
save_version    int unsigned           optimistic concurrency
last_saved_at   timestamp NULL
created_at / updated_at
```

### `tiles`
```
id                 bigint unsigned  PRI
town_id            bigint unsigned  MUL  → towns (cascade)
x, y               smallint unsigned     UNIQUE(town_id, x, y)
type               enum(empty, road, residential, service, water)
connected_to_water tinyint(1)
connected_to_road  tinyint(1)            orthogonal neighbour check, no pathfinding
decay              tinyint unsigned      0 sound … 240 collapsed
size               enum(small, medium, large)   default medium
```

`size` lives on `tiles`, not on `buildings`, because housing — the main user of
the size system — carries no `Building` row at all. Putting it on `buildings`
would have meant giving every house one just to record how big it is.

**Rotation is not a column.** The addendum offered to store it; it is a pure
function of which sides have roads, so it is recomputed on load with everything
else derived and never crosses the wire. `connected_to_road` *is* stored, mirroring
`connected_to_water` — both are likewise re-derived on boot rather than trusted.
No timestamps: autosave rewrites the whole grid, and 480 rows per town is
enough write volume without two more datetime columns.

### `buildings`
```
id              bigint unsigned  PRI
tile_id         bigint unsigned  UNI  → tiles (cascade)
building_type   varchar(32)
coverage_radius tinyint unsigned NULL
```
Only service structures get a row. Roads, housing and channels are carried by
`tiles.type` alone.

### Deviations from the draft in the brief

| Draft | Built | Why |
|---|---|---|
| `Town.grid_size` | `grid_w` + `grid_h` | The design's grid is **24×20**. One scalar cannot express it. |
| stats "computed or stored" | **stored** | See below. |
| `app/Http/Livewire/` | `app/Livewire/` | Livewire 4's path. |

**Why stats are stored, not derived.** Three reasons: the sim ticks client-side,
so the server cannot recompute them without a second copy of the tick formula in
PHP — guaranteed drift; the leaderboard sorts on them and needs indexes; and
autosave posts them regardless. Conversely water %, income and coverage are
**never** stored — they are pure functions of the grid, recomputed each tick, and
columns for them would be four more things that can disagree with the tiles.

`towns.user_id` is a plain indexed FK with **no unique constraint**, per the
brief. This is not theoretical — the live database currently holds two towns for
one account (§8).

---

## 6. Game rules

### Water is a routing problem, not a radius
Water floods out of each well **along channel tiles only**, spending at most the
well's radius in steps. A house is fed when it is orthogonally adjacent to a wet
tile. Consequence: a road does not conduct water, and cutting one channel tile
severs everything downstream — measured on a real save, cutting a single tile
took a town from 74% to 6% water.

### A house needs a road as well as water
Water is necessary and no longer sufficient. A dwelling counts as *served* — the
precondition for tax and for growth — only when a road tile sits on one of its
four sides. There is no pathfinding and no route to the centre: one neighbour
check, and the road need not lead anywhere.

The two failures are deliberately different in feel. A dry house **rots**; an
unroaded house is **inert** — it never decays, it simply earns nothing and houses
nobody. That is the failure a player is least likely to guess at, so `diagnose()`
names it outright rather than leaving the quarter looking healthy.

Placing a house or a road re-derives, for every dwelling, its water, its road
flag and the side its door faces.

### Tax
A house pays `tax_per_watered_home` only when it is **served** **and** inside a
souk's radius. Souk placement is therefore the main economic lever.

That is two conditions, so there are **three** states a dwelling can be in, and
until this addendum only two of them had a name on screen:

| | Water | Road | earns |
|---|---|---|---|
| not served | either is missing | | nothing |
| served, no stall in reach | Connected | Connected | **nothing** |
| served and collected | Connected | Connected | `tax × households` |

The middle row is the one that was invisible. A house could read *Connected* on
both rows the inspector showed and still earn nothing, with no row anywhere
saying why — the failure a player is least able to guess at, because the panel
appeared to be telling them everything was fine. The inspector now carries a Tax
row with all three answers, `Outside souk reach` among them.

`taxOf(grid, cell, K)` in `tick.js` answers "what would this house pay", and is
deliberately silent on whether a stall can collect it: folding the coverage check
in would collapse exactly the two states that most need telling apart. Shared
with the inspector for the same reason `residentsOf` is — the panel must never
print a figure the income maths did not count.

### Souk categories
There are three souks — meat, wool and dates — identical on cost, upkeep, radius
and tax, differing only in the trade good they carry and the colour of the
awning. `Grid#coverageByCategory()` returns one mask per good, built by the same
radius stamp `coverage(role)` uses; the merged tax mask cannot answer "how many
*different* goods reach this house", since four meat souks and one of each look
the same in it.

A served home's contribution to the growth pool is `1 + 0.15 × goods in reach`,
capped at 3 goods by there being three: **1× to 1.45×**. It touches nothing else
— not tax, not capacity, not order.

Three properties, in the order they were designed for:

1. **It can never pay for itself in money.** Tax has no category term, so a
   second and third stall over the same houses collect exactly what the first
   does while billing 15/day instead of 5. The bonus is bought out of profit.
   This is deliberate: the pre-upkeep souk was free to run and multiplied tax
   over a radius, so the optimum was to carpet the map — the exact exploit §7
   was written to kill, and a per-category tax term would have reopened it.
2. **It only ever adds.** A home no souk reaches contributes exactly 1, as it
   did before categories existed. A formula that docked a quarter for missing a
   good would read as an invisible tax on a player who has not built that stall
   yet, and there is no meter anywhere that would explain the shortfall.
3. **It buys time, not money.** A medium home holds 12 and gains 1/day, so it
   fills in 12 days at 1× and 8.3 at 1.45×. Since the leaderboard ranks peak
   population, filling faster is worth something — to a player racing it. To one
   who just wants the town solvent, two extra stalls are 440 and 10/day for
   nothing, which is the trade the mechanic is *for*.

0.15 is sized against that fill time: 45% off it at all three goods, a little
under a house's own payback period (7.5–8.3 days). Larger and souks become the
only building worth thinking about; smaller and 12 days becomes 11 and nobody
notices.

Explicitly not modelled, per the locked non-goals: no demand curves, no goods
produced, moved or consumed, no stockpile. This is a proximity check keyed by
category — the same mechanism as order coverage, and nothing more.

### Order
`order = 100 − 2 × (houses outside every order-building radius)`. Ruins count as
blight, deliberately: excluding them would mean a collapse *raised* your order
score, making neglect a strategy.

### Population
Grows by 1/tick per fed house while order is above the floor, shrinks by 1/tick
per house that is dry or ruined. The capacity ceiling is applied **upward only** —
when capacity collapses the town empties household by household instead of
evaporating in a single tick.

### Size tiers
Small, medium and large apply to housing, souk, watchtower, hakim and mosque.
One multiplier table scales cost, upkeep and then either `households` (housing)
or `radius` (services).

**Every tier occupies real ground: 1×1, 2×2, 3×3.** `footprint` in the size table
says how many cells across a tier is. A multi-cell building keeps all of its
state — type, building, size, decay — on one **anchor** cell, the block's
top-left, and the other cells are marked as covered by it (`anchor: {x, y}`)
while staying otherwise empty.

That direction is the whole trick. Every pass that walks the grid asking "what
stands here" — upkeep, `homes()`, `sources()`, `serialize()` — already skips
empty cells, so a building is billed, taxed, counted and saved exactly once
whether it spans one cell or nine, without any of them learning what a footprint
is. What does have to know is the much smaller set of places that ask *"is this
cell free"* (`isFree`) and *"what did I just click"* (`anchorOf`).

Four consequences worth stating:

- **Placement anchors at the hovered cell, not under the cursor's centre.**
  `place(x, y, …)` treats (x, y) as the block's top-left corner, matching where
  the ghost already sat. Every cell must be in bounds and free or nothing is
  placed at all — the same all-or-nothing rule the single-cell check always had.
- **Adjacency walks the whole perimeter.** A building is watered or roaded if
  *any* cell of its footprint touches a channel or a road. `autotileMask` takes
  an `n` and does that walk once, so water reach, road connection and door
  rotation cannot disagree about the same block. At 3×3 it walks three cells to a
  side, so a road beside the *middle* of an edge counts exactly as a corner does.
- **Coverage radiates from the footprint's centre**, not the anchor corner —
  `sources()` returns both, `(x, y)` for the water flood and the inspector and
  `(cx, cy)` for the radius stamp. Stamping from the corner would sit the circle
  half a cell off per extra cell of span: a full cell out by the time a building
  is 3×3.
- **Two centres, one point.** `sources().cx` is `x + (n−1)/2` in *cell-index*
  space, because `_stamp` compares it against integer cell coordinates; the
  renderer positions meshes and the coverage ring at `x + n/2` in *world* space.
  A cell index `c` spans world `[c, c+1]`, so the two differ by exactly the 0.5
  that converts between them. Both are exact at every n — 1×1 lands on the cell,
  2×2 between two cells, 3×3 on the middle cell — and neither is ever rounded.
  Worth knowing before "fixing" one to match the other.

Nothing about this is stored. Anchors are re-derived on every `recompute()` from
the anchor cells and the size table, exactly like rotation — so `serialize()`
still emits one row per building, and a town saved before footprints existed
loads with its blocks stamped in. No migration, no new column.

The machinery was written against an arbitrary N the first time, which is why
growing every tier a footprint was a config change rather than a rewrite: the
audit before this batch found no `n ≤ 2` assumption anywhere in `Grid#block`,
`autotileMask`, `sources`, `_stampAnchors`, `Scene#_mesh` or the ghost. What it
did find is that the *tests* had only ever exercised 1×1 and 2×2, where every
cell of a block is a corner — so "all cells are checked" and "the corners are
checked" were indistinguishable. `grid-tick.test.mjs` now walks all nine offsets
of a 3×3 and asserts a road at each one refuses the placement.

### Which buildings turn to face the road
Housing always did. As of this batch so do the souks, the watchtower, the hakim
and the mosque — every structure whose geometry actually has a front: the stall's
awning and counter, the hakim's herb awning, the mosque's portal and step, the
watchtower's door.

The well and the palm garden do **not**, and that is a judgement per structure
rather than a rule keyed off `type === 'service'`. A well head is the same from
every angle and a garden is palms scattered inside a low wall; there is nothing
to point at a road, so rotating them would be motion with no meaning. The
watchtower is the interesting case and went the other way: its shaft is a
cylinder and reads identically from any angle, but the door at its foot does
not — and because everything above the door *is* radially symmetric, turning the
tower moves the door and nothing else, so it is free to do.

The catalog carries this as a `faces` flag rather than a list in `grid.js`, and
the rotation itself reuses the existing `SIDES`/`autotileMask` convention
unchanged: first matching road side wins, south outranks east outranks north
outranks west, deterministic, no re-rotation when an unrelated neighbour changes.
Turning is rendering only — a souk facing the street is still not `roaded`, which
stays a housing rule and is what the save payload carries.

`households` deliberately scales **tax as well as capacity**. Scaling only cost
and upkeep while tax stayed a flat per-house figure made the smallest house a
strictly better building — a fraction of the outlay for the same income — which
is the regression `EconomyTest::test_a_small_house_is_not_simply_a_cheaper_full_house`
now stands for. Payback is **7.5 days on every tier**, exactly: what a bigger
building buys is density and a smaller order footprint, never a better return.

The default tier is **small**, the 1×1. It matters more than it reads: every tier
above it commits ground the player never pointed at — a medium takes the three
cells down and right of the cursor, a large takes eight — and nothing is
refunded. So a fresh tool starts on the tier that puts a building exactly where
it was clicked and nowhere else, the size buttons print each tier's span
alongside its price, and growing is a deliberate click. It lives in
`config('sultanate.default_size')` and reaches the client in the boot payload, so
`Grid#place` with no tier named and the panel's initial state cannot disagree.

Large unlocks at 600 population — the addendum's "souk tier upgrade" folded into
the size table rather than built as a second system. The gate is a client-side
affordance, not a security boundary: this is a single-player economy the player
already owns outright.

### Autotiling
Channels merge into straight runs, corners, tees and crosses. There is no table
of 16 authored variants — `Grid#autotileMask(x, y, predicate)` returns a 0–15
bitmask and the geometry grows one arm per set bit out of a shared hub, which
produces every case including the isolated basin. It takes a predicate rather
than testing for water, so roads and walls can use it unchanged.

Rendering only: nothing about the mask is stored.

### Decay and ruin
Dry houses accumulate decay at 0.5–1.5× the base rate, jittered per house so a
quarter dies over 16–48 days rather than all in one frame. Water repairs at twice
the rot rate. **Rubble never heals** — the plot must be cleared and rebuilt, which
is the main thing treasury is for.

Decline is now graded rather than binary. Losing water bleaches a house
immediately — that is the alarm — but past half decay the render starts falling
off the walls in patches and the parapet loses teeth, so a quarter in trouble
looks wrong from across the map before any number moves.

---

## 7. Economy

Single source of truth: `config/sultanate.php`, serialised into the boot payload
so client and server cannot drift.

| | cost | upkeep | radius | role |
|---|---|---|---|---|
| road | 10 | 0 | — | — |
| housing | 60 | 2 | — | — |
| channel | 25 | 1 | — | — |
| well | 350 | 10 | 9 | water |
| souk ×3 (meat/wool/dates) | 220 | 5 | 4 | tax |
| hakim | 300 | 16 | 6 | order |
| watchtower | 480 | 24 | 8 | order |
| mosque | 850 | 38 | 11 | order |
| garden | 45 | 2 | 2 | order |

Tax 10/house · starting treasury **3,000** · default tier **small**

Every number in that table is the price of a **small** one, because small is the
1.0 anchor *and* the tier a freshly picked tool starts on. That is what makes the
figure the BUILD panel prints beside each placeable the figure you actually pay.

Starting treasury was 1,500, which bought a well and two houses and then made
the opening minutes a wait for tax rather than a build. 3,000 covers the whole
opening a player should be able to lay — a well (350), the channel to carry it
(100), a souk to collect from (220), a short street (80) and six houses (360),
≈1,180 — with room to make a mistake and dig again.
`EconomyTest::test_a_new_town_can_afford_to_start` pins both ends: it must cover
that opening, and it must stay under four times it, since a town that opens rich
never has to think about tax. It now prices that opening at the *default tier*
rather than off the catalog directly — the same numbers today, and the thing that
will notice if the anchor ever moves off the tier players are handed.

Sizes multiply the row above — cost/upkeep/households(or radius):

| | cost | upkeep | households | radius | footprint | unlocks at |
|---|---|---|---|---|---|---|
| small | ×1 | ×1 | ×1 | ×1 | **1×1** | — |
| medium | ×5 | ×5 | ×5 | ×2.2 | **2×2** | — |
| large | ×11 | ×11 | ×11 | ×3.3 | **3×3** | 600 pop |

**Every tier spends land now, so every tier was re-derived against the land it
spends.** The rule is one line: a tier standing on f² cells has to be worth 25%
more than f² base units on the same ground, or nobody would ever choose it.

| | | |
|---|---|---|
| footprint 2 | 4 cells | 4 × 1.25 = **5** |
| footprint 3 | 9 cells | 9 × 1.25 = 11.25, taken as **11** |

`cost`, `upkeep` and `households` all take that same multiplier, deliberately.
Paying 25% more money for 25% more people means **payback is identical on every
tier — 7.5 days flat**. A bigger building is never a better return; it is a
different shape of town.

Housing, on the ground each option actually occupies:

| | cost | households | net/day | fills in | to patrol |
|---|---|---|---|---|---|
| **on a 2×2** | | | | | |
| 4 × small | 240 | 4.0 | 32 | 12 days | 4 |
| 1 × medium | 300 | 5.0 | 40 | 60 days | 1 |
| **on a 3×3** | | | | | |
| 9 × small | 540 | 9.0 | 72 | 12 days | 9 |
| 1 × medium + 5 × small | 600 | 10.0 | 80 | 60 days | 6 |
| 1 × large | 660 | 11.0 | 88 | 132 days | 1 |

Every step up that ladder is more people, more income and fewer houses to keep
inside an order radius — bought with more money up front and a much longer fill,
because growth is 1/day per **house**, not per head. A player racing the
leaderboard's peak-population metric wants cottages; a player who wants a dense,
cheap-to-patrol town wants the big plots. Neither is free and neither is strictly
better, which is the property `EconomyTest` now checks for *every* tier above the
base rather than only for large.

`radius` moves with `cost` and not with `households`, because a service building
sells area rather than people. Reach has to be worth what it costs, so radius²
tracks the cost multiplier and lands just under it — 4.84 against 5.0, and 10.89
against 11.0. Just under, never over: the 4 or 9 cells it stands on are the
honest downside.

One consequence worth naming: a **large mosque reaches 36 cells**, further than
the largest legal town is wide. It is not a win button — 9,350 to build and
418/day to run, against roughly 780/day gross from a 78-house town, and gated at
600 population. It is the end of a ladder that is priced consistently all the way
up, and it is cheaper per covered cell to build several small ones.

### Where the money shows up
The economy above was always real; for a long time it was not **legible**. A well
is 350 to build and 10/day to keep, and the only evidence of the second figure
was the treasury delta going quiet after you placed it. Upkeep now appears in
four places, all of them the same number:

- **BUILD panel button** — the one-time cost in gold, `−N/day` under it in rust.
  Placeables that are free to keep (road) print nothing rather than `−0/day`.
- **Size buttons** — price *and* daily bill per tier, both filled in by `main.js`
  off `Grid#costOf`/`Grid#upkeepOf`, so the pair on screen is the pair the sim
  will charge at that tier.
- **Inspector** — an Upkeep row for anything standing, and the Tax row above.
- **Ledger** — per type, and summed in a footer that is the arithmetic behind the
  treasury delta rather than a second view of it.

One formula underneath all four: `Grid#upkeepAt(cell)` is what `upkeep()` sums,
what the inspector prints and what the ledger totals, and `Grid#upkeepOf(tool,
size)` is that same multiplier applied to a purchase nothing is standing on yet.
The split mirrors the one `sizeOf(cell)` and `costOf(tool, size)` already make.

**The garden is priced not to replace an order building.** At radius 2 it costs
less per cell to run than a hakim but far more to build, and it eats a tile.
Carpeting the map in gardens costs 37 tiles and 74/day; four hakims cover the
same ground for 4 tiles and 64/day. A garden is for the corner a real order
building cannot justify — which is what makes it filler rather than an exploit.

**Tuned by simulation against real saves, not by feel.** The original numbers
made souks free to run (95 to build, 0 upkeep, tax multiplier over a radius), so
the optimum was to carpet the map — which a real save did, with 26 of them.
Everything now carries upkeep, including housing and channels.

Reference towns at ~70–78 houses:

- efficient (6 spaced souks, 2 wells, one of each service) — **+316/day**
- sprawling (26 overlapping souks, 7 wells, 11 services) — **−60/day**

A fed, souk-covered house repays its 60 in 8 days; one outside every souk costs
2/day forever. Sprawl is a decision with a price rather than free upside.

`tests/Feature/EconomyTest.php` guards the *shape*, not the values, so retuning
stays safe: no service building may be free to run, a served house must out-earn
its upkeep, payback must land between 4 and 30 days, a new town must afford its
opening without being handed the game, order buildings must get pricier as their
reach grows, a large house must beat the four cottages that fit on its footprint
on both people and income while losing on fill speed, a large service building's
reach must scale by area against its cost, the three souks must stay economically
identical to each other, and the category bonus must never be negative or large
enough to double a quarter's growth.

---

## 8. Live audit

Both towns in the dev database, run through the current rules:

Both towns predate the road requirement, so this is also the retroactivity
report. `size` migrated cleanly — all 960 existing tiles took the `medium`
default, no empties.

### Qasr al-Malih — day 230
```
homes 78 · fed 78 · ROADED 46 · served 46 · ruins 0 · order 100
income  was 760/d  →  now 450/d      upkeep 690/d      NET +70/d → −240/d
```

### Hamadan — day 490
```
homes 95 · fed 95 · ROADED 95 · served 95 · ruins 0 · order 100
income  was 690/d  →  now 690/d      upkeep 661/d      NET +29/d (unchanged)
```

**Hamadan absorbs the new rule for nothing.** Every one of its 95 houses already
fronts a street, so not one coin moves. Qasr al-Malih is the opposite case: 32 of
its 78 houses back onto open ground, and it swings from +70/day to −240/day.

That is the honest cost of a retroactive rule, and it is stated here rather than
left to be discovered in play. It is also cheap to fix — roughly 32 road tiles at
10 apiece, about 320 in a treasury of tens of thousands, and the alert panel now
names the quarter and says *"no road on any side"* outright. Nothing is corrupted
in either save; no data was lost or rewritten by the migration.

The older reading of these two towns — Qasr al-Malih profiting on well-spaced
souks while Hamadan bled from overlapping ones — no longer holds: Hamadan has
played 100 further days, grown to 95 houses, and its souks now cover 69 of them.
The souk-spacing tension is still real, but these two saves have stopped being
the illustration of it.

---

## 9. What is verified — and what is not

### Verified by automated test

| Area | File | Tests |
|---|---|---|
| Autosave, ownership, validation, concurrency, decay/road/size persistence | `TownSaveTest.php` | 20 |
| Auth, rate limiting, town founding, multi-town, hero pages | `AuthTest.php` | 13 |
| Economy invariants, size-tier invariants, souk-category invariants, per-tier footprint balance | `EconomyTest.php` | 14 |
| Leaderboard metrics and exploits | `LeaderboardTest.php` | 7 |
| Town founding sizes, presets, bounds | `TownDashboardTest.php` | 5 |
| Starter town viability, every watered house is roaded, categories demonstrated | `SeededTownTest.php` | 7 |
| Water routing, road requirement, rotation (housing *and* services), autotile masks, preview, sizes, multi-cell placement/anchor resolution/footprint adjacency and coverage at 2×2 **and** 3×3, the nine-offset 3×3 rejection sweep, blocks on the smallest legal town, legacy-save overlap, tick arithmetic, decay, diagnose, category coverage, resident count, demolish | `tests/js/grid-tick.test.mjs` | assertion script |
| Structure geometry, cell bounds across every mask and wear level, determinism, ghost sizing and the proportional set-back inside every tier's block, souk awnings | `tests/js/buildings.test.mjs` | assertion script |
| Build-panel thumbnail fallback with no renderer available | `tests/js/thumbnails.test.mjs` | assertion script |

75 PHP tests / 460 assertions, plus the three JS scripts.

### Verified by hand in a browser
- Livewire runtime loads and round-trips (`POST /livewire/update → 200`)
- Landing and sign-in heroes boot the full Three.js chain on desktop
- Mobile loads **3 kB** of JS and never fetches Three.js
- No horizontal scroll at 375px on any screen
- The no-WebGL fallback degrades to a CSS gradient with the page still usable
- **Right-click no longer places before it cancels.** Driven against the live
  page: with a tool held, a `pointerdown`/`pointerup`/`contextmenu` sequence
  carrying `button: 2` leaves the treasury untouched and the status line goes
  `PLACING HOUSING → READY`. There is no headless coverage for this — `scene.js`
  needs a DOM and a GPU, and neither exists under node — so it is asserted here
  rather than in a test, and this is the note that stops it regressing silently
  a third time.
- **The 2×2 as it actually renders.** Also driven against the live page, by
  building a real `Grid` + `Scene` from the built bundle and measuring the
  resulting scene graph rather than trusting a screenshot: a large mosque draws
  13 meshes **once**, its world AABB is x 4.28–5.75 inside the 4–6 block (a
  ~0.27 cell set-back on every side), a road to its east turns it 90° and swaps
  the box's asymmetry accordingly, and a medium mosque still sits 4.10–4.91
  inside its single cell. The covered cells draw nothing.
- **The block ghost, case by case.** Hovering a large tool over clear ground
  reads amber with nine free pads; over a well at one corner it reads rust with
  that one cell marked `TAKEN` and the others free; over a cell merely *covered*
  by an existing block it likewise marks only that cell; off the east edge it
  reads rust and draws pads for the in-bounds cells only (six of nine). A 1×1
  tool draws no pads at all, so the common case is byte-for-byte the old
  behaviour. The case that only exists at 3×3 — a blocked cell in the **middle**
  of the block, which is neither a corner nor an edge — is marked correctly.
- **Every tier's footprint, measured in the built bundle.** A mosque draws its
  13 meshes exactly once at all three tiers, never four or nine times. Its world
  AABB sits inside its own block at each — x 4.10–4.91 in a 1-cell block,
  4.28–5.75 in a 2-cell, 4.42–6.63 in a 3-cell — with a set-back of 10.4%, 14%
  and 14% of the block respectively, so the margin stays proportional as the
  block grows. Nothing overhangs at any tier, and height ramps 2.70 → 3.24 →
  4.05 rather than staying flat and reading as a slab.
- **The build panel groups and renders.** Headings come out
  INFRASTRUCTURE / HOUSING / TRADE / SERVICES in catalog order, and all eleven
  placeables get a live thumbnail — each a distinct, non-blank 72×72 PNG framed
  to its own bounds — while Demolish correctly keeps its `✕` glyph.
- **The ledger, against a real 166-day town.** Opened on a save with 18 houses,
  18 roads, 8 channels, a well, two souks and two hakims. Rows came out in
  catalog order, souks listed separately, and the road row printed `—` rather
  than `−0`. The housing row read **18 served, 11 earning tax, 7 outside souk
  reach** — seven houses reading fully connected and collecting nothing, which is
  the reported complaint, named. The upkeep column summed to 96, the footer's
  Upkeep read −96/day, and the top bar's treasury delta read +14/day against the
  footer's Net of +14/day: the panel reconciles with the number it explains.
- **Upkeep on the build controls.** Every placeable button prints its daily bill
  under its price, and road — the one that is free to keep — prints nothing at
  all. The size buttons carry both figures per tier and update live: housing
  reads 60/−2, 300/−10, 660/−22 and a mosque 850/−38, 4250/−190, 9350/−418,
  matching §7's multipliers exactly.
- **Escape is layered.** With a tool held and the ledger open, the first Escape
  closed the ledger and left the status line still reading PLACING WELL; the
  second dropped the tool to READY. The toggle button and the card's `×` both
  close it, and the button lights gold while it is up.
- **The three tax states occur and read correctly on that same save** — computed
  through the built `grid.js` against the live boot payload: house (12,6) Water
  Connected / Road Connected / Tax `10/day`; house (10,6) Water Connected / Road
  Connected / Tax `Outside souk reach`; the well Upkeep `−10/day`, a road `—`.

### NOT verified — read this before trusting the above

0. **Everything the addendum added is verified as data, not as pixels.** The
   autotiled channel arms, the door rotation, the size scaling and the crack
   overlays are all asserted through `buildings.test.mjs` and `grid-tick.test.mjs`
   — including a sweep that checks every autotile mask and every wear level stays
   inside its own cell. Whether a merged channel *looks* merged, and whether a
   large mosque at ×1.0 footprint and ×1.2 height reads as large next to a medium
   one, has not been seen. See item 1.

1. **No screenshot of this batch or the last one exists.** The scene graph, the
   ghost states, the panel grouping and the thumbnails were all measured in a
   real browser against the real built bundle (§ above), and the WebGL path
   demonstrably works — the thumbnails are genuine rendered PNGs. But the browser
   pane was never displayed during either session, so the page never composited a
   frame and no image could be captured. Everything above is a measurement of
   what the renderer was told to draw, not a look at what it drew. Specifically
   unseen: whether a 3×3 mosque with a 14% set-back *reads* as one large compound
   rather than a small building adrift in a clearing, whether `lift` 1.5 is
   enough height for a 3-cell base or leaves it looking squat, and whether the
   thumbnails are legible at 30px.

1b. **The inspector's two new rows were verified as values, not as pixels.**
   Without compositing there are no `requestAnimationFrame` callbacks, so the
   scene never renders, the camera's matrices are never updated, and the
   raycast that turns a click into a selected cell cannot work — which means no
   cell can be selected in this environment and `paintInspector()` cannot be
   driven for a specific tile. The Tax and Upkeep strings were therefore computed
   through the built `grid.js` against the live boot payload (above), and the
   values are covered by `grid-tick.test.mjs`; what is unverified is only the DOM
   insertion of those two rows, which goes through the same `rows.map()` template
   the seven existing rows already use. The ledger *is* verified end to end,
   because it is plain DOM behind a button and needs no raycast.

2. **The save-conflict client branch was never exercised end to end.** The server
   side has four tests including the stale-tab scenario; the client's 409
   handling is verified by reading and by asserting the takeover panel exists.
   Triggering it for real needs two authenticated browser sessions.

3. **No load testing.** The autosave rewrites the whole grid every 15s. Fine at
   480 tiles and one player; unmeasured beyond that.

4. **Scene rebuild is wholesale.** Every placement rebuilds all meshes (~1,600 for
   a full town). Flagged in-code with the upgrade path (merge per-cell geometry
   or `InstancedMesh`) but not needed yet.

---

## 10. Decisions log

| Decision | Rationale |
|---|---|
| **Three.js over the design's canvas-2D renderer** | The Claude Design source ships a complete isometric canvas renderer. Three.js was chosen anyway — the brief locked it, and the sandstone forms are being rebuilt as meshes. `town.js` remains the reference for art direction, palette, HUD layout and copy. |
| **Geometry as data** (`buildings.js` emits primitives; `scene.js` converts) | Makes the one thing that cannot be seen in a headless environment testable. Caught two real bugs: the hakim's awning and the mosque's minaret balcony overhanging into neighbouring cells. |
| **9 placeables** (design's 5 + channel, hakim, mosque, garden) | Read from a multi-select answer as additive; the garden is the addendum's item 6. Never explicitly confirmed — see §11. |
| **Store stats on `towns`** | Client-side tick + leaderboard sorting. See §5. |
| **Ruins count as blight for order** | Otherwise collapse improves your order score and neglect becomes a strategy. |
| **Peak population for the leaderboard** | Ranking on the live figure erased a town's record as it declined. |
| **Dead towns drop off the survival board** | `tick_count` with no liveness check made abandonment the winning move on a board called "longest surviving". |
| **`sometimes` validation for `decay` / `save_version`** | Deliberate transitional looseness so a browser tab open across a deploy keeps saving instead of losing its session. Both marked to become `required`. |
| **Balance numbers chosen, not asked** | Delegated explicitly. Reasoning recorded beside the constants. |
| **Rotation derived, not stored** | The addendum offered a column. It is a pure function of the road neighbours and rendering-only, so it is recomputed on load and never sent. `connected_to_road` *is* stored, because the addendum asked for it explicitly and it mirrors `connected_to_water`. |
| **`size` on `tiles`, not `buildings`** | The addendum put it on `Building`. Housing is the main user of the size system and carries no `Building` row — putting it there would have meant creating one per house purely to record a size. |
| **Sizes scale tax, not just cost** | Scaling cost and upkeep alone made the smallest house strictly dominant: a fraction of the outlay for the same flat tax. `households` scales both the residents and the tax, so every tier pays back in the same 7.5 days and what you buy with a bigger building is density. |
| **Souk tiers folded into the size table** | The addendum floated "small stall → covered market, unlocked by population" as a separate idea. It is the same mechanism as size with a `min_pop` gate, so it is one table rather than two systems. |
| **Autotiling by generated arms, not a 16-variant table** | One hub plus one arm per set bit produces straight/corner/tee/cross/isolated for free, and `autotileMask` takes a predicate so roads reuse it unchanged. |
| **A service lane added to the seeded street plan** | The design's `ROADS` map leaves the strip behind the northern housing row blank. Under the road requirement that row would be watered, standing, and earning nothing — a new player's first impression would be a town that looks fine and quietly fails. The hakim moved off (8,8) for the same reason: it was standing in the one road side those houses had. |
| **Diagonal water still does not connect** | The addendum's item 4 asked for this to stay strict. It did. The affordance is a hover preview of the exact reach instead — the rule is the game, so the fix is showing it, not softening it. |
| **Souk happiness folded into the growth pool, not built as a fourth stat** | A "happiness" stat would need its own bar in a HUD that already carries four, its own decay rule, and its own explanation. Categories instead weight a served home's existing contribution to growth — `1 + 0.15 × goods`. Same information, no new system, and the effect is legible without a meter: the quarter with three souks visibly fills first. Tuned against the same reference towns as the tax numbers, not by feel — see §6. |
| **Categories pay in time, never in money** | Tax has no per-category term, so three stalls over one house collect what one does and bill three upkeeps. Anything else reopens the carpet-the-map exploit that the whole upkeep pass exists to close. `EconomyTest::test_a_second_souk_category_cannot_pay_for_itself` is the guard. |
| **Each souk variant gets its own `building_type`** | The prompt suggested all three keep `building: 'souk'`. They cannot: `building_type` is the only thing a service tile persists, so three variants sharing one string come back from a save as whichever the catalog listed last, silently losing every category in the town. Distinct types cost one data migration (`split_souks_into_categories`, existing rows → `souk_dates`) and nothing else — the column is a free-form `string(32)`, and all three still draw one stall through one `souk()` builder. |
| **Category shown by awning colour, not by geometry** | Economically the three are the same building. A distinct silhouette would imply a distinct structure and invite the reasonable guess that one is better; a palette swap says "same stall, different goods", which is exactly true. |
| **Seeded souks moved to three-cell spacing** | At four apart no house on the bank could reach three goods at once, so the mechanic would be invisible in the one town every new player is shown. Three apart still reaches every house in both rows and costs the same four stalls — it just puts all three goods over the middle of the strip and one over each end. |
| **Demolish reuses `tool`, with a `demolish` sentinel** | It behaves like a tool in every way that matters: selected from the panel, held across repeated clicks, owns the ghost, dropped by the same button/right-click/Escape path. A parallel `demolishMode` flag would have to be kept in step with `tool` by hand at every one of those points. The cost is that `placeables[tool]` can miss, which is handled in the two places that look it up. |
| **Ghost footprint stays 1×1, scaled** | *Superseded by the row below.* The ghost applies the tier's `scale`/`lift` — the same multipliers `Scene#rebuild` applies to the real mesh — so the preview is the size of the thing it previews. `ghostBox()` lives in `buildings.js` rather than `scene.js` so it can be asserted without a GPU. |
| **Large is a real 2×2, anchored at its top-left** | Size scaling what a structure is *worth* but not the ground it takes was always a compromise; a "large mosque" that fits in the same cell as a cottage is a stat, not a building. The placement anchor is the block's **top-left**, not a cell under the cursor's centre: the ghost already anchored at the hovered cell, and centring would put half of a 2×2 above and left of where the player is pointing — the one convention that makes a click land somewhere other than where it looks. All four cells must be free or nothing is placed, matching the all-or-nothing single-cell rule. |
| **Covered cells stay `EMPTY` and carry an `anchor` pointer** | The alternative — copying the type onto all four cells — would have made a 2×2 house read as four houses to `upkeep()`, `homes()`, `sources()` and `serialize()`, and each of those would have needed its own "is this the anchor" guard. Leaving the covered cells empty means every one of those passes skips them for free, and the only code that had to learn about footprints is what asks "is this cell free" (`isFree`) and "what did I click" (`anchorOf`). Four call sites instead of a dozen. |
| **Anchors derived on `recompute()`, never stored** | Same argument as rotation, and the same payoff: `serialize()` keeps emitting one row per building rather than four (four would look like four separate houses to the server, the upkeep bill and the leaderboard's tile count), and a town saved before footprints existed loads with its blocks stamped in. No migration, no column, no version gate. |
| **One footprint-neighbour walk, not three** | Water reach, road connection and door rotation all ask the same question about the same perimeter, so `autotileMask` took an `n` parameter and answers all three. Three separate perimeter walks would eventually disagree — a large house watered by one rule and unroaded by another is exactly the bug that shape invites. |
| **Large-tier multipliers re-tuned, not left alone** | At 2×2 the old ×1.75 households for ×1.9 cost made large strictly dominated: four cottages on the same block held more people, earned more and filled faster. A tier nobody should ever choose is worse than no tier. Now ×2.5 households for ×2.67 cost, which wins on density and order exposure and loses on fill speed — see §7 for the table. `radius` went to ×1.6 in the same pass so the cost rise did not quietly break every large *service* building, which pays for reach rather than households. |
| **Rotation extended by a `faces` flag, not by `type === 'service'`** | Souk, watchtower, hakim and mosque have a front in their geometry; the well and the garden do not, and rotating them would be motion with no meaning. That is a per-structure judgement, so it is a per-structure flag in the catalog rather than a rule inferred from the tile type. The watchtower is the one that could have gone either way and was included: its shaft is radially symmetric, but the door at its foot is not — and *because* everything above the door is symmetric, turning it moves the door and nothing else. |
| **`group` for the panel, not `category`** | The prompt asked for a `category` key to group the BUILD panel. `category` was already taken — by the souks, for the trade good they carry, which `sources()` and `coverageByCategory()` read. Two unrelated meanings on one key would have made a meat souk's group "meat". The panel key is `group`; the note is in `config/sultanate.php` beside both. |
| **Thumbnails rendered at boot, not commissioned as art** | Every structure is already described as data, so the panel renders the real geometry into a 72×72 PNG once at boot and caches the data URLs. Static art would drift from the shapes the moment one changed, and would need redrawing for each of the three souk awnings. The camera fits each kind to its own bounds rather than a shared scale: at 30px, relative size between a road and a mosque is unreadable anyway, and the first attempt — framing off `heightOf()` — clipped the souk awnings and drew the watchtower as a 12-pixel hairline. |
| **Three.js imported *dynamically* in `thumbnails.js`** | It buys the graceful degradation the panel needs (no WebGL, or simply no contexts left — a second renderer on the page can genuinely fail where the first succeeded) and, as a side effect, makes that fallback the one thing about thumbnails that *can* be asserted under plain node, where `three` does not resolve at all. `tests/js/thumbnails.test.mjs` is that assertion. |
| **Right-click filtered at `pointerdown`/`pointerup`, not inside `onPick`** | The regression was that the right button ran the whole placement path and *then* cancelled the tool, because events fire `pointerdown → pointerup → contextmenu`. Guarding inside `onPick` would have left the drag bookkeeping running on a button that has no business starting a click; `pointerup` is where the click is decided and there is exactly one of it, so the button is rejected there. |
| **Every tier got a footprint, and the ladder was rebased onto `small`** | Growing medium to 2×2 and large to 3×3 meant the tier that occupies one cell had to be the one the catalog prices, or the number on the BUILD panel button would have described nothing you could buy. So `small` became the ×1.0 anchor with exactly the absolute figures `medium` used to carry (60 to build, 2 upkeep, 12 residents, 10 tax), and the old sub-unit "half a house" tier is gone. The alternatives were worse: leaving `medium` at ×1.0 and letting it hold 1.0 households on four cells made it strictly dominated by four cottages, and fixing *that* by rebasing `tax_per_watered_home` and `residents_per_home` would have churned every catalog number, every doc table and every test expectation to land in the same place. This way the catalog is untouched, `place(x, y, tool)` with no tier still means "one cell, catalog price", and `hero.js` and every default-tier test kept their exact behaviour. |
| **One multiplier for cost, upkeep and households — f² + 25%** | Rather than tune three curves against each other per tier. A tier on f² cells is worth 25% more than the f² cottages it displaces, and charging that same 25% on the money means payback is *identical* on every tier (7.5 days flat). That is the design goal stated outright — a bigger building is never a better return, only a denser one — expressed as one number instead of a table of near-misses. It also makes the ladder auditable at a glance: 1, 5, 11. |
| **Default tier is `small`, in config** | Batch 2 could default to `medium` harmlessly because medium was a 1×1 stat difference. It is now a 2×2 commitment of ground the player never pointed at, with no refund — a first-time player clicking "Housing plot" would lose three cells they may have been saving for a channel. So the default is the tier that puts a building exactly where it was clicked. It lives in `config('sultanate.default_size')` and crosses in the boot payload, so the panel's initial state and `Grid#place`'s fallback cannot drift; the size buttons print each tier's span next to its price so opting up is informed. |
| **The ledger splits structural from monetary, along the line Grid already draws** | `Grid#ledger()` counts what is standing, totals its upkeep and splits housing into served / unserved / in-reach — all geometry, no tick constants, so it runs under plain node beside `upkeep()` and `homes()` and cannot drift from the bill it is explaining. What it deliberately does **not** do is turn any of that into money. The tax figure is `derived.income`, straight off the object the top bar is already painted from, because the tick's income loop has exactly one source. So the panel adds no third opinion about the economy: its upkeep column sums to `grid.upkeep()` and its footer is the treasury delta, decomposed. |
| **Ledger rows in catalog order, not upkeep-descending** | Upkeep-descending answers "what is costing me most" one glance faster, but reorders itself as the town is built, so the row you were reading moves. Catalog order matches the BUILD panel's own grouping, keeps a row and its button in the same relative place, and stays put between openings so two readings are comparable. The list is at most eleven rows and the per-row figure is right there, so the sort buys little. |
| **One ledger row per souk category, not a merged "Souk"** | The three are economically identical, which is an argument for merging — but the BUILD panel lists them separately, so a merged row would be the only figure on screen that reconciles against nothing. Separate rows mean every number in the ledger maps 1:1 to something the player can already point at. |
| **The ledger is a snapshot, and does not stop the clock** | Painted on the way in only, the same contract `paintInspector()` has: it repaints on selection or edit, not every tick. It is a panel to open, read and close. It reuses the takeover modal's centred card but drops the scrim and takes `pointer-events-none` on the wrapper — a scrim would promise a modality it does not have, and the map stays clickable behind it. Escape is layered: it closes the ledger if the ledger is up, and only drops the held tool once it is not, so dismissing a read-only panel never throws away a placement in progress. |
| **Rust means a fault, not a cost** | The inspector already coloured "Not connected" rust. "Outside souk reach" and "Not served" join it — those are houses earning nothing. An upkeep figure does not: it is the bill working as designed, and colouring it as an alarm would teach players to read every well as broken. |
| **The seeder writes `size` explicitly** | It used to lean on the tiles column default of `'medium'`, which was fine while medium meant a 1×1 at ×1.0. The moment medium became a 2×2 at ×5, every building in the starter town silently became a block with five times the upkeep, and `SeededTownTest` caught it as a −613/day starter town. The seeder now writes `config('sultanate.default_size')`, and `TownSaveController` reads the same value when a payload omits the field — "no tier named" has to mean the base unit, not whichever tier is currently called medium. |
| **No confirmation dialog on demolish** | The cost of a mistake is one building, and a modal on every tile would make clearing a quarter unbearable — which is the case the sticky mode exists for. The "no refund" rule is stated in three places instead: the panel row, the inspector button, and the status line after every clear. |

---

## 11. Open items

1. **Four `sometimes` validation rules should become `required`** once no
   pre-addendum clients can be open — `tiles.*.decay`, `tiles.*.connected_to_road`,
   `tiles.*.size` and `save_version` in `TownSaveController`. Marked in-code.
2. **The placeable set was never explicitly confirmed.** Built as base 5 +
   channel + hakim + mosque + garden, then the souk split three ways = 11. If
   only the additions named in the briefs were meant, the catalog needs cutting
   back.

2b. **A tab open across the souk-category deploy stops saving.** Its boot payload
   still says `building: 'souk'`, which is no longer a known building type, so
   `TownSaveController` rejects the payload. Unlike the `sometimes` rules in
   item 1 this could not be made transitional — the whole point of the change is
   that `'souk'` no longer identifies which souk. The client shows
   `SAVE FAILED` and a reload fixes it.
3. **Qasr al-Malih runs at −240/day** until roads are laid behind its two
   stranded rows. Not a bug — a retroactive rule landing on an existing save —
   but it is the first thing the dev login opens onto. See §8.

3b. **The large tier's population gate is client-side only.** `min_pop` is
   checked in `main.js`; the server accepts any known size. Everything else in
   this economy is already client-authoritative (the tick runs in the browser),
   so this adds no new trust, but it is not a lock.

3c. **Saved buildings gain their tier's new footprint retroactively — and this
   time it hits `medium`, which is most of every town.** A tile stores its tier
   as a string; when that string's footprint changes, every building already
   carrying it changes with it. Batch 2 only affected `large` (gated at 600
   population, so rare). This batch changes `medium`, which every pre-batch save
   used for essentially everything, so an existing town loads with almost every
   building claiming the three cells down and right of itself, rendering at ×1.6
   scale, and billing ×5 upkeep.

   Two things stop that being data loss. `_stampAnchors` only ever claims *empty*
   ground, so a neighbour standing where a block now falls keeps its water, its
   road and its mesh; and `clear()` releases only the cells its own building
   claimed, so demolishing either tidies the overlap. It cannot recur once
   tidied, because `place()` will not create one. A legacy-save case in
   `grid-tick.test.mjs` pins both, now at 3×3.

   What is *not* handled is the economics: an existing town's upkeep and capacity
   both jump fivefold on load. No migration was written, deliberately —
   rewriting saved tiles to `small` would preserve the look and halve every
   town's population instead, which is a different kind of wrong, and this is a
   game with two dev saves. The starter town was fixed at the source (the seeder
   now writes its tier explicitly) rather than by migrating rows.

3d. **The server does not check footprint overlap.** `TownSaveController` never
   validated tile adjacency and still does not — it checks coordinates, tile
   types and building types. A doctored payload can stack two large buildings;
   the client renders both and 3c's guard keeps either one demolishable. Same
   posture as the rest of this economy, which the client already owns outright.

3e. **§8's live audit is stale.** Those per-day figures were measured under the
   old multipliers against towns whose tiles are all stored as `medium`, so
   every one of them now reads five times its upkeep. They would need re-running
   against the current table to mean anything, and the dev database has been
   played since they were taken.

4. **No end state.** A town can reach 0 population and simply sit there. The
   leaderboard handles it, but the game itself has no "your town has fallen"
   moment.
5. **`ExampleTest.php`** from the Laravel skeleton is still present and trivial.

---

## 12. File inventory

```
app/Models/Building.php               18
app/Models/Tile.php                   32
app/Livewire/Leaderboard.php          34
app/Models/User.php                   39
app/Livewire/Auth/Register.php        45
app/Livewire/Auth/Login.php           53
routes/web.php                        71
app/Livewire/TownDashboard.php        78
resources/js/game/hero.js             81
app/Models/Town.php                   82
resources/js/game/save.js             83
resources/js/game/thumbnails.js      113
database/seeders/DatabaseSeeder.php  162
app/Http/Controllers/TownSaveCtrl    171
resources/js/game/tick.js            238
resources/js/game/buildings.js       398
config/sultanate.php                 443
resources/js/game/grid.js            664
resources/js/game/scene.js           669
resources/js/game/main.js            694
                             total  4,179 lines

tests/                              2,981 lines
```

Roughly 0.71 lines of test per line of source, concentrated on the things that
are hard to check by eye: the water/tick arithmetic, the geometry, and the save
endpoint. The upkeep-visibility addendum added ~265 lines of source and ~135 of
test, and computed nothing new — every figure it puts on screen was already
being calculated somewhere the player could not see it.
