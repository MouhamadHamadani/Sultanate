# Batch 8: events and day/night

Design, 2026-12-24. Status: **approved by Mouhamad.**

## Why

A town that has water, roads and souks has little left to watch for. Events give
the player something to prepare for and break up the long climb. The day/night
cycle is for the look of the town.

## Changed while building

The design first had events from Village rank and boarding up at 25%. The pacing
run showed that a village earns only 20 to 40 coins a day: it could neither save
the price of boarding up nor buy a watchtower, and a storm left it in debt.
Events now start at Town rank and boarding up costs 10%.

After the merge Mouhamad played it and asked for changes to "Day and night"
below, which they replace: one cycle is one game day, starting at midnight; the
top bar shows the hour; nights are darker (lighter at 8x); lived-in houses have
lit windows and a lantern; the browser keeps the time of day.

## Decided by Mouhamad

- Two events: robbers and sandstorms, announced before they strike.
- In survival, events do all three kinds of harm: coins and delay, damage that
  mends, and **wreck a few** houses at worst. Robbers steal and wreck;
  sandstorms damage, wreck and slow newcomers.
- A sandstorm is prepared for **both ways**: palm gardens shelter the houses
  near them for good, and the player can pay to board up the rest during the
  warning.
- A day is 40 seconds (was 20; already changed).
- Robbers are prevented by the watchtower (settled in batch 5: it is the police).
- Day/night runs on its own visual clock (roadmap).

Everything below that is not in this list is my call. Numbers are in
`config/sultanate.php` and are tuned in the batch.

## Events

### When

- A town gets events from Town rank (300 people). The first is at least 30 days
  after a save first reaches Town (`calm_days`). An old town already past Town
  gets the same 30 days, counted from its first save after the update, so no
  separate grace or migration is needed.
- Then one event every 30 days (`every_days`), moved by 0 to 9 days
  (`spread_days`). Robbers and sandstorms take turns.
- The day and the order come from the town's id and the event's number, so
  reloading cannot change them. 30 days is 20 minutes at normal speed.
- The warning starts 3 days before (`warning_days`), 2 minutes at normal speed.
- Days only pass while the game page is open, so nothing strikes while the
  player is away. A fallen town has no events.

### Who is exposed

Every standing house (empty and unserved ones included, rubble not) that is
outside protection. As with tax and demands, a large house counts by its
top-left cell.

| Event | Protected by |
|---|---|
| Robbers | a watchtower's reach |
| Sandstorm | a palm garden's reach, or boarding up |

- Only the watchtower counts against robbers, not the other order buildings.
  Research that widens watchtowers helps here too.
- The palm garden unlocks at **Village** instead of Town, so shelter can be
  built before the first storm. It keeps its price, reach and order effect.

### Boarding up

- A button on the storm warning. The price is 10% (`board_share`) of each
  exposed house's building price at its size: 6 for a small house.
- One click covers the whole town for that storm, houses built after the click
  included. It cannot be undone, and it is disabled when coins are short.

### The strike

On the day that brings the count to the event's day, in **survival**:

| Robbers | Sandstorm |
|---|---|
| take 3 days' tax (`loot_days`) from each exposed house | damage every exposed house |
| wreck one in five of them | wreck one in five of them |
| | slow newcomers |

- **Stolen coins:** 30 for a small house, more by size and level, whether or not
  it was paying. The treasury is never taken below 0.
- **Wrecking:** one in five of the exposed houses, rounded up, become rubble,
  never the town's last standing house. Which ones comes from the town, the day
  and the cell. Rubble behaves as it does today: it never mends and is rebuilt
  at full price.
- **Damage:** the house takes about a week of the existing wear (`damage`, 140
  decay), never enough on its own to collapse it. It looks battered and mends by
  itself if watered.
- **A damaged house pays no tax until it has mended.** This is a new rule and
  covers all damage, so a house recovering from a dry spell also pays nothing
  until it is whole. It still houses its people.
- **Slowed newcomers:** for 5 days (`slow_days`), by up to half, by the share of
  houses still exposed. Covering them lifts it. As with demands, this does not
  slow regrowth up to the town's peak.

In **relaxed**, nothing is wrecked, damaged or stolen. Both events only slow
newcomers as above.

A town with no exposed house loses nothing in either mode.

### On screen

- A warning card: what is coming, days left, how many houses are exposed, what
  they stand to lose (coins, damage and the tax damaged houses will not pay, how
  many wrecked; in relaxed, that newcomers will slow), and what protects them. The storm card has the board-up
  button.
- Exposed houses are marked on the map while the warning is up.
- A house's inspector says whether it is watched and sheltered.
- When a warning first appears with houses exposed, the game drops to normal
  speed (at 8× the warning would last 15 seconds). Building works while paused.
- With nothing exposed, a status line says the town is ready, and no card shows.
- After the strike a status line says what happened. A sandstorm also hazes the
  view for that day.
- All new text is in English and Arabic.

## Day and night

- One cycle lasts 6 game days (`days_per_cycle`), 4 minutes at normal speed.
- It follows the game clock: it stops when paused and runs faster at higher
  speeds. Nothing is stored; the time of day comes from the day count.
- The sun moves and changes colour, and the sky and haze change with it. Night
  is about a third of the cycle and stays light enough to build in.
- Look only: no rule reads it. Buildings get no lit windows (v2). The landing
  page stays in daylight. There is no on/off switch.

## Approaches

**How events are run**

- **Worked out in the browser from the town and the day (picked).** No schedule
  to store, and it matches how decay already works.
- Drawn by the server and sent to the client: more code and reply fields, and
  the server still could not check a strike, because it does not replay days.
- Applied by the server on save: needs a second copy of coverage in PHP.

**Sandstorm protection** (Mouhamad picked the third): pay on each warning only,
build windbreaks only, or both.

## Constraints and how it fits

- `resources/js/game/events.js`, new and pure (no DOM, no Three.js): the
  schedule, who is exposed, the board-up price, the coins stolen, which houses
  are damaged or wrecked. The no-tax rule goes in `taxOf` in `tick.js`.
- Config: an `events` block; `protects` on the watchtower and palm garden.
- Town state gets `events_from` (server-owned, set once by the save that first
  reaches Town, sent in the boot JSON and the save reply) and `boarded_for`
  (client-owned, the storm day paid for; posted with every save).
- The server adds no checks. Wrecking and paying only lower what a save claims,
  and the save endpoint still never rejects.
- The strike and the day count are saved together, so each strike happens once.
  Until a save carries it, a reload replays the same strike.

## Not in this batch

Other events, events while away, raiders or storms as moving objects, sound,
night changing any rule, server replay.

## Done when

- Node tests cover the schedule, exposure, the one-in-five cap, the last-house
  guard, stolen coins, damage and its lost tax, slowing and the board-up price. PHP tests cover `events_from`,
  the two state keys and the boot JSON.
- `scripts/pacing.mjs` plays events (its player builds protection or boards up),
  keeps the milestones within 25% and never ends a day in debt, and reports what
  events cost.
- Checked by hand in a browser on throwaway towns, in both modes and both
  languages, never the dev town.

## Known limits

- Boarding up is cheap late on: about 1,200 coins for 200 bare small houses,
  against hundreds of thousands held. It asks for attention more than money.
- The browser decides strikes, so a doctored client can skip them.
