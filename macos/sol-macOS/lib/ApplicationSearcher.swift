import Cocoa
import CoreServices

/// An application on disk.
struct Application {
  let name: String
  var localizedName: String
  let url: URL
}

/// The installed apps. The folders are only scanned again when something in them changed, which each
/// call checks: a look at the folders and apps themselves takes about a millisecond, and unlike file
/// system events it can't come late, get lost around a sleep or miss a folder that wasn't there yet.
@objc public class ApplicationSearcher: NSObject {
  let searchDepth = 4
  let fileManager = FileManager()

  let resourceKeys: [URLResourceKey] = [
    .isExecutableKey,
    .isApplicationKey,
  ]

  @objc public static let shared = ApplicationSearcher()

  private let queue = DispatchQueue(label: "com.ospfranco.sol.applications", qos: .userInitiated)
  /// What the last scan found. Only used on `queue`.
  private var lastScan: Scan?

  /// How long after an app was installed, renamed or updated its display name is asked again:
  /// Spotlight gives the untranslated or the old one until it has indexed the app.
  private static let indexingTime: TimeInterval = 60 * 60

  var fixedUrls: [URL] = [
    URL(fileURLWithPath: "/System/Library/CoreServices/Finder.app")
  ]

  let ignoredPatterns: Set<String> = [
    "Audio MIDI Setup.app",
    "Script Editor.app",
    "Grapher.app",
    "Airport Utility.app",
    "ColorSync Utility.app",
    "Bluetooth File Exchange.app",
    "Tips",
    "Siri.app",
    ".DS_Store",
    ".localized",
    "Icon",
    "en_US.strings",
    "Tips.app",
  ]

  override init() {
    super.init()

    if #unavailable(macOS 14) {
      fixedUrls.append(
        URL(
          fileURLWithPath:
            "/System/Library/CoreServices/Applications/Screen Sharing.app"
        )
      )
    }

