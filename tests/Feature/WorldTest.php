<?php

namespace Tests\Feature;

use App\Models\Town;
use App\Models\User;
use App\Support\Terrain;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class WorldTest extends TestCase
{
    use RefreshDatabase;

    public function test_every_seed_gives_a_usable_start(): void
    {
        $world = config('sultanate.world');
        $hilly = 0;

        for ($seed = 1; $seed <= 200; $seed++) {
            $map = Terrain::generate($world, $seed, 50, 50);
            $this->assertSame(2500, strlen($map), "seed {$seed}");
            $hilly += (int) str_contains($map, 'h');

            // The river is one piece: flooding from one cell of it reaches all.
            $river = [];
            for ($i = strpos($map, 'r'); $i !== false; $i = strpos($map, 'r', $i + 1)) {
                $river[$i] = true;
            }
            $stack = [array_key_first($river)];
            unset($river[$stack[0]]);
            while ($stack) {
                $i = array_pop($stack);
                foreach ([$i % 50 ? $i - 1 : -1, $i % 50 < 49 ? $i + 1 : -1, $i - 50, $i + 50] as $j) {
                    if (isset($river[$j])) {
                        unset($river[$j]);
                        $stack[] = $j;
                    }
                }
            }
            $this->assertSame([], $river, "seed {$seed}: the river is in pieces");

            // The starting square is cells 10..39 both ways.
            $open = [];
            for ($y = 10; $y < 40; $y++) {
                for ($x = 10; $x < 40; $x++) {
                    if ($map[$y * 50 + $x] === '.') {
                        $open["{$x}:{$y}"] = [$x, $y];
                    }
                }
            }
            $this->assertGreaterThanOrEqual(0.8 * 900, count($open), "seed {$seed}: too little to build on");

            $queue = [reset($open)];
            $reached = [implode(':', $queue[0]) => true];
            $wet = false;
            while ($queue) {
                [$x, $y] = array_pop($queue);
                foreach ([[$x - 1, $y], [$x + 1, $y], [$x, $y - 1], [$x, $y + 1]] as [$nx, $ny]) {
                    $wet = $wet || $map[$ny * 50 + $nx] === 'r';
                    if (isset($open["{$nx}:{$ny}"]) && ! isset($reached["{$nx}:{$ny}"])) {
                        $reached["{$nx}:{$ny}"] = true;
                        $queue[] = [$nx, $ny];
                    }
                }
            }
            $this->assertCount(count($open), $reached, "seed {$seed}: the start is cut in two");
            $this->assertTrue($wet, "seed {$seed}: no start cell touches the river");

            for ($by = 0; $by < 5; $by++) {
                for ($bx = 0; $bx < 5; $bx++) {
                    $block = '';
                    for ($y = $by * 10; $y < $by * 10 + 10; $y++) {
                        $block .= substr($map, $y * 50 + $bx * 10, 10);
                    }
                    $this->assertStringContainsString('.', $block, "seed {$seed}: block {$bx},{$by} is all terrain");
                }
            }
        }

        $this->assertGreaterThan(180, $hilly, 'hills have gone missing');
    }

    public function test_the_river_bank_moves_by_one_and_not_often(): void
    {
        $world = config('sultanate.world');
        $world['hills']['count'] = 0;
        $moves = 0;

        for ($seed = 1; $seed <= 200; $seed++) {
            $lines = str_split(Terrain::generate($world, $seed, 50, 50), 50);
            // A river running down the map has two cells in every row;
            // otherwise it runs across, so read the columns instead.
            if (array_filter($lines, fn (string $line) => substr_count($line, 'r') !== 2)) {
                $cells = array_map(str_split(...), $lines);
                $lines = array_map(fn (int $x) => implode('', array_column($cells, $x)), range(0, 49));
            }

            $bank = array_map(fn (string $line) => strpos($line, 'r'), $lines);
            $last = null;
            for ($i = 1; $i < 50; $i++) {
                if ($bank[$i] === $bank[$i - 1]) {
                    continue;
                }
                $this->assertSame(1, abs($bank[$i] - $bank[$i - 1]), "seed {$seed}, cell {$i}");
                if ($last !== null) {
                    $this->assertGreaterThanOrEqual($world['river_run'], $i - $last, "seed {$seed}, cell {$i}");
                }
                $last = $i;
                $moves++;
            }
        }

        $this->assertGreaterThan(0, $moves, 'the river no longer bends at all');
    }

    public function test_terrain_is_deterministic(): void
    {
        $world = config('sultanate.world');

        $this->assertSame(Terrain::generate($world, 1, 50, 50), Terrain::generate($world, 1, 50, 50));
        $this->assertNotSame(Terrain::generate($world, 1, 50, 50), Terrain::generate($world, 2, 50, 50));
    }

    public function test_nothing_lands_in_the_kept_rectangle(): void
    {
        $world = config('sultanate.world');

        for ($seed = 1; $seed <= 50; $seed++) {
            $map = Terrain::generate($world, $seed, 50, 50, [10, 10, 40, 40]);

            for ($y = 10; $y < 40; $y++) {
                $this->assertSame(str_repeat('.', 30), substr($map, $y * 50 + 10, 30), "seed {$seed}, row {$y}");
            }
            $this->assertStringContainsString('r', $map, "seed {$seed}: no river outside");
        }
    }

    public function test_a_kept_rectangle_can_leave_only_the_river_width(): void
    {
        for ($seed = 1; $seed <= 50; $seed++) {
            $map = Terrain::generate(config('sultanate.world'), $seed, 50, 50, [2, 0, 50, 50]);

            // Two columns are free: the river fills them and nothing else exists.
            $this->assertSame(str_repeat('rr'.str_repeat('.', 48), 50), $map, "seed {$seed}");
        }
    }

    public function test_no_room_means_no_terrain(): void
    {
        $map = Terrain::generate(config('sultanate.world'), 1, 50, 50, [0, 0, 50, 50]);

        $this->assertSame(str_repeat('.', 2500), $map);
    }

    public function test_a_founded_town_owns_the_middle(): void
    {
        $user = User::factory()->create();

        $town = Town::startFor($user, 'World', seed: 7)->fresh();

        $this->assertSame([50, 50], [$town->grid_w, $town->grid_h]);
        $this->assertSame(2500, $town->tiles()->count());
        $this->assertSame(7, $town->map['seed']);
        $this->assertSame(10, $town->map['block']);
        $this->assertSame([6, 7, 8, 11, 12, 13, 16, 17, 18], $town->map['owned']);
        $this->assertSame(0, $town->map['bought']);
        $this->assertSame(Terrain::generate(config('sultanate.world'), 7, 50, 50), $town->map['terrain']);

        $open = Town::startFor($user, 'Open', 24, 20)->fresh();

        $this->assertNull($open->map);
        $this->assertSame([24, 20], [$open->grid_w, $open->grid_h]);
    }

    public function test_the_game_page_boots_the_world(): void
    {
        $user = User::factory()->create();
        $boot = function (Town $town) use ($user): array {
            $html = $this->actingAs($user)->get(route('play', $town))->assertOk()->getContent();
            preg_match('/id="sultanate-boot"[^>]*>(.*?)<\/script>/s', $html, $m);

            return json_decode($m[1], true, 512, JSON_THROW_ON_ERROR);
        };

        $town = Town::startFor($user, 'World');
        $world = $boot($town)['world'];

        $this->assertSame(['terrain', 'block', 'owned', 'bought', 'priceStep', 'riverReach', 'origin'], array_keys($world));
        $this->assertSame($town->map['terrain'], $world['terrain']);
        $this->assertSame(2000, $world['priceStep']);
        $this->assertSame(9, $world['riverReach']);

        $open = $boot(Town::startFor($user, 'Open', 24, 20));

        $this->assertArrayHasKey('world', $open);
        $this->assertNull($open['world']);
    }
}
