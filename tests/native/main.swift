import Foundation

// Checks of native code that needs no app (scripts/native-tests.sh).
var checks = 0
var failures = 0
func expect<T: Equatable>(_ name: String, _ actual: T, _ expected: T) {
  checks += 1
  if actual == expected { return }
  failures += 1
  print("FAIL \(name): \(actual), expected \(expected)")
}

// MARK: Wi-Fi QR codes

expect("plain", wifiQRText(name: "Home", password: "secret"), "WIFI:T:WPA;S:Home;P:secret;;")
expect(
  "characters with a meaning", wifiQRText(name: "a;b,c", password: #"d:e"f\g"#),
  #"WIFI:T:WPA;S:a\;b\,c;P:d\:e\"f\\g;;"#)
expect(
  "one with an accent on it", Array(wifiQRText(name: ";\u{301}", password: "é").unicodeScalars),
  Array("WIFI:T:WPA;S:\\;\u{301};P:é;;".unicodeScalars))

// MARK: UTF-8 in pieces

let text = "aé€👋z"
for size in 1...5 {
  let bytes = Array(text.utf8)
  var decoder = UTF8Decoder()
  var decoded = ""
  for start in stride(from: 0, to: bytes.count, by: size) {
    let piece = decoder.decode(bytes[start..<min(start + size, bytes.count)])
    expect("no half characters in pieces of \(size)", piece.contains("\u{FFFD}"), false)
    decoded += piece
  }
  expect("pieces of \(size)", decoded + decoder.finish(), text)
}
var decoder = UTF8Decoder()
expect("not UTF-8", decoder.decode([0x61, 0xFF, 0x62]), "a\u{FFFD}b")
expect("cut off, so far", decoder.decode([0x61, 0xE2, 0x82]), "a")
expect("cut off, at the end", decoder.finish(), "\u{FFFD}")

// MARK: Scripts

/// Runs a script; nil for `success` if it didn't end in time.
func run(_ command: String) -> (output: String, success: Bool?) {
  var output = ""
  var success: Bool?
  ScriptRun(onOutput: { output += $0 }, onEnd: { success = $0 }).start(command)
  let limit = Date(timeIntervalSinceNow: 10)
  while success == nil, Date() < limit { RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.01)) }
  return (output, success)
}

let both = run("echo out; echo err >&2")
expect("output and errors", both.output, "out\nerr\n")
expect("success", both.success, true)
expect("failure", run("exit 3").success, false)
expect("a character cut in two", run(#"printf 'h\xc3'; sleep 0.1; printf '\xa9'"#).output, "hé")
let long = run("seq 1 200000; echo END")
expect("the end of a long output", long.output.hasSuffix("200000\nEND\n"), true)
expect("closed its output and failed", run("exec >&- 2>&-; exit 3").success, false)
let started = Date()
let left = run("(sleep 5; echo late) & echo now")
expect("a process left behind: output", left.output, "now\n")
expect("a process left behind holds up nothing", Date().timeIntervalSince(started) < 4, true)

print(failures == 0 ? "\(checks) checks passed" : "\(failures) of \(checks) checks failed")
exit(failures == 0 ? 0 : 1)
