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

    /*
     * Enough to lay a real opening rather than a fragment of one: a well (350),
     * one souk (220), a dozen road and channel tiles (~250) and six houses
     * (360) comes to ~1,180, and the town still has room to make a mistake and
     * dig again before tax arrives. At 1,500 the first well plus a couple of
     * houses left nothing, and the opening minutes were spent waiting rather
     * than building. EconomyTest::test_a_new_town_can_afford_to_start pins the
     * shape of that opening so this cannot quietly drift back under it.
     */
    'starting_treasury' => 3000,

    /*
     * Every placeable the BUILD panel offers.
     *
     *   tile     - what Tile.type becomes when this is placed
     *   building - Building.building_type, or null when the tile alone carries it
     *   radius   - coverage radius in cells, null for non-service placeables
     *   role     - what the tick does with it: water | tax | order | null
     *   upkeep   - charged every tick for as long as it stands
     *   sizes    - true when the small/medium/large variants below apply
     *   group    - which BUILD panel heading it sits under. Named `group` and
     *              not `category` because `category` is already taken, by the
     *              souks, for the trade good they carry — two different things
     *              that would otherwise collide on one key.
     *   faces    - true when the structure has a front in its geometry that
     *              should turn to face an adjacent road, the way housing
     *              already does. See `Grid#recompute`.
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
            'faces' => true,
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
            'group' => 'infrastructure',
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
            // No entrance and no front: a well head is the same from every side,
            // so there is nothing for a rotation to put on the road.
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
            'group' => 'trade',
            'faces' => true,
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
            'group' => 'trade',
            'faces' => true,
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
            'group' => 'trade',
            'faces' => true,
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
            'group' => 'services',
            // The shaft is a cylinder and reads the same from every angle, but
            // the door at its foot does not — and because everything above the
            // door is radially symmetric, turning the tower moves the door and
            // nothing else. Free to rotate, so it rotates.
            'faces' => true,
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
            'group' => 'services',
            'faces' => true,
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
            'group' => 'services',
            'faces' => true,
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
            'group' => 'services',
            // Palms and herb beds scattered inside a low wall — no entrance,
            // nothing to point at a road.
            'cost' => 45,
            'upkeep' => 2,
            'glyph' => '❈',
            'desc' => 'Shade, and a little calm',
        ],
    ],

    /*
     * Size variants.
     *
     *   households - scales both residents held and tax paid, so a small house
     *                is not simply a cheaper way to buy the same flat tax
     *   radius     - scales a service building's reach instead
     *   footprint  - how many cells across, N of an NxN block. Large genuinely
     *                occupies 2x2 cells; small and medium are 1x1
     *   min_pop    - population needed before the tier unlocks
     *   scale/lift - rendering only: footprint and height multipliers
     *
     * ── why large costs what it costs ────────────────────────────────────
     *
     * Large used to be near-neutral on money per head (1.9x cost for 1.75x
     * households) on the grounds that what it bought was land. Now that it
     * *spends* land — 4 cells, not 1 — that reasoning inverts, and the old
     * multipliers made it strictly dominated: four small houses on the same
     * 2x2 held 2.0 households to its 1.75, earned 16/day to its 14, and filled
     * in 6 days to its 21.
     *
     * Re-tuned against exactly that comparison, four smalls vs. one large on
     * one 2x2 block:
     *
     *              cost   households  net/day   fills in   houses to patrol
     *   4x small    132       2.0        16       6 days           4
     *   1x large    160       2.5        20      30 days           1
     *
     * So large is now 21% dearer for 25% more people and 25% more income, and
     * it drags order by one uncovered house instead of four — paid for by
     * filling five times slower, since growth is per *house*, not per head. A
     * player racing the leaderboard's peak-population metric still wants
     * smalls; a player who wants a dense, orderly, cheap-to-patrol town wants
     * larges. Neither is free.
     *
     * Payback stays inside the band EconomyTest guards: 8.25 / 7.5 / 8.0 days
     * for small / medium / large. What a tier buys is still never a better
     * return — only a different shape of town.
     *
     * `radius` moved with `cost` for the same reason. A large service building
     * spends the same 4 cells, so leaving reach at 1.35x while cost went to
     * 2.67x would have made every large service a strictly worse buy than two
     * mediums. 1.6x reach is 2.56x the area for 2.67x the money: near enough
     * to par, with the land it eats as the honest downside.
     */
    'sizes' => [
        'small' => [
            'label' => 'Small',
            'households' => 0.5, 'cost' => 0.55, 'upkeep' => 0.5, 'radius' => 0.7,
            'footprint' => 1,
            'min_pop' => 0,
            'scale' => 0.72, 'lift' => 0.8,
        ],
        'medium' => [
            'label' => 'Medium',
            'households' => 1.0, 'cost' => 1.0, 'upkeep' => 1.0, 'radius' => 1.0,
            'footprint' => 1,
            'min_pop' => 0,
            'scale' => 0.88, 'lift' => 1.0,
        ],
        'large' => [
            'label' => 'Large',
            'households' => 2.5, 'cost' => 2.67, 'upkeep' => 2.5, 'radius' => 1.6,
            'footprint' => 2,
            // A souk only becomes a covered market once there is a town to
            // serve. Client-side gate: this is a single-player economy the
            // player already owns outright, so it is an affordance, not a lock.
            'min_pop' => 600,
            // Deliberately short of 2.0, which would fill the 2x2 edge to edge
            // and read as a rendering seam against its 1x1 neighbours rather
            // than as one large building. At 1.6 the structure keeps a ~0.3
            // cell set-back on every side — a courtyard, which reads as
            // intentional. Roughly the same relative margin a medium keeps
            // inside its own cell (15% vs 12% of the block).
            'scale' => 1.6, 'lift' => 1.2,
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
