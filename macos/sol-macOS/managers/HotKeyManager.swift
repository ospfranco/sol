import Cocoa
import Foundation
import HotKey

/// Main thread only: the HotKey library keeps its hotkeys in a dictionary without a lock.
final class HotKeyManager {
  let handledKeys: [UInt16] = [53, 123, 124, 126, 125, 36, 48]
  // j, k, n, p - used as vim/emacs-style up/down aliases when control is held
  let controlNavKeys: [UInt16] = [38, 40, 45, 35]
  let numberchars: [String] = ["1", "2", "3", "4", "5", "6", "7", "8", "9"]
  public var catchHorizontalArrowsPress = false
  private var shiftPressed = false
  private var controlPressed = false

  // Fork: no global hotkeys in the E2E build (Testing/E2E.swift).
  public let settingsHotKey: HotKey? = E2E.isOn ? nil : HotKey(key: .comma, modifiers: [.command])
  public var mainHotKey: HotKey? = E2E.isOn ? nil : HotKey(key: .space, modifiers: [.command])
  // Fork: the key monitors' handlers, kept so the E2E bridge delivers keys through them.
  private(set) var keyDownHandler: ((NSEvent) -> NSEvent?)?
  private(set) var flagsChangedHandler: ((NSEvent) -> NSEvent?)?

  private var hotkeys: [HotKey] = []

  static public let shared = HotKeyManager()

  private init() {
    settingsHotKey?.keyUpHandler = {
      SolEmitter.sharedInstance.onShow(target: "SETTINGS")
    }
    mainHotKey?.keyUpHandler = PanelManager.shared.toggle

    let onKeyDown: (NSEvent) -> NSEvent? = {
      // 36 enter
      // 123 arrow left
      // 124 arrow right
      // 125 arrow down
      // 126 arrow up
      if ($0.keyCode == 123 || $0.keyCode == 124)
        && !self
          .catchHorizontalArrowsPress
      {
        return $0
      }

      // Let the input method commit active marked text before treating Enter
      // as an action on the selected result.
      if $0.keyCode == 36,
        let textInputClient = $0.window?.firstResponder as? NSTextInputClient,
        textInputClient.hasMarkedText()
      {
        return $0
      }

      let metaPressed = $0.modifierFlags.contains(.command)
      let shiftPressed = $0.modifierFlags.contains(.shift)
      let controlPressed = $0.modifierFlags.contains(.control)

      SolEmitter.sharedInstance.keyDown(
        key: $0.characters,
        keyCode: $0.keyCode,
        meta: metaPressed,
        shift: shiftPressed,
        control: controlPressed,
        alt: $0.modifierFlags.contains(.option),  // Fork
        isRepeat: $0.isARepeat
      )

      if self.handledKeys.contains($0.keyCode) {
        return nil
      }

      // Prevent control+j/k/n/p from falling through to the focused text field,
      // where AppKit's default emacs-style bindings would move/insert instead
      // of changing the list selection (handled as up/down aliases in JS).
      if controlPressed && self.controlNavKeys.contains($0.keyCode) {
        return nil
      }

      if metaPressed && $0.characters != nil
        && self.numberchars
          .contains($0.characters!)
      {
        return nil
      }

      return $0
    }
    keyDownHandler = onKeyDown
    NSEvent.addLocalMonitorForEvents(matching: .keyDown, handler: onKeyDown)

    let onFlagsChanged: (NSEvent) -> NSEvent? = {
      if $0.modifierFlags.contains(.command) {
        SolEmitter.sharedInstance.keyDown(
          key: "command",
          keyCode: 55,
          meta: true,
          shift: self.shiftPressed,
          control: self.controlPressed
        )
      } else {
        SolEmitter.sharedInstance.keyUp(
          key: "command",
          keyCode: 55,
          meta: false,
          shift: self.shiftPressed,
          control: self.controlPressed
        )
      }

      if $0.modifierFlags.contains(.shift) {
        self.shiftPressed = true
        SolEmitter.sharedInstance.keyDown(
          key: "shift",
          keyCode: 60,
          meta: false,
          shift: self.shiftPressed,
          control: self.controlPressed
        )
      } else {
        self.shiftPressed = false
        SolEmitter.sharedInstance.keyUp(
          key: "shift",
          keyCode: 60,
          meta: false,
          shift: self.shiftPressed,
          control: self.controlPressed
        )
      }

      if $0.modifierFlags.contains(.control) {
        self.controlPressed = true
        SolEmitter.sharedInstance
          .keyDown(
            key: "control",
            keyCode: 59,
            meta: false,
            shift: self.shiftPressed,
            control: self.controlPressed
          )
      } else {
        self.controlPressed = false
        SolEmitter.sharedInstance
          .keyUp(
            key: "control",
            keyCode: 59,
            meta: false,
            shift: self.shiftPressed,
            control: self.controlPressed
          )
      }

      return $0
    }
    flagsChangedHandler = onFlagsChanged
    NSEvent.addLocalMonitorForEvents(matching: .flagsChanged, handler: onFlagsChanged)
  }

  /// The hotkey that shows and hides Sol: `key` ("command", "option" or "control") with Space.
  func setMainHotKey(_ key: String) {
    dispatchPrecondition(condition: .onQueue(.main))
    mainHotKey?.isPaused = true
    let modifiers: [String: NSEvent.ModifierFlags] = [
      "command": .command, "option": .option, "control": .control,
    ]
    guard let modifier = modifiers[key] else { return }
    mainHotKey = HotKey(
      key: .space, modifiers: modifier, keyDownHandler: PanelManager.shared.toggle)
  }

  func updateHotkeys(hotkeyMap: [String: String]) {
    dispatchPrecondition(condition: .onQueue(.main))
    hotkeys.removeAll()

    for (key, value) in hotkeyMap {
      let components = value.split(separator: "+").map { String($0) }
      var modifiers: NSEvent.ModifierFlags = []
      var keyValue: Key?

      for component in components {
        switch component
          .lowercased()
          .trimmingCharacters(in: .whitespacesAndNewlines)
        {
        case "⌘":
          modifiers.insert(.command)
        case "cmd":
          modifiers.insert(.command)
        case "command":
          modifiers.insert(.command)
        case "⌃":
          modifiers.insert(.control)
        case "control":
          modifiers.insert(.control)
        case "⌥":
          modifiers.insert(.option)
        case "option":
          modifiers.insert(.option)
        case "⇧":
          modifiers.insert(.shift)
        case "shift":
          modifiers.insert(.shift)
        case "space":
          keyValue = .space
        case "up":
          keyValue = .upArrow
        case "down":
          keyValue = .downArrow
        case "left":
          keyValue = .leftArrow
        case "right":
          keyValue = .rightArrow
        case "return":
          keyValue = .return
        default:
          keyValue = Key(string: component)
        }
      }

      guard let finalKey = keyValue else { continue }
      let hotKey = HotKey(key: finalKey, modifiers: modifiers)

      hotKey.keyUpHandler = {
        SolEmitter.sharedInstance.onHotkey(id: key)
      }
      hotkeys.append(hotKey)
    }
  }

}
