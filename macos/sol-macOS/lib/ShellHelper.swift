import Cocoa
import Foundation

struct ShellHelper {
  static func shWithFloatingPanel(_ command: String) {
    // Fork: the E2E build records the script instead of running it in an output window.
    if E2E.intercept("shell", ["script": command]) { return }
    DispatchQueue.main.async {
      let view = ToastManager.shared.showShellOutput()
      view?.appendOutput(command + "\n\n")
      ScriptRun(
        onOutput: { view?.appendOutput($0) },
        onEnd: { ToastManager.shared.finishShellOutput(view, success: $0) }
      ).start(command)
    }
  }
}

/// A shell script and what it prints. The callbacks run on the main thread, `onEnd` last.
final class ScriptRun {
  /// How much output is kept for the main thread while it is busy.
  private static let maxPending = 200_000

  private let process = Process()
  private let pipe = Pipe()
  // Reads the pipe; `decoder` and `source` belong to it.
  private let queue = DispatchQueue(label: "com.ospfranco.sol.script-output")
  private var decoder = UTF8Decoder()
  private var source: DispatchSourceRead?
  private let lock = NSLock()
  private var pending = ""
  private let onOutput: (String) -> Void
  private let onEnd: (Bool) -> Void

  init(onOutput: @escaping (String) -> Void, onEnd: @escaping (Bool) -> Void) {
    self.onOutput = onOutput
    self.onEnd = onEnd
  }

  func start(_ command: String) {
    process.executableURL = URL(fileURLWithPath: "/bin/zsh")
    process.arguments = ["-l", "-c", command]
    process.standardInput = nil
    process.standardOutput = pipe
    process.standardError = pipe

    let descriptor = pipe.fileHandleForReading.fileDescriptor
    _ = fcntl(descriptor, F_SETFL, fcntl(descriptor, F_GETFL) | O_NONBLOCK)
    let source = DispatchSource.makeReadSource(fileDescriptor: descriptor, queue: queue)
    source.setEventHandler { self.read() }
    // The pipe stays open until the source is done with it.
    source.setCancelHandler { [pipe] in try? pipe.fileHandleForReading.close() }
    self.source = source
    source.resume()

    process.terminationHandler = { process in
      let success = process.terminationStatus == 0
      self.queue.async { self.finish(success: success) }
    }
    do {
      try process.run()
    } catch {
      queue.async {
        self.send("Could not run the script: \(error.localizedDescription)\n")
        self.finish(success: false)
      }
    }
  }

  /// Reads what is there, once. Returns whether there may be more.
  @discardableResult
  private func read() -> Bool {
    guard let source else { return false }
    var buffer = [UInt8](repeating: 0, count: 65_536)
    let count = Darwin.read(Int32(source.handle), &buffer, buffer.count)
    if count > 0 {
      send(decoder.decode(buffer[..<count]))
      return true
    }
    if count < 0, errno == EAGAIN || errno == EINTR { return false }
    stopReading()  // the end: nobody writes to the pipe any more
    return false
  }

  private func stopReading() {
    source?.cancel()
    source = nil
  }

  private func finish(success: Bool) {
    // What it wrote last. The pipe holds 64 KB at most; a process it left behind may write on.
    var reads = 0
    while reads < 16, read() { reads += 1 }
    // As before, that closes the pipe: a process left behind that still prints to it ends (SIGPIPE).
    // One that must live on sends its output elsewhere.
    stopReading()
    send(decoder.finish())
    process.terminationHandler = nil
    DispatchQueue.main.async { self.onEnd(success) }
  }

  /// Hands text to the main thread, which takes all there is at once: a script can print faster
  /// than a window shows it.
  private func send(_ text: String) {
    if text.isEmpty { return }
    let isFirst = lock.withLock {
      let isFirst = pending.isEmpty
      pending += text
      if pending.utf8.count > 2 * Self.maxPending { pending = String(pending.suffix(Self.maxPending)) }
      return isFirst
    }
    guard isFirst else { return }
    DispatchQueue.main.async {
      let text = self.lock.withLock {
        defer { self.pending = "" }
        return self.pending
      }
      self.onOutput(text)
    }
  }
}

/// Decodes UTF-8 that arrives in pieces: a character cut in two waits for its other half. Bytes
/// that aren't UTF-8 become U+FFFD.
struct UTF8Decoder {
  private var rest: [UInt8] = []

  mutating func decode(_ bytes: some Sequence<UInt8>) -> String {
    rest += bytes
    let complete = rest.count - Self.unfinished(rest)
    defer { rest.removeFirst(complete) }
    return String(decoding: rest[..<complete], as: UTF8.self)
  }

  mutating func finish() -> String {
    defer { rest = [] }
    return String(decoding: rest, as: UTF8.self)
  }

  /// How many bytes at the end start a character that isn't complete.
  private static func unfinished(_ bytes: [UInt8]) -> Int {
    for back in 1...3 where back <= bytes.count {
      let byte = bytes[bytes.count - back]
      if byte & 0b1100_0000 == 0b1000_0000 { continue }  // the middle of a character
      let length = byte >= 0b1111_0000 ? 4 : byte >= 0b1110_0000 ? 3 : byte >= 0b1100_0000 ? 2 : 1
      return length > back ? back : 0
    }
    return 0
  }
}
