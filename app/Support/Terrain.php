<?php

namespace App\Support;

use Random\Engine\Mt19937;
use Random\Randomizer;

/**
 * The river and hills of a map: `w * h` characters, row by row, `.` buildable,
 * `r` river, `h` hill. (Not `water`: that tile type is the player's channel.)
 *
 * Generated once, when the town is founded, and stored; a change here leaves
 * standing towns as they are. Pure, so a plain `php -r` script can call it.
 */
class Terrain
{
    /**
     * @param  array  $world  config('sultanate.world')
     * @param  array{int, int, int, int}|null  $keepOut  [x0, y0, x1, y1], exclusive: land
     *         an existing town already has, where nothing may appear. Null is a new
     *         town, whose starting square may hold terrain but stays usable.
     */
    public static function generate(array $world, int $seed, int $w, int $h, ?array $keepOut = null): string
    {
        $rng = new Randomizer(new Mt19937($seed));
        $map = str_repeat('.', $w * $h);

        self::river($map, $rng, $world, $w, $h, $keepOut);

        $hills = $world['hills'];
        for ($n = 0; $n < $hills['count']; $n++) {
            $next = self::hill(
                $map,
                $rng->getInt(0, $w - 1),
                $rng->getInt(0, $h - 1),
                $rng->getInt($hills['min_radius'], $hills['max_radius']),
                $w,
                $h,
                $keepOut,
            );

            if ($next !== null && ($keepOut !== null || self::usable($next, $world, $w, $h))) {
                $map = $next;
            }
        }

        return $map;
    }

    /**
     * One river, the length of the map, parallel to one side. `v` counts cells
     * in from that side and the river covers `v - width + 1 .. v`. Across a new
     * town it runs through or along the starting square without cutting it; past
     * a kept rectangle it stays wholly outside.
     */
    private static function river(string &$map, Randomizer $rng, array $world, int $w, int $h, ?array $keepOut): void
    {
        $width = $world['river_width'];
        [$x0, $y0, $x1, $y1] = $keepOut ?? Land::startSquare($w, $h, $world['block'], $world['start']);

        // cells between each side of the map and the rectangle
        $gaps = array_filter(
            ['left' => $x0, 'top' => $y0, 'right' => $w - $x1, 'bottom' => $h - $y1],
            fn (int $gap) => $gap >= $width,
        );
        if (! $gaps) {
            return;
        }

        $side = array_keys($gaps)[$rng->getInt(0, count($gaps) - 1)];
        $d = $gaps[$side];
        [$lo, $hi] = $keepOut === null
            ? [$d - 1, $d - 1 + $width]
            : [max($width - 1, $d - 1 - $width), $d - 1];

        $length = $side === 'left' || $side === 'right' ? $h : $w;
        $v = $rng->getInt($lo, $hi);

        for ($i = 0; $i < $length; $i++) {
            for ($t = $v - $width + 1; $t <= $v; $t++) {
                [$x, $y] = match ($side) {
                    'left' => [$t, $i],
                    'right' => [$w - 1 - $t, $i],
                    'top' => [$i, $t],
                    'bottom' => [$i, $h - 1 - $t],
                };
                $map[$y * $w + $x] = 'r';
            }
            // the bank may move only here, so a bend is never closer than this
            if (($i + 1) % $world['river_run'] === 0) {
                $v = max($lo, min($hi, $v + $rng->getInt(-1, 1)));
            }
        }
    }

    /** The map with a round hill added, or null if it would cover river or kept land. */
    private static function hill(string $map, int $cx, int $cy, int $r, int $w, int $h, ?array $keepOut): ?string
    {
        for ($y = max(0, $cy - $r); $y <= min($h - 1, $cy + $r); $y++) {
            for ($x = max(0, $cx - $r); $x <= min($w - 1, $cx + $r); $x++) {
                if (($x - $cx) ** 2 + ($y - $cy) ** 2 > $r * $r) {
                    continue;
                }

                $kept = $keepOut !== null
                    && $x >= $keepOut[0] && $y >= $keepOut[1] && $x < $keepOut[2] && $y < $keepOut[3];
                if ($kept || $map[$y * $w + $x] === 'r') {
                    return null;
                }

                $map[$y * $w + $x] = 'h';
            }
        }

        return $map;
    }

    /**
     * Whether a new town can still be played: enough of the starting square is
     * buildable, in one piece that reaches the river, and no block of the map is
     * all terrain.
     */
    private static function usable(string $map, array $world, int $w, int $h): bool
    {
        $block = $world['block'];
        [$x0, $y0, $x1, $y1] = Land::startSquare($w, $h, $block, $world['start']);

        $open = [];
        for ($y = $y0; $y < $y1; $y++) {
            for ($x = $x0; $x < $x1; $x++) {
                if ($map[$y * $w + $x] === '.') {
                    $open[$y * $w + $x] = true;
                }
            }
        }
        if (count($open) < $world['min_buildable'] * ($x1 - $x0) * ($y1 - $y0)) {
            return false;
        }

        // Flood from one buildable cell; whatever is left in $open was cut off.
        $stack = [array_key_first($open)];
        unset($open[$stack[0]]);
        $wet = ! str_contains($map, 'r');
        while ($stack) {
            $i = array_pop($stack);
            $x = $i % $w;
            foreach ([$x > 0 ? $i - 1 : -1, $x < $w - 1 ? $i + 1 : -1, $i - $w, $i + $w] as $j) {
                // checked here because a negative string offset reads from the end
                if ($j < 0 || $j >= $w * $h) {
                    continue;
                }
                $wet = $wet || $map[$j] === 'r';
                if (isset($open[$j])) {
                    unset($open[$j]);
                    $stack[] = $j;
                }
            }
        }
        if ($open || ! $wet) {
            return false;
        }

        for ($by = 0; $by + $block <= $h; $by += $block) {
            for ($bx = 0; $bx + $block <= $w; $bx += $block) {
                $cells = '';
                for ($y = $by; $y < $by + $block; $y++) {
                    $cells .= substr($map, $y * $w + $bx, $block);
                }
                if (! str_contains($cells, '.')) {
                    return false;
                }
            }
        }

        return true;
    }
}
