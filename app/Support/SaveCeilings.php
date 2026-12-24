<?php

namespace App\Support;

/**
 * Plausibility ceilings for an autosave payload, as pure maths.
 *
 * No database, no request, no clock: the caller supplies the stored and posted
 * figures, both tile layouts and the whole seconds elapsed. Every number comes
 * from config/sultanate.php (`tick`, `sizes`, `levels`, `default_size`,
 * `placeables`, `save_limits`).
 *
 * A tile is `['type' => string, 'size' => ?string]`, optionally with
 * `'level' => ?int` and `'building' => ?string`; a null size means
 * `config('sultanate.default_size')`, a null level means 1.
 */
class SaveCeilings
{
    /**
     * Best-case tax per day from watered, souk-covered homes: every home earning,
     * each at the best trade bonus of any souk in the layout, and at the highest
     * tax setting if the layout holds a city hall to choose it. `$tax` is what
     * research adds to every house (Research::bonus).
     */
    public static function maxDailyTax(array $tiles, float $tax = 0): int
    {
        $perHome = config('sultanate.tick.tax_per_watered_home');

        $trade = self::bestTrade($tiles);
        $rate = self::bestRate($tiles);

        $total = 0;
        foreach (self::homes($tiles) as [$size, $level]) {
            // Same order of multiplication as taxOf() in tick.js.
            $total += (int) round($perHome * (self::households($size) * $level['tax'] * (1 + $tax)) * $trade * $rate);
        }

        return $total;
    }

    /** Most population the growth pool can add per tick: every home at the largest category bonus. */
    public static function growthPerTick(array $tiles): int
    {
        $homes = count(self::homes($tiles));
        $bonus = 1 + config('sultanate.tick.growth_bonus_per_category') * self::categoryCount();

        return (int) ceil($homes * $bonus) * config('sultanate.tick.growth_per_tick');
    }

    /** Residents the homes can hold in total, with research's `$residents` bonus. */
    public static function capacity(array $tiles, float $residents = 0): int
    {
        $perHome = config('sultanate.tick.residents_per_home');

        $total = 0;
        foreach (self::homes($tiles) as [$size, $level]) {
            $total += (int) round($perHome * (self::households($size) * $level['households'] * (1 + $residents)));
        }

        return $total;
    }

    /**
     * Pull a posted autosave back inside what an honest client could have
     * produced since the stored save.
     *
     * This never rejects. save.js treats any 4xx as fatal and stops saving, so
     * a refusal would cost an honest player (a throttled tab, a clock skew) the
     * rest of their session; instead each over-limit field is clamped to its
     * ceiling and reported in `clamped`, and the save carries on.
     *
     * `$posted` and `$stored` hold `treasury`, `population` and `tick_count`.
     * Ticks are clamped first and the other two are bounded using the clamped
     * count. Tick and population figures that went down are always accepted.
     * The treasury ceiling also takes off `$spend`, the price of what was built
     * since the stored save, so it applies even to a treasury that fell: paying
     * less than the price is caught. Tax, growth and capacity are bounded over
     * the buildings standing in either save plus those bought between them
     * (SaveSpend::stood, given `$added` = SaveSpend::added): homes built before
     * the old ones are demolished pay tax and hold people alongside them, which
     * neither end layout shows. `$bonus` is Research::bonus of the projects
     * finished or running.
     *
     * @return array{treasury:int, population:int, tick_count:int, clamped:list<string>}
     */
    public static function clamp(array $posted, array $stored, array $storedTiles, array $postedTiles, int $elapsedSeconds, int $spend = 0, array $added = [], array $bonus = []): array
    {
        $limits = config('sultanate.save_limits');
        $clamped = [];

        $storedTicks = (int) $stored['tick_count'];
        $ticksPerSecond = 1000 / config('sultanate.tick.ms_per_day');
        $tickCeiling = $storedTicks
            + (int) ceil(max(0, $elapsedSeconds) * $ticksPerSecond * $limits['max_speed'])
            + $limits['slack_ticks'];

        $ticks = (int) $posted['tick_count'];
        if ($ticks > $tickCeiling) {
            $ticks = $tickCeiling;
            $clamped[] = 'tick_count';
        }

        $dTicks = max(0, $ticks - $storedTicks);

        $stood = SaveSpend::stood($storedTiles, $added);
        // The posted layout still counts for a caller that passes no `$added`.
        $best = fn (callable $of) => max($of($postedTiles), $of($stood));

        $maxTax = $best(fn (array $tiles) => self::maxDailyTax($tiles, $bonus['tax'] ?? 0));
        $treasuryCeiling = (int) $stored['treasury']
            + (int) floor($dTicks * $maxTax * $limits['treasury_slack'])
            - $spend;

        $treasury = (int) $posted['treasury'];
        if ($treasury > $treasuryCeiling) {
            $treasury = $treasuryCeiling;
            $clamped[] = 'treasury';
        }

        $storedPop = (int) $stored['population'];
        $popCeiling = min(
            $storedPop + $dTicks * $best(self::growthPerTick(...)),
            max($storedPop, $best(fn (array $tiles) => self::capacity($tiles, $bonus['residents'] ?? 0))),
        );

        $population = (int) $posted['population'];
        if ($population > $popCeiling) {
            $population = $popCeiling;
            $clamped[] = 'population';
        }

        return [
            'treasury' => $treasury,
            'population' => $population,
            'tick_count' => $ticks,
            'clamped' => $clamped,
        ];
    }

