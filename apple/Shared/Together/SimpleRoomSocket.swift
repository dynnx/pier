import CommonCrypto
import Foundation
import JavaScriptCore

// Rooms that need nothing but a code: ABCD-EFGH. There is no relay. The Pier that starts the room
// runs it, sealed messages travel over free public message servers, and when that Pier goes away
// the next one carries on. Every Pier must follow the same rules for that, so the apps run the
// computer app's own room code (SimpleRoom.js, made by iOS/Tools/together-room) in JavaScriptCore.

/// The two kinds of room code: six letters on a relay, eight for a simple room.
enum TogetherCode {
    static let simpleLength = 8

    static func generateSimple() -> String {
        while true {
            let code = String((0..<simpleLength).map { _ in TogetherWire.roomAlphabet.randomElement()! })
            if isSimple(code) { return code }
        }
    }

    /// "LT" starts the code of a listening room, which is something else.
    static func isSimple(_ code: String?) -> Bool {
        guard let code else { return false }
        return code.count == simpleLength && !code.hasPrefix("LT") && code.allSatisfy(TogetherWire.roomAlphabet.contains)
    }

    /// ABCD-EFGH for a simple code; any other code as it is.
    static func show(_ code: String) -> String {
        isSimple(code) ? "\(code.prefix(4))-\(code.suffix(4))" : code
    }

    /// What was typed or pasted without the spaces and dashes around it. Nothing else is taken off: a longer text is no code.
    static func typed(_ input: String) -> String {
        input.uppercased().filter { !$0.isWhitespace && !"-‐‑–—".contains($0) }
    }

    /// The same for a text field, which may also hold a link that is still being typed.
    static func field(_ input: String) -> String {
        let code = typed(input)
        return code.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) } ? code : input
    }

    /// A relay's own room.
    static func isRelay(_ typed: String) -> Bool {
        typed.count == TogetherWire.roomLength && typed.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) }
    }

    static func isComplete(_ typed: String) -> Bool { isRelay(typed) || isSimple(typed) }

    /// For a text that is finished: half a link or code is wrong too, so don't ask while someone types.
    static func isWrong(_ typed: String) -> Bool { !typed.isEmpty && !isComplete(typed) }
}

/// How a simple room is entered.
enum SimpleRoomMode: String {
    /// Open the room here.
    case start
    /// Look for the room, and say so when there is none.
    case join
    /// Return to a room this app was in, and run it when nobody does any more.
    case back
}

enum SimpleRoomText {
    static let noRoom = "There is no room with this code. Check it with your friend and try again."
    static let cannotConnect = "Could not connect. Check your internet and try again."
    static let noCode = "That is not a room code or an invite link."
    static let needsLink = "This code needs the invite link too. Ask your friend to send it."

    /// Why a room did not open, for closings there is no point in trying again right away.
    static func problem(_ closeCode: Int) -> String? {
        switch closeCode {
        case 4404: noRoom
        case 4503: cannotConnect
        default: nil
        }
    }
}

/// What the client needs of a connection. Callbacks arrive on the main queue.
protocol TogetherConnection: AnyObject {
    var onOpen: (() -> Void)? { get set }
    var onText: ((String) -> Void)? { get set }
    var onClose: (() -> Void)? { get set }
    var isOpen: Bool { get }
    /// The reason a simple room gave for closing; 0 on a relay.
    var closeCode: Int { get }
    func start()
    func send(_ text: String)
    /// Closes without reporting back: the owner already knows.
    func close(code: URLSessionWebSocketTask.CloseCode)
    func invalidate()
}

/// One stay in a simple room, shaped like a connection to a relay.
@MainActor
final class SimpleRoomSocket: @MainActor TogetherConnection {
    var onOpen: (() -> Void)?
    var onText: ((String) -> Void)?
    var onClose: (() -> Void)?
    private(set) var isOpen = false
    private(set) var closeCode = 0
    private let code: String
    private let mode: SimpleRoomMode
    private let clientId: String
    private let engine: SimpleRoomEngine
    private var id: Int?

