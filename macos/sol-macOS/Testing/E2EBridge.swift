#if SOL_E2E
  import Cocoa
  import Network

  // Fork: the E2E test bridge (docs/fork/specs/00-e2e-test-suite.md, protocol in
  // e2e/PROTOCOL.md). Compiled only into the E2E build. A WebSocket server on 127.0.0.1
  // that drives the app the way a user would (show, keys, typing) and reports only what a
  // user could observe: the view tree, the clipboard and recorded side effects.
  final class E2EBridge {
    static let shared = E2EBridge()
    static let protocolVersion = 9

    private var listener: NWListener?
    private let queue = DispatchQueue(label: "com.weaselandfox.sol.e2e.bridge")
    // Effects and test errors come from the main thread, React Native's module queues and
    // URL loading threads.
    private let lock = NSLock()
    private var effects: [[String: Any]] = []
    private var effectSeq = 0
    private var errors: [[String: Any]] = []
    /// The items' global shortcuts as the app last registered them, by item id.
    private var hotkeys: [String: String] = [:]
    /// The busy waits on the JS thread (keepJSBusy) that JS hasn't finished yet.
    private var logicWaits = 0

    /// Recording a shortcut now: takes the keys `press` delivers, as its event tap would.
    weak var shortcutRecorder: KeyboardShortcutRecorder?

    // MARK: Startup

    func start() {
      // The token comes from the environment, which other users can't read (argv they can).
      guard let token = ProcessInfo.processInfo.environment["SOL_E2E_TOKEN"], !token.isEmpty
      else { fatalError("sol-e2e: launch with SOL_E2E_TOKEN set") }
      guard let requested = UInt16(exactly: UserDefaults.standard.integer(forKey: "SolBridgePort"))
      else { fatalError("sol-e2e: -SolBridgePort out of range") }

      let parameters = NWParameters.tcp
      let ws = NWProtocolWebSocket.Options()
      ws.autoReplyPing = true
      ws.maximumMessageSize = 64 * 1024 * 1024
      parameters.defaultProtocolStack.applicationProtocols.insert(ws, at: 0)
      parameters.requiredLocalEndpoint = .hostPort(
        host: "127.0.0.1", port: NWEndpoint.Port(rawValue: requested) ?? .any)
      parameters.allowLocalEndpointReuse = true

      do {
        listener = try NWListener(using: parameters)
      } catch {
        fatalError("sol-e2e: bridge listener failed: \(error)")
      }
      listener?.newConnectionHandler = { [weak self] connection in
        self?.accept(connection, token: token)
      }
      listener?.stateUpdateHandler = { [weak self] state in
        switch state {
        case .ready:
          self?.announce()
        case .failed(let error):
          fatalError("sol-e2e: bridge failed: \(error)")
        default:
          break
        }
      }
      listener?.start(queue: queue)
    }

    /// Writes `<configRoot>/e2e-bridge.json` once listening, so the driver learns the port.
    private func announce() {
      guard let port = listener?.port?.rawValue else { return }
      let info: [String: Any] = [
        "port": Int(port), "pid": Int(ProcessInfo.processInfo.processIdentifier),
        "protocol": E2EBridge.protocolVersion,
      ]
      let url = E2E.configRoot.appendingPathComponent("e2e-bridge.json")
      if let data = try? JSONSerialization.data(withJSONObject: info) {
        let tmp = url.appendingPathExtension("tmp")
        try? data.write(to: tmp)
        _ = try? FileManager.default.replaceItemAt(url, withItemAt: tmp)
        if !FileManager.default.fileExists(atPath: url.path) {
          try? FileManager.default.moveItem(at: tmp, to: url)
        }
      }
    }

    // MARK: Connections

    private func accept(_ connection: NWConnection, token: String) {
      var authenticated = false
      connection.start(queue: queue)

      func receive() {
        connection.receiveMessage { [weak self] data, context, _, error in
          guard let self else { return }
          if error != nil { connection.cancel(); return }
          let request = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
          if !authenticated {
            // The first frame must be a valid hello with the token; anything else closes.
            guard let request, request["cmd"] as? String == "hello",
              request["token"] as? String == token
            else {
              self.send(connection, ["id": request?["id"] ?? NSNull(), "ok": false, "error": "unauthorized"])
              connection.cancel()
              return
            }
            authenticated = true
          }
          if request == nil {
            self.send(connection, ["id": NSNull(), "ok": false, "error": "not a JSON object"])
          }
          if let request {
            let id = request["id"] ?? NSNull()
            let cmd = request["cmd"] as? String ?? ""
            // Timed from here, not from when the main thread gets to it: see PendingCommand.
            let pending = PendingCommand(cmd, seconds: self.inputDeadline)
            if E2EBridge.inputCommands.contains(cmd) {
              self.queue.asyncAfter(deadline: .now() + self.inputDeadline) {
                guard let error = pending.expire() else { return }
                self.send(connection, ["id": id, "ok": false, "error": "\(error)"])
              }
            }
            DispatchQueue.main.async {
              self.handle(cmd, request, pending) { result in
                guard pending.finish() else { return }  // answered when its deadline passed
                switch result {
                case .success(let value):
                  self.send(connection, ["id": id, "ok": true, "result": value])
                case .failure(let error):
                  self.send(connection, ["id": id, "ok": false, "error": "\(error)"])
                }
                if cmd == "quit" {
                  DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { E2EProcess.exit() }
                }
              }
            }
          }
          if context?.isFinal == true { connection.cancel(); return }
          receive()
        }
      }
      receive()
    }

    /// The commands that must not act after their deadline (deliver).
    private static let inputCommands: Set<String> = ["key", "type", "show", "hide", "hotkey"]

    /// A command between its arrival and its one reply. Input (`inputCommands`) has a deadline,
    /// counted from its arrival on the bridge's queue. The main thread may be blocked by then,
    /// so the bridge's queue answers at the deadline, and the input may start only before that:
    /// whichever comes first rules out the other.
    private final class PendingCommand {
      private enum State { case waiting, started, answered }
      private let cmd: String
      private let seconds: Double
      private let deadline: Double
      private let lock = NSLock()
      private var state = State.waiting
      private var reason = "the main thread did not get to it"

      init(_ cmd: String, seconds: Double) {
        self.cmd = cmd
        self.seconds = seconds
        deadline = ProcessInfo.processInfo.systemUptime + seconds
      }

      private var late: Bool { ProcessInfo.processInfo.systemUptime >= deadline }

      var expired: Bool { lock.withLock { state == .answered || late } }

      /// What the command waits for now, for the error.
      func waits(_ reason: String) { lock.withLock { self.reason = reason } }

      /// Whether the input may act: only in time, and if nobody has said that it didn't.
      func start() -> Bool {
        lock.withLock {
          guard state == .waiting, !late else { return false }
          state = .started
          return true
        }
      }

      /// Whether the reply is still to be sent (true once).
      func finish() -> Bool {
        lock.withLock {
          defer { state = .answered }
          return state != .answered
        }
      }

      /// At the deadline: the error to answer with, unless the input started or was answered.
      func expire() -> BridgeError? {
        lock.withLock {
          guard state == .waiting else { return nil }
          state = .answered
          return notDelivered("\(reason) within \(seconds) s")
        }
      }

      func notDelivered(_ why: Any) -> BridgeError {
        BridgeError(description: "\(cmd) not delivered: the app did not catch up with what came before it: \(why)")
      }

      /// For a main thread that finds itself too late before the bridge's queue has said so.
      var lateError: BridgeError { lock.withLock { notDelivered("\(reason) within \(seconds) s") } }
    }

    private func send(_ connection: NWConnection, _ object: [String: Any]) {
      guard let data = try? JSONSerialization.data(withJSONObject: object) else { return }
      let metadata = NWProtocolWebSocket.Metadata(opcode: .text)
      let context = NWConnection.ContentContext(identifier: "reply", metadata: [metadata])
      connection.send(content: data, contentContext: context, isComplete: true, completion: .idempotent)
    }

    // MARK: Effects and test errors

    func record(_ kind: String, _ payload: [String: Any]) {
      lock.lock()
      defer { lock.unlock() }
      effectSeq += 1
      var effect = payload
      effect["kind"] = kind
      effect["seq"] = effectSeq
      effects.append(effect)
      if kind == "updateHotkeys" { hotkeys = payload["hotkeys"] as? [String: String] ?? [:] }
    }

    /// Something a test must not do (an unrecorded network request, a JS exception): the
    /// driver fails the test.
    func testError(_ kind: String, _ message: String, _ details: [String: Any] = [:]) {
      lock.lock()
      defer { lock.unlock() }
      var error = details
      error["kind"] = kind
      error["message"] = message
      errors.append(error)
      NSLog("sol-e2e: test error: %@", message)
    }

    private func effects(since: Int) -> [[String: Any]] {
      lock.lock()
      defer { lock.unlock() }
      return effects.filter { ($0["seq"] as? Int ?? 0) > since }
    }

    private func clearEffects() {
      lock.lock()
      defer { lock.unlock() }
      effects = []
    }

    private func currentErrors(clear: Bool = false) -> [[String: Any]] {
      lock.lock()
      defer { lock.unlock() }
      let current = errors
      if clear { errors = [] }
      return current
    }

    // MARK: The JS side (src/testing/)

    // Requests go to JS as `e2eRequest` events through the app's emitter; JS answers with
    // `SolNative.e2eRespond(id, json)`. Id 0 is JS saying it is listening. Main thread only.
    private var jsReady = false
    private var jsBacklog: [() -> Void] = []
    private var jsWaiters: [Int: (Result<Any, Error>) -> Void] = [:]
    /// Requests still waiting for the main run loop to go idle (afterQueuedUIEvents), so a
    /// timeout can tell a busy main thread from JS not answering.
    private var jsUnsent: Set<Int> = []
    private var nextJSId = 1

    func askJS(
      _ cmd: String, _ args: [String: Any] = [:], timeout: TimeInterval = 5,
      sent: (() -> Void)? = nil, _ done: @escaping (Result<Any, Error>) -> Void
    ) {
      let id = nextJSId
      nextJSId += 1
      jsWaiters[id] = done
      jsUnsent.insert(id)
      let send = {
        // After the UI events the app has received so far: see afterQueuedUIEvents.
        self.afterQueuedUIEvents {
          // Timed out already (the main run loop stayed busy all along): JS would only run
          // a request nobody waits for.
          guard self.jsWaiters[id] != nil else { return }
          self.jsUnsent.remove(id)
          SolEmitter.sharedInstance.dispatch(
            name: "e2eRequest", body: ["id": id, "cmd": cmd, "args": args])
          sent?()
        }
      }
      if jsReady { send() } else { jsBacklog.append(send) }
      DispatchQueue.main.asyncAfter(deadline: .now() + timeout) {
        let unsent = self.jsUnsent.remove(id) != nil
        if let waiter = self.jsWaiters.removeValue(forKey: id) {
          let what =
            !unsent
            ? "JS did not answer \(cmd)"
            : self.jsReady
              ? "the main run loop did not go idle to send JS \(cmd)" : "JS was not ready for \(cmd)"
          waiter(.failure(BridgeError(description: "\(what) within \(timeout) s")))
        }
      }
    }

    /// Runs `block` on the main thread when the main run loop is next about to wait, after React
    /// Native's own observer of that moment. A request to JS and the UI events the app received
    /// before it take different paths: the request is queued for the JS thread at once, while
    /// Fabric keeps UI events (a text field's change as text is typed, a scroll, a focus) in its
    /// event queue and hands them to the same JS queue only when the main run loop is about to
    /// wait (AppleEventBeat, a BeforeWaiting observer of order 0). While the main thread stays
    /// busy, a request sent straight away overtakes them: `settled` then answered before JS had
    /// even seen the typed text (docs/fork/e2e-step5.md, "The settled flake"). Sent from here,
    /// the request is queued behind them, and JS handles them first. Keys take the fast path
    /// too (HotKeyManager's keyDown event to JS), so input waits for a request (see deliver).
    private func afterQueuedUIEvents(_ block: @escaping () -> Void) {
      let observer = CFRunLoopObserverCreateWithHandler(
        nil, CFRunLoopActivity.beforeWaiting.rawValue, false, CFIndex.max
      ) { _, _ in block() }
      CFRunLoopAddObserver(CFRunLoopGetMain(), observer, .commonModes)
    }

    /// Knob for tests of what a busy app does, read at launch: after `key` and `type`, keeps
    /// the main run loop from going idle for this many milliseconds, as a busy main thread
    /// does under load, so Fabric holds the input's UI events back that long.
    private let busyAfterInput =
      (Double(ProcessInfo.processInfo.environment["SOL_E2E_BUSY_AFTER_INPUT_MS"] ?? "") ?? 0) / 1000

    /// Knob for tests of what a busy app does, read at launch: after `key` and `type`, keeps
    /// the app's JS thread busy for this many milliseconds, as a slow JS thread is under load,
    /// so what reaches JS meanwhile waits in its queue (and Fabric's event beats with it).
    private let busyLogicAfterInput =
      Int(ProcessInfo.processInfo.environment["SOL_E2E_BUSY_LOGIC_AFTER_INPUT_MS"] ?? "") ?? 0

    /// Knobs for trying out the deadline (no test sets them now), read at launch: block the main thread (it runs
    /// nothing at all, unlike with SOL_E2E_BUSY_AFTER_INPUT_MS) for this many milliseconds,
    /// after each `key` and `type`, or while each waits for the app to catch up, once JS has
    /// been asked.
    private let blockAfterInput =
      (Double(ProcessInfo.processInfo.environment["SOL_E2E_BLOCK_AFTER_INPUT_MS"] ?? "") ?? 0) / 1000
    private let blockBeforeInput =
      (Double(ProcessInfo.processInfo.environment["SOL_E2E_BLOCK_BEFORE_INPUT_MS"] ?? "") ?? 0) / 1000

    /// How long `key`, `type`, `show` and `hide` wait for the app to catch up before they fail,
    /// counted from their arrival (PendingCommand). Below the driver's 5 s for a command, so this error, which names the step, is
    /// the one a test shows. The knob is for trying it out (no test sets it now), read at launch.
    private let inputDeadline =
      (Double(ProcessInfo.processInfo.environment["SOL_E2E_INPUT_DEADLINE_MS"] ?? "") ?? 4000) / 1000

    /// Knob for the tests of the app's own order of events, read at launch: `key`, `type`, `show`
    /// and `hide` act when they arrive, as the user's input does, and reply at once. The app
    /// hasn't caught up with what came before then, and `show` and `hide` don't settle.
    private let inputAtOnce = ProcessInfo.processInfo.environment["SOL_E2E_INPUT_AT_ONCE"] == "1"

    /// Queues a busy wait on the JS thread (`busy`, src/testing/bridge.ts); nobody waits for
    /// its answer (id -1), which only counts it as done (jsResponded).
    private func keepJSBusy(_ ms: Int) {
      guard ms > 0, jsReady else { return }
      lock.withLock { logicWaits += 1 }
      SolEmitter.sharedInstance.dispatch(
        name: "e2eRequest", body: ["id": -1, "cmd": "busy", "args": ["ms": ms]])
    }

    private final class BusyLoop {
      let until: Double
      var source: CFRunLoopSource?
      init(until: Double) { self.until = until }
    }

    /// Keeps a run loop source signalled until `seconds` from now: the main run loop keeps
    /// handling its queue and timers but never reaches "about to wait".
    private func keepMainLoopBusy(_ seconds: Double) {
      guard seconds > 0 else { return }
      let busy = BusyLoop(until: now() + seconds)
      var context = CFRunLoopSourceContext(
        version: 0, info: Unmanaged.passRetained(busy).toOpaque(), retain: nil, release: nil,
        copyDescription: nil, equal: nil, hash: nil, schedule: nil, cancel: nil,
        perform: { info in
          guard let info else { return }
          let busy = Unmanaged<BusyLoop>.fromOpaque(info).takeUnretainedValue()
          guard let source = busy.source else { return }
          if ProcessInfo.processInfo.systemUptime < busy.until {
            CFRunLoopSourceSignal(source)
            CFRunLoopWakeUp(CFRunLoopGetMain())
          } else {
            CFRunLoopSourceInvalidate(source)
            busy.source = nil
            Unmanaged<BusyLoop>.fromOpaque(info).release()
          }
        })
      let source = CFRunLoopSourceCreate(nil, 0, &context)
      busy.source = source
      CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
      CFRunLoopSourceSignal(source)
      CFRunLoopWakeUp(CFRunLoopGetMain())
    }

    /// From React Native's module queue.
    func jsResponded(_ id: Int, _ json: String) {
      if id == -1 {
        lock.withLock { logicWaits -= 1 }
        return
      }
      let reply = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any]
      DispatchQueue.main.async {
        if id == 0 {
          self.jsReady = true
          let backlog = self.jsBacklog
          self.jsBacklog = []
          backlog.forEach { $0() }
          return
        }
        guard let waiter = self.jsWaiters.removeValue(forKey: id) else { return }
        if let reply, reply["ok"] as? Bool == true {
          waiter(.success(reply["result"] ?? [:]))
        } else {
          waiter(.failure(BridgeError(description: "JS: \(reply?["error"] ?? json)")))
        }
      }
    }

    /// From React Native's module queue: `{"kind", ...}` is an effect, `{"error", ...}` a
    /// test error.
    func jsRecorded(_ json: String) {
      guard var object = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any]
      else { return }
      if let message = object.removeValue(forKey: "error") as? String {
        testError("js", message, object)
      } else if let kind = object.removeValue(forKey: "kind") as? String {
        record(kind, object)
      }
    }

    // MARK: Commands (main thread)

    struct BridgeError: Error, CustomStringConvertible {
      let description: String
    }

    /// A click target that something else covers at its centre (`click` retries these).
    struct CoveredError: Error, CustomStringConvertible {
      let description: String
    }

    private var panel: NSWindow? {
      NSApp.windows.first { $0 is Panel }
    }

    private func now() -> Double { ProcessInfo.processInfo.systemUptime }

    private func handle(
      _ cmd: String, _ request: [String: Any], _ pending: PendingCommand,
      _ done: @escaping (Result<Any, Error>) -> Void
    ) {
      switch cmd {
      case "settled":
        let start = now()
        settle { result in
          done(result.map { _ in ["ms": Int((self.now() - start) * 1000)] })
        }
      case "reset":
        reset(request, done)
      case "click":
        // Settled first: React has rendered what came before (typed text included), so the
        // element is laid out and its handler sees the current state, as after a user's pause.
        // While something else covers the element (a layout still moving), settle and retry,
        // for at most a second.
        let deadline = now() + 1
        func attempt() {
          settle { settled in
            if case .failure(let error) = settled { return done(.failure(error)) }
            do {
              // `element`, not `id`: the request's `id` is its own.
              try self.click(id: request["element"] as? String, text: request["text"] as? String)
              done(.success([:]))
            } catch is CoveredError where self.now() < deadline {
              attempt()
            } catch {
              done(.failure(error))
            }
          }
        }
        attempt()
      case "show", "hide":
        // Like input, acts once the app has caught up with what came before (see deliver);
        // then settles, as the global hotkey's user only types once the panel has appeared:
        // the app has handled onShow / onHide and rendered what they changed (a hide clears
        // the query), so the field holds what the app shows, not a stale text.
        deliver(pending, {
          if cmd == "show" { PanelManager.shared.showWindow() } else { PanelManager.shared.hideWindow() }
        }) { result in
          if case .failure = result { return done(result) }
          if self.inputAtOnce { return done(result) }
          self.settle(done)
        }
      case "key", "type":
        // Input keeps its order with what came before it: see deliver.
        do {
          deliver(pending, try input(cmd, request), blocking: blockBeforeInput) { result in
            if case .success = result {
              self.keepMainLoopBusy(self.busyAfterInput)
              self.keepJSBusy(self.busyLogicAfterInput)
              if self.blockAfterInput > 0 {
                DispatchQueue.main.async { Thread.sleep(forTimeInterval: self.blockAfterInput) }
              }
            }
            done(result)
          }
        } catch {
          done(.failure(error))
        }
      case "hotkey":
        // What a registered shortcut's handler does (HotKeyManager.updateHotkeys).
        guard let item = request["item"] as? String else {
          return done(.failure(BridgeError(description: "hotkey needs an item")))
        }
        deliver(pending, {
          guard let shortcut = self.lock.withLock({ self.hotkeys[item] }), !shortcut.isEmpty else {
            throw BridgeError(description: "no global shortcut registered for \(item)")
          }
          SolEmitter.sharedInstance.onHotkey(id: item)
        }, done)
      case "clock":
        var args: [String: Any] = [:]
        if let set = request["set"] { args["set"] = set }
        if let advance = request["advance"] { args["advance"] = advance }
        askJS("clock", args, done)
      case "state":
        askJS("state", [:], done)
      case "coverage":
        coverage(request, done)  // E2ECoverage.swift
      default:
        do {
          done(.success(try handleNow(cmd, request)))
        } catch {
          done(.failure(error))
        }
      }
    }

    private func handleNow(_ cmd: String, _ request: [String: Any]) throws -> Any {
      switch cmd {
      case "hello":
        guard request["protocol"] as? Int == E2EBridge.protocolVersion else {
          throw BridgeError(
            description: "protocol \(request["protocol"] ?? "none") not supported; this app speaks \(E2EBridge.protocolVersion)")
        }
        return [
          "protocol": E2EBridge.protocolVersion, "app": "sol",
          "pid": Int(ProcessInfo.processInfo.processIdentifier),
        ]
      case "tree":
        guard let content = panel?.contentView else { return [] }
        var nodes: [[String: Any]] = []
        walk(content, parent: -1, into: &nodes)
        return nodes
      case "clipboard":
        // NSPasteboard.general is this instance's private pasteboard (E2E.configureProcess).
        let string: Any = NSPasteboard.general.string(forType: .string) ?? NSNull()
        return ["string": string]
      case "effects":
        return effects(since: request["since"] as? Int ?? 0)
      case "errors":
        return currentErrors(clear: request["clear"] as? Bool ?? false)
      case "window":
        guard let panel else { return [:] }
        return [
          "visible": panel.isVisible, "key": panel.isKeyWindow, "alpha": panel.alphaValue,
          "appActive": NSApp.isActive,
          "inputFocused": panel.firstResponder is NSTextInputClient,
          "firstResponder": panel.firstResponder.map { String(describing: type(of: $0)) } ?? NSNull(),
        ]
      case "screenshot":
        return try screenshot()
      case "quit":
        return [:]
      default:
        throw BridgeError(description: "unknown command \(cmd)")
      }
    }

    // MARK: Input

    /// What `key` or `type` delivers (checked before anything is sent). A `type` delivers all
    /// its keys at once, as before: one main run loop turn per character (as a slow typist's
    /// keys arrive) made JS handle and render every character on its own, which about doubled
    /// the time of typing and settling (docs/fork/e2e-step5.md, "The settled flake").
    private func input(_ cmd: String, _ request: [String: Any]) throws -> () throws -> Void {
      if cmd == "key" {
        guard let code = (request["code"] as? Int).flatMap({ UInt16(exactly: $0) }) else {
          throw BridgeError(description: "key needs a code from 0 to 65535")
        }
        let mods = request["mods"] as? [String] ?? []
        let chars = request["chars"] as? String
        let isRepeat = request["repeat"] as? Bool ?? false
        return { try self.press(keyCode: code, characters: chars, mods: mods, isRepeat: isRepeat) }
      }
      guard let text = request["text"] as? String else { throw BridgeError(description: "type needs text") }
      if (request["via"] as? String) == "insert" {
        return { try self.insert(text) }
      }
      return { for ch in text { try self.typeCharacter(ch) } }
    }

    /// Runs `input` once JS has caught up with everything the app received before it, then
    /// replies. Two orders are at stake (docs/fork/e2e-step5.md, "The settled flake" and "The
    /// search flake"):
    /// - UI events Fabric still holds (typed text) must reach JS before what the input sends
    ///   at once (a key's handler, the panel's onShow / onHide). askJS sends `caughtUp` only
    ///   after Fabric has passed them on.
    /// - What the app sent JS before (the panel's onHide when it hid itself, a key's handler)
    ///   must reach JS before the input's UI events. Fabric hands its events over in a beat,
    ///   and a beat already in JS's queue takes every event queued until it runs: while JS is
    ///   busy, typed text joined a beat queued before the onHide and overtook it. Once JS has
    ///   answered `caughtUp`, no beat from before is left waiting, and the app's reactions to
    ///   what came before (a render from onHide, say) are already queued ahead of the input.
    /// The input runs from the main queue, so Fabric passes on its events when the main run
    /// loop next goes idle.
    /// If the app doesn't catch up within `inputDeadline`, the command fails (PendingCommand) and
    /// `input` never runs, however late the main thread gets here: it would land in a later step.
    private func deliver(
      _ pending: PendingCommand, _ input: @escaping () throws -> Void, blocking: Double = 0,
      _ done: @escaping (Result<Any, Error>) -> Void
    ) {
      guard !pending.expired else { return done(.failure(pending.lateError)) }
      if inputAtOnce {
        guard pending.start() else { return done(.failure(pending.lateError)) }
        let waits = lock.withLock { logicWaits }
        return done(Result { try input() }.map { ["logicWaits": waits] as Any })
      }
      pending.waits(
        jsReady ? "the main run loop did not go idle to send JS caughtUp" : "JS was not ready for caughtUp")
      let sent = {
        pending.waits("JS's answer to caughtUp did not reach the main thread")
        if blocking > 0 { Thread.sleep(forTimeInterval: blocking) }
      }
      // askJS's own timeout, later than the deadline, only cleans up.
      askJS("caughtUp", timeout: inputDeadline + 1, sent: sent) { caughtUp in
        if case .failure(let error) = caughtUp { return done(.failure(pending.notDelivered(error))) }
        guard pending.start() else { return done(.failure(pending.lateError)) }
        done(Result { try input() }.map { [:] as Any })
      }
    }

    // MARK: Settled

    /// JS has received the UI events queued so far (typed text: askJS sends only once Fabric
    /// has passed them on), JS reactions ran and React committed (src/testing/), then the main
    /// queue drained, so Fabric has mounted what JS committed.
    private func settle(_ done: @escaping (Result<Any, Error>) -> Void) {
      askJS("settled") { result in
        switch result {
        case .failure(let error):
          done(.failure(error))
        case .success:
          DispatchQueue.main.async { done(.success([:])) }
        }
      }
    }

    // MARK: Reset

    /// Back to the state right after launch, with the given fixture, without relaunching:
    /// whatever the previous test started settles first (its late effects are dropped and
    /// its late test errors are returned as `lateErrors`), JS forgets its in-memory state,
    /// the config root's files are replaced by the fixture's, JS loads them, and the effects
    /// and clipboard start empty. Test errors raised by the reset itself stay for the next
    /// `errors`. A failure names its step.
    private func reset(_ request: [String: Any], _ done: @escaping (Result<Any, Error>) -> Void) {
      let start = now()
      let fixture = request["fixture"] as? String
      let files = request["files"] as? [String: String] ?? [:]
      func fail(_ step: String, _ error: Any) {
        done(.failure(BridgeError(description: "reset failed while \(step): \(error)")))
      }
      // Shown before the quiesce, not after the fixture is written: showing makes JS reload
      // the apps and persist its config, which would otherwise overwrite the new fixture.
      if panel?.isVisible != true { PanelManager.shared.showWindow() }
      quiesce(timeout: 3) { quiet in
        guard quiet else { return fail("waiting for the previous test's work to settle", "timed out after 3 s") }
        let late = self.currentErrors(clear: true)
        self.askJS("resetBegin") { begun in
          if case .failure(let error) = begun { return fail("forgetting the app's state", error) }
          self.clearEffects()
          do {
            try self.replaceConfigRoot(fixture: fixture, files: files)
          } catch {
            return fail("writing the fixture", error)
          }
          NSPasteboard.general.clearContents()
          E2EFixtures.opensAtLogin = false
          let clock: Any = E2EFixtures.clock() ?? NSNull()
          self.askJS("resetLoad", ["clock": clock]) { loaded in
            if case .failure(let error) = loaded { return fail("loading the fixture", error) }
            self.waitUntil({ self.panel?.firstResponder is NSTextInputClient }, timeout: 2) { ready in
              guard ready else { return fail("focusing the search field", "timed out after 2 s") }
              self.clearEffects()
              done(.success(["ms": Int((self.now() - start) * 1000), "lateErrors": late]))
            }
          }
        }
      }
    }

    /// Waits until nothing is left in flight: JS has no pending requests and has settled,
    /// and a further round records no new effect or test error. Bounded by `timeout`.
    private func quiesce(timeout: TimeInterval, _ done: @escaping (Bool) -> Void) {
      let deadline = now() + timeout
      func counters() -> [Int] {
        lock.lock()
        defer { lock.unlock() }
        return [effectSeq, errors.count]
      }
      func round(_ before: [Int]) {
        let remaining = max(0.1, deadline - now())
        // JS stops waiting well before native does, so its pending count still arrives: the
        // native timeout also covers the wait for the main run loop to go idle before the
        // request is sent (askJS), and the reply's trip back.
        let jsMs = max(50, Int(remaining * 1000) - 300)
        askJS("idle", ["ms": jsMs], timeout: remaining) { result in
          // One more main-queue hop: native work JS started (a toast) lands first.
          DispatchQueue.main.async {
            let after = counters()
            let idle = ((try? result.get()) as? [String: Any])?["pending"] as? Int == 0
            if idle, after == before { return done(true) }
            if self.now() > deadline { return done(false) }
            round(after)
          }
        }
      }
      round(counters())
    }

    /// Files the bridge and the driver own survive a reset; everything else in the config
    /// root is the app's and goes. The directories the app creates at launch are made again.
    private static let kept: Set<String> = ["e2e-bridge.json", "app.log", "app.err.log"]
    private static let madeAtLaunch = ["scripts"]

    private func replaceConfigRoot(fixture: String?, files: [String: String]) throws {
      let fm = FileManager.default
      let root = E2E.configRoot
      for name in try fm.contentsOfDirectory(atPath: root.path) where !E2EBridge.kept.contains(name) {
        try fm.removeItem(at: root.appendingPathComponent(name))
      }
      if let fixture {
        let source = URL(fileURLWithPath: fixture, isDirectory: true)
        for name in try fm.contentsOfDirectory(atPath: source.path) {
          try fm.copyItem(at: source.appendingPathComponent(name), to: root.appendingPathComponent(name))
        }
      }
      for name in E2EBridge.madeAtLaunch {
        try fm.createDirectory(at: root.appendingPathComponent(name), withIntermediateDirectories: true)
      }
      for (path, content) in files {
        let url = root.appendingPathComponent(path)
        guard url.standardizedFileURL.path.hasPrefix(root.path + "/") else {
          throw BridgeError(description: "reset: \(path) is outside the config root")
        }
        try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(content.utf8).write(to: url)
      }
    }

    private func waitUntil(
      _ condition: @escaping () -> Bool, timeout: TimeInterval, _ done: @escaping (Bool) -> Void
    ) {
      let deadline = now() + timeout
      func check() {
        if condition() { return done(true) }
        if now() > deadline { return done(false) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.005, execute: check)
      }
      check()
    }

    // MARK: Screenshot

    /// The panel's content as PNG, drawn by the app itself (no Screen Recording permission).
    private func screenshot() throws -> Any {
      guard let view = panel?.contentView,
        let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds)
      else { throw BridgeError(description: "no panel to draw") }
      view.cacheDisplay(in: view.bounds, to: rep)
      guard let png = rep.representation(using: .png, properties: [:]) else {
        throw BridgeError(description: "could not encode the screenshot")
      }
      return ["png": png.base64EncodedString(), "width": rep.pixelsWide, "height": rep.pixelsHigh]
    }

    // MARK: Input

    /// Delivers a key the way AppKit does for the key window: modifier presses as
    /// flagsChanged events, then the app's local keyDown monitor (HotKeyManager), or the shortcut
    /// recorder while it records (its event tap keeps keys from the app); unless the monitor
    /// swallowed the event, ⌘ keys go to the panel's and the main menu's key equivalents,
    /// and what nobody handled to the panel (its first responder).
    private func press(keyCode: UInt16, characters: String?, mods: [String], isRepeat: Bool = false) throws {
      guard let panel else { throw BridgeError(description: "no panel") }
      var flags: NSEvent.ModifierFlags = []
      for mod in mods {
        switch mod {
        case "cmd": flags.insert(.command)
        case "shift": flags.insert(.shift)
        case "ctrl": flags.insert(.control)
        case "alt": flags.insert(.option)
        default: throw BridgeError(description: "unknown modifier \(mod)")
        }
      }
      let chars = characters ?? E2EKeys.characters(for: keyCode) ?? ""
      let unmodified = E2EKeys.unshifted(chars)
      func event(_ type: NSEvent.EventType, _ flags: NSEvent.ModifierFlags, code: UInt16) -> NSEvent? {
        let isFlags = type == .flagsChanged
        return NSEvent.keyEvent(
          with: type, location: .zero, modifierFlags: flags,
          timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: panel.windowNumber,
          context: nil, characters: isFlags ? "" : chars,
          charactersIgnoringModifiers: isFlags ? "" : unmodified,
          isARepeat: isRepeat && type == .keyDown, keyCode: code)
      }
      guard let handler = HotKeyManager.shared.keyDownHandler,
        let flagsHandler = HotKeyManager.shared.flagsChangedHandler
      else {
        throw BridgeError(description: "key handlers not installed")
      }
      guard let down = event(.keyDown, flags, code: keyCode), let up = event(.keyUp, flags, code: keyCode)
      else {
        throw BridgeError(description: "could not make key event \(keyCode)")
      }
      let modifierCode = E2EKeys.modifierKeyCode(flags)
      if !flags.isEmpty, let changed = event(.flagsChanged, flags, code: modifierCode) {
        if let passed = flagsHandler(changed) { panel.sendEvent(passed) }
      }
      if let recorder = shortcutRecorder, recorder.isActive {
        recorder.record(down, code: Int64(keyCode))
      } else if let passed = handler(down) {
        if !flags.contains(.command) || !performKeyEquivalent(passed, in: panel) {
          panel.sendEvent(passed)
        }
      }
      panel.sendEvent(up)
      if !flags.isEmpty, let changed = event(.flagsChanged, [], code: modifierCode) {
        if let passed = flagsHandler(changed) { panel.sendEvent(passed) }
      }
    }

    /// AppKit gives ⌘ keys to the key window's views and then to the main menu. The E2E
    /// panel is never key, so the bridge asks both itself; a menu item without a target
    /// (Copy, Paste, Select All) acts on the panel's responder chain, as it would on the key
    /// window's.
    private func performKeyEquivalent(_ event: NSEvent, in panel: NSWindow) -> Bool {
      if panel.performKeyEquivalent(with: event) { return true }
      guard let item = E2EKeys.menuItem(for: event, in: NSApp.mainMenu), let action = item.action
      else { return false }
      if let target = item.target {
        return NSApp.sendAction(action, to: target, from: item)
      }
      return panel.firstResponder?.tryToPerform(action, with: item) ?? false
    }

    private func typeCharacter(_ character: Character) throws {
      let text = String(character)
      if let (code, shift) = E2EKeys.usKey(for: character) {
        try press(keyCode: code, characters: text, mods: shift ? ["shift"] : [])
      } else {
        try insert(text)
      }
    }

    /// Fallback input path: insertText on the panel's first responder (the field editor).
    private func insert(_ text: String) throws {
      guard let client = panel?.firstResponder as? NSTextInputClient else {
        throw BridgeError(description: "first responder is not a text input")
      }
      client.insertText(text, replacementRange: NSRange(location: NSNotFound, length: 0))
    }

    // MARK: Click

    /// A left click at the center of the first visible element (document order, as in
    /// `tree`) with identifier `id` or text `text`: mouse down and up sent to the panel, as
    /// AppKit would deliver a click on its window; a text field is focused instead.
    private func click(id: String?, text: String?) throws {
      guard (id == nil) != (text == nil) else {
        throw BridgeError(description: "click needs either an element or a text")
      }
      guard let panel, let content = panel.contentView else { throw BridgeError(description: "no panel") }
      guard let view = firstVisible(in: content, where: { view in
        if let id { return view.accessibilityIdentifier() == id }
        return E2EBridge.text(of: view) == text
      }) else {
        throw BridgeError(description: "no visible element with \(id.map { "id \($0)" } ?? "text \(text ?? "")")")
      }
      // A text field takes focus the way a click gives it. AppKit tracks the mouse inside
      // a field's mouse down until the button is released, which a synthetic click can't
      // do reliably on a panel that is never key.
      if view is NSTextField || view is NSTextView {
        guard panel.makeFirstResponder(view) else {
          throw BridgeError(description: "the text field did not take focus")
        }
        return
      }
      let center = view.convert(NSPoint(x: view.bounds.midX, y: view.bounds.midY), to: nil)
      // What a real click there would reach: the element itself or something inside it.
      let hit = content.hitTest(content.superview?.convert(center, from: nil) ?? center)
      guard let hit, hit === view || hit.isDescendant(of: view) else {
        throw CoveredError(description: "the element is covered at its centre (a click would reach \(hit.map { String(describing: type(of: $0)) } ?? "nothing"))")
      }
      // AppKit controls (buttons, switches, sliders, pop-up menus) track the mouse in a loop
      // inside mouseDown that waits for a mouseUp, which would block the main thread here. An
      // image is an NSControl too, but tracks nothing.
      if [hit, view].contains(where: { $0 is NSControl && !($0 is NSImageView) }) {
        throw BridgeError(description: "click can't drive a native control (\(String(describing: type(of: hit)))): AppKit's mouse tracking would block")
      }
      for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
        guard let event = NSEvent.mouseEvent(
          with: type, location: center, modifierFlags: [],
          timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: panel.windowNumber,
          context: nil, eventNumber: 0, clickCount: 1, pressure: type == .leftMouseDown ? 1 : 0)
        else { throw BridgeError(description: "could not make a mouse event") }
        panel.sendEvent(event)
      }
    }

    private func firstVisible(in view: NSView, where matches: (NSView) -> Bool) -> NSView? {
      if view.isHiddenOrHasHiddenAncestor { return nil }
      if matches(view) { return view }
      for sub in view.subviews {
        if let found = firstVisible(in: sub, where: matches) { return found }
      }
      return nil
    }

    // MARK: Tree

    /// The text `tree` reports for a view: a field's or text view's string, else its
    /// accessibility label.
    private static func text(of view: NSView) -> String? {
      if let field = view as? NSTextField { return field.stringValue }
      if let textView = view as? NSTextView { return textView.string }
      if let label = view.accessibilityLabel(), !label.isEmpty { return label }
      return nil
    }

    /// Views with an identifier or text, in document order; `parent` is the index of the
    /// nearest such ancestor (-1 for none).
    private func walk(_ view: NSView, parent: Int, into nodes: inout [[String: Any]]) {
      let id = view.accessibilityIdentifier()
      let text = E2EBridge.text(of: view)
      var index = parent
      if !id.isEmpty || text != nil {
        var node: [String: Any] = ["class": String(describing: type(of: view)), "parent": parent]
        if !id.isEmpty { node["id"] = id }
        if let text { node["text"] = text }
        node["hidden"] = view.isHiddenOrHasHiddenAncestor
        index = nodes.count
        nodes.append(node)
      }
      for sub in view.subviews { walk(sub, parent: index, into: &nodes) }
    }
  }

  /// US ANSI virtual key codes for printable ASCII, so typed text takes the same path as a
  /// real keyboard. Characters outside the table are inserted through the text input client.
  enum E2EKeys {
    private static let plain: [Character: UInt16] = [
      "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
      "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19,
      "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28,
      "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "l": 37, "j": 38,
      "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47,
      "`": 50, " ": 49,
    ]
    private static let shifted: [Character: Character] = [
      "!": "1", "@": "2", "#": "3", "$": "4", "%": "5", "^": "6", "&": "7", "*": "8",
      "(": "9", ")": "0", "_": "-", "+": "=", "{": "[", "}": "]", "|": "\\", ":": ";",
      "\"": "'", "<": ",", ">": ".", "?": "/", "~": "`",
    ]
    private static let special: [UInt16: String] = [
      36: "\r", 48: "\t", 49: " ", 51: "\u{7f}", 53: "\u{1b}",
      123: "\u{f702}", 124: "\u{f703}", 125: "\u{f701}", 126: "\u{f700}",
    ]

    static func usKey(for character: Character) -> (UInt16, Bool)? {
      if let code = plain[character] { return (code, false) }
      if character.isUppercase, let lower = character.lowercased().first,
        let code = plain[lower]
      {
        return (code, true)
      }
      if let base = shifted[character], let code = plain[base] { return (code, true) }
      return nil
    }

    static func characters(for keyCode: UInt16) -> String? {
      if let s = special[keyCode] { return s }
      return plain.first { $0.value == keyCode }.map { String($0.key) }
    }

    static func unshifted(_ chars: String) -> String {
      guard chars.count == 1, let c = chars.first else { return chars }
      if let base = shifted[c] { return String(base) }
      return c.isUppercase ? c.lowercased() : chars
    }

    /// The virtual key code of one of the pressed modifiers, for its flagsChanged event.
    static func modifierKeyCode(_ flags: NSEvent.ModifierFlags) -> UInt16 {
      if flags.contains(.command) { return 55 }
      if flags.contains(.shift) { return 56 }
      if flags.contains(.option) { return 58 }
      if flags.contains(.control) { return 59 }
      return 0
    }

    /// The menu item whose key equivalent is this event (an uppercase letter in a
    /// key equivalent means Shift).
    static func menuItem(for event: NSEvent, in menu: NSMenu?) -> NSMenuItem? {
      guard let menu else { return nil }
      let relevant: NSEvent.ModifierFlags = [.command, .shift, .option, .control]
      let pressed = event.modifierFlags.intersection(relevant)
      let key = (event.charactersIgnoringModifiers ?? "").lowercased()
      for item in menu.items {
        if let found = menuItem(for: event, in: item.submenu) { return found }
        let equivalent = item.keyEquivalent
        guard !equivalent.isEmpty, equivalent.lowercased() == key else { continue }
        var expected = item.keyEquivalentModifierMask.intersection(relevant)
        if equivalent != equivalent.lowercased() { expected.insert(.shift) }
        if expected == pressed { return item }
      }
      return nil
    }
  }
#endif
