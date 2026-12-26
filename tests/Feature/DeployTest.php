<?php

namespace Tests\Feature;

use App\Models\User;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use RuntimeException;
use Tests\TestCase;

class DeployTest extends TestCase
{
    use RefreshDatabase;

    public function test_the_seeder_refuses_to_run_in_production(): void
    {
        $this->app->detectEnvironment(fn () => 'production');

        try {
            (new DatabaseSeeder)->run();
            $this->fail('the seeder ran');
        } catch (RuntimeException) {
            $this->assertSame(0, User::count());
        }
    }

    // The scripts run only on a server, so what is pinned here is their order
    // and the settings they ship.

    private function script(string $name): string
    {
        return str_replace("\r", '', file_get_contents(base_path("scripts/deploy/{$name}")));
    }

    private function assertInOrder(string $text, string ...$parts): void
    {
        $at = 0;
        foreach ($parts as $part) {
            $found = strpos($text, $part, $at);
            $this->assertNotFalse($found, "'{$part}' is missing or out of order");
            $at = $found + strlen($part);
        }
    }

    public function test_an_update_can_run_again_and_migrates_safely(): void
    {
        $this->assertInOrder(
            $this->script('update.sh'),
            // The web server's folders first, or "art down" fails on a rerun.
            'sudo chown -R www-data:www-data storage bootstrap/cache',
            'art down',
            // A rollback is a detached HEAD, which cannot be pulled.
            'git symbolic-ref -q HEAD',
            'composer install',
            // The last release's cached config must not reach the migrations.
            'sudo rm -f bootstrap/cache/*.php',
            'sudo bash scripts/deploy/backup.sh',
            'art migrate --force',
        );
        $this->assertStringContainsString('date +%F-%H%M%S', $this->script('backup.sh'));
    }

    public function test_backups_are_scheduled_before_the_step_that_can_fail(): void
    {
        $this->assertInOrder($this->script('setup.sh'), '/etc/cron.d/sultanate-backup', 'sudo certbot');
    }

    public function test_production_can_send_mail_and_keeps_a_paused_game_signed_in(): void
    {
        $this->assertStringContainsString('s|^MAIL_FROM_ADDRESS=.*|MAIL_FROM_ADDRESS=no-reply@$DOMAIN|', $this->script('setup.sh'));
        $this->assertMatchesRegularExpression('/^SESSION_LIFETIME=10080$/m', $this->script('.env.production.example'));
    }
}
