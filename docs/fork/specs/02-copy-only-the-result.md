# 2. Copy only the result

**Status:** done (2026-12-21, pushed to `main` without a PR). Flight results went with
[spec 6](06-lean.md).

## Goal

Pressing Enter on a calculation copies just the answer, ready to paste. Today `2+2` copies
`4 (2+2)`.

## Before this spec

- Enter on the temporary-result row (`src/stores/keystroke.store.ts:364-375`) copies
  `formatTemporaryResultForClipboard(...)` (`src/stores/ui.store.helpers.ts:500`), shows a
  "Copied to clipboard" toast and hides Sol.
- That function adds the query in brackets for text results (`value (secondary)`) and copies
  `left = right | footer` for conversions.
- The calculator result is created with the query as `secondary`
  (`ui.store.tsx:790-793`); the IP result has `secondary: "IP"`.

## Decisions

1. **Calculations copy only the number**, exactly as displayed (spec 1 decides the style):
   `2+2` → `4`, `1,5 + 1` → `2,5`.
2. **Conversions copy the converted value with its unit**: `1 m to ft` → `3.28 ft`;
   timezones copy the target time with its label: `15:00 CET to JST` → `Fri 19 Dec 23:00 JST`
   (whatever the row shows on the right, value then label).
3. Other text results copy only their value (`ip` → `192.168.1.10`).
4. Flight results keep today's multi-line summary (not asked to change).
5. The row keeps showing the query or labels as context; only the copied text changes.

## Acceptance criteria

- Enter on `2+2` puts exactly `4` on the clipboard (no spaces, brackets or newline).
- Enter on `1 m to ft` puts `3.28 ft` on the clipboard.
- Enter on a timezone conversion puts `<right value> <right label>` on the clipboard.
- Enter on `ip` puts only the address on the clipboard.
- Toast and hide behaviour unchanged.
- Unit tests for `formatTemporaryResultForClipboard` covering each kind, run with `bun test`.

## Out of scope

Pasting into the frontmost app instead of copying.
