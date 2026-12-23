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
}
