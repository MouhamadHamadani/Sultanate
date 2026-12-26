# Sultanate — build report

A city-builder about water, scoped to the v1 brief. This report records what
exists, what is proven to work, what is **not** proven, and every judgement call
made along the way.

Generated 2026-08-12 against the working tree and the live dev database.

---

## 1. Verify it yourself

```bash
php artisan test        # 334 passing on SQLite (2026-12-26); see §9
npm test                # 15 self-check scripts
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
| GET | `/forgot-password` | `App\Livewire\Auth\ForgotPassword` | guest only |
| GET | `/reset-password/{token}` | `App\Livewire\Auth\ResetPassword` | guest only |
| POST | `/api/client-error` | `ClientErrorController` | auth, 10 a minute |
| GET | `/dashboard` | `App\Livewire\TownDashboard` | auth |
| GET | `/leaderboard` | `App\Livewire\Leaderboard` | auth |
| GET | `/play/{town}` | closure → `game` view | auth + owner |
| POST | `/api/towns/{town}/save` | `TownSaveController` | auth + owner |
| POST | `/logout` | closure | auth |

The save endpoint lives in `web.php` under session auth + CSRF rather than
behind Sanctum: the client is a same-origin, session-authenticated page, so
adding a token layer would be ceremony with no security gain.

What the save endpoint answers, since the client's behaviour hangs on it: `200`
with the new `save_version`; `409` when another session holds the town (the
client stops saving and shows the takeover card); `422` for a malformed payload;
and, since phase one, `423` for any save to a **fallen** town (§6, "Modes, ranks
and the fall"). A repeated `fallen: true` on an already-fallen town is the one
exception: it answers `200` and writes nothing. `save.js` treats every other 4xx
as fatal and stops autosaving, which is why the endpoint clamps implausible
numbers instead of refusing them.

---

## 5. Data model

Live schema, read back from MySQL:

### `towns`
```
id              bigint unsigned  PRI
user_id         bigint unsigned  MUL   → users (cascade)
name            varchar(255)
era             varchar(255)           default 'medieval_me'
mode            varchar(16)            default 'survival'   fixed at founding
grid_w          smallint unsigned      default 24
grid_h          smallint unsigned      default 20
treasury        int
population      int unsigned     MUL
peak_population int unsigned     MUL   high-water mark, server-owned, ceiling-clamped
order_level     tinyint unsigned
tick_count      int unsigned     MUL
save_version    int unsigned           optimistic concurrency
last_saved_at   timestamp NULL
fallen_at       timestamp NULL         set once when a survival town falls; final
state           json                   default '{}'  versioned; the goal keys (§6 "Goals")
state_version   smallint unsigned      default 1
map             json NULL              terrain, owned land (§6 "The map"); NULL is an open grid
created_at / updated_at
```

`mode` and `fallen_at` come from migration `2026_12_22_120000_add_mode_and_fallen_at_to_towns_table`;
unlike the rest of this block they were taken from the migration and the passing
test suite, not read back from a live MySQL. Existing towns take `mode =
'survival'` from the column default, because they were all founded under the
rules that name now. `peak_population` is described under "Modes, ranks and the
fall" in §6, including exactly what is and is not guaranteed about it.

`map` (migration `2026_12_23_130000_add_map_to_towns_table`) is `{seed, terrain,
block, owned, bought}`, plus `was` on a town that was moved onto its map. For such
a town `grid_w` and `grid_h` are the map's size, and every cell has a tile row,
owned or not: 2,500 on a 50×50 map.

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
level              tinyint unsigned             default 1   houses and souks, 1-3
```

`level` and the two `towns.state*` columns come from the batch 1 migrations
(`2026_12_23_100000_add_state_to_towns_table`,
`2026_12_23_100100_add_level_to_tiles_table`). `level` sits beside `size` for the
same reason `size` is on `tiles`.

`size` lives on `tiles`, not on `buildings`, because housing — the main user of
the size system — carries no `Building` row at all. Putting it on `buildings`
would have meant giving every house one just to record how big it is.

**Rotation is not a column.** The addendum offered to store it; it is a pure
function of which sides have roads, so it is recomputed on load with everything
else derived and never crosses the wire. `connected_to_road` *is* stored, mirroring
`connected_to_water` — both are likewise re-derived on boot rather than trusted.
No timestamps: autosave rewrites the whole grid, and 2,500 rows per town (a new
50×50 map) is enough write volume without two more datetime columns.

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
took a town from 74% to 6% water. Since batch 3 the river feeds channels too
("River water" below).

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
A house with any damage pays nothing until it has mended (batch 8, "Events and
day/night" below). Otherwise:

A house pays `tax_per_watered_home` only when it is **served** **and** inside a
souk's radius. Souk placement is therefore the main economic lever. Since batch 4
it pays in full only if that souk is **supplied** ("Supply" below).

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
There are four souks — meat, wool, dates and, since batch 4, fish — identical on
cost, upkeep, radius and tax, differing only in the trade good they carry and the
colour of the awning. `Grid#coverageByCategory()` returns one mask per good, built by the same
radius stamp `coverage(role)` uses; the merged tax mask cannot answer "how many
*different* goods reach this house", since four meat souks and one of each look
the same in it.

A served home's contribution to the growth pool is `1 + 0.15 × goods in reach`,
counting at most `tick.max_growth_goods` (3) of the four: **1× to 1.45×**. The
town-wide arrivals cap counts only the three goods that reach the most homes. It
touches nothing else — not tax, not capacity, not order. A souk adds to it
whether or not it is supplied.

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
moved or consumed, no stockpile. The growth bonus is a proximity check keyed by
category — the same mechanism as order coverage, and nothing more. Producers
(below) are a road connection, not a production rate.

### Order
`order = 100 − 2 × (houses outside every order-building radius)`. Ruins count as
blight, deliberately: excluding them would mean a collapse *raised* your order
score, making neglect a strategy.

### Population
Grows by 1/tick per fed house while order is above the floor, shrinks by 1/tick
per house that is dry or ruined. The capacity ceiling is applied **upward only** —
when capacity collapses the town empties household by household instead of
evaporating in a single tick.

Since batch 2 two town-wide rules sit on top of that:

- **A cap on new arrivals** (`tick.arrivals`, newcomers per 10 days by current
  population: 29 from 0, 19 from 100, 15 from 300, 12 from 600). Trade goods raise
  it by `growth_bonus_per_category` for each home they reach, up to the rate, so
  one more unsouked house never slows a town. The cap applies only **above the
  town's peak**: people lost to a mistake come back at the old per-house rate.
- **Losses follow how full the town was at its best.** A day's loss is one per
  dry, ruined or unordered house, times `min(1, peak / room)`, rounded up, where
  `room` is what all the houses together hold. A town that has filled its houses
  behaves as before; one that laid far more houses than it has people for empties
  in about as many days, not several times faster.

Since batch 5 unmet demands and the tax setting also scale the cap (below). Like
the cap, they touch only growth above the peak.

### Size tiers
Small, medium and large apply to housing, the souks, watchtower, hakim, mosque and
school.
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
and the mosque (since batch 5 the school and the city hall too) — every structure whose geometry actually has a front: the stall's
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

### Homeless residents leave
If more people live in a town than its houses have room for, a share of the
overflow (`tick.homeless_leave_share`, 0.25, rounded up) leaves each day. Room
counts every house, dry and collapsed ones included, so ordinary neglect empties
a town at exactly the speed it did before: only removing houses creates
overflow. It applies in both modes (a relaxed town cannot fall either way).

This closes a dodge: with no houses at all nothing used to shrink, so clearing
every house froze the population and the fall never started. With everything
demolished, 36 people take 11 days to leave, 120 take 15, 1,000 take 22 and
5,000 take 28. That is not quicker than neglect (a town of small houses loses one
person per house per day and is empty in about 12); it only has to reach zero.

The player is told. While more people live in a town than its houses hold, the
alert card says how many have no home (it takes the place of the quarter
diagnosis); with no house at all in a town that can fall, it adds that the town
falls after `fall.grace_days` empty days. A town that can fall and is opened with
people but no house starts paused with the same warning, so one saved frozen
before this change does not drain away unseen.

### Modes, ranks and the fall

Phase one (2026-12-22/23) gives a town a mode, a ladder to climb and, in one
mode, an ending. `config/sultanate.php` is the source of truth for every number
below; this section says what the rules are and why, not the figures' last digit.

**Modes are a rule switch on one engine.** A town's `mode` is chosen at founding
and never changes. `config('sultanate.modes')` holds, per mode, three flags and
nothing else — there is no second set of economy numbers:

| Mode | `ruin` | `can_fall` | `ranked` |
|---|---|---|---|
| `survival` (default; every existing town) | true | true | true |
| `relaxed` | false | false | false |

- **`ruin: false` caps decay one day short of ruin.** `advanceDecay` takes the
  ceiling `ruined_at - 1` in relaxed mode, so a neglected house gets as bad as
  it can — it reads **Failing** in the inspector, not Cracking — and never
  collapses to rubble. Water still mends it, because it never reaches the rubble
  state that the decay pass treats as final.
- **`ranked: false` keeps a town off both leaderboards.** `Town::scopeRanked`
  reads the flag from config rather than naming a mode. A relaxed town is still
  listed on its owner's dashboard and fully playable.
- A stored mode string that config no longer knows plays by the default mode's
  rules (`boot.modeRules`), rather than crashing the page.

**The fall (survival only).** The client counts consecutive days at population 0
and, once the town has ever reached `fall.min_peak` (12, one household) and has
sat empty for `fall.grace_days` (5), declares the fall and posts `fallen: true`.
The peak condition is what keeps a brand-new, still-empty town from reading as a
lost one. The server does not take the client's word: it sets `towns.fallen_at`
only when the mode's `can_fall` is true, the *clamped* population is 0 and the
server-side peak is at least `min_peak`. Otherwise the flag is ignored and the
save is an ordinary one — a 4xx here would be fatal to the client.

- **An empty town opens paused.** A survival town that is already empty, and has
  peaked high enough to fall, would be lost within 300 seconds of being
  opened at 1×. It opens with the clock stopped and a status line saying so;
  building works while paused, and the player starts the clock. In play, the
  status line gives the days left when a town first empties.
- **A fall is final.** Any later save to a fallen town returns `423`. The one
  exception is a repeated `fallen: true`, which returns `200` and writes nothing,
  so a lost reply on the fall save cannot leave the client showing an error. Both
  checks run before validation and again under the row lock, so a stale
  `save_version` cannot turn the repeat into a `409`.
- **The client stands down.** After the fall save succeeds the saver stops. The
  build panel is hidden, the speed buttons are disabled, nothing can be placed or
  demolished, and a card (no scrim) shows days survived and peak population. The
  map stays pannable and the inspector and ledger stay open: a fallen town can
  still be looked round.
- **The dashboard keeps the record.** A fallen town's card carries a "Fallen"
  badge, "Stood N days · Peak pop N" in place of the live figures, and a **View**
  link in place of Enter. It can still be deleted.

**Ranks derive from peak population.** `config('sultanate.ranks')`:

| Rank | Peak population | Unlocks (`rank` on the placeable) |
|---|---|---|
| Hamlet | 0 | road, housing plot, water channel, well, date souk, date grove, watchtower |
| Village | 100 | meat souk, wool souk, fish souk, livestock farm, camel yard, fishing dock, school, city hall |
| Town | 300 | hakim's house |
| City | 600 | friday mosque, and the `large` size tier |

- **Peak, never current.** The rank is read from `max(stored peak, live
  population)`, so it cannot flicker down when a town shrinks. Dropping below 600
  after reaching City keeps the mosque and the large tier open.
- **Ranks never take anything away.** They gate *new placement* only; buildings
  already standing stay standing whatever the peak says.
- **The large tier unlocks on peak too.** `sizes.large.min_pop` (600) used to be
  compared with live population; it is now compared with peak, for the same
  reason, and so that "City" and "the biggest plots" arrive together.
- **The hamlet set covers the whole core loop** — water, tax and order — so a
  first-time player is never locked out of the opening. Both modes see the same
  ladder.
- The HUD shows the rank, a bar to the next rung and what it unlocks (a 208 px
  strip, `w-52`, in the top bar). Crossing a rung during play shows a banner that
  hides after 6 s; loading an already-ranked town shows none. Locked build
  buttons are disabled and say "Unlocks at {rank} ({n} population)".
- **The gate is enforced by the client.** Since batch 1 the server also checks
  rank, size and level on every new build, but in shadow mode: it logs and stores
  the build anyway (see "What was built" below and §11 item 4b).

**Save ceilings: clamp, never reject.** `App\Support\SaveCeilings` (pure maths, no
database, request or clock) bounds what an autosave may claim by what an honest
client could have produced since the stored save, using `save_limits` and the
tick constants. `TownSaveController` stores `min(posted, ceiling)` and logs
`save clamped` with the town id and the fields touched.

| Field | Ceiling |
|---|---|
| `tick_count` | stored + elapsed seconds × (1000 / `tick.ms_per_day`) × `max_speed` + `slack_ticks`; elapsed runs from `last_saved_at`, or `created_at` before the first save |
| `treasury` | stored + ticks gained × the daily-tax maximum × `treasury_slack` − the cost of what was built since the stored save. The tax maximum is taken over the stored tiles plus the newly bought ones |
| `population` | the lower of stored + ticks gained × growth per tick (every home at full category bonus) and the capacity of the more generous layout; never below the stored figure |
| `peak_population` | the same population ceiling; examined only when the posted peak is above the stored one |

For ticks and population only *increases* are limited. The treasury is different
since batch 1: a save that bought something must show the coins gone, so a figure
lower than the stored one can still be clamped. The server counts the whole
catalog's categories and every home as earning, so the income part is an upper
bound that honest play does not reach.

*Why clamp and not reject:* `save.js` treats every 4xx as fatal and stops
autosaving for the session, so a refusal on a bad estimate (a throttled tab, a
clock skew, a fast-forward) would silently end an honest player's saves. A
clamped save carries on, a cheater loses their gains on reload, and an honest
player at worst loses a sliver. Replaying the tick in PHP would have been the
alternative and was rejected as a second copy of the sim to keep in step.

**What `peak_population` is, precisely.** The client now posts its in-memory peak
with every autosave (it used to post only the live population, so a peak reached
and lost inside one 15 s window was never seen). The server stores
`max(stored peak, clamped posted peak, clamped population)` and never lowers it.
What that guarantees: a doctored request cannot raise the stored peak by more
than the ceilings allow, which bounds the *rate* — real elapsed time at top speed
— and the *size* — the homes in the posted layout. What it does **not** guarantee:
the layout, the tick and the economy are still the client's, nothing checks a
posted layout against its treasury or its rank, and the server does not replay
the sim. "Tamper-resistant" here means "bounded by the ceilings", not "proved".
Offline time counts toward the ceilings, so the bound is elapsed time plus the
posted layout: the boards are bounded, not cheat-proof.
Day length is `config('sultanate.tick.ms_per_day')` (60000) because the server now
needs the same number the loop uses.

### Building levels
Houses and the four souks can be upgraded from level 1 to 3 in the inspector.
The numbers are in §7. Level 2 needs Village, level 3 needs Town (peak
population, like every other lock). A building must also be working: a house
watered, roaded and standing; a souk with at least one standing house in reach.
There is no refund and no downgrade. Levels behave the same in relaxed and
survival.

A souk's level also raises the tax of the houses it covers (+10% at level 2,
+20% at level 3). The best covering souk wins; bonuses never stack, so more
stalls still do not multiply money.