    init(code: String, mode: SimpleRoomMode, clientId: String, engine: SimpleRoomEngine? = nil) {
        self.code = code
        self.mode = mode
        self.clientId = clientId
        self.engine = engine ?? .shared
    }

    func start() {
        guard id == nil else { return }
        id = engine.open(self, code: code, mode: mode, clientId: clientId)
        // Without the room's code there is no room. Say so later, as a real connection would.
        if id == nil { DispatchQueue.main.async { [weak self] in self?.closed(4503) } }
    }

    func send(_ text: String) {
        guard isOpen, let id else { return }
        engine.send(id, text)
    }

    func close(code: URLSessionWebSocketTask.CloseCode) {
        let id = id
        invalidate()
        if let id { engine.close(id) }
    }

    func invalidate() {
        isOpen = false
        id = nil
        onOpen = nil
        onText = nil
        onClose = nil
    }

    fileprivate func opened() {
        isOpen = true
        onOpen?()
    }

    fileprivate func received(_ text: String) { onText?(text) }

    fileprivate func closed(_ code: Int) {
        isOpen = false
        id = nil
        closeCode = code
        onClose?()
    }
}

/// Runs SimpleRoom.js and gives it what a browser would: timers, random numbers and WebSockets.
/// Everything happens on the main thread except making a room's key, which takes a moment.
@MainActor
final class SimpleRoomEngine {
    static let shared = SimpleRoomEngine()

    /// Opens a web socket: address, protocol. Replaced in tests, so that no test talks to a real server.
    typealias Dial = @MainActor (URL, String) -> SimpleRoomWire
    private let dial: Dial
    private let script: () -> String?
    private var context: JSContext?
    private var rooms: [Int: SimpleRoomSocket] = [:]
    private var lastRoom = 0
    private var timers: [Int: Timer] = [:]
    private var wires: [Int: SimpleRoomWire] = [:]

    init(script: @escaping () -> String? = SimpleRoomEngine.bundledScript,
         dial: @escaping Dial = { SimpleRoomWebSocket(url: $0, protocol: $1) }) {
        self.script = script
        self.dial = dial
    }

    nonisolated static func bundledScript() -> String? {
        Bundle.main.url(forResource: "SimpleRoom", withExtension: "js").flatMap { try? String(contentsOf: $0, encoding: .utf8) }
    }

    fileprivate func open(_ room: SimpleRoomSocket, code: String, mode: SimpleRoomMode, clientId: String) -> Int? {
        guard TogetherCode.isSimple(code), let context = ready() else { return nil }
        lastRoom += 1
        rooms[lastRoom] = room
        call(context, "PierRoom", "open", [lastRoom, code, mode.rawValue, clientId, NSNull()])
        return lastRoom
    }

    fileprivate func send(_ id: Int, _ text: String) {
        guard let context else { return }
        call(context, "PierRoom", "send", [id, text])
    }

    fileprivate func close(_ id: Int) {
        rooms[id] = nil
        guard let context else { return }
        call(context, "PierRoom", "close", [id])
    }

    private func call(_ context: JSContext, _ object: String, _ method: String, _ arguments: [Any]) {
        context.objectForKeyedSubscript(object)?.invokeMethod(method, withArguments: arguments)
    }

    private func toScript(_ method: String, _ arguments: [Any]) {
        guard let context else { return }
        call(context, "PierNative", method, arguments)
    }

    private func ready() -> JSContext? {
        if let context { return context }
        guard let source = script(), let context = JSContext() else { return nil }
        context.exceptionHandler = { _, error in
            // Never the message's contents: only what went wrong in the code.
            #if DEBUG
            print("[together] \(error?.toString() ?? "error")")
            #endif
        }
        install(in: context)
        context.evaluateScript(source)
        guard context.objectForKeyedSubscript("PierRoom")?.isObject == true else { return nil }
        self.context = context
        return context
    }

