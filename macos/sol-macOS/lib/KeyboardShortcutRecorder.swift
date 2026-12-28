import Carbon
import Cocoa

class KeyboardShortcutRecorder {
  private(set) var isActive = false
  /// The key that ended the recording, until it is released: its repeats are still swallowed, or
  /// holding ⌘Q while recording it would quit Sol.
  private var heldKey: Int64?
  var onShortcut: (([String]) -> Void)?
  var onCancel: (() -> Void)?
  private var eventTap: CFMachPort?
  private var runLoopSource: CFRunLoopSource?

  /// Returns false when macOS doesn't let Sol see the keys: that takes Accessibility access.
  func startRecording() -> Bool {
    guard !isActive else { return true }
    stopRecording()
    // The E2E build gets its keys from the test bridge; the event tap would take the user's.
    if E2E.recordShortcut(with: self) {
      isActive = true
      return true
    }

    // Create a CGEvent tap to intercept events before system shortcuts
    let mask = (1 << CGEventType.keyDown.rawValue) | (1 << CGEventType.keyUp.rawValue)

    guard
      let tap = CGEvent.tapCreate(
        tap: .cgSessionEventTap,
        place: .headInsertEventTap,
        options: .defaultTap,
        eventsOfInterest: CGEventMask(mask),
        callback: { (proxy, type, event, refcon) -> Unmanaged<CGEvent>? in
          let recorder = Unmanaged<KeyboardShortcutRecorder>.fromOpaque(refcon!)
            .takeUnretainedValue()
          return recorder.handleEvent(proxy: proxy, type: type, event: event)
        },
        userInfo: Unmanaged.passUnretained(self).toOpaque()
      )
    else {
      return false
    }

    isActive = true
    eventTap = tap
    runLoopSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
    CFRunLoopAddSource(CFRunLoopGetMain(), runLoopSource, .commonModes)
    CGEvent.tapEnable(tap: tap, enable: true)
    return true
  }

  func stopRecording() {
    if let tap = eventTap {
      CGEvent.tapEnable(tap: tap, enable: false)
      CFMachPortInvalidate(tap)
      eventTap = nil
    }

    if let source = runLoopSource {
      CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes)
      runLoopSource = nil
    }

    isActive = false
    heldKey = nil
  }

  /// Stops capturing: other keys go to the apps again at once.
  private func finish(with key: Int64) {
    isActive = false
    heldKey = key
  }

  /// Once the recording has ended. Everything but the repeats of the key that ended it passes.
  private func passes(_ type: CGEventType, _ event: CGEvent) -> Bool {
    let key = event.getIntegerValueField(.keyboardEventKeycode)
    if type == .keyDown, key == heldKey, event.getIntegerValueField(.keyboardEventAutorepeat) != 0 {
      return false
    }
    // Not from within the tap's own callback. The recorder stays alive until then.
    DispatchQueue.main.async {
      if !self.isActive { self.stopRecording() }
    }
    return true
  }

  private func handleEvent(proxy: CGEventTapProxy, type: CGEventType, event: CGEvent) -> Unmanaged<
    CGEvent
  >? {
    guard type == .keyDown || type == .keyUp else { return Unmanaged.passUnretained(event) }
    guard isActive else { return passes(type, event) ? Unmanaged.passUnretained(event) : nil }
    guard type == .keyDown else { return Unmanaged.passUnretained(event) }

    // Convert CGEvent to NSEvent to use our existing parsing logic
    record(NSEvent(cgEvent: event), code: event.getIntegerValueField(.keyboardEventKeycode))
    // Consume the event to prevent it from triggering system shortcuts
    return nil
  }

  /// Takes a key press: Tab is ignored, Escape cancels, any other key with a character is the
  /// shortcut.
  func record(_ event: NSEvent?, code: Int64) {
    if code == Int64(kVK_Tab) { return }
    if code == Int64(kVK_Escape) {
      finish(with: code)
      DispatchQueue.main.async {
        self.onCancel?()
      }
      return
    }
    if let event, let keys = keysFrom(event: event) {
      finish(with: code)
      onShortcut?(keys)
    }
  }

  /// Nil for a key without a character, such as some media keys: that can't be a shortcut.
  private func keysFrom(event: NSEvent) -> [String]? {
    var keys: [String] = []
    if event.modifierFlags.contains(.command) { keys.append("command") }
    if event.modifierFlags.contains(.option) { keys.append("option") }
    if event.modifierFlags.contains(.control) { keys.append("control") }
    if event.modifierFlags.contains(.shift) { keys.append("shift") }

    switch event.keyCode {
    case UInt16(kVK_RightArrow):
      keys.append("right")
    case UInt16(kVK_LeftArrow):
      keys.append("left")
    case UInt16(kVK_UpArrow):
      keys.append("up")
    case UInt16(kVK_DownArrow):
      keys.append("down")
    case UInt16(kVK_Return):
      keys.append("return")
    case UInt16(kVK_Space):
      keys.append("space")
    default:
      guard let chars = event.charactersIgnoringModifiers?.lowercased(), !chars.isEmpty else {
        return nil
      }
      keys.append(chars)
    }
    return keys
  }
}
