# Batch 6: Arabic and English — design

Approved by Mouhamad on 2026-12-24.

## Intent

Every page and the game screen in Arabic and English. Everything built after this
batch comes in both (a rule in the roadmap).

## What the player sees

- A language switch (English / عربي) on every page, remembered.
- Arabic is **Modern Standard Arabic**, mirrored right to left: panels and menus
  swap sides. The 3D map is not flipped, and the speed buttons keep their order,
  as media controls do.
- Digits are 0-9 in both languages.
- Town names and player names stay as typed.
- The city hall's button greys out once a hall stands.

## Approaches

1. **Laravel translations, one Arabic list, shared with the game** (picked).
   `lang/ar.json`, keyed by the English sentence. Blade and PHP use `__()`; the
   list reaches the game in the boot JSON and a small `t()` reads it. English
   needs no file and no key names. No new library.
2. A script translation library for the game: a second list to keep matched.
3. Browser auto-translation: reads badly and cannot translate the game reliably.

## Rules

- Config labels (buildings, sizes, ranks, modes, tax levels, goals) are
  translated on the server, at the point they are sent out. Ids stay English:
  nothing stored or posted changes.
- Arabic counts use the six plural forms, separated by `|`, in the order
  zero, one, two, few, many, other.
- Arabic text gets no letter spacing (it breaks the joined letters).
- The choice is a cookie. No database change.
- A test fails when a text used in the code or config has no Arabic.

## Left out

- Right-to-left support for the unused `welcome.blade.php`.
- Translating server logs, or the technical part of a failed save ("HTTP 500").
