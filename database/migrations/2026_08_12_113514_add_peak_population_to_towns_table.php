<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('towns', function (Blueprint $table) {
            // High-water mark, never lowered. The leaderboard ranks on this
            // rather than the live figure so a town's record is not erased by
            // the decline that follows it.
            $table->unsignedInteger('peak_population')->default(0)->after('population');
            $table->index('peak_population');
        });

        // Existing towns have never recorded a peak; seed it from where they
        // stand today so nobody's board entry starts at zero.
        DB::table('towns')->update(['peak_population' => DB::raw('population')]);
    }

    public function down(): void
    {
        Schema::table('towns', function (Blueprint $table) {
            $table->dropIndex(['peak_population']);
            $table->dropColumn('peak_population');
        });
    }
};
