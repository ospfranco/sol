import Carbon
import Cocoa

class KeyboardShortcutRecorder {
  private(set) var isActive = false
  var onShortcut: (([String]) -> Void)?
  var onCancel: (() -> Void)?
  private var eventTap: CFMachPort?
  private var runLoopSource: CFRunLoopSource?

  func startRecording() {
    guard !isActive else { return }
    isActive = true
    // The E2E build gets its keys from the test bridge; the event tap would take the user's.
    if E2E.recordShortcut(with: self) { return }

    // Create a CGEvent tap to intercept events before system shortcuts
    let mask = (1 << CGEventType.keyDown.rawValue)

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
      print("Failed to create event tap for keyboard shortcut recording")
      return
    }

    eventTap = tap
    runLoopSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
    CFRunLoopAddSource(CFRunLoopGetCurrent(), runLoopSource, .commonModes)
    CGEvent.tapEnable(tap: tap, enable: true)
  }

  func stopRecording() {
    if let tap = eventTap {
      CGEvent.tapEnable(tap: tap, enable: false)
      CFMachPortInvalidate(tap)
      eventTap = nil
    }

    if let source = runLoopSource {
      CFRunLoopRemoveSource(CFRunLoopGetCurrent(), source, .commonModes)
      runLoopSource = nil
    }

    isActive = false
  }

  private func handleEvent(proxy: CGEventTapProxy, type: CGEventType, event: CGEvent) -> Unmanaged<
    CGEvent
  >? {
    if type == .keyDown {
      // Convert CGEvent to NSEvent to use our existing parsing logic
      if let nsEvent = NSEvent(cgEvent: event) {
        record(nsEvent)
      }
      // Consume the event to prevent it from triggering system shortcuts
      return nil
    }
    return Unmanaged.passUnretained(event)
  }

  /// Takes a key press: Tab is ignored, Escape cancels, anything else is the shortcut.
  func record(_ event: NSEvent) {
    switch event.keyCode {
    case UInt16(kVK_Tab):
      break
    case UInt16(kVK_Escape):
      DispatchQueue.main.async {
        self.onCancel?()
      }
    default:
      onShortcut?(keysFrom(event: event))
    }
  }

  private func keysFrom(event: NSEvent) -> [String] {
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
      if let chars = event.charactersIgnoringModifiers?.lowercased(), !chars.isEmpty {
        keys.append(chars)
      }
    }
    return keys
  }
}
