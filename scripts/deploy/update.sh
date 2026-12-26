#!/usr/bin/env bash
# Puts the latest code live. Run as the user who owns /var/www/sultanate.
# If a step fails the site stays in maintenance mode: fix it and run again.
# On a detached HEAD (a rollback) it builds what is checked out and pulls nothing.
set -euo pipefail
cd "$(dirname "$0")/../.."
# Artisan runs as the web server, so that its files stay writable to the site.
art() { sudo -u www-data php artisan "$@"; }

# First, so that a run after a failed first install can still write here.
sudo chown -R www-data:www-data storage bootstrap/cache
if [ -f vendor/autoload.php ]; then art down; fi

if git symbolic-ref -q HEAD >/dev/null; then git pull --ff-only; fi
composer install --no-dev --no-scripts --optimize-autoloader --no-interaction
# The last release's cached config must not reach this one's migrations.
sudo rm -f bootstrap/cache/*.php
npm ci --no-audit --no-fund
npm run build

art package:discover
# A dump of what is about to be migrated, to go back to.
sudo bash scripts/deploy/backup.sh
art migrate --force
art optimize
art up
