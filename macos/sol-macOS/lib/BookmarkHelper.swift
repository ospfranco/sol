import Foundation

@objc
class BookmarkHelper: NSObject {
  // Fork: in the fixture's home in the E2E build (Testing/E2E.swift).
  private static var safariBookmarks: URL {
    E2E.libraryDirectory(
      FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library", isDirectory: true)
    ).appendingPathComponent("Safari/Bookmarks.plist")
  }

  /// macOS lets only apps with Full Disk Access open this file.
  static func hasFullDiskAccess() -> Bool {
    guard let file = try? FileHandle(forReadingFrom: safariBookmarks) else { return false }
    try? file.close()
    return true
  }

  /// Safari's bookmarks, as `readSafariBookmarks`; none if the file can't be read.
  static func getSafariBookmarks() -> [[String: String]] {
    readSafariBookmarks() ?? []
  }

  /// Safari's bookmarks, each with a `title`, a `url` and, if it has one, Safari's own id for it as
  /// `guid`; nil if the file can't be read.
  static func readSafariBookmarks() -> [[String: String]]? {
    guard let data = try? Data(contentsOf: safariBookmarks),
      let root = try? PropertyListSerialization.propertyList(from: data, format: nil)
    else { return nil }
    return bookmarks(in: root)
  }

  /// Something that differs once the file at the path was written again or replaced; nil if there is
  /// none. Take it before reading the file, so a change in between counts as one.
  static func fileStamp(path: String) -> String? {
    var file = stat()
    guard stat(path, &file) == 0 else { return nil }
    return "\(file.st_ino)-\(file.st_size)-\(file.st_mtimespec.tv_sec).\(file.st_mtimespec.tv_nsec)"
  }

  private static func bookmarks(in entry: Any) -> [[String: String]] {
    guard let entry = entry as? [String: Any] else { return [] }
    if let children = entry["Children"] as? [Any] {
      return children.flatMap(bookmarks)
    }
    guard let url = entry["URLString"] as? String else { return [] }
    let title = (entry["URIDictionary"] as? [String: Any])?["title"] as? String ?? ""
    var bookmark = ["title": title.isEmpty ? url : title, "url": url]
    bookmark["guid"] = entry["WebBookmarkUUID"] as? String
    return [bookmark]
  }
}
