import Cocoa
import CoreServices

/// Tells JS when something in the scripts folder changes (`scriptsChanged`, once per batch of
/// changes). It lives as long as the app, whatever the JS runtime does, and the folder may be
/// missing: it is watched by its path.
final class ScriptsWatcher {
  static let shared = ScriptsWatcher()

  // Runs the stream's callback and is the only place that touches `folder` and `stream`.
  private let queue = DispatchQueue(label: "com.ospfranco.sol.scripts-watcher", qos: .utility)
  private var folder = ""
  private var stream: FSEventStreamRef?

  private init() {
    NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didWakeNotification, object: nil, queue: nil
    ) { [self] _ in
      queue.async { self.watch() }
      changed()  // what happened around the sleep
    }
  }

  /// Called for every JS runtime; only the first call starts watching.
  func start(folder: URL) {
    queue.async {
      if self.stream != nil { return }
      self.folder = folder.path
      self.watch()
    }
  }

  private func watch() {
    if let stream {
      FSEventStreamStop(stream)
      FSEventStreamInvalidate(stream)
      FSEventStreamRelease(stream)
      self.stream = nil
    }
    // Without a context: the watcher is never freed.
    let callback: FSEventStreamCallback = { _, _, _, _, _, _ in ScriptsWatcher.shared.changed() }
    guard
      let stream = FSEventStreamCreate(
        nil, callback, nil, [folder] as CFArray,
        FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.3,
        FSEventStreamCreateFlags(kFSEventStreamCreateFlagFileEvents))
    else { return }
    FSEventStreamSetDispatchQueue(stream, queue)
    if !FSEventStreamStart(stream) { NSLog("Could not watch \(folder)") }
    self.stream = stream
  }

  private func changed() {
    DispatchQueue.main.async { SolEmitter.sharedInstance.scriptsChanged() }
  }
}