**The server checks cost and rank, not the working condition.** Whether a house
is watered or a souk has a customer is the client's sim; the server does not
replay it (§11 item 4m).

Level is a column on the anchor tile. A posted tile with no `level` is stored as
1, so only a client older than this batch could strip upgrades, and such a tab
cannot own any without first being refused with a 409.

### Town state
`towns.state` is a JSON object with a version beside it, for progress that later
batches add (goals first). `App\Support\TownState` is pure: a schema of allowed
keys, each owned by the client or the server, an upgrade chain between versions,
and a sanitiser that drops what it does not know and caps the size at
`save_limits.state_max_bytes` (16 KB), applied to client keys only. Server keys
are kept as stored, and a stored version newer than the code's is left alone.
Nothing is ever rejected. The schema holds
four server keys, `goals_done`, `goals_pending`, `supply_from` and
`demands_from`, which a `state` posted by a client can neither write nor drop,
and one client key, `tax_level` (batch 5).

### Goals
`config('sultanate.goals')`, judged by `App\Support\Goals` (pure) on the stored
layout and peak population after every accepted save. Three chains; the panel
shows the first open goal of each.

| chain | goal | coins |
|---|---|---:|
| people | reach 50 / 100 / 300 / 600 / 1,000 people | 100 / 150 / 300 / 600 / 1,200 |
| building | 10 houses, 25 houses, souks for three different goods (Village), 50 houses | 100 / 200 / 300 / 400 |
| upgrading | 1 and 5 buildings at level 2 (Village), 1 and 5 at level 3 (Town) | 200 / 400 / 500 / 900 |

13 goals, **5,350 coins** in all. `scripts/pacing.mjs` fails if that reaches 15%
of the tax the scripted player takes on the way to 1,000 people; today it is
0.4%, 0.6% and 0.4% on the three pacing maps. Rubble counts as neither a house nor an upgraded building. Both
modes have the same goals and the same pay.

**Paid exactly once.** Coins live in the client's treasury, so the server cannot
just add them. Instead:

1. A save that meets a goal puts its id in `goals_done` (never removed, so a
   goal pays once) and its coins in `goals_pending`.
2. The boot JSON and every save reply list what is pending. The client adds the
   coins to its treasury and remembers the id in the same step, so no save body
   can carry one without the other.
3. Each save sends `claimed`, the remembered ids. In the one update that stores
   the treasury, the server drops those ids from `goals_pending` and lets the
   treasury ceiling rise by their coins.

A lost reply or a closed tab leaves the reward pending for the next load; a
second or stale tab gets the usual 409 and writes nothing; a repeated request
finds the id already retired. A forged `claimed` adds nothing: only a pending id
counts. A fallen town is never paid. The migration
`2026_12_23_120000_mark_goals_already_met` marks what existing towns had already
met as done, paying nothing; run it with nobody playing.

### The map
A new town is founded on a 50×50 map (`config('sultanate.world')`) with a river
and a few hills, and owns the middle 30×30: blocks 6, 7, 8, 11, 12, 13, 16, 17
and 18 of the 25 blocks of 10×10. Founding asks for no size.

A cell is buildable, river or hill (`.`, `r`, `h`; not `water`, which is the
channel tile). Nothing stands on river or hill, roads and channels included, and
there are no bridges. `App\Support\Terrain` (pure) generates it once, from a
seed, and the string is stored on the town, so a later change to the generator
leaves standing towns alone. The client gets it in the boot JSON as `world`;
there is no generator in JS.

- The river runs the length of the map, parallel to one side, 2 cells wide. Its
  bank moves by at most one cell, at most once every `river_run` (4) cells. It
  runs through or along the starting square and never cuts it.
- 12 round hills are tried. One that would cover the river is left out; so, on a
  new town, is one that would leave less than 80% of the starting square
  buildable, split that square's buildable cells or cut them off from the river,
  or leave a block with nothing to build on.

A town with `map` NULL is an **open grid**: everything buildable, nothing to buy.
`Town::startFor` makes one when a size is passed; the hero and most tests use it.

**Towns from before maps** were moved by
`2026_12_23_130100_move_towns_onto_maps`: a 50×50 map (larger if the town needed
it), the old town in the middle, owning the starting nine blocks plus every block
its old ground touches, free. River and hills appear only outside the box around
those blocks, and `save_version` goes up so an open tab cannot write the old
coordinates back. A house's shape and rot rate are hashed from its coordinates,
so the boot JSON carries `world.origin` and a moved town keeps both.

The migration's `down()` shrinks a town back only if it has bought no land and
built nothing outside its old ground. Roll back with `--step=1`: see §11 4z.

### Land
A block can be bought once it shares an edge with an owned one (a corner does not
count). The n-th block bought costs n × 2,000. Nothing is refunded and no save
takes land away. The BUILD panel's "Buy land" outlines the blocks for sale with
their price and asks before spending.

**The server takes the price.** While a purchase waits, the client shows the
price gone, but each save posts the treasury *without* that deduction and names
the block (`buy: [id]`). The server clamps the treasury as usual, takes the price
from the figure it is about to store, and replies `land: {owned, asked}`. The
client adds the block when it is in `owned`, and refunds itself an id that is in
`asked` but not owned. So a lost reply, a reload, a retry or a second tab cannot
charge twice, and a forged purchase always costs the price (a forger can still
post a treasury up to the save ceiling, as before). A block the town cannot have
is skipped and logged `save land ignored`, never refused.

A new build on unowned land, river or hill is logged `save invalid` like the
other legality checks, and stored while `enforce` is off.

### River water
A channel orthogonally next to the river is wet and carries water as if a well
stood beside it: the 9th channel from the bank is wet, the 10th dry. Wells still
matter inland. Houses are never watered by the river directly, only by a channel.
The flood keeps the most reach any source gives each cell, so wells and river can
feed one run in any order, and the placement preview shows the same reach.

### Supply
A souk collects its full tax only when a producer of its good is joined to it by
road. Without one it collects `tick.unsupplied_tax_share` (0.5) of it.

| good | souk | producer | unlocks (souk and producer) |
|---|---|---|---|
| dates | Date souk | Date grove | Hamlet |
| meat | Meat souk | Livestock farm (sheep and goats) | Village |
| wool | Wool souk | Camel yard | Village |
| fish | Fish souk | Fishing dock | Village |

A producer is one cell, with no sizes or levels and no coverage radius. A fishing
dock must have a side on a river cell the town owns, so a town with no river on
its land cannot build one until it buys a block that has some. River water is
not affected: a channel on the bank is fed whoever owns the river.

- **Joined** means road cells run orthogonally from a side of the producer to a
  side of the souk, any length. Any cell of a large souk's perimeter counts.
- **One producer feeds three souks** (`feeds`), of its own good only. Every souk
  counts as one, whatever its size or level. When there are more souks than
  room, the nearest pairs by road are fed first, ties going to the lower souk
  cell and then the lower producer cell, so the answer does not flicker.
- **Derived, never stored.** `Grid#recompute` sets `grid.fed` and `grid.feeding`,
  so removing a road tile starves the souks beyond it at once and the save
  payload says nothing about supply.
- **Best souk wins.** A house pays the highest of `level bonus × (1 or 0.5)`
  among the souks in reach: a supplied level 1 souk beats a starved level 3 one.
- Supply changes **tax only**. Both modes behave the same.

**Grace for old towns.** A town founded before the rule keeps full tax until day
`state.supply_from`, its day when migrated plus `supply_grace_days` (100), set by
`2026_12_23_140000_give_towns_a_supply_grace`. The key is server-owned, so a save
can neither write nor drop it. New towns have none.

**On screen.** A souk's inspector says `Supplied`, or which producer it needs,
with room and joined by road (and during grace, the days of full tax left); a
producer's says how many souks it is feeding. Both leave out the rows that would
read "—". After the grace an unfed souk has a dull awning. An old town shows a
notice with the days left, and opens paused the first time if it has a souk.

**Server.** Producers go through the same cost and legality checks as anything
else; a dock with no river of the town's own beside it is logged `save invalid`
(`river`) and stored, since `enforce` is off. The server does not work out which souks are fed: the
treasury ceiling assumes full tax (§11 4aa).

### Demands
From a rank on, residents ask for a building near their homes.

| from | they ask for | met by | reach (small) |
|---|---|---|---|
| Village (100) | learning | School (new) | 7 |
| Town (300) | health | Hakim's house | 6 |
| City (600) | faith | Friday mosque | 11 |

- A demand starts when the town's **peak** reaches the rank, like the unlocks,
  and never stops.
