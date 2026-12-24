<?php

namespace App\Support;

/**
 * The goals in config('sultanate.goals'), judged on a town's layout and peak
 * population. Pure, like SaveCeilings: no database, request or clock.
 *
 * Progress is kept in the two server-owned keys of the town's state:
 * `goals_done` (ids, never removed, so a goal pays once) and `goals_pending`
 * (id => coins reached and not yet paid).
 */
class Goals
{
    /** id => how far the town is towards it, uncapped. */
    public static function progress(array $tiles, int $peak): array
    {
        $homes = 0;
        $goods = [];
        $levels = []; // of every standing building that can be upgraded
        foreach ($tiles as $tile) {
            $home = $tile['type'] === 'residential';
            // Rubble is neither a home nor an upgraded building.
            if ($home && ($tile['decay'] ?? 0) >= config('sultanate.tick.ruined_at')) {
                continue;
            }

            $p = SaveSpend::placeable($tile);
            $homes += $home ? 1 : 0;
            if (isset($p['category'])) {
                $goods[$p['category']] = true;
            }
            if ($p['levels'] ?? false) {
                $levels[] = $tile['level'] ?? 1;
            }
        }

        $progress = [];
        foreach (config('sultanate.goals') as $goal) {
            $progress[$goal['id']] = match ($goal['kind']) {
                'peak' => $peak,
                'homes' => $homes,
                'souk_goods' => count($goods),
                'level' => count(array_filter($levels, fn ($level) => $level >= $goal['level'])),
            };
        }

        return $progress;
    }

    /** Mark what is already met as done, paying nothing. */
    public static function baseline(array $state, array $tiles, int $peak): array
    {
        $state = self::readable($state);
        $progress = self::progress($tiles, $peak);
        foreach (config('sultanate.goals') as $goal) {
            if ($progress[$goal['id']] >= $goal['target'] && ! in_array($goal['id'], $state['goals_done'] ?? [], true)) {
                $state['goals_done'][] = $goal['id'];
            }
        }

        return $state;
    }

    /** As baseline(), and each newly met goal's coins become pending. */
    public static function award(array $state, array $tiles, int $peak): array
    {
        $state = self::readable($state);
        $done = $state['goals_done'] ?? [];
        $state = self::baseline($state, $tiles, $peak);

        $rewards = array_column(config('sultanate.goals'), 'reward', 'id');
        foreach (array_diff($state['goals_done'] ?? [], $done) as $id) {
            $state['goals_pending'][$id] = $rewards[$id]['coins'];
        }

        return $state;
    }

    /** Without the goal keys that are not arrays, so a junk row reads as `[]`. */
    private static function readable(array $state): array
    {
        foreach (['goals_done', 'goals_pending'] as $key) {
            if (! is_array($state[$key] ?? [])) {
                unset($state[$key]);
            }
        }

        return $state;
    }

    /**
     * Retire the pending rewards a save says it has added to its treasury, and
     * say how many coins that was. `$claimed` is the client's and can be
     * anything: only an id that is pending counts, and counts once.
     *
     * @return array{0: array, 1: int} the new state, and the coins
     */
    public static function claim(array $state, mixed $claimed): array
    {
        $pending = $state['goals_pending'] ?? null;
        if (! is_array($pending) || ! is_array($claimed)) {
            return [$state, 0];
        }

        $paid = array_filter($pending, fn ($id) => in_array($id, $claimed, true), ARRAY_FILTER_USE_KEY);
        if (! $paid) {
            return [$state, 0];
        }

        $state['goals_pending'] = array_diff_key($pending, $paid);
        // An empty map would be stored as `[]`.
        if (! $state['goals_pending']) {
            unset($state['goals_pending']);
        }

        return [$state, (int) array_sum($paid)];
    }

    /**
     * What the client shows: the first open goal of each chain, and the rewards
     * waiting. Both in config order, which a JSON column does not preserve.
     */
    public static function view(array $state, array $tiles, int $peak): array
    {
        $progress = self::progress($tiles, $peak);
        $goals = collect(config('sultanate.goals'));

        return [
            'show' => $goals
                ->reject(fn ($g) => in_array($g['id'], $state['goals_done'] ?? [], true))
                ->unique('chain')->take(3)
                ->map(fn ($g) => [
                    'id' => $g['id'],
                    'chain' => $g['chain'],
                    'title' => __($g['title']),
                    'progress' => min($progress[$g['id']], $g['target']),
                    'target' => $g['target'],
                    'reward' => $g['reward']['coins'],
                ])->values()->all(),
            'pending' => $goals
                ->filter(fn ($g) => isset($state['goals_pending'][$g['id']]))
                ->map(fn ($g) => [
                    'id' => $g['id'],
                    'title' => __($g['title']),
                    'reward' => (int) $state['goals_pending'][$g['id']],
                ])->values()->all(),
        ];
    }
}
