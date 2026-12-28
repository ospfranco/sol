import Foundation

@objc public class FS: NSObject {
  @objc static func ls(path: String) throws -> [String] {
    return try FileManager.default.contentsOfDirectory(atPath: path)
  }

  @objc static func exists(path: String) -> Bool {
    return FileManager.default.fileExists(atPath: path)
  }

  /// The file's text. What isn't valid UTF-8 is replaced, or if `strict`, makes it nil: a file that
  /// Sol writes back must not come back damaged.
  @objc static func readFile(path: String, strict: Bool) -> String? {
    guard let data = FileManager.default.contents(atPath: path) else { return nil }
    return strict ? String(data: data, encoding: .utf8) : String(decoding: data, as: UTF8.self)
  }

  /// Where a write to `path` must go: the file itself or, for a symbolic link (settings kept in a
  /// dotfiles folder, say), what it points to, even if that isn't there yet.
  private static func writeTarget(_ path: String) -> URL {
    var url = URL(fileURLWithPath: path)
    for _ in 0..<32 {  // as many links in a row as macOS follows
      guard let target = try? FileManager.default.destinationOfSymbolicLink(atPath: url.path) else { break }
      url =
        target.hasPrefix("/")
        ? URL(fileURLWithPath: target)
        : url.deletingLastPathComponent().resolvingSymlinksInPath().appendingPathComponent(target)
    }
    return url
  }

  /// Copies the text of `<name>.json` (for a symbolic link: of the file it points to) to
  /// `<name>.backup-<time>.json` next to it, for the user only. Doesn't if a copy has the same text,
  /// and keeps the newest five copies. Returns the copy's file name, or nil if there is none.
  @objc static func keepCopy(path: String, time: String) -> String? {
    let manager = FileManager.default
    let file = URL(fileURLWithPath: path)
    let folder = file.deletingLastPathComponent()
    let base = "\(file.deletingPathExtension().lastPathComponent).backup-"
    // Only the names given below: a copy the user made and named is theirs.
    let pattern = "^" + NSRegularExpression.escapedPattern(for: base) + "[0-9]{8}T[0-9]{6}(-[0-9]+)?\\.json$"
    guard let data = manager.contents(atPath: path),
      let names = try? manager.contentsOfDirectory(atPath: folder.path)
    else { return nil }
    let copies = names.filter { $0.range(of: pattern, options: .regularExpression) != nil }
      .map { folder.appendingPathComponent($0) }

    if let same = copies.first(where: { manager.contents(atPath: $0.path) == data }) {
      // It counts as new again, so it isn't the next to go.
      try? manager.setAttributes([.modificationDate: Date()], ofItemAtPath: same.path)
      return same.lastPathComponent
    }

    var copy = folder.appendingPathComponent("\(base)\(time).json")
    var number = 2
    while manager.fileExists(atPath: copy.path) {
      copy = folder.appendingPathComponent("\(base)\(time)-\(number).json")
      number += 1
    }
    guard manager.createFile(atPath: copy.path, contents: data, attributes: [.posixPermissions: 0o600]),
      manager.contents(atPath: copy.path) == data
    else {
      try? manager.removeItem(at: copy)  // half a copy, on a full disk
      return nil
    }

    let age = { (url: URL) in
      (try? manager.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date ?? .distantPast
    }
    for old in copies.sorted(by: { age($0) > age($1) }).dropFirst(4) {
      try? manager.removeItem(at: old)
    }
    return copy.lastPathComponent
  }

  @objc static func writeFile(path: String, contents: String) -> Bool {
    let parentDir = URL(fileURLWithPath: path).deletingLastPathComponent()

    if !FileManager.default.fileExists(atPath: parentDir.path) {
      do {
        try FileManager.default.createDirectory(at: parentDir, withIntermediateDirectories: true, attributes: nil)
      } catch {
        return false
      }
    }

    do {
      // Atomic writes replace the file at the path, so never the link itself.
      let target = writeTarget(path)
      try contents.write(to: target, atomically: true, encoding: .utf8)
      // Fork: only the user can read it (state.json has the search history). Best effort.
      try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: target.path)
      return true
    } catch {
      return false
    }
  }

  static func delete(_ path: String) throws {
    try FileManager.default.removeItem(at: URL(fileURLWithPath: path))
  }
}
