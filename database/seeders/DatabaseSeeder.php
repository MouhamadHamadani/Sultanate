<?php

namespace Database\Seeders;

use App\Models\Building;
use App\Models\Town;
use App\Models\User;
use App\Support\Goals;
use Illuminate\Database\Console\Seeds\WithoutModelEvents;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;
use RuntimeException;

class DatabaseSeeder extends Seeder
{
    use WithoutModelEvents;

    /**
     * Qasr al-Malih's street plan, taken verbatim from the Claude Design
     * mockup's `ROADS` map so the seeded town matches the artwork.
     */
    private const ROADS = [
        '..........####..........',
        '.........#....#.........',
        '......####.....#........',
        '......#.........####....',
        '......#............#....',
        '......#............#....',
        '......#............#....',
        '.#####################..',
        '.#.................#....',
        '.#.................#....',
        '.#.................#....',
        '.#.................#....',
        '.####################...',
        '.#..................#...',
        '.#..................#...',
        '.#..................#...',
        '.#..................####',
        '.#####################..',
        '......#.......#.........',
        '......#.......#.........',
    ];

    public function run(): void
    {
        // The account below has a known password: never on a real server.
        if (app()->isProduction()) {
            throw new RuntimeException('The seeder creates a test account with a known password. It does not run in production.');
        }

        // Local dev login. Password: password
        $user = User::firstOrCreate(
            ['email' => 'test@example.com'],
            ['name' => 'Test User', 'password' => Hash::make('password')],
        );

        if ($user->towns()->exists()) {
            return;
        }

        $this->buildQasrAlMalih(Town::startFor($user, 'Qasr al-Malih'));
    }

    private function buildQasrAlMalih(Town $town): void
    {
        // The street plan is 24x20 and its coordinates below are its own: it
        // goes in the middle of the map, which is land the town owns.
        $ox = intdiv($town->grid_w - 24, 2);
        $oy = intdiv($town->grid_h - 20, 2);

        // Level any hill under it. The river never comes that far in.
        $map = $town->map;
        for ($y = $oy; $y < $oy + 20; $y++) {
            $at = $y * $town->grid_w + $ox;
            $map['terrain'] = substr_replace($map['terrain'], str_replace('h', '.', substr($map['terrain'], $at, 24)), $at, 24);
        }
        $town->update(['map' => $map]);

        $placeables = config('sultanate.placeables');
        $taken = [];

        $put = function (int $x, int $y, string $tool) use ($town, $placeables, &$taken, $ox, $oy): bool {
            if (isset($taken["$x:$y"]) || $x < 0 || $x >= $town->grid_w || $y < 0 || $y >= $town->grid_h) {
                return false;
            }

            $p = $placeables[$tool];
            $tile = $town->tiles()->where(['x' => $x + $ox, 'y' => $y + $oy])->first();
            // Written explicitly rather than left to the column default. The
            // seeded town is hand-laid one cell at a time, so it has to be the
            // base 1x1 tier — leaning on the default meant that the moment a
            // tier grew a footprint, every building in the starter town silently
            // became a block and its upkeep multiplied with it.
            $tile->update(['type' => $p['tile'], 'size' => config('sultanate.default_size')]);

            if ($p['building']) {
                Building::create([
                    'tile_id' => $tile->id,
                    'building_type' => $p['building'],
                    'coverage_radius' => $p['radius'],
                ]);
            }

            $taken["$x:$y"] = $tool;

            return true;
        };

        foreach (self::ROADS as $y => $row) {
            foreach (str_split($row) as $x => $c) {
                if ($c === '#') {
                    $put($x, $y, 'road');
                }
            }
        }

        // The central channel and the well that feeds it. The band between the
        // two long east-west streets is the only ground the water can reach,
        // which is exactly the constraint the game is about.
        $put(10, 9, 'well');
        for ($x = 3; $x <= 17; $x++) {
            $put($x, 10, 'channel');
        }

        $put(7, 14, 'mosque');
        $put(22, 14, 'watchtower');
        // South of the channel rather than in the northern lane: a service
        // building standing in the lane would take the one road side the house
        // behind it has.
        $put(11, 13, 'hakim');

        // Souks sit on the channel bank, spread along it rather than clustered:
        // their radius is only 4, so a huddle of stalls collects the same houses
        // over and over and pays upkeep for the privilege. At this spacing the
        // four between them still reach every house in both rows.
        //
        // One stall per trade good, ordered so the middle of the strip has all
        // three in reach and the two ends have one — the town opens on a worked
        // example of what categories do, with the fast-growing centre and the
        // slower ends in the same street and no tutorial needed to see it.
        // Three apart rather than four: at four, no house on the bank could
        // reach three different goods at once, and the mechanic would be
        // invisible in the one town every new player is shown.
        foreach ([[6, 11, 'meat'], [9, 11, 'wool'], [12, 11, 'dates'], [15, 11, 'meat']] as [$x, $y, $good]) {
            $put($x, $y, "souk_{$good}");
        }

        // One producer for each good sold, facing the same long street as the
        // stalls: a souk with none joined to it by road collects only part of
        // its tax, and a town founded now has no grace.
        foreach ([[4, 13, 'date_grove'], [15, 13, 'livestock_farm'], [17, 13, 'camel_yard']] as [$x, $y, $producer]) {
            $put($x, $y, $producer);
        }

        // A service lane behind the northern housing row. The design's street
        // plan leaves this strip blank, but a house now needs a road on one of
        // its four sides as well as water — without the lane the whole northern
        // row is fed, standing, and earning nothing.
        for ($x = 3; $x <= 17; $x++) {
            $put($x, 8, 'road');
        }

        // Fed housing: the rows immediately above and below the channel, which
        // is what "orthogonally adjacent to water" buys you. The northern row
        // backs onto the lane above, the southern row onto the long street at
        // y=12 — every one of them touches both a channel and a road.
        for ($x = 3; $x <= 17; $x++) {
            $put($x, 9, 'housing');
            $put($x, 11, 'housing');
        }

        // Palm gardens: two in the dead ground between the streets, two in the
        // failing north-east so the quarter's problem reads as thirst rather
        // than a pile-up of every failure at once.
        foreach ([[9, 13], [13, 13], [22, 3], [20, 6]] as [$x, $y]) {
            $put($x, $y, 'garden');
        }

        // The north-east quarter — beyond every channel and outside the
        // watchtower's patrol. These render bleached and bleed population.
        foreach ([[20, 3], [21, 2], [20, 4], [21, 4], [22, 4], [20, 5], [21, 5], [22, 5], [23, 3]] as [$x, $y]) {
            $put($x, $y, 'housing');
        }

        // Runs at +39/day: enough that the loop visibly works from the first
        // tick, not so much that the player never has to think about money.
        // (250/day in from 25 served houses, 211/day out, 12 of it the three
        // producers.)
        $town->update(['treasury' => 2400, 'population' => 40, 'tick_count' => 0]);

        // What the town is laid out with is not something the player reached.
        $town->update(['state' => (object) Goals::baseline([], $town->layout()->all(), $town->population)]);

        $this->command?->info("  Qasr al-Malih laid out: {$town->tiles()->where('type', '!=', 'empty')->count()} tiles placed.");
    }
}
