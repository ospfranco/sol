
struct AppleScriptHelper {

  static func runAppleScript(_ source: String) -> NSDictionary? {
    var error: NSDictionary?
    NSAppleScript(source: source)?.executeAndReturnError(&error)
    return error
  }
}
