<?php

namespace Tests\Feature;

use App\Models\Town;
use App\Models\User;
use App\Support\TownState;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class TownStateTest extends TestCase
{
    use RefreshDatabase;

    /** The rules are tested against a schema of their own, one key of each type. */
    private const SCHEMA = [
        'count' => ['type' => 'int', 'owner' => 'client', 'min' => 0, 'max' => 10],
        'done' => ['type' => 'bool', 'owner' => 'client'],
        'title' => ['type' => 'string', 'owner' => 'client', 'max_length' => 4],
        'log' => ['type' => 'list', 'owner' => 'client', 'max_items' => 3],
        'flags' => ['type' => 'map', 'owner' => 'client', 'max_items' => 2],
        'spent' => ['type' => 'int', 'owner' => 'server'],
    ];

    public function test_the_schema_and_who_owns_each_key(): void
    {
        $this->assertSame(1, TownState::VERSION);
        $this->assertSame([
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
        ], TownState::schema());
        $this->assertSame([], TownState::defaults());
        $this->assertSame([], TownState::steps());
    }

    public function test_upgrade_applies_each_step_in_order_from_the_stored_version(): void
    {
        $steps = [
            1 => fn (array $s) => ['trail' => [...$s['trail'], '1to2']],
            2 => fn (array $s) => ['trail' => [...$s['trail'], '2to3']],
        ];

        $this->assertSame(['trail' => ['1to2', '2to3']], TownState::upgrade(['trail' => []], 1, $steps));
        $this->assertSame(['trail' => ['2to3']], TownState::upgrade(['trail' => []], 2, $steps));
        $this->assertSame(['trail' => []], TownState::upgrade(['trail' => []], 3, $steps));
    }

    public function test_sanitize_drops_unknown_keys_and_wrong_types(): void
    {
        $this->assertSame([], TownState::sanitize([
            'junk' => 1,
            'count' => '5',
            'done' => 1,
            'title' => ['a'],
            'log' => ['a' => 1],
            'flags' => 'x',
            'spent' => 1.5,
        ], self::SCHEMA));

        $this->assertSame([], TownState::sanitize(['count' => null, 'log' => null], self::SCHEMA));
    }

    public function test_sanitize_clamps_and_truncates(): void
    {
        $this->assertSame(
            ['count' => 10, 'done' => true, 'title' => 'سلطا', 'log' => [1, 'b', false], 'flags' => ['a' => 1, 'b' => 2]],
            TownState::sanitize([
                'count' => 999,
                'done' => true,
                // Cut by character, not byte: half a letter would not encode.
                'title' => 'سلطانة',
                'log' => [1, ['nested'], 'b', null, false, 'cut'],
                'flags' => ['a' => 1, 'deep' => ['x' => 1], 'b' => 2, 'c' => 3],
            ], self::SCHEMA),
        );

        $this->assertSame(['count' => 0], TownState::sanitize(['count' => -5], self::SCHEMA));
    }

    public function test_sanitize_output_can_always_be_encoded(): void
    {
        $clean = TownState::sanitize([
            'title' => "a\xFF",
            'log' => [INF, -INF, NAN, "\xFF", 2.5],
            'flags' => ["\xFF" => "\xFF"],
        ], self::SCHEMA);

        $this->assertNotFalse(json_encode($clean));
        $this->assertContains(2.5, $clean['log']);
    }

    public function test_sanitize_drops_keys_from_the_end_until_under_the_byte_cap(): void
    {
        $schema = [
            'a' => ['type' => 'string', 'owner' => 'client'],
            'b' => ['type' => 'string', 'owner' => 'client'],
            'c' => ['type' => 'string', 'owner' => 'client'],
        ];
        $big = str_repeat('x', 7000);

        $clean = TownState::sanitize(['a' => $big, 'b' => $big, 'c' => $big], $schema);

        $this->assertSame(['a', 'b'], array_keys($clean));
        $this->assertLessThanOrEqual(config('sultanate.save_limits.state_max_bytes'), strlen(json_encode($clean)));
        $this->assertSame([], TownState::sanitize(['a' => str_repeat('x', 50000)], $schema));
    }

    public function test_merge_keeps_server_keys_from_storage_and_client_keys_from_the_post(): void
    {
        $merged = TownState::merge(
            ['spent' => 70, 'count' => 3, 'done' => true],
            ['spent' => 0, 'count' => 4, 'junk' => 1],
            self::SCHEMA,
        );

        // `done` is the client's and it did not post it, so it is gone.
        $this->assertSame(['spent' => 70, 'count' => 4], $merged);

        $this->assertSame([], TownState::merge([], ['spent' => 5], self::SCHEMA));
    }

    public function test_an_oversize_post_cannot_push_a_server_key_out(): void
    {
        $schema = [
            'note' => ['type' => 'string', 'owner' => 'client'],
            'spent' => ['type' => 'int', 'owner' => 'server'],
        ];

        $this->assertSame(
            ['spent' => 70],
            TownState::merge(['spent' => 70], ['note' => str_repeat('x', 50000)], $schema),
        );
    }

    public function test_a_post_never_changes_a_stored_server_value(): void
    {
        $schema = [
            'note' => ['type' => 'string', 'owner' => 'client'],
            'spent' => ['type' => 'int', 'owner' => 'server', 'max' => 10],
            'ledger' => ['type' => 'list', 'owner' => 'server', 'max_items' => 1],
            'memo' => ['type' => 'string', 'owner' => 'server', 'max_length' => 2],
        ];
        // Over its max, over max_items, over max_length and over the byte cap.
        $stored = ['spent' => 70, 'ledger' => [1, 2], 'memo' => str_repeat('x', 20000)];

        $this->assertSame($stored, TownState::merge($stored, ['note' => 'hi', 'spent' => 0], $schema));
    }

    public function test_a_new_town_has_an_empty_versioned_state(): void
    {
        $town = Town::startFor(User::factory()->create(), 'Fresh');

        $this->assertSame([], $town->state);
        $this->assertSame(1, $town->state_version);

        $town->refresh();
        $this->assertSame([], $town->state);
        $this->assertSame(1, $town->state_version);
        $this->assertSame('{}', $town->getRawOriginal('state'));
    }

    /** Rows that already exist get their values from the column defaults, not the model. */
    public function test_the_column_defaults_cover_rows_written_without_a_state(): void
    {
        $user = User::factory()->create();

        DB::table('towns')->insert(['user_id' => $user->id, 'name' => 'Old', 'grid_w' => 12, 'grid_h' => 12]);

        $row = DB::table('towns')->where('name', 'Old')->first();
        $this->assertSame('{}', $row->state);
        $this->assertEquals(1, $row->state_version);
    }

    public function test_the_tax_level_is_the_clients_and_the_demand_grace_is_not(): void
    {
        $this->assertSame(
            ['demands_from' => 141, 'tax_level' => 'high'],
            TownState::merge(['demands_from' => 141], ['demands_from' => 999999, 'tax_level' => 'high']),
        );
        // Junk is cut or dropped; the client reads what it does not know as Normal.
        $this->assertSame(['tax_level' => 'enormo'], TownState::merge([], ['tax_level' => 'enormous']));
        $this->assertSame([], TownState::merge(['tax_level' => 'high'], ['tax_level' => 5]));
    }
}
