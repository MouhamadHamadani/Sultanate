# Putting Sultanate online

One Linux server runs everything: Apache, PHP and MySQL. The same steps work on
Google Cloud now and on Hetzner later.

**The scripts in `scripts/deploy/` have not been run on a real server yet.** Read
what a step prints before going on.

## Before you start

You need three things that only you can create:

1. A server running **Ubuntu 24.04 LTS**.
2. A domain name.
3. An email account that can send over SMTP, for "forgot your password".

## The server (Google Cloud)

- The free trial is $300 for 90 days and cannot be extended. When it ends, the
  server is stopped unless you upgrade the account; stopped resources can be
  recovered for 30 days. Put the end date in your calendar.
- Create a VM with the Ubuntu 24.04 LTS image and tick **Allow HTTP** and
  **Allow HTTPS**. An `e2-micro` in `us-west1`, `us-central1` or `us-east1` is in
  the Always Free tier; check the billing page for what it does not cover.
- Give it a static external IP, and point an `A` record for your domain at it.
  Wait until the name resolves to that address: the certificate needs it.

## First install

The repository is private, so the server needs a read-only deploy key. On the
server:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519 -N ""
cat ~/.ssh/id_ed25519.pub
```

Add that line on GitHub under the repository's **Settings → Deploy keys**, with
write access off. Then:

```bash
sudo install -d -o "$USER" -g www-data /var/www/sultanate
git clone git@github.com:MouhamadHamadani/Sultanate.git /var/www/sultanate
cd /var/www/sultanate
DOMAIN=play.example.com EMAIL=you@example.com bash scripts/deploy/setup.sh
```

The script installs everything, creates the database with a random password,
writes `.env`, builds the game, turns on HTTPS and schedules the nightly backup.
The server starts empty: no accounts and no towns. Do not run `db:seed`; it
refuses in production.

Afterwards save a copy of `/var/www/sultanate/.env` somewhere safe.

## Email

In `.env` set `MAIL_MAILER=smtp`, `MAIL_HOST`, `MAIL_PORT=587`,
`MAIL_USERNAME`, `MAIL_PASSWORD` and `MAIL_FROM_ADDRESS`, then:

```bash
cd /var/www/sultanate && sudo -u www-data php artisan optimize
```

Ask for a password reset for your own account and check that it arrives. Until
this is done, reset links are only written to the log.

## Being told when something breaks

Errors, including those from players' browsers (`client error`), are in
`storage/logs/laravel-*.log`, kept 14 days:

```bash
sudo tail -n 50 /var/www/sultanate/storage/logs/laravel-$(date +%F).log
```

To get them as messages, make a Slack incoming webhook (or a Discord webhook
with `/slack` on the end), set `LOG_SLACK_WEBHOOK_URL` and `LOG_STACK=daily,slack`
in `.env`, and run `php artisan optimize` as above.

## Updating

```bash
cd /var/www/sultanate && bash scripts/deploy/update.sh
```

The site shows a maintenance page while it runs. An open game keeps playing but
its autosave fails until the update is done, then continues.

## Backups

A dump is written to `/var/backups/sultanate/` every night and kept 14 days. It
is on the same server, so copy one to your computer now and then:

```powershell
gcloud compute scp "VM_NAME:/var/backups/sultanate/sultanate-2027-01-01.sql.gz" .
```

To restore one (this replaces what is in the database):

```bash
cd /var/www/sultanate
sudo -u www-data php artisan down
gunzip -c /var/backups/sultanate/sultanate-2027-01-01.sql.gz | sudo mysql sultanate
sudo -u www-data php artisan up
```

## Moving to another server

Run the first install there with the same domain, but before pointing DNS at it:
copy a fresh dump over and restore it, and put the old `APP_KEY` in `.env`. The
certificate step fails until DNS points at the new server; run
`sudo certbot --apache -d your.domain` after the move.

## To check once it is up

- The page opens on `https://`, and `http://` redirects to it.
- Register, finish the tutorial, found a city, reload: the city is as you left it.
- A password reset email arrives.
- Play on a real tablet held sideways: tap to place, drag to turn, pinch to zoom.
