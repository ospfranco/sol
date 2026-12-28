# Sol test protocol

**Version 9.** The contract between the e2e tests and any implementation of
Sol. The tests in `e2e/` drive Sol only through this protocol (via `e2e/driver/`), so a
rewrite (for example a native Swift app) passes the same suite by implementing it. Spec:
[`docs/fork/specs/00-e2e-test-suite.md`](../docs/fork/specs/00-e2e-test-suite.md).

Version 2 (spec 0, step 2) adds `reset`, `settled`, `screenshot`, `clock`, `errors`,
`state`, fixtures, the stable element identifiers, ⌘ key equivalents, `parent` in the tree,
and records everything that would act outside the app. `coverage` comes with step 4.

Version 3 (spec 0, step 3) adds `click` and the quick-link form's identifiers; `settled`
now also runs the app's clipboard check (removed since, with the clipboard manager: spec 6), and
`reset` shows a hidden panel before it waits.

Version 4 (spec 0, step 5) adds the launch knob `SOL_E2E_BUSY_AFTER_INPUT_MS`, and input
keeps its order: `key`, `type` and `click` act after the input sent before them, and
`settled` waits for input the UI framework still holds.

Version 5 (spec 0, step 4) adds `coverage` (see *Coverage*).

Version 6 (spec 0, step 5) adds the launch knob `SOL_E2E_BUSY_LOGIC_AFTER_INPUT_MS`, and
`key`, `type`, `show` and `hide` act only once the app has caught up with everything before
them, what the app did on its own included; `show` and `hide` reply once settled.

Version 7 (spec 0, step 7) adds a deadline to that wait (see *Settled*) and the launch knobs
`SOL_E2E_INPUT_DEADLINE_MS`, `SOL_E2E_BLOCK_AFTER_INPUT_MS` and `SOL_E2E_BLOCK_BEFORE_INPUT_MS`.

Version 8 adds the launch knob `SOL_E2E_INPUT_AT_ONCE`, for tests of what the app itself does with
input that arrives before it has caught up.

Version 9 adds `hotkey`, `repeat` for `key`, `logicWaits` in the replies to input with `SOL_E2E_INPUT_AT_ONCE`, and
hands `key` to a shortcut recording while there is one.

## Launching

The implementation is an app binary started directly (not through `open`, so several run at
once) with these arguments:

| Argument | Meaning |
|---|---|
| `-SolConfigRoot <dir>` | Required. Everything the app persists lives under this directory. The app refuses the user's real config root (`~/.config/sol`). |
| env `SOL_E2E_TOKEN` | Required. The client must present it in `hello`. (The environment, not argv: other users can read argv.) |
| `-SolBridgePort <port>` | Port to listen on; `0` (default) picks a free one. |
| `-AppleLanguages (en) -AppleLocale en_US`, env `TZ` | Pinned locale and timezone (the driver uses `en_US` and `Europe/Amsterdam`). |
| `-SolOSVersion <version>` | The macOS version the app reports to its own logic (emoji support, the `OSVersion` constant); default `26.0`, so results don't change with the machine's macOS. |
| `-SolAppearance light\|dark` | Pinned appearance; default `light`. The system's appearance changes don't reach the app. |
| env `SOL_E2E_BUSY_AFTER_INPUT_MS` | Optional, for tests of what a busy app does (`e2e/settled.test.ts`, `reopen.test.ts`); default `0`. After each `key` and `type`, the app holds that input back from its logic for this many milliseconds, as a busy main thread does under load. Everything that waits for input must still wait for it, and input must keep its order (see *Settled*): `settled` then takes at least about that long. |
| env `SOL_E2E_BUSY_LOGIC_AFTER_INPUT_MS` | Optional, likewise; default `0`. After each `key` and `type`, the app's logic is kept busy for this many milliseconds, as under load: what reaches it meanwhile waits. Input, `show` and `hide` must still keep their order (see *Settled*). |
| env `SOL_E2E_INPUT_DEADLINE_MS` | Optional, for trying out the deadline (no test sets it now); default `4000`. How long `key`, `type`, `show`, `hide` and `hotkey` wait for the app to catch up before they fail, counted from their arrival (see *Settled*). |
| env `SOL_E2E_BLOCK_AFTER_INPUT_MS` | Optional, likewise; default `0`. After each `key` and `type` has been delivered, the main thread is blocked for this many milliseconds: it runs nothing, the bridge's own work on it included. The deadline must hold all the same (see *Settled*). |
| env `SOL_E2E_BLOCK_BEFORE_INPUT_MS` | Optional, likewise. The main thread is blocked that long while each `key` and `type` waits for the app to catch up, once the app's logic has been asked. |
| env `SOL_E2E_INPUT_AT_ONCE` | Optional; default off. With `1`, `key`, `type`, `show`, `hide` and `hotkey` act when they arrive and reply at once, as a user's input does not wait for the app either: the order rules and the settling of *Settled* don't apply to them, so the app itself must cope with what overtakes what. `settled`, `click` and `reset` still wait. `SOL_E2E_BUSY_LOGIC_AFTER_INPUT_MS` works with it, counted from the input's arrival at the app's logic. Their replies then have `logicWaits`: how many of those busy times the logic had not finished as the input arrived, so a test of a race can tell that it was there. |
| env `SOL_E2E_APPLESCRIPT_MS` | Optional; default `0`. Each recorded AppleScript takes this many milliseconds, as one that waits for another app does, for tests of what still works meanwhile. |

