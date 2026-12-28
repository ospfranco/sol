import Foundation
import HotKey
import LaunchAtLogin

@objc(SolNative)
class SolNative: RCTEventEmitter {
  /// AppleScripts run here, one at a time: one can take as long as the app it talks to, and React
  /// Native calls all of this module's methods on one queue.
  private static let appleScriptQueue = DispatchQueue(
    label: "com.ospfranco.sol.applescript", qos: .userInitiated)

  override init() {
    super.init()
    SolEmitter.sharedInstance.registerEmitter(emitter: self)
    ApplicationSearcher.shared.onApplicationsChanged = {
      self.sendEvent(
        withName: "applicationsChanged",
        body: [])
    }
    ScriptsWatcher.shared.start(
      folder: E2E.configRoot.appendingPathComponent("scripts", isDirectory: true))
  }

  @objc override func constantsToExport() -> [AnyHashable: Any]! {
    return [
      "accentColor": NSColor.controlAccentColor.usingColorSpace(.sRGB)!
        .hexString,
      "OSVersion": E2E.osMajorVersion,  // Fork: pinned in the E2E build (Testing/E2E.swift)
      // Fork: where Sol persists everything and reads the user's files (Testing/E2E.swift).
      "configRoot": E2E.configRoot.path,
      "homeDirectory": E2E.homeDirectory.path,
      "e2e": E2E.isOn,
      "e2eOSVersion": E2E.osVersion,
      "e2eClock": E2E.fixtureClock ?? NSNull(),
    ]
  }

  @objc override func startObserving() {
    SolEmitter.sharedInstance.hasListeners = true
  }

  @objc override func stopObserving() {
    SolEmitter.sharedInstance.hasListeners = false
  }

  @objc override static func requiresMainQueueSetup() -> Bool {
    return true
  }

  func sendKeyDown(characters: String) {
    sendEvent(
      withName: "keyDown",
      body: [
        "key": characters
      ])
  }

  @objc override func supportedEvents() -> [String]? {
    return [
      "keyDown",
      "keyUp",
      "onShow",
      "onHide",
      "hotkey",
      "applicationsChanged",
      "scriptsChanged",
      "e2eRequest",  // Fork: the E2E test bridge's requests to JS (src/testing/)
    ]
  }

  @objc func getApps(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    let apps = ApplicationSearcher.shared.getAllApplications()
    resolve(apps)
  }

  @objc func openFile(_ path: String) {
    if E2E.intercept("openFile", ["path": path]) { return }
    // Opens apps as well as files
    NSWorkspace.shared.open(URL(fileURLWithPath: path))
  }

  @objc func openWithFinder(_ path: String) {
    guard let URL = URL(string: path) else {
      return
    }

    let configuration = NSWorkspace.OpenConfiguration()
    configuration.promptsUserIfNeeded = true

    let finder = NSWorkspace.shared
      .urlForApplication(withBundleIdentifier: "com.apple.finder")
    NSWorkspace.shared.open(
      [URL],
      withApplicationAt: finder!,
      configuration: configuration
    )
  }

  @objc func toggleDarkMode() {
    SolNative.appleScriptQueue.async {
      DarkMode.isEnabled = !DarkMode.isEnabled
    }
  }

  @objc func executeAppleScript(
    _ source: String, resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    SolNative.appleScriptQueue.async {
      if let error = AppleScriptHelper.runAppleScript(source) {
        reject("AppleScriptError", error["NSAppleScriptErrorMessage"] as? String, nil)
      } else {
        resolve(nil)
      }
    }
  }

  @objc func executeBashScript(
    _ source: String,
    resolver: RCTPromiseResolveBlock,
    rejecter _: RCTPromiseRejectBlock
  ) {
    ShellHelper.shWithFloatingPanel(source)
    resolver(nil)
  }

