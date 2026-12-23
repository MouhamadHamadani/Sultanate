<?php

use App\Models\Town;
use App\Support\Goals;
use App\Support\TownState;
use Illuminate\Database\Migrations\Migration;

/**
 * Goals a town had already met when they shipped are marked done and pay
 * nothing: a reward is for reaching something, not for having been here.
 */
return new class extends Migration
{
    public function up(): void
    {
        // A state from a newer version has a shape this code cannot know.
        Town::where('state_version', '<=', TownState::VERSION)->eachById(function (Town $town) {
            $state = TownState::upgrade($town->state, $town->state_version);
            $met = Goals::baseline($state, $town->layout()->all(), max($town->peak_population, $town->population));

            if ($met !== $state) {
                $town->update(['state' => (object) $met, 'state_version' => TownState::VERSION]);
            }
        });
    }

    public function down(): void
    {
        Town::query()->eachById(function (Town $town) {
            $state = $town->state;
            unset($state['goals_done'], $state['goals_pending']);

            if ($state !== $town->state) {
                $town->update(['state' => (object) $state]);
            }
        });
    }
};
