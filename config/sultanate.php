<?php

/**
 * Single source of truth for the placeable catalog and tick constants.
 *
 * PHP validates the autosave payload against this; game.blade.php serialises it
 * to JSON for the client sim. Keeping one list means the server and the game
 * loop cannot drift apart on costs, radii or legal tile types.
 */
return [

    /*
     * The map a town is founded on when no size is given: a river and hills
     * (App\Support\Terrain) and land bought block by block (App\Support\Land).
     * The terrain is generated once and stored on the town, so changing the
     * generator numbers here leaves standing towns as they are.
     *
     *   map           - cells across and down
     *   block         - cells across one block of land
     *   start         - blocks across the square a new town owns, in the middle
     *   price_step    - the n-th block bought costs n times this
     *   river_width   - cells across the river; at least 2, or the river breaks
     *                   up diagonally where the bank moves
     *   river_run     - cells along the river between two places the bank may
     *                   move (by one cell)
     *   river_reach   - how far a channel on the bank carries water, as a well's
     *                   radius does
     *   hills         - how many round hills are tried (one that would break a
     *                   guarantee is left out) and their radius in cells
     *   min_buildable - least share of the starting square left buildable
     */
    'world' => [
        'map' => 50,
        'block' => 10,
        'start' => 3,
        'price_step' => 2000,
        'river_width' => 2,
        'river_run' => 4,
        'river_reach' => 9,
        'hills' => ['count' => 12, 'min_radius' => 1, 'max_radius' => 3],
        'min_buildable' => 0.8,
    ],

    /*
     * Game mode, chosen once at founding (Town::startFor) and stored on the
     * town. It decides whether a town can be lost and whether it counts.
     *
     * `survival` is the game as it has always been: ruin is real and a town
     * whose people are gone has fallen. `relaxed` is the same sim with the
     * stakes taken out — nothing ruins, nothing falls — and because a record
     * set with no risk is not comparable to one set with it, a relaxed town is
     * kept off the leaderboards entirely (`ranked` => false; Town::scopeRanked
     * reads this flag rather than naming a mode, so a third mode needs config
     * and nothing else).
     *
     *   ruin     - whether neglected houses can fall to rubble
     *   can_fall - whether the town as a whole can be lost (see 'fall' below)
     *   ranked   - whether the town is eligible for the leaderboards
     */
    'default_mode' => 'survival',

    'modes' => [
        'survival' => [
            'label' => 'Survival',
            'desc' => 'Neglect has a price. Houses fall to rubble, and a town that empties out is lost for good.',
            'ruin' => true, 'can_fall' => true, 'ranked' => true,
        ],
        'relaxed' => [
            'label' => 'Relaxed',
            'desc' => 'Build at your own pace. Nothing falls, nothing is lost — and nothing is ranked.',
            'ruin' => false, 'can_fall' => false, 'ranked' => false,
        ],
        // The practice town below. `tutorial` keeps it out of the mode picker,
        // the one-city rule, goals and events.
        'tutorial' => [
            'label' => 'Tutorial',
            'desc' => 'A small practice town. Nothing is ranked or lost.',
            'ruin' => false, 'can_fall' => false, 'ranked' => false, 'tutorial' => true,
        ],
    ],

    /*
     * The practice town: an open grid, only the buildings the steps need, and
     * twice the usual coins so that a mistake cannot strand anyone. The steps
     * are judged in the browser from the standing layout (tutorial.js), in
     * this order; `kind` says what is counted and `target` how many.
     */
    'tutorial' => [
        'size' => 14,
        'treasury' => 6000,
        'buildings' => ['road', 'housing', 'channel', 'well', 'souk_dates', 'date_grove', 'watchtower'],
        'steps' => [
            ['id' => 'road', 'kind' => 'roads', 'target' => 3, 'title' => 'Lay a road', 'hint' => 'Houses need one beside them.'],
            ['id' => 'well', 'kind' => 'wells', 'target' => 1, 'title' => 'Dig a well', 'hint' => 'Water starts here.'],
            ['id' => 'channel', 'kind' => 'channels', 'target' => 3, 'title' => 'Lead a channel from it', 'hint' => 'Water only travels along channels.'],
            ['id' => 'homes', 'kind' => 'homes', 'target' => 2, 'title' => 'Build two houses with water and road', 'hint' => 'A channel on one side, a road on another.'],
            ['id' => 'souk', 'kind' => 'taxed', 'target' => 1, 'title' => 'Open a date souk near them', 'hint' => 'Houses pay tax only inside a souk’s reach.'],
            ['id' => 'supply', 'kind' => 'fed', 'target' => 1, 'title' => 'Supply it from a date grove', 'hint' => 'Join them by road, or the souk collects half.'],
            ['id' => 'watch', 'kind' => 'watched', 'target' => 2, 'title' => 'Build a watchtower', 'hint' => 'Unwatched houses lower order.'],
        ],
    ],

    /*
     * When a survival town counts as fallen.
     *
     *   grace_days - how many days a town may sit with nobody in it before it
     *                falls. Long enough that one bad stretch, or a dug-out
     *                street waiting on its well, is a scare and not an ending;
     *                short enough that an abandoned town does not linger.
     *   min_peak   - the population a town must once have reached before it can
     *                fall at all. A brand-new town has no people yet, and an
     *                empty grid on day one must never read as a lost town. 12 is
     *                one household at the catalog's `residents_per_home`.
     */
    'fall' => ['grace_days' => 5, 'min_peak' => 12],

    /*
     * The rank ladder. A town's rank is the highest entry whose `min_pop` its
     * peak population has reached, and each placeable's `rank` (above) names the
     * rank at which it unlocks.
     *
     * The first rung is hamlet at 0, so every town has a rank from the first
     * tick, and the hamlet placeables must cover the whole core loop — water,
     * tax and order — or a new town could not be played at all. ModeTest pins
     * both. `city` is 600 on purpose: it is the same population that already
     * unlocks the `large` size tier, so the top rank and the biggest plots
     * arrive together.
     */
    'ranks' => [
        ['id' => 'hamlet', 'label' => 'Hamlet', 'min_pop' => 0],
        ['id' => 'village', 'label' => 'Village', 'min_pop' => 100],
        ['id' => 'town', 'label' => 'Town', 'min_pop' => 300],
        ['id' => 'city', 'label' => 'City', 'min_pop' => 600],
    ],

    /*
     * Bounds on what an autosave may claim. TownSaveController enforces them
     * through App\Support\SaveCeilings. The client sim is trusted to run the
     * economy, so these are plausibility limits, not a second simulation: an
     * autosave that claims more than an honest client could have produced since
     * the stored save is CLAMPED to its ceiling and logged ("save clamped"),
     * never rejected. save.js treats every 4xx as fatal and stops autosaving, so
     * a refusal would cost an honest player (a throttled tab, a clock skew) the
     * rest of their session.
     *
     *   max_speed       - the fastest game-speed multiplier the client offers;
     *                     ticks claimed since the last save are clamped to what
     *                     that speed allows in the elapsed wall time
     *   slack_ticks     - a flat allowance on top of that, for timer jitter and
     *                     a tab that wakes up and catches up
     *   treasury_slack  - how far over its best-case figure the treasury may
     *                     land before it is clamped back (1.25 = 25%)
     *   state_max_bytes - the most a town's `state` JSON may take; over it,
     *                     App\Support\TownState drops keys until it fits
     */
    'save_limits' => ['max_speed' => 8, 'slack_ticks' => 10, 'treasury_slack' => 1.25, 'state_max_bytes' => 16384],

    /*
     * Whether a save may build what the client would not have offered: off the
     * grid, on top of another building, or above the town's rank
     * (App\Support\SaveSpend::illegal). Every such build is logged ("save
     * invalid"). With `enforce` off that is all; with it on, the tile also goes
     * back to what was stored, or is dropped. The save is accepted either way.
     */
    'save_validation' => ['enforce' => false],

    /*
     * Enough to lay a real opening rather than a fragment of one: a well (350),
     * one date souk (220), the date grove that supplies it (250), a dozen road
     * and channel tiles (~250) and six houses (360) comes to ~1,430, and the
     * town still has room to make a mistake and dig again before tax arrives.
     * At 1,500 the first well plus a couple of houses left nothing, and the
     * opening minutes were spent waiting rather than building.
     * EconomyTest::test_a_new_town_can_afford_to_start pins the shape of that
     * opening so this cannot quietly drift back under it.
     *
     * Re-checked when every tier grew a real footprint: that opening is priced
     * at the *default* tier, and the default tier is the 1.0 anchor whose price
     * IS the catalog price, so every figure above still holds to the coin. What
     * changed is only what a player might reach for next — a 2x2 souk is 1,100
     * rather than 220 — and reaching for it early is meant to be a decision the
     * opening treasury does not simply hand you.
     */
    'starting_treasury' => 3000,

    /*
     * Days of full tax a town founded before the supply rule gets to build its
     * producers, counted from the day it is on when migrated (`state.supply_from`).
     * A town founded afterwards gets none.
     */
    'supply_grace_days' => 100,

    /*
     * Days a town founded before residents' demands gets to build for them,
     * counted from the day it is on when migrated (`state.demands_from`). A
     * town founded afterwards gets none.
     */
    'demand_grace_days' => 100,

    /*
     * Every placeable the BUILD panel offers.
     *
     *   tile     - what Tile.type becomes when this is placed
     *   building - Building.building_type, or null when the tile alone carries it
     *   radius   - coverage radius in cells, null for non-service placeables
     *   role     - what it does: water | tax | order | supply | civic | null
     *   meets    - the demand its radius answers (see 'unmet_demand_floor').
     *              Residents ask for it from the building's `rank` on.
     *   hall     - true for the town's seat (Grid#hall)
     *   limit    - the most of it a town may have standing
     *   supplies - (supply) the trade good it sends along the road
     *   feeds    - (supply) the most souks of that good one can feed
     *   needs_river - true when a side of it must touch the river
     *   upkeep   - charged every tick for as long as it stands
     *   sizes    - true when the small/medium/large variants below apply
     *   levels   - true when it can be upgraded through 'levels' below
     *   group    - which BUILD panel heading it sits under. Named `group` and
     *              not `category` because `category` is already taken, by the
     *              souks, for the trade good they carry — two different things
     *              that would otherwise collide on one key.
     *   faces    - true when the structure has a front in its geometry that
     *              should turn to face an adjacent road, the way housing
     *              already does. See `Grid#recompute`.
     *   rank     - the settlement rank (an `id` in 'ranks' below) a town must
     *              have reached before this is offered. Absent means hamlet.
     *              Client-side gate, like `min_pop` on the large tier: an
     *              affordance that paces the opening, not a lock.
     *   points   - research points one of these makes a day.
     *   points_cap - how many of them count. Absent means all of them.
     *
     * ── how these numbers were chosen ────────────────────────────────────
     *
     * Every structure carries upkeep, including housing and channels. Before
     * that, souks were the whole game: 95 to build, nothing to run, and each
     * one multiplied tax over a radius. The optimum was to carpet the map in
     * them, which is exactly what a real save did — 26 souks for 78 houses.
     *
     * Balanced against two reference towns, both at ~70-78 houses:
     *
     *   efficient  (6 well-spaced souks, 2 wells, 1 of each service)  +316/day
     *   sprawling  (26 overlapping souks, 7 wells, 11 services)        -60/day
     *
     * A house repays its 60 in 8 days while it is fed and inside a souk's
     * reach, and costs 2/day forever if it is not — so sprawl is a decision
     * with a price rather than free upside. Service buildings are priced to be
     * investments: the efficient town above costs 8,750 to build and repays
     * that in 28 days.
     */
    'placeables' => [
        'road' => [
            'label' => 'Road',
            'tile' => 'road',
            'building' => null,
            'radius' => null,
            'role' => null,
            'group' => 'infrastructure',
            'rank' => 'hamlet',
            'cost' => 10,
            'upkeep' => 0,
            'glyph' => '═',
            'desc' => 'Connects plots to the centre',
        ],
        'housing' => [
            'label' => 'Housing plot',
            'tile' => 'residential',
            'building' => null,
            'radius' => null,
            'role' => null,
            'group' => 'housing',
            'rank' => 'hamlet',
            'faces' => true,
            'cost' => 60,
            'upkeep' => 2,
            'sizes' => true,
            'levels' => true,
            'glyph' => '⌂',
            'desc' => 'Needs water and a road',
        ],
        'channel' => [
            'label' => 'Water channel',
            'tile' => 'water',
            'building' => null,
            'radius' => null,
            'role' => null,
            'group' => 'infrastructure',
            'rank' => 'hamlet',
            'cost' => 25,
            'upkeep' => 1,
            'glyph' => '≈',
            'desc' => 'Carries the well outward',
        ],
        'well' => [
            'label' => 'Well',
            'tile' => 'service',
            'building' => 'well',
            'radius' => 9,
            'role' => 'water',
            'group' => 'infrastructure',
            'rank' => 'hamlet',
            // No entrance and no front: a well head is the same from every side,
            // so there is nothing for a rotation to put on the road.
            'cost' => 350,
            'upkeep' => 10,
            'glyph' => '◎',
            'desc' => 'Water reaches :n cells',
        ],
        /*
         * Four souks, one per trade good. Identical economically — same cost,
         * upkeep, radius and tax role as the single souk they replace — so a
         * town that builds one of each pays four times the upkeep for exactly
         * the same tax. What the extra ones buy is `category` coverage, which
         * only speeds growth, and counts at most three goods (see
         * 'growth_bonus_per_category' and 'max_growth_goods' below).
         *
         * Each carries its own `building` type rather than sharing 'souk'.
         * building_type is the only thing a service tile persists, so four
         * variants sharing one would come back from a save as whichever
         * variant the catalog happened to list last, losing the category.
         * They still draw the same stall — buildings.js keys all four to one
         * builder and swaps the awning colour.
         */
        'souk_meat' => [
            'label' => 'Meat souk',
            'tile' => 'service',
            'building' => 'souk_meat',
            'radius' => 4,
            'role' => 'tax',
            'category' => 'meat',
            'group' => 'trade',
            'rank' => 'village',
            'faces' => true,
            'cost' => 220,
            'upkeep' => 5,
            'sizes' => true,
            'levels' => true,
            'glyph' => '▧',
            'desc' => 'Butchers, and the smoke off them',
        ],
        'souk_wool' => [
            'label' => 'Wool souk',
            'tile' => 'service',
            'building' => 'souk_wool',
            'radius' => 4,
            'role' => 'tax',
            'category' => 'wool',
            'group' => 'trade',
            'rank' => 'village',
            'faces' => true,
            'cost' => 220,
            'upkeep' => 5,
            'sizes' => true,
            'levels' => true,
            'glyph' => '▨',
            'desc' => 'Fleece, dye vats and looms',
        ],
        'souk_dates' => [
            'label' => 'Date souk',
            'tile' => 'service',
            'building' => 'souk_dates',
            'radius' => 4,
            'role' => 'tax',
            'category' => 'dates',
            'group' => 'trade',
            'rank' => 'hamlet',
            'faces' => true,
            'cost' => 220,
            'upkeep' => 5,
            'sizes' => true,
            'levels' => true,
            'glyph' => '▤',
            'desc' => 'Dates, figs and honey',
        ],
        'souk_fish' => [
            'label' => 'Fish souk',
            'tile' => 'service',
            'building' => 'souk_fish',
            'radius' => 4,
            'role' => 'tax',
            'category' => 'fish',
            'group' => 'trade',
            'rank' => 'village',
            'faces' => true,
            'cost' => 220,
            'upkeep' => 5,
            'sizes' => true,
            'levels' => true,
            'glyph' => '▥',
            'desc' => 'Nets, salt and the morning catch',
        ],
        /*
         * Producers, one per trade good. A souk is supplied when a producer of
         * its good is joined to it by road (Grid#_supply). One cell, no sizes,
         * no levels, no coverage radius.
         */
        'date_grove' => [
            'label' => 'Date grove',
            'tile' => 'service',
            'building' => 'date_grove',
            'radius' => null,
            'role' => 'supply',
            'supplies' => 'dates',
            'feeds' => 3,
            'group' => 'supply',
            'rank' => 'hamlet',
            'cost' => 250,
            'upkeep' => 4,
            'glyph' => '♣',
            'desc' => 'Supplies :n date souks by road',
        ],
        'livestock_farm' => [
            'label' => 'Livestock farm',
            'tile' => 'service',
            'building' => 'livestock_farm',
            'radius' => null,
            'role' => 'supply',
            'supplies' => 'meat',
            'feeds' => 3,
            'group' => 'supply',
            'rank' => 'village',
            'cost' => 250,
            'upkeep' => 4,
            'glyph' => '⊞',
            'desc' => 'Sheep and goats for :n meat souks',
        ],
        'camel_yard' => [
            'label' => 'Camel yard',
            'tile' => 'service',
            'building' => 'camel_yard',
            'radius' => null,
            'role' => 'supply',
            'supplies' => 'wool',
            'feeds' => 3,
            'group' => 'supply',
            'rank' => 'village',
            'cost' => 250,
            'upkeep' => 4,
            'glyph' => '⋒',
            'desc' => 'Camel hair for :n wool souks',
        ],
        'fishing_dock' => [
            'label' => 'Fishing dock',
            'tile' => 'service',
            'building' => 'fishing_dock',
            'radius' => null,
            'role' => 'supply',
            'supplies' => 'fish',
            'feeds' => 3,
            'needs_river' => true,
            'group' => 'supply',
            'rank' => 'village',
            'cost' => 250,
            'upkeep' => 4,
            'glyph' => '⊥',
            'desc' => 'On the river; supplies :n fish souks',
        ],
        'watchtower' => [
            'label' => 'Watchtower',
            'tile' => 'service',
            'building' => 'watchtower',
            'radius' => 8,
            'role' => 'order',
            'group' => 'services',
            'rank' => 'hamlet',
            // The shaft is a cylinder and reads the same from every angle, but
            // the door at its foot does not — and because everything above the
            // door is radially symmetric, turning the tower moves the door and
            // nothing else. Free to rotate, so it rotates.
            'faces' => true,
            // The police: houses it reaches are safe from robbers (`events`).
            'protects' => 'robbers',
            'cost' => 480,
            'upkeep' => 24,
            'sizes' => true,
            'glyph' => '▲',
            'desc' => 'Order across :n cells',
        ],
        'hakim' => [
            'label' => "Hakim's house",
            'tile' => 'service',
            'building' => 'hakim',
            // The design ships no hakim, so this is set by role: the cheap
            // order building, half the mosque's reach at a third of its cost.
            'radius' => 6,
            'role' => 'order',
            'meets' => 'health',
            'group' => 'services',
            'rank' => 'town',
            'faces' => true,
            'cost' => 300,
            'upkeep' => 16,
            'sizes' => true,
            'glyph' => '☾',
            'desc' => 'Health across :n cells',
        ],
        'mosque' => [
            'label' => 'Friday mosque',
            'tile' => 'service',
            'building' => 'mosque',
            'radius' => 11,
            'role' => 'order',
            'meets' => 'faith',
            'group' => 'services',
            'rank' => 'city',
            'faces' => true,
            'cost' => 850,
            'upkeep' => 38,
            'sizes' => true,
            'glyph' => '☪',
            'desc' => 'Order across :n cells',
        ],
        // Civic buildings keep no order: the school answers a demand and the
        // city hall is the town's seat. School upkeep was 18 in the design:
        // at Village a town of some 23 houses can need three schools beside the
        // hall, and from 14 a day up `scripts/pacing.mjs`'s player goes into
        // debt. 12 leaves a coin of margin.
        'school' => [
            'label' => 'School',
            'tile' => 'service',
            'building' => 'school',
            'radius' => 7,
            'role' => 'civic',
            'meets' => 'learning',
            'group' => 'services',
            'rank' => 'village',
            'faces' => true,
            'cost' => 400,
            'upkeep' => 12,
            'sizes' => true,
            'points' => 1,
            'points_cap' => 10,
            'glyph' => '✎',
            'desc' => 'Learning across :n cells',
        ],
        // Answers no demand: it is there for the research it opens and makes.
        'library' => [
            'label' => 'Library',
            'tile' => 'service',
            'building' => 'library',
            'radius' => null,
            'role' => 'civic',
            'group' => 'services',
            'rank' => 'town',
            'faces' => true,
            'limit' => 1,
            'cost' => 1200,
            'upkeep' => 30,
            'points' => 3,
            'glyph' => '▤',
            'desc' => 'Opens the library projects',
        ],
        'city_hall' => [
            'label' => 'City hall',
            'tile' => 'service',
            'building' => 'city_hall',
            'radius' => null,
            'role' => 'civic',
            'hall' => true,
            'limit' => 1,
            'group' => 'services',
            'rank' => 'village',
            'faces' => true,
            'cost' => 600,
            'upkeep' => 20,
            'glyph' => '♜',
            'desc' => 'The seat of the town; one only',
        ],
        'garden' => [
            'label' => 'Palm garden',
            'tile' => 'service',
            'building' => 'garden',
            // Cheap to build, cheap to run, and reaches almost nothing. Priced
            // so carpeting the map in gardens costs more upkeep AND more land
            // than four hakims covering the same ground — a garden is for the
            // corner a real order building cannot justify, not a substitute.
            'radius' => 2,
            'role' => 'order',
            'group' => 'services',
            // Village, a rank before events begin, so a town can shelter from the
            // first sandstorm: its palms break the wind over the houses it reaches.
            'rank' => 'village',
            'protects' => 'sandstorm',
            // Palms and herb beds scattered inside a low wall — no entrance,
            // nothing to point at a road.
            'cost' => 45,
            'upkeep' => 2,
            'glyph' => '❈',
            'desc' => 'Shade, and a little calm',
        ],
    ],

    /*
     * The tier a tool starts on when it is picked up, and the one every
     * `Grid#place` call falls back to when no tier is named.
     *
     * `small` because it is the only tier that puts a building exactly where
     * the player clicked and nowhere else. Every tier above it now commits
     * ground the player did not point at — a medium eats the three cells down
     * and right of the cursor, a large eats eight — and there is no refund. A
     * first-time player clicking "Housing plot" should not lose a channel-side
     * plot they were saving, so opting *up* is a deliberate click on a button
     * that shows the price and the span, and opting up is where the game is.
     */
    'default_size' => 'small',

    /*
     * Size variants.
     *
     *   households - scales both residents held and tax paid, so a smaller tier
     *                is not simply a cheaper way to buy the same flat tax
     *   radius     - scales a service building's reach instead
     *   footprint  - how many cells across: N of an NxN block. Every tier now
     *                spends real ground — 1x1, 2x2, 3x3
     *   min_pop    - population needed before the tier unlocks
     *   scale/lift - rendering only: footprint and height multipliers
     *
     * ── the ladder ───────────────────────────────────────────────────────
     *
     * `small` is the base unit and the 1.0 anchor: one cell, catalog price,
     * catalog upkeep, catalog reach. Everything the BUILD panel prints beside a
     * placeable is what a small one costs, which is what makes that number
     * honest now that it is also the default tier.
     *
     * A tier standing on f² cells has to be worth more than f² base units on
     * the same ground, or nobody would ever choose it. It is worth *25% more*:
     *
     *   footprint 2 -> 4 cells -> 4 x 1.25 = 5.0
     *   footprint 3 -> 9 cells -> 9 x 1.25 = 11.25, taken as 11.0
     *
     * and `cost`, `upkeep` and `households` all take that same multiplier. That
     * is the whole tuning decision, and it is deliberate that they move
     * together: paying 25% more money for 25% more people means **payback is
     * identical on every tier — 7.5 days flat**. A bigger building is never a
     * better return. It is a different shape of town.
     *
     * Housing, on the ground each option actually occupies:
     *
     *                      cost  households  net/day  fills in  to patrol
     *   on a 2x2:
     *     4x small          240      4.0        32     17 days      4
     *     1x medium         300      5.0        40     60 days      1
     *   on a 3x3:
     *     9x small          540      9.0        72     39 days      9
     *     1x medium + 5x small
     *                       600     10.0        80     45 days      6
     *     1x large          660     11.0        88    132 days      1
     *
     * Every step up that ladder is more people, more income and fewer houses to
     * keep inside an order radius, bought with more money up front.
     *
     * "fills in" is that block filling as a town of its own, with no trade
     * goods: a house takes at most one person a day, and the whole town at most
     * `tick.arrivals`. So a big plot fills slower only while the town has fewer
     * growing houses than that cap (two or three). In a grown town the cap sets
     * the pace whatever the shape, and the price of a big plot is the money and
     * the ground up front.
     *
     * `radius` moves with `cost`, not with `households`, because a service
     * building sells area rather than people: reach has to be worth what it
     * costs, so radius² tracks the cost multiplier and lands just under it
     * (4.84 against 5.0, and 10.89 against 11.0). Just under, never over — the
     * 4 or 9 cells it stands on are the honest downside, exactly as they were
     * when large first grew a footprint.
     */
    'sizes' => [
        'small' => [
            'label' => 'Small',
            'households' => 1.0, 'cost' => 1.0, 'upkeep' => 1.0, 'radius' => 1.0,
            'footprint' => 1,
            'min_pop' => 0,
            'scale' => 0.88, 'lift' => 1.0,
        ],
        'medium' => [
            'label' => 'Medium',
            'households' => 5.0, 'cost' => 5.0, 'upkeep' => 5.0, 'radius' => 2.2,
            'footprint' => 2,
            'min_pop' => 0,
            'scale' => 1.6, 'lift' => 1.2,
        ],
        'large' => [
            'label' => 'Large',
            'households' => 11.0, 'cost' => 11.0, 'upkeep' => 11.0, 'radius' => 3.3,
            'footprint' => 3,
            // A souk only becomes a covered market once there is a town to
            // serve. Client-side gate: this is a single-player economy the
            // player already owns outright, so it is an affordance, not a lock.
            'min_pop' => 600,
            'scale' => 2.4, 'lift' => 1.5,
        ],
    ],

    /*
     * `scale`/`lift` are rendering only, and every value above is set to leave
     * the same *relative* set-back inside whatever block its tier occupies —
     * roughly 13% of the block on each side. A structure that fills its
     * footprint edge to edge reads as a seam against its neighbours rather than
     * as one large building; the margin is what makes it read as a courtyard,
     * and it has to grow with the block or a 3x3 would look like a slab.
     *
     *   small   0.88 x ~0.9 geometry = ~0.79 of 1 cell  -> ~0.10 each side
     *   medium  1.6                  = ~1.47 of 2 cells -> ~0.27 each side
     *   large   2.4                  = ~2.20 of 3 cells -> ~0.40 each side
     *
     * `lift` climbs more slowly than `scale` on purpose: real buildings widen
     * faster than they heighten, and a 3x3 lifted by its full 2.4 would be a
     * tower rather than a compound.
     */

    /*
     * Building levels, for the placeables marked `levels`. A building is placed
     * at level 1 and upgraded in place; it keeps its size and its ground.
     *
     *   cost       - price of the step *into* this level, as a multiple of the
     *                building's catalog cost at its size
     *   households - residents held (housing)
     *   tax        - tax a home pays
     *   upkeep     - daily running cost
     *   radius     - a souk's reach
     *   trade      - tax bonus a souk gives the homes it covers; the best one in
     *                reach wins, they never stack
     *   rank       - the 'ranks' rung a town needs before it may take the step
     *
     * Every multiplier is over level 1 and sits on top of the size tier.
     *
     * An upgrade needs no land, road, channel, souk or patrol, so it has to be a
     * slower return than building again: its marginal payback is 11.25 days into
     * level 2 and 15 into level 3, against 7.5 for a new house, on every size
     * tier. A souk's radius^2 (1.56x, 2.25x) stays under the total paid for it
     * (1.75x, 2.75x), for the same reason size tiers keep reach under cost.
     */
    'levels' => [
        1 => ['cost' => 0.0,  'households' => 1.0, 'tax' => 1.0, 'upkeep' => 1.0, 'radius' => 1.0,  'trade' => 1.0, 'rank' => 'hamlet'],
        2 => ['cost' => 0.75, 'households' => 1.5, 'tax' => 1.5, 'upkeep' => 1.5, 'radius' => 1.25, 'trade' => 1.1, 'rank' => 'village'],
        3 => ['cost' => 1.0,  'households' => 2.0, 'tax' => 2.0, 'upkeep' => 2.0, 'radius' => 1.5,  'trade' => 1.2, 'rank' => 'town'],
    ],

    /*
     * Goals, judged by App\Support\Goals on every save. Each is reached once and
     * its reward waits to be claimed. The client shows the first open goal of
     * each `chain`, in the order listed here.
     *
     *   kind   - peak: highest population reached
     *            homes: houses standing (rubble does not count)
     *            souk_goods: different trade goods with a souk standing
     *            level: houses and souks at `level` or higher
     *   target - the count that meets it
     *
     * `node scripts/pacing.mjs` fails if all the rewards together reach 15% of
     * the tax taken on the way to 1,000 people.
     */
    'goals' => [
        ['id' => 'people_50', 'chain' => 'people', 'title' => 'Reach 50 people', 'kind' => 'peak', 'target' => 50, 'reward' => ['coins' => 100]],
        ['id' => 'people_100', 'chain' => 'people', 'title' => 'Reach 100 people', 'kind' => 'peak', 'target' => 100, 'reward' => ['coins' => 150]],
        ['id' => 'people_300', 'chain' => 'people', 'title' => 'Reach 300 people', 'kind' => 'peak', 'target' => 300, 'reward' => ['coins' => 300]],
        ['id' => 'people_600', 'chain' => 'people', 'title' => 'Reach 600 people', 'kind' => 'peak', 'target' => 600, 'reward' => ['coins' => 600]],
        ['id' => 'people_1000', 'chain' => 'people', 'title' => 'Reach 1,000 people', 'kind' => 'peak', 'target' => 1000, 'reward' => ['coins' => 1200]],
        ['id' => 'homes_10', 'chain' => 'building', 'title' => 'Have 10 houses standing', 'kind' => 'homes', 'target' => 10, 'reward' => ['coins' => 100]],
        ['id' => 'homes_25', 'chain' => 'building', 'title' => 'Have 25 houses standing', 'kind' => 'homes', 'target' => 25, 'reward' => ['coins' => 200]],
        ['id' => 'souks_3', 'chain' => 'building', 'title' => 'Open souks for three different goods (Village)', 'kind' => 'souk_goods', 'target' => 3, 'reward' => ['coins' => 300]],
        ['id' => 'homes_50', 'chain' => 'building', 'title' => 'Have 50 houses standing', 'kind' => 'homes', 'target' => 50, 'reward' => ['coins' => 400]],
        ['id' => 'level2_1', 'chain' => 'upgrading', 'title' => 'Raise a building to level 2 (Village)', 'kind' => 'level', 'level' => 2, 'target' => 1, 'reward' => ['coins' => 200]],
        ['id' => 'level2_5', 'chain' => 'upgrading', 'title' => 'Have 5 buildings at level 2 or higher (Village)', 'kind' => 'level', 'level' => 2, 'target' => 5, 'reward' => ['coins' => 400]],
        ['id' => 'level3_1', 'chain' => 'upgrading', 'title' => 'Raise a building to level 3 (Town)', 'kind' => 'level', 'level' => 3, 'target' => 1, 'reward' => ['coins' => 500]],
        ['id' => 'level3_5', 'chain' => 'upgrading', 'title' => 'Have 5 buildings at level 3 (Town)', 'kind' => 'level', 'level' => 3, 'target' => 5, 'reward' => ['coins' => 900]],
    ],

    /*
     * Events: robbers and sandstorms, taking turns, from the rank `rank`. Town,
     * not Village: a village earns about 20 coins a day, and could neither board
     * up nor buy a watchtower before going into debt. All of it is worked out in the browser from the town's id and the day
     * (resources/js/game/events.js); the server only sets `state.events_from`,
     * the earliest day of the first one.
     *
     *   calm_days    - days from the first save at `rank` to the first event
     *   every_days   - days between events, plus 0..spread_days
     *   warning_days - how long before the strike it is announced
     *   board_share  - boarding up against a storm, as a share of each exposed
     *                  house's building price
     *   loot_days    - days of a house's tax the robbers take from it
     *   wreck_one_in - of the exposed houses, rounded up, become rubble (never
     *                  the last house standing)
     *   damage       - decay a storm adds, never enough to collapse a house
     *   slow_days    - how long newcomers hang back, by up to `slow_max`, by the
     *                  share of houses still exposed
     */
    'events' => [
        'rank' => 'town',
        'calm_days' => 30,
        'every_days' => 30,
        'spread_days' => 9,
        'warning_days' => 3,
        'board_share' => 0.1,
        'loot_days' => 3,
        'wreck_one_in' => 5,
        'damage' => 140,
        'slow_days' => 5,
        'slow_max' => 0.5,
    ],

    /*
     * The research tech tree. Schools and the library make points (`points` on
     * the placeable); a project costs points and coins, takes `days`, and its
     * `effect` then holds for good. `requires` is the project above it in its
     * branch; `building` is what must stand to start it.
     *
     * Effects: radius (tool => cells further), upkeep (tool => factor),
     * feeds (souks more per producer), tax and residents (added to 1),
     * arrivals (added to 1). Projects stack by adding, upkeep by multiplying.
     *
     * `node scripts/pacing.mjs` prints when its player finishes each one and
     * fails if the last falls outside days 500 to 900.
     */
    'research' => [
        'deep_wells' => ['branch' => 'water', 'building' => 'school', 'requires' => null,
            'points' => 80, 'coins' => 800, 'days' => 8, 'effect' => ['radius' => ['well' => 3]],
            'label' => 'Deep wells', 'desc' => 'Wells water 3 cells further'],
        'sealed_channels' => ['branch' => 'water', 'building' => 'school', 'requires' => 'deep_wells',
            'points' => 450, 'coins' => 5000, 'days' => 20, 'effect' => ['upkeep' => ['channel' => 0]],
            'label' => 'Sealed channels', 'desc' => 'Channels cost nothing to keep'],
        'qanats' => ['branch' => 'water', 'building' => 'library', 'requires' => 'sealed_channels',
            'points' => 1000, 'coins' => 20000, 'days' => 30, 'effect' => ['radius' => ['well' => 3]],
            'label' => 'Qanats', 'desc' => 'Wells water 3 cells further again'],
        'market_scales' => ['branch' => 'trade', 'building' => 'school', 'requires' => null,
            'points' => 40, 'coins' => 500, 'days' => 5, 'effect' => ['tax' => 0.1],
            'label' => 'Market scales', 'desc' => 'Houses pay 10% more tax'],
        'pack_saddles' => ['branch' => 'trade', 'building' => 'school', 'requires' => 'market_scales',
            'points' => 300, 'coins' => 3000, 'days' => 15, 'effect' => ['feeds' => 1],
            'label' => 'Pack saddles', 'desc' => 'A producer feeds 4 souks, not 3'],
        'tax_registers' => ['branch' => 'trade', 'building' => 'library', 'requires' => 'pack_saddles',
            'points' => 1200, 'coins' => 30000, 'days' => 40, 'effect' => ['tax' => 0.1],
            'label' => 'Tax registers', 'desc' => 'Houses pay 10% more tax again, 20% in all'],
        'lime_plaster' => ['branch' => 'homes', 'building' => 'school', 'requires' => null,
            'points' => 220, 'coins' => 2000, 'days' => 12, 'effect' => ['upkeep' => ['housing' => 0.5]],
            'label' => 'Lime plaster', 'desc' => 'House upkeep is halved'],
        'caravan_news' => ['branch' => 'homes', 'building' => 'school', 'requires' => 'lime_plaster',
            'points' => 600, 'coins' => 8000, 'days' => 25, 'effect' => ['arrivals' => 0.1],
            'label' => 'Caravan news', 'desc' => 'Newcomers arrive 10% faster'],
        'courtyard_houses' => ['branch' => 'homes', 'building' => 'library', 'requires' => 'caravan_news',
            'points' => 750, 'coins' => 15000, 'days' => 30, 'effect' => ['residents' => 0.15],
            'label' => 'Courtyard houses', 'desc' => 'Houses hold 15% more people'],
        'watch_beacons' => ['branch' => 'services', 'building' => 'school', 'requires' => null,
            'points' => 150, 'coins' => 1500, 'days' => 10, 'effect' => ['radius' => ['watchtower' => 2]],
            'label' => 'Watch beacons', 'desc' => 'Watchtowers cover 2 cells further'],
        'herb_gardens' => ['branch' => 'services', 'building' => 'school', 'requires' => 'watch_beacons',
            'points' => 375, 'coins' => 4000, 'days' => 18, 'effect' => ['radius' => ['hakim' => 2]],
            'label' => 'Herb gardens', 'desc' => 'The hakim reaches 2 cells further'],
        'great_teachers' => ['branch' => 'services', 'building' => 'library', 'requires' => 'herb_gardens',
            'points' => 1500, 'coins' => 40000, 'days' => 45, 'effect' => ['radius' => ['school' => 2, 'mosque' => 2]],
            'label' => 'Great teachers', 'desc' => 'Schools and mosques reach 2 cells further'],
    ],

    /*
     * Flat per-tile tick constants. Mirrored in resources/js/game/tick.js —
     * that file is the one that runs; these exist so the server can sanity-check
     * an autosave payload rather than trust whatever the client posts.
     */
    'tick' => [
        /*
         * Wall-clock length of one game day at 1x speed. main.js has carried
         * this as its own MS_PER_TICK literal; the save limits above need the
         * same number, so it moves here and the client reads it from the boot
         * payload — one value, so the loop and the server's idea of "how many
         * days can have passed" cannot disagree.
         *
         * 60 s, chosen by the owner on 2026-12-24: 2 s, 20 s and then 40 s
         * all played too fast. Every rule counts days, so this slows them all
         * alike and needs no other figure changed.
         */
        'ms_per_day' => 60000,

        'tax_per_watered_home' => 10,
        'residents_per_home' => 12,
        'order_penalty_per_uncovered' => 2,
        'order_floor_for_growth' => 40,
        'growth_per_tick' => 1,
        'decline_per_tick' => 1,

        /*
         * The most people the whole town takes in on a day, as bands of
         * [from_population, newcomers_per_10_days]: the last band reached
         * applies, and trade goods raise it (below). Growth per house alone
         * put Village on day 4 and 1,000 people on day 31, about a minute of
         * play. Only a net rise above the town's peak is capped: regrowth
         * after a loss goes at the per-house rate, and money (tax is per
         * house) does not depend on it. A day's decline is scaled by how full
         * the town's peak made the houses.
         *
         * Set against `node scripts/pacing.mjs`, which fails if a milestone
         * drifts more than 25% from: 100 people on day 30, 300 on 120, 600 on
         * 300, 1,000 on 600, or about 10, 40, 100 and 200 minutes at 1x. It
         * measures days 30, 123–130, 297–304 and 586–594 on maps 1, 2 and 3.
         * The rate falls from 2.9 people a day to 1.2 so each rank is a longer
         * climb than the last. Keep every band at 10 or more: under one a day,
         * some days bring nobody. Unmet demands and High tax do scale a band
         * below that (at the floor 12 becomes 6), and the empty days are the
         * slowing itself.
         */
        'arrivals' => [[0, 29], [100, 19], [300, 15], [600, 12]],

        /*
         * Share of the homeless (people beyond what every standing house, dry
         * and ruined ones included, could hold) who leave each day, rounded up.
         * Without it, demolishing every house froze the population and the town
         * could never fall. 0.25 empties 1,000 people in 22 days.
         */
        'homeless_leave_share' => 0.25,

        /*
         * Souk categories. A served home grows faster for each trade good that
         * reaches it, counting at most three of the four — 1x at none, 1.45x at
         * three.
         *
         * Chosen against the same two reference towns as the tax numbers, and
         * deliberately the *only* thing categories touch:
         *
         *   - Tax is untouched, so a second and third souk over the same houses
         *     earn nothing extra. Three souks cost 660 to build and 15/day
         *     against one souk's 220 and 5/day for identical income — the bonus
         *     has to be bought out of profit, and can never pay for itself in
         *     money. That is what stops "carpet the map in souks", the exact
         *     exploit the upkeep pass was introduced to kill.
         *   - It only ever adds. A home no souk reaches contributes exactly 1
         *     to the growth pool, as it did before categories existed, so this
         *     cannot read as an invisible tax on a town that ignores it.
         *
         * 0.15 sizes it against the climb it shortens. It raises what each
         * reached home takes in, and the town's `arrivals` cap: each good adds
         * 0.15 of the band's rate once it reaches as many homes as that rate
         * brings people a day (less for fewer), and a home no souk reaches
         * never lowers it. So three goods bring people up to 1.45x as
         * fast. Worth 440 and 10/day to a player racing the leaderboard's
         * peak-population metric, never worth it to one who just wants the town
         * solvent.
         */
        'growth_bonus_per_category' => 0.15,

        /*
         * Supply. A souk with no producer of its good joined to it by road
         * collects this share of its tax; 1 would switch the rule off.
         */
        'unsupplied_tax_share' => 0.5,

        /*
         * The most trade goods that speed growth, per house and for the whole
         * town. There are four; a fourth earns no more than three, so the
         * pacing above holds.
         */
        'max_growth_goods' => 3,

        /*
         * Demands. Residents ask for what each unlocked `meets` building gives;
         * the share of served houses it reaches, averaged over the demands,
         * scales the town's `arrivals` from this (none reached) up to 1 (all
         * reached). Regrowth up to the peak is not slowed and nobody leaves.
         */
        'unmet_demand_floor' => 0.5,

        /*
         * The settings a standing city hall offers. `tax` scales what every
         * house pays and `arrivals` the cap on newcomers above. With no city
         * hall, or an unknown setting, it is `normal`. 0.8 and 1.2 so a 10-coin
         * house pays a whole number.
         */
        'tax_levels' => [
            'low' => ['label' => 'Low', 'tax' => 0.8, 'arrivals' => 1.25],
            'normal' => ['label' => 'Normal', 'tax' => 1.0, 'arrivals' => 1.0],
            'high' => ['label' => 'High', 'tax' => 1.2, 'arrivals' => 0.75],
        ],

        /*
         * Visible decline. A neglected house takes 16 to 48 days to fall,
         * jittered per house so a quarter dies one household at a time rather
         * than all at once. Water mends it at twice the rate it rots, so a
         * quarter you reach in time comes back — but rubble never does.
         *
         * The base is 10 rather than 1 on purpose: decay is a whole number, so
         * the per-house jitter can only separate collapses into as many days as
         * there are distinct integer rates. At base 10 that is eleven.
         *
         * 16-48 days is long enough to notice the alert and dig, short enough
         * that ignoring it costs you the quarter.
         */
        'decay_per_dry_tick' => 10,
        'repair_per_wet_tick' => 20,
        'ruined_at' => 240,
    ],
];
