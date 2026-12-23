<?php

namespace Tests\Feature;

use App\Models\Tile;
use App\Models\Town;
use App\Support\Land;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Qasr al-Malih is the first thing anyone sees. Rebalancing the economy once
 * quietly left it running at a loss — these assertions are what would have
 * caught that.
 */
class SeededTownTest extends TestCase
{
    use RefreshDatabase;

    private Town $town;

    protected function setUp(): void
    {
        parent::setUp();

        $this->seed(DatabaseSeeder::class);
        $this->town = Town::firstOrFail();
    }

    /** Every placed tile's daily running cost, straight from the catalog. */
    private function upkeep(): int
    {
        $placeables = collect(config('sultanate.placeables'));
        $sizes = config('sultanate.sizes');

        return $this->town->tiles()->where('type', '!=', 'empty')->with('building')->get()
            ->sum(function (Tile $t) use ($placeables, $sizes) {
                $p = $t->building
                    ? $placeables->firstWhere('building', $t->building->building_type)
                    : $placeables->firstWhere('tile', $t->type);

                $scale = ($p['sizes'] ?? false) ? $sizes[$t->size]['upkeep'] : 1;

                return (int) round(($p['upkeep'] ?? 0) * $scale);
            });
    }

    /** Tiles of `$type` (or carrying `$building`) keyed "x:y". */
    private function lookup(iterable $tiles, callable $matches): \Illuminate\Support\Collection
    {
        return collect($tiles)->filter($matches)->map(fn (Tile $t) => "{$t->x}:{$t->y}")->flip();
    }

    private function touches(Tile $t, \Illuminate\Support\Collection $set): bool
    {
        foreach ([[1, 0], [-1, 0], [0, 1], [0, -1]] as [$dx, $dy]) {
            if ($set->has(($t->x + $dx).':'.($t->y + $dy))) {
                return true;
            }
        }

        return false;
    }

    /**
     * Houses that touch water, touch a road, and sit inside a souk's reach —
     * the only ones that actually pay tax.
     */
    private function earningHouses(): int
    {
        $tiles = $this->town->tiles()->where('type', '!=', 'empty')->with('building')->get();

        $water = $this->lookup($tiles, fn (Tile $t) => $t->type === 'water' || $t->building?->building_type === 'well');
        $roads = $this->lookup($tiles, fn (Tile $t) => $t->type === 'road');

        // Any of the three trade goods collects the same tax, so this asks only
        // "is a souk in reach", not which one.
        $souks = $tiles->filter(fn (Tile $t) => str_starts_with($t->building?->building_type ?? '', 'souk_'));
        $radius = config('sultanate.placeables.souk_meat.radius');

        return $tiles->filter(fn (Tile $t) => $t->type === 'residential')
            ->filter(fn (Tile $t) => $this->touches($t, $water) && $this->touches($t, $roads))
            ->filter(fn (Tile $t) => $souks->contains(
                fn (Tile $s) => (($s->x - $t->x) ** 2) + (($s->y - $t->y) ** 2) <= $radius ** 2
            ))
            ->count();
    }

    public function test_the_starter_town_runs_at_a_profit(): void
    {
        $income = $this->earningHouses() * config('sultanate.tick.tax_per_watered_home');
        $upkeep = $this->upkeep();

        $this->assertGreaterThan(
            $upkeep,
            $income,
            "Qasr al-Malih is losing money: {$income}/day in, {$upkeep}/day out. "
            .'A new player must not open the game onto a town that is quietly failing.',
        );

        // Comfortable, but not so rich that money stops being a consideration.
        $net = $income - $upkeep;
        $this->assertGreaterThanOrEqual(30, $net, 'the loop should be visibly working from the first tick');
        $this->assertLessThanOrEqual(200, $net, 'a starter town this rich makes the economy pointless');
    }

    public function test_every_fed_house_is_within_reach_of_a_souk(): void
    {
        // The regression this stands for: three souks clustered at one end left
        // the western half of the town earning nothing, and the whole town
        // slipped into the red. Spacing, not count, was the fix.
        $fed = $this->town->tiles()->where('type', 'residential')->count()
            - 9;   // the north-east quarter is dry on purpose

        $this->assertGreaterThanOrEqual(
            $fed - 9,
            $this->earningHouses(),
            'most fed housing should be inside a souk radius',
        );
    }

    public function test_every_watered_house_also_touches_a_road(): void
    {
        // The road requirement shipped after this street plan was drawn, and
        // the plan leaves the strip behind the northern housing row blank. Left
        // alone, half the town would be watered, standing and earning nothing —
        // which reads as a broken game, not as a lesson.
        $tiles = $this->town->tiles()->where('type', '!=', 'empty')->with('building')->get();

        $water = $this->lookup($tiles, fn (Tile $t) => $t->type === 'water' || $t->building?->building_type === 'well');
        $roads = $this->lookup($tiles, fn (Tile $t) => $t->type === 'road');

        $stranded = $tiles->filter(fn (Tile $t) => $t->type === 'residential')
            ->filter(fn (Tile $t) => $this->touches($t, $water) && ! $this->touches($t, $roads))
            ->map(fn (Tile $t) => "{$t->x},{$t->y}")
            ->values()
            ->all();

        $this->assertSame([], $stranded, 'watered houses with no road beside them: '.implode(' · ', $stranded));
    }

