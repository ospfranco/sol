# 4. Frecency ranking and fuzzy matching

**Status:** done (2026-12-22, pushed to `main` without a PR)

## Goal

The main list puts what the user actually uses on top, and finds items by word starts, initials or
letters in order. Today typing `cal` should put **Notion Calendar** first for the maintainer (who opens it
far more than Calendar or Calculator), and it doesn't.

## Before this spec

- `ui.items` (`src/stores/ui.store.tsx:524-588`) searches a MiniSearch index (`ui.store.tsx:102-132`:
  fields name, localizedName, alias, type; prefix + fuzzy/typo matching).
- `compareRankedItems` (`ui.store.tsx:183-218`) sorts by **match tier first**
  (`getSearchMatchTier`, `src/stores/ui.store.helpers.ts:223`: exact, prefix, word prefix,
  substring, fuzzy), and only then by "was ever selected", MiniSearch score, last selection time
  and count. So `Calendar` (name prefix) always beats `Notion Calendar` (word prefix), whatever
  the maintainer uses.
- Usage data in `~/.config/sol/state.json`: `frequencies` (count per item id) and
  `selectionTimestamps` (last selection per item id), written by `recordItemSelection`.
  `hydrate` rescales counts above 100 (`ui.store.tsx:257-270`).

## Decisions

1. **Frecency**, not "last opened wins": a mix of how often and how recently an item was opened,
   so something used daily beats something opened once yesterday.
2. **Matches that count:** word start (`cal` → Notion **Cal**endar), initials (`nc` → **N**otion
   **C**alendar) and letters in order (`ncal` → **N**otion **Cal**endar). Plus, naturally, exact
   and name-prefix matches. **No typo matching** (not chosen): drop MiniSearch's fuzzy
   edit-distance matches.
3. **Everything in the main list** ranks this way: apps, commands, quick links, scripts,
   bookmarks, system settings.

## Wanted behaviour

- Matching is done on `name`, `localizedName` and `alias`, case- and accent-insensitive.
- Two match groups, so a loose letters-in-order match can't push out a real one:
  - **Strong:** exact name, name prefix, start of any word, initials.
  - **Loose:** letters in order anywhere (substrings included).
- Order: strong matches first, then loose. Within each group: **frecency, highest first**; items
  never opened come after the opened ones, ordered exact > prefix > word start > initials
  (strong) or by match compactness (loose), then alphabetically.
- Frecency: keep the timestamps of the last 10 openings per item. Each opening scores by age,
  Firefox-style: 100 within 4 days, 70 within 14 days, 50 within 31 days, 30 within 90 days,
  10 older. Frecency = total openings × (sum of the kept scores ÷ number kept). Exact weights may
  be tuned, but the order rules above may not change.
- **Migration:** existing `frequencies` + `selectionTimestamps` seed the new data (treat the
  count as openings at the last-selection time, capped at 10 kept), so the current favourites
  stay on top right after the update. Old keys can stay readable for a while; never wipe them
  without a migration.
- Opening an item from a global shortcut counts as an opening too. (It didn't before: `onHotKey`
  never called `recordItemSelection`.)

## Acceptance criteria

- With usage data where Notion Calendar was opened 20 times this week and Calendar and
  Calculator rarely: `cal` → Notion Calendar first; `nc` → Notion Calendar first;
  `ncal` → Notion Calendar listed.
- `calnedar` finds nothing by typo (unless a real letters-in-order match exists).
- An item opened once yesterday ranks below one opened every day this month (same group).
- A never-opened exact match (`Calculator` for `calculator`) ranks above never-opened partial
  matches.
- Ranking unit tests with fixed timestamps (inject "now"), run with `bun test`.
- Typing stays instant with ~500 items (no index rebuild per keystroke).

## Notes for the builder

- MiniSearch stores `callback` closures at insert time and goes stale. If you replace MiniSearch with a small custom matcher over
  `items`, that problem goes away; that's allowed.
- Spec 3 adds a no-results row and spec 5 an emoji mode in the same `items` getter: keep your
  ranking in its own function so the merges stay small.
