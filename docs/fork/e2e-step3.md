# Spec 0, step 3: characterization, smoke set, acceptance tests

Done on 2026-12-20 (stacked on step 2's PR #4). Step 3 of
[spec 0](specs/00-e2e-test-suite.md); step 2 is in [`e2e-step2.md`](e2e-step2.md). The
contract is [`e2e/PROTOCOL.md`](../../e2e/PROTOCOL.md), now version 3.

## Result

- **Characterization tests** (`e2e/characterization/`, 63 tests in this step) pin today's behaviour, bugs
  included, for every area in spec 0 § C. A test whose name starts with "Today:" pins
  something a spec or a bug fix is expected to change; that PR updates the test. Tests not
  marked so assert nothing a spec is meant to change: where a spec changes an order or a
  copied text, they use rows whose order holds under the spec too (keyboard navigation), or
  read the copy back instead of writing it out (`calculator.test.ts`).

  The files of these areas now (counts after spec 6, 2026-12-23; later specs added more files):

  | Area | File | Tests |
  |---|---|---|
  | App search and launch | `search.test.ts` | 6 |
  | Keyboard navigation (arrows, Ctrl+N/P, Enter, Esc, history, ⌘1–9) | `search.test.ts` | 10 |
  | Web-search fallback | `search.test.ts` | 5 |
  | Calculator | `calculator.test.ts` | 5 |
  | Unit and timezone conversion | `calculator.test.ts` | 5 |
  | Copying a result | `calculator.test.ts` | 4 |
  | Quick links (create, open, edit, delete) | `quick-links.test.ts` | 7 |
  | Scripts | `scripts.test.ts` | 3 |
  | Emoji picker | `emoji.test.ts` | 5 |
  | Settings, persisted under the config root (`@relaunch`) | `settings.test.ts` | 2 |
  | Translate (replayed network); typing asks the network nothing | `network.test.ts` | 3 |
  | Paste as JSON, pasting into the frontmost app (added by spec 6) | `paste-as-json.test.ts` | 2 |

- **Smoke set:** 11 tests tagged `@smoke` (one or more per core area).
  `bun test e2e -t @smoke` takes about 10 s wall time (9.4–9.8 s measured), launches included:
  bun starts an app only for files that have a smoke test.
- **Acceptance tests** (`e2e/acceptance/spec-0N.test.ts`, one per spec 1–5, 35 tests) from each
  spec's acceptance criteria. They fail for the right reason today (below) and are kept out of
  normal runs by `bunfig.toml`.
- **Protocol 3:** `click` (an element by identifier or exact text, once settled; a text
  field takes the focus instead; while the element is covered it retries for up to a second;
  it refuses native AppKit controls); `settled` runs the app's clipboard check, so clipboard tests
  no longer wait for the 1 s poller; `reset` shows a hidden panel before it waits (a fix,
  below); identifiers `quick-link-name` and `quick-link-link`.
- **Driver:** `click`, `relaunch()` for `@relaunch` tests, and `SOL_E2E_TIMINGS=<file>`, which
  logs each command's round trip for timing tables like the one below.
- The step-2 leftovers: the flight lookup's one-request-per-prefix behaviour is pinned
  (`network.test.ts`); clipboard history is fast; the stale JSDoc, the `beforeEach` limit
  (now 40 s, above reset's own) and the JS idle deadline (100 ms under native's) are fixed.
  `filePicker` is now tested (Settings → Add folder).
  (Spec 6 has since removed the flight lookup, the clipboard history, file search and Add folder,
  with their tests and seams; what this document says about them is history.)

## Writing a test

As in step 2 (`e2e-step2.md` → *Writing a test*), plus:

- Put a test in the file of its area under `e2e/characterization/`; one app runs per file
  (~0.8 s to start), so prefer a new `describe` in an existing file over a new file.
- **Wait for what you act on.** After opening a screen, wait for an element of it
  (`expectElement`, `waitForText`) and, before typing into a field that takes the focus by
  itself, `settled()`. `click` settles first on its own, so a button's handler sees what was
  typed just before.
- `click("quick-link-link")` focuses a field by identifier; `click({ text: "Create" })`
  clicks the first visible element with that exact text (a button, a dropdown option).
- Read lists through identifiers (`search-row-<n>`), not tree order: recycled rows can come
  in any order in the tree.
- Don't write out what a spec will change: read a copy back with `clipboard()`, and pick
  rows whose order the specs keep (spec 4 sorts never-opened prefix matches alphabetically).
- A query that should give "nothing": `expect(await sol().textsOf(id) ?? []).not.toContain(x)`
  after `settled()`; never wait for an absence.
- Tag a test `@smoke` in its name when it guards a core flow and runs in well under a second.
  Tag `@relaunch` when it restarts the app (`sol().relaunch()`, same config root), and give
  it its own time limit.
- `bun test e2e/characterization/<file>` while working; `bun test e2e` before a commit;
  `./scripts/check.sh` before a PR, which burns new and changed tests in until they are proven
  stable ([`e2e-step5.md`](e2e-step5.md) → *Proving a test stable*).

## Acceptance tests

Gone since 2026-12-28: all five specs are built, and the characterization and unit tests cover what
these files did. What follows is history.

`e2e/acceptance/spec-0N.test.ts` hold each spec's acceptance criteria as tests. Until a spec
is built its file fails by design, so the root `bunfig.toml` lists it under
`[test] pathIgnorePatterns`: `bun test e2e` and the burn-in skip it, and a broken acceptance
test can't hide inside a passing run (no `test.failing`, no skips in the files).

- Run them: `bun test e2e/acceptance --path-ignore-patterns=` (the empty value lifts the
  ignore list), or one spec: `bun test e2e/acceptance/spec-03.test.ts --path-ignore-patterns=`.
- **A spec's PR** removes its line from `bunfig.toml` and makes the file pass; from then on it
  runs with everything else. It doesn't edit the test file (spec 0's guard-rails; step 4's
  check must allow that one `bunfig.toml` change).
