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

  /// Safari's bookmarks, each with a `title` and `url`; none if the file can't be read.
  static func getSafariBookmarks() -> [[String: String]] {
    guard let data = try? Data(contentsOf: safariBookmarks),
      let root = try? PropertyListSerialization.propertyList(from: data, format: nil)
    else { return [] }
    return bookmarks(in: root)
  }

  private static func bookmarks(in entry: Any) -> [[String: String]] {
    guard let entry = entry as? [String: Any] else { return [] }
    if let children = entry["Children"] as? [Any] {
      return children.flatMap(bookmarks)
    }
    guard let url = entry["URLString"] as? String else { return [] }
    let title = (entry["URIDictionary"] as? [String: Any])?["title"] as? String ?? ""
    return [["title": title.isEmpty ? url : title, "url": url]]
  }
}