    if #available(macOS 15, *) {
      fixedUrls.append(
        URL(
          fileURLWithPath:
            "/System/Library/CoreServices/Applications/Keychain Access.app")
      )
    }
  }

  @objc public func getAllApplications() -> [[String: Any]] {
    // Fork: the E2E build lists the fixture's apps (Testing/E2E.swift).
    if let apps = E2E.fixtureApplications() { return apps }

    let running = Set(
      NSWorkspace.shared.runningApplications.compactMap { $0.bundleURL?.absoluteString })
    return queue.sync { currentApplications() }.map { application in
      let url = application.url.absoluteString
      return [
        "name": application.name,
        "localizedName": application.localizedName,
        "url": url,
        "isRunning": running.contains(url),
      ]
    }
  }

  private func currentApplications() -> [Application] {
    if var scan = lastScan, scan.isCurrent() {
      for (key, application) in scan.applications where isNew(application) {
        scan.applications[key]?.localizedName = displayName(of: application.url)
      }
      lastScan = scan
      return scan.sortedApplications
    }
    let scan = scanFolders()
    lastScan = scan
    return scan.sortedApplications
  }

  /// Installed, renamed or updated a short while ago; an update can leave the app's folder as it was.
  private func isNew(_ application: Application) -> Bool {
    let now = Date().timeIntervalSince1970
    return [application.url, application.url.appendingPathComponent("Contents/Info.plist")]
      .compactMap { Scan.look(at: $0.path) }
      .contains { now - TimeInterval($0.st_ctimespec.tv_sec) < Self.indexingTime }
  }

  private func displayName(of url: URL) -> String {
    guard let item = MDItemCreateWithURL(nil, url as CFURL),
      let name = MDItemCopyAttribute(item, kMDItemDisplayName) as? String
    else { return url.deletingPathExtension().lastPathComponent }
    return name.hasSuffix(".app") ? String(name.dropLast(4)) : name
  }

  /// What a scan found, and what it looked at to find it.
  private struct Scan {
    /// By URL: links can lead to an app that is also found itself.
    var applications: [String: Application] = [:]
    /// The folders and apps the scan went through as they were just before it read them; nil for one
    /// that wasn't there. By the path it took, so a link that leads elsewhere now counts as changed.
    private var seen: [String: Stamp?] = [:]
    /// Aliases that lead nowhere, such as to a disk that isn't connected.
    var brokenAliases: [URL] = []
    /// Not if something couldn't be read: that can be over without a change on disk.
    var isComplete = true

    private struct Stamp: Equatable {
      let device: dev_t
      let file: ino_t
      let mode: mode_t
      let seconds: Int
      let nanoseconds: Int
    }

    var sortedApplications: [Application] {
      applications.sorted { $0.key < $1.key }.map(\.value)
    }

    /// The file at the path, or at the end of the links there; nil if there is none.
    static func look(at path: String) -> stat? {
      var file = stat()
      return stat(path, &file) == 0 ? file : nil
    }

    private static func stamp(_ file: stat?) -> Stamp? {
      file.map {
        Stamp(
          device: $0.st_dev, file: $0.st_ino, mode: $0.st_mode, seconds: $0.st_mtimespec.tv_sec,
          nanoseconds: $0.st_mtimespec.tv_nsec)
      }
    }

    /// Call it before reading what is there. Returns whether there is anything.
    @discardableResult
    mutating func remember(_ url: URL) -> Bool {
      let stamp = Self.stamp(Self.look(at: url.path))
      if !seen.keys.contains(url.path) { seen.updateValue(stamp, forKey: url.path) }
      return stamp != nil
    }

    /// Whether a scan would find the same now.
    func isCurrent() -> Bool {
      isComplete && seen.allSatisfy { path, stamp in Self.stamp(Self.look(at: path)) == stamp }
        && !brokenAliases.contains {
          (try? URL(resolvingAliasFileAt: $0, options: [.withoutUI, .withoutMounting])) != nil
        }
    }
  }

  private func getApplicationDirectories() -> [URL] {
    if let folders = E2E.fixtureApplicationFolders() { return folders }
    // Each domain's first; the user's own also while it doesn't exist
    return [.localDomainMask, .systemDomainMask, .userDomainMask].compactMap {
      fileManager.urls(for: .applicationDirectory, in: $0).first
    }
  }

  private func scanFolders() -> Scan {
    E2E.record("scanApplications")
    var scan = Scan()
    var appUrls = E2E.isOn ? [] : fixedUrls
    for directory in getApplicationDirectories() {
      appUrls.append(contentsOf: getApplicationUrlsAt(directory, scan: &scan))
    }

    for var url in appUrls {
      scan.remember(url)
      do {
        if try url.resourceValues(forKeys: [.isAliasFileKey]).isAliasFile == true {
          url = try URL(resolvingAliasFileAt: url)
        }
      } catch {
        // More than likely just a dangling alias from a botched de-installation
        scan.brokenAliases.append(url)
        continue
      }

      // The app itself, and what holds its name: an update can leave the app's folder as it was.
      let exists = scan.remember(url)
      scan.remember(url.appendingPathComponent("Contents/Info.plist"))
      if !exists { continue }

      do {
        let resourceValues = try url.resourceValues(forKeys: Set(resourceKeys))
        if resourceValues.isExecutable == true && resourceValues.isApplication == true {
          scan.applications[url.absoluteString] = Application(
            name: url.deletingPathExtension().lastPathComponent,
            localizedName: displayName(of: url), url: url)
        }
      } catch {
        scan.isComplete = false
        NSLog("%@", "Could not read the application at \(url.path): \(error.localizedDescription)")
      }
    }
    return scan
  }

  private func getApplicationUrlsAt(_ url: URL, scan: inout Scan, depth: Int = 0) -> [URL] {
    if depth > searchDepth {
      return []
    }

    if ignoredPatterns.contains(url.lastPathComponent) {
      return []
    }

    if url.pathExtension == "app" {
      return [url]
    }

    // A file in a folder needs no look of its own: the folder changes when it comes or goes.
    if let file = Scan.look(at: url.path), file.st_mode & S_IFMT != S_IFDIR {
      return []
    }
    if !scan.remember(url) {
      return []
    }

    // Check if this is a symbolic link and resolve it
    var resolvedUrl = url
    if (try? url.resourceValues(forKeys: [.isSymbolicLinkKey]))?.isSymbolicLink == true {
      resolvedUrl = url.resolvingSymlinksInPath()

      if ignoredPatterns.contains(resolvedUrl.lastPathComponent) {
        return []
      }

      // If the symbolic link points to an app, return it
      if resolvedUrl.pathExtension == "app" {
        return [resolvedUrl]
      }
    }

    do {
      let contents = try fileManager.contentsOfDirectory(
        at: resolvedUrl,
        includingPropertiesForKeys: [],
        options: [
          .skipsSubdirectoryDescendants,
          .skipsPackageDescendants,
        ]
      )
      return contents.flatMap { getApplicationUrlsAt($0, scan: &scan, depth: depth + 1) }
    } catch {
      scan.isComplete = false
      let nsError = error as NSError

      // Silently ignore permission errors
      if nsError.domain == NSCocoaErrorDomain
        && nsError.code == NSFileReadNoPermissionError
      {
        return []
      }

      // Silently ignore "file not found" errors - these occur with
      // race conditions where files are deleted between directory listing and access
      if nsError.domain == NSPOSIXErrorDomain && nsError.code == 2 {
        return []
      }
      if nsError.domain == NSCocoaErrorDomain && nsError.code == NSFileReadNoSuchFileError {
        return []
      }

      NSLog(
        "%@", "Could not list the applications in \(url.path): \(error.localizedDescription)")
      return []
    }
  }
}
