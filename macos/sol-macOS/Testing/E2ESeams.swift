#if SOL_E2E
  import Cocoa
  import ObjectiveC

  // Fork: isolation seams of the E2E build (docs/fork/specs/00-e2e-test-suite.md § A,
  // e2e/PROTOCOL.md). Compiled only into the E2E build. Where the OS call is an Objective-C
  // method, the seam replaces it process-wide (as the pasteboard redirect does), so every
  // caller is covered: React Native's Linking, Sol's own Swift and Objective-C, and
  // libraries. What the app would have done is recorded as an effect instead.
  enum E2ESeams {
    static func install() {
      pinAppearance()
      E2EWorkspace.install()
      E2EAppleScript.install()
      E2ENetwork.install()
      E2EAlerts.install()
      E2EDevServer.install()
      E2EProcessSignals.install()
      E2ETermination.install()
    }

    /// Light (Aqua) unless `-SolAppearance dark`. A pinned app appearance also means the
    /// system's appearance changes never reach the app, so its restart-on-change can't fire.
    private static func pinAppearance() {
      let dark = UserDefaults.standard.string(forKey: "SolAppearance") == "dark"
      NSApplication.shared.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    }

    /// Exchanges an instance method of `cls` with one defined in an extension of it.
    static func exchange(_ cls: AnyClass, _ original: String, _ replacement: Selector) {
      guard let from = class_getInstanceMethod(cls, NSSelectorFromString(original)),
        let to = class_getInstanceMethod(cls, replacement)
      else { fatalError("sol-e2e: cannot replace -[\(cls) \(original)]") }
      method_exchangeImplementations(from, to)
    }

    /// Replaces a method of a class found by name (or adds it, overriding the superclass's)
    /// with `block`, whose first argument is the receiver.
    static func replace(
      _ className: String, _ selector: String, classMethod: Bool, types: String, block: Any
    ) {
      guard let found: AnyClass = NSClassFromString(className),
        let cls = classMethod ? object_getClass(found) : found
      else { fatalError("sol-e2e: no class \(className)") }
      let sel = NSSelectorFromString(selector)
      let exists =
        classMethod
        ? class_getClassMethod(found, sel) != nil : class_getInstanceMethod(found, sel) != nil
      guard exists else { fatalError("sol-e2e: no method \(className) \(selector)") }
      class_replaceMethod(cls, sel, imp_implementationWithBlock(block), types)
    }

    static func exchangeClassMethod(_ cls: AnyClass, _ original: String, _ replacement: Selector) {
      guard let from = class_getClassMethod(cls, NSSelectorFromString(original)),
        let to = class_getClassMethod(cls, replacement)
      else { fatalError("sol-e2e: cannot replace +[\(cls) \(original)]") }
      method_exchangeImplementations(from, to)
    }
  }

  // MARK: - Opening URLs, files and apps

  /// `NSWorkspace` is where every "open" ends up: React Native's `Linking.openURL` (also for
  /// folders). Each way it opens things is recorded and reported as done. `SolNative.openFile`
  /// (apps and files) records itself, as `openFile`, before it gets here.
  enum E2EWorkspace {
    static func install() {
      let ws: AnyClass = NSWorkspace.self
      E2ESeams.exchange(ws, "openURL:", #selector(NSWorkspace.e2e_openURL(_:)))
      E2ESeams.exchange(ws, "openFile:", #selector(NSWorkspace.e2e_openFile(_:)))
      E2ESeams.exchange(
        ws, "openFile:withApplication:", #selector(NSWorkspace.e2e_openFile(_:withApplication:)))
      E2ESeams.exchange(
        ws, "openURL:configuration:completionHandler:",
        #selector(NSWorkspace.e2e_open(_:configuration:completionHandler:)))
      E2ESeams.exchange(
        ws, "openURLs:withApplicationAtURL:configuration:completionHandler:",
        #selector(NSWorkspace.e2e_open(_:withApplicationAt:configuration:completionHandler:)))
      E2ESeams.exchange(
        ws, "openApplicationAtURL:configuration:completionHandler:",
        #selector(NSWorkspace.e2e_openApplication(at:configuration:completionHandler:)))
    }
  }

  extension NSWorkspace {
    @objc func e2e_openURL(_ url: URL) -> Bool {
      E2E.record("openURL", ["url": url.absoluteString])
      return true
    }

    @objc func e2e_openFile(_ path: String) -> Bool {
      E2E.record("openFile", ["path": path])
      return true
    }

    @objc func e2e_openFile(_ path: String, withApplication app: String?) -> Bool {
      E2E.record("openFile", ["path": path, "app": app ?? NSNull()])
      return true
    }

    @objc func e2e_open(
      _ url: URL, configuration: NSWorkspace.OpenConfiguration,
      completionHandler: ((NSRunningApplication?, Error?) -> Void)?
    ) {
      E2E.record("openURL", ["url": url.absoluteString])
      completionHandler?(nil, nil)
    }

    @objc func e2e_open(
      _ urls: [URL], withApplicationAt app: URL, configuration: NSWorkspace.OpenConfiguration,
      completionHandler: ((NSRunningApplication?, Error?) -> Void)?
    ) {
      for url in urls {
        E2E.record("openURL", ["url": url.absoluteString, "app": app.path])
      }
      completionHandler?(nil, nil)
    }

    @objc func e2e_openApplication(
      at app: URL, configuration: NSWorkspace.OpenConfiguration,
      completionHandler: ((NSRunningApplication?, Error?) -> Void)?
    ) {
      E2E.record("openApp", ["path": app.path])
      completionHandler?(nil, nil)
    }
  }

  // MARK: - AppleScript

  /// Every AppleScript Sol runs (`executeAppleScript`, user scripts, system commands like
  /// sleep or dark mode) goes through `-[NSAppleScript executeAndReturnError:]`; it is
  /// recorded and succeeds with an empty result, after `SOL_E2E_APPLESCRIPT_MS` milliseconds on
  /// the thread that runs it, as a script that waits for another app would.
  enum E2EAppleScript {
    static let seconds =
      Double(ProcessInfo.processInfo.environment["SOL_E2E_APPLESCRIPT_MS"] ?? "").map { $0 / 1000 } ?? 0

    static func install() {
      E2ESeams.exchange(
        NSAppleScript.self, "executeAndReturnError:",
        #selector(NSAppleScript.e2e_executeAndReturnError(_:)))
    }
  }

  extension NSAppleScript {
    @objc func e2e_executeAndReturnError(
      _ errorInfo: AutoreleasingUnsafeMutablePointer<NSDictionary?>?
    ) -> NSAppleEventDescriptor {
      E2E.record("appleScript", ["source": source ?? ""])
      if E2EAppleScript.seconds > 0 { Thread.sleep(forTimeInterval: E2EAppleScript.seconds) }
      return NSAppleEventDescriptor.null()
    }
  }

  // MARK: - Alerts

  /// A modal alert would put a window on the user's screen and block the main thread (and so
  /// the bridge) until someone clicks it: it is recorded and answered with its first button.
  enum E2EAlerts {
    static func install() {
      E2ESeams.exchange(NSAlert.self, "runModal", #selector(NSAlert.e2e_runModal))
    }
  }

  extension NSAlert {
    @objc func e2e_runModal() -> NSApplication.ModalResponse {
      E2E.record(
        "alert",
        [
          "message": messageText, "informative": informativeText,
          "buttons": buttons.map(\.title),
        ])
      return .alertFirstButtonReturn
    }
  }

  // MARK: - Quitting

  /// Every way to quit Sol (the command, the Access page, ⌘Q in the main menu) ends in
  /// `-[NSApplication terminate:]`: it is recorded, and the app keeps running. The bridge's own
  /// `quit` exits with `E2EProcess.exit`, so it still works.
  enum E2ETermination {
    static func install() {
      E2ESeams.exchange(
        NSApplication.self, "terminate:", #selector(NSApplication.e2e_terminate(_:)))
    }
  }

  extension NSApplication {
    @objc func e2e_terminate(_ sender: Any?) {
      E2E.record("quit")
    }
  }

  // MARK: - Metro and the inspector

  /// The E2E build links React Native's debug pods (RCT_DEV), which reach for a Metro server
  /// on localhost:8081 even with the JS bundled: the packager connection (whose `reload`
  /// command would restart the JS under a test), its `/status` probe and the inspector. The
  /// user's own Metro may be running there, so none of them may connect.
  ///
  /// Not covered: JS `WebSocket` (RCTWebSocketModule on SRWebSocket) bypasses the URL
  /// protocol that replays the network; Sol doesn't use it (e2e/PROTOCOL.md).
  enum E2EDevServer {
    static func install() {
      RCTBundleURLProviderAllowPackagerServerAccess(false)
      E2ESeams.replace(
        "RCTReconnectingWebSocket", "start", classMethod: false, types: "v@:",
        block: { (_: AnyObject) in } as @convention(block) (AnyObject) -> Void)
      E2ESeams.replace(
        "RCTInspectorDevServerHelper", "connectWithBundleURL:", classMethod: true, types: "@@:@",
        block: { (_: AnyObject, _: NSURL?) -> AnyObject? in nil }
          as @convention(block) (AnyObject, NSURL?) -> AnyObject?)
    }
  }

  // MARK: - Fixtures

  /// Files the fixture puts under `<configRoot>/e2e/` (format in e2e/PROTOCOL.md).
  enum E2EFixtures {
    static var directory: URL { E2E.configRoot.appendingPathComponent("e2e", isDirectory: true) }

    static func json(_ name: String) -> Any? {
      let url = directory.appendingPathComponent(name)
      guard let data = try? Data(contentsOf: url) else { return nil }
      return try? JSONSerialization.jsonObject(with: data)
    }

    /// `e2e/Applications/`: with it, apps are found by scanning, not in `e2e/apps.json`.
    static var applicationsFolder: URL {
      directory.appendingPathComponent("Applications", isDirectory: true)
    }
    static var hasApplicationFolders: Bool {
      FileManager.default.fileExists(atPath: applicationsFolder.path)
    }

    /// `e2e/apps.json`: `[{"name", "path", "localizedName"?, "isRunning"?}]`, in the shape
    /// `ApplicationSearcher.getAllApplications` returns. No file: no apps.
    static func applications() -> [[String: Any]] {
      guard let list = json("apps.json") as? [[String: Any]] else { return [] }
      return list.compactMap { app in
        guard let name = app["name"] as? String, let path = app["path"] as? String else {
          return nil
        }
        return [
          "name": name,
          "localizedName": app["localizedName"] as? String ?? name,
          "url": URL(fileURLWithPath: path, isDirectory: true).absoluteString,
          "isRunning": app["isRunning"] as? Bool ?? false,
        ]
      }
    }

    /// `e2e/permissions.json`: `{"accessibility"?, "location"?}`, each `authorized`, `denied`,
    /// `restricted` or `notDetermined`. Left out: Accessibility is granted, location was never
    /// asked for.
    static func permission(_ name: String) -> String {
      let statuses = json("permissions.json") as? [String: Any]
      return statuses?[name] as? String ?? (name == "accessibility" ? "authorized" : "notDetermined")
    }

    /// What Sol last asked for, since the launch or the last reset.
    static var opensAtLogin = false

    /// `launchAtLogin` in `e2e/permissions.json`: what macOS says whatever Sol asks for,
    /// `enabled`, `requiresApproval`, `notRegistered` or `notFound`. Left out: macOS does it.
    static func launchAtLogin() -> String {
      let statuses = json("permissions.json") as? [String: Any]
      return statuses?["launchAtLogin"] as? String ?? (opensAtLogin ? "enabled" : "notRegistered")
    }

    /// `e2e/clock.json`: `{"now": "<ISO 8601>"}`, or nil for the real clock.
    static func clock() -> String? {
      (json("clock.json") as? [String: Any])?["now"] as? String
    }
  }

  // MARK: - Network replay

  /// Every HTTP(S) request the app makes (React Native's fetch and XMLHttpRequest run on
  /// NSURLSession) is answered from `<configRoot>/e2e/network.json`. A
  /// request without a recording fails and is reported as a test error, so a test can't
  /// silently depend on the network.
  enum E2ENetwork {
    static func install() {
      URLProtocol.registerClass(E2EURLProtocol.self)
      E2ESeams.exchangeClassMethod(
        URLSessionConfiguration.self, "defaultSessionConfiguration",
        #selector(URLSessionConfiguration.e2e_default))
      E2ESeams.exchangeClassMethod(
        URLSessionConfiguration.self, "ephemeralSessionConfiguration",
        #selector(URLSessionConfiguration.e2e_ephemeral))
    }

    struct Recording {
      let status: Int
      let headers: [String: String]
      let body: Data
    }

    /// The first recording whose method, URL and body match (format in e2e/PROTOCOL.md).
    static func match(method: String, url: String, body: String) -> Recording? {
      guard let list = E2EFixtures.json("network.json") as? [[String: Any]] else { return nil }
      for entry in list {
        if let m = entry["method"] as? String, m.uppercased() != method.uppercased() { continue }
        if let exact = entry["url"] as? String, exact != url { continue }
        if let pattern = entry["urlRegex"] as? String, !matches(pattern, url) { continue }
        if let pattern = entry["bodyRegex"] as? String, !matches(pattern, body) { continue }
        if entry["url"] == nil && entry["urlRegex"] == nil { continue }
        var data = Data((entry["body"] as? String ?? "").utf8)
        if let base64 = entry["bodyBase64"] as? String, let decoded = Data(base64Encoded: base64) {
          data = decoded
        }
        var headers = entry["headers"] as? [String: String] ?? [:]
        // Without a Content-Type, URLSession holds a small body back to sniff its type and
        // the load never completes; default one from the body (documented in PROTOCOL.md).
        if !headers.keys.contains(where: { $0.lowercased() == "content-type" }) {
          headers["Content-Type"] = defaultContentType(data)
        }
        headers["Content-Length"] = String(data.count)
        return Recording(status: entry["status"] as? Int ?? 200, headers: headers, body: data)
      }
      return nil
    }

    private static func defaultContentType(_ body: Data) -> String {
      if (try? JSONSerialization.jsonObject(with: body, options: [.fragmentsAllowed])) != nil {
        return "application/json; charset=utf-8"
      }
      let start = String(decoding: body.prefix(64), as: UTF8.self)
        .trimmingCharacters(in: .whitespacesAndNewlines)
      return start.hasPrefix("<") ? "text/html; charset=utf-8" : "text/plain; charset=utf-8"
    }

    private static func matches(_ pattern: String, _ text: String) -> Bool {
      guard let regex = try? NSRegularExpression(pattern: pattern) else { return false }
      return regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
    }
  }

  final class E2EURLProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool {
      guard let scheme = request.url?.scheme?.lowercased() else { return false }
      return scheme == "http" || scheme == "https"
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
      let method = request.httpMethod ?? "GET"
      let url = request.url?.absoluteString ?? ""
      let body = String(decoding: request.httpBody ?? Self.read(request.httpBodyStream), as: UTF8.self)
      guard let recording = E2ENetwork.match(method: method, url: url, body: body),
        let requestURL = request.url,
        let response = HTTPURLResponse(
          url: requestURL, statusCode: recording.status, httpVersion: "HTTP/1.1",
          headerFields: recording.headers)
      else {
        let message = "no recording for \(method) \(url)"
        E2EBridge.shared.testError(
          "network", message, ["method": method, "url": url, "body": String(body.prefix(2000))])
        client?.urlProtocol(
          self,
          didFailWithError: NSError(
            domain: "SolE2E", code: 1, userInfo: [NSLocalizedDescriptionKey: "sol-e2e: \(message)"]))
        return
      }
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      client?.urlProtocol(self, didLoad: recording.body)
      client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}

    private static func read(_ stream: InputStream?) -> Data {
      guard let stream else { return Data() }
      stream.open()
      defer { stream.close() }
      var data = Data()
      var buffer = [UInt8](repeating: 0, count: 16_384)
      while stream.hasBytesAvailable {
        let count = stream.read(&buffer, maxLength: buffer.count)
        if count <= 0 { break }
        data.append(buffer, count: count)
      }
      return data
    }
  }

  extension URLSessionConfiguration {
    @objc class func e2e_default() -> URLSessionConfiguration {
      let configuration = e2e_default()  // the original, after the exchange
      configuration.protocolClasses = [E2EURLProtocol.self] + (configuration.protocolClasses ?? [])
      return configuration
    }

    @objc class func e2e_ephemeral() -> URLSessionConfiguration {
      let configuration = e2e_ephemeral()
      configuration.protocolClasses = [E2EURLProtocol.self] + (configuration.protocolClasses ?? [])
      return configuration
    }
  }

  // MARK: - Signals

  /// SIGTERM and SIGINT exit through `E2EProcess.exit()`, which releases the private
  /// pasteboard (SIGKILL can't be caught).
  enum E2EProcessSignals {
    private static var sources: [DispatchSourceSignal] = []

    static func install() {
      for sig in [SIGTERM, SIGINT] {
        signal(sig, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
        source.setEventHandler { E2EProcess.exit() }
        source.resume()
        sources.append(source)
      }
    }
  }
#endif
