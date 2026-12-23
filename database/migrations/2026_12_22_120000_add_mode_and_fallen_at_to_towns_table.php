<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('towns', function (Blueprint $table) {
            // Chosen once at founding and never changed. The default is what
            // every town that already exists becomes: they were all founded
            // under the rules `survival` now names, so nothing about them
            // changes. Mirrors config('sultanate.default_mode').
            $table->string('mode', 16)->default('survival')->after('era');

            // Set once, when a survival town falls; null for as long as it
            // stands. A timestamp rather than a flag so the board can show how
            // long a town lasted.
            $table->timestamp('fallen_at')->nullable()->after('last_saved_at');
        });
    }

    public function down(): void
    {
        Schema::table('towns', function (Blueprint $table) {
            $table->dropColumn(['mode', 'fallen_at']);
        });
    }
};