    /**
     * How many trade goods can speed a home's growth: the distinct non-null
     * `category` values among the tax-role placeables, up to
     * `tick.max_growth_goods` as tick.js counts them. This is the same set
     * Grid#coverageByCategory() builds on the client (tax-role sources with a
     * category), taken over the whole catalog rather than one town, so it is
     * the best case a town could reach.
     */
    private static function categoryCount(): int
    {
        $categories = [];
        foreach (config('sultanate.placeables') as $placeable) {
            if (($placeable['role'] ?? null) === 'tax' && ($placeable['category'] ?? null) !== null) {
                $categories[$placeable['category']] = true;
            }
        }

        return min(count($categories), config('sultanate.tick.max_growth_goods'));
    }

    /** `[size (never null), level multipliers]` of every residential tile. */
    private static function homes(array $tiles): array
    {
        $default = config('sultanate.default_size');

        $homes = [];
        foreach ($tiles as $tile) {
            if (($tile['type'] ?? null) === 'residential') {
                $homes[] = [$tile['size'] ?? $default, self::level($tile)];
            }
        }

        return $homes;
    }

    /** The best `trade` of any souk in the layout, 1.0 with none. Never summed. */
    private static function bestTrade(array $tiles): float
    {
        $souks = [];
        foreach (config('sultanate.placeables') as $placeable) {
            if (($placeable['role'] ?? null) === 'tax') {
                $souks[$placeable['building']] = true;
            }
        }

        $best = 1.0;
        foreach ($tiles as $tile) {
            if (isset($souks[$tile['building'] ?? ''])) {
                $best = max($best, self::level($tile)['trade']);
            }
        }

        return $best;
    }

    /** The highest tax setting where a city hall stands, else 1.0, as taxSetting() in tick.js. */
    private static function bestRate(array $tiles): float
    {
        $halls = array_column(array_filter(config('sultanate.placeables'), fn ($p) => $p['hall'] ?? false), 'building');

        foreach ($tiles as $tile) {
            if (in_array($tile['building'] ?? null, $halls, true)) {
                return max(array_column(config('sultanate.tick.tax_levels'), 'tax'));
            }
        }

        return 1.0;
    }

    /** A tile's row of the level table. */
    private static function level(array $tile): array
    {
        $levels = config('sultanate.levels');

        return $levels[$tile['level'] ?? 1] ?? $levels[1];
    }

    private static function households(string $size): float
    {
        return config("sultanate.sizes.$size.households", config('sultanate.sizes.' . config('sultanate.default_size') . '.households'));
    }
}
