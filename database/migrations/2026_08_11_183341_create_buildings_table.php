<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('buildings', function (Blueprint $table) {
            $table->id();

            // One building per tile. Roads, housing and channels carry no row
            // here at all — Tile.type is enough for those.
            $table->foreignId('tile_id')->unique()->constrained()->cascadeOnDelete();

            $table->string('building_type', 32);
            $table->unsignedTinyInteger('coverage_radius')->nullable();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('buildings');
    }
};
