# About this fork

This is **the [Weasel & Fox](https://github.com/weaselandfox) fork** of
[**ospfranco/sol**](https://github.com/ospfranco/sol), the macOS launcher and command palette by
Oscar Franco. All credit for Sol goes to Oscar and its contributors; this fork adds personal fixes
and experiments on top. Sol is MIT-licensed and so is this fork: [`LICENSE`](LICENSE) keeps the
original copyright notice, which must stay in every copy.

- Forked from `ospfranco/sol` at `6b8ebd5` (v2.1.365) on 2026-12-19, with full history.
- Lives at [`weaselandfox/sol`](https://github.com/weaselandfox/sol), a **public GitHub fork** of
  `ospfranco/sol` since 2026-12-19 (before that a private copy, now archived as
  `weaselandfox/sol-private-2026-12-19`).

If you want Sol itself, use the original: <https://github.com/ospfranco/sol>.

## Remotes and syncing with upstream

| Remote     | Points to             | Use                                      |
|------------|-----------------------|------------------------------------------|
| `origin`   | `weaselandfox/sol`    | This fork. `main` is the fork's main.    |
| `upstream` | `ospfranco/sol`       | Fetch only (push URL is `DISABLED`).     |

```bash
git fetch upstream
git merge upstream/main      # or rebase a feature branch onto it
```

Fork changes are kept small and separate where possible, so upstream merges stay easy. Fixes that
would help everyone can go back to Oscar as a PR from a public fork.

## What the fork changes

Kept small, so upstream merges stay easy:

- **No updater.** Sparkle and its feed (`releases/`) are gone: the feed was upstream's, so an update
  would have replaced the fork with Oscar's release. A new version is a new build.
- **Signing** uses the fork's own Apple team (`DEVELOPMENT_TEAM`).
- **No crash reporting:** Sentry is gone (package, pod, build steps, `src/env.ts`). Native errors it
  would have reported go to the system log.
- **An E2E build for black-box tests** ([spec 0](docs/fork/specs/00-e2e-test-suite.md)): the
  Xcode configuration and scheme `E2E` (bundle id `com.weaselandfox.sol.e2e`, Swift condition
  `SOL_E2E`) builds `sol-e2e.app` with a test bridge that `e2e/` drives over
  [`e2e/PROTOCOL.md`](e2e/PROTOCOL.md). Test-mode code lives in new files
  (`macos/sol-macOS/Testing/`, `src/testing/`). The native bridge is compiled only into the
  E2E build (`scripts/check.sh` checks the Release build). Metro bundles `src/testing/` into
  every JS bundle, but it stays inert unless the native side reports the E2E build.
  Upstream files get only small hooks marked `// Fork:`:
  - `AppDelegate`, `Panel`, `PanelManager`, `HotKeyManager`, `ClipboardHelper`
    and `SolNative` (`.swift`, `.mm`): the config root,
    process isolation, the bridge's events and key delivery;
  - `ShellHelper`, `ApplicationSearcher`, `BookmarkHelper`,
    `KeyboardShortcutRecorder`, `JSIBindings.mm` (`getWifiPassword`, `getWifiInfo`,
    location access): recorded instead of performed, or read from
    the fixture;
  - `index.js` (imports `src/testing/install`), the config root in `src/stores/` (`config.ts`, `scripts.store.tsx`),
    the `testID`s in `search.widget.tsx`, `MainInput.tsx` and
    `createItem.widget.tsx` (`Input.tsx` passes `testID` on), and `hydrate` exposed on the UI
    and emoji stores.
- **Access in one place:** the empty search shows one bar while Sol lacks access it needs
  (Accessibility). It opens Settings → Access
  (`settings/access.tsx`), which lists all access and asks for it. Statuses are read again on
  every show, Location when the page opens. Asking for Accessibility first removes Sol's own entry
  when macOS doesn't accept it (`tccutil`): after a change of signature, such as from upstream's
  build to the fork's, the old entry looks switched on but doesn't apply.
- **Quit and restart:** ⌘Q quits Sol while its panel has the keyboard (an app menu in
  `Main.storyboard`), and *Restart Sol* (`SolNative.relaunch`) quits the app and opens it again.
- **Emoji by shortcode** ([spec 5](docs/fork/specs/05-emoji-shortcodes.md)): `:thu` in the search
  bar lists emoji with Slack's names. Those come from iamcal's emoji-data (MIT; its notice is in
  `src/lib/slackShortcodes.ts`). Native key events now also say whether ⌥ is held.
- **Removed features** ([spec 6](docs/fork/specs/06-lean.md)): window management (the 19 *Resize
  window* and *Move window* commands), the calendar (agenda, meeting links, menu bar event,
  settings page and access), the scratchpad, *Kill process*, the hyper key, *Hide/Restore
  Notch*, file search, the clipboard manager, media key forwarding, the flight lookup, seven more
  commands (*Kill all apps*, the generators, *Start Google Meet*, *Check for Sol updates*,
  *Developer*) and unused code, with their native code. When merging upstream, keep them
  deleted: take the deletion when upstream changed one of their files, and leave out new code
  that belongs to them. A command removed later goes in `src/lib/removedCommands.ts`, so a
  shortcut saved for it is dropped.
- **Hardened for daily use:**
  - the Release build has no `get-task-allow` (`CODE_SIGN_INJECT_BASE_ENTITLEMENTS`), so other
    programs can't debug it; `scripts/install-local.sh` refuses a build that has it. Debug keeps it;
  - requests need HTTPS (no `NSAllowsArbitraryLoads`), and `Info.plist` and the entitlements list
    only what the fork uses;
  - the calculator reads expressions itself (`src/lib/calculator.ts`) instead of with `expr-eval`,
    which is no longer maintained. It knows arithmetic and functions; conditions, comparisons,
    lists and variables are gone;
  - a copied Wi-Fi password is marked as concealed, so clipboard managers leave it out, and only
    the user can read `config.json` and `state.json`;
  - bookmark icons come from the files of the browsers (`BrowserIcons.swift`), a generic one
    otherwise, never from the network;
  - the search history keeps the last 500 searches, and a longer saved one is cut when it loads;
  - launch at login goes through macOS' own `SMAppService`, not a package and its helper app. Its
    switch shows what macOS says, Sol tells when macOS refuses or wants approval, a missing
    login item comes back at launch, and one switched off in System Settings stays off.
- **Settings are kept, and nothing destructive runs unasked:**
  - a `config.json` or `state.json` that can't be read is never overwritten without a copy next to it,
    one wrong value costs only that setting or entry, Sol takes edits by hand when it opens, and a
    file that is a symbolic link stays one ([analysis](docs/fork/analysis.md) § 4);
  - hiding Sol takes back the question of *Shut Down*, *Restart* and *Empty Trash*, holding Enter
    doesn't answer it, and their global shortcuts show it;
  - deleting a quick link (⇧⌫) and *Restore Defaults* of the shortcuts ask first. While a question
    shows, typing and other keys than Enter and Escape change nothing behind it.
- **The quick-link form stays open** with its text while Sol is hidden, so an address can be copied
  elsewhere. Saving or Escape ends it; the text is only in memory (`ui.quickLinkForm`).
- **Small fixes the tests needed**, useful in every build: time comes from `src/lib/clock.ts`;
  the home directory comes from native instead of `/Users/<name>` (bookmarks,
  preference panes); the scripts settings page shows the real scripts folder.
- **Native fixes:** a change in the scripts folder shows up at once (`ScriptsWatcher.swift`); an
  AppleScript that waits for another app holds up nothing else; opening the panel doesn't wait for
  an app that hangs; the script output window shows all output, up to its last 200 KB; Wi-Fi QR
  codes work for every name and password; one odd Safari bookmark no longer hides all bookmarks;
  the shortcut recorder has the keyboard only while it records. Unused native code is gone.
- **A crash fix:** `LoadingBar.tsx` animates its border colour on the native driver. On the JS
  driver each frame went through `setNativeProps`, which races the main thread's layout in
  React Native 0.81 and could crash Sol ([testing](docs/fork/testing.md), *Races and traps in the app*).
- `scripts/setup.sh`, `scripts/install-local.sh`, `CLAUDE.md`, `docs/fork/`, this file, and the
  secret-scanning setup below.

## Developing

First time after cloning:

```bash
./scripts/setup.sh
```

It turns on the git hooks (secret scan) and adds the `upstream` remote. Then install bun (the version
in `mise.toml`, which mise reads), Node and CocoaPods, and build; see *Build and run* in
[`CLAUDE.md`](CLAUDE.md).

## Keeping it safe in public

The rule: **nothing goes in this repo that couldn't be on the public internet.**

What enforces it:

- **Pre-commit hook** (`.githooks/pre-commit`): gitleaks scans what you stage; a secret blocks the
  commit. The hook refuses to commit when gitleaks isn't installed (`brew install gitleaks`).
  It also refuses a path in someone's home folder (`.gitleaks-hooks.toml`); write `~`, `$HOME` or
  `/Users/USER/`. After a merge from upstream the pre-push hook sees upstream's commits too: if it
  refuses a path in one of those, add the fingerprint of that
  finding (`gitleaks -v` prints it) to `.gitleaksignore`, with the reason.
- **Pre-push hook** (`.githooks/pre-push`): scans every commit you're about to push, also ones made
  with `--no-verify`, with the same rules.
- **CI** (`.github/workflows/secret-scan.yml`): scans the full history for secrets on every push and
  PR. Not for home folder paths: upstream's old commits hold some.
- **`.gitignore`**: `.env*`, `src/env.ts` and `sentry.properties` (from when Sol had Sentry),
  signing material (`*.p8`, `*.p12`, certificates, provisioning profiles).
- `.gitleaks.toml` allowlists only `Podfile.lock` (CocoaPods checksums trip the generic rule).
  The upstream history was scanned at fork time: that was the only finding.

Where things that must stay secret go instead:

- Local config: shell environment or the macOS Keychain.
- CI: GitHub Actions secrets (never echoed), in workflows that don't run for PRs from forks.
- Signing: your own Keychain, never the repo.

Commits in this clone use the GitHub noreply address, so they expose no email.

### Dependencies

- **GitHub Actions** are pinned to commits, and the gitleaks image in `secret-scan.yml` to a digest.
  Dependabot (`.github/dependabot.yml`) opens one pull request a month that updates the actions, with
  releases at least 7 days old; security updates come separately, without the wait. The gitleaks
  image is updated by hand.
- **npm packages** get no version updates from Dependabot. When bun resolves a
  new version it leaves out releases younger than 7 days (`minimumReleaseAge` in `bunfig.toml`);
  what `bun.lock` already holds installs as before.

### Public-repo settings (2026-12-19)

Secret scanning with push protection, Dependabot alerts and security updates are on. Since
2026-12-27 CodeQL's default setup scans JavaScript/TypeScript and the workflows (not Swift, which
needs a full build). On a fork, Dependabot's version updates must also be enabled in the settings. Actions run
with a read-only token, can't approve PRs, and need approval for every outside contributor's PR.
Never attach a self-hosted runner on a personal machine: PRs from forks could run code on it.
