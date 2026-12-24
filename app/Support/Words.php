<?php

namespace App\Support;

/**
 * The player-facing words of the config tables in the current language. Ids and
 * numbers are untouched, so nothing stored or posted changes with the language.
 */
class Words
{
    /** Each row with its words (label, desc, title, hint) translated; keys are kept. */
    public static function catalog(array $rows): array
    {
        return array_map(function (array $row) {
            foreach (['label', 'desc', 'title', 'hint'] as $field) {
                if (isset($row[$field])) {
                    $row[$field] = __($row[$field]);
                }
            }

            return $row;
        }, $rows);
    }

    /** lang/{locale}.json, which the game reads in the browser; empty in English. */
    public static function list(): array
    {
        return app('translator')->getLoader()->load(app()->getLocale(), '*', '*');
    }
}
