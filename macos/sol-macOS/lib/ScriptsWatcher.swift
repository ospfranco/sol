import Cocoa
import CoreServices

/// Tells JS when something in the scripts folder changes (`scriptsChanged`, once per batch of
/// changes). It lives as long as the app, whatever the JS runtime does. The folder may be missing,
/// and it, a folder above it or a script in it may be a link: FSEvents follows links only when a
/// stream is made, so `paths` holds what they lead to, and a change in that makes a new stream.
final class ScriptsWatcher {
  static let shared = ScriptsWatcher()

  // Runs the stream's callback and is the only place that touches what follows.
  private let queue = DispatchQueue(label: "com.ospfranco.sol.scripts-watcher", qos: .utility)
  private var folder = ""
  private var paths = Paths(folder: "")
  private var stream: FSEventStreamRef?

  private init() {
    NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didWakeNotification, object: nil, queue: nil
    ) { [self] _ in
      queue.async {
        self.watch(Paths(folder: self.folder))
        self.changed()  // what happened around the sleep
      }
    }
  }

  /// Called for every JS runtime; only the first call starts watching.
  func start(folder: URL) {
    queue.async {
      if self.stream != nil { return }
      self.folder = folder.path
      self.watch(Paths(folder: self.folder))
    }
  }

  private func watch(_ paths: Paths) {
    if let stream {
      FSEventStreamStop(stream)
      FSEventStreamInvalidate(stream)
      FSEventStreamRelease(stream)
      self.stream = nil
    }
    self.paths = paths
    // Without a context: the watcher is never freed.
    let callback: FSEventStreamCallback = { _, _, count, eventPaths, flags, _ in
      let eventPaths = unsafeBitCast(eventPaths, to: NSArray.self) as? [String] ?? []
      let lost = (0..<count).contains {
        flags[$0] & FSEventStreamEventFlags(kFSEventStreamEventFlagMustScanSubDirs) != 0
      }
      ScriptsWatcher.shared.handle(eventPaths, lost: lost)
    }
    guard
      let stream = FSEventStreamCreate(
        nil, callback, nil, [paths.parent] + paths.scripts as CFArray,
        FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.3,
        FSEventStreamCreateFlags(kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagUseCFTypes))
    else { return }
    FSEventStreamSetDispatchQueue(stream, queue)
    if !FSEventStreamStart(stream) { NSLog("Could not watch \(folder)") }
    self.stream = stream
  }

  /// `lost`: macOS doesn't say what changed.
  private func handle(_ events: [String], lost: Bool) {
    // Sol saves its own files next to the scripts folder: those don't count.
    guard lost || events.contains(where: paths.concern) else { return }
    let now = Paths(folder: folder)
    if now != paths { watch(now) }
    changed()
  }

  private func changed() {
    DispatchQueue.main.async { SolEmitter.sharedInstance.scriptsChanged() }
  }

  /// Where the scripts are, without links.
  private struct Paths: Equatable {
    /// The folder that holds the scripts folder, or the link to it.
    let parent: String
    /// The scripts folder's place in `parent`, the folder itself, and the files its links lead to.
    let scripts: [String]

    init(folder: String) {
      let entry = folder as NSString
      parent = Self.resolve(entry.deletingLastPathComponent)
      let real = Self.resolve(folder)
      let files = (try? FileManager.default.contentsOfDirectory(atPath: real)) ?? []
      let targets = files.sorted().map { real + "/" + $0 }.filter(Self.isLink).map { Self.resolve($0) }
      scripts = [parent + "/" + entry.lastPathComponent, real] + targets.filter { !Self.isFolder($0) }
    }

    func concern(_ event: String) -> Bool {
      scripts.contains { event == $0 || event.hasPrefix($0 + "/") }
    }

    private static func isLink(_ path: String) -> Bool {
      (try? FileManager.default.destinationOfSymbolicLink(atPath: path)) != nil
    }

    private static func isFolder(_ path: String) -> Bool {
      var isFolder: ObjCBool = false
      return FileManager.default.fileExists(atPath: path, isDirectory: &isFolder) && isFolder.boolValue
    }

    /// The path without links, also if what it leads to is missing. (Not `resolvingSymlinksInPath`:
    /// that takes /private off, which the events have.)
    private static func resolve(_ path: String, links: Int = 8) -> String {
      if let real = realpath(path, nil) {
        defer { free(real) }
        return String(cString: real)
      }
      let parent = (path as NSString).deletingLastPathComponent
      if parent == path || parent.isEmpty { return path }
      if links > 0, let target = try? FileManager.default.destinationOfSymbolicLink(atPath: path) {
        return resolve(target.hasPrefix("/") ? target : parent + "/" + target, links: links - 1)
      }
      return (resolve(parent, links: links) as NSString)
        .appendingPathComponent((path as NSString).lastPathComponent)
    }
  }
}
