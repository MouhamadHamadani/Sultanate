<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * Writes what broke in a player's browser to the server log. Nothing is
 * validated into a refusal: odd values are dropped and long ones trimmed.
 */
class ClientErrorController extends Controller
{
    public function __invoke(Request $request): Response
    {
        // One line each: a report cannot write further lines into the log.
        $text = fn (string $key, int $max) => is_string($value = $request->input($key)) ? mb_substr(Str::squish($value), 0, $max) : '';
        $town = $request->input('town');

        Log::error('client error', [
            'user' => $request->user()->id,
            'town' => is_numeric($town) ? (int) $town : 0,
            'message' => $text('message', 500),
            'where' => $text('where', 300),
        ]);

        return response()->noContent();
    }
}
