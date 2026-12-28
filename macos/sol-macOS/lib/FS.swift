import Foundation

@objc public class FS: NSObject {
  @objc static func ls(path: String) throws -> [String] {
    return try FileManager.default.contentsOfDirectory(atPath: path)
  }

  @objc static func exists(path: String) -> Bool {
    return FileManager.default.fileExists(atPath: path)
  }

  @objc static func readFile(path: String) -> String? {
    if FileManager.default.fileExists(atPath: path) {
      guard let data = FileManager.default.contents(atPath: path) else {
        return nil
      }
      
      let str = String(decoding: data, as: UTF8.self)
      return str
    } else {
      return nil
    }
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

  /// Copies what is in `source` (for a symbolic link: in the file it points to).
  @objc static func copyFile(source: String, destination: String) throws {
    let file = URL(fileURLWithPath: source).resolvingSymlinksInPath()
    try FileManager.default.copyItem(at: file, to: URL(fileURLWithPath: destination))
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
