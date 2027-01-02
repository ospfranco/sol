# Sol: architecture

How Sol is built, how to extend it, and what is known to be rough. The code is the truth: names of files and
functions are here so you can search for them. Paths are relative to the repo root.

## 1. Architecture

### 1.1 The layers

```
index.js -> src/app.tsx -> StoreProvider(root) -> containers/root.container.tsx -> widgets/*
                               |
                     src/store.ts (root store: ui, keystroke, scripts, emoji, bookmarks, shortcuts)
                               |
          src/lib/SolNative.ts  (one JS facade over TWO native channels)
           |                                   |
  NativeModules.SolNative (RCTEventEmitter)    global.__SolProxy (JSI host functions)
  macos/sol-macOS/lib/SolNative.swift + .mm    macos/sol-macOS/lib/JSIBindings.mm
           |                                   |
       Swift managers/helpers: PanelManager, HotKeyManager, ApplicationSearcher,
       ClipboardHelper, ToastManager, ...
```

- **React Native.** react-native-macos with Fabric on (`macos/Podfile`, `RCTNewArchEnabled` in
  `Info.plist`), but **bridgeless off** (`bridgelessEnabled()` in `AppDelegate.swift`): installing the JSI
  functions relies on the old `RCTCxxBridge` (`install` in `SolNative.mm`). Hermes is on. Bun applies the
  patches in `patches/` (`patchedDependencies` in `package.json`): for react-native-macos (text input,
  appearance, the animated scroll view, and a rare crash while the debugger is set up in Debug and E2E
  builds) and for react-native-restart-newarch (macOS support).
- **Native start.** `AppDelegate` starts React Native with an `RCTReactNativeFactory`, puts the root view in
  the `Panel` (`PanelManager.setRootView`) and shows it. The app is `LSUIElement`: no Dock icon.
- **JS start.** `index.js` registers `App` (`src/app.tsx`). `src/store.ts` builds the root store when it is
  imported; most stores add their own native listeners.
- **Test mode.** The E2E build (`SOL_E2E`) adds a bridge in `macos/sol-macOS/Testing/` and `src/testing/`. In
  every build a few files call `E2E` (`Testing/E2E.swift`), a constant or a no-op outside the E2E build.
  `scripts/e2e-rules.sh` lists them and refuses others ([testing](testing.md)).

### 1.2 JS <-> native channels

1. **The module `SolNative`**: methods in `SolNative.swift`, exported in `SolNative.mm`. Asynchronous, a
   promise or fire-and-forget: scripts, paste and insert, toasts, hotkeys, launch at login. Its constants
   are the macOS version, the config root and the home directory. React Native calls them
   on one queue, so slow work goes elsewhere (AppleScript has its own, one script at a time).
2. **JSI `global.__SolProxy`**, set up by the synchronous `install()`: `JSIBindings.mm`, typed in
   `src/globals.d.ts`. Synchronous (window height, show and hide, files, IP address, location status), or a
   promise made with `AsyncJS.h` (`getApplications`, `getWifiPassword`, `requestLocationAccess`).
3. **Events to JS**: `SolEmitter.swift`, only while JS listens: `keyDown`, `keyUp`, `onShow`, `onHide`,
   `hotkey`, `scriptsChanged`.
4. **`src/lib/SolNative.ts`** wraps both in one `solNative`. Every native call is declared and assigned there
   by hand.

### 1.3 Keyboard

The JS `TextInput` does **not** handle navigation keys. `HotKeyManager` has a **local** key monitor that
sends every key press to JS as `keyDown` and **swallows** Escape, Enter, Tab and the up and down arrows,
⌃J/K/N/P and ⌘1–9. Left and right are only taken while a screen asks for them
(`turnOnHorizontalArrowsListeners`: emoji, translation); Enter goes to the input method while it composes.
⌘, ⇧ and ⌃ arrive as key presses of their own.

One large switch in `src/stores/keystroke.store.ts` handles them by macOS virtual key code (36 Enter, 53
Escape, 123–126 arrows, 51 Delete, 14 "e", 55/60/59 modifiers), then by `ui.focusedWidget`. While a question
shows (`ui.confirm`), only Enter and Escape do something, and a held key doesn't answer it.

### 1.4 Panel and hotkeys

- **Panel** (`views/Panel.swift`): a non-activating floating `NSPanel` on all spaces. It **hides when it is no
  longer key**, which is how a click outside closes Sol.
