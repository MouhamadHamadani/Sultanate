# Prompt for Claude Code — finish, fix, and test the 2026-08-13 changes

Paste everything below into Claude Code, run from the Sultanate repo root.
This machine has PHP, WAMP MySQL, and a working Vite build — none of which
the Cowork session that wrote this diff had access to. Treat what's on disk
as an unreviewed draft: pick it up, fix whatever's wrong, fill in what's
missing, and don't stop until it's actually proven to work.

---

Three things were asked for in this project: (1) make it obvious where the
buildable border of a town is, (2) replace the flat infinite-looking ground
with something more realistic and keep the camera from revealing its edges,
and (3) let the player choose a town's size when founding it. A first pass
at all three is already in the working tree (see `git status` — touches
`config/sultanate.php`, `app/Models/Town.php`, `app/Livewire/TownDashboard.php`,
`resources/views/livewire/town-dashboard.blade.php`, `resources/js/game/scene.js`,
`resources/js/game/main.js`). `VERIFY-2026-08-13.md` in this same repo has the
full change-by-change writeup if you want the detail — treat it as background,
not as the task list. This prompt is the task list.

## 1. Confirm the diff is actually correct, and fix it if not

Read the current diff end to end before touching anything else. Specific
things flagged as unverified by the session that wrote it:

- `Scene` constructor in `scene.js` originally had two `const span` in the
  same function scope; one was renamed to `shadowSpan` to fix it. Confirm
  that's the only collision — grep the whole file for anything else that
  might shadow across the constructor and the new `_buildMountains` /
  `_buildGridLines` methods.
- `Town::startFor()` picked up two new optional trailing params (`$w, $h`).
  Every existing 2-arg call site (`DatabaseSeeder`, `AuthTest`,
  `TownSaveTest`, `LeaderboardTest`) must still produce a 24×20 town — don't
  just trust the default expression, run those tests.
- The camera/fog/mountain-ring math in `scene.js` is all derived from
  `span = max(grid.w, grid.h)` with hand-picked coefficients (search for
  `worldRing`, `worldEdge`, `panMargin`). These were sized by arithmetic, not
  by looking at a rendered scene — there was no GPU available. Actually look
  at a small (16×14), medium (24×20), and large (34×28) town in a browser and
  retune the coefficients if the mountains clip into buildings, sit too close,
  sit too far to see, or if `maxDistance` cuts the zoom off before the whole
  town is framed.
- `TownDashboard`'s `resolveSize()` custom-size validation: try a value
  outside 12–60 through the actual UI, not just by reading the code, and
  confirm the error renders.

If anything here is actually wrong, fix it — this is not a "report back and
wait" task, it's "make it right."

## 2. Add the test coverage that's missing

`tests/Feature/` has no test file for `TownDashboard` at all — only
`AuthTest` incidentally exercises `Town::startFor()` for its multi-town case.
None of the following is covered anywhere and should be, in a new
`tests/Feature/TownDashboardTest.php` (or extend an existing file if you
think that fits better):

- Founding a town with each of the three presets produces the exact
  `grid_w`/`grid_h` from `config('sultanate.town_sizes')`.
- Founding with `sizePreset = 'custom'` and valid `customW`/`customH` inside
  bounds persists exactly those dimensions.
- Custom width/height outside `config('sultanate.town_size_bounds')` fails
  validation and does not create a town.
- Omitting a name still fails validation the same way it did before this
  change (regression guard on the existing behavior).
- `Town::startFor($user, $name)` with no size args still defaults to the
  medium preset — this one probably belongs next to the existing coverage in
  `AuthTest.php` or `TownSaveTest.php` instead of the new file, your call.

The Three.js changes (grid boundary lines, mountain ring, fog/camera
clamping, build-mode border emphasis) can't be meaningfully unit tested —
this codebase's own `REPORT.md` §9 already documents that the render layer
is verified by eye, not by test, because the original dev sandbox had no GPU
either. Don't try to force a Jest/Playwright test into existing for these;
instead, actually open the game in a browser (small/medium/large/custom
town) and visually confirm:

- grid lines and the bright boundary outline stop exactly on the last
  buildable row/column on both axes, for a non-square grid
- the mountain ring is visible, doesn't clip through placed structures, and
  scales sensibly with town size
- zooming out fully never reveals flat empty ground past the hills
- panning is bounded — dragging can't push the camera past the mountains
- selecting a build tool visibly brightens the boundary; clearing the tool
  fades it back

## 3. Run everything before calling this done

```bash
npm test                # grid.js / tick.js / buildings.js self-checks — should already pass, untouched by this diff
npm run build            # confirm the Vite bundle actually compiles here (it failed in the Cowork sandbox on an unrelated native-binding issue)
php artisan test          # the full suite, not just the files touched above — flag any regression anywhere
```

Then start `php artisan serve`, found one town of each size preset plus one
custom size through the real UI, and play each one for a couple of minutes —
place buildings near the edge, zoom/pan around, confirm nothing about the
save/load round-trip broke.

Report back with: what you changed (if anything, beyond what was already
there), the new test file(s) added, and the actual output of the three
commands above — not just "tests pass."
