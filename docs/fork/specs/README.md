# Specs

The larger changes to Sol, each with its goal, decisions and acceptance criteria. All of these are built. A
spec is a record of what was decided and why: what it says about the code, file names and line numbers
included, is from when it was written. How Sol works now is in [`analysis.md`](../analysis.md).

| # | Spec | Status | Main files |
|---|------|--------|------------|
| 0 | [End-to-end test suite](00-e2e-test-suite.md) | done (2026-12-21), made smaller (2026-12-28) | `e2e/`, `src/testing/`, `macos/sol-macOS/Testing/` |
| 1 | [Calculator separators](01-calculator-separators.md) | done (PR #6) | `ui.store.helpers.ts`, `lib/calculator.ts` |
| 2 | [Copy only the result](02-copy-only-the-result.md) | done (2026-12-21) | `ui.store.helpers.ts` |
| 3 | [No-results state](03-no-results-state.md) | done (2026-12-21) | `ui.store.tsx`, `search.widget.tsx`, `lib/searchEngines.ts` |
| 4 | [Frecency and fuzzy ranking](04-frecency-fuzzy-ranking.md) | done (2026-12-22) | `lib/searchRanking.ts`, `ui.store.tsx` |
| 5 | [Slack-style emoji in the search bar](05-emoji-shortcodes.md) | done (2026-12-22) | `lib/emojiSearch.ts`, `lib/slackShortcodes.ts`, `emoji.store.tsx` |
| 6 | [A leaner Sol](06-lean.md) | done (PR #2) | mostly deletions; `lib/removedCommands.ts` |

Decisions were made on 2026-12-19 unless a spec says otherwise.

## A new spec

For a larger feature, write a spec first: goal, decisions, wanted behaviour, acceptance criteria, what is out
of scope. Its PR sets the **Status** to `done (PR #n)` here and in the spec. The rules for tests are in
[`CLAUDE.md`](../../../CLAUDE.md) → *Tests*; besides those:

1. **Write the acceptance criteria as tests first.** They are red until the spec works, and each must have
   failed once without the change.
2. **Update the tests of what the spec changes on purpose:** those named "Today: …" pin behaviour that isn't
   wanted.
3. **Add a sabotage patch** for the new behaviour in `e2e/sabotage/`, and check that it turns the suite red:
   `./scripts/sabotage.sh <name>` ([`testing.md`](../testing.md)).