  @objc func setGlobalShortcut(_ key: String) {
    if E2E.intercept("setGlobalShortcut", ["key": key]) { return }  // Fork: E2E records it
    HotKeyManager.shared.mainHotKey?.isPaused = true
    if key == "command" {
      HotKeyManager.shared.mainHotKey = HotKey(
        key: .space,
        modifiers: [.command],
        keyDownHandler: PanelManager.shared.toggle
      )
    } else if key == "option" {
      HotKeyManager.shared.mainHotKey = HotKey(
        key: .space,
        modifiers: [.option],
        keyDownHandler: PanelManager.shared.toggle
      )
    } else if key == "control" {
      HotKeyManager.shared.mainHotKey = HotKey(
        key: .space,
        modifiers: [.control],
        keyDownHandler: PanelManager.shared.toggle
      )
    }
  }

  @objc func getAccessibilityStatus(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter _: RCTPromiseRejectBlock
  ) {
    resolve(SolNative.isAccessibilityTrusted)
  }

  // Fork: the fixture's answer in the E2E build (Testing/E2E.swift).
  private static var isAccessibilityTrusted: Bool {
    E2E.fixturePermission("accessibility").map { $0 == "authorized" } ?? AXIsProcessTrusted()
  }

  /// Fork: removes Sol's own Accessibility entry when macOS doesn't accept it. An entry made for a
  /// build with another signature looks switched on in System Settings but never applies, and it
  /// keeps macOS from asking again. Waits for tccutil, so never on the main thread.
  private static func clearStaleAccessibilityEntry() {
    guard !isAccessibilityTrusted, let bundleId = Bundle.main.bundleIdentifier, !bundleId.isEmpty
    else { return }
    if E2E.intercept("clearAccessibilityEntry", ["bundleId": bundleId]) { return }
    let tccutil = Process()
    tccutil.executableURL = URL(fileURLWithPath: "/usr/bin/tccutil")
    tccutil.arguments = ["reset", "Accessibility", bundleId]
    do {
      try tccutil.run()
      tccutil.waitUntilExit()
    } catch {
      NSLog("Could not clear the Accessibility entry: \(error)")
    }
  }

  @objc func requestAccessibilityAccess(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter _: RCTPromiseRejectBlock
  ) {
    // Fork: a stale entry goes first, off the main thread; the prompt comes whether or not that works.
    DispatchQueue.global(qos: .userInitiated).async {
      SolNative.clearStaleAccessibilityEntry()
      // Fork: the E2E build never shows the system permission prompt.
      if E2E.intercept("requestAccessibilityAccess") { resolve(false); return }
      let options: NSDictionary = [
        kAXTrustedCheckOptionPrompt.takeUnretainedValue() as NSString: true
      ]
      let accessibilityEnabled = AXIsProcessTrustedWithOptions(options)
      resolve(accessibilityEnabled)
    }
  }

  @objc func setLaunchAtLogin(_ enabled: Bool) {
    if E2E.intercept("setLaunchAtLogin", ["enabled": enabled]) { return }  // Fork: E2E records it
    if LaunchAtLogin.isEnabled != enabled {
      LaunchAtLogin.isEnabled = enabled
    }
  }

  @objc func pasteToFrontmostApp(_ content: String) {
    ClipboardHelper.pasteToFrontmostApp(content)
  }

  // Fork
  @objc func copyPassword(_ password: String) {
    ClipboardHelper.copyPassword(password)
  }

  // Fork: emptyField and keepTyped, for the hide (PanelManager.hideWindow)
  @objc func insertToFrontmostApp(_ content: String, emptyField: Bool, keepTyped: Bool) {
    ClipboardHelper.insertToFrontmostApp(content, emptyField: emptyField, keepTyped: keepTyped)
  }

  @objc func turnOnHorizontalArrowsListeners() {
    HotKeyManager.shared.catchHorizontalArrowsPress = true
  }

  @objc func turnOffHorizontalArrowsListeners() {
    HotKeyManager.shared.catchHorizontalArrowsPress = false
  }

  @objc func setWindowRelativeSize(_ relative: NSNumber) {
    DispatchQueue.main.async {
      PanelManager.shared.setRelativeSize(relative as! Double)
    }
  }

