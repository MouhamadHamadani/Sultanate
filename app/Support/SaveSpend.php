<?php

namespace App\Support;

/**
 * What was built between two autosaves: what it cost, and whether an honest
 * client could have built it. Pure maths over two layouts and
 * config/sultanate.php; no database, request or clock.
 *
 * A tile is `['x', 'y', 'type', 'building' => ?string, 'size' => ?string,
 * 'level' => ?int]`. Stored layouts hold non-empty tiles only, as posted ones do.
 *
 * The diff sees only the two ends, so it undercounts (a demolish and identical
 * rebuild is invisible) and never charges for anything the client did not buy.
 */
class SaveSpend
{
    /**
     * Posted tiles that differ from the stored tile at their coordinate in
     * placeable, size (tiered placeables only) or level. Each carries `from`,
     * the stored tile or null.
     */
    public static function added(array $stored, array $posted): array
    {
        return array_values(array_filter(self::diff($stored, $posted), fn ($t) => $t['change'] !== null));
    }

    /** Price of building this tile from nothing, as Grid#costOf plus Grid#upgradeCost charge it. */
    public static function cost(array $tile): int
    {
        $p = self::placeable($tile);
        if (! $p) {
            return 0;
        }

        $size = $tile['size'] ?? config('sultanate.default_size');
        $base = (int) round($p['cost'] * (($p['sizes'] ?? false) ? config("sultanate.sizes.$size.cost", 1) : 1));

        $total = $base;
        if ($p['levels'] ?? false) {
            // Rounded per step, as the client rounds each upgrade it sells.
            for ($level = 2; $level <= ($tile['level'] ?? 1); $level++) {
                $total += (int) round($base * config("sultanate.levels.$level.cost", 0));
            }
        }

        return $total;
    }

    /** Coins the client must have paid to get from `$stored` to `$posted`, at least. */
    public static function spend(array $stored, array $posted): int
    {
        $total = 0;
        foreach (self::added($stored, $posted) as $t) {
            // An upgrade is the difference. Anything else is a new purchase:
            // demolishing is never refunded.
            $total += self::cost($t) - (self::raised($t) ? self::cost($t['from']) : 0);
        }

        return $total;
    }

    /**
     * The stored tiles plus what was bought since, given what was
     * `$added` to it: a level raised in place replaces its stored tile, anything
     * else bought stands beside what was there, demolished since or not.
     */
    public static function stood(array $stored, array $added): array
    {
        $raised = [];
        foreach ($added as $t) {
            if (self::raised($t)) {
                $raised[$t['x'].':'.$t['y']] = true;
            }
        }

        if ($raised) {
            $stored = array_filter($stored, fn ($t) => ! isset($raised[$t['x'].':'.$t['y']]));
        }

        return array_merge($stored, $added);
    }

    /** Whether an added tile is the standing building, gone up a level. */
    private static function raised(array $tile): bool
    {
        return $tile['change'] === 'level' && $tile['level'] > ($tile['from']['level'] ?? 1);
    }