    private func install(in context: JSContext) {
        let native = JSValue(newObjectIn: context)!
        func give(_ name: String, _ block: Any) { native.setObject(block, forKeyedSubscript: name as NSString) }

        let timer: @convention(block) (Int, Double) -> Void = { [weak self] id, ms in
            MainActor.assumeIsolated { self?.setTimer(id, ms) }
        }
        give("timer", timer)
        let cancel: @convention(block) (Int) -> Void = { [weak self] id in
            MainActor.assumeIsolated { self?.timers.removeValue(forKey: id)?.invalidate() }
        }
        give("cancel", cancel)
        let random: @convention(block) (Int) -> String = { count in
            var generator = SystemRandomNumberGenerator()
            return Self.chars(Data((0..<max(0, min(count, 1024))).map { _ in UInt8.random(in: 0...255, using: &generator) }))
        }
        give("random", random)
        let stretch: @convention(block) (String, String, Int, Int, JSValue) -> Void = { words, salt, rounds, count, done in
            let done = SendableBox(done)
            DispatchQueue.global(qos: .userInitiated).async {
                let raw = Self.stretch(Self.bytes(words), salt: Self.bytes(salt), rounds: rounds, count: count) ?? Data()
                DispatchQueue.main.async { done.value.call(withArguments: [Self.chars(raw)]) }
            }
        }
        give("stretch", stretch)
        let address: @convention(block) (String) -> Any = { Self.address($0) ?? NSNull() }
        give("address", address)
        let socketOpen: @convention(block) (Int, String, String) -> Void = { [weak self] id, url, name in
            MainActor.assumeIsolated { self?.openWire(id, url, name) }
        }
        give("socketOpen", socketOpen)
        let socketSend: @convention(block) (Int, String) -> Void = { [weak self] id, chars in
            MainActor.assumeIsolated { self?.wires[id]?.send(Self.bytes(chars)) }
        }
        give("socketSend", socketSend)
        let socketClose: @convention(block) (Int) -> Void = { [weak self] id in
            MainActor.assumeIsolated { self?.wires.removeValue(forKey: id)?.close() }
        }
        give("socketClose", socketClose)
        let roomOpened: @convention(block) (Int) -> Void = { [weak self] id in
            MainActor.assumeIsolated { self?.rooms[id]?.opened() }
        }
        give("roomOpened", roomOpened)
        let roomText: @convention(block) (Int, String) -> Void = { [weak self] id, text in
            MainActor.assumeIsolated { self?.rooms[id]?.received(text) }
        }
        give("roomText", roomText)
        let roomClosed: @convention(block) (Int, Int) -> Void = { [weak self] id, code in
            MainActor.assumeIsolated { self?.rooms.removeValue(forKey: id)?.closed(code) }
        }
        give("roomClosed", roomClosed)
        let log: @convention(block) (String) -> Void = { _ in }
        give("log", log)
        context.setObject(native, forKeyedSubscript: "native" as NSString)
    }

    private func setTimer(_ id: Int, _ ms: Double) {
        timers[id]?.invalidate()
        let timer = Timer(timeInterval: max(0.001, ms / 1000), repeats: false) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.timers[id] = nil
                self?.toScript("fire", [id])
            }
        }
        // Scrolling must not hold the room up.
        RunLoop.main.add(timer, forMode: .common)
        timers[id] = timer
    }

    private func openWire(_ id: Int, _ address: String, _ name: String) {
        guard let url = URL(string: address), url.scheme == "wss" else {
            DispatchQueue.main.async { [weak self] in self?.toScript("socketClosed", [id]) }
            return
        }
        let wire = dial(url, name)
        wires[id] = wire
        wire.onOpen = { [weak self] in self?.toScript("socketOpened", [id]) }
        wire.onBytes = { [weak self] in self?.toScript("socketBytes", [id, Self.chars($0)]) }
        wire.onClose = { [weak self] in
            self?.wires[id] = nil
            self?.toScript("socketClosed", [id])
        }
        wire.start()
    }

    // MARK: Small parts

    /// Bytes cross to JavaScript as text with one character per byte.
    nonisolated static func chars(_ data: Data) -> String { String(decoding: data.map(UInt16.init), as: UTF16.self) }
    nonisolated static func bytes(_ chars: String) -> Data { Data(chars.utf16.map { UInt8(truncatingIfNeeded: $0) }) }

    nonisolated static func stretch(_ words: Data, salt: Data, rounds: Int, count: Int) -> Data? {
        guard rounds > 0, rounds <= 10_000_000, count > 0, count <= 1024 else { return nil }
        var out = [UInt8](repeating: 0, count: count)
        let password = words.map { Int8(bitPattern: $0) }
        let status = CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), password, password.count, [UInt8](salt), salt.count,
                                          CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), UInt32(rounds), &out, count)
        return status == kCCSuccess ? Data(out) : nil
    }

    /// The parts of a web address, read the way the app itself will read it when it loads a picture.
    nonisolated static func address(_ text: String) -> [String: String]? {
        guard text.unicodeScalars.allSatisfy({ $0.value > 32 && $0.value < 127 && $0 != "\\" }),
              let parts = URLComponents(string: text), let scheme = parts.scheme?.lowercased(),
              let host = parts.host?.lowercased(), !host.isEmpty else { return nil }
        return ["protocol": scheme + ":", "hostname": host, "port": parts.port.map(String.init) ?? "",
                "username": parts.user ?? "", "password": parts.password ?? "",
                "pathname": parts.percentEncodedPath.isEmpty ? "/" : parts.percentEncodedPath]
    }

    private struct SendableBox<Value>: @unchecked Sendable {
        let value: Value
        init(_ value: Value) { self.value = value }
    }
}

