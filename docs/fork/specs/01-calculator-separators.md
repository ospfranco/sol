# 1. Calculator: any mix of commas and dots

**Status:** done (PR #6). `lib/calculator.ts` has replaced expr-eval since.

## Goal

Calculations work whatever mix of commas and dots the user types, Dutch style (`1.234,5`) or English
style (`1,234.5`), and the result comes back in the style typed.

## Today

- `normalizeCalculatorQuery` (`src/stores/ui.store.helpers.ts:533`) handles `1.234,5` and `1,5`,
  but `1,234.5` becomes `1.234.5` (fails), and `1.000` is read as `1`.
- `formatExpressionResult` (`ui.store.helpers.ts:543`) outputs a comma only when the query has
  `digit,digit`.
- Called from `ui.setQuery` (`src/stores/ui.store.tsx:785-799`).
- Unit conversion has its own number parsing: `parseUnitConversion` (`ui.store.helpers.ts:337`)
  **removes every comma**, so `1,5 m to ft` converts 15 m.

## Decisions

1. **Both separators in one number:** the last one is the decimal separator, the other one is
   the thousands separator. `1.234,5` = `1,234.5` = 1234.5. `1.234.567,8` = 1234567.8.
2. **One kind of separator, used once:**
   - followed by **exactly three digits** → thousands: `1.000` = 1000, `2,500` = 2500,
     `12.345` = 12345.
   - followed by any other number of digits → decimal: `1,5` = 1.5, `1.25` = 1.25,
     `3,14159` = 3.14159.
   - Exception: a leading zero means decimal: `0,125` = `0.125` = 0.125.
   - Exception: so do more than three digits before the separator, which can't be a group of
     thousands: `1234.567` = 1234.567 (decided on 2026-12-21). With more separators such a
     number doesn't add up and gives no result (`1234,567.8`), like `1.2.3`.
   - Exception: so does an exponent after the number: `1.234e3` = 1234 (added while building).
3. **One kind of separator, used more than once** (`1.000.000`, `1,000,000`): thousands.
4. Each number in an expression is read on its own: `1.000 + 2,5` = 1002.5.
5. **Result style: like I typed it.** If the query's decimals use a comma, the result uses a
   comma decimal; if they use a dot, a dot. When the query has no decimal separator (only
   thousands or none), use the comma if a comma appeared as decimal anywhere, otherwise a dot.
   **No thousands separators in the result** (`1.000 * 3` → `3000`).
6. **Unit conversions use the same number rules** (one shared parser), and show their numbers in
   the same style: `1,5 m to ft` converts 1.5 m and shows `4,92 ft`. The converted value has two
   decimals, or four significant digits below 1: `1 ft to m` shows `0.3048`, `1 mm to m` `0.001`
   (decided on 2026-12-21).
7. Function-argument commas must keep working where expr-eval uses them (`max(1, 2)`: a comma
   followed by a space is an argument separator, not a decimal).

## Acceptance criteria

| Query | Shows |
|-------|-------|
| `1,234.5 + 1` | `1235.5` |
| `1.234,5 + 1` | `1235,5` |
| `1,5 * 2` | `3` |
| `1,5 + 1` | `2,5` |
| `1.5 + 1` | `2.5` |
| `1.000 * 3` | `3000` |
| `2,500 / 2` | `1250` |
| `0,125 * 8` | `1` |
| `1.000.000 / 4` | `250000` |
| `1.000 + 2,5` | `1002,5` |
| `max(1, 2)` | `2` |
| `1,5 m to ft` | 1,5 m = `4,92` ft |
| `1.5 m to ft` | 1.5 m = `4.92` ft |

- Timezone conversion (`15:00 CET to JST`, runs before the calculator in `setQuery`) still works.
- Unit tests for every row above next to the existing helper tests (`src/lib/*.test.*` or a new
  `src/stores/ui.store.helpers.test.ts`), run with `bun test`.

## Out of scope

What Enter copies: spec 2. The copied text uses the displayed result, so this spec's style
applies there automatically.
