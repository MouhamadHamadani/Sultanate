<?php

namespace Tests\Feature;

use App\Support\Research;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** Points, starting and finishing projects, and what finished ones add. */
class ResearchTest extends TestCase
{
    private const SCHOOL = ['type' => 'service', 'building' => 'school'];

    private const LIBRARY = ['type' => 'service', 'building' => 'library'];

    public function test_schools_count_up_to_ten_and_a_library_adds_three(): void
    {
        $this->assertSame(10, Research::pointsPerDay(array_fill(0, 12, self::SCHOOL)));
        $this->assertSame(13, Research::pointsPerDay([...array_fill(0, 10, self::SCHOOL), self::LIBRARY]));
    }

    public function test_points_are_added_for_the_days_passed(): void
    {
        $r = Research::advance(['research_points' => 5], null, 3, [self::SCHOOL, self::LIBRARY], 10, 0);

        $this->assertSame(17, $r['state']['research_points']);
        $this->assertSame(0, $r['coins']);
    }

    public function test_a_start_takes_points_and_coins_once(): void
    {
        $r = Research::advance(['research_points' => 100], 'deep_wells', 0, [self::SCHOOL], 50, 1000);
        $this->assertSame(800, $r['coins']);
        $this->assertSame(['research_points' => 20, 'research_now' => 'deep_wells', 'research_ends' => 58], $r['state']);

        $again = Research::advance($r['state'], 'deep_wells', 0, [self::SCHOOL], 50, 1000);
        $this->assertSame(0, $again['coins']);
        $this->assertSame($r['state'], $again['state']);
    }

    public function test_a_finished_project_frees_the_next_in_the_same_save(): void
    {
        $state = ['research_points' => 500, 'research_now' => 'deep_wells', 'research_ends' => 58];
        $r = Research::advance($state, 'sealed_channels', 0, [self::SCHOOL], 58, 6000);

        $this->assertSame(5000, $r['coins']);
        $this->assertSame(['deep_wells'], $r['state']['research_done']);
        $this->assertSame('sealed_channels', $r['state']['research_now']);
        $this->assertSame(78, $r['state']['research_ends']);
        $this->assertSame(50, $r['state']['research_points']);
    }

    public function test_a_started_project_finishes_without_its_building(): void
    {
        $state = ['research_now' => 'deep_wells', 'research_ends' => 58];
        $r = Research::advance($state, null, 0, [], 60, 0);

        $this->assertSame(['research_done' => ['deep_wells']], $r['state']);
    }

    /** @return iterable<string, array{array, mixed, array, int}> */
    public static function refused(): iterable
    {
        $done = fn (string ...$ids) => ['research_points' => 2000, 'research_done' => $ids];

        yield 'no school' => [['research_points' => 2000], 'deep_wells', [], 50000];
        yield 'too few points' => [['research_points' => 79], 'deep_wells', [self::SCHOOL], 50000];
        yield 'too few coins' => [['research_points' => 2000], 'deep_wells', [self::SCHOOL], 799];
        yield 'the one above is not done' => [$done(), 'sealed_channels', [self::SCHOOL], 50000];
        yield 'no library' => [$done('deep_wells', 'sealed_channels'), 'qanats', [self::SCHOOL], 50000];
        yield 'already done' => [$done('deep_wells'), 'deep_wells', [self::SCHOOL], 50000];
        yield 'an unknown project' => [$done(), 'junk', [self::SCHOOL], 50000];
        yield 'not an id' => [$done(), ['array'], [self::SCHOOL], 50000];
    }

    #[DataProvider('refused')]
    public function test_a_start_is_refused(array $state, mixed $ask, array $tiles, int $treasury): void
    {
        $r = Research::advance($state, $ask, 0, $tiles, 50, $treasury);

        $this->assertSame(0, $r['coins']);
        $this->assertSame($state, $r['state']);
    }

    public function test_another_project_cannot_start_while_one_runs(): void
    {
        $state = ['research_points' => 2000, 'research_now' => 'market_scales', 'research_ends' => 90];
        $r = Research::advance($state, 'deep_wells', 0, [self::SCHOOL], 50, 50000);

        $this->assertSame(0, $r['coins']);
        $this->assertSame($state, $r['state']);
    }

    public function test_nothing_to_hold_adds_no_keys(): void
    {
        $this->assertSame([], Research::advance([], null, 5, [], 10, 0)['state']);
    }

    public function test_bonus_adds_tax_and_residents(): void
    {
        $bonus = Research::bonus(['market_scales', 'tax_registers', 'courtyard_houses', 'junk']);

        $this->assertEqualsWithDelta(0.2, $bonus['tax'], 1e-9);
        $this->assertEqualsWithDelta(0.15, $bonus['residents'], 1e-9);
    }

    public function test_every_project_can_be_reached(): void
    {
        $projects = config('sultanate.research');

        $this->assertCount(12, $projects);
        foreach ($projects as $id => $p) {
            $needs = $p['requires'];
            if ($needs === null) {
                continue;
            }
            $this->assertSame($p['branch'], $projects[$needs]['branch'], $id);
        }
    }
}
