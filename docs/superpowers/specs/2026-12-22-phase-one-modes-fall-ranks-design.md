# Sultanate phase one: game modes, a town that can fall, ranks, honest saves

Status: draft for Mouhamad's approval. Nothing is built.
Date: 2026-12-22

## Intent

Sultanate has a working economy, but once the map fills nothing pushes back and
nothing rewards progress. Every size tier pays back in 7.5 days, so money is
limited by land, not by decisions, and the game has no fall moment and no goals.
Phase one gives one town a reason to be played, in two flavours: a calm builder
(**relaxed**) and a game you can lose (**survival**). It also makes the numbers
the server stores believable, because the leaderboard and the later coin gate
depend on them.

This is baby step one toward a larger game. Multi-city, coins, events and art
come later and are listed as non-goals below.

## Goals

1. A per-town `mode`, chosen at founding: `relaxed` or `survival`.
2. A fall moment for survival towns, with a final record of the town.
3. Ranks (hamlet to city) driven by peak population. Ranks unlock buildings and
   give the player visible goals in both modes.
4. A server-side sanity check so `treasury`, `population` and `tick_count`
   cannot be inflated by editing a request.

## Non-goals

Drought and raid events; goods producers; building levels; growing a town after
founding or changing the save format; the realm wallet, coin gate and multi-city
rules; the tutorial sandbox; bankruptcy as a way to fall; any art, 3D or Unity
work. Existing balance numbers are untouched.

## Anti-goals (failure even if it "works")

- Relaxed turning into a second economy with its own numbers to tune.
- The sanity check ever stopping a legitimate player's autosave. `save.js`
  treats any 4xx as fatal and stops saving, so the check must clamp, not reject.
- A fresh town, which starts at population 0, being declared fallen.
- Ranks locking the early loop: a player must be able to afford order and water
  before the first rank-up.

## Approaches

**Modes.** (a) A rule switch on the same engine, driven from
`config/sultanate.php`. (b) Two separate configs and economies. Picked (a):
relaxed is survival with the pressure removed, so there is one set of numbers to
test.

**Making saved numbers believable.** (a) Clamp: store the lower of the posted
value and a computed ceiling, and never reject. (b) Reject with 422. (c) Port
the tick to PHP and replay it server-side. Picked (a): (b) would silently kill a
legitimate player's autosave on a bad estimate, and (c) duplicates the whole
sim. A cheater loses their illegal gains on reload; a legitimate player at worst
loses a sliver.

**Ranks.** (a) Rank from peak population with unlocks listed in config.
(b) Achievements or quests. Picked (a): the `min_pop` pattern for size tiers
already exists, and (b) is a content system.

## Design

### 1. Modes

- Migration: `towns.mode` string, default `survival`. Existing towns become
  survival, since they already decay.
- `config('sultanate.modes')`, one entry per mode, holding `label`, `desc` and
  three flags: `ruin` (houses can collapse), `can_fall`, `ranked` (counts on
  leaderboards). Survival is all true; relaxed is all false.
- Dashboard founding form gets a mode picker beside the size picker, validated
  against the config keys the same way `sizePreset` is. Mode cannot change after
  founding. Town cards show a mode badge.
- Relaxed decay: `advanceDecay` receives a ceiling. In relaxed the ceiling is
  `ruined_at - 1`, so houses still crack and warn but never collapse, and water
  still mends them. One code path, one parameter.
- Leaderboards (both boards) only include towns whose mode is `ranked`.
- The boot JSON carries `mode`, the mode's flags, `peak_population` and
  `fallen`.

### 2. The fall (survival only)

- Pure function in `tick.js`: a town falls when population has been 0 for
  `fall_grace_days` consecutive days (config, 5) and its peak population has
  reached `fall_min_peak` (config, 12, one house's worth). The peak condition is
  what keeps a new town safe.
- On fall the client pauses, locks the speed buttons, hides the build panel and
  shows a card in the style of the existing takeover card: days survived, peak
  population, and a button to found a new town.
- Persistence: `towns.fallen_at` nullable timestamp. The save endpoint accepts a
  `fallen: true` flag only in survival mode, with population 0 and peak at or
  above `fall_min_peak`, and then sets `fallen_at`. Later saves for that town
  return 423 and the client stands down. A fallen town stays viewable and
  deletable; the dashboard card shows the record.
- Fall is final. This is my call; reversing it later means dropping the 423 and
  the build lock.

### 3. Ranks and goals

- `config('sultanate.ranks')`: ordered list of `label`, `min_pop`, `unlocks`.
  A player's rank comes from peak population, never from current population, so
  it cannot flicker down. Already placed buildings are never removed by rank.
- Proposed starting ladder, to be tuned with the economy tests: Hamlet 0 (road,
  house, channel, well, one souk, watchtower); Village 100 (the other two souks);
  Town 300 (hakim, garden); City 600 (mosque, plus the existing large tier, which
  already unlocks at 600).
- Placeables carry `rank` in config; locked ones show greyed in the build panel
  with their unlock text, using the same treatment as locked size tiers.
- A goals strip in the HUD shows the current rank, a bar to the next, and what
  it unlocks. A rank-up shows a toast naming the new buildings. Works in both
  modes.

### 4. Believable saves

- Move `MS_PER_TICK` out of `main.js` into config (`tick.ms_per_day`), since the
  server now needs it and game numbers belong in config.
- On each save the server computes ceilings and stores
  `min(posted, ceiling)`:
  - ticks: `tick_count <= old + ceil(elapsed_seconds * max_ticks_per_second) + slack`,
    where elapsed is now minus `last_saved_at` (or `created_at` before the first
    save) and `max_ticks_per_second` comes from the fastest HUD speed.
  - population: no more than old plus the ticks gained times the growth ceiling
    (`growth_per_tick` times homes times `1 + growth_bonus_per_category * 3`),
    and no more than the capacity bound from the posted tiles' sizes and
    `residents_per_home`.
  - treasury: no more than old plus the ticks gained times the larger of the
    stored and posted layouts' maximum daily tax, plus 25% slack.
- `peak_population` stays `max(old peak, clamped population)`, which makes its
  existing "cannot be inflated" comment true.
- Clamps are logged with the town id so tuning can see false positives.

## Constraints

Locked principles hold: the game page stays outside Livewire; state crosses the
boundary only through the JSON island and the save endpoint; numbers live in
`config/sultanate.php`; `Grid` stays structural and `tick.js` stays economic.
Every new rule is a pure function so it runs under `npm test`.

## Tests

JS: relaxed ceiling never collapses a house; fall fires only after the grace
period and the peak condition; rank from peak. PHP: mode defaults and validation,
leaderboard exclusion, `fallen_at` rules and 423, each clamp including a
legitimate fast-forward at maximum speed passing untouched.

## Left to the builder

Exact grace and slack values after reading the real speed buttons in
`main.js`; the layout of the goals strip and rank badges; how the locked build
buttons read; whether `Leaderboard.php` filters by a scope or an inline where.

## Calls I made (please check)

1. Fall is final and permanent.
2. Relaxed towns never appear on leaderboards.
3. Clamp, never reject.
4. Rank thresholds and which building unlocks at which rank are placeholders.
5. Existing towns become survival.
