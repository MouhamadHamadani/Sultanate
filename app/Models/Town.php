<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasManyThrough;
use Illuminate\Support\Collection;

class Town extends Model
{
    protected $fillable = [
        'user_id', 'name', 'era', 'mode', 'grid_w', 'grid_h',
        'treasury', 'population', 'peak_population', 'order_level', 'tick_count',
        'last_saved_at', 'fallen_at', 'save_version', 'state', 'state_version',
    ];

    /** Mirrors the column defaults so a freshly made town is never null here. */
    protected $attributes = [
        'save_version' => 0,
        'peak_population' => 0,
        'mode' => 'survival',
        'state' => '{}',
        'state_version' => 1,
    ];

    /**
     * A town with nobody left in it has fallen. It keeps its record on the
     * size board but drops off the survival board — otherwise the best way to
     * top "longest surviving" would be to abandon a town and leave it running.
     */
    public function scopeStanding($query)
    {
        return $query->where('population', '>', 0);
    }

    /**
     * Towns eligible for the leaderboards: those whose mode is configured as
     * ranked. Reads the flag from config rather than naming a mode, so adding
     * a mode never means touching this.
     */
    public function scopeRanked(Builder $query): Builder
    {
        $ranked = collect(config('sultanate.modes'))
            ->filter(fn ($mode) => $mode['ranked'] ?? false)
            ->keys()
            ->all();

        return $query->whereIn('mode', $ranked);
    }

    protected function casts(): array
    {
        return [
            'last_saved_at' => 'datetime',
            'fallen_at' => 'datetime',
            'state' => 'array',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function tiles(): HasMany
    {
        return $this->hasMany(Tile::class);
    }

    public function buildings(): HasManyThrough
    {
        return $this->hasManyThrough(Building::class, Tile::class);
    }

    /** The non-empty tiles as stored, keyed "x:y", in the shape the client posts them. */
    public function layout(): Collection
    {
        return $this->tiles()->where('type', '!=', 'empty')
            ->with('building:id,tile_id,building_type')
            ->get(['id', 'x', 'y', 'type', 'connected_to_water', 'connected_to_road', 'decay', 'size', 'level'])
            ->mapWithKeys(fn (Tile $t) => [$t->x.':'.$t->y => $t->only(
                ['x', 'y', 'type', 'connected_to_water', 'connected_to_road', 'decay', 'size', 'level'],
            ) + ['building' => $t->building?->building_type]]);
    }

    /**
     * Blank grid for a brand-new town.
     *
     * @param int|null $w defaults to the medium preset (== the old fixed
     *                     grid) so every existing caller that doesn't pass a
     *                     size keeps founding the same town it always did.
     * @param string|null $mode a key of config('sultanate.modes'); null takes
     *                          config('sultanate.default_mode'), so callers
     *                          that predate modes found survival towns.
     */
    public static function startFor(User $user, string $name, ?int $w = null, ?int $h = null, ?string $mode = null): self
    {
        $town = $user->towns()->create([
            'name' => $name,
            'mode' => $mode ?? config('sultanate.default_mode'),
            'grid_w' => $w ?? config('sultanate.grid.w'),
            'grid_h' => $h ?? config('sultanate.grid.h'),
            'treasury' => config('sultanate.starting_treasury'),
        ]);

        $rows = [];
        for ($y = 0; $y < $town->grid_h; $y++) {
            for ($x = 0; $x < $town->grid_w; $x++) {
                $rows[] = ['town_id' => $town->id, 'x' => $x, 'y' => $y];
            }
        }
        Tile::insert($rows);

        return $town;
    }
}
