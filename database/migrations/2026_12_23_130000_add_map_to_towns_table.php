<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('towns', function (Blueprint $table) {
            // seed, terrain (one character a cell), block size, owned block ids
            // and blocks bought. Null is an open grid: all of it buildable.
            $table->json('map')->nullable()->after('state_version');
        });
    }

    public function down(): void
    {
        Schema::table('towns', function (Blueprint $table) {
            $table->dropColumn('map');
        });
    }
};
