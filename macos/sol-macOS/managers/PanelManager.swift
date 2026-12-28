import Cocoa

enum PreferredScreen {
  case frontmost
  case withMouse
}

@objc class PanelManager: NSObject {
  let baseSize = NSSize(width: 700, height: 450)
  public var preferredScreen: PreferredScreen = .frontmost
  private let mainWindow: Panel = Panel(contentRect: .zero)
  private var rootView: NSView?
  private let screenDetector = ScreenDetector()

  @objc static public let shared = PanelManager()

  /// Posted on the main thread when the panel is hidden.
  static let didHide = Notification.Name("SolPanelDidHide")

  // Fork: whether the user typed since the last hide, if that hide emptied the search field: only
  // then is the text all new. JS asks while it handles onHide, which text typed after the panel is
  // shown again can overtake (docs/fork/e2e-step5.md, "The app's guard").
  private let typedLock = NSLock()
  private var typed = false
  private var keepsTyped = false
  @objc var typedSinceHide: Bool { typedLock.withLock { typed && keepsTyped } }

  private override init() {
    super.init()
    NotificationCenter.default.addObserver(
      forName: NSText.didChangeNotification, object: nil, queue: nil
    ) { [weak self] notification in
      guard let self, (notification.object as? NSText)?.window === self.mainWindow else { return }
      self.typedLock.withLock { self.typed = true }
    }
  }

  public func setRootView(_ rootView: NSView) {
    mainWindow.contentView!.addSubview(rootView)
    self.rootView = rootView
  }

  @objc func showWindow(target: String? = nil) {
    HotKeyManager.shared.settingsHotKey?.isPaused = false

    guard let screen = getPreferredScreen() else {
      return
    }

    let yOffset = screen.visibleFrame.height * 0.3
    let x = screen.visibleFrame.midX - baseSize.width / 2
    let y = screen.visibleFrame.midY - mainWindow.frame.height + yOffset
    mainWindow.setFrameOrigin(NSPoint(x: floor(x), y: floor(y)))

    mainWindow.setIsVisible(true)

    // Fork: the E2E build shows the panel without taking focus (Testing/E2E.swift).
    if !E2E.showWithoutFocus(mainWindow) {
      mainWindow.makeKeyAndOrderFront(self)
    }

    SolEmitter.sharedInstance.onShow(target: nil)
  }

  @objc func hideWindow() {
    hideWindow(emptyField: false, keepTyped: false)
  }

  /// Fork: `emptyField` empties the focused text field as if the user had deleted its text, so JS
  /// gets that change after the text typed before the hide and ahead of what is typed next.
  /// `keepTyped`: typedSinceHide may then say so. Hiding a hidden panel (the panel does when it
  /// resigns key) changes neither.
  @objc func hideWindow(emptyField: Bool, keepTyped: Bool) {
    let wasVisible = mainWindow.isVisible
    mainWindow.setIsVisible(false)
    if wasVisible {
      var emptied = false
      if emptyField, let editor = mainWindow.firstResponder as? NSTextView, editor.isFieldEditor {
        editor.inputContext?.discardMarkedText()
        editor.insertText("", replacementRange: NSRange(location: 0, length: editor.string.utf16.count))
        editor.undoManager?.removeAllActions()  // ⌘Z must not bring the old text back
        emptied = true
      }
      typedLock.withLock {
        typed = false
        keepsTyped = emptied && keepTyped
      }
    }
    NotificationCenter.default.post(name: Self.didHide, object: nil)
    E2E.record("hide")  // Fork: an effect the e2e tests observe
    SolEmitter.sharedInstance.onHide()
    HotKeyManager.shared.settingsHotKey?.isPaused = true
  }

  @objc func resetSize() {
    let origin = CGPoint(x: 0, y: 0)
    let size = baseSize
    let frame = NSRect(origin: origin, size: size)
    mainWindow.setFrame(frame, display: false)
    mainWindow.center()
  }

  @objc func setHeight(_ height: Int) {
    var finalHeight = height
    if height == 0 {
      finalHeight = Int(baseSize.height)
    }

    let size = NSSize(width: Int(baseSize.width), height: finalHeight)
    // Keep layout updates on the displayed panel's screen. Re-evaluating the
    // cursor here can mix an old X coordinate with another display's Y.
    guard let screen = (mainWindow.isVisible ? mainWindow.screen : nil)
      ?? getPreferredScreen() else { return }

    let yOffset = screen.visibleFrame.height * 0.3
    let y = screen.visibleFrame.midY - CGFloat(finalHeight) + yOffset

    let frame = NSRect(
      x: mainWindow.frame.minX, y: y, width: baseSize.width, height: CGFloat(finalHeight))
    self.mainWindow.setFrame(frame, display: true)

    self.rootView?.setFrameSize(size)

    self.rootView?.setFrameOrigin(NSPoint(x: 0, y: 0))
  }

  @objc func setRelativeSize(_ proportion: Double) {
    guard let screenSize = NSScreen.main?.frame.size else {
      return
    }

    let origin = CGPoint(x: 0, y: 0)
    let size = CGSize(
      width: screenSize.width * CGFloat(proportion),
      height: screenSize.height * CGFloat(proportion)
    )

    let frame = NSRect(origin: origin, size: size)
    mainWindow.setFrame(frame, display: false)
    mainWindow.center()
  }

  func toggle() {
    if mainWindow.isVisible {
      hideWindow()
    } else {
      showWindow()
    }
  }

  func setPreferredScreen(_ preferredScreen: PreferredScreen) {
    self.preferredScreen = preferredScreen
  }

  func getPreferredScreen() -> NSScreen? {
    // With one screen there is no need to ask the frontmost app where its window is.
    if NSScreen.screens.count == 1 { return NSScreen.screens.first }
    return self.preferredScreen == .frontmost
      ? getFrontmostScreen()
      : (getScreenWithMouse() ?? NSScreen.screens.first)
  }

  func getFrontmostScreen() -> NSScreen? {
    // While the panel itself is key/frontmost (e.g. typing in an already-open
    // window), fall back to its own screen instead of re-detecting, since the
    // "frontmost application" at that point is Sol itself.
    if mainWindow.isVisible, mainWindow.isKeyWindow {
      return mainWindow.screen ?? getScreenWithMouse() ?? NSScreen.screens.first
    }

    let usableScreens = screenDetector.detectScreens(
      containing: AccessibilityElement.frontmostWindowRect())
    return usableScreens?.currentScreen ?? getScreenWithMouse() ?? NSScreen.screens.first
  }

}
