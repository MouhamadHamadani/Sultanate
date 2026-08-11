<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Building extends Model
{
    public $timestamps = false;

    protected $fillable = ['tile_id', 'building_type', 'coverage_radius'];

    public function tile(): BelongsTo
    {
        return $this->belongsTo(Tile::class);
    }
}
