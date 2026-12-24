#!/usr/bin/env bash
# Puts the latest code live. Run as the user who owns /var/www/sultanate.
# If a step fails the site stays in maintenance mode: fix it and run again.
set -euo pipefail
cd "$(dirname "$0")/../.."
# Artisan runs as the web server, so that its files stay writable to the site.
art() { sudo -u www-data php artisan "$@"; }

if [ -f vendor/autoload.php ]; then art down; fi

git pull --ff-only
composer install --no-dev --no-scripts --optimize-autoloader --no-interaction
npm ci --no-audit --no-fund
npm run build

sudo chown -R www-data:www-data storage bootstrap/cache
art package:discover
art migrate --force
art optimize
art up
