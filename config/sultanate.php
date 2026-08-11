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

    'starting_treasury' => 2000,

    /*
     * Every placeable the BUILD panel offers.
     *
     *   tile     - what Tile.type becomes when this is placed
     *   building - Building.building_type, or null when the tile alone carries it
     *   radius   - coverage radius in cells, null for non-service placeables
     *   role     - what the tick does with it: water | tax | order | null
     */
    'placeables' => [
        'road' => [
            'label' => 'Road',
            'tile' => 'road',
            'building' => null,
            'radius' => null,
            'role' => null,
            'cost' => 5,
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
            'cost' => 40,
            'upkeep' => 0,
            'glyph' => '⌂',
            'desc' => 'Twelve residents when fed',
        ],
        'channel' => [
            'label' => 'Water channel',
            'tile' => 'water',
            'building' => null,
            'radius' => null,
            'role' => null,
            'cost' => 12,
            'upkeep' => 0,
            'glyph' => '≈',
            'desc' => 'Carries the well outward',
        ],
        'well' => [
            'label' => 'Well',
            'tile' => 'service',
            'building' => 'well',
            'radius' => 9,
            'role' => 'water',
            'cost' => 180,
            'upkeep' => 0,
            'glyph' => '◎',
            'desc' => 'Nine cells of water reach',
        ],
        'souk' => [
            'label' => 'Souk stall',
            'tile' => 'service',
            'building' => 'souk',
            'radius' => 4,
            'role' => 'tax',
            'cost' => 95,
            'upkeep' => 0,
            'glyph' => '▤',
            'desc' => 'Taxes nearby footfall',
        ],
        'watchtower' => [
            'label' => 'Watchtower',
            'tile' => 'service',
            'building' => 'watchtower',
            'radius' => 8,
            'role' => 'order',
            'cost' => 260,
            'upkeep' => 18,
            'glyph' => '▲',
            'desc' => 'Order across eight cells',
        ],
        'hakim' => [
            'label' => "Hakim's house",
            'tile' => 'service',
            'building' => 'hakim',
            // ponytail: radius 6 is a guess — the design has no hakim building to
            // copy a number from. Tune once the coverage overlay is on screen.
            'radius' => 6,
            'role' => 'order',
            'cost' => 140,
            'upkeep' => 12,
            'glyph' => '☾',
            'desc' => 'Health across six cells',
        ],
        'mosque' => [
            'label' => 'Friday mosque',
            'tile' => 'service',
            'building' => 'mosque',
            'radius' => 11,
            'role' => 'order',
            'cost' => 420,
            'upkeep' => 24,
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
        'tax_per_watered_home' => 8,
        'residents_per_home' => 12,
        'order_penalty_per_uncovered' => 2,
        'order_floor_for_growth' => 40,
        'growth_per_tick' => 1,
        'decline_per_tick' => 1,
    ],
];
