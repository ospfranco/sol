# Testing Sol

| Tests | Where | Run |
|---|---|---|
| Unit tests, for pure functions and stores | next to the code in `src/` | `bun test src` |
| Native code that needs no app | `tests/native/` | `./scripts/native-tests.sh` |
| e2e: what a user can see, in the real app | `e2e/` | `./scripts/e2e-run.sh` |
| OS smoke: real keys, focus, the system clipboard | `e2e/os/` | GitHub Actions only, **never on your Mac** |
| The test scripts themselves | `e2e/tools/` | `bun test e2e/tools --path-ignore-patterns=` |

`./scripts/check.sh` runs all of these but the OS smoke, with types, lint and a few rules. When native
code changed since `origin/main` (`macos/`, `patches/`, `package.json`, `bun.lock`, `install-local.sh`) it
also builds Release, as `install-local.sh` does; `--native` always does. `--no-build` leaves out the builds
and tests the E2E app that is there; `--no-mac` runs only what needs no Mac.

## Running e2e tests

```sh
./scripts/e2e-build.sh                                     # after every change to the app
./scripts/e2e-run.sh                                       # everything, about 40 s
./scripts/e2e-run.sh e2e/characterization/search.test.ts -t "web-search"
./scripts/e2e-run.sh --seed 1234                           # the order of that run again
./scripts/e2e-run.sh --repeat 20 e2e/settled.test.ts       # is it flaky? names the failing seeds
bun test e2e/characterization/search.test.ts               # quick, in file order; any app
```

You can keep working meanwhile, and several sessions can run tests at once: the app never takes the
focus or your keys, has a clipboard of its own and never touches `~/.config/sol`.

- **Order:** random within a file, from the printed seed. Files run side by side, one per three cores and at
  most four; which ones overlap differs per run, so a seed doesn't repeat that.
- **The app must be built from the sources as they are,** or `e2e-run.sh` refuses to start. It compares
  their content (`scripts/e2e-sources.sh`) with what `e2e-build.sh` noted. `--old-app` runs anyway, and
  `$SOL_E2E_APP` names another app. A plain `bun test` doesn't check.
