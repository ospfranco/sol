import Foundation

class ClipboardHelper {
  // Fork: emptyField and keepTyped, for the hide (PanelManager.hideWindow)
  static func insertToFrontmostApp(_ content: String, emptyField: Bool, keepTyped: Bool) {
    DispatchQueue.main.async {
      PanelManager.shared.hideWindow(emptyField: emptyField, keepTyped: keepTyped)
      // Fork: the E2E build records the insert instead of typing into the frontmost app.
      if E2E.intercept("insert", ["text": content]) { return }

      let source = CGEventSource(stateID: .hidSystemState)
      // event for key down event:
      let eventKey = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true)
      // event for key up event:
      let eventKeyUp = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false)

      var utf16array = Array(content.utf16)

      // set the emoji for the key down event:
      eventKey?.keyboardSetUnicodeString(stringLength: utf16array.count, unicodeString: &utf16array)
      // set the emoji for the key up event:
      eventKeyUp?.keyboardSetUnicodeString(
        stringLength: utf16array.count, unicodeString: &utf16array)
      // post key down event:
      eventKey?.post(tap: CGEventTapLocation.cghidEventTap)
      // post key up event:
      eventKeyUp?.post(tap: CGEventTapLocation.cghidEventTap)
    }
  }

  static func pasteToFrontmostApp(_ content: String) {
    DispatchQueue.main.async {
      PanelManager.shared.hideWindow()

      let pasteboard = NSPasteboard.general
      pasteboard.declareTypes([.string], owner: nil)

      pasteboard.setString(content, forType: .string)

      // Fork: the E2E build records the paste instead of posting ⌘V to the frontmost app.
      if E2E.intercept("paste", ["text": content]) { return }
      postPasteShortcut()
    }
  }

  /// Fork: copies a password. Clipboard managers leave out what is marked as concealed
  /// (https://nspasteboard.org).
  static func copyPassword(_ password: String) {
    DispatchQueue.main.async {
      let concealed = NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType")
      let pasteboard = NSPasteboard.general
      pasteboard.declareTypes([.string, concealed], owner: nil)
      pasteboard.setString(password, forType: .string)
      pasteboard.setString("", forType: concealed)
    }
  }

  private static func postPasteShortcut() {
      let event1 = CGEvent(keyboardEventSource: nil, virtualKey: 0x09, keyDown: true)  // cmd-v down
      event1?.flags = CGEventFlags.maskCommand
      event1?.post(tap: CGEventTapLocation.cghidEventTap)

      let event2 = CGEvent(keyboardEventSource: nil, virtualKey: 0x09, keyDown: false)  // cmd-v up
      //    event2?.flags = CGEventFlags.maskCommand
      event2?.post(tap: CGEventTapLocation.cghidEventTap)
  }
}