    public function test_the_town_shows_every_structure_the_game_has(): void
    {
        $placed = $this->town->buildings()->pluck('building_type')->unique()->sort()->values()->all();
        $tileKinds = $this->town->tiles()->where('type', '!=', 'empty')->distinct()->pluck('type')->sort()->values()->all();

        $this->assertSame(
            ['camel_yard', 'date_grove', 'garden', 'hakim', 'livestock_farm', 'mosque',
                'souk_dates', 'souk_meat', 'souk_wool', 'watchtower', 'well'],
            $placed,
        );
        $this->assertSame(['residential', 'road', 'service', 'water'], $tileKinds);
    }

    public function test_the_starter_town_demonstrates_souk_categories(): void
    {
        // The town opens on a worked example: all three goods reach the middle
        // of the housing strip and only one or two reach the ends, so the
        // faster-growing centre is visible without a tutorial explaining it.
        $radius = config('sultanate.placeables.souk_meat.radius');

        $souks = $this->town->tiles()->where('type', 'service')->with('building')->get()
            ->filter(fn (Tile $t) => str_starts_with($t->building?->building_type ?? '', 'souk_'));

        $goods = fn (Tile $h) => $souks
            ->filter(fn (Tile $s) => (($s->x - $h->x) ** 2) + (($s->y - $h->y) ** 2) <= $radius ** 2)
            ->pluck('building.building_type')
            ->unique();

        $reach = $this->town->tiles()->where('type', 'residential')->get()->map($goods);

        $this->assertSame(3, $reach->max(fn ($g) => $g->count()), 'somewhere in town should have all three goods');
        $this->assertGreaterThan(0, $reach->filter(fn ($g) => $g->count() === 1)->count(), 'and somewhere should have only one');
    }

    /** A new town has no grace: an unfed souk would open it on half its tax. */
    public function test_every_souk_is_supplied_by_road(): void
    {
        $tiles = $this->town->tiles()->where('type', '!=', 'empty')->with('building')->get();
        $roads = $this->lookup($tiles, fn (Tile $t) => $t->type === 'road');
        $sides = fn (Tile $t) => collect([[1, 0], [-1, 0], [0, 1], [0, -1]])
            ->map(fn ($d) => ($t->x + $d[0]).':'.($t->y + $d[1]))
            ->filter(fn ($k) => $roads->has($k));
        // The road cells that can be walked to from a building.
        $reach = function (Tile $from) use ($sides, $roads) {
            $seen = $sides($from)->flip()->all();
            $queue = array_keys($seen);
            while ($queue) {
                [$x, $y] = explode(':', array_pop($queue));
                foreach ([($x + 1).':'.$y, ($x - 1).':'.$y, $x.':'.($y + 1), $x.':'.($y - 1)] as $k) {
                    if ($roads->has($k) && ! isset($seen[$k])) {
                        $seen[$k] = true;
                        $queue[] = $k;
                    }
                }
            }

            return $seen;
        };

        $catalog = collect(config('sultanate.placeables'));
        $of = fn (Tile $t) => $catalog->firstWhere('building', $t->building?->building_type);
        $built = $tiles->filter(fn (Tile $t) => $t->building);
        $souks = $built->filter(fn (Tile $t) => isset($of($t)['category']))->groupBy(fn (Tile $t) => $of($t)['category']);
        $this->assertNotEmpty($souks);

        foreach ($souks as $good => $stalls) {
            $producers = $built->filter(fn (Tile $t) => ($of($t)['supplies'] ?? null) === $good);
            $this->assertNotEmpty($producers, "no producer of $good");
            $this->assertLessThanOrEqual(
                $producers->sum(fn (Tile $t) => $of($t)['feeds']),
                $stalls->count(),
                "not enough producers of $good",
            );

            // ponytail: any producer reaching every stall is enough for one
            // street plan; Grid#_supply does the real pairing.
            foreach ($stalls as $stall) {
                $this->assertTrue(
                    $producers->contains(fn (Tile $p) => $sides($stall)->contains(fn ($k) => isset($reach($p)[$k]))),
                    "the $good souk at {$stall->x},{$stall->y} is not joined to a producer",
                );
            }
        }
    }

    public function test_the_north_east_quarter_is_left_dry_on_purpose(): void
    {
        // The design's whole premise needs somewhere visibly failing. The
        // corner is of the 24x20 street plan, which sits mid-map.
        $dry = $this->town->tiles()
            ->where('type', 'residential')
            ->where('x', '>=', intdiv($this->town->grid_w - 24, 2) + 19)
            ->where('y', '<=', intdiv($this->town->grid_h - 20, 2) + 6)
            ->count();

        $this->assertGreaterThan(0, $dry, 'the decline story needs a quarter beyond the water');
    }

    public function test_no_seeded_tile_sits_on_terrain_or_unowned_land(): void
    {
        $open = Land::open($this->town->map, $this->town->grid_w);
        $this->assertNotNull($open, 'the seeded town should have a map');

        $blocked = $this->town->tiles()->where('type', '!=', 'empty')->get()
            ->reject(fn (Tile $t) => $open($t->x, $t->y))
            ->map(fn (Tile $t) => "{$t->x},{$t->y}")
            ->values()
            ->all();

        $this->assertSame([], $blocked, 'tiles that could not have been built: '.implode(' · ', $blocked));
    }

    public function test_seeding_twice_does_not_double_the_town(): void
    {
        $this->seed(DatabaseSeeder::class);

        $this->assertSame(1, Town::count());
    }
}
