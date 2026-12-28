import Cocoa
import CoreServices

/// Tells JS when something in the scripts folder changes (`scriptsChanged`, once per batch of
/// changes). It lives as long as the app, whatever the JS runtime does. The folder may be missing,
/// and it, a folder above it or a script in it may be a link: FSEvents follows links only when a
/// stream is made, so `paths` holds what they lead to, and a change in that makes a new stream. A
/// link itself can be far from the scripts, such as in the home folder. FSEvents would report all that
/// happens below that folder, so `crossings` watches only which files the folder holds.
final class ScriptsWatcher {
  static let shared = ScriptsWatcher()

  // Runs the stream's callback and is the only place that touches what follows.
  private let queue = DispatchQueue(label: "com.ospfranco.sol.scripts-watcher", qos: .utility)
  private var folder = ""
  private var paths = Paths(folder: "")
  private var stream: FSEventStreamRef?
  private var crossings: [DispatchSourceFileSystemObject] = []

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
    crossings.forEach { $0.cancel() }
    crossings = paths.crossings.compactMap(watchCrossing)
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
    guard FSEventStreamStart(stream) else {
      NSLog("Could not watch \(folder)")
      FSEventStreamInvalidate(stream)
      FSEventStreamRelease(stream)
      return
    }
    self.stream = stream
    recheck()  // a link may have changed before the stream started
  }

  /// Nil if the folder is missing or Sol may not read it.
  private func watchCrossing(_ folder: String) -> DispatchSourceFileSystemObject? {
    let descriptor = open(folder, O_EVTONLY)
    if descriptor < 0 { return nil }
    let source = DispatchSource.makeFileSystemObjectSource(
      fileDescriptor: descriptor, eventMask: [.write, .delete, .rename], queue: queue)
    source.setEventHandler { [self, unowned source] in
      // A folder that is gone may have another in its place, with the same path.
      recheck(force: !source.data.isDisjoint(with: [.delete, .rename]))
    }
    source.setCancelHandler { close(descriptor) }
    source.resume()
    return source
  }

  /// Watches anew if the scripts are elsewhere now.
  private func recheck(force: Bool = false) {
    let now = Paths(folder: folder)
    guard force || now != paths else { return }
    watch(now)
    changed()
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
    /// The folders with a link on the way to one of these, or where the next part of the way
    /// is missing.
    let crossings: Set<String>

    init(folder: String) {
      let entry = folder as NSString
      var crossings = Set<String>()
      let parent = Self.resolve(entry.deletingLastPathComponent, &crossings)
      let real = Self.resolve(folder, &crossings)
      let files = (try? FileManager.default.contentsOfDirectory(atPath: real)) ?? []
      let targets = files.sorted().map { real + "/" + $0 }.filter { Self.link($0) != nil }
        .map { Self.resolve($0, &crossings) }
      self.parent = parent
      scripts = [parent + "/" + entry.lastPathComponent, real] + targets.filter { !Self.isFolder($0) }
      self.crossings = crossings.subtracting([real])
    }

    func concern(_ event: String) -> Bool {
      event == parent || scripts.contains { event == $0 || event.hasPrefix($0 + "/") }
    }

    private static func link(_ path: String) -> String? {
      try? FileManager.default.destinationOfSymbolicLink(atPath: path)
    }

    private static func isFolder(_ path: String) -> Bool {
      var isFolder: ObjCBool = false
      return FileManager.default.fileExists(atPath: path, isDirectory: &isFolder) && isFolder.boolValue
    }

    /// The path without links, also if what it leads to is missing. (Not `resolvingSymlinksInPath`:
    /// that takes /private off, which the events have.) Adds the folders it crossed to `crossings`.
    private static func resolve(_ path: String, _ crossings: inout Set<String>) -> String {
      func parts(_ path: String) -> [Substring] { path.split(separator: "/").reversed() }
      var rest = parts(path)
      var real = ""
      var links = 0
      while let part = rest.popLast() {
        if part == "." { continue }
        if part == ".." {
          real = real.isEmpty ? "" : canonical((real as NSString).deletingLastPathComponent)
          continue
        }
        let next = real + "/" + part
        if links < 32, let target = link(next) {
          links += 1
          rest += parts(target)
          crossings.insert(real.isEmpty ? "/" : real)
          if target.hasPrefix("/") { real = "" }
        } else {
          if !FileManager.default.fileExists(atPath: next) {
            crossings.insert(real.isEmpty ? "/" : real)
          }
          real = canonical(next)
        }
      }
      return real.isEmpty ? "/" : real
    }

    /// As the events write it: with the capitals the disk has. "" for the root.
    private static func canonical(_ path: String) -> String {
      guard let real = realpath(path, nil) else { return path }
      defer { free(real) }
      let name = String(cString: real)
      return name == "/" ? "" : name
    }
  }
}
