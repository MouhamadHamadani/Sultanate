<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('tiles', function (Blueprint $table) {
            // How far gone a dwelling is: 0 sound, 100 collapsed. Decay is the
            // one piece of tile state that cannot be derived from the grid,
            // because it is a memory of how long a house has stood dry.
            $table->unsignedTinyInteger('decay')->default(0)->after('connected_to_water');
        });
    }

    public function down(): void
    {
        Schema::table('tiles', function (Blueprint $table) {
            $table->dropColumn('decay');
        });
    }
};
