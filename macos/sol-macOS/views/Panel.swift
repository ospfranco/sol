import Foundation

final class Panel: NSPanel, NSWindowDelegate {
  let glass: GlassView

  init(contentRect: NSRect) {
    glass = GlassView(frame: NSRect(origin: .zero, size: contentRect.size), radius: GlassView.panelRadius)
    super.init(
      contentRect: contentRect,
      styleMask: [.borderless, .nonactivatingPanel],
      backing: .buffered,
      defer: false
    )

    self.hasShadow = true
    self.level = .floating
    self.collectionBehavior.insert(.fullScreenAuxiliary)
    self.collectionBehavior.insert(.canJoinAllSpaces)
    self.isMovableByWindowBackground = true
    self.isReleasedWhenClosed = false
    self.isOpaque = false
    self.delegate = self
    self.backgroundColor = .clear

    self.contentView = glass
    // A borderless window has none, so a screen reader wouldn't know what it is.
    self.setAccessibilitySubrole(.floatingWindow)
  }

  // Fork: never key or main in the E2E build, so a test can't take the user's keystrokes.
  override var canBecomeKey: Bool {
    return !E2E.isOn
  }

  override var canBecomeMain: Bool {
    return !E2E.isOn
  }

  func windowDidResignKey(_ notification: Notification) {
    DispatchQueue.main.async {
      PanelManager.shared.hideWindow()
    }
  }
}