- **PanelManager**: a fixed width of 700. JS sets the height (`onLayout` in `root.container.tsx` ->
  `setHeight`). `showWindow` picks the screen of the frontmost window (`ScreenDetector`,
  `AccessibilityElement`) or the one with the mouse, and sends `onShow`. `hideWindow` sends `onHide` and can
  empty the search field first ([testing](testing.md), *Reopening Sol*).
- **HotKeyManager** (the `HotKey` pod, Carbon), main thread only:
  - the main hotkey is ⌘, ⌥ or ⌃ with Space (`setMainHotKey`): ⌘ until JS has loaded the setting, whose
    default is ⌥;
  - ⌘, opens the settings while the panel shows;
  - item shortcuts (`updateHotkeys`) are strings such as `control+option+left`. They fire when the key goes
    **up** and send `hotkey`; `shortcuts.onHotKey` finds the item and runs it.
- **Toasts and script output** are native windows of their own (`ToastManager`, `ToastView`,
  `ShellOutputView`).

### 1.5 Stores (`src/stores/`)

| Store | File | Owns |
|---|---|---|
| `ui` | `ui.store.tsx` | The open screen, query, selection, apps, quick links and their form, the inline result, translation, settings, usage, search history, the question, loading and saving, the restart after an appearance change. |
| `keystroke` | `keystroke.store.ts` | What each key does (1.3), and which modifiers are down. |
| `emoji` | `emoji.store.tsx` | The emoji and symbols this macOS can show, skin tone, frequently used ones, searching them, and what Enter does with one. |
| `scripts` | `scripts.store.tsx` | The user's scripts, read again on `scriptsChanged`. |
| `bookmarks` | `bookmarks.store.ts` | The browsers' bookmarks and icons, and moving what was saved under a bookmark's old id. |
| `shortcuts` | `shortcuts.store.ts` | Setting, recording and pressing item shortcuts. They are saved with the settings, in `ui`. |

Not stores: `persisted-config.ts` (every saved value, loading and saving; section 4) with `config.ts` (the
files), `items.tsx` (the built-in commands), `systemPreferences.tsx` (the System Settings panes), `runItem.ts`
(what running an item does), `ui.store.helpers.ts` (pure: number styles, units, time zones, what is copied).

### 1.6 Screens (`src/widgets/`)

There is no router: `ui.focusedWidget` (`Widget` in `lib/item.ts`) picks the screen in `root.container.tsx`:
search, emoji, quick-link form, onboarding, translation or settings (a sidebar with the pages in
`widgets/settings/`). The question is an overlay there. Hiding Sol goes back to the search, or to the
quick-link form while that is open: its text stays in memory (`ui.quickLinkForm`) until it is saved or closed.

### 1.7 The search

1. `MainInput` -> `ui.setQuery`. In the search it tries, in this order, a time zone conversion, a unit
   conversion, the calculator (`lib/calculator.ts`) and `ip`; the first result shows as a row of its own.
2. `ui.allItems` = apps + commands and System Settings panes + quick links + scripts + bookmarks.
3. `ui.items` ranks them (`rankItems` in `lib/searchRanking.ts`, [spec
   4](specs/04-frecency-fuzzy-ranking.md)) on name, localized name and alias, with *Open URL* and the inline
   result on top. What it searches is prepared again only when an item changes (`ui.searchEntries`). With a
   `:shortcode` as query (`ui.isEmojiMode`) it lists only emoji ([spec 5](specs/05-emoji-shortcodes.md)).
4. `ui.searchItems` leaves out disabled items. `search.widget.tsx` draws them in a `LegendList`; without
   results it shows a row for the web search (`ui.webSearchItem`).
5. Enter (the `SEARCH` case in `keystroke.store.ts`): in emoji mode paste, copy with ⌘, or copy the
   shortcode with ⌥. On an empty
   query: Settings → Access if access is missing, else once the getting-started page. ⇧ translates; ⌘, or no
   results, searches the web. An inline result is copied. Anything else is recorded as used, Sol hides
   (unless `preventClose`) and `runItem` runs it: `callback`, `url`, or a quick link's text.

### 1.8 Reading apps, bookmarks and scripts

- **Apps** (`ApplicationSearcher.swift`): the application folders of the Mac, the system and the user, with
  aliases and links followed, and the display name from Spotlight. JS asks at launch and each time Sol
  opens, but the folders are walked again only when one of the folders, links or apps isn't as it was, or
  something couldn't be read (`Scan.isCurrent`). Which apps run is asked every time, and so is the name of
  an app that changed in the last hour, since Spotlight may still have the old one. `ui.updateApps` replaces
  the list only if it differs. It is saved in `state.json`, so the search works before the first scan is
  done.
