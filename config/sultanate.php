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

    'starting_treasury' => 1500,

    /*
     * Every placeable the BUILD panel offers.
     *
     *   tile     - what Tile.type becomes when this is placed
     *   building - Building.building_type, or null when the tile alone carries it
     *   radius   - coverage radius in cells, null for non-service placeables
     *   role     - what the tick does with it: water | tax | order | null
     *   upkeep   - charged every tick for as long as it stands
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
            'glyph' => '⌂',
            'desc' => 'Twelve residents when fed',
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
        'souk' => [
            'label' => 'Souk stall',
            'tile' => 'service',
            'building' => 'souk',
            'radius' => 4,
            'role' => 'tax',
            'cost' => 220,
            'upkeep' => 5,
            'glyph' => '▤',
            'desc' => 'Taxes nearby footfall',
        ],
        'watchtower' => [
            'label' => 'Watchtower',
            'tile' => 'service',
            'building' => 'watchtower',
            'radius' => 8,
            'role' => 'order',
            'cost' => 480,
            'upkeep' => 24,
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
            'glyph' => '☪',
            'desc' => 'Order across eleven cells',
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
