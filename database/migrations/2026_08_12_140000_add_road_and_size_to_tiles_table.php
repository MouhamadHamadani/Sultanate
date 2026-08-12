<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('tiles', function (Blueprint $table) {
            // A house is only functionally connected when a road touches it as
            // well as water. Orthogonal neighbour check, no pathfinding —
            // stored alongside connected_to_water and recomputed the same way.
            $table->boolean('connected_to_road')->default(false)->after('connected_to_water');

            // Same 1x1 footprint, different stats. Unlike rotation this cannot
            // be derived from the grid — it is the player's choice — so it is
            // the one part of the size system that has to be persisted.
            $table->enum('size', ['small', 'medium', 'large'])->default('medium')->after('decay');
        });
    }

    public function down(): void
    {
        Schema::table('tiles', function (Blueprint $table) {
            $table->dropColumn(['connected_to_road', 'size']);
        });
    }
};
