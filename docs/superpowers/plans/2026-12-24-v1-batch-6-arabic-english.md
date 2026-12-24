# Batch 6: Arabic and English — plan

**Spec:** `docs/superpowers/specs/2026-12-24-v1-batch-6-arabic-english-design.md`

Built in one session, without subagents. Each task is test first where there is
behaviour, and ends with a commit.

## Global constraints

- English output must not change: the existing PHP and node tests stay as they are.
- No new composer or npm dependency. No migration.
- Do not commit `composer.lock` or `package-lock.json` (Mouhamad's).

## Tasks

1. **Language switch.** `app/Http/Middleware/SetLocale.php` (cookie `locale`, `en`
   or `ar`), appended to the web group; `GET /locale/{locale}` sets the cookie and
   goes back; `<html lang dir>` on both layouts. Test: `tests/Feature/LocaleTest.php`.
2. **`resources/js/game/i18n.js`:** `setWords(words)`, `t(key, params)` with
   `:name` placeholders and Arabic plural forms by `params.n`, `num(n)` (0-9
   digits), `ltr(text)` (keeps `−5` whole inside Arabic). Test:
   `tests/js/i18n.test.mjs`, added to `npm test`.
3. **Site pages:** landing, sign in, register, towns, leaderboard, header;
   `lang/ar/validation.php`; the two sign-in errors.
4. **Game screen:** `game.blade.php`; catalog labels translated by
   `App\Support\Words` in the play route and `Goals::view`; boot gets `words`;
   every string in `main.js`, `tick.js`, `progression.js`, `grid.js`, `save.js`.
5. **Mirroring:** physical `left`/`right` classes become `start`/`end`; Arabic
   fonts in `vite.config.js` and `app.css`; no letter spacing in Arabic.
6. **City hall:** `Grid#atLimit(tool)`; its button greys out.
7. **Coverage test:** every `__()`, `trans_choice()`, `t()` key and config label
   is in `lang/ar.json` with the same placeholders.
8. **Verify:** full PHP tests, node tests, build; both languages in a browser on a
   throwaway account and database copy; `REPORT.md` and `CLAUDE.md`.
