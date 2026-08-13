<?php

/**
 * Single source of truth for the placeable catalog and tick constants.
 *
 * PHP validates the autosave payload against this; game.blade.php serialises it
 * to JSON for the client sim. Keeping one list means the server and the game
 * loop cannot drift apart on costs, radii or legal tile types.
 */
return [

    'grid' => ['w' => 24, 'h' => 20],

    /*
     * Town size, chosen once at founding (Town::startFor) and stored on the
     * town itself — grid_w/grid_h were already per-town columns, so this only
     * adds a way to pick them instead of always taking the 'grid' default
     * above. 'medium' below intentionally matches 'grid' so an unspecified
     * size (tests, the seeder) behaves exactly as it did before this existed.
     */
    'town_sizes' => [
        'small' => [
            'label' => 'Small', 'w' => 16, 'h' => 14,
            'desc' => 'A tight walled quarter. Quick to fill, easy to master.',
        ],
        'medium' => [
            'label' => 'Medium', 'w' => 24, 'h' => 20,
            'desc' => 'The classic footprint — room to grow without sprawl.',
        ],
        'large' => [
            'label' => 'Large', 'w' => 34, 'h' => 28,
            'desc' => 'A sultanate in waiting. Needs a real road network.',
        ],
    ],

    // Bounds for a custom-sized town. Floor keeps a well's 9-cell reach from
    // covering the whole map; ceiling keeps the per-tick grid walk (and the
    // mountain ring around it) cheap.
    'town_size_bounds' => ['min' => 12, 'max' => 60],

    'starting_treasury' => 1500,

    /*
     * Every placeable the BUILD panel offers.
     *
     *   tile     - what Tile.type becomes when this is placed
     *   building - Building.building_type, or null when the tile alone carries it
     *   radius   - coverage radius in cells, null for non-service placeables
     *   role     - what the tick does with it: water | tax | order | null
     *   upkeep   - charged every tick for as long as it stands
     *   sizes    - true when the small/medium/large variants below apply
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
            'cost' => 60,
            'upkeep' => 2,
            'sizes' => true,
            'glyph' => '⌂',
            'desc' => 'Needs water and a road',
        ],
        'channel' => [
            'label' => 'Water channel',
            'tile' => 'water',
            'building' => null,
            'radius' => null,
            'role' => null,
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
            'cost' => 350,
            'upkeep' => 10,
            'glyph' => '◎',
            'desc' => 'Nine cells of water reach',
        ],
        /*
         * Three souks, one per trade good. Identical economically — same cost,
         * upkeep, radius and tax role as the single souk they replace — so a
         * town that builds one of each pays three times the upkeep for exactly
         * the same tax. What the extra two buy is `category` coverage, which
         * only speeds growth (see 'growth_bonus_per_category' below).
         *
         * Each carries its own `building` type rather than sharing 'souk'.
         * building_type is the only thing a service tile persists, so three
         * variants sharing one would come back from a save as whichever
         * variant the catalog happened to list last, losing the category.
         * They still draw the same stall — buildings.js keys all three to one
         * builder and swaps the awning colour.
         */
        'souk_meat' => [
            'label' => 'Meat souk',
            'tile' => 'service',
            'building' => 'souk_meat',
            'radius' => 4,
            'role' => 'tax',
            'category' => 'meat',
            'cost' => 220,
            'upkeep' => 5,
            'sizes' => true,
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
            'cost' => 220,
            'upkeep' => 5,
            'sizes' => true,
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
            'cost' => 220,
            'upkeep' => 5,
            'sizes' => true,
            'glyph' => '▤',
            'desc' => 'Dates, figs and honey',
        ],
        'watchtower' => [
            'label' => 'Watchtower',
            'tile' => 'service',
            'building' => 'watchtower',
            'radius' => 8,
            'role' => 'order',
            'cost' => 480,
            'upkeep' => 24,
            'sizes' => true,
            'glyph' => '▲',
            'desc' => 'Order across eight cells',
        ],
        'hakim' => [
            'label' => "Hakim's house",
            'tile' => 'service',
            'building' => 'hakim',
            // The design ships no hakim, so this is set by role: the cheap
            // order building, half the mosque's reach at a third of its cost.
            'radius' => 6,
            'role' => 'order',
            'cost' => 300,
            'upkeep' => 16,
            'sizes' => true,
            'glyph' => '☾',
            'desc' => 'Health across six cells',
        ],
        'mosque' => [
            'label' => 'Friday mosque',
            'tile' => 'service',
            'building' => 'mosque',
            'radius' => 11,
            'role' => 'order',
            'cost' => 850,
            'upkeep' => 38,
            'sizes' => true,
            'glyph' => '☪',
            'desc' => 'Order across eleven cells',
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
            'cost' => 45,
            'upkeep' => 2,
            'glyph' => '❈',
            'desc' => 'Shade, and a little calm',
        ],
    ],

    /*
     * Size variants. The footprint stays 1x1 — size scales what a structure is
     * worth, not the ground it takes.
     *
     *   households - scales both residents held and tax paid, so a small house
     *                is not simply a cheaper way to buy the same flat tax
     *   radius     - scales a service building's reach instead
     *   min_pop    - population needed before the tier unlocks
     *   scale/lift - rendering only: footprint and height multipliers
     *
     * Deliberately near-neutral on money per head — large costs 1.9x for 1.75x
     * the households — because the thing large actually buys is land, and land
     * next to a channel is the scarce resource in this game.
     */
    'sizes' => [
        'small' => [
            'label' => 'Small',
            'households' => 0.5, 'cost' => 0.55, 'upkeep' => 0.5, 'radius' => 0.7,
            'min_pop' => 0,
            'scale' => 0.72, 'lift' => 0.8,
        ],
        'medium' => [
            'label' => 'Medium',
            'households' => 1.0, 'cost' => 1.0, 'upkeep' => 1.0, 'radius' => 1.0,
            'min_pop' => 0,
            'scale' => 0.88, 'lift' => 1.0,
        ],
        'large' => [
            'label' => 'Large',
            'households' => 1.75, 'cost' => 1.9, 'upkeep' => 1.9, 'radius' => 1.35,
            // A souk only becomes a covered market once there is a town to
            // serve. Client-side gate: this is a single-player economy the
            // player already owns outright, so it is an affordance, not a lock.
            'min_pop' => 600,
            'scale' => 1.0, 'lift' => 1.2,
        ],
    ],

    /*
     * Flat per-tile tick constants. Mirrored in resources/js/game/tick.js —
     * that file is the one that runs; these exist so the server can sanity-check
     * an autosave payload rather than trust whatever the client posts.
     */
    'tick' => [
        'tax_per_watered_home' => 10,
        'residents_per_home' => 12,
        'order_penalty_per_uncovered' => 2,
        'order_floor_for_growth' => 40,
        'growth_per_tick' => 1,
        'decline_per_tick' => 1,

        /*
         * Souk categories. A served home grows faster for each of the three
         * trade goods that reaches it — 1x at none, 1.45x at all three.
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
         * 0.15 sizes it against the fill time it shortens: a medium home holds
         * 12 and gains 1/day, so it fills in 12 days at 1x and 8.3 at 1.45x.
         * Under half a house's payback period (7.5-8.3 days) — worth 440 and
         * 10/day to a player racing the leaderboard's peak-population metric,
         * never worth it to one who just wants the town solvent.
         */
        'growth_bonus_per_category' => 0.15,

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
