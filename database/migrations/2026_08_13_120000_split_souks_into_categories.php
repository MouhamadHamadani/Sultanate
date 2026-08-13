<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Souks now specialise in a trade good, and each variant carries its own
 * building_type — that string is the only thing a service tile persists, so
 * three variants sharing 'souk' would come back from a save as whichever one
 * the catalog listed last.
 *
 * Existing rows say plain 'souk', which is no longer in the catalog: left
 * alone they would load as an unknown building (no upkeep, no tax, no
 * geometry) and then fail the save controller's building_type validation. Every
 * one becomes a date souk — the least specialised of the three, and the reading
 * that changes an existing town's economy not at all, since the categories are
 * identical on cost, upkeep, radius and tax.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::table('buildings')->where('building_type', 'souk')->update(['building_type' => 'souk_dates']);
    }

    public function down(): void
    {
        DB::table('buildings')
            ->whereIn('building_type', ['souk_meat', 'souk_wool', 'souk_dates'])
            ->update(['building_type' => 'souk']);
    }
};
