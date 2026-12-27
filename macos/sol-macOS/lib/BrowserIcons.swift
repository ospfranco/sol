import AppKit
import CryptoKit
import SQLite3

/// Fork: icons for bookmarks, from what the browser keeps on disk next to them, so that none is
/// asked of the network. A page has the browser's icon for it, else that of another page of its site.
enum BrowserIcons {
  private static let size = 64  // pixels; Sol shows icons at up to 24 points
  private static let maxSize = 2048  // larger images take long to read, and aren't icons
  private static let maxBytes = 2_000_000
  private static let copyPrefix = "sol-bookmark-icons-"

  /// Chromium: images in the profile's `Favicons` database.
  private static let chromiumQuery = """
    SELECT image_data FROM favicon_bitmaps WHERE length(image_data) BETWEEN 1 AND \(maxBytes) AND icon_id = (
      SELECT icon_id FROM icon_mapping m WHERE page_url BETWEEN ?1 AND ?2 AND EXISTS (
        SELECT 1 FROM favicon_bitmaps b WHERE b.icon_id = m.icon_id AND length(b.image_data) BETWEEN 1 AND \(maxBytes)
      ) LIMIT 1
    ) ORDER BY abs(width - \(size)) LIMIT 1
    """
  /// Safari: files next to its database, each named after the MD5 of the icon's id.
  private static let safariQuery = "SELECT uuid FROM page_url WHERE url BETWEEN ?1 AND ?2 LIMIT 1"

  /// PNG data URIs by page address, for the pages that have an icon. `complete` is false when the
  /// browser's files couldn't be read to the end, so a page without an icon may still have one.
  typealias Found = (icons: [String: String], complete: Bool)

  /// `folder` is a Chromium profile or Safari's Library folder. Reads files: never call it on the
  /// main thread.
  static func find(in folder: URL, pages: [String]) -> Found {
    removeAbandonedCopies()
    let chromium = folder.appendingPathComponent("Favicons")
    if FileManager.default.fileExists(atPath: chromium.path) {
      return query(chromium, chromiumQuery, pages) { $0 }
    }
    let safari = folder.appendingPathComponent("Favicon Cache")
    let database = safari.appendingPathComponent("favicons.db")
    guard FileManager.default.fileExists(atPath: database.path) else { return ([:], true) }
    return query(database, safariQuery, pages) { id in
      let name = Insecure.MD5.hash(data: id).map { String(format: "%02X", $0) }.joined()
      let file = safari.appendingPathComponent("favicons/\(name)").resolvingSymlinksInPath()
      let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize
      return (size ?? .max) <= maxBytes ? try? Data(contentsOf: file) : nil
    }
  }

  /// Reads a copy: the browser may hold the database locked, with its last changes still in the
  /// write-ahead log. On APFS a copy takes no time or space. The log goes first, so one checkpoint in
  /// between only makes SQLite apply changes the database has already. A browser that writes more in
  /// between can leave the copy inconsistent, which at worst costs an icon.
  private static func query(
    _ database: URL, _ sql: String, _ pages: [String], image: (Data) -> Data?
  ) -> Found {
    let files = FileManager.default
    let folder = files.temporaryDirectory
      .appendingPathComponent("\(copyPrefix)\(getpid())-\(UUID().uuidString)")
    let copied = folder.appendingPathComponent("icons.db").path
    defer { try? files.removeItem(at: folder) }
    var db: OpaquePointer?
    var statement: OpaquePointer?
    defer {
      sqlite3_finalize(statement)
      sqlite3_close(db)
    }
    // SQLite keeps the log next to the file a link leads to.
    let source = database.resolvingSymlinksInPath().path
    try? files.createDirectory(
      at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    if files.fileExists(atPath: source + "-wal"), !copy(source + "-wal", to: copied + "-wal") {
      return ([:], false)
    }
    guard copy(source, to: copied), sqlite3_open(copied, &db) == SQLITE_OK,
      sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK
    else { return ([:], false) }

    var found: Found = ([:], true)
    for page in pages {
      for (first, last) in addresses(for: page) where found.icons[page] == nil {
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        sqlite3_bind_text(statement, 1, first, -1, transient)
        sqlite3_bind_text(statement, 2, last, -1, transient)
        let step = sqlite3_step(statement)
        if step == SQLITE_ROW, let bytes = sqlite3_column_blob(statement, 0) {
          let value = Data(bytes: bytes, count: Int(sqlite3_column_bytes(statement, 0)))
          found.icons[page] = image(value).flatMap(dataURI)
        } else if step != SQLITE_ROW, step != SQLITE_DONE {
          found.complete = false
        }
        sqlite3_reset(statement)
      }
    }
    return found
  }

  /// Copies what is in a file, never a link to it: SQLite writes to the copy. A clone also has the
  /// file's flags, and a locked copy couldn't be removed.
  private static func copy(_ source: String, to copy: String) -> Bool {
    var info = stat()
    guard stat(source, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
      clonefile(source, copy, 0) == 0
        || copyfile(source, copy, nil, copyfile_flags_t(COPYFILE_DATA)) == 0
    else { return false }
    return chflags(copy, 0) == 0
  }

  /// Copies of a Sol that quit while it read them. Their name has its process id, so those of
  /// another Sol that is running stay.
  private static func removeAbandonedCopies() {
    let files = FileManager.default
    let temporary = files.temporaryDirectory
    for name in (try? files.contentsOfDirectory(atPath: temporary.path)) ?? []
    where name.hasPrefix(copyPrefix) {
      guard let pid = pid_t(name.dropFirst(copyPrefix.count).prefix { $0 != "-" }), pid > 0,
        kill(pid, 0) != 0, errno == ESRCH
      else { continue }
      try? files.removeItem(at: temporary.appendingPathComponent(name))
    }
  }

  /// The ranges of addresses to look for, best first: the page (Safari leaves out a slash at the
  /// end), the site's front page, then any page of the site.
  private static func addresses(for page: String) -> [(String, String)] {
    var ranges = [(page, page)]
    if page.hasSuffix("/") { ranges.append((String(page.dropLast()), String(page.dropLast()))) }
    if let url = URLComponents(string: page), let scheme = url.scheme, let host = url.host, !host.isEmpty {
      let site = "\(scheme)://\(host)" + (url.port.map { ":\($0)" } ?? "")
      ranges += [(site, site), (site + "/", site + "/\u{10FFFF}")]
    }
    return ranges
  }

  /// The largest image in `data` (an .ico holds several) up to `maxSize`, made no larger than Sol
  /// needs; nil if there is none macOS can read.
  private static func dataURI(_ data: Data) -> String? {
    guard data.count <= maxBytes, let source = CGImageSourceCreateWithData(data as CFData, nil)
    else { return nil }
    /// The longer side in pixels.
    func side(_ index: Int) -> Int {
      let properties = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any]
      let sides = [kCGImagePropertyPixelWidth, kCGImagePropertyPixelHeight]
      return sides.compactMap { properties?[$0] as? Int }.max() ?? 0
    }
    let options = [
      kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: size,
    ] as [CFString: Any]
    let usable = (0..<min(CGImageSourceGetCount(source), 64)).filter { (1...maxSize).contains(side($0)) }
    guard let largest = usable.max(by: { side($0) < side($1) }),
      let image = CGImageSourceCreateThumbnailAtIndex(source, largest, options as CFDictionary),
      let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
    else { return nil }
    return "data:image/png;base64," + png.base64EncodedString()
  }
}
