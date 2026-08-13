# Sultanate — orientation for future sessions

A desert city-builder. Laravel + Livewire for everything except the game
itself, which is plain Three.js. Read `REPORT.md` first for the full
architecture, economy, data model and decisions log (dated 2026-08-12,
thorough) — this file is just the fast-start summary plus what's changed
since.

## The one hard rule

`resources/views/game.blade.php` + everything under `resources/js/game/*.js`
is a plain Blade page running a continuous `requestAnimationFrame` loop. It
must **never** become a Livewire component — Livewire's DOM diffing and a
live rAF loop can't coexist. Everything else (`app/Livewire/**`) is normal
server-rendered Livewire.

State crosses that boundary exactly twice, both one-way: in via a JSON island
(`#sultanate-boot`, written by the `play` route), out via
`POST /api/towns/{town}/save`.

## Source of truth

`config/sultanate.php` is the only place placeable costs, sizes, and tick
constants live. It's serialized into the boot JSON for the client sim *and*
used by `TownSaveController` to validate autosave payloads server-side — so
the two can't drift. Never hardcode a game number in JS; add it here.

## File map

- `grid.js` — pure sim state (no Three.js, no DOM). Runs under plain node,
  which is why `tests/js/grid-tick.test.mjs` can self-check it headlessly.
- `tick.js` — the daily tick formulas (income, order, population, decay).
- `buildings.js` — structure geometry as plain data (box/cyl/dome
  descriptors), no Three.js import. Also node-testable.
- `scene.js` — turns `buildings.js` descriptors into Three.js meshes, owns
  the camera/controls/raycasting. World-space distances (fog, camera max
  distance, pan bounds, the mountain ring) are derived from
  `span = max(grid.w, grid.h)`, not hardcoded — they have to scale because
  town size is now chosen per-town, not fixed at 24×20.
- `main.js` — glue: boots the Grid + Scene, owns the rAF loop and the plain-
  DOM HUD bindings.
- `save.js` — autosave client (debounced POST, conflict/takeover handling).

## Testing in this environment

`npm test` (node, pure logic — `grid.js`/`buildings.js`/`tick.js` self-checks)
runs fine here. `php artisan test` needs the WAMP MySQL setup and there's no
`php` binary in the Cowork sandbox, so PHP changes here are reviewed by eye,
not executed — confirm locally before trusting them. `npm run build` also
fails in-sandbox on a missing native rolldown binding unrelated to source
changes; not a signal either way, just re-check locally.

## Recent changes (2026-08-13)

- **Configurable town size.** `Town::startFor()` now takes optional
  `$w, $h` (defaults to the medium preset, so existing callers are
  unaffected). Picked at founding on the dashboard: presets in
  `config('sultanate.town_sizes')` (small/medium/large) plus a custom
  width/height bounded by `config('sultanate.town_size_bounds')`.
- **Grid boundary was misleading.** The old `GridHelper` is always square, so
  on a non-square grid it either over- or under-shot the real edge. Replaced
  with lines built to the exact w×h, plus a bright edge outline on the last
  buildable row/column.
- **Terrain/camera.** Added a deterministic (seeded, not `Math.random`) ring
  of low-poly hills around the buildable area, and scaled fog + the
  OrbitControls max zoom distance + a pan-bounds clamp off `span` so the
  camera can no longer drift out to the flat plain past the hills. All of
  this now scales with whatever size town was founded.
- **Build-mode border emphasis.** `Scene#setGhost()` brightens the grid lines
  and boundary outline (`GRID_OPACITY`/`EDGE_OPACITY` in `scene.js`) whenever
  a build tool is selected, and the build-panel hint text mentions the border
  while placing — the boundary was visible at rest already, this makes it
  obvious exactly when a player is deciding where to build.
- **Verified locally (2026-08-13).** The above was first written in a sandbox
  with no `php` and a broken `npm run build`; it has since been run for real —
  full suite green, Vite builds, and all four sizes founded and played in a
  browser. Four things were wrong and are fixed:
  - `maxDistance` was derived from the mountain ring, which carried a large
    constant term. That works out to 1.6× the town's long side on a small town
    but only 1.1× on a large one, while framing all four corners at the default
    pitch needs ~1.9× — so big towns could not be zoomed out far enough to see
    themselves. Every world distance is now a pure multiple of `span`
    (`maxOrbit = span * 2`, ring `= maxOrbit * 1.35`), and hill height/radius
    scale with the ring so the skyline holds its apparent size at every size.
  - The pan clamp moved the orbit target only. OrbitControls rebuilds the
    camera from target + offset each update, so clamping the target alone
    stretched that offset and rubber-banded the zoom; the camera now moves with
    the clamp.
  - The dashboard crashed rendering an unknown `sizePreset` (`$sizes[$preset]`
    on a client-supplied key) — the validation error could never be shown.
  - The `sizes` picker is validated twice over: the number inputs carry
    `min`/`max` so browsers reject out-of-range values inline, and
    `TownDashboard::resolveSize()` re-checks server-side for crafted requests.

  Coverage lives in `tests/Feature/TownDashboardTest.php` (presets, custom
  sizes, bounds, name regression) plus a `startFor()` default-size guard in
  `AuthTest`. The render layer is still verified by eye, per `REPORT.md` §9.

## Build UX + souk categories (2026-08-13, later)

- **Souks split three ways** — `souk_meat` / `souk_wool` / `souk_dates`, all
  identical on cost, upkeep, radius and tax, differing only in `category` and
  awning colour. Each carries its **own** `building_type`, not a shared
  `'souk'`: that string is the only thing a service tile persists, so sharing
  one would lose the category on every reload. Migration
  `split_souks_into_categories` rewrites existing rows to `souk_dates`.
  A tab open across that deploy will 422 on save until reloaded — see
  `REPORT.md` §11 item 2b.
- **Category coverage** — `Grid#coverageByCategory()` returns one mask per good,
  reusing the `_stamp()` helper `coverage(role)` now also uses. `tick()` folds
  the count into the growth pool as `1 + 0.15 × goods`, capped at 3. It touches
  nothing but growth speed: no tax term, no capacity change, no new stat. The
  reasoning is in `REPORT.md` §6 and beside the constant in `config/`.
- **Ghost previews at the selected tier.** `ghostBox(kind, size)` in
  `buildings.js` (not `scene.js`, so it is testable headlessly) applies the same
  `scale`/`lift` `Scene#rebuild` applies to the real mesh. `setGhost()` now
  re-runs the hover update itself, so switching tiers mid-hover redraws live.
  Footprint is still 1×1 — this is rendering only.
- **Demolish is a tool**, `tool = 'demolish'`, not a parallel flag. Sticky across
  clicks, rust ghost, cancelled like any other tool. Shift-click and the
  inspector's button still clear one tile and route through the same
  `demolish(x, y)`. Nothing is refunded, said in three places.
- **Right-click and Escape cancel** — both call `cancel()`, which drops the held
  tool *and* the inspected tile. `contextmenu` is preventDefault'd on the canvas.
- **The build panel collapses.** Pure client-side view state; the selected tool
  deliberately survives, since hiding the panel is most useful mid-placement.
- Verified: `npm test` and `php artisan test` both green here (73 tests / 405
  assertions), `npm run build` clean, landing hero boots the new souk kinds.
