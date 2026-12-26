<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\File;
use Tests\TestCase;

/** lang/ar.json against everything the code and config can show a player. */
class WordsTest extends TestCase
{
    /** Values that are rightly the same in both languages. */
    private const NO_LETTERS = ['+:n'];

    /** Every English sentence that is looked up. */
    private function used(): array
    {
        $string = '(\'(?:[^\'\\\\]|\\\\.)*\'|"(?:[^"\\\\]|\\\\.)*")';

        $files = collect([resource_path('views'), app_path(), base_path('routes'), resource_path('js/game')])
            ->flatMap(fn ($dir) => File::allFiles($dir))
            // The framework's starter page, which no route serves.
            ->reject(fn ($file) => $file->getFilename() === 'welcome.blade.php');

        $keys = [];
        foreach ($files as $file) {
            $code = $file->getContents();
            $call = $file->getExtension() === 'js' ? 't' : '__|trans_choice';

            preg_match_all('/(?<![\w$.>])(?:'.$call.')\(\s*'.$string.'/u', $code, $plain);
            // t(cond ? 'a' : 'b', …)
            preg_match_all('/(?<![\w$.])t\([^\'"`()]*\?\s*'.$string.'\s*:\s*'.$string.'/u', $code, $either);

            foreach ([...$plain[1], ...$either[1], ...$either[2]] as $quoted) {
                $keys[] = stripslashes(substr($quoted, 1, -1));
            }
        }

        $config = config('sultanate');
        foreach ([$config['modes'], $config['ranks'], $config['placeables'], $config['sizes'], $config['tick']['tax_levels'], $config['research']] as $table) {
            foreach ($table as $row) {
                array_push($keys, ...array_values(array_intersect_key($row, ['label' => 0, 'desc' => 0])));
            }
        }
        array_push($keys, ...array_column($config['goals'], 'title'));
        array_push($keys, ...array_column($config['tutorial']['steps'], 'title'));
        array_push($keys, ...array_column($config['tutorial']['steps'], 'hint'));
        foreach ($config['placeables'] as $placeable) {
            $keys[] = ucfirst($placeable['group']);
        }

        return array_values(array_unique($keys));
    }

    private function arabic(): array
    {
        return json_decode(File::get(lang_path('ar.json')), true, 512, JSON_THROW_ON_ERROR);
    }

    public function test_every_sentence_has_arabic(): void
    {
        $arabic = $this->arabic();

        $this->assertSame([], array_values(array_diff($this->used(), array_keys($arabic))), 'no Arabic for');

        $latin = array_filter($arabic, fn ($value, $key) => ! in_array($key, self::NO_LETTERS, true)
            && ! preg_match('/[\x{0600}-\x{06FF}]/u', $value), ARRAY_FILTER_USE_BOTH);
        $this->assertSame([], $latin, 'not translated');
    }

    public function test_no_arabic_is_left_over(): void
    {
        $this->assertSame([], array_values(array_diff(array_keys($this->arabic()), $this->used())));
    }

    public function test_placeholders_match_and_plurals_have_six_forms(): void
    {
        $names = function (string $text): array {
            preg_match_all('/:([a-z]+)/', $text, $found);
            $found = array_unique($found[1]);
            sort($found);

            return $found;
        };

        foreach ($this->arabic() as $english => $arabic) {
            $this->assertSame($names($english), $names($arabic), $english);

            if (str_contains($arabic, '|')) {
                $this->assertCount(6, explode('|', $arabic), $english);
            }
        }
    }
}
