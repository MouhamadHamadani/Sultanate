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
        'treasury', 'population', 'order_level', 'tick_count', 'last_saved_at',
    ];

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

    /** Blank grid for a brand-new town. */
    public static function startFor(User $user, string $name): self
    {
        $town = $user->towns()->create([
            'name' => $name,
            'grid_w' => config('sultanate.grid.w'),
            'grid_h' => config('sultanate.grid.h'),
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
