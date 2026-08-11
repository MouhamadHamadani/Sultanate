<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('tiles', function (Blueprint $table) {
            $table->id();
            $table->foreignId('town_id')->constrained()->cascadeOnDelete();
            $table->unsignedSmallInteger('x');
            $table->unsignedSmallInteger('y');
            $table->enum('type', ['empty', 'road', 'residential', 'service', 'water'])
                ->default('empty');
            $table->boolean('connected_to_water')->default(false);

            // No timestamps: autosave rewrites the whole grid, and 480 rows per
            // town is enough write volume without two extra datetime columns.

            $table->unique(['town_id', 'x', 'y']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('tiles');
    }
};
