<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Query\Expression;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // MySQL takes a default on a JSON column only as an expression; SQLite
        // cannot ADD COLUMN with a parenthesised one.
        $empty = Schema::getConnection()->getDriverName() === 'sqlite' ? '{}' : new Expression("('{}')");

        Schema::table('towns', function (Blueprint $table) use ($empty) {
            // Shape and version are owned by App\Support\TownState.
            $table->json('state')->default($empty)->after('save_version');
            $table->unsignedSmallInteger('state_version')->default(1)->after('state');
        });
    }

    public function down(): void
    {
        Schema::table('towns', function (Blueprint $table) {
            $table->dropColumn(['state', 'state_version']);
        });
    }
};