- Some criteria hold already; those tests pass today and guard against a regression (listed
  below).

The failures at step 3 (2026-12-20), all for the missing feature. All five specs are built since
(2026-12-21 and 22), so their tests pass now:

| Spec | Fails | Passes today | Why the failures are the right ones |
|---|---|---|---|
| 1 | 7 of 14 | 1.234,5; 1,5 × 2; 1,5 + 1; 1.5 + 1; 0,125 × 8; max(1, 2); the timezone | `1,234.5 + 1` and `1.000.000 / 4` show no result; `1.000 * 3` shows `3`; `2,500 / 2` shows `1,25`; `1.000 + 2,5` shows `3,5`; `1,5 m to ft` reads 15 m (`49.2126`); `1.5 m to ft` shows `4.92126`, not `4.92` |
| 2 | 4 of 4 | | The clipboard gets `4 (2+2)`, `1 m = 3.28084 ft`, `Sat 19 Dec 15:00 CET = Sat 19 Dec 23:00 JST`, `192.0.2.1 (IP)` |
| 3 | 4 of 4 | | No row at all for `qwxzv` (the list shows `[ ]`), so no "Search … for" row to find |
| 4 | 4 of 6 | `nc`; the exact match `Calculator` | `cal` lists Calculator first; `ncal` lists nothing; `calnedar` finds Calendar and Notion Calendar; the item opened once yesterday ranks first |
| 5 | 7 of 7 | | `:thu`, `:+1`, `:joy`, `:tada:`, `:ok`, `:wave` give no rows in the search bar (no emoji mode) |

Notes:

- Spec 2's `1 m to ft` → `3.28 ft` assumes spec 1's two-decimal display; build spec 1 first.
- Spec 3's "the row's icon follows the engine" isn't an acceptance test. `web-search-row.test.ts`
  covers it since spec 3 as far as the tree shows it: the 🔍 of every engine but Google, whose logo is an image.
  Spec 4's "typing stays instant with ~500 items" isn't an e2e test.
