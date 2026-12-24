<?php

namespace App\Support;

/**
 * The research tech tree on the server, as pure maths: points from the
 * buildings standing, one project at a time, finished when its day comes. No
 * database, request or clock. The projects are `config('sultanate.research')`;
 * resources/js/game/research.js applies what they do.
 */
class Research
{
    /** Research points a layout makes a day: each placeable with `points`, up to its `points_cap`. */
    public static function pointsPerDay(array $tiles): int
    {
        $standing = array_count_values(array_filter(array_column($tiles, 'building'), 'is_string'));

        $total = 0;
        foreach (config('sultanate.placeables') as $p) {
            if (isset($p['points'])) {
                $count = $standing[$p['building']] ?? 0;
                $total += min($count, $p['points_cap'] ?? $count) * $p['points'];
            }
        }

        return $total;
    }

    /**
     * One save's worth of research: the points for `$days`, then the running
     * project if its day has come, then `$ask` if it can start. Finishing comes
     * before starting so the next project of a branch can start in the same
     * save. Never refuses with an error: an ask that cannot start changes
     * nothing. `coins` is what a start costs; the caller takes it.
     *
     * @return array{state: array, coins: int}
     */
    public static function advance(array $state, mixed $ask, int $days, array $tiles, int $tick, int $treasury): array
    {
        $earned = max(0, $days) * self::pointsPerDay($tiles);
        if ($earned > 0) {
            $state['research_points'] = ($state['research_points'] ?? 0) + $earned;
        }

        $done = $state['research_done'] ?? [];
        if (isset($state['research_now']) && ($state['research_ends'] ?? 0) <= $tick) {
            $done[] = $state['research_now'];
            $state['research_done'] = $done;
            unset($state['research_now'], $state['research_ends']);
        }

        $project = is_string($ask) ? (config('sultanate.research')[$ask] ?? null) : null;

        if ($project === null
            || isset($state['research_now'])
            || in_array($ask, $done, true)
            || ($project['requires'] !== null && ! in_array($project['requires'], $done, true))
            || ! in_array($project['building'], array_column($tiles, 'building'), true)
            || ($state['research_points'] ?? 0) < $project['points']
            || $treasury < $project['coins']) {
            return ['state' => $state, 'coins' => 0];
        }

        $state['research_points'] -= $project['points'];
        $state['research_now'] = $ask;
        $state['research_ends'] = $tick + $project['days'];

        return ['state' => $state, 'coins' => $project['coins']];
    }

    /**
     * What these projects add to the figures the save ceilings are built from.
     *
     * @return array{tax: float, residents: float}
     */
    public static function bonus(array $ids): array
    {
        $bonus = ['tax' => 0.0, 'residents' => 0.0];
        foreach (config('sultanate.research') as $id => $project) {
            if (in_array($id, $ids, true)) {
                foreach ($bonus as $key => $sum) {
                    $bonus[$key] = $sum + ($project['effect'][$key] ?? 0);
                }
            }
        }

        return $bonus;
    }
}
