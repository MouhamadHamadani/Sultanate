<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasOne;

class Tile extends Model
{
    public $timestamps = false;

    protected $fillable = ['town_id', 'x', 'y', 'type', 'connected_to_water', 'connected_to_road', 'decay', 'size', 'level'];

    protected function casts(): array
    {
        return [
            'connected_to_water' => 'boolean',
            'connected_to_road' => 'boolean',
        ];
    }

    public function town(): BelongsTo
    {
        return $this->belongsTo(Town::class);
    }

    public function building(): HasOne
    {
        return $this->hasOne(Building::class);
    }
}