- **Bookmarks** (`bookmarks.store.ts`, `lib/bookmarks.ts`, `BookmarkHelper.swift`): Safari (needs Full Disk
  Access), Chrome, Brave, Vivaldi and Edge. Each time Sol opens it compares the files' stamps and reads only
  what changed. A file that can't be read keeps the bookmarks it had. An id is
  `<browser>:<the browser's own id>`, or the address without one. Sol once used the place in the list: what is saved under such an id
  moves at the first read that finds bookmarks in that browser; one that no bookmark has stays in the files.
- **Bookmark icons** (`BrowserIcons.swift`): from a copy of the browser's own icon database, since a running
  browser may hold it locked. Read once per bookmark while Sol runs, so a newer icon shows after a restart;
  files that couldn't be read are tried again later.
- **Scripts** (`ScriptsWatcher.swift`): watches the scripts folder, also when it, a folder above it or a
  script is a link.

### 1.9 The look

One idea: every window is a piece of clear glass, and what is selected is a second piece on top of it.
Neutral on purpose: no accent colour, and macOS' own is not used. Light and dark count the same.

- **The glass** is native: `views/GlassView.swift`, under the panel, the toasts and a script's output. It is
  macOS' own glass (`NSGlassEffectView`), a blur before macOS 26, under a thin veil. The veil is what keeps
  text readable over a white document in dark mode and over a dark one in light mode: check both when you
  change it. Thicker, and it no longer looks like glass.
- **Little on it:** no text that repeats what is already there, and no hint for every row. The search window is
  as high as its results; the footer names the main key, and the others while ⌘ is held.
- **Colours** are classes in `src/global.css`: `text`, `darker-text`, `card`, `control`, `field`, `chip`, `sheet`, and
  `primary` for the one strong thing on a screen. Use those, not colours of your own.
- **The selection** is `useSelection()` in `src/lib/glass.ts`: a border and a shadow, which classes can't do.
- **Settings** are made of `components/Settings.tsx`: a page with its title, cards, and rows of at least 48 px
  with what they control on the right (`control`, `Dropdown`, `MySwitch`). The quick-link form uses them too.
- **Sol's own icons** are one set, `LineIcon`, drawn with the same line. It draws them again for another
  colour, because macOS keeps the old tint of a picture that is already there.
- **Tinted icons** need a picture with a transparent background (`Icons` in `assets.ts`); the app-like ones in
  `Assets` turn into a solid square.
- **Sizes:** a unit of the spacing classes is 3.5 px here, not 4, so write `h-[48px]` when it must be exact.
- **To see the real glass**, start the E2E app with `SOL_E2E_VISIBLE=1`: the test bridge's own screenshot
  draws neither glass nor tinted icons. That app's window never has focus, and glass looks
  different in a focused one (brighter edge, a shadow of its own), so check the installed app as well.

## 2. Where features live