- **Time limit:** 15 s per test (bun's own 5 s with a plain `bun test`). It guards against a hang; the
  driver's limits (2 s for an expectation, 5 s for a command, 12 s for `show` and `hide`) should fail first.
  At the limit bun kills the app, so the file's next tests fail as well: look at the first one.

## How it works

`e2e-build.sh` builds `sol-e2e.app`: the configuration `E2E` with its own bundle id, the JS bundled in and
a test bridge, a WebSocket server on 127.0.0.1. The driver (`e2e/driver/`) starts the app on a temporary
config folder and talks to the bridge. [`e2e/PROTOCOL.md`](../../e2e/PROTOCOL.md) has every command, launch
knob, effect, fixture file and element id. Tests see Sol only through it, so another implementation of Sol
could pass them unchanged.

- **Keys** go to the app's own key handler, then to the panel, as AppKit would send them.
- **What reaches outside the app is recorded, not done** (an *effect*): opening apps and URLs, scripts,
  pasting, toasts, prompts. Global hotkeys aren't registered; `hotkey` does what pressing one does.
- **What the app reads comes from the fixture** (`e2e/fixtures/`): apps, clock, network answers, home
  folder, permissions. A request without a recorded answer is a *test error*, which fails the test.
- **`reset`** puts the running app back at the fixture before each test, which is much faster than a launch.
- **The bridge is only in the E2E build** (`SOL_E2E`). `src/testing/` is in every bundle but does nothing
  unless native says it is the E2E build. `check.sh` checks this, and that no other code asks for it.

## Writing a test

```ts
import { describe, expect, test } from "bun:test";
import { setupSol } from "../driver";

const sol = setupSol({ clock: "2026-12-19T10:00:00Z" }); // one app for the file, reset before each test

describe("calculator", () => {
	test("Enter copies the result and hides Sol", async () => {
		await sol().type("2+2");
		await sol().expectRow(0, { text: "4" });
		await sol().press("enter");
		await sol().expectEffects([{ kind: "toast" }, { kind: "hide" }]); // in any order
		expect(await sol().clipboard()).toBe("4");
	});
});
```

- Put it in the file of its area in `e2e/characterization/`; a new file costs an app launch (about 1 s).
  "Today: …" marks behaviour that is pinned but not wanted. `@smoke` marks a fast test of a core flow,
  `@relaunch` one that restarts the app, which only tests of what is saved need.
- Import only the driver. Assert on what a user sees: rows, texts, effects, the clipboard.
- See it fail once without your change. For behaviour that matters, add a patch to `e2e/sabotage/`.
- A table of cases belongs in a unit test.

**Waiting**
- Never sleep. `expect…` and `waitFor…` poll for 2 s. `settled()` returns once everything sent before it is
  handled and on screen; after it, `textsOf`, `tree` and `clipboard` can be read directly.
- `settled` doesn't wait for a native promise (the app scan, a script), a network answer, a timer, a file
  watcher, or views that still move. Wait for what those show.
- Don't wait for something to stay away. Wait for what comes instead, or `settled()`, then check.
- Effects come from several threads: a toast can be recorded after the hide that follows it. Expect both.
- After opening a screen, wait for something on it before typing: the field may not have the focus yet.
- The keys of one `type` arrive together. If the app must react in between, send separate commands.
  `type(text, "insert")` enters text at once, without a reaction (a request, say) to each letter.
- Work a test leaves behind that goes wrong later fails the *next* test's `reset`, which says so.

**Reading**
- Read rows by id (`search-row-0`), never by their order in the tree: the list reuses its views.
- `click` refuses native controls such as React Native's `Switch`: their mouse tracking blocks the app.
- The tree has no colours and the screenshot no view borders.
- An expected test error must be taken with `expectErrors`, or the test fails at its end.
- An id made from the time repeats while the fixture's clock stands still.

**Bun**
- `test.each`, `.concurrent` and `.serial` leave no failure artifacts, and `.each` can throw: the preload
  (`e2e/driver/preload.ts`) wraps only plain `test`, `it` and `describe`. `scripts/e2e-rules.sh` refuses
  them, like `.skip` and `.only`. Use a loop.
- `--rerun-each` repeats one order; `--repeat` takes a new seed for each run.

## When a test fails

The output names a folder in `build/e2e-artifacts/<run>/<file>/<test>/` with the error, tree, effects,
clipboard, test errors, window, a screenshot, the app's logs and state, and its last 50 commands with their
answers (`commands.json`: often the best start). A killed app leaves only logs and commands. `reset-failed`
and `launch-failed` are failures outside a test. Runs older than 7 days are deleted.

**A test that fails now and then has a cause; find it.** There are no retries. Run the file with
`--repeat 20`: that catches a test failing 1 time in 7 with 95% certainty, rarer ones need more runs. Load
from other programs often doesn't bring a race back, since what matters is *which* thread is busy. These
knobs make it certain, through `setupSol(fixture, { env })`:

| Knob | Makes |
|---|---|
| `SOL_E2E_BUSY_AFTER_INPUT_MS` | the main thread busy after each input: typed text reaches JS late |
| `SOL_E2E_BUSY_LOGIC_AFTER_INPUT_MS` | the JS thread busy: everything waits in its queue |
| `SOL_E2E_INPUT_AT_ONCE` | input act when it arrives, as a user's does: for races in Sol itself |

A test of a race passes for nothing when the race isn't there. Check that it was: `logicWaits` in the reply
(`stillBusy` in `reopen.test.ts`), or the time `settled` took (`settled.test.ts`).

If CI fails and your Mac doesn't, believe CI: a slower machine shows timing a fast one hides.

## Races and traps in the app

**Text and events reach JS by different roads.** A text field's changes wait in Fabric's queue until the main
run loop goes idle. What native sends through `SolEmitter` (`keyDown`, `onShow`, `onHide`) and the bridge's
own requests go to JS at once. So under load:

- a key can overtake the text typed before it: Enter then acts on the old query;
- text can overtake an event sent before it, because a batch already waiting in JS's queue takes along
  every change made until it runs: `onHide` then wipes text typed *after* Sol was shown again.

The bridge hides both from tests: it sends requests after Fabric's batch, and delivers input only once JS has
answered (`afterQueuedUIEvents` and `deliver` in `E2EBridge.swift`). Real input gets no such help.

**Reopening Sol while it is still busy.** Two things together keep the text typed next, each useless alone:

- native empties the search field *as* the panel hides, through the field editor, so that JS gets the
  deletion in order (`PanelManager.hideWindow(emptyField:keepTyped:)`). Inserting an emoji does it too:
  the old field stays mounted until React draws the search, and would pass on its old text;
- `onPanelHide` keeps the query if native saw typing since the hide (`typedSinceHide`).

Two simpler guards don't work: not clearing when the panel is visible again leaves the old text after a
reopen without typing, and clearing at every hide misses text that reaches JS after the Escape.

A hidden key panel reports `onHide` twice (it hides again as it loses the keyboard); tests call `hide()` a
second time for that. **Still exposed** while JS is busy with the hide:

- with a result showing (calculator, units, time zones, IP address), its query stays, so new text lands
  behind it or is wiped with it;
- after a hide from another screen than the search, new text can be lost; the old text doesn't come back;
- after a hide that native starts (the hotkey, clicking away, *Paste as JSON* by its own shortcut) new text
  can be lost or land behind the old. Native can't tell the search field from one in Settings, where
  emptying it would save an empty setting;
- text an input method is still composing goes when JS hides Sol, and stays when native does;
- Enter, a letter and Enter while JS is stalled: the second Enter can act on an empty query;
- by reading the code, not seen: a query recalled with Up but not drawn yet when Escape hides Sol can end up
  in front of what is typed next;
- by reading, not seen: the emoji picker opened by its shortcut over a result keeps that result until its
  first letter reaches JS, so Enter or Escape before that doesn't empty the field;
- by reading, not seen: the hotkey between a hide and the panel's own second hide shows Sol and hides it again.

**React Native**
- Animate on the native driver only. The JS driver calls `setNativeProps` for every frame, which races the
  main thread's layout in React Native 0.81 and crashed Sol once in 2,000 to 3,000 tests. `LoadingBar` did.
- NativeWind drops the `ref` of a `TextInput`; `components/Input.tsx` works around it.
- `requestAnimationFrame` isn't a display frame on macOS but a timer of about 1 ms, panel shown or not.
- The app must leave with `_exit`: `exit` destroys C++ objects the JS thread still uses, and crashes.
- An app started without a window can still take the focus: the E2E build sets the activation policy
  `.prohibited` in the app delegate's `init`, and its panel can't become key.
- A debug build keeps its code in `sol-debug.debug.dylib`: look for symbols in all of `Contents/MacOS`.
- Metro's cache doesn't see which transformer it used; `metro.config.js` says how its key covers that.

## Sabotage: can the tests fail?

`./scripts/sabotage.sh` applies each patch of `e2e/sabotage/`, builds and expects a red suite; with names,
only those. It takes over a minute per patch, needs a clean tree and leaves no E2E app behind. Run it after a
change to the driver, the bridge or the scripts. A patch may only change the contents of files, not add, delete or
rename them. One that no longer applies is an ERROR: make it again with `git diff -U1` under its comment.
Started with `&` from a script it ignores Ctrl-C's signal (INT): stop it with TERM, which works once the
build or test run it is in has ended. The script's comment has the last counts. `enter-not-swallowed` and
`config-root-ignored` mostly fail in the *next* test's `reset`, so those names don't point at the cause.

## CI and the OS smoke

CI is a backup: `check.sh` on your Mac is the full check, and GitHub's Macs are scarce. `.github/workflows/ci.yml`:

| Job | Runner | Pull request | `main`, by hand |
|---|---|---|---|
| `check.sh --no-mac`: unit and tooling tests, types, lint, rules | Ubuntu | yes | yes |
| the whole e2e suite | Mac | no | yes |
| OS smoke | Mac | when native code, the smoke, the test driver or the workflow changed, after the first job passed | yes |

A newer run on the same branch cancels the older one, on `main` too. A pull request that conflicts with
`main` starts no run. Only `main` saves the large build caches, renewed every month; the first run after that
is slow (about 15 minutes, else 6). File times are new in every checkout, so CI sets
`COMPILATION_CACHE_ENABLE_CACHING=YES`. If GitHub's 10 GB of caches gets tight, leave `ModuleCache.noindex`
and `Index.noindex` out of them. If the `xcode-27` image fails, `macos-26` with Xcode 26.6 built the E2E app
too.

The OS smoke (`e2e/os/`, `scripts/e2e-os.sh`) drives a Debug build with System Events: the global hotkey,
typing, losing the focus, pasting into TextEdit. The E2E build can't show those. It takes over the keyboard,
the clipboard and `~/.config/sol`, so `bunfig.toml` leaves it out, and the script and its helpers refuse to
run anywhere but on a GitHub-hosted runner (search for `OS-SMOKE-GUARD`). It grants the app Accessibility
in the runner's TCC database; without it macOS drops pasted keys silently. React Native's `Text` isn't in the
macOS accessibility tree, so it can read fields but not rows.