- A house is reached when it is inside the radius of a building that meets the
  demand (`meets` in config; nothing reads a building's name). Only served,
  standing houses count, **empty ones included**.
- The one effect is on the arrivals cap: it is multiplied by
  `0.5 + 0.5 × share`, where `share` is the share of served houses reached,
  averaged over the active demands, and `0.5` is `tick.unmet_demand_floor`.
  Nobody leaves, no money is lost, and regrowth up to the peak is not slowed.
- At the floor the last band, 12 newcomers in 10 days, becomes 6, so some days
  bring nobody.
- The school has sizes and no levels, and keeps no order. The hakim and the
  mosque keep counting toward order as before.
- There is no police or clinic building: the watchtower's Order number is
  safety. Both modes behave the same.

**Grace for old towns.** A town founded before demands is not slowed until day
`state.demands_from`, its day when migrated plus `demand_grace_days` (100), set
by `2026_12_23_150000_give_towns_a_demand_grace`. The key is server-owned. New
towns have none.

**On screen.** A demands panel above the goals lists each active demand with the
houses not reached, and by how much arrivals are slowed; it is hidden below
Village and does not need a city hall. A house's inspector says which demands it
is missing. An old town shows a notice with the days left, and does not open
paused.

### The city hall and the tax setting
A city hall (one cell, unlocks at Village) is limited to one per town (`limit`).
Its inspector holds the census (people, room, free places, houses, and houses
reached per demand) and three tax settings:

| setting | tax a house pays | arrivals cap |
|---|---|---|
| Low | ×0.8 | ×1.25 |
| Normal | ×1 | ×1 |
| High | ×1.2 | ×0.75 |

The design said ×0.75 and ×1.25 for tax; 0.8 and 1.2 are used so that a 10-coin
house pays a whole number (8 or 12, not 8 and 13 by rounding). It can be changed
at any time. Without a standing city hall the town is at Normal: the chosen
setting stays stored and applies again when a hall is rebuilt. A town with full
houses loses nothing by setting High, as there are no arrivals to slow.

**Server.** The school and the city hall go through the same cost and legality
checks as anything else; a second city hall is logged `save invalid` (`limit`)
and stored, since `enforce` is off. The treasury ceiling prices a layout holding
a city hall at High, whatever was chosen. The population ceiling needed no
change: demands and the setting only move the cap below what per-house growth
already allows.

### Languages

The site and the game are in English and Modern Standard Arabic. Every page has
a switch; the choice is a cookie (`locale`), so it belongs to the browser, not
the account. It changes no rule, in relaxed or survival.

- The key of a text is its English sentence. English needs no file.
  `lang/ar.json` holds the Arabic for the site and the game alike
  (`lang/ar/validation.php` holds the form errors).
- Pages use `__()` and `trans_choice()`. Config labels are translated on the way
  into the boot JSON (`App\Support\Words`), and the whole list goes with it as
  `words`, read by `t()` in `resources/js/game/i18n.js`.
- A counted sentence holds Arabic's six forms, separated by `|`: zero, one, two,
  few, many, other. Elsewhere the Arabic is worded so that it agrees with any
  number and with a feminine or masculine building name.
- Digits stay 0–9. A signed number inside Arabic is wrapped in Unicode isolates
  in the Arabic value, or the sign lands on the wrong side.
- Arabic pages are right to left, with logical Tailwind classes (`start`,
  `end`). The town map, the speed buttons and `34 / 50` counts are not mirrored.
- Letter spacing is off in Arabic, because it breaks joined letters.
- Town names, player names, server logs and `HTTP 500` text stay as they are.
- `WordsTest` fails if a text in the code or config has no Arabic, if an Arabic
  entry is unused, or if placeholders differ. It reads `__()`, `trans_choice()`
  and `t()` calls with literal text, so a text passed in a variable is not seen.

The city hall button now greys out once the town has one.

### Research
Schools and a library make **research points**. A project costs points and
coins, takes some game days, and gives the town a lasting upgrade. Everything is
in `config('sultanate.research')` and `placeables`.

- **Points a day:** 1 for each standing school, at most 10 counted, and 3 for
  the library. No road or reach needed. Points have no limit.
- **The library** (`library`, one per town) unlocks at Town rank, costs 1,200
  and 30 a day. It answers no demand.
- **One project at a time.** Starting takes coins and points at once: no cancel,
  refund or queue. A project needs the one above it in its branch, and a school
  standing, or the library for the bottom row. Once started it finishes even if
  that building is demolished.

| branch | first (school) | second (school) | third (library) |
|---|---|---|---|
| Water | Deep wells: wells reach +3 | Sealed channels: no channel upkeep | Qanats: wells reach +3 |
| Trade | Market scales: tax +10% | Pack saddles: a producer feeds 4 souks | Tax registers: tax +10% |
| Homes | Lime plaster: house upkeep halved | Caravan news: arrivals +10% | Courtyard houses: room +15% |
| Services | Watch beacons: watchtower reach +2 | Herb gardens: hakim reach +2 | Great teachers: school and mosque reach +2 |

**Server.** `App\Support\Research` counts the points from the days passed and the
buildings in each save, finishes a project whose day has come, then handles a
start: in that order, so the next project of a branch can start in the same
save. A start is posted as `research: <id>` with the treasury as it was before
the click, like buying land; the reply says what was granted, and a refusal is
never a 4xx. State is `research_points`, `research_done`, `research_now` and
`research_ends`, all server-owned. `SaveCeilings` counts the tax and capacity
effects of finished **and running** projects, so an honest save is not cut back.

**Client.** `research.js` holds the effects and the purchase, `tree.js` draws the
panel. Effects go through the paths that already exist (`Grid#multipliersOf`,
`upkeepOf`, `_sources`, `_supply`, and the arrivals cap in `tick`).

### Events and day/night
From Town rank a town gets **robbers** and **sandstorms**, taking turns. Figures
are in `config('sultanate.events')` and §7.

- **When.** The first is at least 30 days after a save first reaches Town, then
  one every 30 to 39 days, with a 3-day warning. The day and the order come from
  the town's id and the event's number, so reloading changes nothing. Days pass
  only while the page is open. A fallen town has none.
- **Who is exposed.** Every standing house, empty ones included, outside
  protection: a watchtower's reach against robbers; a palm garden's reach, or
  boarding up, against sand. A large house counts by its top-left cell. The
  garden now unlocks at Village, so shelter can be built first.
- **Boarding up** is one button on the storm warning, 10% of each exposed house's
  building price. It covers the whole town for that storm, later houses included,
  and cannot be undone.
- **The strike, in survival.** Robbers take 3 days' tax from each exposed house,
  never taking the treasury below 0. Sand adds 140 decay to each, never enough to
  collapse it. Both wreck one in five of the exposed houses (rounded up), never
  the last standing house. Sand also slows newcomers for 5 days, by up to half,
  by the share still exposed.
- **In relaxed** nothing is stolen, damaged or wrecked: both events only slow
  newcomers. As with demands, slowing does not touch regrowth up to the peak.
- **A damaged house pays no tax until it has mended.** This covers all decay, so
  a house recovering from a dry spell also pays nothing until it is whole. It
  still houses its people.

**Where it runs.** `events.js` is pure and the browser works out every strike;
nothing is replayed by the server. State is `events_from` (server-owned, set once
by the save that first reaches Town, sent in the boot JSON and the save reply)
and `boarded_for` (client-owned, the storm day paid for, posted with every save).
The strike and the day count are saved together, so each strike happens once.

**Day and night** is look only, and one cycle is one game day (changed
2026-12-24: it was six, which left the sky out of step with the day number). The
day starts at midnight; a clock under the town's name shows the time in
ten-minute steps, from the part of the day that has passed (`sky.js`). The sun
crosses at a steady pace from 05:00 to 19:00 and the moonlight takes the same
road back (it used to swing round the town in about two seconds at dusk). Night runs from about 19:30 to 05:00,
dark and blue, and lighter while the game runs at 8x, where a day lasts seven and a
half seconds. Houses with water and a road light their windows and a door lantern;
dry, roadless and ruined ones stay dark. The time of day is not saved with the
town: the browser keeps it (`localStorage`), and a new browser starts the day at
midnight. No rule reads any of it. After a sandstorm the view is hazed for that
day, as dark as the hour.

### The tutorial town and one city
A new player is offered a **practice town** on the dashboard, above the founding
form; using the form instead skips it.

- It is a third mode (`tutorial`): no ruin, no fall, not ranked, no goals, events
  or demands, and not in the mode picker. A 14x14 open grid, 6,000 coins, only
  the small size, and seven buildings. Figures are in
  `config('sultanate.tutorial')`.
- **Seven steps**, in order: a road, a well, a channel from it, two houses with
  water and road, a date souk that reaches one, a date grove that feeds it, a
  watchtower over two. `tutorial.js` judges them from what stands, so demolishing
  unticks a step and a reload loses nothing. All seven show "Found your city".
- **One standing city per account.** Fallen towns and the practice town do not
  count. Accounts that already held several keep them all.

### Touch and screen size
A tap places, selects and buys land (`gesture.js`: one finger, under 12 px of
drift; 6 px for a mouse). Two fingers only move the camera. A long press does not
cancel the held tool; tapping the tool again does. **Under 1000 px wide** the game
page asks for a bigger screen or a tablet held sideways, and no day passes.

### Accounts and error reports
- **Forgot password** sends a link, good for 60 minutes, in the language of the
  request. The answer is the same whether or not the address has an account. The form takes two seconds either way, and a mail that
  cannot be sent is only logged.
- A reset signs out every session still open with the old password; an open game
  there stops saving.
- Sign-in, reset requests and registration each allow 5 a minute.
- In production the app answers only to `APP_URL`'s host.
- The game page sends script errors and a stopped autosave to the server log, at
  most 5 a page. `docs/deploy.md` says how to be messaged about them.
- **Low tax warning:** the city hall panel says how much a day the town would
  lose at Low, whenever that is more than nothing.

### What was built: spend accounting and shadow checks
On every autosave the server diffs the posted tiles against the stored ones
(`App\Support\SaveSpend`). A tile counts as bought when its placeable, size or
level differs; an upgrade costs the step, anything else the full price, because
nothing is ever refunded. That spend comes off the treasury ceiling, so a
request cannot add a building and keep the money.

**Why honest play lands at or under the ceiling.** An honest client's treasury is
the stored figure, plus tax on the days that passed, minus upkeep, minus every
purchase. Purchases it kept are exactly what the diff charges (the same rounding
as the client's), and purchases it did not keep only lower the client's figure.
Tax, residents, growth and peak are bounded by every house that was standing at
either end of the window: the stored tiles plus the new ones (a house only raised
a level counts once, at the new level), so building replacements before
demolishing the old houses is covered. Tests pin buying, buying and demolishing inside one
window, upgrading, several purchases at once, a negative treasury, and the exact
paused case.

**What it cannot see.** Income is bounded, not replayed. A building put up and
torn down between two saves is in neither picture; torn down and rebuilt the same
on the same cell it is not charged. Rank is judged at the peak as of the save,
not at the moment of building. A contrived window at top speed (build, earn for
days, tear down, and buy something else, all between two saves) could still be
clamped.

**Legality is shadow only.** New builds outside the grid, overlapping another
footprint, above their rank, size gate or level gate are logged as
`save invalid` with the town and coordinates, and stored unchanged.
`save_validation.enforce` is `false`; §11 item 4n lists what to fix before
turning it on.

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
| souk ×4 (meat/wool/dates/fish) | 220 | 5 | 4 | tax |
| producer ×4 (grove/farm/camel yard/dock) | 250 | 4 | — | supply |
| hakim | 300 | 16 | 6 | order, health |
| watchtower | 480 | 24 | 8 | order |
| mosque | 850 | 38 | 11 | order, faith |
| garden | 45 | 2 | 2 | order |
| school | 400 | 12 | 7 | learning |
| city hall | 600 | 20 | — | census and tax; one only |

Tax 10/house · starting treasury **3,000** · default tier **small**

Every number in that table is the price of a **small** one, because small is the
1.0 anchor *and* the tier a freshly picked tool starts on. That is what makes the
figure the BUILD panel prints beside each placeable the figure you actually pay.

Starting treasury was 1,500, which bought a well and two houses and then made
the opening minutes a wait for tax rather than a build. 3,000 covers the whole
opening a player should be able to lay — a well (350), the channel to carry it
(100), a date souk to collect from (220), the date grove that supplies it (250),
a short street (80) and six houses (360), 1,360, or about 1,430 with a few more
road and channel tiles — with room to make a mistake and dig again.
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
the radius of anything else, on a map 50 wide. It is not a win button — 9,350 to build and
418/day to run, against roughly 780/day gross from a 78-house town, and gated at
600 population. It is the end of a ladder that is priced consistently all the way
up, and it is cheaper per covered cell to build several small ones.

### Building levels

| | step price (× catalog cost at that size) | residents | tax paid | upkeep | souk reach | souk tax bonus | rank |
|---|---|---|---|---|---|---|---|
| level 1 | — | ×1 | ×1 | ×1 | ×1 | — | Hamlet |
| level 2 | 0.75 | ×1.5 | ×1.5 | ×1.5 | ×1.25 | +10% | Village |
| level 3 | 1.0 | ×2 | ×2 | ×2 | ×1.5 | +20% | Town |

A small house: 60 to build, then 45 and 60 to upgrade; 12 → 18 → 24 residents,
10 → 15 → 20 tax, 2 → 3 → 4 upkeep. A small souk: 220, then 165 and 220; reach
4 → 5 → 6; upkeep 5 → 8 → 10 (rounded per building).

**Payback is deliberately slower than building.** A new house repays in 7.5 days.
The step to level 2 repays in 11.25 and the step to level 3 in 15, on every size,
because an upgrade needs no land, road, channel, souk or patrol. `EconomyTest`
pins both figures. A souk's reach grows no faster than its price (radius² stays
under the cumulative cost), the same rule the size tiers follow.

### Land

| block bought | 1st | 2nd | 3rd | … | 16th | all 16 |
|---|---|---|---|---|---|---|
| price | 2,000 | 4,000 | 6,000 | … | 32,000 | **272,000** |

Only bought blocks count towards the next price, never the free ones. A block is
100 cells.

### Pacing baseline (2026-12-23, measured before tuning)

`node scripts/pacing.mjs` plays a scripted new survival town with the real grid
and tick: small tier, hamlet placeables, no upgrades, one plot at a time with
what it needs.

| map | 100 pop | 300 pop | 600 pop | 1000 pop |
|---|---|---|---|---|
| small 16×14 | day 4 | day 11 | day 20 | day 30 |
| medium 24×20 | day 4 | day 10 | day 21 | day 31 |
| large 34×28 | day 4 | day 10 | day 20 | day 31 |

A day is 2 seconds at 1×, so day 20 is 40 seconds. The script buys between days,
as a paused player could, and counts no clicking or thinking time: these are best
cases, and a real player is limited by the roughly 200 placements, not by the
economy. Read the day column.

**All the climbs are too fast; none is too slow.** Village on day 4 is the worst:
the meat and wool souks unlock before the opening is finished. City on day 20
means the top of the ladder arrives in under a minute of clock time. Treasury
stays low throughout (185 to 770), so money does bind, only briefly. Upgrades
give coins a second use but were not part of this run. Nothing was tuned in
batch 1.

### Pacing after the retune (batch 2)

Targets approved by the owner on 2026-12-23: days 30 / 120 / 300 / 600 for 100 /
300 / 600 / 1,000 people, within 25% on every size. The change is one new lever,
the town-wide arrivals cap (§6 "Population"); no price, tax, upkeep or capacity
moved, so every payback figure in this section stands.

| map | 100 pop | 300 pop | 600 pop | 1000 pop |
|---|---|---|---|---|
| before, any size | day 4 | day 10–11 | day 20–21 | day 30–31 |
| after, any size | day 30 | day 122 | day 296 | day 585 |

That was 1, 4, 10 and 20 minutes of clock time at 1×, with 2-second days; with
the 60-second days set on 2026-12-24 it is about 30 minutes, 2 hours,
5 hours and 10 hours. The cap alone sets the pace,
so **money stops binding**: tax is per house and the longer climb is long, and the
scripted player sits on hundreds of thousands of coins by 1,000 people. It also
means large plots no longer fill more slowly than small ones once a town is
grown. Both are left for the owner (§11).

Since batch 3 the script plays the starting square of generated maps (terrain
seeds 1, 2 and 3), leaves empty the plots whose road, channel run or house cell
is river or hill, and buys no land.

| map | 100 pop | 300 pop | 600 pop | 1000 pop |
|---|---|---|---|---|
| seed 1 | day 30 | day 122 | day 296 | day 585 |
| seed 2 | day 30 | day 122 | day 296 | day 585 |
| seed 3 | day 30 | day 122 | day 296 | day 585 |

The days matched batch 2 because the arrivals cap still set the pace. The player
ended with 0.9 to 1.0 million coins, so all the land (272,000) took only part of
the late surplus.

### Supply (batch 4)

| | cost | upkeep a day | feeds | rank |
|---|---|---|---|---|
| Date grove | 250 | 4 | 3 souks | Hamlet |
| Livestock farm, Camel yard, Fishing dock | 250 | 4 | 3 souks | Village |

Unsupplied share 0.5, grace 100 days, at most 3 goods speed growth. These are the
starting figures of the design; pacing needed no change to them.

A grove pays for itself quickly: a fed small house pays 10 and an unfed one 5, so
a souk over six houses gets 30 a day more from a grove that costs 4 a day to run,
repaying its 250 in about 10 days. Fed to capacity, a producer adds about 83 coins and 1.3 a day
to each souk's 220 and 5.

Since batch 4 the script's player joins its road rows with one road column, buys
a date grove with any souk that would leave one unfed, and has no grace. The run
fails on an unfed souk or a treasury below 0.

| map | 100 pop | 300 pop | 600 pop | 1000 pop |
|---|---|---|---|---|
| seeds 1, 2 and 3 | day 30 | day 122 | day 296 | day 585 |

The treasury never ends a day below 87.

| at 1,000 people | seed 1 | seed 2 | seed 3 |
|---|---|---|---|
| date souks / groves | 29 / 10 | 19 / 7 | 25 / 9 |
| groves, coins to build | 2,500 | 1,750 | 2,250 |
| groves, upkeep paid since founding | 20,900 | 14,684 | 19,436 |
| both, as a share of all tax taken | 1.5% | 1.8% | 1.5% |
| grove upkeep a day / net income a day | 40 / 1,734 | 28 / 901 | 36 / 1,562 |
| grove upkeep as a share of net | 2.3% | 3.1% | 2.3% |
| treasury | 857,287 | 441,034 | 802,903 |

**Producers take 2 to 3% of a late town's surplus**, so they are not a late money
sink. The treasuries are lower than batch 3's (0.9 to 1.0 million) mostly because
this script lays each road row straight out from its column and leaves out the
plots behind a hill: seed 2 ends with 172 houses, against 292 for batch 3's
script. It builds date souks only; a town that builds other goods over the same
houses pays for their producers too.

### Civic life (batch 5)

**One figure was tuned: school upkeep, 18 → 12 a day.** Cost stayed 400,
`tick.arrivals` and every other number are unchanged. With 18 the script's main
run stopped in debt on day 544 of seed 1, at 300 people (Town rank), with a net
of −12 a day. At Village the river leaves seed 1's
first houses in one long line, which needs three schools; with the hall that was
74 a day against a net of about 85. At cost 400 every upkeep from 14 up put a
seed in debt and 8 to 13 passed; a cost of 300 only moved the edge to 15, so the
cost stayed. 12 leaves one coin of margin. (At 6 and below the script fails for
a reason of its own: it demolishes an occupied house in a full town.)

`node scripts/pacing.mjs` now keeps a city hall from Village and meets every
demand at Normal tax: before the next plot it buys, one at a time, whatever
leaves no served house unreached. It demolishes a house to make room when that
reaches at least two more houses than any free cell does, or no free cell
reaches any. It also leaves a plot
empty when no grove can reach its new souk, where it used to stop with an error.
With the civic buildings switched off, this script reproduces batch 4 exactly.

| demands met, Normal tax | 100 pop | 300 pop | 600 pop | 1000 pop |
|---|---|---|---|---|
| target (±25%) | day 30 | day 120 | day 300 | day 600 |
| seed 1 | day 30 | day 126 | day 300 | day 590 |
| seed 2 | day 30 | day 130 | day 304 | day 594 |
| seed 3 | day 30 | day 123 | day 297 | day 586 |

No day ends in debt (the lowest treasuries are 26, 52 and 139). A demand was
unmet on 36, 60 and 12 days while the player saved for its buildings, and 6, 3
and 11 houses were demolished to make room.

Reported, not held to the targets:

| | 100 pop | 300 pop | 600 pop | 1000 pop |
|---|---|---|---|---|
| every demand ignored, seeds 1, 2 and 3 | day 30 | day 213 | day 560 | day 1140 |
| Low tax, seed 1 | day 30 | never | never | never |
| Low tax, seed 2 | day 30 | day 130 | never | never |
| Low tax, seed 3 | day 30 | day 106 | day 244 | day 476 |

Ignoring demands about doubles the climb (1,000 people on day 1,140, not about
590). Low tax on seed 3 reaches each milestone past Village 14 to 19% sooner.

**On seeds 1 and 2 the Low tax player goes broke.** It sets Low, never changes
back, and buys a school without looking at its daily net. On day 105 of seed 1,
23 houses pay 184 a day against 189 of upkeep (two schools and the hall); seed 2
is 200 against 203 on day 100. At Normal the same houses would pay 230 and 250.
It then buys nothing more and ends 5,000 days with a debt of 24,480 and 14,702.
A real player can set Normal again; nothing warns them to (§11 5a).

| at 1,000 people, demands met | seed 1 | seed 2 | seed 3 |
|---|---|---|---|
| hakims / mosques / schools / city hall | 14 / 5 / 9 / 1 | 11 / 5 / 9 / 1 | 13 / 6 / 10 / 1 |
| coins to build them | 12,650 | 11,750 | 13,600 |
| their upkeep paid since founding | 214,700 | 192,252 | 237,020 |
| both, as a share of all tax taken | 18.3% | 28.2% | 18.9% |
| their upkeep a day / net income a day | 542 / 1,166 | 494 / 401 | 576 / 869 |
| share of the surplus before it | 31.7% | 55.2% | 39.9% |
| of which school and city hall alone | 7.5% | 14.3% | 9.7% |
| treasury (batch 4) | 499,186 (857,287) | 164,031 (441,034) | 474,191 (802,903) |

**The demand buildings take 32 to 55% of a late town's surplus**, far more than
producers' 2 to 3%. Most of it is hakims and mosques, which were optional before;
they also keep order, and the player needs only 1, 2 and 5 watchtowers where
batch 4 needed 5, 5 and 6. Money still piles up (§11 4r). The treasuries are
also lower because the player stops buying houses while it saves for them.

### Research (batch 7)

The twelve projects cost **129,800 coins and 6,665 points**. `scripts/pacing.mjs`
now plays research on the same run: cheapest first, the library bought at 300
people, the projects' effects not fed back. It fails if the twelfth finishes
before day 500 or after day 900.

| seed | first project | twelfth | hours at 1x |
|---|---|---|---|
| 1 | day 73 | day 739 | 8.2 |
| 2 | day 80 | day 828 | 9.2 |
| 3 | day 50 | day 627 | 7.0 |

The player in the script builds schools only to meet demands, so one who builds
10 early is faster. Milestone targets and days did not move. Research takes only
part of a late town's money: at 1,000 people the script's treasury is 97,000 to
432,000 before research. (Figures from the run with events, batch 8.)

### Events (batch 8)

`scripts/pacing.mjs` now plays events: its player boards up for each sandstorm
and builds watchtowers before robbers until no house is exposed, saving up during
the warning. Milestones stay on target and no run held to the targets ends a day
in debt.

| seed | days to 100 / 300 / 600 / 1,000 | robberies / storms | coins stolen | houses wrecked | boarding up | towers | treasury at 1,000 |
|---|---|---|---|---|---|---|---|
| 1 | 30 / 126 / 300 / 590 | 7 / 8 | 0 | 0 | 12,186 | 3,360 | 397,947 |
| 2 | 30 / 130 / 305 / 594 | 8 / 7 | 253 | 4 | 6,288 | 3,360 | 97,266 |
| 3 | 30 / 123 / 297 / 586 | 7 / 8 | 0 | 0 | 12,180 | 1,440 | 431,627 |

The days moved by at most one from the run without events. The money did: at
1,000 people the treasury was 499,186 / 164,031 / 474,191 before.

**Two figures changed while building.** Events from Village (100 people) with
boarding up at 25% left the player in debt on every map: a village earns 20 to 40
coins a day. They now start at Town and boarding up costs 10%.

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
reach must scale by area against its cost, the four souks must stay economically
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
| Autosave, ownership, validation, concurrency, decay/road/size persistence; phase one: the clamps on `tick_count`, treasury, population and posted `peak_population`, `save clamped` logging, the fall (valid, refused for relaxed / non-empty / peak under 12), the 423 lock and the idempotent repeat `200` | `TownSaveTest.php` | 41 |
| Auth, rate limiting, town founding, multi-town, hero pages | `AuthTest.php` | 14 |
| Economy invariants, size-tier invariants, souk-category invariants, per-tier footprint balance | `EconomyTest.php` | 14 |
| Leaderboard metrics and exploits; relaxed towns on neither board | `LeaderboardTest.php` | 9 |
| Founding gives a map and offers no size; mode picker, default and validation, mode badge, a fallen town's record and View link | `TownDashboardTest.php` | 10 |
| Terrain guarantees over 200 seeds, determinism, kept land, founding, the boot `world` | `WorldTest.php` | 8 |
| Buying land: price, adjacency, paid once, junk ignored, builds on unowned land, river and hill | `LandTest.php` | 15 |
| Moving old towns onto maps, rollback, a moved town's `origin` | `WorldMigrationTest.php` | 11 |
| Placement on a map, river water and its reach, buying in the grid, the purchase client, a moved town's looks and decay | `tests/js/land.test.mjs` | assertion script |
| Starter town viability, every watered house is roaded, categories demonstrated, every souk supplied by road, nothing on terrain or unowned land | `SeededTownTest.php` | 9 |
| Mode defaults and `ranked` scope; hamlet can afford the core loop; every placeable names a rank on the ladder | `ModeTest.php` | 5 |
| Boot JSON carries `modeRules`, ranks, fall and `fallen`; unknown stored mode falls back; the page carries the HUD hooks `main.js` binds to (rank strip, banner, fall card); no speed button faster than `save_limits.max_speed`; day length in the boot constants | `PlayBootTest.php` | 8 |
| `SaveCeilings` maths: tick, treasury, population, growth per tick, capacity, size scaling, a maximum-speed play-through passing untouched | `SaveCeilingsTest.php` | 11 |
| Water routing, road requirement, rotation (housing *and* services), autotile masks, preview, sizes, multi-cell placement/anchor resolution/footprint adjacency and coverage at 2×2 **and** 3×3, the nine-offset 3×3 rejection sweep, blocks on a small 12×12 open grid, legacy-save overlap, tick arithmetic, decay (including the relaxed ceiling: stalls at `ruined_at - 1`, never collapses, water still mends it), diagnose, category coverage, resident count, demolish | `tests/js/grid-tick.test.mjs` | assertion script |
| Structure geometry, cell bounds across every mask and wear level, determinism, ghost sizing and the proportional set-back inside every tier's block, souk awnings | `tests/js/buildings.test.mjs` | assertion script |
| Build-panel thumbnail fallback with no renderer available | `tests/js/thumbnails.test.mjs` | assertion script |
| Rank from peak, progress bar, locks and their reason text, unlock lists, the fall counter (grace days, peak condition, reset by any resident), which empty towns open paused, days left before a fall | `tests/js/progression.test.mjs` | assertion script |
| Autosave across a reload: the closing save arriving late, never, or while an autosave is in flight; a second tab is still stopped and never written over | `tests/js/save.test.mjs` | assertion script |
| Supply: broken and re-laid roads, separate networks, capacity, nearest first, large souks, the dock on the river, the unsupplied share and grace, the inspector and notice text | `tests/js/supply.test.mjs` | assertion script |
| The grace migration: set for existing towns, none for new ones | `SupplyGraceTest.php` | 2 |
| Demands by rank, reach and factor, the city hall limit, tax settings in the tick, inspector and upgrade preview, panel and notice text | `tests/js/civic.test.mjs` | assertion script |
| The demand grace migration: set for existing towns, none for new ones | `DemandGraceTest.php` | 2 |

Measured on 2026-12-23 against branch `phase-one-modes-fall-ranks` on the real
machine: `php artisan test` **128 passed, 652 assertions** (`phpunit.xml` uses
in-memory SQLite), and the same 128 / 652 against a throwaway MySQL 8.0.42
database; `npm test` all four scripts "self-check passed"; `npm run build` clean.
The `mode` / `fallen_at` migration was run, rolled back and run again on the dev
MySQL database; all five existing towns came out `survival` / `NULL`.
The leaderboard label fix made after that added one test: **129 / 654** on SQLite.

Batch 1, measured on 2026-12-23 against branch `v1-batch-1-foundation`:
`php artisan test` **183 passed, 900 assertions** (SQLite); `npm test` all four
scripts; `npm run build` clean; `node scripts/pacing.mjs` matching §7. On the dev
MySQL database the migrations ran, the level migration was rolled back one step
and re-applied, and the 8 towns and 4,296 tiles were unchanged.

Checked by hand in the app's built-in Chromium against the built bundle, on two
throwaway towns (`B1 Survival`, `B1 Relaxed`):

| Check | Result |
|---|---|
| Upgrade button: cost, gain, coins spent, level kept across reload | PASS |
| Disabled reasons: rank lock, not enough coins, needs water and a road, no house in reach, max level | PASS |
| A real double-click buys one level | PASS |
| Demolish stays put while the button above it changes state | PASS |
| Extra floor drawn on upgraded buildings; build-panel thumbnails | PASS |
| Ledger balances with upgraded houses (upkeep rows = footer, net = top bar) | PASS |
| Tampered save (treasury +500,000, unpaid large house, unpaid level 3): treasury stored as 11,310 (the ceiling, above the honest 9,757), `save clamped` and `save invalid` logged, builds kept | PASS |
| Honest play at 1x and 8x, building and upgrading, both modes: no `save clamped` or `save invalid` line | PASS |
| Ruin shows no Level row; homeless card; town with no house opens paused | PASS |
| Short window (600 px): inspector scrolls, alert visible | PASS after a fix |
| Touch input, other browsers, widths under 1280 px | COULD NOT CHECK |

Honest play on the test machine found one older bug, 4q in §11.

Batch 2, measured on 2026-12-23 against branch `v1-batch-2-goals`:
`php artisan test` **213 passed, 1,067 assertions** (SQLite); `npm test` all six
scripts; `npm run build` clean; `node scripts/pacing.mjs` matching §7. On the dev
MySQL database the goals migration ran, was rolled back one step and re-applied;
the one existing town got six goals marked done and no coins.

Checked in the app's built-in Chromium on throwaway towns, on the dev server and
on the built bundle (a copy of the app with its own SQLite database):

| Check | Result |
|---|---|
| New survival town shows its first goals; completing one pays once, and a reload keeps it | PASS |
| Several goals at once: one line each in the notice, "4 goals reached — +650" in the status bar | PASS |
| Reload at the moment the notice appears: same treasury, nothing pending | PASS |
| A town that had met goals before the migration is not paid for them | PASS |
| Forged `claimed` and `state` from the console: goal state unchanged, inflated treasury clamped | PASS |
| Play at 1x and 8x, both modes: no `save clamped` or `save invalid` line | PASS |
| Panel at 1280×600 and 1100×600: clear of Upgrade, Demolish and the alert card; under the ledger; collapses | PASS |
| Level 2 goal completed by a real upgrade | PASS |
| Fallen town shows no panel | PASS |
| Level 3 goals, people goals past 300, lost reply and second tab | COULD NOT CHECK by hand (automated tests only) |
| Touch input, other browsers, widths under 1100 px | COULD NOT CHECK |

Batch 3, measured on 2026-12-23 against branch `v1-batch-3-world`:
`php artisan test` **240 passed, 11,875 assertions** (SQLite); `npm test` all
seven scripts; `node scripts/pacing.mjs` matching §7. The sim on a full 50×50 map
(all 25 blocks owned, river in place), under node on the dev machine, medians:

| town | tiles | `tick()` | `place()` | `serialize()` | tiles as JSON |
|---|---|---|---|---|---|
| 527 buildings | 1,017 | 0.57 ms | 0.30 ms | 0.02 ms | 136 KiB |
| every open cell built (1,156 buildings) | 2,246 | 1.15 ms | 0.45 ms | 0.03 ms | 301 KiB |

`advanceDecay()` is about 0.01 ms in both.

Frame rate and save time, measured on 2026-12-23 with `php artisan serve` on
MySQL 8.0.42 (Xdebug 3.3.2 in develop mode), the Vite dev server and the app's
built-in browser at 1280×600. "Buildings" here does not count road and channel:

| town | road / channel | frame rate and frame time | save round trip | save body, characters |
|---|---|---|---|---|
| migrated town, 184 tiles | | 60 fps, median 16.7 ms | 0.64 s | 25,053 |
| full map, all blocks owned, about 520 buildings (426 houses, 98 wells and souks) | 267 / 182 | 60 fps, median 16.7 ms, 95th percentile 16.8, worst 33 | 2.4 s | 133,949 |
| same map packed, about 1,200 buildings (975 houses, 231 wells and souks) | 577 / 441 | about 30 fps, median 33 ms, 95th percentile 50, worst 67 | 5.0 s | 306,464 |

Server time alone with Xdebug off: 1.5 s for the packed town (2,224 tiles), of
which the database is 0.14 s and request validation about 0.57 s; 0.19 s for 184
tiles. A save body passes the 64 KiB `keepalive` limit at roughly 480 tiles, so
closing the tab (not reloading) on a bigger town can lose the play since the last
autosave (§11 4q).

After the final review's two fixes: `php artisan test` **242 passed, 11,882
assertions**; `npm test` all seven scripts; `npm run build` clean.

Batch 4, measured on 2026-12-23 against branch `v1-batch-4-supply`:
`php artisan test` **255 passed, 12,025 assertions** (SQLite); `npm test` all
eight scripts; `npm run build` clean; `node scripts/pacing.mjs` matching §7. On
the dev MySQL database (dumped first) the grace migration ran, was rolled back
one step and run again; the 7 towns' tiles and buildings were unchanged.
The browser check came after (item 7 below).

Batch 5, measured on 2026-12-23 against branch `v1-batch-5-civic`:
`php artisan test` **265 passed, 12,104 assertions** (SQLite); `npm test` all
nine scripts; `npm run build` clean (before the school retune, a config-only
change); `node scripts/pacing.mjs` matching §7. On the dev MySQL database (dumped
first) the demand grace migration ran, was rolled back one step and run again;
the dev town has `demands_from` 448 on day 348. The browser check came after
(item 8 below).

What the automated tests cover is the rules and the endpoint. What they do not cover is
anything that needs a DOM or a GPU — those were checked by hand, under "NOT
verified", items 5 and 6.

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

2. **The takeover panel has no automated test.** The server side has four tests
   including the stale-tab scenario, and `tests/js/save.test.mjs` covers the
   client's 409 handling. The panel itself was seen from a real second tab on
   2026-12-23.

3. **No load testing.** The autosave rewrites the whole grid every 15s, up to
   2,500 tiles on a new town. One player on a full map has been measured (above,
   batch 3: a 5.0 s save round trip on the packed town); several players at once
   have not.

4. **Scene rebuild is wholesale.** Every placement rebuilds all meshes (~1,600 for
   a full town). Flagged in-code with the upgrade path (merge per-cell geometry
   or `InstancedMesh`) but not needed yet.

5. **Phase one in the browser: checked on 2026-12-23** against the built
   bundle (`php artisan serve`), in Chrome at 1536 px and in an emulated
   1000–1280 px viewport. Population and peak states were set with `tinker` on
   throwaway towns, then played.

   - [x] `npm run build` completes with no errors.
   - [x] `npm test` and `php artisan test` are green (128 tests, 652 assertions).
   - [x] **Rank strip fits.** 208 px at 1100 and 1280 px, no overflow, goal text
         unclipped. Needed a fix: the fixed-width strip pushed the Ledger button
         off screen below about 1095 px, and the Town goal line was clipped by
         7 px. Below 1100 px the strip now shrinks and the goal is truncated
         (the tooltip has all of it). A two-word town name wraps at 1100 px.
   - [x] **Rank-up banner.** Shown at 100 / 300 / 600 during play, gone after
         6.0 s each time; no banner when loading a City save.
   - [x] **Locks.** Disabled with "Unlocks at {rank} ({n} population)" on a fresh
         town; enabled live.
   - [x] **Peak, not current.** At City, population down to 0: mosque and large
         tier stayed open, placed buildings stayed.
   - [x] **Relaxed.** Dry house read **Failing**, nothing collapsed by day 199,
         re-digging the channel mended it.
   - [x] **Old empty town.** Opens paused with the full status line (checked at
         1100 px); play starts the countdown; building a house during it showed
         "people are back" and saved. The days-left figure is said once, when the
         countdown starts, and does not tick down (by design, see `main.js`).
   - [x] **Fall card.** Top left, days survived and peak. At 1000 px it covered
         the ledger's left edge; fixed, the ledger now sits above it.
   - [x] **After a fall.** Build panel gone, speed buttons disabled, map orbits
         and pans, ledger and inspector open, no demolish button, Shift-click
         does nothing.
   - [x] **Reload a fallen town.** Card at once, day unchanged, no save request.
   - [x] **Two tabs.** The stale tab's save showed "rejected (423)".
   - [x] **Dashboard.** "Fallen" badge, "Stood 26 days · Peak pop 100", View
         link; the mode picker selects and describes both modes.

   Not checked: touch input, any browser other than Chrome and the app's built-in
   Chromium, and widths under 1000 px.

6. **Batch 3 in the browser: checked on 2026-12-23.**

   - [x] **A new town** shows river, hills and shaded unowned land; all three
         refuse building, with no charge.
   - [x] **River water.** A channel on the bank waters a house with no well.
   - [x] **Buying land.** Offers on exactly the 12 blocks beside the land, a
         corner block refused. The price is taken once, the next price is higher,
         and the block survives a reload and takes a building.
   - [x] **Forged purchases** from the console granted and took nothing, and
         logged `save land ignored`.
   - [x] **Ordinary play** with a purchase at 1x and 8x wrote no `save clamped`
         or `save invalid` line.
   - [x] **The new controls fit** at 1280×600 and at 1100 px wide.
   - [x] **The migrated dev town** kept its buildings, people, treasury and goals
         through migrate, `rollback --step=1` and migrate (row-by-row compare),
         and a copy of it played normally.

   Not checked: the built bundle in a browser; closing a tab on a town whose save
   is over 64 KiB.

7. **Batch 4 in the browser: checked on 2026-12-23,** on throwaway towns,
   before the final review's fixes. An unticked box was not checked in full.

   - [x] A souk with no producer says so, naming the producer, and a house in its
         reach pays 5 a day instead of 10.
   - [x] Joining it to a producer by road supplies it; removing one road tile
         starves the souks at once and the house drops to 5, and relaying it
         restores them. An unfed awning is grey, a fed one coloured.
   - [x] A producer says how many souks it feeds: one date grove fed the 3
         nearest ("Feeding 3 of 3 souks"), not the 4th. A house reached by a fed
         souk paid 10, and the ledger total matched.
   - [x] A dock is refused away from the river (message and rust ghost) and
         built on the bank. It was also refused on an unowned bank ("that river
         is not yours — buy its land first"), then placed after buying the block
         and saved.
   - [x] A new town can found, supply a date souk and earn more than it spends.
         Founded from the dashboard, it showed no grace notice.
   - [x] A copy of an old town opens paused with the notice, keeps full tax for
         the grace days, and drops to half after them. A copy of the dev town
         opened paused with the notice (100 days) and the status "souks now need
         supplies — read the notice, then press play", still paused on a reload
         before play. A copy with 3 days of grace counted 3, 2, 1; the notice
         went, tax halved from 250 to 125 a day, the souks greyed with no edit,
         and the ledger net matched the top bar.
   - [x] Play at 1x and 8x wrote no new log lines.
   - [ ] The Supply panel group, the inspector row and the notice fit at
         1280×600 and 1100 px wide, with a souk selected and the alert card up.
         *Panel entries, notice, ledger, goals and alert card do not collide.
         With a souk selected and no alert card, Upgrade is in view at 1280×600;
         with the card up it is below the panel's fold and needs a scroll
         (§11 4ae).*
   - [x] Landing and sign-in scenes still draw souks with coloured awnings.

8. **Batch 5 in the browser: checked on 2026-12-23,** on throwaway towns, on the
   local dev server.

   - [x] A new town shows no demands panel; the school and city hall are locked
         until Village.
   - [x] The school demand appears on reaching Village, and building schools
         shrinks it: from 28 to 6 of 28 houses not reached, and the slowing from
         30% to 11%. The house inspector shows "Missing".
   - [x] Arrivals are slower with the demand ignored: in ten days from 360 people
         the grace copy gained 22, the unprotected copy 15.
   - [x] A city hall can be built once and no more.
   - [x] Low, Normal and High put the ledger's income at 248, 310 and 372 in one
         town; High survives a reload; with the hall demolished the setting reads
         Normal, and a rebuilt hall returns to High.
   - [x] A copy of the dev town on its grace shows both notices, lists demands and
         is not slowed; when the grace ends the notice goes and slowing starts.
   - [x] Play at 1x and 8x at each tax setting wrote no `save clamped` or
         `save invalid` line.
   - [x] The landing and sign-in scenes render without console errors.
   - [x] The new panel entries, panels and notices fit at 1280×600 and 1100 px
         wide, with the alert card up. *At City rank the top-centre notices first
         overlapped the demands panel. Re-measured after the fix, on 2026-12-24:
         a City-rank town on its grace, 600 px high, at 1024, 1100 and 1280 px
         wide, with three demand lines, both grace notices, the alert card and
         the buy-land card up. No panel, notice or card overlapped another, and
         Buy and Cancel fitted inside the card.*
   - [ ] The school's and city hall's box shapes and thumbnails read as
         buildings. *Both have rendered thumbnails in the build panel and shapes
         on the map; whether they read as buildings is the owner's call.*

   Not checked: relaxed mode in the browser; a fallen town.

9. **Batch 6 in the browser: checked on 2026-12-24,** on a throwaway account and
   town, on the local dev server.

   - [x] Arabic landing, sign-in, registration, dashboard and leaderboard are
         mirrored; the only Latin text left is the switch and typed names.
   - [x] Empty registration shows the form errors in Arabic.
   - [x] The game at 1024 and 1280 px: top bar, build panel, inspector, ledger,
         demands, goals, alert card, status line and buy-land card. The first
         check at 1024 px clipped the top bar and showed `34 / 50` reversed;
         both are fixed.
   - [x] A city hall greys its button once built, and saving works in Arabic.
   - [x] English looks as before at 1024 and 1280 px.
   - [ ] The Arabic wording has not been read by a second person.

   Not checked: widths under 1024 px; relaxed mode; the fallen card, rank-up
   banner and takeover card in Arabic (covered by `WordsTest` only).

---

9. **Batch 7 (research), in a browser on 2026-12-24** on a throwaway town,
   both languages, 1024 and 1280 px: the tree and its states, a start taking
   coins and points, a reload while running, finishing with its notice (tax 40 to
   44 a day; house upkeep 2 to 1), building the library by clicking the map, a
   library project, and 108 residents growing to 126 and kept by the server, with
   nothing logged. The in-app pane was hidden, so the frame loop was driven from
   a timer. Found and fixed: at 1024 px the new button squeezed the rank strip to
   22 px; Ledger and Research now stack below 1100 px. **Not seen in a browser:**
   a refused start, research together with a land purchase (both covered by
   tests), and the wider reach rings on the map.

10. **Batch 8 (events, day and night), in a browser on 2026-12-24** on six
    throwaway towns in a throwaway database, both modes, the frame loop driven
    from a timer. Seen: the warning 3 days out dropping 8× to 1×; marks and card
    agreeing; a second watchtower taking the card from 30 houses and 900 coins to
    14 and 420; Watched and Sheltered in the inspector; boarding up for 144, still
    held after a reload, and the storm then taking nothing; an unprepared storm
    (19 damaged, 5 wrecked) and robbery (720 coins, 5 wrecked) matching their
    cards; "damaged, paying nothing" in the ledger and inspector, mending 20 a
    day; relaxed losing nothing; the haze; night readable and buildable, holding
    still while paused. In Arabic at 1024 px: the card, the inspector rows, the
    ledger and the strike lines. No save was clamped or logged as invalid. One
    save returned 409 on a reload set off by the language switch, which looks
    like 4q. **Not checked:** the ledger's damaged line in Arabic (covered by
    `WordsTest`), widths under 1024 px, and whether the Arabic reads well (8e).

11. **Batch 9 (tutorial and launch), in a browser on 2026-12-24** on one
    throwaway account in a throwaway SQLite database, map cells clicked with
    synthetic pointer events. Seen: the dashboard offer; all seven steps ticking
    and the card; ticks back after a reload; demolishing the well unticking the
    water steps; a touch tap with no hover, a 10 px drift, two fingers placing
    nothing, a long press keeping the tool; the narrow card at 820 px with the
    clock stopped; founding the city, the form then gone; the Low tax warning; a
    thrown error, a rejected promise and a stopped autosave in the log; the
    tutorial, dashboard and password reset in Arabic. **Not checked:** a real
    tablet, real email, the deploy scripts, land bought by touch.

12. **Batch 9 code review, 2026-12-26.** A second reader of the whole branch found
    nothing critical and seven important faults, all in the password reset and
    the deploy scripts. All seven are fixed. `setup.sh`, `update.sh` and
    `backup.sh` were run before and after with stand-in commands: a rerun after
    a failed install, a rollback, a failed certificate step and two dumps in a
    row. That is still not a server (9a). MySQL was not rerun.

## 10. Decisions log

| Decision | Rationale |
|---|---|
| **Three.js over the design's canvas-2D renderer** | The Claude Design source ships a complete isometric canvas renderer. Three.js was chosen anyway — the brief locked it, and the sandstone forms are being rebuilt as meshes. `town.js` remains the reference for art direction, palette, HUD layout and copy. |
| **Geometry as data** (`buildings.js` emits primitives; `scene.js` converts) | Makes the one thing that cannot be seen in a headless environment testable. Caught two real bugs: the hakim's awning and the mosque's minaret balcony overhanging into neighbouring cells. |
| **9 placeables** (design's 5 + channel, hakim, mosque, garden) | Read from a multi-select answer as additive; the garden is the addendum's item 6. Never explicitly confirmed — see §11. |
| **Store stats on `towns`** | Client-side tick + leaderboard sorting. See §5. |
| **Ruins count as blight for order** | Otherwise collapse improves your order score and neglect becomes a strategy. |
| **Peak population for the leaderboard** | Ranking on the live figure erased a town's record as it declined. Since phase one the figure is also posted by the client and ceiling-clamped by the server, and ranks and the large tier read it too — see the rows below and §6. |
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
| **Modes are a rule switch on one engine** | A `mode` is three flags in `config('sultanate.modes')` (`ruin`, `can_fall`, `ranked`), read by the same sim — not a second config with its own economy. Relaxed is survival with the pressure removed: `advanceDecay` takes a ceiling, `ruined_at - 1` instead of `ruined_at`, and that is the whole difference in the simulation. One set of numbers to tune and to test; a third mode is config and nothing else (`Town::scopeRanked` reads the flag, it does not name a mode). Chosen at founding and never changed. Existing towns become survival, because they already decayed. The client reads `boot.modeRules`, not `boot.mode`: the raw stored string can name a mode config no longer has, and `modeRules` already carries the fallback. |
| **Save limits clamp, never reject** | `SaveCeilings` stores `min(posted, ceiling)` and logs `save clamped`; it never answers 4xx. `save.js` treats every 4xx as fatal and stops autosaving, so a refusal on a bad estimate — a throttled tab, a clock skew, a fast-forward at top speed — would silently end an honest player's saves for the session. Clamped, the save carries on and a cheater loses their gains on reload. The alternative of porting the tick to PHP and replaying it was rejected as a second copy of the sim that would drift from the first. The ceiling is deliberately an upper bound (every home earning, the whole catalog's categories) so honest play does not reach it; a tuning mistake costs a sliver of progress, never the session. |
| **The fall is final** | A fallen town answers 423 to every later save, and the client stands down. This is a product call (spec "Calls I made" 1), not a technical need: a fall that can be undone by re-saving is a pause, and the fall is the only thing in the game with a cost. Reversing it later means dropping the 423 and the build lock, nothing structural. The one non-423 is a repeated `fallen: true`, answered `200` with nothing written and checked before the version check, so a lost reply to the fall save cannot leave the client showing an error or a 409. The server also re-validates the claim (mode allows it, clamped population 0, peak at least `fall.min_peak`) and ignores it silently otherwise, since a 4xx would be fatal to the client. |
| **Ranks derive from peak population** | Rank is the highest rung whose `min_pop` the peak has reached. Computing it from live population would make it flicker — a town that shrank would lose rungs, and a ranking system that takes away what it gave punishes exactly the player who just had a bad week. Ranks gate *new placement* only and never remove what stands. It reuses the `min_pop` pattern the size tiers already had; an achievements or quests system would have been a content system for the same effect. The ladder is a placeholder to be tuned against the economy tests. |
| **Relaxed towns are excluded from both leaderboards** | A record set with no risk is not comparable to one set with it, and a relaxed town can hold its peak forever. Rather than a separate relaxed board (a second thing to maintain, and two boards that would each have to explain themselves), relaxed towns are simply not ranked: `ranked: false`. Still listed on the owner's dashboard, still playable. |
| **The client posts `peak_population` and the server clamps it** | Originally the peak was `max(stored, posted population)`, so a peak reached and lost inside one 15 s autosave window was never seen, and after a reload the rank and the large tier could re-lock. The client now posts its in-memory peak, and the server runs it through the same population ceiling, but only when it is above the stored peak: an honest client re-posts its peak on every save, including after the town has shrunk below it, and clamping and logging those would drown the `save clamped` signal. Stored peak = `max(stored, clamped posted peak, clamped population)`. It also makes the fall check consistent: a town that really peaked at 40 and then emptied inside one window is not refused for a server-side peak under 12. See §6 for what this does and does not guarantee. |
| **Homeless people leave at a quarter of the overflow a day** | Closes the demolish-everything dodge (old item 4j) with one rule in one place. Houses of any state count as room, so neglect is unchanged. It has to reach zero, not be quick. |
| **Upgrades pay back slower than new houses** | 11.25 and 15 days against 7.5. An upgrade needs no land or services, so at equal payback it would always be the better buy and the map would stop mattering. |
| **Income, capacity and peak ceilings use stored plus newly bought tiles** | "The larger of the two layouts, minus spend" clamps an honest player who builds replacements before demolishing (19 small houses to 4 medium: 63 coins over). The union only loosens the bound in a window where something was also bought and charged. |
| **Legality checks log before they refuse** | A false positive would take a building from an honest player. The logs from real play decide when `enforce` can be turned on. |
| **The large tier unlocks on peak, not current population** | The spec puts the large tier inside "City", and ranks come from peak. Gating the tier on live population would leave a town that dipped below 600 holding the mosque but not the plots, and would make a rank-based unlock list lie. `sizes.large.min_pop` is now compared with `peak` in `main.js`; the number is unchanged. |
| **The climb is slowed by a cap on arrivals** | It is the one lever that moves the pace without touching payback: prices, tax and upkeep stay, and a town still has to build the houses. Raising prices or cutting tax would have slowed the opening too and broken the payback rules. |
| **The cap does not apply below the peak, and losses follow the peak's fill** | Found in review: with the cap on regrowth, one lapse in order took minutes to undo, and half-empty houses drained a town several times faster than before. The cap is there to pace the climb, not to punish a mistake. |
| **Goal rewards are claimed by the client, not added by the server** | The client owns the treasury and overwrites it on every save, so coins added server-side would be lost. A claim retired in the same write as the treasury is exactly once without a second request. |
| **Rewards left small against the new economy** | They matter in the first minutes and are decoration later. Larger ones would only add to a treasury that already piles up; the sink has to come first. |
| **One map per town at full size, the player owning part of it** | Coordinates never change when land is bought, and the player sees what is for sale. Growing the grid instead would either move every saved coordinate or only let a town grow right and down. |
| **Terrain generated once, in PHP, and stored** | One generator, testable over many seeds, and changing it never reshapes a standing town. |
| **The server takes the price of land** | The first design had the client pay and the server cap the treasury, which charged an honest retry twice and gave a forger a free block. Posting the figure from before the price, and letting the server subtract it, is exactly once with no second endpoint. |
| **The river bank moves at most once every `river_run` cells** | A bank that could step on every cell looks jagged, and terrain is stored for good. |
| **The river waters channels only** | A house watered by standing near the river would skip the routing puzzle. |
| **A moved town carries its old origin** | Its houses' shapes and rot rates are hashed from coordinates the move changed. |
| **Rollback never shrinks bought land or buildings** | Keeping a bigger grid costs nothing; dropping paid land or buildings cannot be undone. |
| **Supply is a road route** | Approved by the owner. A supply radius would be one more service building with nothing to lay out, and a player-drawn link a new control with lines to store. |
| **Nearest pairs first, not the best matching** | Simple to explain and stable. Its cost is in §11 4ab. |
| **Old towns get 100 days of full tax** | At half tax the dev town would lose 117 coins a day and be broke in 48 days, about 96 seconds at 1×. |
| **A fourth good does not speed growth** | Growth counts three goods, in the sim and in the server's ceiling, so the climb's pacing holds. |
| **The three-goods goal accepts any three** | Retitled rather than tied to meat, wool and dates: fish is a good like the others. |
| **The seeded starter town is supplied** | A demo that collects half from day 0 would look broken. |
| **An ignored demand only slows arrivals** | Approved by the owner. Less tax would not be felt late, when money is plentiful; a bonus with no penalty would not have to be built; a happiness score is a second number to explain. |
| **One demand is one building's reach** | Uses the coverage the player already reads. The watchtower and hakim serve as police and clinic; the library waits for research (batch 6). |
| **Demands start at the peak's rank and stay** | Like the unlocks: a town that shrinks does not lose its wants. |
| **Tax settings are 0.8 and 1.2** | A 10-coin house pays a whole number. |
| **The setting applies only while a hall stands** | One rule. A demolished hall reads Normal and the choice returns with the next one. |
| **The server allows High tax for any layout with a hall** | It cannot know when the setting changed between two saves, and an honest town must not be clamped. |
| **Old towns get 100 days before demands count, unpaused** | Nothing is lost by playing on. |
| **No new goals** | An existing town would be paid for them at once. |
| **School upkeep 12, not the design's 18** | 14 and up put the pacing player in debt (§7 "Civic life"). |
| **The English sentence is the key** | Existing pages and tests stay as they were, and there is one Arabic file for PHP and the game. |
| **No translation library** | Laravel's own, plus a 30-line `t()`. |
| **0–9 digits in Arabic** | Common in the region, and the game is full of figures. |
| **A day is 60 seconds, not 2** | The owner's choice. At 2 s the whole climb took 20 minutes; 20 s and then 40 s were still quick to play. Rules count days, so nothing else was retuned. |
| **Research costs points and coins and takes days** | The owner's choice. Points come from school and library; a tech tree, not a list. |
| **The server counts research points** | The client counting and the server capping adds a number to cheat with and a limit to get wrong. |
| **Four straight branches** | Readable at 1024 px; nothing locks out another. |
| **Research levels nothing** | Building levels stay tied to rank; projects only add. |
| **Two events, robbers and sandstorms, announced** | The owner's choice. |
| **Events wreck a few houses at worst** | The owner's choice, with coins, delay and damage that mends. |
| **Sand is met by palm gardens or by boarding up** | The owner's choice: both. |
| **Events start at Town, boarding up is 10%** | Designed as Village and 25%; a village could not pay and went into debt (§7). |
| **The schedule comes from the town and the event's number** | Nothing to store, and a reload cannot reroll it. |
| **The browser works events out** | It already works out decay. The server does not replay days, so it could not check a strike. |
| **Only the watchtower stops robbers** | It is the police (batch 5). |
| **Palm garden unlocks at Village** | So shelter can stand before the first storm. |
| **Any damage stops a house's tax** | Damage then costs something, and there is one rule, not two kinds of wear. |
| **Relaxed events only slow newcomers** | Relaxed is survival with the pressure off. |
| **A warning drops the game to normal speed** | At 8× it would last 15 seconds. |
| **Day/night has its own 6-day clock, look only** | No rule reads it, so nothing is stored and there is no switch. |
| **The tutorial is its own small town** | The owner's choice. A checklist on the real city would teach on the map a mistake costs most. |
| **The browser judges the tutorial steps** | Nothing is paid for them, so there is nothing to protect, and no column or state key to keep. The roadmap had said the server would judge. |
| **One standing city, older extras kept** | The roadmap's rule, without taking anything from anyone. |
| **Phones and late money wait for v2** | Phone layouts are a redesign of the whole HUD. |
| **Low tax warns, it is not forbidden** | My call, in the batch 9 design the owner approved; it answers §11 5a. |
| **One Linux server, not Cloud Run** | The owner has a Google Cloud trial and may move to Hetzner; a plain server moves as it is. |
| **Spend shadow checks stay off** | There are no logs from real players to decide from yet (4n). |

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
   checked in `main.js` (against peak population since phase one); the server accepts any known size. Everything else in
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

4. **No end state.** *Resolved by phase one (2026-12-23).* A town could reach 0
   population and simply sit there; the leaderboard handled it, but the game had
   no "your town has fallen" moment. Survival towns now fall after 5 empty days
   once they have peaked at 12 or more, the fall is stored in `towns.fallen_at`
   and is final, and the dashboard keeps the record (§6, "Modes, ranks and the
   fall"). Relaxed towns deliberately have no end state.

   Known gaps left by that work, all accepted for phase one:

4b. **Ranks are enforced in the browser only, for now.** A doctored payload can
   still place buildings above its rank. Since batch 1 the server detects it (and
   the large tier's gate, and footprint overlap, so 3b and 3d too) and logs
   `save invalid`, but stores it: see 4n.

4c. **The empty-day counter is not persisted.** It lives in memory, so reloading
   during the 5 grace days restarts the count and postpones the fall. The rule is
   client-side and trivially gameable anyway; the stored state it produces
   (`fallen_at`) is what the server holds to.

4d. **A peak reached and lost inside one autosave window is recorded only up to
   the ceiling.** And an honest peak that the ceiling clamps (the homes that held
   it have since been demolished) is stored at the clamped value, while the
   client keeps re-posting the higher one — each later save can re-log `save
   clamped` for `peak_population`. Log noise only; no data is lost beyond the
   clamped sliver.

4e. **The client treats any `200` on the fall save as success.** If the server's
   own peak check ever dropped an honest fall (it would need a peak of 12 or more
   *and* every house lost inside one 15 s window *and* the peak clamp cutting it —
   practically impossible), the client would stop saving and show the fall card,
   and the town would reopen alive on reload. Returning `fallen: bool` in the
   response body would close it.

4f. **A second tab saving after a fall sees a generic "rejected (423)"**, not a
   "this town has fallen" message.

4g. **The rank-up banner names only the new rung's unlocks**, and the rank strip
   says nothing about the large tier arriving at City.

4h. **A relaxed house stalled at `ruined_at - 1` is not a gap.** It is dry, so it
   pays no tax and houses nobody; it still bills upkeep, and still counts against
   order if unpatrolled. Neglect in relaxed mode has a cost, it just never ends in
   rubble.

4i. **Saved tile sizes shift when tier footprints change** — already item 3c, and
   unchanged by phase one; not repeated here.

4j. **Demolishing every house no longer freezes the population** (batch 1,
   §6 "Homeless residents leave"). Built without the owner's confirmation of the
   rule. Left open: keeping one large collapsed house still leaves room for 132
   people, who then leave at one a day at no upkeep.

4k. **An honest save can clamp at 8×.** Latency jitter between two autosaves can
   use up `slack_ticks` (10); it self-heals within a save and leaves a false
   `save clamped` log line. Raise `slack_ticks` if the logs show it.

4l. **Recommended follow-up:** commit a stub-DOM run of `main.js` + `save.js`
   (fall flush, saver stop, relaxed never falls). So far these were one-off runs.
4m. **The server does not check that an upgraded building was working.** Cost and
   rank only.

4n. **Before `save_validation.enforce` is turned on.** The client is never told
   that a build was dropped, so it re-posts it and is logged on every save, and
   the player keeps a building that vanishes on reload with the coins spent.
   Putting back a demolished large building can land it over legal tiles built
   since. A rank-gated build can be flagged if the population ceiling had clamped
   an honest peak (a building bought or upgraded and demolished again inside one
   window is in neither layout, so it is not counted). And the peak that judges
   legality is computed from the posted layout, illegal tiles included, so a
   doctored save can partly unlock its own rank: judge the peak on the legal
   layout first. Watch the logs from real play first. Since batch 3 there is one
more: a land block can be granted out of income from homes that enforcement then
drops, which leaves the treasury negative.

4o. **The state container's quirks, for the next key.** Laravel's global
   middleware trims strings and turns `""` into null inside `state`; an empty
   nested map comes back as `[]` (the goals code removes an empty `goals_pending`
   instead); `TownState::defaults()` is not applied at boot. The two goal keys are
   server-owned and tested over HTTP.

4r. **Money has nothing to buy late in the climb** (batch 2, §7). The scripted
   player holds 0.44 to 0.86 million coins at 1,000 people, the goal rewards are
   under 1% of its tax, and large plots no longer fill more slowly than small
   ones. Batch 3 added one sink, land (272,000 in all), which takes only part of
   it. Batch 4's producers take 2 to 3% of the net. Research or upkeep that grows
   are still open, owner's call. Batch 5's demand buildings take 32 to 55% of the
net at 1,000 people (§7), and the scripted player still ends with 164,000 to
499,000.

4s. **Little on screen explains slow arrivals.** A town with empty, served
   houses grows by about one to four people a day. Since batch 5 the demands panel
   says how much unmet demands slow that, and the tax buttons what High does, but
   nothing explains the cap itself.

4t. **Goals trust the stored layout.** With `save_validation.enforce` off, a
   doctored save that stores illegal buildings also earns their goals: at most
   5,350 coins, once per town.

4u. **Smaller goal gaps.** An open ledger paints over the completion notice (the
   status line still names the reward). `paintGoals` and the notice have markup
   tests only, no behaviour test. Rolling the pay-once commit back under an open
   tab and forward again could pay one reward twice. A tab open across the deploy
   keeps saving, shows no goals and leaves rewards pending until reloaded.

4p. **Small things left from batch 1.** A town that is growing and over capacity
drops to capacity in one tick (older than this batch, faster than the homeless
share). Since batch 2's smaller losses a day counts as growing more often, so a
half-dry full town can drop to what its watered houses hold in one day. The level 2 floor does not raise the two-storey house variant, and added
floors hide some roof props. The `level` field makes a save about 8% larger,
which lowers the tile count at which the on-close `keepalive` save can still be
sent (the browser's 64 KB cap; large maps were already near it). Demolishing and
rebuying on the same cells counts both towards the population bound.

4q. **Reloading a running town stopped its autosave (fixed 2026-12-23).** The
new page is served before the old page's `pagehide` save arrives, so it booted a
version behind, got a 409 on its first autosave and showed "saved from another
session" with one tab open. Now `pagehide` also leaves that request in
`sessionStorage`, and `resumeSave()` sends it again, unchanged, before the new
page's sim starts, then reloads so the page boots from the stored town. The
version check is untouched: whichever copy arrives second gets the 409, and
neither can write over another tab. A reload with unsaved play therefore loads
the page twice. It also saves a town whose closing request is over the browser's
64 KiB `keepalive` limit, on a reload or a later visit from the same tab.
Closing the tab for good on such a town still loses up to 15 s (see 4p).

4v. **A save that stops keeps the land price reserved on screen.** After a fatal
4xx or a conflict no reply ever answers the purchase, so the coins stay off the
shown treasury until a reload. Buy pressed after saving has already stopped does
the same. Separately, a purchase reply can write over the "town has fallen"
status line, and the hover ghost is not redrawn when a purchase is granted (the
next pointer move fixes it).

4w. **A very large old town gets no river or hills.** A town 32 cells or more
both ways touches all 25 blocks, so it owns the whole map. (31×31 owns 16.)

4x. **A large building from before footprints that overhung the old edge** can
reach land the town does not own, or terrain.

4y. **An old town that reaches its block edge** may find a channel next to the
new river carrying water it did not carry before.

4z. **Roll the map migrations back with `--step=1` only.** Rolling back the
earlier one too (`add_map_to_towns_table`) drops `towns.map`, terrain and owned
land with it, and migrating again treats those towns as old ones.

4aa. **The server does not check supply.** Which souks are fed is worked out in
the browser only, and the treasury ceiling assumes full tax, so a doctored client
can collect full tax with no producer.

4ab. **A souk on two road networks can be left unfed** where another pairing
would have fed every souk, because the nearest pairs are taken first. The
producer-cell tie-break has no test.

4ac. **Deploy the grace migration with the code, with nobody playing.** Until it
runs, an old town has no `supply_from`, collects half at once and saves that. A
tab already open keeps the old rules until reloaded.

4ad. **Some old towns cannot build a dock yet.** A moved town has river only
outside the box around its old blocks, so it may own none, and a very large one
has no river at all (4w). Its fish souk stays at half tax until it buys a block
with river, if there is one.

4ae. **Small supply gaps.** A selected souk is repainted when grace ends but not
on other days, so its "full tax for N days" stays stale until the next click.
With `unsupplied_tax_share` set to 1 an old town would still open paused and say
souks now need supplies. The grace wiring in `main.js` (the notice, the paused
first opening, the re-read of income and the repaint on the boundary day) has no
automated test. `PlayBootTest` pins 100, 0.5 and 3 as literals, so a retune
edits the test. `SeededTownTest`'s road check is looser than the sim's pairing.
At 600 px high the new inspector row pushed a souk's Upgrade button below the
panel's fold; a souk's or producer's panel now drops its "—" rows, which brings
it back into view. Checked on a live town at 1280×600: with the alert card up
the panel is shorter and Upgrade is still below the fold, reachable by
scrolling. Demolish is partly below the fold either way, as it was before this
batch.

5a. **Low tax can bankrupt a small town** (§7 "Civic life"). With about 25
houses and schools to run, 8 coins a house does not cover the upkeep, and nothing
warns before the net turns negative. Choices: warn, start Low at a later rank, or
accept it. Owner's call. *Batch 9 warns, in the city hall panel.*

5b. **Demands count houses, not people.** An empty served house must be reached
like a full one, so a town that lays houses far ahead pays to cover them all.

5c. **A full town may have no room for a hakim or mosque.** Demands start on
houses already standing, so the player may have to demolish one.

5d. **A hall built and demolished between two saves** can get High-tax earnings
clamped. A demolished hall also leaves the setting stored, so the next one starts
on it.

5e. **Small civic gaps, seen in review.** The census's demand values may wrap. `previewUpgrade` repeats `taxOf`'s formula (older than
this batch). No test tells whether `SaveCeilings` applies the tax rate inside the
rounding or after it, and `civic.test.mjs`'s "door to the south" note is not
asserted.

5f. **Deploy the demand migration with the code, with nobody playing.** Until it
runs, an old town has no `demands_from` and is slowed at once.

5. **`ExampleTest.php`** from the Laravel skeleton is still present and trivial.

6a. **The Arabic needs a reader.** It was written with the code and not
reviewed.

6b. **The fonts in `vite.config.js` never loaded on any page** before this batch,
because no page used `@fonts`. Arabic pages now do. English pages are unchanged,
and still fall back to system fonts.

6c. **Below 1024 px the status bar now hides its mouse hints** in both
languages, to make room for the language switch.

6d. **A house is headed "residential"** in the inspector, above a field that says
the same. Older than this batch; visible in both languages.

6. **One test failed on MySQL only.** *Fixed in batch 9:* it now compares the
decoded JSON, and the whole suite passes on MySQL.

7a. **Points are counted per save**, at the rate of the buildings posted: a
school built just before a save counts for all the days since the last one
(about 6 days at top speed).

7b. **The screen can run ahead of the server** on points. A start it then
refuses hands the coins back and says so.

7c. **The research Arabic needs a reader**, like the rest (6a).

7d. **The pacing script does not apply research effects**, so it does not show
how much faster a town with them grows.

7e. **No university yet**, and no research goals.

7f. **Lime plaster does not quite halve level 2 houses.** Each house is rounded
on its own: a small one goes from 3 a day to 2, medium from 15 to 8, large from
33 to 17. Levels 1 and 3 halve exactly. Seen in review.

7g. **Nothing on screen says how points are earned**, beyond "Build a school"
at none: not the library's 3 a day, nor that an eleventh school adds nothing.

7h. **A click in the tree can be missed** when the panel is redrawn under it
(each game day and each save). Clicking again works; nothing is charged. Seen in
review, not reproduced.

7i. **A fallen town with a project running** shows its days left for good.

8a. **Boarding up is cheap late on:** about 1,200 coins for 200 bare small
houses, against hundreds of thousands held. It asks for attention more than money.

8b. **The browser decides strikes**, so a doctored client can skip them, or claim
a town is boarded without paying.

8c. **A town that is already losing money is hit hard.** The pacing run's Low tax
player on map 2 ends 701,000 in debt, against 14,700 before events (see 5a).

8d. **The pacing run does not show a player who ignores events.** It always
protects, so what an unprepared town loses is pinned only by the node tests.

8e. **The events Arabic needs a reader**, like the rest (6a).

8f. **On a screen 720 px tall a house's inspector scrolls** to reach Upgrade and
Demolish when the bottom-corner alert is up: the two new rows take the room.

8g. **A double-click on Board up can reach the map**: the first click hides the
card. With a tool held and the mouse moving a little, the second could place or
demolish. Seen in review, not reproduced.

8h. **A selected house stays "Nothing — damaged"** after it mends, until it is
selected again.

8i. **A souk's upgrade button reads +0 tax** while the houses it serves are damaged.

8j. **`events.test.mjs` carries old figures** (Village, 25%) in its trimmed config.

8k. **The rubble alert says "once water reaches them"**, and a house wrecked by a
strike usually has water already.

9a. **The deploy scripts have never run on a server.** Only their syntax is
checked.

9b. **Touch is checked with simulated events only.** Try a real tablet once the
game is online.

9c. **Under 1000 px cannot play**, which includes phones and some small tablets
held sideways (960 px).

9d. **No real email has been sent.** It needs a mail account in `.env`.

9e. **The new Arabic needs a reader**, like the rest (6a).

9f. **The practice town keeps the name of the language it was started in.**

9g. **A save refused because the session ended** cannot be reported: the report
needs the same session.

9h. **No account deletion, email verification or privacy page.**

9i. **A practice town left running loses money** (about 30 a day with two
houses), so its 6,000 coins last a few hours of play. Nothing can be lost.

9j. **Two requests at the same instant can found two cities** (or two practice
towns): the check is not locked. The gain is one more leaderboard entry.

9k. **Registration says "already taken" without limit:** the unique-email check
runs before the rate limit.

9l. **`docs/deploy.md` is wrong that reset links are logged before mail is set
up:** the log mailer writes at debug level and production logs from info.

9m. **If Slack is unreachable, logging an error throws** (`ignore_exceptions` is
false), so error reports and a reset with broken mail answer 500. Signed-in
users can also post 10 messages a minute to the channel.

9n. **`/reset-password/x?email[]=a` answers 500.** Log noise only.

9o. **`setup.sh` passes the database password and app key to `sed`,** so they
show in the process list for a moment.

9p. **Let's Encrypt no longer emails about expiry** (June 2025), though the
script's prompt says it does. `sudo certbot renew --dry-run` checks renewal.

9q. **Hetzner usually gives a root login,** and the guide has no step to make a
sudo user, which `setup.sh` expects.

9r. **A failed backup tells nobody.**

---

## 12. File inventory

```
app/Models/Building.php               18
migrations/2026_12_22_mode_fallen_at  31
app/Models/Tile.php                   32
app/Livewire/Leaderboard.php          36
app/Models/User.php                   39
app/Livewire/Auth/Register.php        45
app/Livewire/Auth/Login.php           53
resources/js/game/hero.js             81
resources/js/game/save.js            133
routes/web.php                        85
app/Livewire/TownDashboard.php        88
app/Models/Town.php                  107
resources/js/game/thumbnails.js      113
app/Support/TownState.php            130
resources/js/game/progression.js     156
scripts/pacing.mjs                   159
database/seeders/DatabaseSeeder.php  167
app/Support/SaveCeilings.php         202
app/Support/SaveSpend.php            248
resources/js/game/tick.js            329
app/Http/Controllers/TownSaveCtrl    359
resources/js/game/buildings.js       427
config/sultanate.php                 603
resources/js/game/scene.js           670
resources/js/game/grid.js            760
resources/js/game/main.js            909
                             total  5,930 lines

tests/                              5,501 lines
```

Roughly 0.93 lines of test per line of source (re-counted 2026-12-23), concentrated on the things that
are hard to check by eye: the water/tick arithmetic, the geometry, and the save
endpoint. The upkeep-visibility addendum added ~265 lines of source and ~135 of
test, and computed nothing new — every figure it puts on screen was already
being calculated somewhere the player could not see it.

Phase one (modes, ranks, the fall, save ceilings) added `app/Support/SaveCeilings.php`,
`resources/js/game/progression.js`, the migration
`database/migrations/2026_12_22_120000_add_mode_and_fallen_at_to_towns_table.php`
(shown abbreviated above), and the tests `ModeTest`, `PlayBootTest`,
`SaveCeilingsTest` and `tests/js/progression.test.mjs`. It also grew
`TownSaveController`, `Town`, `TownDashboard`, `Leaderboard`, `routes/web.php`,
`config/sultanate.php`, `tick.js`, `main.js` and `game.blade.php`. The line counts
above are re-measured, so they also pick up growth that predates phase one.

Batch 1 (foundation) added `app/Support/SaveSpend.php`, `app/Support/TownState.php`,
`scripts/pacing.mjs`, the `2026_12_23_*` migrations for town state and tile level,
and the tests `SaveSpendTest` and `TownStateTest`.

Batch 3 (world) added `app/Support/Terrain.php`, `app/Support/Land.php`,
`resources/js/game/land.js`, the `2026_12_23_13*` map migrations, and the tests
`WorldTest`, `LandTest`, `WorldMigrationTest` and `tests/js/land.test.mjs`.

Batch 4 (supply) added the `2026_12_23_140000_give_towns_a_supply_grace`
migration and the tests `SupplyGraceTest` and `tests/js/supply.test.mjs`.

Batch 5 (civic life) added the `2026_12_23_150000_give_towns_a_demand_grace`
migration and the tests `DemandGraceTest` and `tests/js/civic.test.mjs`.

Batch 8 (events and day/night) added `resources/js/game/events.js`,
`resources/js/game/sky.js` and the tests `EventsTest`, `tests/js/events.test.mjs`
and `tests/js/sky.test.mjs`.
