# Spec 0, step 7 (part 1): GitHub Actions and the OS smoke

Done on 2026-12-20 (branch `fork/00-e2e-ci`). Part 1 of step 7 of
[spec 0](specs/00-e2e-test-suite.md): the first e2e workflow, on pushes to `fork/**` branches,
and the OS smoke tests in `e2e/os/`. Pull requests and `main` are in *Part 2*,
below. How tests are written and run locally: [`e2e-step3.md`](e2e-step3.md).

## Result

- **`.github/workflows/e2e.yml`** ran on every push to a `fork/**` branch (until 2026-12-21; now:
  *What CI runs when*) and by hand
  (`workflow_dispatch`). A newer push to the same branch cancels the older run
  (`concurrency: e2e-<ref>`). It calls the jobs in **`e2e-jobs.yml`**, a reusable
  (`workflow_call`) workflow, so the Phase 2 triggers call the same jobs. Two jobs run side by
  side, each on its own runner:

  | Job | What it does |
  |---|---|
  | **E2E suite** | builds the E2E app (`./scripts/e2e-build.sh`), then `bun test e2e`: the contract suite, acceptance and OS smoke left out by `bunfig.toml` as locally (109 tests since steps 4–6; 95 before); a JUnit report goes with the failure artifacts |
  | **OS smoke** | proves the OS smoke's guard (below), builds the Debug app with its JS bundled, grants it Accessibility, then `bun test e2e/os` (4 tests; by hand, `--rerun-each N` and random order: *OS smoke*) |

