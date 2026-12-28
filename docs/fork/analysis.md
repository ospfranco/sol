# Sol (fork of ospfranco/sol): codebase analysis

Written 2026-12-19, at fork time. Remotes: `origin` = `weaselandfox/sol`, `upstream` = `ospfranco/sol` (push disabled).
Upstream base: `6b8ebd5` (2026-12-01, version 2.1.365 / build 574). The fork's own first commit is `7044206` "Fork setup" (FORK.md, gitleaks hooks, setup script). Where this describes Sparkle, Sentry uploads or the team id, it is upstream's state; what the fork changed is in `FORK.md` → *What the fork changes*. Window management, the calendar, the scratchpad, *Kill process*, the hyper key, *Hide/Restore Notch*, file search, the clipboard manager, media key forwarding, the flight lookup, a few commands and unused code were removed from the fork on 2026-12-23 ([spec 6](specs/06-lean.md)) and are left out below.

Paths are relative to the repo root. Line numbers are from the tree at the time of analysis.

---

## 1. Architecture

### 1.1 The layers

```
index.js -> src/app.tsx -> StoreProvider(root) -> containers/root.container.tsx -> widgets/*
                               |
                     src/store.ts (root store: ui, keystroke, scripts, emoji)
                               |
          src/lib/SolNative.ts  (one JS facade over TWO native channels)
           |                                   |
  NativeModules.SolNative (RCTEventEmitter)    global.__SolProxy (JSI host functions)
  macos/sol-macOS/lib/SolNative.swift + .mm    macos/sol-macOS/lib/JSIBindings.mm
           |                                   |
       Swift managers/helpers: PanelManager, HotKeyManager, ApplicationSearcher,
       ClipboardHelper, ToastManager, ...
```

- **RN setup.** react-native-macos 0.81.7 with Fabric on (`macos/Podfile` `fabric_enabled => true`, Info.plist `RCTNewArchEnabled`), but **bridgeless is off** (`AppDelegate.swift` `bridgelessEnabled() -> false`). The JSI install relies on the old `RCTCxxBridge` (`SolNative.mm:12-27`). Hermes is on. Two local patches: `patches/react-native-macos@0.81.7.patch` (TextInput, Appearance, AnimatedScrollView) and `patches/react-native-restart-newarch@1.0.85.patch`, applied by bun's `patchedDependencies` (`package.json`).
- **App boot (native).** `AppDelegate.applicationDidFinishLaunching` (`AppDelegate.swift`) starts React Native with an `RCTReactNativeFactory` (no window of its own), creates the RN root view, puts it inside the custom `Panel` via `PanelManager.shared.setRootView`, and shows the panel. Sparkle's `SPUStandardUpdaterController` is created in `init()` with `startingUpdater: false`, so it never looks for updates. The app is `LSUIElement` (no Dock icon).
- **App boot (JS).** `index.js` registers `App` (`src/app.tsx`). `src/config.ts` is imported for its side effects: it sets up Sentry in release builds (DSN from gitignored `src/env.ts`). `src/store.ts:29-49` builds the root store eagerly at import time (`export const root = createRootStore()`). Each store sets up its own native listeners in its factory.

### 1.2 JS <-> native channels

1. **Classic module `SolNative`** (an `RCTEventEmitter`). Swift `macos/sol-macOS/lib/SolNative.swift`, ObjC export table `macos/sol-macOS/lib/SolNative.mm:29-113`. These methods are async (promise or fire-and-forget): AppleScript/bash execution, paste/insert to the frontmost app, toasts, hotkey registration, launch at login, and so on. Constants: `accentColor` and `OSVersion` (`SolNative.swift:20-27`).
2. **JSI `global.__SolProxy`** installed by the synchronous `install()` (`SolNative.mm:12-27` -> `JSIBindings.mm:55-820`). These functions are synchronous or return promises created through `AsyncJS.h`: `setHeight`, `resetWindowSize`, `hide/showWindow`, fs (`ls`, `exists`, `readFile`, `writeFile`, `mkdir`, `keepCopy`), `getWifiPassword`, `getWifiInfo`, `getApplications`, `createFolderWatcher` (a JSI HostObject in `FolderWatcherJSI.mm`), `log`, `userName`. Registered at `JSIBindings.mm:783-817`. Types are in `src/globals.d.ts:50-110`.
3. **Events native -> JS.** `SolEmitter` singleton (`macos/sol-macOS/lib/SolEmitter.swift`) dispatches through the RCTEventEmitter only while JS listeners exist (`hasListeners`, toggled in `SolNative.swift:30-36`). Supported events (`SolNative.swift:47-60`): `keyDown`, `keyUp`, `onShow`, `onHide`, `hotkey`, `applicationsChanged` (emitted, but the JS listener is commented out at `ui.store.tsx:1388-1391`).
4. **`src/lib/SolNative.ts`** wraps both channels in one class (`solNative` singleton). Every native call has to be declared and assigned by hand here (`SolNative.ts:3-128` declarations, `130-238` assignments).

### 1.3 Keyboard handling (important to understand before changing UX)

The JS `TextInput` does **not** handle navigation keys. `HotKeyManager.init` installs an `NSEvent` **local** monitor (`HotKeyManager.swift:35-110`) that forwards every keyDown to JS as a `keyDown` event, and **swallows** Esc, arrows, Enter and Tab (`handledKeys`, line 6), plus Ctrl+J/K/N/P and Cmd+1-9. Flag changes (Cmd, Shift, Ctrl) are sent as synthetic keyDown/keyUp events (lines 112-178). JS can toggle whether the left and right arrows are captured (`turnOn/OffHorizontalArrowsListeners`).