    /**
     * Added tiles an honest client could not have built, as
     * `[['kind', 'x', 'y'], ...]`. Standing buildings are never checked, and a
     * level-only change is checked for its level alone.
     *
     * @param int $peak the highest population the town has reached
     * @param (\Closure(int, int): bool)|null $open whether a cell can be built
     *        on (Land::open); null when the whole grid can
     * @param (\Closure(int, int): bool)|null $river whether a cell on the grid
     *        is river on the town's own land; null when there is none anywhere
     */
    public static function illegal(array $stored, array $posted, int $w, int $h, int $peak, ?\Closure $open = null, ?\Closure $river = null): array
    {
        $tiles = self::diff($stored, $posted);
        usort($tiles, fn ($a, $b) => [$a['change'] === 'new', $a['y'], $a['x']] <=> [$b['change'] === 'new', $b['y'], $b['x']]);

        $reached = self::rankReached($peak);
        $claimed = [];
        $illegal = [];
        $count = []; // of each building that has a `limit`

        foreach ($tiles as $t) {
            $p = self::placeable($t);
            $sized = $p['sizes'] ?? false;
            $n = $sized ? config("sultanate.sizes.{$t['size']}.footprint", 1) : 1;
            $inside = $t['x'] + $n <= $w && $t['y'] + $n <= $h;

            $cells = [];
            // A block that leaves the grid claims its anchor alone, mirroring
            // Grid#_stampAnchors: the client lets a player build beside one.
            for ($dy = 0; $dy < ($inside ? $n : 1); $dy++) {
                for ($dx = 0; $dx < ($inside ? $n : 1); $dx++) {
                    $cells[($t['x'] + $dx).':'.($t['y'] + $dy)] = true;
                }
            }

            $kinds = [];
            // Standing ones sort first, so it is a new one that goes over.
            if (isset($p['limit'])) {
                $count[$p['building']] = ($count[$p['building']] ?? 0) + 1;
                if ($t['change'] === 'new' && $count[$p['building']] > $p['limit']) {
                    $kinds[] = 'limit';
                }
            }

            if ($t['change'] === 'new') {
                if (! $inside) {
                    $kinds[] = 'outside';
                } elseif (array_intersect_key($cells, $claimed)) {
                    $kinds[] = 'overlap';
                }
                if ($open) {
                    // every cell of the footprint, not the anchor alone
                    foreach (array_keys($cells) as $cell) {
                        if (! $open(...array_map(intval(...), explode(':', $cell)))) {
                            $kinds[] = 'land';
                            break;
                        }
                    }
                }
                if ($p && self::rankIndex($p['rank'] ?? null) > $reached) {
                    $kinds[] = 'rank';
                }
                if ($sized && config("sultanate.sizes.{$t['size']}.min_pop", 0) > $peak) {
                    $kinds[] = 'size';
                }
                // One cell (no placeable that needs the river has tiers), and
                // one of its sides must be on the water, as Grid#refusalReason.
                if (($p['needs_river'] ?? false) && ! ($river && array_filter(
                    [[$t['x'] - 1, $t['y']], [$t['x'] + 1, $t['y']], [$t['x'], $t['y'] - 1], [$t['x'], $t['y'] + 1]],
                    fn ($c) => $c[0] >= 0 && $c[1] >= 0 && $c[0] < $w && $c[1] < $h && $river(...$c),
                ))) {
                    $kinds[] = 'river';
                }
            }

            if ($t['change'] !== null && $t['level'] > self::maxLevel($p, $reached)) {
                $kinds[] = 'level';
            }

            // A tile that collides claims nothing: it is the one at fault.
            if (! array_intersect($kinds, ['outside', 'overlap'])) {
                $claimed += $cells;
            }

            foreach ($kinds as $kind) {
                $illegal[] = ['kind' => $kind, 'x' => $t['x'], 'y' => $t['y']];
            }
        }

        return $illegal;
    }

    /**
     * Every posted tile with `size` and `level` filled in, its stored tile as
     * `from`, and `change`: null (standing), 'level', or 'new'.
     */
    private static function diff(array $stored, array $posted): array
    {
        $before = [];
        foreach ($stored as $t) {
            $before[$t['x'].':'.$t['y']] = $t;
        }

        return array_map(function (array $t) use ($before) {
            $from = $before[$t['x'].':'.$t['y']] ?? null;
            // The same thing on the same ground. A tab loaded before tiers or
            // levels shipped omits them, and is not charged for what it had.
            $same = $from && self::occupant($from) === self::occupant($t);

            $t['size'] ??= $same ? $from['size'] : null;
            $t['size'] ??= config('sultanate.default_size');
            $t['level'] ??= $same ? $from['level'] : null;
            $t['level'] ??= 1;

            // Roads, wells and the like carry an inert size string.
            $resized = $same && (self::placeable($t)['sizes'] ?? false)
                && $t['size'] !== ($from['size'] ?? config('sultanate.default_size'));

            $t['change'] = match (true) {
                ! $same || $resized => 'new',
                $t['level'] !== ($from['level'] ?? 1) => 'level',
                default => null,
            };
            $t['from'] = $from;

            return $t;
        }, array_values($posted));
    }

    /** What stands on a tile: its building, or for the rest its tile type. */
    private static function occupant(array $tile): string
    {
        return $tile['building'] ?? $tile['type'];
    }

    /** The catalog entry, resolved as Grid#placeableAt does; null if unknown. */
    public static function placeable(array $tile): ?array
    {
        $building = $tile['building'] ?? null;

        foreach (config('sultanate.placeables') as $p) {
            if ($building ? $p['building'] === $building : $p['building'] === null && $p['tile'] === $tile['type']) {
                return $p;
            }
        }

        return null;
    }

    /** Index in the ladder of the highest rung `$peak` reaches. */
    private static function rankReached(int $peak): int
    {
        $reached = 0;
        foreach (config('sultanate.ranks') as $i => $rank) {
            if ($rank['min_pop'] <= $peak) {
                $reached = $i;
            }
        }

        return $reached;
    }

    /** A rung's index; none named is the first, an unknown one is never reached. */
    private static function rankIndex(?string $id): int
    {
        if ($id === null) {
            return 0;
        }

        $i = array_search($id, array_column(config('sultanate.ranks'), 'id'), true);

        return $i === false ? PHP_INT_MAX : $i;
    }

    private static function maxLevel(?array $p, int $reached): int
    {
        $max = 1;
        if ($p['levels'] ?? false) {
            foreach (config('sultanate.levels') as $level => $row) {
                if (self::rankIndex($row['rank']) <= $reached) {
                    $max = max($max, $level);
                }
            }
        }

        return $max;
    }
}
