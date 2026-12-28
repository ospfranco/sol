import Cocoa

// Fork: test mode for the E2E build (docs/fork/specs/00-e2e-test-suite.md).
// Upstream files call into this only at the lowest OS boundary (hotkey registration,
// login items, pasteboard, window focus, file locations, keystroke posting); feature code
// never branches on test mode. Outside the E2E build everything here is a constant or a
// no-op, and the bridge and seams (E2EBridge.swift, E2ESeams.swift) aren't compiled at all.
enum E2E {
  #if SOL_E2E
    static let isOn = true
  #else
    static let isOn = false
  #endif

  /// Root of everything Sol persists: `~/.config/sol` normally. The E2E build requires
  /// `-SolConfigRoot <dir>` and refuses the real one, so a test can never touch it.
  static let configRoot: URL = {
    let real = FileManager.default.homeDirectoryForCurrentUser
      .appendingPathComponent(".config", isDirectory: true)
      .appendingPathComponent("sol", isDirectory: true)
    #if SOL_E2E
      guard let path = UserDefaults.standard.string(forKey: "SolConfigRoot"), !path.isEmpty
      else { fatalError("sol-e2e: launch with -SolConfigRoot <dir>") }
      let root = URL(fileURLWithPath: path, isDirectory: true).resolvingSymlinksInPath()
      let realPath = real.resolvingSymlinksInPath().path
      if root.path == realPath || root.path.hasPrefix(realPath + "/") {
        fatalError("sol-e2e: refusing to use the real config root \(realPath)")
      }
      try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
      return root
    #else
      return real
    #endif
  }()

  /// The user's home directory, where Sol reads browser bookmarks: the real one normally,
  /// `<configRoot>/e2e/home` in the E2E build, so the fixture decides what is there.
  static let homeDirectory: URL = {
    #if SOL_E2E
      return configRoot.appendingPathComponent("e2e/home", isDirectory: true)
    #else
      return FileManager.default.homeDirectoryForCurrentUser
    #endif
  }()

  /// The user's Library directory: the real one normally, the fixture home's in E2E.
  static func libraryDirectory(_ real: URL) -> URL {
    #if SOL_E2E
      return homeDirectory.appendingPathComponent("Library", isDirectory: true)
    #else
      return real
    #endif
  }

  /// The macOS version the app reports (emoji support and settings depend on it): the real
  /// one normally, `-SolOSVersion` (default 26.0) in E2E, so results don't change with the
  /// machine's macOS.
  static let osVersion: String = {
    #if SOL_E2E
      return UserDefaults.standard.string(forKey: "SolOSVersion") ?? "26.0"
    #else
      let v = ProcessInfo.processInfo.operatingSystemVersion
      return "\(v.majorVersion).\(v.minorVersion).\(v.patchVersion)"
    #endif
  }()

  static var osMajorVersion: Int {
    Int(osVersion.split(separator: ".").first ?? "")
      ?? ProcessInfo.processInfo.operatingSystemVersion.majorVersion
  }

  /// In the E2E build: makes the process safe to run next to the user's session. Called from
  /// the app delegate's init, before launching finishes:
  /// - the app may never activate, so it can't take the user's focus;
  /// - `NSPasteboard.general` is this instance's private pasteboard, for native code and
  ///   React Native's Clipboard alike, so the user's clipboard is never read or written;
  /// - opening URLs, files and apps and AppleScript are recorded instead of performed,
  ///   network requests are replayed from the fixture, and the
  ///   appearance is pinned (E2ESeams.swift);
  /// - the app exits when the process that launched it does, so no instance is orphaned.
  static func configureProcess() {
    #if SOL_E2E
      NSApplication.shared.setActivationPolicy(.prohibited)
      E2EProcess.redirectGeneralPasteboard()
      E2ESeams.install()
      E2EProcess.exitWithParent()
    #endif
  }

  /// In the E2E build: records a side effect the user could see (the action still happens).
  static func record(_ kind: String, _ payload: [String: Any] = [:]) {
    #if SOL_E2E
      E2EBridge.shared.record(kind, payload)
    #endif
  }

  /// In the E2E build: records an OS side effect instead of performing it, and returns true.
  /// Elsewhere returns false, and the caller performs it.
  static func intercept(_ kind: String, _ payload: [String: Any] = [:]) -> Bool {
    #if SOL_E2E
      E2EBridge.shared.record(kind, payload)
      return true
    #else
      return false
    #endif
  }

  /// In the E2E build: records that `recorder` started, gives it the keys the bridge delivers
  /// instead of a session-wide event tap, which would take the user's, and returns true.
  static func recordShortcut(with recorder: KeyboardShortcutRecorder) -> Bool {
    #if SOL_E2E
      E2EBridge.shared.record("recordShortcut", [:])
      E2EBridge.shared.shortcutRecorder = recorder
      return true
    #else
      return false
    #endif
  }

  /// In the E2E build: the fixture's answer (`<configRoot>/e2e/permissions.json`, read again at
  /// every check) for a permission whose real one depends on the machine (a child process
  /// inherits it from its terminal). Elsewhere nil, and the caller asks macOS.
  static func fixturePermission(_ name: String) -> String? {
    #if SOL_E2E
      return E2EFixtures.permission(name)
    #else
      return nil
    #endif
  }

