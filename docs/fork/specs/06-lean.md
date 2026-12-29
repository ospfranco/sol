# 6. A leaner Sol

**Status:** done (PR #2). Since then Sparkle is gone too (decision 5), bookmark icons no longer come from
the web (decision 6), and Sol no longer has to stay mergeable with the original (decision 1).

## Goal

Remove the features the maintainer doesn't use: less code to keep working, to secure, to test and to
merge. Upstream still has them.

## Removed

| Feature | What went | Why |
|---|---|---|
| Window management | the 19 *Resize window …* and *Move window …* commands and their default shortcuts, `WindowManager.swift` | not used |
| Calendar | the agenda under the empty search and the *Agenda* command, Enter to join the next meeting, the menu bar event, Settings → Calendars, Calendar in Settings → Access and in the access bar, the EventKit code, usage strings and entitlement | not used; meetings are planned in another app |
| Scratchpad | the screen, its command, ⌘⇧Space and its colours | not used |
| *Kill process* | the command and its process list; `fuse.js` and `pretty-bytes`, which only it used | not used |
| Hyper key | the setting, the Caps Lock remap (`hidutil`) and the event tap | macOS's own Modifier Keys setting does what is needed |
| *Hide/Restore Notch* | the command and its wallpaper code | not used |
| File search | the command and its screen, the *File Search Paths* setting, the SQLite index and its watcher (`FileSearchIndex*.swift`, `NSString+Score`), the folder picker | not used; folders are opened in Finder |
| Clipboard manager | the command, its screen and default shortcut (⌘⌥V), *Save clipboard history*, the look at the clipboard every second, the image copies, `KeychainAccess.swift` | another app does this |
| Media key forwarding | the setting, `MediaKeyForwarder` and the Spotify and iTunes headers | the media keys do what is needed without it |
| Flight lookup | the requests to DuckDuckGo and Google while typing something like a flight number, the parser and the result; `axios`, which only it and unused code imported | not used, and it sent what was typed to search engines |
| Commands | *Kill all apps*, *Generate Nano ID*, *Generate UUID*, *Generate Lorem Ipsum* (`chance`, `nanoid`), *Start Google Meet*, *Check for Sol updates*, *Developer* (the folder) | not used; updates are off in the fork, so the check only said so |
| Unused code | `DoNotDisturb.swift`, `MediaHelper.swift` (private MediaRemote API), `useBackgroundOverlay`, `lib/github.ts`, `lib/weather.ts`, `lib/various.ts` | nothing called it |

## Decisions (2026-12-23)

1. **Removed, not switched off.** Whole files are deleted and shared files get small cuts, so an
   upstream merge conflicts visibly where upstream changes one of these features.
2. **Shortcuts saved for a removed command are dropped** when the settings load and when they are
   reloaded. Otherwise their keys stay registered as global hotkeys that do nothing, and can't be
   given to another command. Only a fixed list of ids is dropped (`src/lib/removedCommands.ts`):
   apps, scripts and bookmarks can be missing for a moment and keep their shortcut.
3. **Nothing else the user saved is erased** (below, *What stays on disk*).
4. **Accessibility is the only access the bar asks for.** Location and Full Disk Access stay
   optional, in Settings → Access.
5. **Sparkle stays, never started.** Taking it out changes the pods and `Info.plist`, which is work
   of its own.
6. **What is typed goes to no server before Enter.** Translate and web search send it when asked
   to. The icons of listed bookmarks and quick links are still loaded from the web.

## Kept

- What picks the panel's screen: `ScreenDetector.swift` and `AccessibilityElement.swift`, without
  the parts only window management used.
- Pasting and typing into the frontmost app (emoji, *Paste as JSON*) and copying results.
- User scripts and the folder watcher that reloads them, quick links, browser bookmarks, emoji
  picker and shortcodes, translate, calculator, units, time zones, `ip`, the Wi-Fi password,
  *Paste as JSON*, System Settings panes, the system commands (sleep, restart, shut down, lock,
  AirDrop, empty trash, dark mode) and onboarding.
- The folder commands *Downloads*, *Desktop*, *Applications*, *Pictures* and *Documents*, with
  their shortcuts.

## What stays on disk

An older Sol may have left these. This version neither reads nor deletes them:

- old keys in `~/.config/sol/config.json` and `state.json`; the scratchpad's text is under `note`
  in `state.json`;
- the clipboard history, if it was saved: Keychain, service `Sol`, account
  `@sol.clipboard_history_v2`; copied images in `~/.config/sol/images_pasteboard/`;
- the file index: `~/Library/Application Support/Sol/filesearch.db`;
- wallpapers made by *Hide/Restore Notch*;
- the Caps Lock remap of the hyper key, if an older Sol had it on: quitting that Sol never undid
  it either, so it stays until the Mac restarts. Sooner:
  `hidutil property --set '{"UserKeyMapping":[]}'`, which also clears any other `hidutil` mapping.

## Acceptance criteria

- No command, screen, setting, shortcut or native code of these features is left.
- Saved shortcuts of removed commands are dropped on load and on reload; all others stay
  (`e2e/characterization/removed-commands.test.ts`, `src/lib/removedCommands.test.js`).
- Old keys in the two files don't break loading, and the scratchpad's text stays in the file.
- Typing something like a flight number asks the network nothing (`e2e/characterization/network.test.ts`).
- The panel still opens on the right screen, and the tests of what stays pass.
