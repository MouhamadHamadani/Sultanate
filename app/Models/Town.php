<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasManyThrough;

class Town extends Model
{
    protected $fillable = [
        'user_id', 'name', 'era', 'grid_w', 'grid_h',
        'treasury', 'population', 'peak_population', 'order_level', 'tick_count',
        'last_saved_at', 'save_version',
    ];

    /** Mirrors the column defaults so a freshly made town is never null here. */
    protected $attributes = [
        'save_version' => 0,
        'peak_population' => 0,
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

    protected function casts(): array
    {
        return [
            'last_saved_at' => 'datetime',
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

    /**
     * Blank grid for a brand-new town.
     *
     * @param int|null $w defaults to the medium preset (== the old fixed
     *                     grid) so every existing caller that doesn't pass a
     *                     size keeps founding the same town it always did.
     */
    public static function startFor(User $user, string $name, ?int $w = null, ?int $h = null): self
    {
        $town = $user->towns()->create([
            'name' => $name,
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
