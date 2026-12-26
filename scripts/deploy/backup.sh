#!/usr/bin/env bash
# A dump of the database, kept for 14 days. cron runs it as root each night, and
# update.sh before it migrates.
set -euo pipefail
dir=/var/backups/sultanate
owner=$(stat -c %U /var/www/sultanate)
# The time is in the name, so a second dump never overwrites a good one.
file="$dir/sultanate-$(date +%F-%H%M%S).sql.gz"

install -d -m 750 -g "$(id -gn "$owner")" "$dir"
umask 027
mysqldump --single-transaction --no-tablespaces sultanate | gzip > "$file.part"
mv "$file.part" "$file"
chgrp "$(id -gn "$owner")" "$file"
find "$dir" -name 'sultanate-*.sql.gz' -mtime +13 -delete
