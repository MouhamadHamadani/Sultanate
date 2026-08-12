<?php

namespace Database\Seeders;

use App\Models\Building;
use App\Models\Town;
use App\Models\User;
use Illuminate\Database\Console\Seeds\WithoutModelEvents;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;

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
        $placeables = config('sultanate.placeables');
        $taken = [];

        $put = function (int $x, int $y, string $tool) use ($town, $placeables, &$taken): bool {
            if (isset($taken["$x:$y"]) || $x < 0 || $x >= $town->grid_w || $y < 0 || $y >= $town->grid_h) {
                return false;
            }

            $p = $placeables[$tool];
            $tile = $town->tiles()->where(['x' => $x, 'y' => $y])->first();
            $tile->update(['type' => $p['tile']]);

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
        $put(8, 8, 'hakim');

        // Souks sit on the channel bank, spaced four apart rather than
        // clustered. Their radius is only 4, so overlapping stalls collect the
        // same houses twice and pay upkeep for the privilege — spreading them
        // is the difference between this town earning and losing money.
        foreach ([[5, 11], [9, 11], [13, 11], [17, 11]] as [$x, $y]) {
            $put($x, $y, 'souk');
        }

        // Fed housing: the rows immediately above and below the channel, which
        // is what "orthogonally adjacent to water" buys you.
        for ($x = 3; $x <= 17; $x++) {
            $put($x, 9, 'housing');
            $put($x, 11, 'housing');
        }

        // The north-east quarter — beyond every channel and outside the
        // watchtower's patrol. These render bleached and bleed population.
        foreach ([[20, 3], [21, 2], [20, 4], [21, 4], [22, 4], [20, 5], [21, 5], [22, 5], [23, 3]] as [$x, $y]) {
            $put($x, $y, 'housing');
        }

        // Runs at +59/day: enough that the loop visibly works from the first
        // tick, not so much that the player never has to think about money.
        $town->update(['treasury' => 2400, 'population' => 40, 'tick_count' => 0]);

        $this->command?->info("  Qasr al-Malih laid out: {$town->tiles()->where('type', '!=', 'empty')->count()} tiles placed.");
    }
}
