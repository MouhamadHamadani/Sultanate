<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('towns', function (Blueprint $table) {
            // Bumped on every accepted save. A client posts the version it
            // last saw; if the town has moved on since, some other tab owns
            // this town and the save is refused rather than clobbering it.
            $table->unsignedInteger('save_version')->default(0)->after('tick_count');
        });
    }

    public function down(): void
    {
        Schema::table('towns', function (Blueprint $table) {
            $table->dropColumn('save_version');
        });
    }
};