- Spec 4's usage data is today's `state.json` format (`frequencies`, `selectionTimestamps`),
  which the spec migrates, or openings made through the UI with the clock moved. Its unit tests
  (`src/lib/searchRanking.test.js`) hold the order rules in detail.
- Spec 5's `:ok` no longer asserts that row 0 is 👌 or 👍: by the spec's own order 🆗 comes first,
  whose exact shortcode is `ok`. Its unit tests (`src/lib/emojiSearch.test.js`) type every shortcode.
- A missing row waits the full 2 s, so the acceptance run takes about 35 s while it fails.

## Timings (20× burn-in, 95 tests, Apple Silicon, 10 cores)

The final burn-in: `bun test e2e --rerun-each 20`, 1900 tests (95 × 20: 63 characterization,
25 protocol, 7 in `launch` and `spike`), **1900 of 1900 passed**, 614 s, about 31 s per full
run with 14 app launches, and no new crash report. Per-test times are from bun's JUnit
report, command round trips from `SOL_E2E_TIMINGS` over the same run.

| | median | max |
|---|---|---|
| Per test, all 95 | 161 ms | 1.49 s |
| Per test, characterization (63) | 184 ms | 1.49 s |
| Per test, protocol (25) | 132 ms | 0.39 s |
| Per test, `@smoke` (11) | 231 ms | 0.83 s |
| `reset` | 72 ms | 184 ms |
| `settled` | 16 ms | 111 ms |
| `click` (settle included) | 7 ms | 16 ms |
| Full suite (`bun test e2e`) | ~31 s | |
| `@smoke` set (`bun test e2e -t @smoke`) | 9.6–9.9 s | |

The slowest tests: the `@relaunch` test (1.5 s median: quit and relaunch), and the three
window-manager tests (since removed, spec 6; 0.6–0.9 s: they run 5–7 commands each).

Earlier burn-ins: 1920 of 1920 (round 1); 949 of 950 (the covered Add folder button, fixed
with `click`'s retry); and two runs hit by the React Native crash below (1892 of 1900, and
one stopped early), before the fix. The one
failure seen in the first round's 3× timing run (output not kept) was most likely the reset
indexing race, fixed since.

### The app crashes

Twelve crash reports of `sol-e2e` came from the runs before the final burn-in, none from it.
Two kinds:

- **At quit (ten, ours, fixed).** `E2EProcess.exit()` called `exit()`, which runs C++ static
  destructors on the main thread while React Native's JavaScript thread is still applying
  an Animated frame (`UIManager::setNativeProps_DEPRECATED` → `ShadowNode::clone`), which
  then calls into a destroyed component descriptor (`__cxa_pure_virtual`). No test failed,
  but each left a crash report. It now calls `_exit()` after flushing stdio; the final
  burn-ins since (280 quits each) left no crash report at quit.
