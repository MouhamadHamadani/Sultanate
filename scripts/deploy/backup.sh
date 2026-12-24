#!/usr/bin/env bash
# A dump of the database, kept for 14 days. cron runs it as root each night.
set -euo pipefail
dir=/var/backups/sultanate
owner=$(stat -c %U /var/www/sultanate)
file="$dir/sultanate-$(date +%F).sql.gz"

install -d -m 750 -g "$(id -gn "$owner")" "$dir"
umask 027
mysqldump --single-transaction --no-tablespaces sultanate | gzip > "$file.part"
mv "$file.part" "$file"
chgrp "$(id -gn "$owner")" "$file"
find "$dir" -name 'sultanate-*.sql.gz' -mtime +13 -delete
