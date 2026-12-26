# v1 batch 9: tutorial town and launch

2026-12-24. The last batch of v1. Status: **approved by Mouhamad, 2026-12-24.**

## Why

Strangers should be able to open the game, learn it without anyone explaining,
and keep a city that survives a server move.

## Goals

- A new player learns water, road, house, souk, supply and order in a small town,
  then founds their real city.
- The game runs on a public server over HTTPS, is backed up, and says when
  something breaks.
- It works on desktop and on a tablet held sideways.

**Not in this batch:** phone layouts, email verification, account deletion, a
privacy page, new ways to spend late money, turning on `save_validation.enforce`.

## Decided by Mouhamad

- Host on the Google Cloud free trial now, maybe Hetzner later.
- The tutorial is its own small town, not a checklist on the real city.

## My calls (overturn any of them)

- The tutorial can be skipped.
- One standing city per account. A fallen or abandoned one does not count. Extra
  cities people already have are kept.
- Phones wait for v2.
- Money piling up late: left for v2.
- Low tax: warn, do not forbid.
- `save_validation.enforce` stays off at launch.
- One tap builds, as one click does.

## Approaches

**Tutorial.** (A) its own saved town, played by the real game; (B) a checklist on
the real city: less work, but mistakes cost real coins; (C) a browser-only
practice page: loses progress on reload and needs a second boot path.
**A, picked by Mouhamad.**

**Who judges a tutorial step.** The roadmap says "built on the goals engine",
which judges on the server. The tutorial departs from that: it keeps the goals'
config shape and panel, but the **browser** judges the steps from the live grid.
Nothing is paid and the tutorial can be skipped, so there is nothing to protect,
and the server has no copy of the supply rule. Steps tick at once, not at the
next save.

**Hosting.** One Linux VM running Apache, PHP and MySQL. Google's managed
services (Cloud Run, Cloud SQL) were rejected: they make the move to Hetzner a
rewrite of the setup.

## Tutorial town

- A third mode, `tutorial`: no ruin, no fall, not ranked, not offered in the mode
  picker, no regular goals or rewards.
- A 14×14 open grid (no river, no hills, no land to buy), 6,000 coins so a
  mistake cannot strand the player. Lives in `config('sultanate.tutorial')`.
- Build panel: road, house, channel, well, date souk, date grove, watchtower,
  demolish. Small size only.
- Hidden: rank strip, demands, research. The ledger stays.
- No new columns and no new `state` keys. Progress is read from the layout, so a
  demolished building unticks its step.

| # | Step | Done when | Hint |
|---|---|---|---|
| 1 | Lay a road | 3 road tiles | Houses need one beside them. |
| 2 | Dig a well | 1 well | Water starts here. |
| 3 | Lead a channel from it | 3 wet channel tiles | Water only travels along channels. |
| 4 | Build 2 houses with water and road | 2 served houses | A channel on one side, a road on another. |
| 5 | Open a date souk near them | 1 served house in its reach | Houses pay tax only inside a souk's reach. |
| 6 | Supply it from a date grove | 1 fed souk | Join them by road, or the souk collects half. |
| 7 | Build a watchtower | 2 served houses watched | Unwatched houses lower order. |

The goals panel shows all seven, ticked or not, with the first open one's hint,
and a "Skip tutorial" link to the dashboard. When all are ticked a card says the
city is ready: **Found your city** (to the dashboard) or **Keep practising**.

**Dashboard.**
- No city yet: a card above the founding form, "Learn with a practice town",
  with **Start the tutorial**. The form below it is the skip.
- With a city: a small "Play the tutorial" link, and the founding form is
  replaced by one line saying you have a city.
- "Start" opens the tutorial town if there is one, or makes it. It is listed with
  a Tutorial badge and can be abandoned like any town.

## Touch and screens

- A tap places, selects and buys land. Today the game only learns the hovered
  cell from mouse movement, so a tap very likely does nothing.
- Two fingers (pan, zoom) never place anything. A finger may drift further than a
  mouse before a tap counts as a drag.
- Cancel: tap the held tool again (works today).
- Under 1000 px wide the game page shows "Turn your tablet sideways, or use a
  bigger screen" instead of the game.

## Accounts

- Forgot password, with Laravel's reset tokens (the table exists). Email in the
  player's language, sent over SMTP on port 587; the sending account is
  Mouhamad's to create.
- Registration and reset requests are rate-limited like sign-in.

## Error reporting

- Server: a log file per day, kept 14 days. Optionally, errors are also posted to
  a Slack or Discord webhook (Laravel's own channel, set in `.env`).
- Browser: the game page reports script errors and a stopped autosave to
  `POST /api/client-error` (signed-in, throttled, trimmed, at most 5 a page),
  which writes them to the same log. No third-party service.

## Low tax warning

With a city hall, when the town would lose money a day at Low tax, the hall
panel says how much, whether Low is chosen or not. Browser only; no rule change.

## Hosting

- `docs/deploy.md`, a setup script for a fresh Ubuntu VM and an update script:
  Apache, PHP 8.3, MySQL 8 (InnoDB), HTTPS from Let's Encrypt, swap, firewall
  ports 80 and 443.
- A production `.env` template: debug off, secure cookies, daily logs.
- A nightly database dump kept 14 days, a command to copy it to your PC, and the
  restore steps. The same steps move the game to Hetzner.
- The seeder refuses to run in production: it creates `test@example.com` with
  the password `password`.
- The one test that fails on MySQL only is fixed, and the suite is run on MySQL.
- The server starts empty. No dev towns are moved.

**Yours to do:** create the VM, buy a domain, create the email account. I do not
deploy, and the scripts are **untested until run on a real server**; we run them
together when you ask.

**Trial deadline:** when the 90 days or the credit end, Google stops the server
unless the account is upgraded or the game has moved.

## Every new text

English and Arabic, as since batch 6. The Arabic still needs a reader (§11 6a).

## Testing

- PHP: tutorial founding and reopening, one city, no goals or rewards in the
  tutorial, not on the leaderboards, password reset, rate limits, the error
  endpoint, the seeder guard.
- Node: the step judging (`tutorial.js`, pure), the Low tax figure.
- Browser, on a throwaway database: the whole tutorial by clicking, both
  languages; reset email read from the log; touch with simulated touch events.
- **Yours:** a try on a real tablet once it is online.

## Left to the builder

Component and class names, card wording, exact tap tolerance.
