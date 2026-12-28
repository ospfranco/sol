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
  
  @objc static func writeFile(path: String, contents: String) -> Bool {
    let url = URL(fileURLWithPath: path)
    let parentDir = url.deletingLastPathComponent()

    if !FileManager.default.fileExists(atPath: parentDir.path) {
      do {
        try FileManager.default.createDirectory(at: parentDir, withIntermediateDirectories: true, attributes: nil)
      } catch {
        return false
      }
    }

    do {
      try contents.write(to: url, atomically: true, encoding: .utf8)
      // Fork: only the user can read it (state.json has the search history). Best effort.
      try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: path)
      return true
    } catch {
      return false
    }
  }
}
