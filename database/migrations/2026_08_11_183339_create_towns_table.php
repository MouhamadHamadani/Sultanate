<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('towns', function (Blueprint $table) {
            $table->id();

            // Plain FK, deliberately NOT unique: multi-town per account is a
            // planned v2 feature and must not need a schema change.
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();

            $table->string('name');
            $table->string('era')->default('medieval_me');

            // The design's grid is 24x20, so a single `grid_size` will not do.
            $table->unsignedSmallInteger('grid_w')->default(24);
            $table->unsignedSmallInteger('grid_h')->default(20);

            // Stored, not derived. The sim ticks client-side, so the server has
            // no way to recompute these without a second copy of the tick
            // formula in PHP. The leaderboard also sorts on them directly.
            $table->integer('treasury')->default(0);
            $table->unsignedInteger('population')->default(0);
            $table->unsignedTinyInteger('order_level')->default(100);
            $table->unsignedInteger('tick_count')->default(0);

            $table->timestamp('last_saved_at')->nullable();
            $table->timestamps();

            // Leaderboard: largest population, longest-surviving town.
            $table->index('population');
            $table->index('tick_count');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('towns');
    }
};