All key logic lives in one large switch in `src/stores/keystroke.store.ts` (862 lines), keyed by macOS virtual keycodes (36 Enter, 53 Esc, 123-126 arrows, 48 Tab, 51 Delete, 14 "e", 55/60/59 modifiers), with a nested switch on `root.ui.focusedWidget`.

### 1.4 Global hotkey and panel window (native)

- **Panel.** `macos/sol-macOS/views/Panel.swift`: an `NSPanel` with `.nonactivatingPanel`, `.floating` level, `canJoinAllSpaces` + `fullScreenAuxiliary`, vibrancy `NSVisualEffectView` (`.headerView` material). It **hides itself on `windowDidResignKey`** (line 46), which is how "click outside closes Sol" works.
- **PanelManager** (`managers/PanelManager.swift`): fixed `baseSize` 700x450 (line 9). `showWindow` (lines 23-40) picks the screen (frontmost window's screen through AX + `ScreenDetector`, or the screen with the mouse), positions the panel 30% above center, makes it key, and emits `onShow`. `hideWindow` emits `onHide`. JS drives the height: `root.container.tsx` `onLayout` -> `ui.setWindowHeight` -> JSI `setHeight` -> `PanelManager.setHeight` (lines 57-80). The width is never variable.
- **HotKeyManager** (`managers/HotKeyManager.swift`): uses the `HotKey` pod (Carbon `RegisterEventHotKey`).
  - Main toggle: starts as Cmd+Space (line 19) and is replaced by `SolNative.setGlobalShortcut` (`SolNative.swift:164-185`), which **only supports Cmd/Opt/Ctrl + Space**. JS defaults to `option` (`ui.store.tsx:298`).
  - Settings hotkey Cmd+, is global but paused while the panel is hidden (`PanelManager.swift:24,44`).
  - User shortcuts: `updateHotkeys` (lines 183-236) parses strings like `control+option+left` into `HotKey`s and fires `hotkey {id}` on **key up** (line 229). JS `ui.onHotKey` (`ui.store.tsx:1185-1229`) resolves the id to an item and runs it.
- **Toasts / shell output.** `ToastManager` + `ToastView`/`ShellOutputView` are separate native floating windows. Bash scripts stream their output into a native panel (`ShellHelper.swift`).

### 1.5 Stores (`src/stores/*`)

| Store | File | Owns |
|---|---|---|
| `ui` | `ui.store.tsx` (1394 lines) | Almost everything: `focusedWidget`, `query`, `selectedIndex`, apps, custom items, bookmarks, translation results, temporary results (calculator, units, timezones, IP), all settings, frequencies and selection timestamps (ranking), query history, keyboard recorder state, confirm dialog, persistence to config.json/state.json, appearance-change restart. |
| `keystroke` | `keystroke.store.ts` (862) | Global key dispatch (see 1.3), Enter actions per widget, modifier state. |
| `emoji` | `emoji.store.tsx` (187) | Emoji catalog (`lib/emojis.ts`, 17.6k lines) + symbols, macOS-version filtering, skin tone, frequently used, 7-column grid. Search by Slack shortcode and keyword (`lib/emojiSearch.ts`, fork spec 5), and what Enter does with an emoji (paste, or copy with ⌘ or ⌥), for the picker and the main search. |
| `scripts` | `scripts.store.tsx` (77) | Loads `~/.config/sol/scripts/*.sh|*.applescript` with `# name:` / `# icon:` metadata, watched with the JSI folder watcher. |
| helpers | `ui.store.helpers.ts` (557) | Pure functions: calculator normalization (EU decimals), unit and timezone parsing, match tiers, bookmark traversal. Good unit-test targets. |
| static items | `items.tsx` (842), `systemPreferences.tsx` (292) | The built-in command list (`createBaseItems`) and the System Settings panes. |
| persistence | `config.ts` (file I/O), `persisted-config.ts` (the table of saved values) | See section 4. |

### 1.6 Widget / screen model (`src/widgets`)

There is no router. `ui.focusedWidget` (enum `Widget`, `lib/item.ts`) selects one subtree in `src/containers/root.container.tsx:20-109`. Values: `SEARCH` (default), `EMOJIS`, `CREATE_ITEM`, `ONBOARDING`, `TRANSLATION`, `SETTINGS`. `GOOGLE_MAP` is referenced in keystroke code but has no rendered widget. Settings is a sidebar plus pages in `widgets/settings/` (general, items, translate, scripts, access, about). The confirm dialog is an overlay in the root container driven by `ui.confirm(...)`.

### 1.7 The search pipeline

1. `MainInput` (`components/MainInput.tsx`) -> `ui.setQuery` (`ui.store.tsx:738-808`):
   - resets the selection and the temporary result;
   - only in SEARCH: tries **timezone conversion** -> **unit conversion** -> **calculator** (`lib/calculator.ts` in the fork, `expr-eval` upstream) -> literal `ip` (`getWifiInfo`).
2. The computed `ui.items` getter (`ui.store.tsx:524-588`) concatenates `apps + baseItems (incl. system prefs) + customItems + scripts + bookmarks`.
   - With an empty query it returns everything, most used first (frecency), then alphabetically.
   - Otherwise `rankItems` (`lib/searchRanking.ts`, fork spec 4) matches name, localizedName and alias and sorts: strong matches (exact, prefix, word start, initials) before loose ones (letters in order), then frecency, kind of match, name. The items' normalized text is prepared once per list (`ui.searchEntries`). It then prepends an "Open URL" pseudo item (when the query looks like a URL) and the temporary result row.
   - Fork spec 5: when the query is a `:shortcode` (`ui.isEmojiMode`: a colon and two or more characters), `ui.items` holds only emoji (`emoji.suggestions`), `setQuery` skips the conversions above, and without a match the list shows a "No emoji" row that does nothing.
3. `ui.searchItems` filters out `disabledItemIds`. `SearchWidget` renders it with `LegendList`.
4. Enter (`keystroke.store.ts:121-430`, SEARCH branch ~252-428): emoji mode (fork spec 5) -> paste, ⌘ copy, ⌥ copy the shortcode. Otherwise: empty query -> Settings → Access when needed access is missing (fork) / getting-started page / nothing. Shift+Enter -> translate. Cmd+Enter or no results -> web search (`lib/searchEngines.ts`); without results the list shows a row for it (`ui.webSearchItem`, fork spec 3). Temporary result -> copy. Otherwise record the selection, hide (unless `preventClose`), then `metaCallback` | `callback` | `openFile(url)` | custom item (AppleScript or URL).
5. One source has a separate widget: **emoji** (`lib/emojiSearch.ts`, then its own MiniSearch for categories and typos; the main list has them too in emoji mode).
6. **Apps.** JSI `getApplications` -> `ApplicationSearcher.getAllApplications` (`ApplicationSearcher.swift:264-338`) walks `/Applications`, `/System/Applications`, `~/Applications` (plus a few fixed CoreServices apps), resolves aliases and symlinks, and reads `kMDItemDisplayName` for the localized name. It is called at hydrate **and on every `onShow`** (`ui.store.tsx:878`). The last app list is cached in state.json (`apps` key) for instant search after login.

---

## 2. Feature inventory

| Feature | Where |
|---|---|
| App launcher (localized names, running state, initials alias) | `ApplicationSearcher.swift`, `ui.store.tsx:809-876`, `widgets/search.widget.tsx` |
| Ranking by match and frecency (fork spec 4) | `lib/searchRanking.ts`, `ui.store.tsx` (`searchEntries`, `items`, `recordItemSelection`) |
| Query history, the last 500 in the fork (Up in an empty field, again for older ones; in upstream, Up on the first row also replaces typed text) | `keystroke.store.ts` up-key default branch, `ui.store.tsx` (`addToHistory`, `setHistoryPointer`, `recalledQuery`), `lib/searchHistory.ts` |
| Calculator (`lib/calculator.ts`; upstream: expr-eval; EU decimal commas) | `ui.store.tsx:785-799`, `ui.store.helpers.ts` `normalizeCalculatorQuery`/`formatExpressionResult` |
| Unit conversion (convert-units) | `ui.store.helpers.ts` `parseUnitConversion` |
| Timezone conversion (chrono/luxon) | `ui.store.helpers.ts` `parseTimezoneConversion` |
| Show IP (`ip`) | `ui.store.tsx:801-806`, `JSIBindings.mm` `getWifiInfo` |
| Open URL typed in the bar | `ui.store.tsx:565-582`, `lib/webAddress.ts` |
| Web search fallback (Google/DDG/Bing/... or custom `%s` URL) | `lib/searchEngines.ts`, `keystroke.store.ts` SEARCH branch, settings `general.tsx` |
| Google Translate (2 or 3 languages, Shift+Enter) | `lib/translator.ts` (unofficial translate.google endpoint), `widgets/translation.widget.tsx`, `settings/translate.tsx`, `lib/languages.ts` |
| Custom items, called "Quick Links" (URL or AppleScript, icon, color, alias; Cmd+E edit, Shift+Del delete) | `widgets/createItem.widget.tsx`, `ui.store.tsx:644-659`, `settings/items.tsx` |
| User scripts (`~/.config/sol/scripts/*.sh|.applescript`, `# name:`/`# icon:`), live reload | `stores/scripts.store.tsx`, `settings/scripts.tsx`, `ShellHelper.swift` (zsh -l, output panel) |
| Per-item global shortcuts + recorder + "search by shortcut" + defaults | `lib/shortcuts.tsx:53-69`, `ui.store.tsx:1231-1329`, `HotKeyManager.updateHotkeys`, `views/KeyboardShortcutRecorderView.swift`, `settings/items.tsx` |
| Disable items | `ui.store.tsx:663-679`, `settings/items.tsx` |
| Browser bookmarks: Safari (needs Full Disk Access), Chrome, Brave, Vivaldi, Edge; the fork shows the icons these have on disk | `ui.store.tsx:991-1094`, `BookmarkHelper.swift`, `BrowserIcons.swift` |
| System Settings panes as items | `stores/systemPreferences.tsx` |
| Emoji by `:shortcode` in the search bar (fork spec 5) | `lib/emojiSearch.ts`, `lib/slackShortcodes.ts` (generated by `scripts/slack-shortcodes.js`), `emoji.store.tsx` (`suggestions`, `run`), `ui.store.tsx` (`isEmojiMode`), `widgets/search.widget.tsx` |
| Emoji picker (Emoji 17, macOS filtering, skin tone, favorites, symbols) | `stores/emoji.store.tsx`, `lib/emoji*.ts`, `lib/symbols.ts`, `widgets/emojis.widget.tsx` |
| Folder shortcuts (Downloads, Desktop, Applications, Pictures, Documents) | `items.tsx:484-556` |
| System commands: Sleep, Restart, Shut Down (confirm), Lock, AirDrop, Empty Trash, toggle dark mode | `items.tsx`, `DarkMode.swift` |
| "Paste as JSON" | `items.tsx:617-679` |
| Wi-Fi password copy/reveal (QR toast; needs Location permission) | `items.tsx:712-752`, `JSIBindings.mm:96-150`, `QRGenerator.swift` |
| Launch at login | `LaunchAtLogin` SPM (Legacy), `SolNative.swift:203-207` |
| Onboarding (choose Opt/Ctrl/Cmd+Space) and permissions bar (the fork: one bar for all needed access, `ui.isMissingAccess`, which opens Settings → Access) | `widgets/onboarding.widget.tsx`, `components/PermissionsBar.tsx`, `settings/access.tsx` |
| Quit (command, ⌘Q) and restart Sol (fork) | `items.tsx`, `Main.storyboard`, `SolNative.swift` (`quit`, `relaunch`) |
| Auto update (Sparkle; never started in the fork) | `AppDelegate.swift:25-32` |
| Toasts | `ToastManager.swift`, `ToastView.swift` |
| Reload config from disk | `settings/general.tsx:250-256` -> `ui.reloadJsonConfig` |
| Light/dark: restarts the JS runtime on an appearance change | `ui.store.tsx:1105-1127` |

---

## 3. Extension points (recipes)

### 3.1 New command in the main list (no native work)
1. Add an object to the array in `createBaseItems` in `src/stores/items.tsx` (copy e.g. `paste_as_json`): `id` (stable, used for frequencies, shortcuts and disabling), `name`, optional `alias`, `icon`/`iconImage` (`src/assets.ts`), `type: ItemType.CONFIGURATION`, `callback`, optional `metaCallback` (Cmd+Enter), optional `preventClose`.
2. If it should open a widget instead of hiding the panel when fired from a global shortcut, add its id to `itemsThatShouldShowWindow` (`ui.store.tsx`). One that asks to be confirmed (`ui.confirm`) shows Sol by itself.
3. Optionally give it a default shortcut in `defaultShortcuts` (`lib/shortcuts.tsx:53-69`).

### 3.2 New search source merged into the main list (e.g. Raycast-style "projects", SSH hosts, Notion pages)
1. Add a new `ItemType` value (`lib/item.ts`), or reuse `CUSTOM`/`BOOKMARK` and their rendering.
2. Own the data in a store. Either add a field to `ui` (like `bookmarks`) or create a new store (see 3.4) exposing `items: Item[]`.
3. Add it to the concatenation in **both** `get searchEntries()` **and** `onHotKey` (`ui.store.tsx`), which duplicates that list.
4. No index to update: `ui.searchEntries` is a MobX computed over the items, so a change to a source shows in the next search (since fork spec 4).
5. Rendering per type: `widgets/search.widget.tsx` `ItemRow` (lines ~100-270) switches on `item.type` for icons and subtitles.
6. Enter behavior: generic (`callback`/`url`) through `keystroke.store.ts` SEARCH branch. Type-specific handling goes in the same place.

### 3.3 New "temporary result" (inline answer row such as the calculator)
Add a parser in `ui.store.helpers.ts` returning a `TemporaryResult` (see `createTextTemporaryResult`), call it from `setQuery` (`ui.store.tsx:749-807`). Order matters because the first match wins. Copy-on-Enter is already generic (`formatTemporaryResultForClipboard`). Rendering is in `search.widget.tsx` around line 116. Unit-test it with `bun test` (pattern: `src/lib/searchEngines.test.js`).

### 3.4 New widget / screen
1. Add a value to `enum Widget` (`lib/item.ts`).
2. Create `src/widgets/<name>.widget.tsx` (copy `translation.widget.tsx`: `MainInput` with a back button + `selectedIndex`; `search.widget.tsx` has a `LegendList`).
3. Mount it in `containers/root.container.tsx` (a new `if (widget === Widget.X)` block).
4. Add an entry item that calls `store.ui.focusWidget(Widget.X)` with `preventClose: true` (`items.tsx`, e.g. `emoji_picker`).
5. Keyboard: add `case Widget.X` branches in `keystroke.store.ts` for Enter (36), Up/Down (126/125) and Esc (53, which falls back to "clear query + go to SEARCH").
6. If it needs its own state, create `src/stores/x.store.ts` with the factory pattern (`createXStore(root)` + `makeAutoObservable`), register it in `src/store.ts` (interface + factory + `cleanUp`).
7. To open it from a global hotkey or `onShow({target})`, extend the `onShow` switch (`ui.store.tsx:880-897`).

### 3.5 New setting
1. Add a line to `UI_VALUES` in `src/stores/persisted-config.ts`: `setting(default, parser)` for `config.json` (the user's settings), `memory(default, parser)` for `state.json` (what Sol remembers itself). The parser returns `undefined` for a value of the wrong type. Loading, reloading and saving follow from this line.
2. Add the field to the `ui` store (`searchEngine: savedDefaults.searchEngine`; the types fail without it) and a setter action.
3. If it has a native side effect, apply it in `load()` in `ui.store.tsx` and in the setter.
4. Add it to the files in `src/stores/saved-files.test.js`.
5. UI: add a row to `widgets/settings/general.tsx` (`MySwitch`, `Dropdown`, `SelectableButton` components exist).
6. Another store saves with `save(file, json)` from `persisted-config.ts`, as the emoji store does; add its key to `VALUES` there.

### 3.6 New native capability
- **Async method** (simplest): add `@objc func foo(...)` in `SolNative.swift`, export it with `RCT_EXTERN_METHOD(foo : ...)` in `SolNative.mm`, declare and assign it in `src/lib/SolNative.ts` (both the field and the constructor assignment). Use `DispatchQueue.main.async` for UI/AX work.
- **Sync or high-frequency method**: add a `HOSTFN("foo", [...])` in `JSIBindings.mm` (the macro is in `SolMacros.h`), register it with `module.setProperty(rt, "foo", ...)` (around line 785), type it in `src/globals.d.ts` `__SolProxy`, and wire it in `SolNative.ts`. For async work use `makePromise(rt, callInvoker, ...)` as in `getApplications` (`JSIBindings.mm`). Swift classes must be `@objc` to be visible through `sol-Swift.h` / `sol_debug-Swift.h` (`JSIBindings.mm:13-17`).
- **New event**: add a method to `SolEmitter.swift`, add the name to `supportedEvents` (`SolNative.swift:47-60`), and `solNative.addListener("name", ...)` in a store (remove it in `cleanUp`).
- **New pod or SPM dependency**: `macos/Podfile` then `bun pods`. LaunchAtLogin comes from SPM in the pbxproj.
- **New entitlement or usage string**: `macos/sol-macOS/sol-macOS.entitlements` (the one actually used by both configs, pbxproj lines 674/714) and `Info.plist`. `sol.entitlements` is unused.

### 3.7 New user script (no code change)
Drop `foo.sh` or `foo.applescript` into `~/.config/sol/scripts/` with `# name: Foo` and `# icon: 🚀` header lines. It shows up live. Only `.sh` and `.applescript` are allowed (`scripts.store.tsx:36-41`). Extending to `.py` etc. is a one-line change, but they would still run through `zsh -l -c <content>`.

---

## 4. Persistence

**There is no MMKV, AsyncStorage or app-level UserDefaults.** (The only UserDefaults use is reading `AppleInterfaceStyle` in `DarkMode.swift:9`.)

| Data | Location | Code |
|---|---|---|
| User config (portable: languages, global shortcut, showWindowOn, launchAtLogin, searchEngine, emojiSkinTone, customSearchUrl, shortcuts, bookmarks toggle, customItems, disabledItemIds, ...) | `~/.config/sol/config.json` | `src/stores/persisted-config.ts` (`UI_VALUES`), `config.ts` |
| Runtime state: frequencies, selectionTimestamps, openingTimestamps (the last 10 openings per item, fork spec 4), history (the last 500 searches in the fork), onboardingStep, cached apps list, plus the sub-object `emoji` (frequently used) | `~/.config/sol/state.json` | the same |
| User scripts | `~/.config/sol/scripts/` | `config.ts:4`, `scripts.store.tsx` |
| Launch at login | LaunchAtLogin-Legacy helper (SMLoginItem) | `SolNative.swift:203-207` |
| TCC permissions (Accessibility, Location, Full Disk Access, Automation) | keyed by bundle id: `com.ospfranco.sol` (release) / `com.ospfranco.sol.debug` (debug) | pbxproj lines 696, 735 |

Notes:
- Paths are built as `/Users/${userName}/...` (`config.ts:3`, `ui.store.tsx:135-142`) instead of `$HOME`. This breaks for home directories outside `/Users`.
- All of these locations **ignore the bundle id**. A debug build, a fork build and an installed upstream Sol all share `~/.config/sol`. Running the fork next to the upstream Sol means both mutate the same config and both register the same global hotkeys.
- **Loading** (`loadSaved`, called by `load` in `ui.store.tsx`): at launch, with *Reload Config*, and when the panel opens or an item's global shortcut is pressed and the text of a file isn't what Sol last read or wrote. So Sol has edits by hand before anything can be changed in it. Opening by itself writes nothing, except to move old values out of `config.json` (after a copy, if `state.json` has other ones); what Sol would complete in the file (a default, an id) goes in with the next change.
- **Saving** (`save`): each file is written only when a value of its own changed, and then only the changed values are put into what is on disk at that moment. A value that also changed on disk meanwhile is replaced by Sol's after a copy of the file, with a toast; without a copy it isn't replaced. Defaults never replace what is in a file that was missing or unreadable at launch. A file that is a symbolic link stays one (`FS.writeFile`).
- **A file that can't be read** (broken JSON, not UTF-8, no access) is copied, and a toast says so. `config.json` is then left alone until it is repaired; `state.json` starts anew once there is a copy. A value of the wrong type gets its default and a wrong entry in a list or map is left out, also after a copy; without a copy they stay in the file.
- **Copies** (`FS.keepCopy`) are `config.backup-<time>.json` and `state.backup-<time>.json` next to the file, for the user only. The same text is copied once, and the newest five per file stay.
- `config.json` is the "dotfile-friendly" part and could be synced or committed. `state.json` is machine-local.

---

## 5. Build & dev

### 5.1 Tooling
- `mise.toml`: `bun = "latest"`, `ruby = "3.3"`, plus a `postinstall` hook running `bun install && gem install bundler && bundle install && bun pods` (needs `mise settings experimental=true`; README says `mise plugin add cocoapods`).
- `Gemfile`: `fastlane`, `cocoapods` (unpinned in the Gemfile; `Gemfile.lock` pins them).
- Xcode with a macOS 14 deployment target (`MACOSX_DEPLOYMENT_TARGET = 14.0` for the app target; the project-level 10.15 is overridden). Swift 5.
- Pods (`macos/Podfile`): RN macOS, `Sparkle` (2.9.5), `HotKey` (0.2.1), RNSentry 8.7.0 / Sentry 9.8.0 (autolinked). SPM: `LaunchAtLogin-Legacy` pinned to one commit in the fork (upstream follows its branch `main`).

### 5.2 Scripts (`package.json`)
- `bun start`: Metro.
- `bun macos`: `react-native run-macos --scheme debug` (builds the `sol-debug` product, bundle id `com.ospfranco.sol.debug`, JS from Metro).
- `bun typecheck`: `tsc --noEmit` (**4 errors** at fork time, 2 now: `widgets/emojis.widget.tsx` and `widgets/settings/items.tsx`, LegendList `className` typing).
- `bun pods`: deletes Podfile.lock (!), runs `pod install`, resolves SPM.
- `bun dev`: runs `bundle exec fastlane dev`, but **there is no `dev` lane** in `fastlane/Fastfile`, so this is broken.
- `bun release`: `fastlane release` (author-specific, see 5.5).
- `bun bump`: `scripts/bump-version.sh` (npm version patch, PlistBuddy bump of `CFBundleVersion`, then **git commit + push + tag + push tags**; dangerous to run casually).
- `bun permissions:reset`: `tccutil reset` for `com.ospfranco.sol`.
- No `test` or `lint` script. Tests run with `bun test src/lib` (63 pass, 3 files).

### 5.3 Schemes and signing
- Shared schemes: `macos/sol.xcodeproj/xcshareddata/xcschemes/debug.xcscheme` and `release.xcscheme`.
- Debug: `PRODUCT_NAME = sol-debug`, `PRODUCT_BUNDLE_IDENTIFIER = com.ospfranco.sol.debug`. Release: `sol` / `com.ospfranco.sol` (pbxproj 696-697, 735-736).
- `CODE_SIGN_STYLE = Automatic`, `CODE_SIGN_IDENTITY = Apple Development`, `ENABLE_HARDENED_RUNTIME = YES`, `CODE_SIGN_ENTITLEMENTS = sol-macOS/sol-macOS.entitlements`. Upstream `DEVELOPMENT_TEAM = 24CMR7378R` (Oscar Franco). The fork uses its own team id.
- Entitlements used (`sol-macOS.entitlements`): apple-events automation and location (the fork took out the ones that only count in a sandbox). **Not sandboxed** (no app-sandbox key), which is required for AX, reading browser bookmark files, etc.
- Version: `CFBundleShortVersionString 2.1.365`, `CFBundleVersion 574` hard-coded in `Info.plist` (pbxproj `MARKETING_VERSION 1.1.0` is unused).
- Build phases: Sentry `sentry-xcode.sh` around the bundle step (uses `$PROJECT_DIR/sentry.properties`, gitignored), `sentry-xcode-debug-files.sh` (dSYM upload), the LaunchAtLogin helper copy, and Metro packager start. Without `sentry.properties`, release builds may fail or warn at the upload step; set `SENTRY_DISABLE_AUTO_UPLOAD=true` for fork builds.

### 5.4 Sparkle and Sentry config
- **In the fork `Info.plist` has no `SUFeedURL` and Sparkle is never started.** Upstream: `SUFeedURL = https://raw.githubusercontent.com/ospfranco/sol/main/releases/appcast.xml`, `SUPublicEDKey` (Oscar's EdDSA public key). `releases/appcast.xml` and `releases/old_updates/*.delta` are upstream's feed, committed in the repo. `scripts/appcast.js` rewrites enclosure URLs to `github.com/ospfranco/sol/releases/download/...`.
  - **Why:** a fork build with the feed keeps checking upstream's. When upstream ships a newer version, Sparkle will offer it, and because the EdDSA key matches, it will most likely install upstream's binary **over the fork** and erase local changes. Fix: point `SUFeedURL` at your own feed (or remove it and disable checks with `SUEnableAutomaticChecks=false`), generate your own EdDSA keypair with Sparkle's `generate_keys` (keep the private key in the login Keychain, never in the repo), and replace `SUPublicEDKey`.
- Sentry: `src/config.ts:18-25` calls `Sentry.init({dsn: SentryDSN})` in release builds only. The DSN comes from gitignored `src/env.ts` (fork template: `src/env.example.ts`, empty DSN = off). In dev it calls `Sentry.setUser({email: 'ospfranco@gmail.com'})` (author email). The native Swift code calls `SentrySDK.capture` in `ApplicationSearcher.swift`; that is a no-op without init. `sentry.properties` (auth token for uploads) is gitignored and not present.

### 5.5 Everything tied to the original author
- Bundle ids `com.ospfranco.sol(.debug)` (pbxproj 696, 735; `fastlane/Appfile:1`; `package.json` `permissions:reset`).
- Team id `24CMR7378R` (pbxproj 680/720 upstream; `fastlane/Fastfile:38` `asc_provider`).
- Emails: `ospfranco@protonmail.com` (`fastlane/Appfile:2`, `Fastfile:12,37`), `ospfranco@gmail.com` (`src/config.ts:24`).
- Paths: `/Users/osp/Developer/sol/` (`Fastfile:22`).
- Sparkle feed and key (`Info.plist:68-71`), `releases/` folder, `scripts/appcast.js:27`, `Fastfile:48,57` (`repository_name: "ospfranco/sol"`, which is where releases get published).
- `pingme` CLI calls in the Fastfile (author's notifier).
- URLs in the UI: getting-started page `https://sol.ospfranco.com/getting_started` (`keystroke.store.ts:287-290`, opened on the first empty Enter), About page (`widgets/settings/about.tsx:25-38`: name, x.com, site), README links, `.github/FUNDING.yml`.
- `LICENSE` (MIT, Oscar Franco): keep it. It is required by the license.

---

## 6. Tests and code quality

- **Tests:**
  - `src/lib/emojiCompatibility.test.js`, `emojiSkinTones.test.js` and `searchEngines.test.js` use `bun:test`. Run them with `bun test src/lib`: 63 pass.
  - `tests/screen-selection/{main.swift,Stubs.swift}` is a standalone Swift harness for `ScreenDetector` with stubbed `NSScreen` (compiled together with the production file; no script wires it up). Upstream removed its runner script in Nov 2026 (`Remove screen selection test script`).
  - No Jest config despite `babel-jest`/`@types/jest`. No UI or E2E tests. No CI upstream (the fork added `.github/workflows/secret-scan.yml`).
  - Best candidates for new tests: `ui.store.helpers.ts` (pure), `lib/shortcuts.tsx` normalization, `persisted-config.ts` (with a mocked `solNative`).
- **TypeScript:** extends `@react-native/typescript-config` (`strict: true`). `paths: {"*": ["./src/*"]}` plus babel `module-resolver` give bare imports (`import {useStore} from 'store'`). 4 current errors (section 5.2). Liberal use of `any` (biome `noExplicitAny` is off).
- **Lint/format:** `biome.json` (only 2 rule tweaks) **and** `.prettierrc` (no semicolons, single quotes) coexist. Files are mixed: older ones in prettier style (`root.container.tsx`, `shortcuts.tsx`, `translator.ts`), newer ones in biome style (tabs, double quotes). `biome lint src`: 27 errors, 55 warnings (mostly unused imports, `useImportType`, `noTsIgnore`). `biome format src`: 41 files not formatted. Pick one formatter (biome) and do a single formatting commit, ideally upstream-compatible to keep merges cheap.
- **Large files / hotspots:** `lib/emojis.ts` 17,665 (data), `ui.store.tsx` 1,394 (god store), `keystroke.store.ts` 862 (big switch with a lot of commented-out code), `items.tsx` 842, `JSIBindings.mm` 822.
- **TODO/FIXME:** only 1. `ui.store.tsx:1198` (onHotKey duplicates keystroke Enter logic). The real debt is undocumented (section 8).
- **Dead code:** `Widget.GOOGLE_MAP` branches, `FileConstants.swift`, `FileManager.extension.swift`, and the commented-out `applicationsChanged` listener.
- **Duplication:** item-list assembly (`ui.store.tsx:525-531` vs `1186-1192`), Enter execution (`keystroke.store.ts` vs `ui.onHotKey`).

---

## 7. Upstream activity

- 920 commits on `main` since 2024-10-07 (history appears to have been restarted then). By year: 149 (2024), 495 (2025), 274 (2026). Monthly in H2 2026: Jun 17, Jul 16, Aug 24, Sep 26, Oct 17, Nov 15, Dec 1. Last upstream commit: 2026-12-01 ("Update fastlane"). Last release: 2.1.365 on 2026-11-30.
- Bus factor of about one: Oscar Franco wrote 237 of ~280 commits in 2026. The rest are drive-by PRs (VEXLIN emoji work, ChoSeongmin1128 localized app names, chekalsky calculator/symbols, jwilges Ctrl+N/P, IgorDuino/jleni screen and Dock handling, andples restart crash, several PRs authored with Claude). He releases often (patch bump per merge batch, `2.1.3xx`) and merges community PRs quickly.
- Recent themes (2026): search ranking and localization (prefix beats fuzzy, localized app names and normalization), emoji catalog and skin tones, calendar (Agenda command, calendar selection), multi-monitor/screen detection and Dock-aware window actions, IME/Enter composition fixes, Wi-Fi password fixes, stability of the dark-mode restart, Hyper key/hidutil fix, clipboard fuzzy search, config split into config.json + state.json, app search at login (cached apps), a lot of fastlane churn.
- Remote branches (`git branch -r`): `upstream/main`; `upstream/oscar/image-support-in-clipboard` (2025-05, fully merged, 0 ahead); `upstream/oscar/selection` (2026-04, 1 commit ahead "selection via prop"); `upstream/selection-via-ref` (2026-04, 2 ahead); `upstream/restore-notch-wallpaper` (2026-04, 0 ahead). All are stale. `origin/main` is the fork.
- Sync strategy: upstream does not touch `Info.plist`/pbxproj often, except the version bump (`Info.plist` `CFBundleShortVersionString`/`CFBundleVersion` change every release, and `releases/appcast.xml` changes every release). Keep fork-specific edits to those files minimal or isolated so `git merge upstream/main` stays mechanical. Expect conflicts on `releases/` if you ever publish your own appcast in the same path.

---

## 8. Likely rough edges (with pointers)

### Search / indexing
1. *File search: removed (spec 6).*
2. *File search: removed (spec 6).*
3. *File search: removed (spec 6).*
4. *File search: removed (spec 6).*
5. **Full app rescan on every panel show.** `onShow` -> `getApps()` (`ui.store.tsx:878`) walks all app dirs and calls `MDItemCreateWithURL` per app (`ApplicationSearcher.swift:264-338`), then `updateApps` replaces the list, so its search text is prepared again (`ui.searchEntries`). The FSEvents watcher plus the `applicationsChanged` event already exist; the JS listener is commented out (`ui.store.tsx:1388-1391`).
6. **MiniSearch staleness: fixed in the fork** (spec 4) for the main list, which no longer uses MiniSearch: it searches the store's own items, so what is reloaded or edited there is what runs. Still true: bookmark ids are `${title}_${browser}_${index}` (`getSafariBookmarks`, `getChromiumBookmarks`), so they are unstable, and a bookmark's usage is lost when its position changes.
7. **Bookmarks refresh only while Full Disk Access is missing.** On show, `getFullDiskAccessStatus` (which calls `getBookmarks`) runs only `if (!store.hasFullDiskAccess)` (`ui.store.tsx:908-910`). After FDA is granted, bookmarks never refresh until restart. Only the `Default` Chromium profile is read (lines 997-1002); Arc and Firefox are not supported.
8. *The flight lookup: removed (spec 6).*
9. **Bookmark icons from Google: fixed in the fork.** Upstream asks `google.com/s2/favicons`, then the site itself (`components/Favicon.tsx`). The fork reads the icons the browsers have on disk (`BrowserIcons.swift`): Chromium's `Favicons` database next to `Bookmarks`, Safari's `~/Library/Safari/Favicon Cache/` (`favicons.db`, and files named after the MD5 of the icon's id). It reads a copy of the database, since a running browser may hold it locked. Icons are read once per bookmark while Sol runs (`ui.getBookmarkIcons`), so an icon the browser gets later shows after a restart. Files that couldn't be read are tried again after ten minutes. Quick links only ever show the icon chosen for them.
10. **Down-arrow bounds used the wrong list: fixed in the fork.** Upstream uses `root.ui.items.length` instead of `searchItems.length` (`keystroke.store.ts:719`), so the selection can run past the end when items are disabled.
11. **Ranking: fixed in the fork** (spec 4). One accidental selection could stick an item above better matches, and `hydrate` rounded small counts down to 0 when it rescaled counts above 100.

### Hotkeys / keyboard
12. **The global toggle only allows Cmd/Opt/Ctrl + Space** (`SolNative.swift:164-185`, `settings/general.tsx:49`). Cmd+Space collides with Spotlight and Ctrl+Space with the input-source switcher. There is no arbitrary-combo recorder for the main hotkey, although the recorder exists for items.
13. **Default item shortcuts collide with macOS:** `emoji_picker: command+control+space` is the system emoji viewer; `lock: command+option+q` (`lib/shortcuts.tsx:53-69`). Carbon hotkeys win silently.
14. **Item hotkeys fire on key-up** (`HotKeyManager.swift:229`). The main toggle from `setGlobalShortcut` uses keyDown, but the initial one uses keyUp (line 32).
15. *The hyper key: removed (spec 6).*
16. **The local key monitor swallows Esc/arrows/Enter/Tab globally inside Sol** (`HotKeyManager.swift:84-86`). Any new text field (settings, create item) must cope with Enter and Tab never reaching it.
17. Duplicate check in `setShortcut` compares normalized strings only (`ui.store.tsx:1231-1247`). It does not detect collisions with the main toggle or with system shortcuts.

### Window / focus
18. **Hide on resign key** (`Panel.swift:46-50`): an AppleScript permission prompt or a TCC dialog steals key status and hides Sol mid-flow.
19. **Fixed width of 700 px** (`PanelManager.swift:9`). The height follows JS layout on every `onLayout` (each call does a `setFrame`), which can cause jank. `setRelativeSize` uses `NSScreen.main` and not the panel's screen (lines 82-96).
20. **Appearance change restarts the whole JS runtime** (`ui.store.tsx:1105-1127`, issue #283) and loses transient state. It is the source of the crash fixed in Nov 2026 (`AsyncJS.h`).
21. **Clicking the Sol logo calls `DevSettings.reload()`** (`components/MainInput.tsx:22-24,39-46`), even in release builds.
22. *Moving windows between Spaces: removed (spec 6).*

### Clipboard
23. *The clipboard manager: removed (spec 6).*
24. *The clipboard manager: removed (spec 6).*

### Permissions / robustness
25. `getWifiInfo` ignores the `getifaddrs` return value, never calls `freeifaddrs` (leak), dereferences `ifa_addr` without a NULL check (possible crash on interfaces without an address), and only looks at `en0` (`JSIBindings.mm:153-191`).
26. *Killing processes: removed (spec 6).*
27. *The calendar: removed (spec 6).*
28. The app scan runs on **every** show (point 5) and adds latency to the first frame.
29. Paths are hard-coded as `/Users/<name>` (section 4). *`NSAllowsArbitraryLoads`: removed in the fork, so requests need HTTPS.*
30. *Private MediaRemote and Control Center scripting: removed (spec 6).*
31. Running the fork next to an installed upstream Sol shares config and hotkeys (section 4), and the two builds fight over hotkeys. Change the bundle id **and** the config dir for the fork, or uninstall upstream.

---

## 9. Suggested first moves for the fork (derived from the above)
1. **Make builds independent of upstream:** your own bundle id (e.g. `com.weaselandfox.sol`), team id, Sparkle feed and EdDSA key (or Sparkle off), `SENTRY_DISABLE_AUTO_UPLOAD=true`, remove the dev Sentry email, fix or remove the `bun dev` script, and add `test`/`lint` scripts. Keep these edits small so upstream merges stay easy.
2. **Quick bug fixes with high value:** down-arrow bounds (8.10), the `getWifiInfo` leak and crash (8.25).
3. **Performance:** event-driven app list instead of a rescan per show (8.5).
4. *Privacy: local favicons (8.9), done in the fork.*
5. **UX:** an arbitrary main hotkey via the existing recorder (8.12), item hotkeys on key-down (8.14), non-colliding defaults (8.13), configurable panel width.
