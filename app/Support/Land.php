<?php

namespace App\Support;

/**
 * The blocks a map is divided into. A block's id is `by * cols + bx`, with
 * `cols = intdiv(map width, block size)`. Pure.
 */
class Land
{
    /**
     * The cells a new town starts on: `start` x `start` blocks in the middle.
     *
     * @return array{int, int, int, int} [x0, y0, x1, y1], x1 and y1 exclusive
     */
    public static function startSquare(int $w, int $h, int $block, int $start): array
    {
        $x0 = intdiv(intdiv($w, $block) - $start, 2) * $block;
        $y0 = intdiv(intdiv($h, $block) - $start, 2) * $block;

        return [$x0, $y0, $x0 + $start * $block, $y0 + $start * $block];
    }

    /** @return list<int> the ids of those blocks, ascending */
    public static function startBlocks(int $w, int $h, int $block, int $start): array
    {
        [$x0, $y0] = self::startSquare($w, $h, $block, $start);
        $cols = intdiv($w, $block);

        $ids = [];
        for ($by = 0; $by < $start; $by++) {
            for ($bx = 0; $bx < $start; $bx++) {
                $ids[] = (intdiv($y0, $block) + $by) * $cols + intdiv($x0, $block) + $bx;
            }
        }

        return $ids;
    }

    /** @return list<int> the ids of the blocks a rectangle of cells touches, ascending */
    public static function touching(int $x0, int $y0, int $w, int $h, int $block, int $cols): array
    {
        $ids = [];
        for ($by = intdiv($y0, $block); $by <= intdiv($y0 + $h - 1, $block); $by++) {
            for ($bx = intdiv($x0, $block); $bx <= intdiv($x0 + $w - 1, $block); $bx++) {
                $ids[] = $by * $cols + $bx;
            }
        }

        return $ids;
    }

    /**
     * Grant the blocks in `$ids`, in order, that the town can have: on the map,
     * not owned yet, sharing an edge with an owned block (one granted earlier in
     * the list counts) and affordable. The n-th block bought costs n x `$step`.
     * Anything else is skipped, never refused: `$ids` is the client's, and a
     * save whose reply was lost names the same block again.
     *
     * @return array{?array, int} the map and the coins paid out of `$available`
     */
    public static function buy(?array $map, int $w, int $h, mixed $ids, int $step, int $available): array
    {
        if ($map === null || ! is_array($ids)) {
            return [$map, 0];
        }

        $cols = intdiv($w, $map['block']);
        $count = $cols * intdiv($h, $map['block']);
        $paid = 0;

        foreach ($ids as $id) {
            if (! is_int($id) || $id < 0 || $id >= $count || in_array($id, $map['owned'], true)) {
                continue;
            }

            $beside = [
                $id % $cols > 0 ? $id - 1 : -1,
                $id % $cols < $cols - 1 ? $id + 1 : -1,
                $id - $cols,
                $id + $cols,
            ];
            $price = $step * ($map['bought'] + 1);

            if (! array_intersect($beside, $map['owned']) || $price > $available - $paid) {
                continue;
            }

            $map['owned'][] = $id;
            sort($map['owned']);
            $map['bought']++;
            $paid += $price;
        }

        return [$map, $paid];
    }

    /**
     * Whether a cell can be built on: no river or hill, and its block is owned.
     * Null for an open grid, where everything can.
     *
     * @return (\Closure(int, int): bool)|null
     */
    public static function open(?array $map, int $w): ?\Closure
    {
        return self::owned($map, $w, '.');
    }

    /**
     * Whether a cell is river on the town's own land, which is what a dock needs
     * beside it. Null for an open grid, which has no river.
     *
     * @return (\Closure(int, int): bool)|null
     */
    public static function river(?array $map, int $w): ?\Closure
    {
        return self::owned($map, $w, 'r');
    }

    private static function owned(?array $map, int $w, string $kind): ?\Closure
    {
        if ($map === null) {
            return null;
        }

        ['terrain' => $terrain, 'block' => $block] = $map;
        $owned = array_flip($map['owned']);
        $cols = intdiv($w, $block);

        return fn (int $x, int $y): bool => $terrain[$y * $w + $x] === $kind
            && isset($owned[intdiv($y, $block) * $cols + intdiv($x, $block)]);
    }
}
