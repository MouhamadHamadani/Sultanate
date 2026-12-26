#!/usr/bin/env bash
# Sets up a fresh Ubuntu 24.04 server for Sultanate. See docs/deploy.md.
# Run once, as your own user (not root), from a clone in /var/www/sultanate:
#   DOMAIN=play.example.com EMAIL=you@example.com bash scripts/deploy/setup.sh
# Running it accepts the Let's Encrypt terms for the certificate.
set -euo pipefail

: "${DOMAIN:?set DOMAIN to the name the game will answer on}"
: "${EMAIL:?set EMAIL, where Let\'s Encrypt writes about the certificate}"
APP=/var/www/sultanate
cd "$APP"

# A small server runs out of memory while building without swap.
if ! swapon --show | grep -q .; then
    sudo fallocate -l 2G /swapfile
    sudo chmod 600 /swapfile
    sudo mkswap /swapfile
    sudo swapon /swapfile
    echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

sudo apt-get update
sudo apt-get install -y apache2 mysql-server php libapache2-mod-php php-mysql php-mbstring \
    php-xml php-curl php-zip php-bcmath composer git unzip certbot python3-certbot-apache ufw
# Ubuntu's own Node is too old for Vite.
sudo snap install node --classic --channel=24

if [ ! -f .env ]; then
    password=$(openssl rand -hex 24)
    sudo mysql <<SQL
CREATE DATABASE IF NOT EXISTS sultanate CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'sultanate'@'localhost';
ALTER USER 'sultanate'@'localhost' IDENTIFIED BY '$password';
GRANT ALL PRIVILEGES ON sultanate.* TO 'sultanate'@'localhost';
SQL
    install -m 600 scripts/deploy/.env.production.example .env
    sed -i "s|^APP_URL=.*|APP_URL=https://$DOMAIN|; s|^DB_PASSWORD=.*|DB_PASSWORD=$password|; s|^APP_KEY=.*|APP_KEY=base64:$(openssl rand -base64 32)|" .env
    sed -i "s|^MAIL_FROM_ADDRESS=.*|MAIL_FROM_ADDRESS=no-reply@$DOMAIN|" .env
    sudo chown "$USER":www-data .env
    chmod 640 .env
fi

sudo tee /etc/apache2/sites-available/sultanate.conf >/dev/null <<CONF
<VirtualHost *:80>
    ServerName $DOMAIN
    DocumentRoot $APP/public
    <Directory $APP/public>
        AllowOverride All
        Require all granted
    </Directory>
    ErrorLog \${APACHE_LOG_DIR}/sultanate-error.log
    CustomLog \${APACHE_LOG_DIR}/sultanate-access.log combined
</VirtualHost>
CONF
sudo a2enmod rewrite
sudo a2dissite 000-default
sudo a2ensite sultanate
sudo systemctl reload apache2

bash scripts/deploy/update.sh

sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable

# Before the certificate, which fails until DNS points here.
echo "0 3 * * * root bash $APP/scripts/deploy/backup.sh" | sudo tee /etc/cron.d/sultanate-backup >/dev/null

sudo certbot --apache -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --redirect

echo "Done: https://$DOMAIN"
