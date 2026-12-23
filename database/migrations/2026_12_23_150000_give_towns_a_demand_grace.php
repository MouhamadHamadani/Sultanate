<?php

use App\Models\Town;
use App\Support\TownState;
use Illuminate\Database\Migrations\Migration;

/**
 * Towns founded before residents' demands are not slowed by them for
 * config('sultanate.demand_grace_days') more days, counted from the day each is
 * on. A town founded afterwards has no `demands_from`: they apply at once.
 */
return new class extends Migration
{
    public function up(): void
    {
        $days = config('sultanate.demand_grace_days');

        Town::query()->eachById(function (Town $town) use ($days) {
            $state = $town->state;

            // Every other key is kept, and so is the version: adding a key
            // changes no stored shape. Only a state that was not one gets this
            // version.
            $town->update([
                'state' => (object) ((is_array($state) ? $state : []) + ['demands_from' => $town->tick_count + $days]),
            ] + (is_array($state) ? [] : ['state_version' => TownState::VERSION]));
        });
    }

    public function down(): void
    {
        Town::query()->eachById(function (Town $town) {
            $state = $town->state;
            unset($state['demands_from']);

            if ($state !== $town->state) {
                $town->update(['state' => (object) $state]);
            }
        });
    }
};