- **Shared setup** in `.github/actions/setup-sol` (a composite action), like
  `scripts/worktree-setup.sh`: bun 1.4.5,
  `node_modules` and `macos/Pods` from the cache, `pod install`, then `Podfile.lock` and
  `project.pbxproj` back as committed (the image's CocoaPods 1.17.0 rewrites the
  `COCOAPODS:` line and reorders the project, as brew's does locally).
- **Hardening:** `permissions: contents: read`, no secrets, `persist-credentials: false`,
  45-minute job timeouts, standard GitHub-hosted runners only. Every action is pinned to a
  commit, with its version in a comment: `actions/checkout` v7.0.1, `actions/cache`
  (`restore`, `save`) v6.1.0, `actions/upload-artifact` v7.0.2, `oven-sh/setup-bun` v2.2.0.
- **Failure artifacts** (`actions/upload-artifact`, kept 14 days): for the suite, the E2E build
  log, `sol*` crash reports from `~/Library/Logs/DiagnosticReports`, the JUnit report and
  `build/e2e-artifacts` (step 5's failure artifacts); for the OS smoke, a
  screenshot, Sol's unified log, crash reports, `~/.config/sol` and the Debug build log.
- **Green runs:** <https://github.com/weaselandfox/sol/actions/runs/50626568730> (the first),
  <https://github.com/weaselandfox/sol/actions/runs/50627446156> (and its rerun, attempt 2).

## The image: `xcode-27`, Xcode 27.3

The fork is developed with Xcode 27.3 (27C47) on macOS 27.2. GitHub's macOS images on
2026-12-20:

| Label | macOS | Xcode | Builds the E2E app |
|---|---|---|---|
| `macos-latest`, `macos-26` | 26.7 (arm64) | 26.0.1–26.6 (default 26.6) | yes, Xcode 26.6 (17F113), tried once |
| `macos-15` | 15 (arm64) | 16.x–26.3 (default 16.4) | not tried: older than both, deprecated from August 2027 |
| **`xcode-27`** | 27.0.1 (arm64) | 27.0–27.3 (default 27.1) | **yes, Xcode 27.3 (27C47), every run** |

The workflow uses **`xcode-27`** (generally available since 2026-11; a standard runner, so free
for this public repo) and selects 27.3 with `DEVELOPER_DIR`: the same Xcode build as the
maintainer's, so CI and local builds don't differ by compiler. `xcode-27` names a major
version, not `-latest`, so the image moves only within Xcode 27; 27.3 sits at
`/Applications/Xcode_27.3_Release_Candidate.app` with `Xcode_27.3.app` as a link, which stays
when the final 27.3 replaces it. If `xcode-27` ever fails, `macos-26` with Xcode 26.6 is the
tested fallback.

## Timings

Per job, from GitHub's step times (setup = bun, caches, `pod install`).

| | Cold (DerivedData missed) | Warm (all caches hit), 3 runs |
|---|---|---|
| **E2E suite** job | 14.0–14.5 min | 5.3–6.0 min |
| setup | 0.8–1.9 min | 0.7–1.0 min |
| restore DerivedData | | 0.7–1.0 min |
| E2E build | 10.5–10.7 min | 2.2–2.4 min |
| `bun test e2e` (95 tests, before step 5) | 74–90 s | 80–94 s |
| **OS smoke** job | 10.8 min | 3.3–5.3 min |
| setup + guard check | 0.9 min | 0.6–1.0 min |
| restore DerivedData | | 0.6–1.0 min |
| Debug build | 8.5 min (14.2 before compilation caching) | 1.6–2.6 min |
| `bun test e2e/os` (4 tests) | | 20–29 s |

A run takes as long as its slower job: about 15 min cold, 5–6 min warm.

**Caches** (`actions/cache`, saved right after the step that fills them, so a later failure
doesn't lose them):

| Cache | Key | Size |
|---|---|---|
| `node_modules` | `bun.lock`, `package.json`, `patches/` | 96 MB |
| `macos/Pods` | `Podfile`, `Podfile.lock`, `bun.lock`, `patches/` | 105 MB |
| DerivedData (`build/`), one per configuration | Xcode's build number (`xcodebuild -version`, 27C47), the month, `Podfile.lock`, `bun.lock`, `project.pbxproj` | 1.4–1.5 GB each |

**Where caches come from.** GitHub scopes caches per branch: a run restores caches saved on
its own branch or on the default branch (`main`), never another branch's. So:

- **DerivedData is saved only on `main`**, and every branch restores `main`'s. Per-branch
  saves would put two 1.5 GB caches on each branch: four spec-0 branches in parallel would
  pass the repository's 10 GB budget and evict each other.
- **`node_modules` and Pods are saved on any branch** (about 100 MB each, 0.2 GB per branch):
  a branch's second run then sets up in under a minute, and they fit the budget many times.
- **Seeding:** this workflow doesn't run on `main` yet, so today there is no DerivedData to
  restore: **every branch run is cold** (about 15 min), and that is accepted. Once this lands,
  the coordinator dispatches the workflow on `main` (`gh workflow run e2e.yml --ref main`) to
  seed both DerivedData caches; Phase 2's `push` to `main` trigger keeps them fresh. From then
  on a branch run is warm (5–6 min). Other dependencies than `main`'s still restore `main`'s
  cache of the same month by prefix (partly warm); only another Xcode build or a new month
  builds cold.
- **Refresh:** an exact key hit never saves again, so the key holds the month: the first
  `main` run of a month builds cold and saves anew, which keeps the restored build from
  drifting too far behind `main`'s sources. The month also limits the seed: `restore-keys`
  never match across months, so until Phase 2 runs on `main`, dispatch the workflow on `main`
  again at the start of each month, or branch runs go cold.

The warm timings above were measured while this branch still saved its own DerivedData
(before the change above): run 1 missed all; run 2 hit all; run 3 missed DerivedData on
purpose (new `v2` key, for compilation caching); runs 4 to 6 hit all. They are what a branch
run gets from `main`'s caches. DerivedData holds the dependencies' build; app sources compile
again on every run, mostly from the compilation cache below.

**Compilation caching.** A plain DerivedData cache didn't help: the second run restored it and
still built for 9.5 min, because a fresh checkout and restored caches give files new times,
and Xcode rebuilds by time. CI therefore builds with `COMPILATION_CACHE_ENABLE_CACHING=YES`
(Xcode 26+), which keys each compile by its inputs' content and keeps the results in
`build/CompilationCache.noindex`: the E2E build fell from 10.5 to 2.4 min. `e2e-build.sh` now
passes extra build settings on to `xcodebuild` for that; local builds don't use it (untried
there).

## OS smoke (`e2e/os/`)

Four tests, through real macOS input, in one file (`os-smoke.test.ts`; one Sol and one TextEdit
document per pass of the file). Each test stands alone: before it, `resetScene` hides the
panel, brings TextEdit to the front and empties its document (⌘A, Delete, then reads it back
as empty), so they pass in any order and under `--rerun-each`. `launchSol` writes a marker in
the `~/.config/sol` it seeds and `quitAll` removes that folder again; a folder without the
marker is still refused. By hand, `workflow_dispatch` takes `os_rerun_each` (passes of the
file, default 1) and `os_random` (random order, seed printed), for a CI burn-in (*Still
open*).

| Test | Proves |
|---|---|
| ⌥Space, the global hotkey, shows and hides the panel | the global hotkey (Carbon `RegisterEventHotKey`, from the seeded settings) toggles the panel; TextEdit stays frontmost |
| typed keys reach the search field; Enter copies the result to the system clipboard | System Events typing lands in the non-activating panel's field (read back from the Accessibility tree), Enter copies `3702` for `1234*3` to the general pasteboard (`pbpaste`), the panel hides, and TextEdit's document got none of the keys |
| another app coming to the front hides the panel | focus loss (`windowDidResignKey`) hides the panel |
| Paste as JSON pastes into TextEdit, the frontmost app | Sol posts ⌘V as a CGEvent into another app: TextEdit's text becomes the clipboard's JSON, pretty-printed |

The last one needs the Accessibility grant (below); the others need none for Sol itself.

### How it works

- **Input: System Events, through JavaScript for Automation** (`osascript -l JavaScript`,
  in `e2e/driver/os.ts`): `keyCode` and `keystroke` post key events into the login session as
  a keyboard would, so Carbon hotkeys fire and the key window gets the keys. Chosen because
  the runner image already grants `osascript` (and the runner agent) Accessibility and Apple
  Events to System Events in its TCC databases (`configure-tccdb-macos*.sh` in
  `actions/runner-images`): nothing extra to build, sign or grant for the driving side.
  Not chosen: **XCUITest** (a UI-test target in the upstream Xcode project, its runner app
  and its own grants, for the same events), **Appium** (its Mac driver is XCUITest plus a
  server), a **CGEvent helper** (a compiled tool with its own TCC identity: what System
  Events already is).
- **Observing, from outside:** Sol's text fields through the Accessibility tree (System
  Events: role, value and `AXPlaceholderValue`, whose placeholder tells the search screen from
  the others; the panel counts as hidden when Sol runs and shows no field), the system
  clipboard (`pbpaste`), TextEdit's text (its `AXTextArea`), and the frontmost app. React
  Native's `Text` isn't in the macOS Accessibility tree (`RCTParagraphComponentView`
  answers `isAccessibilityElement` with NO), so rows can't be read.
- **The build under test** behaves like the real Sol, unlike the E2E build: the `debug`
  scheme's Debug configuration with `FORCE_BUNDLING=YES` (JS in the app, no Metro),
  `RCT_NO_LAUNCH_PACKAGER=1`, and ad-hoc signing through an xcconfig (`CODE_SIGN_IDENTITY
  = -`, also per SDK, which the command line can't set; no team; hardened runtime off, as in
  the E2E configuration). No new app seams. `~/.config/sol/config.json` is seeded (the
  runner is a fresh VM; the helper refuses a folder it didn't seed): ⌥Space, onboarding
  skipped, no login item. Sol is opened with
  `open -g`, and the tests wait until it writes `state.json`, which it does right after
  loading its settings and registering the hotkeys.
- Waits poll (100 ms) for up to 10 s through the driver's `waitFor`; there are no sleeps.

### Permissions on the hosted runner

What was found, on `xcode-27` (macOS 27.0.1):

- **SIP is off** (`csrutil status`), and root may write the system TCC database
  (`/Library/Application Support/com.apple.TCC/TCC.db`), as the image's own setup does.
- `scripts/e2e-os.sh grant` inserts rows for `com.ospfranco.sol.debug` (client type bundle
  id, allowed, reason "system set") for **Accessibility**, **Post Event** and **Input
  Monitoring** (`kTCCServiceListenEvent`), with a `csreq` that pins the build: an ad-hoc
  signature has only an implicit designated requirement, its code hash
  (`codesign -d -r-` prints it behind `# `), compiled with `csreq -b`. Then it restarts
  `tccd`, which launchd starts again on demand. On macOS 27 the per-user TCC database moved
  under `/private/var/containers/Data/ProtectedSystem/…`; the services here are system-wide,
  so the user database isn't touched.
- With that, Sol's posted ⌘V reaches TextEdit (the paste test passes). Without the grant,
  posted events are dropped silently.
- What needs no grant: the global hotkeys (Carbon), showing and hiding the panel, reading
  the general pasteboard; and for the driving side, System Events typing and Accessibility
  reads, `pbcopy`, `pbpaste`, `open` (all pre-granted by the image).
- The grant includes Input Monitoring, meant for the hyper key's event tap, which spec 6 removed.
  No test needs that one.

### The guard: never on a developer's Mac

The OS smoke takes over the keyboard, the frontmost app, the clipboard and
`~/.config/sol`, so it runs only on a GitHub-hosted runner. Three layers, all greppable as
`OS-SMOKE-GUARD`:

1. `bunfig.toml` leaves `e2e/os/**` out of every normal run (`bun test e2e`, `-t @smoke`,
   the burn-in).
2. `scripts/e2e-os.sh`, the only way CI runs it, prints `OS smoke SKIPPED (OS-SMOKE-GUARD)`
   and does nothing unless `CI=true`, `GITHUB_ACTIONS=true` and
   `RUNNER_ENVIRONMENT=github-hosted` are all set: a visible skip, not a pass. On a
   developer's machine the skip exits 0; inside GitHub Actions (`GITHUB_ACTIONS=true`, say
   on a self-hosted runner) it exits 1, so a job can't go green with nothing run.
3. `e2e/driver/os.ts` throws on import unless the same three are set, before any of its code
   can run, so `bun test e2e/os --path-ignore-patterns=` anywhere else fails with the reason
   and drives nothing (a failure, not a silent pass). So `bun test e2e --path-ignore-patterns=`
   (everything) fails on `e2e/os/` by design; run the acceptance tests with their path,
   `bun test e2e/acceptance --path-ignore-patterns=`, as `CLAUDE.md` says.

The skip lives in the script and the helper, not in the tests (`test.skip`), which step 5's
guard-rails reject. **CI proves the guard** on every run before it builds anything
(`scripts/e2e-os.sh check-guard`): with the three variables unset, and every tool the smoke
drives the machine with (`osascript`, `open`, `pbcopy`, `pbpaste`, `pgrep`, `pkill`,
`defaults`, `screencapture`, `sqlite3`, `sudo`) replaced by a stub that logs its call, it
checks that the script skips with exit 0, that it fails its skip inside Actions
(`RUNNER_ENVIRONMENT=self-hosted`, or unset), that `bun test e2e/os` finds no test, that
lifting the ignore list fails on the helper's refusal, and that no stub was called. It was
never run locally.

### What it doesn't cover, and why

- **Inserting an emoji** (`insertToFrontmostApp`, a CGEvent with a Unicode string): possible on
  the runner, but it would be a fifth test for a less central path.
- **Mouse clicks:** focus loss comes from bringing another app to the front (`open -a
  Finder`, as the Dock or ⌘Tab would), not a click on another window.
- Release builds, notarization, updates (off in the fork), several screens or Spaces.

## Decisions and deviations

- **Two parallel jobs**, each building its own configuration, instead of one build job
  handing an app to test jobs: no artifact round trip, and a run takes as long as its slower
  job.
- **A reusable workflow plus a composite setup action**, so Phase 2 adds triggers without
  copying steps.
- **The OS smoke drives the Debug build**, not the E2E build: the E2E build has no global
  hotkeys, never becomes key, uses a private pasteboard and records pastes, so it can't show
  any of this. Debug is the closest to the real Sol that CI can sign (Release would need the
  team's certificate).
- **Paste as JSON** for the paste test (the clipboard history, the other candidate, was removed
  by spec 6). It reads the clipboard when it runs, so its result is known exactly.
- **DerivedData saved per dependency set and month, from `main` only** (*Timings*), not per
  commit or branch: a per-commit save would upload 1.5 GB twice per push, and per-branch
  saves would overflow the repository's 10 GB cache budget.
- **Xcode chosen once:** `DEVELOPER_DIR` names it; the cache keys take its build number
  from `xcodebuild -version`, so no code states the version twice (comments name it).
- `scripts/e2e-build.sh` passes extra arguments to `xcodebuild` (CI's compilation caching);
  without arguments it is unchanged.
- A temporary workflow built the E2E app on `macos-26` once to answer the image question; it
  was removed in the next commit.

## OS smoke burn-in on CI (2026-12-20)

<https://github.com/weaselandfox/sol/actions/runs/50633043789> (head `75a4489`, dispatched
with `os_rerun_each=20`, `os_random=true`): **80 of 80 passed** (4 tests × 20 passes), seed
`466729439`, 286 s for the test step, OS smoke job 13.2 min (cold build). Per test: median
2.5 s, 95th percentile 4.4 s, max 6.3 s. Each pass relaunched TextEdit and Sol with a freshly
seeded config. bun draws the random order once per process, so all 20 passes ran in the same
order, not the file's: typed keys, Paste as JSON, another app, ⌥Space. Other orders need
other seeds (a later dispatch).

## What CI caught that the local burn-in didn't (2026-12-20)

The suite's sixth CI run failed 1 test of 95 on a doc-only commit
([50634438069](https://github.com/weaselandfox/sol/actions/runs/50634438069)): in
`calculator.test.ts`, "Today: units of length…", `result("5 kg to lb")` returned the previous
query's row (`100 km` → `62.137121 mi`). The test's `result()` helper reads the temporary
result right after `settled()`; on the runner `settled` returned before the conversion
re-rendered. The race is step 3's, not this track's, and the local burn-ins never hit it: 1900
of 1900 in step 3 and again here, on a 10-core Mac. The hosted runner is slower (the suite
takes 80–94 s there, 31–56 s here), which widens the window between `settled` and the
render enough to show it.

That is what CI is for: a second, slower machine finds timing assumptions a fast one hides.
The failure was not rerun to green (a pass after a retry counts as a flake under spec 0 § E).
The anti-flake step fixed the root cause in the bridge (`settled` no longer overtakes typed
text; protocol 4; `docs/fork/e2e-step5.md` → *The settled flake*), and this track was rebased
onto that fix, to land only on a first-run green.

It happened once more after the rebase onto step 4: run
[50652972028](https://github.com/weaselandfox/sol/actions/runs/50652972028) failed 1 test of
105, `search.test.ts`, "prefix matches list alphabetically until one is used", waiting for
`Calendar` in row 0 after `show()` and `search("cal")`. It did not reproduce locally (18 good
local burn-in runs). Again not rerun; step 5 fixed it in the driver and the bridge (the panel's
show and hide wait until the app has caught up; protocol 6), and this track was rebased onto
that fix.

## Local runs (2026-12-20)

On the final head, rebased onto main `da7da65` (steps 4–6):

- `RCT_NO_LAUNCH_PACKAGER=1 ./scripts/check.sh` (full, with the debug build): all checks
  passed (unit tests, type check at baseline, e2e gates, affected tests); its e2e run passed
  109 of 109 in 51.5 s, median 221 ms per test.
- **Burn-in:** `./scripts/e2e-burnin.sh 20` (random order, a new seed per run, under the shared
  lock): **20 of 20 runs passed, 2180 of 2180 tests**, 47–49 s per run. Per run, the median
  per test was 185–201 ms and the slowest test 2.0–2.3 s. Other sessions may have been building
  at the same time, so the timings are noisy.
- Earlier, before steps 4–6: `bun test e2e --rerun-each 20` passed 1900 of 1900 (95 × 20),
  about 56 s per full run, median 255 ms per test.

## Still open

Part 2 (below) did the triggers, affected tests, run wrapper and gates, and `main`'s own
runs now keep the caches filled. What is left:

- **Cache budget:** `main` holds two 1.5 GB DerivedData caches per dependency set and month;
  old ones age out after 7 days unused (this branch's own `derived-data-v1-*` and `v2-*`
  will). If the 10 GB budget gets tight, drop `ModuleCache.noindex` and `Index.noindex` from
  the cached path.
- **OS smoke burn-in:** one CI run of 20 passes (*OS smoke burn-in on CI* above). Only the
  dispatch inputs repeat it.
- **Step 5's preload wraps `e2e/os` too** (`bunfig.toml` → `preload`). Its artifact code
  uses only `node:fs`, so `check-guard`'s stubs still cover every tool that could drive the
  machine. If it ever calls a tool (`screencapture`, say), add that tool to the stubs.
- **`scripts/check.sh` can start Metro:** its debug build runs the project's "Start Packager"
  phase, which opens Metro in Terminal when nothing listens on port 8081, unless
  `RCT_NO_LAUNCH_PACKAGER` is set (CLAUDE.md says not to start Metro in parallel sessions).
  Setting it in `check.sh` belongs with the step that owns that script.
- Compilation caching for local builds (`SOL_E2E_BUILD_SETTINGS=COMPILATION_CACHE_ENABLE_CACHING=YES`)
  works, but whether it speeds up rebuilds across worktrees is unmeasured. Turning it on in a
  worktree built without it rebuilds everything (185 s, and 1.7 GB of cache).

# Part 2: red→green proof, CI for everything

Done on 2026-12-21 (branch `fork/00-e2e-phase2`): the rest of step 7. Writing and running tests
day to day: [`CLAUDE.md`](../../CLAUDE.md) → *Tests*, and [`specs/README.md`](specs/README.md) →
*Tests in a spec's PR*.

## Result of part 2

- **`./scripts/check.sh --prove`** proves a change's tests: they fail on an E2E build of the
  base and pass on HEAD's (below).
- **CI** runs the affected tests on pull requests, and everything on `main`
  (*What CI runs when*).
- **The acceptance lock** now covers all of the suite's tooling, next to what it held before:
  `e2e/affected/`, `scripts/e2e-*.sh`, `sabotage.sh`, `mutation.sh`, `test-affected.sh`,
  `stryker.config.json`, the e2e workflows and `.github/actions/setup-sol/`.
- **Leftovers of earlier steps:**
  - `setupSol(fixture, { env })` starts the app with more environment. `settled.test.ts` uses it,
    so a failed reset there leaves artifacts too.
  - Protocol 7: `key`, `type`, `show` and `hide` give up 4 s after they arrive when the app
    can't catch up, say what they waited for, and are never delivered late, even when the main
    thread is blocked (`e2e/PROTOCOL.md` → *Settled*). The driver waits longer, so a test shows
    that error and not a missing reply.
  - A quote or a ` > ` in a test name: the printed `bun test` command can be pasted back, and a
    run's report names the test right.
  - The build stamp also looks at the JS bundle. It only knew the binary's time, which a build
    that changes JS alone leaves as it was, so an app built from other JS could pass for the
    current one.
  - A test in a nested `describe` keeps its full name in failure artifacts and coverage records;
    the outer name was lost, which stopped the map from being built.
  - A new `describe` in an existing test file no longer makes the file's other tests count as
    changed.

## The proof: `check.sh --prove`

```sh
./scripts/check.sh --prove             # all checks, then the proof
./scripts/e2e-prove.sh                 # the proof alone
./scripts/e2e-prove.sh --base <ref>    # another base than the merge base with origin/main
./scripts/e2e-prove.sh --no-build      # only with apps that are built already
```

Exit 0: proved. 1: not proved. 2: it couldn't tell, and says why. Commit first: it compares
commits and refuses a dirty tree. The code is in `e2e/affected/`: `prove.ts` (the runs),
`verdict.ts` (the rules) and `swap.ts` (the tree); `e2e/tools/prove.test.ts` tests the last two.

1. **The tests** are those of `test-affected.sh --changed-tests`: new or changed ones, and the
   acceptance files a spec's PR turns on in `bunfig.toml`. None at all is a failure.
2. **Two apps.** HEAD's is the one `test-affected.sh` builds. For the base's, the build inputs
   that differ are checked out from the base in place, built in `build/` (20–30 s: only what
   differs compiles) and put back. Apps are kept in `build/e2e-prove/apps/` by a hash of their
   build inputs (the last 4 used), so another proof on the same base doesn't build it again.
3. **HEAD's driver launches each app once.** One that doesn't start, or speaks another protocol,
   ends the proof with exit 2: that is no red test.
4. **The same tests run against both** (`SOL_E2E_APP`) through `scripts/e2e-run.sh`, in the same
   random order, without retries. Tests, driver and `bunfig.toml` are HEAD's both times, so an
   acceptance file the base still ignores runs too.
5. **Each test gets a verdict** from the JUnit reports, with the base's failure as the reason:

   | Verdict | When | The proof |
   |---|---|---|
   | red → green | fails on the base, passes on HEAD | counts |
   | holds on both, listed | passes on both, and is in `e2e/tools/proof-exemptions.txt` | goes on, but needs another test that is red → green |
   | green on the base | passes without the change | fails |
   | red on HEAD | fails with the change | fails |
   | no verdict | no result on one side, the app didn't launch or reset, or was too slow: no answer to a command in time, or bun's time limit | fails |

**When interrupted** (`INT`, `TERM`, `HUP`) it puts the tree back first, then stops the build with
everything it started, and puts HEAD's app and stamp back in `build/`; if that fails it removes the
app and exits 2. A `kill -9` during the base's build leaves the tree dirty and may leave the
base's app in `build/`:

- `git restore .` brings the tree back (delete what `git status` lists as untracked).
- There is no stamp then, so `check.sh`, `test-affected.sh` and the proof build again. With
  `--no-build` the first two only warn, and a plain `bun test e2e` says nothing: run
  `./scripts/e2e-build.sh` first.

**What it can't prove:**

- A change of dependencies (`bun.lock`, `Podfile`, `Podfile.lock`, `patches/`): the base would
  need its own `node_modules` and Pods. Refused; land the dependency change on its own first.
- A change that raises the test protocol (this branch is one): HEAD's driver can't talk to the
  base's app. Land it on its own first, too.
- Old tests in a file changed outside its tests (an import, a helper, the fixture): they all
  count as changed, and pass on the base. Put new tests in a new `describe` or a file of their own.

### Demo (2026-12-21)

On a throwaway local branch, since deleted: the footer's "Translate" became "Translate this", with
a test for it in a new file.

```
$ ./scripts/e2e-prove.sh --base fork/00-e2e-phase2
building the base's app (1 files swapped to f6b534755)
built in 19 s
base: 1 ran, 1 failed (3.4 s; build/e2e-prove/base.log)
head: 1 ran, 0 failed (1.4 s; build/e2e-prove/head.log)
  red → green: e2e/demo.test.ts > the footer offers to translate this
      on the base: timed out after 2000 ms waiting for search-footer with text Translate this (has ["Translate", …])
== red→green proof made: 1 of 1 tests went red → green
```

Exit 0, in 48 s with both builds and 6.5 s with both apps cached. Repeated on the final code (the
same change, on a base with these docs): the same verdict and reason. The other cases:

| Case | Result |
|---|---|
| A second test, "2+2 shows 4", which passes already | exit 1: "NOT PROVED, green on the base"; the first is still red → green |
| A test that fails with the change too (final code; the test itself was wrong) | exit 1: "NOT PROVED, red on the head" |
| No test changed | exit 1: "no new or changed e2e tests since the base" |
| A base whose bridge speaks protocol 99 | exit 2: "protocol 7 not supported; this app speaks 99" |
| This branch against `origin/main` | exit 2: the base speaks protocol 6 |
| `TERM` then `INT`, `TERM` twice, `INT` then `HUP`, during the base's build | exit 143, 143, 130; tree clean, no `xcodebuild` left. After the first, HEAD's app and stamp checked: back |

## What CI runs when

| Trigger | Runs |
|---|---|
| pull request | the e2e gates; `test-affected.sh` (the unit and e2e tests the change affects, and the burn-in of new or changed ones not proven stable yet); the OS smoke |
| push to `main` | the gates; `test-affected.sh --full` (everything, and a new coverage map); the OS smoke |
| by hand (*Run workflow*), any ref | everything and the OS smoke (`os_rerun_each`, `os_random` as before) |

**No nightly** (dropped on 2026-12-21): one developer, and every change already runs its tests and
the whole suite on `main`. What it ran is by hand now: `./scripts/e2e-burnin.sh 20` when the suite
flakes, `./scripts/sabotage.sh` after a change to the driver or the suite's tooling. The price: a
sabotage patch that no longer applies or no longer turns anything red shows only then.

- **Files:** `e2e.yml` (triggers), `e2e-jobs.yml` (suite, OS smoke). `e2e/tools/workflows.test.ts`
  checks their rules: read-only, no secrets, actions pinned, hosted runners, no expression inside a
  `run:`, only on `weaselandfox/sol`.
- **The coverage map** has a cache of its own (`e2e-coverage-map-v1-<commit>`), saved only by a
  passing run on `main`; branches restore the newest. Without one they run everything.
  DerivedData is cached as all of `build/`, so `build/e2e-coverage` is deleted after restoring
  it: an old map or stamp never wins.
- **The stability ledger** ([`e2e-step5.md`](e2e-step5.md) → *Proving a test stable*) has one too
  (`e2e-stability-v1-<run>-<attempt>`), restored and saved by the suite, also when tests
  fail or the run is cancelled. GitHub gives a pull request its own newest cache first, then `main`'s: its later pushes keep the proofs of the earlier ones, and a test that failed
  on `main` is burned in by the next run that restores `main`'s ledger.
- **Building is a step of its own** (`test-affected.sh --build-only`, which leaves the stamp), so
  DerivedData is saved before a test can fail. The next step tests that app.
- **`SOL_E2E_BUILD_SETTINGS`** hands compilation caching to every E2E build, `sabotage.sh`'s too.
- **Concurrency:** a newer push cancels its branch's older run. A run on `main` is never cancelled
  once it runs (of several waiting ones, GitHub keeps the newest).
- **A pull request runs once** per push, merged with `main` (since 2026-12-21; pushes to `fork/**`
  ran too, so its branch ran twice). A branch without a pull request runs only by hand, and
  so does one whose pull request conflicts with `main`: GitHub starts no run until that is solved.

## Decisions in part 2

- **Strict on "changed".** Every test `--changed-tests` lists must go red, as spec 0 asks. The only
  way out is the locked exemption list, with a reason per test: tests that passed when they were
  written and guard what must not break, such as nine of specs 1 and 4
  ([`e2e-step3.md`](e2e-step3.md) → *Acceptance tests*).
- **A test that was too slow has no verdict:** bun stopped it at its time limit, or the app didn't
  answer or take a command in time. A slow machine does that too. An expectation of the driver that
  timed out is a real red: the app answered, and never showed what the test expects. A test whose
  app crashes on the base counts as red, with the reason shown: the crash can be the bug.
- **The proof is a local check, not a CI job:** "done" for a feature includes it (spec 0 § G), and
  in CI it would build a second app for every pull request.
- **The deadline has a launch knob** (`SOL_E2E_INPUT_DEADLINE_MS`) so its test doesn't have to
  wait the full 4 s.

## The calculator flake (step 4)

`1,5 + 1` got no result, once, before step 5's fix ([`e2e-step4.md`](e2e-step4.md) → *Still open*).
It is the settled race ([`e2e-step5.md`](e2e-step5.md) → *The settled flake*). The same probe ran
side by side on builds from before (3683c20) and after (558b898) that fix: ⌘A, type, `settled`,
read, with extra `tree` and `screenshot` requests keeping the main thread busy.

| | Wrong reads |
|---|---|
| before | 34 of 2473, one of them "no result" |
| after | 0 of 2457 |

CPU load alone doesn't trigger it: 240 of 240 passes on each at load 67–128. Its regression test is
"typed text is handled and on screen before settled replies" in `e2e/settled.test.ts`.

## The time limit (first nightly on `main`)

The first nightly on `main`
([50805549444](https://github.com/weaselandfox/sol/actions/runs/50805549444), 86349f7, dispatched by
hand) passed its burn-in, 20 of 20, but its sabotage job stopped at the unpatched suite: 110 of 112.
Most likely the limit was too short for a slow machine; an app stall isn't ruled out:

- "quarters, thirds and two-thirds" (seven window commands) reached bun's default limit of 5 s. Bun
  then kills the app the test started (`killed 1 dangling process`), so the file's next test failed
  on a dead app.
- It ran second, just after the build, and the machine was slow: the test before it took 5.9 s,
  hooks included, for five commands. In the other full runs on runners that day the file's tests
  took 1.2 to 3.9 s, so 5 s left little room. On the maintainer's Mac a `--timeout 500` gives the
  same chain of failures.
- What the test was doing at the limit isn't known: the job didn't keep the unpatched run's
  artifacts. If a test reaches the limit again, treat it as a flake and don't raise the limit
  further.

`e2e-run.sh` now sets a limit of 15 s. It only guards against a hang: the driver's own limits
still fail a test whose app doesn't do what it expects (2 s for an expectation, 5 s for a command,
12 s for `show` and `hide`), and speed is watched through the median. What it costs: a single `show`
or `hide` that stalls for 5 to 12 s can now pass, where bun's 5 s failed it. A plain `bun test e2e`
keeps bun's 5 s.

The next nightly on `main`
([50818561964](https://github.com/weaselandfox/sol/actions/runs/50818561964), 05eb3d8, dispatched by
hand) passed both jobs on its first try, and no test reached the limit.

## Acceptance evidence

Measured on 2026-12-21. Local numbers are from the maintainer's Mac (10 cores, load 3–4, other
work light), on 2445114 or de3ac57, which differ only in the proof's log files and a comment.
Runner numbers are from GitHub's `xcode-27` image.

| Criterion (spec 0) | Met | Evidence |
|---|---|---|
| `check.sh` selects through the coverage map; an unmapped code file forces a full run; docs only runs smoke | yes | `check.sh` on de3ac57: all checks passed (112 of 112 e2e tests in 62.9 s, median 202 ms; map rebuilt; 9 changed tests 20×, 180 of 180). `--plan --base HEAD` with one edit each: `translator.ts` 25 of 112 tests; `weather.ts` all 112 ("not in the map"); `analysis.md` 11, the smoke set |
| Full suite under 2 min, median under 0.5 s | yes | 20 local runs: 61–65 s for 112 tests, median 193–225 ms a run. On a runner the burn-in's runs took 84–126 s, median 351–502 ms, and other full runs that day 119–127 s: a few just over the limits, which are about the Mac |
| The user keeps working: no focus, keys, `~/.config/sol` or clipboard touched | yes | `spike.test.ts` samples the frontmost app and fails if an instance ever was it or had a key window; private pasteboard and recorded effects (`PROTOCOL.md`); the driver refuses the real config root (`guardConfigRoot`) |
| Zero flakes: 20 consecutive full runs in random order | yes | Local, `e2e-burnin.sh 20` on 2445114: 20 of 20 runs, 2240 of 2240 tests. Runner, on 16a81b6: 20 of 20, 2200 of 2200 ([50790599837](https://github.com/weaselandfox/sol/actions/runs/50790599837)). With the 15 s limit, 20 of 20 and 2240 of 2240 twice: locally (on 05eb3d8 before a last edit to a comment and docs) and in the nightly on `main` (05eb3d8, [50818561964](https://github.com/weaselandfox/sol/actions/runs/50818561964)). The flakes seen earlier are explained and fixed (settled, search, calculator); for the one at the time limit (above) the cause is likely, not proven |
| Every sabotage patch turns the suite red | **9 of 11** | Nightly on `main`, on the final bridge ([50818561964](https://github.com/weaselandfox/sol/actions/runs/50818561964), 05eb3d8): the 9 patches that must turn the suite red did (2 to 111 failing tests). 2 known survivors, `loadingbar-js-driver` and `reset-skips-index-wait`: races no black-box test catches reliably ([`e2e-step6.md`](e2e-step6.md) → *The two known survivors*). That night `loadingbar-js-driver` did turn it red: the app died in one emoji test, which fits its rare crash (the app's log wasn't kept, so not confirmed). It stays marked: one red doesn't make it reliable |
| Acceptance tests for specs 1–5 exist and fail for the right reason | yes | `bun test e2e/acceptance --path-ignore-patterns=`: 26 of 35 fail, 9 pass, as step 3 recorded with the reason per spec ([`e2e-step3.md`](e2e-step3.md)). The 9 already hold today; they are the exemptions of `--prove` |
| Characterization tests for every area in § C; `@smoke` under 15 s | yes | 11 files in `e2e/characterization/`; `e2e-run.sh e2e -t @smoke`: 11 tests in 10.8 s |
| No test imports `src/` or asserts on `state`; `PROTOCOL.md` is complete | yes | `check.sh` rejects both. `PROTOCOL.md` describes protocol 7. That a native app can run the suite from it alone is untested until one exists |
| CI on pull requests, `main` and nightly, green | yes | Branch pushes: [50790601359](https://github.com/weaselandfox/sol/actions/runs/50790601359), [50794485112](https://github.com/weaselandfox/sol/actions/runs/50794485112), both green on their first try. `main`: [50805491192](https://github.com/weaselandfox/sol/actions/runs/50805491192), green on its first try (112 of 112). Nightly: both jobs green on the branch (above); on `main` the burn-in passed (20 of 20) and the sabotage job failed ([50805549444](https://github.com/weaselandfox/sol/actions/runs/50805549444), *The time limit* above); with the limit fixed, the push run [50818562732](https://github.com/weaselandfox/sol/actions/runs/50818562732) and both nightly jobs [50818561964](https://github.com/weaselandfox/sol/actions/runs/50818561964) are green on their first try. Pull request: spec 1\'s [50839265481](https://github.com/weaselandfox/sol/actions/runs/50839265481), green on its first try |
| The bridge isn't in a Release build | yes, the native side | A Release build of de3ac57 (unsigned): 0 `E2EBridge` symbols and no `SolBridgePort` string in its binaries, against 749 and 2 in the E2E app, so it opens no port. `check.sh` checks on every run that `SOL_E2E` is set in the E2E configuration only. The JS half (`src/testing/`) is in every bundle, as designed ([`e2e-step2.md`](e2e-step2.md)): `install.ts` starts it only when the native side says it is the E2E build |

Red→green proof (§ F): the demo above, repeated on the final code after the review's fixes: exit 0,
1 of 1 red → green. OS smoke: 4 of 4 in both branch runs.

## Still open after part 2

- Requiring the jobs as status checks is a repository setting for the maintainer.
- A flake found in CI needs a person or an agent to open the issue and the quarantine entry.
- **The first pull request to run the workflow** was spec 1's
  ([50839265481](https://github.com/weaselandfox/sol/actions/runs/50839265481)): green on its first
  attempt, on the merge with `main`, with the burn-in and the OS smoke.
- **`click` has no deadline from arrival**, unlike `key`, `type`, `show` and `hide`: it settles
  first, so with the main thread blocked past the driver's 5 s it could still click late, into a
  later step. Not seen; the fix is the same as protocol 7's.
- **Two known sabotage survivors** (above). The maintainer accepted both on 2026-12-21: no action.
  Spec 6 has since removed one, `reset-skips-index-wait`, with file search.
- **The search race for real users** is fixed in the app for Enter and Escape in the search, unless
  a result is showing. After a hide from another screen, text typed while the app is still busy can
  be lost; after a hide with a result showing, or one that native starts (the hotkey, clicking away,
  pasting), it can be lost or land behind the old text, as before ([`e2e-step5.md`](e2e-step5.md) →
  *The app's guard*, "Still exposed").
- The workflows were checked with a YAML parser and the tests above, not with `actionlint`.