  @objc func setShowWindowOn(_ on: String) {
    switch on {
    case "screenWithFrontmost":
      PanelManager.shared.setPreferredScreen(.frontmost)
      break
    default:
      PanelManager.shared.setPreferredScreen(.withMouse)
      break
    }
  }

  @objc func showToast(_ text: String, variant: String, timeout: NSNumber) {
    // Fork: the E2E build records toasts instead of showing a window on the user's screen.
    if E2E.intercept("toast", ["text": text, "variant": variant]) { return }
    DispatchQueue.main.async {
      ToastManager.shared.showToast(
        text, variant: variant, timeout: timeout, image: nil)
    }
  }

  @objc func showWifiQR(_ SSID: String, password: String) {
    let image = WifiQR(name: SSID, password: password)
    DispatchQueue.main.async {
      let wifiInfo = "SSID: \(SSID)\nPassword: \(password)"
      ToastManager.shared.showToast(
        wifiInfo, variant: "none", timeout: 30, image: image)
    }
  }

  @objc func hasFullDiskAccess(
    _ resolve: RCTPromiseResolveBlock,
    rejecter _: RCTPromiseRejectBlock
  ) {
    resolve(BookmarkHelper.hasFullDiskAccess())
  }

  @objc func getSafariBookmarks(
    _ resolve: RCTPromiseResolveBlock,
    rejecter _: RCTPromiseRejectBlock
  ) {
    let bookmarks = BookmarkHelper.getSafariBookmars()
    resolve(bookmarks)
  }

  /// Fork: the icons the browser with this folder has for these pages (BrowserIcons.swift).
  @objc func getBookmarkIcons(
    _ folder: String,
    pages: [String],
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter _: RCTPromiseRejectBlock
  ) {
    DispatchQueue.global(qos: .utility).async {
      let found = BrowserIcons.find(
        in: URL(fileURLWithPath: folder, isDirectory: true), pages: pages)
      resolve(["icons": found.icons, "complete": found.complete])
    }
  }

  @objc func quit() {
    DispatchQueue.main.async {
      NSApplication.shared.terminate(self)
    }
  }

  /// Fork: quits Sol and opens it again from its own bundle. A shell waits until this process is
  /// gone, so two never run at once, and gives up after 10 s, so a Sol that didn't quit isn't opened
  /// again whenever it does. The pid and the path are arguments, never part of the script.
  @objc func relaunch() {
    DispatchQueue.main.async {
      let bundlePath = Bundle.main.bundlePath
      if E2E.intercept("relaunch", ["path": bundlePath]) { return }
      let script = """
        n=0
        while /bin/kill -0 "$1" 2>/dev/null; do
          n=$((n + 1)); [ "$n" -gt 100 ] && exit 1
          /bin/sleep 0.1
        done
        exec /usr/bin/open "$2"
        """
      let waiter = Process()
      waiter.executableURL = URL(fileURLWithPath: "/bin/sh")
      waiter.arguments = [
        "-c", script, "sol-relaunch", String(ProcessInfo.processInfo.processIdentifier), bundlePath,
      ]
      do {
        try waiter.run()
      } catch {
        self.showToast("Could not restart Sol: \(error.localizedDescription)", variant: "error", timeout: 4)
        return
      }
      NSApplication.shared.terminate(self)
    }
  }

  @objc func updateHotkeys(_ hotkeys: NSDictionary) {
    if E2E.intercept("updateHotkeys", ["hotkeys": hotkeys]) { return }  // Fork: E2E records it
    guard let hotkeys = hotkeys as? [String: String] else { return }
    HotKeyManager.shared.updateHotkeys(hotkeyMap: hotkeys)
  }

  // Fork: the JS side of the E2E test bridge (src/testing/); no-ops outside the E2E build.
  @objc func e2eRespond(_ id: NSNumber, json: String) {
    E2E.respond(id.intValue, json)
  }

  @objc func e2eRecord(_ json: String) {
    E2E.recordFromJS(json)
  }

}
