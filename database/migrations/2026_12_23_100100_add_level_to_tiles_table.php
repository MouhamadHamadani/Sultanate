<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('tiles', function (Blueprint $table) {
            // Upgrade level of the building on this tile; the figures are
            // config('sultanate.levels'). Like size, the player's choice, so it
            // cannot be derived from the grid.
            $table->unsignedTinyInteger('level')->default(1)->after('size');
        });
    }

    public function down(): void
    {
        Schema::table('tiles', function (Blueprint $table) {
            $table->dropColumn('level');
        });
    }
};