- **During a test (two, a React Native race; fixed in the fork).** The main thread lays the surface out
  (`RCTSurfaceHostingView layoutSubviews` → `RCTFabricSurface setMinimumSize` →
  `ShadowTree::commit` → `YogaLayoutableShadowNode::cloneChildInPlace` →
  `ShadowNode::clone`) and copies the view's `family.nativeProps_DEPRECATED`, while the
  JavaScript thread replaces it in `UIManager::setNativeProps_DEPRECATED`. React Native
  0.81 writes that field with no lock (`UIManager.cpp` 429–442, outside `ShadowTree::commit`;
  `ShadowNodeFamily.h` 118, a `mutable unique_ptr`), and `ShadowNode::clone`
  (`ShadowNode.cpp` 143–149) reads it from whichever thread commits. The second
  report catches both threads in the act: main in `folly::dynamic`'s copy constructor under
  `ShadowNode::clone`, JavaScript in `setNativeProps_DEPRECATED` parsing a border colour
  of a `View`. The earlier one aborted in `RawPropsParser::preparse` on the same path.
  In Sol the only caller is `LoadingBar` (`components/LoadingBar.tsx`): an `Animated.timing`
  of `borderColor` with `useNativeDriver: false`, which under Fabric calls
  `setNativeProps` every frame for 500 ms whenever the bar mounts or `isLoading` /
  `isIndexing` changes; the layout comes from the panel resizing to its content. Nothing in
  the test seams lays views out or calls into React Native off the main thread (`click`,
  `tree`, `key`, `type`: the bridge handles every command on the main queue; only
  `screenshot` draws). Real Sol takes the same
  path on every panel open and widget switch, so it can crash the same way; the suite just
  opens the panel thousands of times. About 1 crash in 2,000–3,000 tests.

  **Fixed** with a `// Fork:` change in `LoadingBar.tsx`: `useNativeDriver: true`. On the
  native driver JS sends the animation to native once, and each frame is applied on the main
  thread (`RCTPropsAnimatedNode updateView` → `RCTSurfacePresenter
  synchronouslyUpdateViewOnUIThread` → `RCTMountingManager`, which asserts the main queue
  and updates the component view's props), never through `setNativeProps_DEPRECATED`; at the
  end JS only schedules a normal React update (`createAnimatedPropsHook.js`, "Check 2").
  `borderColor` is on the native driver's allowlist (`NativeAnimatedAllowlist.js`) and
  `RCTInterpolationAnimatedNode` interpolates colours, so the colours (grey to the accent
  colour) and the 500 ms are unchanged. The e2e screenshot doesn't capture view borders, so
  the look was checked against the source, not by eye. Nothing else in `src/` animates on the
  JS driver or calls `setNativeProps` (the only other animation, `Fade`, already uses the
  native driver; Reanimated is installed but unused). After the fix the burn-in passed 1900
  of 1900 with no crash report.

## Decisions and deviations

- **Acceptance tests out of normal runs through `bunfig.toml`,** not `test.failing` or a tag:
  a broken test can't pass silently, the files stay untouched until their spec, and a spec's
  PR turns its tests on with a one-line change.
- **Reset fix:** `reset` showed a hidden panel after writing the fixture. Showing makes JS
  reload the apps and save its config, which could land after the fixture was written and
  overwrite it with the previous test's settings (1 run in 4 of the search file). It now
  shows the panel before it waits for the previous test's work.
- **`click` settles first.** Without that, a click right after typing ran the button's
  handler before React re-rendered with the typed text (the quick-link form saved the old
  name).
- **`click` focuses text fields** with `makeFirstResponder` instead of a synthetic mouse
  click: AppKit's mouse tracking inside a field froze the reply. For the same reason it
  refuses other native controls (`NSControl`: buttons, switches, sliders, pop-up menus).
  React Native views (`Pressable`, `Touchable…`), which every tested screen uses, are fine;
  React Native macOS's `Switch` is an `NSSwitch` and is refused. A test for that refusal
  needs a switch with an identifier, which no screen has without one more hook in an
  upstream file, so only the "no such element" error is tested.
- **`click` hit-tests and retries while covered.** It checks that the element's centre would
  get the click; while something else would (a view still moving after the commit), it
  settles and retries, for up to a second. The retry came from a 10× run: 1 test in 950
  (Settings → Add folder) failed because an `RCTViewComponentView` covered the button. With
  the retry, `settings.test.ts` passed 60 runs in a row (180 tests); no click failed since.
- **Reset waits for the file index.** `indexPaths` hops through a global queue before it
  queues the work on the index's serial queue, so reset now awaits it before the sync
  `hasIndexedContent()` that waits for that queue. Before, reset could return with an empty
  index: the likely cause of the one unexplained failure in the first round (below).
- **What `reset` and `settled` don't wait for:** JS's idle check counts pending HTTP requests
  only, not native promises (`getApplications`, `searchFilesIndexed`, `indexPaths`). Tests
  therefore wait for what those produce (a row, a text), never for an absence; reset awaits
  the ones it starts itself.
- **Seams reviewed** (`click`, the `settled` clipboard check): `click` sends `NSEvent`s to
  the panel only (no CGEvent, so no Accessibility or Input Monitoring prompt); the panel
  stays non-key and the app inactive (`protocol.test.ts` checks it). Modal panels a click
  can open are already recorded (`filePicker`, `alert`). Native controls, whose mouse
  tracking would block, are refused with an error. Neither
  seam talks to the network or Metro. The clipboard check reads the app's private pasteboard
  only.
- Upstream files got four `// Fork:` changes: `ClipboardHelper` (exposes its check),
  `Input.tsx` (passes `testID` on), `createItem.widget.tsx` (two `testID`s) and
  `LoadingBar.tsx` (the native driver: the crash fix above).
- The flight test reads unrecorded requests as test errors, the only way the protocol shows
  requests; a recorded response would hide them.
- The machine's time zone doesn't matter: the driver launches with `TZ=Europe/Amsterdam`,
  and the conversion tests name both zones anyway.

## Bugs found (pinned, not fixed)

| Bug | Where | Pinned by |
|---|---|---|
| Tab in the Create Quick Link form doesn't move to the Link field: `Input` doesn't forward its ref, so `textInputRef.current` is null. | `createItem.widget.tsx`, `components/Input.tsx` | quick-links "Today: Tab…" |
| ⇧⌫ deletes a quick link without asking, and the key also deletes a query character. | `keystroke.store.ts` (key 51) | quick-links "Today: ⇧⌫…" |
| Clipboard ⇧⌫ on a filtered list deletes the unfiltered list's item at that index (the newest copy), and a query character. | `keystroke.store.ts` → `clipboard.deleteItem(selectedIndex)` | clipboard "Today: ⇧⌫…" |
| Down is bounded by all matches, disabled items included, so the selection can pass the last row; Enter then does nothing (analysis § 8.10). | `keystroke.store.ts` | search "Today: with a disabled item…" |
| ⌘1–⌘9 do nothing: native swallows them and the JS handling is commented out. | `HotKeyManager.swift`, `keystroke.store.ts` | search "Today: ⌘1–⌘9…" |
| Scripts added or edited while Sol runs are never picked up: the folder watcher's host object isn't kept, so it is garbage-collected and its FSEvents stream stops. Keeping a reference (tried, not committed) made a new script appear within a second. Likely in every build, not only E2E. | `scripts.store.tsx` (`createFolderWatcher`) | not pinned: an absence needs a wait. A fix comes with a test that waits for the new script's row. |
| Sol could crash (SIGABRT) when the panel laid out while `LoadingBar` animated: a data race in React Native 0.81's `setNativeProps_DEPRECATED` (above). **Fixed in the fork** (`LoadingBar` on the native driver); the race itself stays in React Native for any future JS-driven animation. | `components/LoadingBar.tsx`; React Native `UIManager.cpp` | the burn-in (a race, not a single test) |
| Number formats (spec 1), copied text (spec 2), `[ ]` for no results (spec 3), ranking and typo matches (spec 4): known, specced. **All four are built** (2026-12-22). | | the specs' acceptance tests |

Smaller oddities, pinned as they are: `10 usd to eur` falls through to a search; ⇧Enter in file
search reveals the folder but keeps Sol open, unlike Enter; copying a translation shows no
toast, unlike copying a result; the clipboard history shows `[ ]` when empty.

## Still open

For step 4:

- The coverage map and `test-affected.sh`. Its acceptance guard must let a spec's PR remove its
  line from `bunfig.toml`.
- A test for the scripts folder watcher once the bug is fixed (it then waits for a row).
- Native coverage: the E2E app exits with `_exit`, which skips `atexit` handlers, so the LLVM
  profile runtime never writes its `.profraw` at exit. Collect Swift coverage through the
  protocol (`__llvm_profile_write_file`), as spec 0 § D plans; the default at-exit dump would
  give empty coverage without an error.
- React Native's `setNativeProps_DEPRECATED` race is still there: an animation on the JS
  driver (or a `setNativeProps` call) on a view that lays out while the panel resizes would
  bring the crash back. Keep animations on the native driver; drop this note when a React
  Native upgrade locks `nativeProps_DEPRECATED`.

Later:

- Random test order (spec 0's "20 consecutive full runs in random order") and the other
  anti-flake gates: step 5.
- `reload` and `restart` are recorded but still untested: no UI path reaches them.