| Feature | Where |
|---|---|
| Search history (Up in an empty field) | up key in `keystroke.store.ts`, `ui.recalledQuery`, `lib/searchHistory.ts` |
| Calculator, units, time zones | `lib/calculator.ts`, `ui.store.helpers.ts` |
| Opening a typed address | `lib/webAddress.ts` |
| Web search | `lib/searchEngines.ts`, `settings/general.tsx` |
| Translation (Google, two or three languages) | `lib/translator.ts` (the requests of Google's own web page), `translation.widget.tsx`, `settings/translate.tsx` |
| Quick links: an address, or AppleScript with `isApplescript` in `config.json` | `createItem.widget.tsx`, `lib/quickLink.ts`, `ui.saveQuickLink`, `settings/items.tsx` |
| Scripts | `scripts.store.tsx`, `ShellHelper.swift` (`zsh -l`), `AppleScriptHelper.swift`, `ShellOutputView.swift` |
| Item shortcuts, disabling items | `shortcuts.store.ts`, `lib/shortcuts.tsx`, `KeyboardShortcutRecorder.swift`, `settings/items.tsx` |
| Emoji | `emoji.store.tsx`, `lib/emoji*.ts`, `lib/symbols.ts`, `lib/slackShortcodes.ts` (generated by `scripts/slack-shortcodes.js`) |
| Commands: folders, sleep, lock, trash, *Paste as JSON*, Wi-Fi password, quit, restart, ... | `items.tsx`, `lib/formatJson.ts`, `DarkMode.swift`, `QRGenerator.swift` |
| ⌘Q while the panel has the keyboard | the app menu in `Main.storyboard` |
| Launch at login | `SMAppService` in `SolNative.swift`, `applyLaunchAtLogin` in `ui.store.tsx` |
| Access and onboarding | `settings/access.tsx`, `PermissionsBar.tsx`, `onboarding.widget.tsx` |

## 3. Recipes

### 3.1 A command
1. Add an object to `createBaseItems` in `items.tsx` (copy `paste_as_json`): a stable `id` (usage, shortcuts
   and disabling go by it), `name`, `type: ItemType.CONFIGURATION`, an icon, `callback`; optionally `alias`
   and `preventClose`.
2. If its shortcut must open a screen, add the id to `itemsThatShouldShowWindow` (`shortcuts.store.ts`). One
   that asks something first (`ui.confirm`) shows Sol by itself.
3. A default shortcut goes in `defaultShortcuts` (`lib/shortcuts.tsx`).

### 3.2 A search source
1. Add an `ItemType` (`lib/item.ts`) if the row must look different; `ItemRow` in `search.widget.tsx` draws
   by type.
2. Keep the items in a store of their own, like `bookmarks`, and add them to `ui.allItems`. There is no
   index to update.
3. Give each item a `callback` or `url`; other behaviour goes in `runItem.ts`.

### 3.3 An inline result, like the calculator's
Add a parser to `ui.store.helpers.ts` that returns a `TemporaryResult`, with a unit test, and call it in
`ui.setQuery`: the first match wins. Copying with Enter works for every kind.

### 3.4 A screen
1. Add a value to `Widget`, a `widgets/<name>.widget.tsx` (copy `translation.widget.tsx`) and a block in
   `root.container.tsx`.
2. Add a command that calls `ui.focusWidget(Widget.X)` with `preventClose: true`.
3. Add it to the cases for Enter, Up, Down and Escape in `keystroke.store.ts`: Escape goes back to the
   search by default.
4. State of its own: a `createXStore(root)` with `makeAutoObservable`, registered in `src/store.ts` with its
   `cleanUp`.

### 3.5 A setting
1. Add a line to `UI_VALUES` in `persisted-config.ts`: `setting(default, parser)` for `config.json` (what
   the user chooses), `memory(default, parser)` for `state.json` (what Sol remembers). The parser returns
   `undefined` for a value of the wrong type. Loading and saving follow from this.
2. Add the field to the `ui` store, with a setter. A native side effect goes in both `load` and the setter.
3. Add it to the files in `saved-files.test.js`, and a row to `widgets/settings/general.tsx`.
4. A store of its own saves with `save(file, json)`, as the emoji store does, with its key in `VALUES`.

### 3.6 Something native
- **An asynchronous method:** `@objc func` in `SolNative.swift`, `RCT_EXTERN_METHOD` in `SolNative.mm`, and
  a field and its assignment in `src/lib/SolNative.ts`. UI work goes to the main queue, slow work off React
  Native's queue.
- **A synchronous one:** `HOSTFN` and `module.setProperty` in `JSIBindings.mm`, its type in
  `src/globals.d.ts`, and `SolNative.ts`. For a promise use `makePromise`, as `getApplications` does. Swift
  classes must be `@objc`.
- **An event:** a method in `SolEmitter.swift`, the name in `supportedEvents`, and `solNative.addListener`
  in a store, removed in its `cleanUp`.
- **What acts outside the app** needs an `E2E.intercept`, and what reads the machine a fixture, or the e2e
  tests would do it for real ([`e2e/PROTOCOL.md`](../../e2e/PROTOCOL.md)).
- **A pod:** `macos/Podfile`, then `pod install`. **An entitlement or usage text:** `sol-macOS.entitlements`
  and `Info.plist`.

### 3.7 A user script (no code)
Put `foo.sh` or `foo.applescript` in `~/.config/sol/scripts/`, with the lines `# name: Foo` and `# icon: 🚀`.

## 4. What Sol saves

| Data | Where |
|---|---|
| Settings: languages, hotkey, search engine, shortcuts, quick links, disabled items, ... | `~/.config/sol/config.json` |
| What Sol remembers: usage, the last 10 openings per item, the last 500 searches, onboarding, the last app list, frequently used emoji | `~/.config/sol/state.json` |
| Scripts | `~/.config/sol/scripts/` |
| Launch at login | macOS. `launchAtLogin` in `config.json` is the user's choice: Sol registers a missing login item again at launch, but leaves one alone that was switched off in System Settings |
| Accessibility, Location, Full Disk Access, Automation | macOS, by bundle ID |

`config.json` can be edited by hand, synced or kept with dotfiles; `state.json` belongs to one Mac. The
debug and the installed app use the same folder.

- **Loading** (`loadSaved`): at launch, with *Reload config*, and when Sol opens or an item's shortcut is
  pressed and a file isn't as Sol last read or wrote it. So Sol has edits by hand before anything can change
  in it. Loading by itself writes nothing, except to move old values from `config.json` to `state.json`.
- **Saving** (`save`): a file is written only when a value of its own changed, and only those values go into
  what is on disk at that moment. If one was changed there too, Sol's replaces it after a copy of the file,
  with a toast; without a copy it isn't replaced. A symbolic link stays one, and only the user can read the
  files (`FS.writeFile`).
- **A file that can't be read** is copied, and a toast says so. `config.json` is then left alone until it is
  repaired; `state.json` starts anew once there is a copy. A value of the wrong type gets its default and a
  wrong entry in a list is left out, also after a copy; without one they stay in the file.
- **Copies** (`FS.keepCopy`) are `config.backup-<time>.json` and `state.backup-<time>.json` next to the
  file. The same text is copied once, and the newest five per file stay.
- **Shortcuts** of commands Sol no longer has (`lib/removedCommands.ts`) and of deleted quick links
  (`withoutDeletedLinks`) are dropped when `config.json` loads. Others stay: an app, script or bookmark can be
  missing for a moment.

## 5. Build

| | Debug | Release | E2E |
|---|---|---|---|
| Scheme | `debug` | `release` | `e2e` |
| App | `sol-debug` | `sol`, installed as `Sol.app` | `sol-e2e` |
| Bundle ID | `com.ospfranco.sol.debug` | `com.ospfranco.sol` | `com.weaselandfox.sol.e2e` |
| JS | from Metro, else the bundle | bundle, Hermes bytecode | bundle |
| Signing | automatic, with the team | the same, without `get-task-allow` | ad hoc |

- macOS 14 or later, Swift 5. Not sandboxed: Accessibility and the browsers' files need that.
- The build phase *Bundle JavaScript and images* runs `macos/bundle.sh` in every build. It keeps Metro's
  cache in `build/metro-cache`; `metro.config.js` says how that stays correct. It takes Node from
  `macos/.xcode.env.local`, which `pod install` writes.
- `patches/`, `package.json` and `bun.lock` count as native code for `scripts/check.sh`.
- The version is in both `Info.plist` and `package.json` (Settings → About shows the latter).
- Imports like `lib/item` come from `src/`: `paths` in `tsconfig.json` and `module-resolver` in
  `babel.config.js`.
- Biome lints (`biome.json`). There is no format check: older files follow `.prettierrc`, newer ones Biome's
  style.
- `tests/screen-selection/` checks `ScreenDetector` with made-up screens; no script runs it.

## 6. Known rough edges

- **The main hotkey** can only be ⌘, ⌥ or ⌃ with Space. ⌘Space is also Spotlight's, ⌃Space the input source's.
- **Item shortcuts fire when the key goes up,** the main hotkey when it goes down.
- **A new shortcut is only compared with those of other items,** not with the main hotkey or macOS' own. The
  default for the emoji picker, ⌃⌘Space, is also macOS' emoji viewer.
- **Text fields never get Enter, Tab, Escape or the up and down arrows** (1.3): a form must handle them
  itself.
- **Anything that takes the keyboard hides Sol,** such as a permission prompt.
- **An appearance change restarts the JS,** because React Native macOS doesn't recolour everything: what was
  typed is lost.
- **The width is fixed,** and every layout change resizes the panel.
- **Bookmarks** come from the `Default` profile only, and not from Arc or Firefox.
- **`ip` shows the address of `en0` only.**
- **Perplexity** is a search engine in `config.json` that Settings doesn't offer.
- **Dead code:** `Widget.GOOGLE_MAP`, the commented-out cases in `keystroke.store.ts`, and `metaCallback`:
  ⌘Enter searches the web first, so only a ⌘-click reaches it, and no item has one.
- **Links to the original's site:** the getting-started page and Settings → About.