The driver copies the fixture (by default `default`, below) into the config root before
launching, so the app starts from the same state `reset` gives, and fails the launch if the
app reported test errors while starting. The app's working directory is its config root.

In test mode the app must:

- **never activate and never make a window key** (it never takes the user's focus or
  keystrokes); its panel is invisible and click-through unless the environment has
  `SOL_E2E_VISIBLE=1`;
- register **no global hotkeys**, change no system keyboard mapping, add no login item and
  no status bar item;
- use a **private pasteboard** for everything it would put on or read from the general
  one;
- **record instead of performing** what reaches into other apps or the user's session
  (see *Effects*): opening URLs, files and apps, running scripts and AppleScript,
  pasting or typing into the frontmost app, toasts, modal alerts, the start of recording a shortcut (a
  session-wide key tap; `key` delivers its keys instead), reloading or restarting itself, quitting (the app keeps running; only
  the `quit` command ends it), and the Accessibility and Location prompts;
- never contact a development server (Metro, its `/status` probe, the inspector), even
  one the user runs;
- keep its files under the config root (config, state and scripts);
- read its inputs from the fixture, never the machine: the app list, browser bookmarks
  (under the fixture's home directory), what macOS allows it (`e2e/permissions.json`),
  the clock (from launch on), network responses (an
  HTTP request without a recording fails and is reported as a test error), the OS version
  and appearance; the IP address it shows is always `192.0.2.1`;
- report no crashes or analytics, never check for updates;
- exit when the process that launched it exits.

**Not yet isolated:** read-only things that depend on the machine and that no test may
depend on:

- system preference panes listed from `/System/Library/PreferencePanes` and
  `/Library/PreferencePanes` (the user's own come from the fixture's home);
- JS `WebSocket` connections, which bypass the network replay (Sol opens none).

Once listening, the app writes `<configRoot>/e2e-bridge.json`:
`{"port": 51234, "pid": 4242, "protocol": 9}`.

## Transport

A WebSocket server on `127.0.0.1:<port>`, text frames, one JSON object per frame. Requests
carry a client-chosen `id`; each gets exactly one reply with the same `id`:

```
→ {"id": 7, "cmd": "type", "text": "2+2"}
← {"id": 7, "ok": true, "result": {}}
← {"id": 8, "ok": false, "error": "unknown command foo"}
```

A frame that isn't a JSON object gets `{"id": null, "ok": false, "error": "not a JSON
object"}`.

The first frame on a connection must be a `hello` with the right token; anything else is
answered `unauthorized` and the connection is closed. A `hello` with a protocol version the
app doesn't speak fails with an error.

## Commands

| Command | Arguments | Result |
|---|---|---|
| `hello` | `token`, `protocol` | `{"protocol": 9, "app": "sol", "pid": n}` |
| `reset` | optional `fixture` (absolute path of a fixture directory), optional `files` (`{relativePath: content}`) | `{"ms": n, "lateErrors": [...]}`, once the app is back in the ready state. See *Reset*. |
| `settled` | | `{"ms": n}`, once the app has handled everything sent before and shows the result. See *Settled*. |
| `show` | | `{}`. Shows the panel as the global hotkey would, once the app has caught up with what came before (see *Settled*), and replies once settled: the app has handled the show and shows the result. |
| `hide` | | `{}`. Hides the panel, likewise. |
| `key` | `code` (macOS virtual key code), `mods` (`cmd`, `shift`, `ctrl`, `alt`), optional `chars`, optional `repeat` (bool: one of the presses a held key sends) | `{}`. Delivers one key press the way AppKit would for the panel: modifier changes first (as `flagsChanged`), then the app's key handling (its local key monitor), and if that passes the key on: with ⌘, the window's key equivalents and then the main menu (so ⌘A, ⌘C, ⌘V, ⌘Z work in the field); otherwise, or if none took it, the focused view. While the app records a shortcut, the recording takes the key press instead, as its key tap would. |
| `type` | `text`, optional `via` (`keys`, default, or `insert`) | `{}`. Types text into the focused field: key by key through the app's key handling (`keys`), or as one text input (`insert`). |
| `hotkey` | `item` (an item's id) | `{}`. What pressing the item's global shortcut does, once the app has caught up with what came before. Works while the panel is hidden, as the shortcut does. Fails if the app's last `updateHotkeys` has no shortcut for the item. |
| `click` | `element` (an identifier) or `text` (an exact text) | `{}`. Once settled (see *Settled*: what came before, typed text included, has been handled and rendered), clicks the first visible element with that identifier or text (a button's label, say), at its centre, as a left mouse click on the panel would; a text field (or text view) instead takes the keyboard focus. The panel stays non-activating and never becomes key, so the user's focus is untouched. Fails if there is no such element, if something else still covers its centre after a second of settling, or if it is a native AppKit control (`NSControl`: button, switch, slider, pop-up menu), whose mouse tracking would block the app. React Native views (`Pressable`, `Touchable…`) work; React Native macOS's `Switch` is an `NSSwitch` and is refused. |
| `tree` | | Visible view tree as a flat list in document order: `[{"id"?: string, "text"?: string, "class": string, "hidden": bool, "parent": n}]`. `parent` is the index of the nearest listed ancestor, `-1` for none. |
| `clipboard` | | `{"string": string \| null}`: the string on the app's (private) clipboard. |
| `effects` | `since` (sequence number, default 0) | Side effects recorded after `since`: `[{"kind": string, "seq": n, ...}]`. |
| `errors` | optional `clear` (bool) | Test errors since the last reset or clear: `[{"kind": string, "message": string, ...}]`. |
| `clock` | optional `set` (ISO 8601 time, or `null` for the real clock), optional `advance` (ms) | `{"now": ISO 8601}`. The app's clock stays frozen at the time set. |
| `screenshot` | | `{"png": base64, "width": n, "height": n}`: the panel's content, drawn by the app itself (no Screen Recording permission needed). |
| `window` | | `{"visible", "key", "alpha", "appActive", "inputFocused", "firstResponder"}`. `inputFocused`: the first responder takes text input. The rest is diagnostics. |
| `coverage` | optional `reset` (bool), optional `profile` (absolute path) | `{"files": [string], "profile": string \| null, "instrumented": {"js": bool, "native": bool}}`: the source files run since launch or the last reset, and the native profile written to `profile`. See *Coverage*. |
| `state` | | Internal state, implementation-defined, **for debugging a failure only**. Tests must not use it (`scripts/check.sh` fails if one outside `e2e/driver/` does). |
| `quit` | | `{}`, then the app exits. |

### Reset

`reset` returns the running app to the state right after launch, with the given fixture,
without relaunching it:

1. it shows the panel if it is hidden (as the hotkey would: the app reloads its apps and
   saves its config, which must land before the fixture is written) and waits until the
   previous test's work has landed (no request pending, nothing new
   recorded over a further settle; at most 3 s). Test errors reported since the last
   `errors` check are then taken out and returned as `lateErrors`; the driver fails on them
   (the previous test left work behind that went wrong);
2. its in-memory state goes (query, history, selection counts, emoji use, pressed
   modifiers), and the effects recorded so far are dropped;
3. the config root is emptied (except `e2e-bridge.json` and the logs) and the fixture
   directory is copied in, then `files` are written over it; the clipboard is cleared;
4. the app loads the fixture as it does at launch (config, state, scripts, apps, bookmarks,
   clock);
5. once the panel is shown with an empty search field that has the focus, the effects are
   cleared again. Test errors raised during steps 2–4 (an invalid fixture, say) are kept
   for the next `errors`.

A file in `files` outside the config root is an error. A failure names the step that
failed; each step has its own time limit, about 15 s in all.

### Settled

`settled` replies once everything the app received before it has been handled and is on
screen: the app's state reactions have run, the UI has rendered and committed, and the
main thread has drained, so `tree` shows the result. "Received" includes input the UI
framework still holds: text typed with `type` or `key` counts from the moment that command
replies, even if the framework hands it to the app's logic later. (React Native's Fabric
queues a text field's change events and passes them to JS only when the main run loop is
about to wait; the bridge sends its own requests to JS from that same moment, after them.
Under load, a request sent at once overtook the typed text: see
`docs/fork/e2e-step5.md`, "The settled flake". A native rewrite has the same duty for
whatever its UI framework queues.) The same holds for `click`, which settles first, and for
`reset`.
Work that waits on something outside the app (a network
response, a timer, a file watcher) may finish later: wait for its result instead.

Commands that deliver input or change the panel (`key`, `type`, `show`, `hide`, `hotkey`, and `click`,
which settles first) act only once the app's logic has caught up with everything that came
before them: the input of commands that replied before them (the app's logic handles a key
only after the text typed before it, even where the app gets keys by a faster path than text
changes), and what the app did on its own meanwhile (hiding the panel after Enter launched
an app, say). So `type("2+2")` then `press("enter")` acts on "2+2" without a `settled` in
between, and after Enter has hidden the panel, `show` then `type("cal")` leaves "cal" in the
field, not cleared by the hide. (Sol's key handling and the panel's onShow and onHide reach
JS at once, while Fabric holds text changes and hands them to JS in batches; a batch already
waiting in JS's queue takes every change made until it runs. The bridge acts only once JS
has answered a request sent after Fabric's latest batch: see `docs/fork/e2e-step5.md`, "The
settled flake" and "The search flake".) "What the app did on its own" covers what the app's
logic does in the same step as the event it reacts to, as Sol's key handler hides the panel;
a reaction behind an asynchronous step (a promise, a timer) may still come later, like the
outside work above: wait for its result. A client that sends a command before the previous
one has replied gets no order between them. Within one `type`, the keys arrive together, as
from a fast typist, and the order of its keys and its text changes isn't guaranteed; a test
that needs the app to react between keys sends them as separate commands.

That wait has a deadline, counted from the command's arrival: if the app hasn't caught up within
4 s (`SOL_E2E_INPUT_DEADLINE_MS`), `key`, `type`, `show`, `hide` and `hotkey` answer with an error that says
the command was not delivered and what the app was still waiting for. From then on the command
is dropped: its input, or the panel's change, must never happen later, when it would land in
another step or test. Both hold while the main thread is blocked too, so the clock and the answer
can't depend on it. The driver waits longer than the deadline, so a test shows this error and not
a missing reply. `click` has no such deadline yet.

With `SOL_E2E_INPUT_AT_ONCE=1` these commands don't wait at all (see *Launching*). A test that uses
it checks the app, not the bridge: it says what the user must see once `settled` replies.

Two things `settled` (and `reset`, which uses it) does not wait for:

- **Native promises.** A call into native code that resolves later (`getApplications`) is
  not awaited; wait for what it shows. `reset` itself awaits the app scan it starts.
- **Layout after the commit.** An animation, or a layout that moves views after the
  rendered commit (a dropdown opening, a row sliding in), may still be running. `tree`
  shows where things are now; `click` retries for up to a second while its element is
  covered.

### Coverage

For change-based test selection (spec 0 § D): the driver asks after each test what the app
ran, and the suite's tooling (`e2e/affected/`) keeps a map from each test to the source files
it ran. Only runs that build the map ask (the driver does when `SOL_E2E_COVERAGE_DIR` is
set); other runs never send `coverage`. An implementation counts whatever it can:

- **`files`**: source files whose code ran since launch or the last `coverage` with `reset`,
  as paths (absolute, or relative to the repository root). Sol's E2E build lists the JS
  modules under `src/` (istanbul counters compiled into the bundle; `src/testing/` left out).
  An implementation without JS returns `[]`.
- **`profile`**: with an absolute `profile` path, a native build compiled with LLVM coverage
  (`-profile-generate -profile-coverage-mapping` for Swift, `-fprofile-instr-generate
  -fcoverage-mapping` for C and Objective-C) writes its raw profile there
  (`__llvm_profile_set_filename`, `__llvm_profile_write_file`) and returns the path; the caller
  turns it into files with `llvm-profdata` and `llvm-cov` against the app binary. `null`
  without native coverage or without `profile`. The profile runtime's own dump at exit isn't
  relied on (Sol's E2E build exits with `_exit`, which skips it).
- **`reset`**: after reading, zero every counter (JS and native), so the next `coverage`
  covers only what ran after this one.
- **`instrumented`**: which of the two the build counts. A build that counts neither may
  answer `coverage`, but a map built from it would be empty, so the driver fails instead.

A relative `profile` path is an error. Counting must not change what the app does; it may
make it slower (step 4's hand-over measures how much).

### Test errors

What a test must not do, reported by the app; the driver fails the test unless it expects
them (`expectErrors`):

| Kind | When | Fields |
|---|---|---|
| `network` | An HTTP(S) request without a recording. The request fails. | `method`, `url`, `body` |
| `js` | An uncaught JavaScript exception. | `stack`, `fatal` |

### Effects

`show`, `hide`, and what the test build records instead of doing:

| Kind | Fields | Instead of |
|---|---|---|
| `openURL` | `url`, `app`? | Opening a URL (in its default app, or `app`) |
| `openFile` | `path`, `app`? | Opening a file or app bundle |
| `openApp` | `path` | Launching an app |
| `appleScript` | `source` | Running an AppleScript |
| `shell` | `script` | Running a shell script (in its output window) |
| `getWifiPassword` | | Reading the Wi-Fi password (the call then fails) |
| `alert` | `message`, `informative`, `buttons` | Showing a modal alert (answered with its first button). Nothing in Sol shows one since spec 6, so no test covers it; it stays as a guard, since a real one would block the app |
| `recordShortcut` | | Starting the session-wide key tap that records a shortcut (its keys come from `key`) |
| `reload` | `reason`? | Reloading the JS |
| `restart` | | Restarting the JS after an appearance change |
| `paste` | `text` | Pasting into the frontmost app |
| `insert` | `text` | Typing into the frontmost app |
| `toast` | `text`, `variant` | Showing a toast |
| `requestAccessibilityAccess` | | The Accessibility prompt |
| `clearAccessibilityEntry` | `bundleId` | Removing the app's own Accessibility entry from macOS's list, before the prompt and only while access isn't granted |
| `requestLocationAccess` | | The Location prompt |
| `quit` | | Quitting (the app keeps running) |
| `relaunch` | `path` | Quitting and opening the app again; `path` is the bundle it would open, its own |
| `setGlobalShortcut` | `key` | Registering the global shortcut |
| `setLaunchAtLogin` | `enabled` | Adding a login item |
| `updateHotkeys` | `hotkeys` | Registering item hotkeys (`hotkey` presses one) |
| `scanApplications` | | Nothing: the app went through the application folders (only with `e2e/Applications/`) |

## Fixtures

A fixture is a directory copied into the config root, so any implementation can load it
with plain file reads. `e2e/fixtures/default/` is the one tests start from; a test can
write single files over it (`reset`'s `files`). `e2e/fixtures/first-launch/` has the same apps and
clock but no saved settings, so the app starts with its onboarding.

| Path | Format |
|---|---|
| `config.json`, `state.json`, `scripts/*` | Sol's own files, as in `~/.config/sol`. |
| `e2e/apps.json` | The installed apps, instead of scanning `/Applications`: `[{"name": string, "path": string, "localizedName"?: string, "isRunning"?: bool}]`. |
| `e2e/Applications/` | Application folders for tests of the scan itself. With this folder, the app scans it and `Applications` in `e2e/home/` (which may be missing) as it does the real ones, `e2e/apps.json` doesn't count, and each scan is recorded (`scanApplications`). |
| `e2e/clock.json` | `{"now": ISO 8601}`: the time the clock is frozen at from launch on, and again after each reset. Absent or `{}`: the real clock. |
| `e2e/network.json` | Recorded HTTP responses, first match wins, each usable any number of times: `[{"method"?: string, "url"?: string, "urlRegex"?: string, "bodyRegex"?: string, "status"?: n, "headers"?: {}, "body"?: string, "bodyBase64"?: string}]`. `url` (exact) or `urlRegex` is required; the status defaults to 200; without a `Content-Type` header one is chosen from the body (JSON, HTML or plain text). |
| `e2e/permissions.json` | What macOS allows the app, read again at every check: `{"accessibility"?: status, "location"?: status, "launchAtLogin"?: login status}`, a status being `authorized`, `denied`, `restricted` or `notDetermined`. Left out: Accessibility is `authorized`, Location `notDetermined`. `launchAtLogin` is what macOS says about the login item whatever the app asks for: `enabled`, `requiresApproval`, `notRegistered` or `notFound` (so with `notRegistered`, switching it on fails). Left out, macOS does what the app last asked for since launch or the last reset. A test may rewrite the file while the app runs, as a user changes System Settings. Full Disk Access follows from `Library/Safari/Bookmarks.plist` in `e2e/home/`: granted when it can be read. |
| `e2e/home/` | The user's home directory: browser bookmarks (`Library/Application Support/Google/Chrome/Default/Bookmarks` and the other Chromium browsers, `Library/Safari/Bookmarks.plist`), their icons (`Favicons` next to `Bookmarks`, `Library/Safari/Favicon Cache/`) and preference panes (`Library/PreferencePanes`). |

## Element identifiers

Stable identifiers, the `id` in `tree`. Rows count from 0 at the top of the list.

| Id | Element |
|---|---|
| `search-input` | The main search field |
| `search-row-<n>` | Result row `n` of the main search, including the calculator/temporary row |
| `search-temporary-result` | The calculator, conversion or timezone result inside its row |
| `search-footer` | The footer with the actions for the selected row |
| `quick-link-name`, `quick-link-link` | The Name and Link fields of the Create Quick Link form (also when editing one) |
| `bookmark-icon`, `bookmark-icon-generic` | A bookmark's icon as its browser keeps it on disk, or the generic one shown without |
| `items-search` | The search field in Settings → Items |
| `item-shortcut-clear` | The cross that clears an item's shortcut there |
| `launch-at-login-on`, `launch-at-login-off` | The switch *Open at Login* in Settings → General, as it is |
| `access-bar` | The bar on the empty search when access is missing |
| `access-accessibility`, `access-full-disk-access`, `access-location` | The rows in Settings → Access |

### Key codes used by the tests

The driver's `press` takes names (`enter`, `escape`, `cmd+a`, `cmd+1`) and maps them to
macOS virtual key codes for a US layout: Enter 36, Tab 48, Space 49, Backspace 51, Escape
53, Left 123, Right 124, Down 125, Up 126, A 0, C 8, V 9, 1–9 18 19 20 21 23 22 26 28 25.

## What tests may observe

Only what a user could: the view tree (identifiers and text), recorded effects, test
errors, the clipboard and screenshots. `class` in the tree and `state` are for debugging;
tests must not depend on them. Tests import only `e2e/driver/`, never `src/`, and wait by
polling (the driver's expectations), never by sleeping (`scripts/check.sh` enforces all
three).
