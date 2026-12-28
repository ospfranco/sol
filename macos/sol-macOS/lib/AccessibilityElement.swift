import Foundation
import Cocoa
import Carbon

class AccessibilityElement {
  private let underlyingElement: AXUIElement

  required init(_ axUIElement: AXUIElement) {
    self.underlyingElement = axUIElement
    // An app that hangs may not hold up Sol, which asks on the main thread (the default is 6 s).
    AXUIElementSetMessagingTimeout(axUIElement, 0.1)
  }

  // Capture the application's PID before querying AX. Even when AX cannot
  // provide a focused window, Window Server can still provide its bounds.
  static func frontmostWindowRect() -> CGRect? {
    guard let app = NSWorkspace.shared.frontmostApplication,
          app.processIdentifier != ProcessInfo.processInfo.processIdentifier else { return nil }

    let appElement = AccessibilityElement(AXUIElementCreateApplication(app.processIdentifier))
    if let window = appElement.withAttribute(NSAccessibility.Attribute.focusedWindow as CFString) {
      let rect = window.rectOfElement()
      if ScreenDetector.isUsableWindowRect(rect) { return rect }
    }

    return frontmostWindowRectFromCGWindowList(pid: app.processIdentifier)
  }

  func withAttribute(_ attribute: CFString) -> AccessibilityElement? {
    var copiedUnderlyingElement: AnyObject?
    let result: AXError = AXUIElementCopyAttributeValue(underlyingElement, attribute, &copiedUnderlyingElement)
    if result == .success {
      if let copiedUnderlyingElement = copiedUnderlyingElement {
        return AccessibilityElement(copiedUnderlyingElement as! AXUIElement)
      }
    }
    return nil
  }

  func rectOfElement() -> CGRect {
    guard let position: CGPoint = getPosition(),
          let size: CGSize = getSize()
    else {
      // AX position/size queries can intermittently fail (e.g. right after an app
      // becomes frontmost). Fall back to the window server's own bounds, which are
      // in the same top-left-origin coordinate space and don't depend on the
      // target app responding to AX queries in time.
      if let fallbackRect = AccessibilityElement.frontmostWindowRectFromCGWindowList(pid: getPid()) {
        return fallbackRect
      }
      return CGRect.null
    }
    return CGRect(x: position.x, y: position.y, width: size.width, height: size.height)
  }

  static func frontmostWindowRectFromCGWindowList(pid: pid_t) -> CGRect? {
    guard let windowInfo = CGWindowListCopyWindowInfo(
      [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID
    ) as? [[String: AnyObject]] else {
      return nil
    }

    // Onscreen windows are ordered front-to-back, so the first match for this
    // pid at layer 0 is the frontmost normal window of the app.
    for info in windowInfo {
      guard info[kCGWindowOwnerPID as String] as? pid_t == pid,
            info[kCGWindowLayer as String] as? Int == 0,
            let bounds = info[kCGWindowBounds as String] as? [String: CGFloat],
            let x = bounds["X"], let y = bounds["Y"],
            let width = bounds["Width"], let height = bounds["Height"]
      else { continue }

      let rect = CGRect(x: x, y: y, width: width, height: height)
      if ScreenDetector.isUsableWindowRect(rect) { return rect }
    }

    return nil
  }

  func getPid() -> pid_t {
    var pid: pid_t = 0
    AXUIElementGetPid(self.underlyingElement, &pid)
    return pid
  }

  private func getPosition() -> CGPoint? {
    return self.value(for: .position)
  }

  private func getSize() -> CGSize? {
    return self.value(for: .size)
  }

  private func rawValue(for attribute: NSAccessibility.Attribute) -> AnyObject? {
    var rawValue: AnyObject?
    let error = AXUIElementCopyAttributeValue(self.underlyingElement, attribute.rawValue as CFString, &rawValue)
    return error == .success ? rawValue : nil
  }

  private func value<T>(for attribute: NSAccessibility.Attribute) -> T? {
    if let rawValue = self.rawValue(for: attribute), CFGetTypeID(rawValue) == AXValueGetTypeID() {
      return (rawValue as! AXValue).toValue()
    }

    return nil
  }
}

extension AXValue {
  func toValue<T>() -> T? {
    let pointer = UnsafeMutablePointer<T>.allocate(capacity: 1)
    defer { pointer.deallocate() }
    let success = AXValueGetValue(self, AXValueGetType(self), pointer)
    return success ? pointer.pointee : nil
  }
}