  /// In the E2E build: the status of Sol as a login item, from the fixture or else what Sol last
  /// asked for. Elsewhere nil, and the caller asks macOS.
  static func fixtureLaunchAtLogin() -> String? {
    #if SOL_E2E
      return E2EFixtures.launchAtLogin()
    #else
      return nil
    #endif
  }

  /// In the E2E build: Sol asked to open at login, or not to. No-op elsewhere.
  static func setFixtureLaunchAtLogin(_ enabled: Bool) {
    #if SOL_E2E
      E2EFixtures.opensAtLogin = enabled
    #endif
  }

  /// In the E2E build: shows the panel without making it key (no focus taken), invisible
  /// and click-through unless SOL_E2E_VISIBLE=1, and returns true. Elsewhere returns false.
  static func showWithoutFocus(_ window: NSWindow) -> Bool {
    #if SOL_E2E
      let visible = ProcessInfo.processInfo.environment["SOL_E2E_VISIBLE"] == "1"
      window.alphaValue = visible ? 1 : 0
      window.ignoresMouseEvents = !visible
      window.orderFrontRegardless()
      E2EBridge.shared.record("show", [:])
      return true
    #else
      return false
    #endif
  }

  /// In the E2E build: the app list from the fixture (`<configRoot>/e2e/apps.json`) instead
  /// of scanning /Applications; nil if the fixture has application folders to scan. Elsewhere
  /// nil, and the caller scans.
  static func fixtureApplications() -> [[String: Any]]? {
    #if SOL_E2E
      return E2EFixtures.hasApplicationFolders ? nil : E2EFixtures.applications()
    #else
      return nil
    #endif
  }

  /// In the E2E build: the folders to scan for apps, `<configRoot>/e2e/Applications` and
  /// `Applications` in the fixture's home, which may be missing. Elsewhere nil: the real ones.
  static func fixtureApplicationFolders() -> [URL]? {
    #if SOL_E2E
      return [E2EFixtures.applicationsFolder, homeDirectory.appendingPathComponent("Applications", isDirectory: true)]
    #else
      return nil
    #endif
  }

  /// The fixture's frozen time (`<configRoot>/e2e/clock.json`) at launch, for the JS side;
  /// nil outside E2E or without one.
  static var fixtureClock: String? {
    #if SOL_E2E
      return E2EFixtures.clock()
    #else
      return nil
    #endif
  }

  /// A reply from the JS side of the bridge (`SolNative.e2eRespond`); no-op outside E2E.
  static func respond(_ id: Int, _ json: String) {
    #if SOL_E2E
      E2EBridge.shared.jsResponded(id, json)
    #endif
  }

  /// An effect or test error reported by the JS side (`SolNative.e2eRecord`); no-op outside E2E.
  static func recordFromJS(_ json: String) {
    #if SOL_E2E
      E2EBridge.shared.jsRecorded(json)
    #endif
  }

  /// Starts the test bridge in the E2E build.
  static func start() {
    #if SOL_E2E
      E2EBridge.shared.start()
    #endif
  }
}

/// `E2E.intercept` for Objective-C callers (JSIBindings.mm).
@objc(SolE2E) final class E2EObjC: NSObject {
  @objc static var isOn: Bool { E2E.isOn }

  /// The IP address the E2E build reports, from the documentation range (RFC 5737).
  @objc static let ipAddress = "192.0.2.1"

  @objc static func intercept(_ kind: String, payload: [String: Any]) -> Bool {
    E2E.intercept(kind, payload)
  }

  @objc static func fixturePermission(_ name: String) -> String? {
    E2E.fixturePermission(name)
  }
}

#if SOL_E2E
  enum E2EProcess {
    /// This instance's private pasteboard, which `NSPasteboard.general` returns in E2E.
    static let pasteboard = NSPasteboard.withUniqueName()

    /// Exits, releasing the private pasteboard so the pasteboard server doesn't keep it.
    ///
    /// `_exit`, not `exit`: `exit` runs C++ static destructors on the main thread while
    /// React Native's JavaScript thread keeps running, and work on that thread can then
    /// call into destroyed component descriptors and abort. Only stdio needs flushing; the pasteboard is released here.
    static func exit() -> Never {
      pasteboard.releaseGlobally()
      fflush(nil)
      Darwin._exit(0)
    }

    static func redirectGeneralPasteboard() {
      let general = NSSelectorFromString("generalPasteboard")
      guard
        let original = class_getClassMethod(NSPasteboard.self, general),
        let replacement = class_getClassMethod(
          NSPasteboard.self, #selector(NSPasteboard.e2ePrivateGeneral))
      else { fatalError("sol-e2e: could not redirect the general pasteboard") }
      method_exchangeImplementations(original, replacement)
      guard NSPasteboard.general.name == pasteboard.name else {
        fatalError("sol-e2e: the general pasteboard is still the user's")
      }
    }

    private static var parentWatch: DispatchSourceProcess?

    static func exitWithParent() {
      let parent = getppid()
      guard parent > 1 else { return }
      let source = DispatchSource.makeProcessSource(
        identifier: parent, eventMask: .exit, queue: .main)
      source.setEventHandler { E2EProcess.exit() }
      source.resume()
      parentWatch = source
      if getppid() != parent { E2EProcess.exit() }  // the parent died before the watch started
    }
  }

  extension NSPasteboard {
    @objc class func e2ePrivateGeneral() -> NSPasteboard {
      E2EProcess.pasteboard
    }
  }
#endif