/// A web socket that carries bytes. Callbacks arrive on the main queue.
@MainActor
protocol SimpleRoomWire: AnyObject {
    var onOpen: (() -> Void)? { get set }
    var onBytes: ((Data) -> Void)? { get set }
    var onClose: (() -> Void)? { get set }
    func start()
    func send(_ data: Data)
    func close()
}

@MainActor
final class SimpleRoomWebSocket: NSObject, SimpleRoomWire, URLSessionWebSocketDelegate {
    var onOpen: (() -> Void)?
    var onBytes: ((Data) -> Void)?
    var onClose: (() -> Void)?
    private let url: URL
    private let name: String
    private var session: URLSession?
    private var task: URLSessionWebSocketTask?
    private var sending = 0
    private var closing = false
    private var ended = false

    init(url: URL, protocol name: String) {
        self.url = url
        self.name = name
        super.init()
    }

    func start() {
        let config = URLSessionConfiguration.ephemeral
        config.waitsForConnectivity = false
        config.timeoutIntervalForRequest = 15
        let session = URLSession(configuration: config, delegate: self, delegateQueue: .main)
        let task = session.webSocketTask(with: url, protocols: [name])
        task.maximumMessageSize = 4 * 1024 * 1024
        self.session = session
        self.task = task
        task.resume()
        receive()
    }

    private func receive() {
        task?.receive { [weak self] result in
            DispatchQueue.main.async {
                guard let self, !self.ended, !self.closing else { return }
                switch result {
                case .success(let message):
                    if case .data(let data) = message { self.onBytes?(data) }
                    self.receive()
                case .failure: self.finish()
                }
            }
        }
    }

    func send(_ data: Data) {
        guard let task, !closing, !ended else { return }
        sending += 1
        task.send(.data(data)) { [weak self] _ in
            DispatchQueue.main.async {
                guard let self else { return }
                self.sending -= 1
                if self.closing, self.sending == 0 { self.end() }
            }
        }
    }

    /// What was said last ("I'm leaving", or the room handed to the next one) still goes out first.
    func close() {
        guard !closing, !ended else { return }
        closing = true
        onOpen = nil
        onBytes = nil
        onClose = nil
        if sending == 0 { end() } else {
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { self.end() }
        }
    }

    private func finish() {
        guard !ended else { return }
        let callback = onClose
        end()
        callback?()
    }

    private func end() {
        guard !ended else { return }
        ended = true
        task?.cancel(with: .normalClosure, reason: nil)
        session?.finishTasksAndInvalidate()
        session = nil
        task = nil
    }

    nonisolated func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        MainActor.assumeIsolated { if !ended, !closing { onOpen?() } }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        MainActor.assumeIsolated { if !closing { finish() } }
    }
}
