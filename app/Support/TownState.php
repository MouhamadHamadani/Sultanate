<?php

namespace App\Support;

/**
 * The shape of a town's `state` column: a small versioned JSON object for the
 * per-town data that does not earn a column of its own. Pure, like SaveCeilings:
 * no database, request or clock.
 *
 * A new key goes in schema(), its default in defaults() if it needs one, and,
 * only if an already stored shape has to change, a step in steps() plus a
 * VERSION bump. Goals (App\Support\Goals) own the two goal keys; `supply_from`
 * and `demands_from` are the first days the supply rule and residents' demands
 * apply to a town, written by migrations. `tax_level` is the player's setting;
 * the client reads a value it does not know as Normal. The `research_` keys are
 * the tech tree (App\Support\Research). `events_from` is the earliest day of a
 * town's first robbery or sandstorm and `boarded_for` the day of the storm the
 * player has boarded up for (resources/js/game/events.js).
 *
 * Three things a key has to live with:
 *   - the save payload passes through Laravel's TrimStrings and
 *     ConvertEmptyStringsToNull, so strings inside `state` arrive trimmed and ""
 *     arrives as null (which drops a string key, or a list/map entry);
 *   - PHP has one empty array, so an empty `map` nested in the state encodes as
 *     `[]`, in storage and in the boot JSON (only the top level is cast to an
 *     object). A client writing keys onto that array would lose them on the
 *     next JSON.stringify;
 *   - a save that sends `state` replaces every client-owned key, so one the
 *     client leaves out is gone.
 */
class TownState
{
    public const VERSION = 1;

    /**
     * key => ['type' => 'int'|'bool'|'string'|'list'|'map', 'owner' => 'client'|'server',
     * 'min'?, 'max'?, 'max_length'?, 'max_items'?]. Lists and maps hold scalars only.
     */
    public static function schema(): array
    {
        return [
            'goals_done' => ['type' => 'list', 'owner' => 'server', 'max_items' => 100],
            'goals_pending' => ['type' => 'map', 'owner' => 'server', 'max_items' => 100],
            'supply_from' => ['type' => 'int', 'owner' => 'server', 'min' => 0],
            'demands_from' => ['type' => 'int', 'owner' => 'server', 'min' => 0],
            'tax_level' => ['type' => 'string', 'owner' => 'client', 'max_length' => 6],
            'research_points' => ['type' => 'int', 'owner' => 'server', 'min' => 0],
            'research_done' => ['type' => 'list', 'owner' => 'server', 'max_items' => 100],
            'research_now' => ['type' => 'string', 'owner' => 'server', 'max_length' => 40],
            'research_ends' => ['type' => 'int', 'owner' => 'server', 'min' => 0],
            'events_from' => ['type' => 'int', 'owner' => 'server', 'min' => 0],
            'boarded_for' => ['type' => 'int', 'owner' => 'client', 'min' => 0],
        ];
    }

    public static function defaults(): array
    {
        return [];
    }

    /** fromVersion => callable(array): array, taking a state one version up. */
    public static function steps(): array
    {
        return [];
    }

    public static function upgrade(array $raw, int $fromVersion, ?array $steps = null): array
    {
        $steps ??= self::steps();

        for ($v = $fromVersion; isset($steps[$v]); $v++) {
            $raw = $steps[$v]($raw);
        }

        return $raw;
    }

    /**
     * Keep only what the schema allows. Never throws and never refuses: this
     * sits on the autosave path, where a rejection would end the session. The
     * result always survives json_encode.
     *
     * `$kept` is put in front of the result exactly as given. It counts towards
     * the byte cap but is never what gets dropped to meet it.
     */
    public static function sanitize(array $raw, ?array $schema = null, array $kept = []): array
    {
        $schema ??= self::schema();
        $clean = [];

        foreach ($raw as $key => $value) {
            $rule = $schema[$key] ?? null;
            if ($rule === null) {
                continue;
            }

            $maxItems = $rule['max_items'] ?? null;
            $value = match (true) {
                $rule['type'] === 'int' && is_int($value) => max($rule['min'] ?? PHP_INT_MIN, min($rule['max'] ?? PHP_INT_MAX, $value)),
                $rule['type'] === 'bool' && is_bool($value) => $value,
                // By character, not byte: half a character would not encode.
                $rule['type'] === 'string' && is_string($value) => mb_substr(mb_scrub($value), 0, $rule['max_length'] ?? null),
                $rule['type'] === 'list' && is_array($value) && array_is_list($value) => array_slice(array_values(self::scalars($value)), 0, $maxItems),
                $rule['type'] === 'map' && is_array($value) => array_slice(self::scalars($value), 0, $maxItems, true),
                default => null,
            };

            if ($value !== null) {
                $clean[$key] = $value;
            }
        }

        $cap = config('sultanate.save_limits.state_max_bytes');
        while ($clean !== [] && strlen(json_encode($kept + $clean)) > $cap) {
            array_pop($clean);
        }

        return $kept + $clean;
    }

    /**
     * What to store after a save: client-owned keys from the post, server-owned
     * keys from storage, untouched. Whatever the client says about a server key
     * is ignored.
     */
    public static function merge(array $stored, array $posted, ?array $schema = null): array
    {
        $schema ??= self::schema();
        $server = array_filter($schema, fn (array $rule) => $rule['owner'] === 'server');

        return self::sanitize($posted, array_diff_key($schema, $server), array_intersect_key($stored, $server));
    }

    /** The scalar entries of a list or map, keys preserved, all of them encodable. */
    private static function scalars(array $values): array
    {
        $out = [];
        foreach ($values as $key => $value) {
            // INF is what a JSON `1e999` decodes to, and it cannot be re-encoded.
            if (! is_scalar($value) || (is_float($value) && ! is_finite($value))) {
                continue;
            }
            $out[is_string($key) ? mb_scrub($key) : $key] = is_string($value) ? mb_scrub($value) : $value;
        }

        return $out;
    }
}
