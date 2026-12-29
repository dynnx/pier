import Foundation
import JavaScriptCore

struct MangaScriptError: LocalizedError {
    var message: String
    var timedOut = false
    /// Thrown by the extension itself, so the words are its author's and mean little to a reader.
    var isScripts = false
    var errorDescription: String? { message }
}

/// How an extension's last request to its site went wrong. The same sentences as on the Mac.
enum MangaSourceTrouble: Equatable {
    case offline, down, slow, blocked, busy, changed
    /// Already in words for people.
    case said(String)

    init?(status: Int) {
        switch status {
        case 401, 403, 451: self = .blocked
        case 429: self = .busy
        case 500...: self = .down
        case 400...: self = .changed
        default: return nil
        }
    }

    init(_ error: Error) {
        switch (error as? URLError)?.code {
        case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed, .internationalRoamingOff: self = .offline
        case .timedOut: self = .slow
        default: self = .down
        }
    }

    func line(_ source: String) -> String {
        switch self {
        case .offline: "You are offline, so \(source) can't be reached."
        case .down: "\(source) is down right now."
        case .slow: "\(source) is taking too long to answer."
        case .blocked: "\(source) is blocking Pier right now."
        case .busy: "\(source) wants a short break. Try again in a minute."
        case .changed: "\(source) has changed, and its extension can't read it. It may need an update."
        case .said(let words): "\(source): \(words)"
        }
    }
}

/// One Seanime manga provider, running in its own JavaScriptCore context. The script can reach the web through
/// `fetch` and nothing else: no files, no Harbor accounts or tokens, no cookies shared with the rest of the app,
/// and no addresses on the local network.
final class MangaScript: @unchecked Sendable {
    private let queue: DispatchQueue
    private var context: JSContext?     // `queue` only
    private var bodies: [Int: Data] = [:]   // `queue` only
    private var nextToken = 0
    private let name: String

    private let lock = NSLock()
    private var waiting: [Int: CheckedContinuation<Data, Error>] = [:]
    private var tasks: [Int: Task<Void, Never>] = [:]
    private var nextCall = 0
    private var runningSince: Date?

    private let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.httpMaximumConnectionsPerHost = 6
        return URLSession(configuration: c)
    }()
    private static let userAgent =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"

    /// `source` is plain JavaScript defining a `Provider` class.
    init(name: String, source: String, preferences: [String: String]) throws {
        self.name = name
        queue = DispatchQueue(label: "harbor.manga-extension." + name, qos: .userInitiated)
        try queue.sync { try load(source, preferences) }
    }

    deinit {
        for t in tasks.values { t.cancel() }
        session.invalidateAndCancel()
    }

    private static func bundled(_ file: String) throws -> String {
        guard let url = Bundle.main.url(forResource: file, withExtension: "js", subdirectory: "MangaExtensions")
                ?? Bundle.main.url(forResource: file, withExtension: "js"),
              let text = try? String(contentsOf: url, encoding: .utf8) else {
            throw MangaScriptError(message: "This copy of Pier is missing its extension runtime.")
        }
        return text
    }

    /// Removes TypeScript's types, so the rest runs as JavaScript.
    static func stripTypes(_ source: String) throws -> String {
        guard let ctx = JSContext() else { throw MangaScriptError(message: "Couldn't start the script engine.") }
        ctx.evaluateScript(try bundled("typescript"))
        ctx.exception = nil
        let out = ctx.objectForKeyedSubscript("__harborStripTypes")?.call(withArguments: [source])
        if let e = ctx.exception { throw MangaScriptError(message: "The extension's TypeScript couldn't be read: \(e)") }
        guard let js = out?.toString(), out?.isString == true else { throw MangaScriptError(message: "The extension's TypeScript couldn't be read.") }
        return js
    }

    private func load(_ source: String, _ preferences: [String: String]) throws {
        guard let ctx = JSContext() else { throw MangaScriptError(message: "Couldn't start the script engine.") }
        ctx.name = "Harbor extension: " + name
        let log: @convention(block) (String, String) -> Void = { [name] level, text in
            #if DEBUG
            print("[\(name)] \(level): \(text.prefix(600))")
            #endif
        }
        let random: @convention(block) (Int) -> String = { count in
            var bytes = [UInt8](repeating: 0, count: max(0, min(count, 65_536)))
            _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
            return Data(bytes).base64EncodedString()
        }
        let sleep: @convention(block) (Double) -> Void = { Thread.sleep(forTimeInterval: min(max($0, 0), 10_000) / 1000) }
        let timer: @convention(block) (Int, Double) -> Void = { [weak self] id, ms in
            self?.queue.asyncAfter(deadline: .now() + min(max(ms, 0), 60_000) / 1000) {
                self?.run("__harborFire", [id])
            }
        }
        let fetch: @convention(block) (Int, String) -> Void = { [weak self] id, options in self?.fetch(id, options) }
        let cancel: @convention(block) (Int) -> Void = { [weak self] id in self?.lock.withLock { self?.tasks.removeValue(forKey: id) }?.cancel() }
        let body: @convention(block) (Int) -> String? = { [weak self] in self?.bodies[$0]?.base64EncodedString() }
        let done: @convention(block) (Int, JSValue, JSValue) -> Void = { [weak self] id, error, json in
            if error.isString { self?.finish(id, .failure(MangaScriptError(message: error.toString(), isScripts: true))) }
            else { self?.finish(id, .success(Data((json.toString() ?? "null").utf8))) }
        }
        for (key, value) in ["__harborLog": log, "__harborRandom": random, "__harborSleep": sleep, "__harborTimer": timer,
                             "__harborFetch": fetch, "__harborCancel": cancel, "__harborBody": body, "__harborDone": done,
                             "__harborPreferences": preferences] as [String: Any] {
            ctx.setObject(value, forKeyedSubscript: key as NSString)
        }
        func run(_ script: String, _ what: String) throws {
            ctx.exception = nil
            ctx.evaluateScript(script)
            if let e = ctx.exception { ctx.exception = nil; throw MangaScriptError(message: "\(what): \(e)") }
        }
        try run(Self.bundled("runtime"), "Pier's extension runtime failed")
        try run(source, "The extension's code has an error")
        // `class Provider` is a script-level name, visible to later scripts but not a property of the global object.
        try run("globalThis.__harborProvider = () => new Provider(); __harborProvider();", "The extension didn't start")
        for method in ["search", "findChapters", "findChapterPages"] where ctx.evaluateScript("typeof __harborProvider().\(method) === 'function'")?.toBool() != true {
            throw MangaScriptError(message: "This isn't a manga provider: it has no \(method)().")
        }
        ctx.exception = nil
        context = ctx
    }

    // MARK: Calls

    /// On `queue`.
    private func run(_ function: String, _ arguments: [Any]) {
        lock.withLock { runningSince = Date() }
        context?.objectForKeyedSubscript(function)?.call(withArguments: arguments)
        lock.withLock { runningSince = nil }
    }

    /// The script has been in one stretch of code for far longer than any real work takes. Nothing can interrupt it,
    /// so starting another copy would only add a second one that never ends.
    var isStuck: Bool { lock.withLock { runningSince.map { Date().timeIntervalSince($0) > 15 } ?? false } }

    func call(_ method: String, _ arguments: [Any], timeout: TimeInterval = 45) async throws -> Data {
        let json = String(decoding: try JSONSerialization.data(withJSONObject: arguments), as: UTF8.self)
        let id = lock.withLock { nextCall += 1; return nextCall }
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { c in
                lock.withLock { waiting[id] = c }
                if Task.isCancelled { finish(id, .failure(CancellationError())); return }
                queue.async { [weak self] in
                    self?.run("__harborCall", [id, method, json])
                }
                // On another queue: a script stuck in a loop never gives its own one back.
                DispatchQueue.global().asyncAfter(deadline: .now() + timeout) { [weak self] in
                    self?.finish(id, .failure(MangaScriptError(message: "\(self?.name ?? "The extension") took too long to answer.", timedOut: true)))
                }
            }
        } onCancel: { finish(id, .failure(CancellationError())) }
    }

    /// Nil when the site last answered well: then what it sent is what the extension couldn't read.
    var trouble: MangaSourceTrouble? { lock.withLock { lastTrouble } }
    private var lastTrouble: MangaSourceTrouble?
    private func note(_ trouble: MangaSourceTrouble?) { lock.withLock { lastTrouble = trouble } }

    private func finish(_ id: Int, _ result: Result<Data, Error>) {
        lock.withLock { waiting.removeValue(forKey: id) }?.resume(with: result)
    }

    // MARK: fetch

    private struct Options: Decodable {
        var url: String
        var method: String
        var headers: [String: String]
        var body: String?
        var base64: Bool
        var timeout: Double
        var redirect: String
    }

    private func fetch(_ id: Int, _ json: String) {
        guard let o = try? JSONDecoder().decode(Options.self, from: Data(json.utf8)), let url = URL(string: o.url),
              let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme), let host = url.host else {
            answer(id, error: "invalid web address"); return
        }
        guard Self.isPublic(host) else { answer(id, error: ForeignWeb.privateAddress); return }
        var req = URLRequest(url: url, timeoutInterval: min(max(o.timeout, 1), 60))
        req.httpMethod = o.method
        req.setValue(MangaDexClient.isPage(url) ? TrackerHTTP.userAgent : Self.userAgent, forHTTPHeaderField: "User-Agent")
        for (k, v) in o.headers { req.setValue(v, forHTTPHeaderField: k) }
        if let body = o.body, o.method != "GET", o.method != "HEAD" { req.httpBody = o.base64 ? Data(base64Encoded: body) : Data(body.utf8) }
        if let ticket = SiteChecks.shared.ticket(for: url) { ForeignWeb.show(ticket, on: &req, keptBy: session.configuration.httpCookieStorage) }
        let guardian = RedirectPolicy(mode: o.redirect)
        let task = Task { [weak self, session] in
            do {
                guard await Self.leadsOut(host) else { throw MangaScriptError(message: ForeignWeb.privateAddress) }
                var (data, response) = try await session.data(for: req, delegate: guardian)
                // Sites drop the odd request; ask again before the script sees a failure. Only for plain reads.
                for pause in [0.7, 1.8] where [502, 503, 504].contains((response as? HTTPURLResponse)?.statusCode ?? 0) && (req.httpMethod == "GET" || req.httpMethod == "HEAD") {
                    try await Task.sleep(for: .seconds(pause))
                    (data, response) = try await session.data(for: req, delegate: guardian)
                }
                guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
                if let refusal = SiteChecks.shared.refusal(http) {
                    self?.note(.said(refusal))
                    throw MangaScriptError(message: refusal)
                }
                if o.redirect == "error", (300..<400).contains(http.statusCode) { throw MangaScriptError(message: "unexpected redirect") }
                self?.note(MangaSourceTrouble(status: http.statusCode))
                let body = data
                self?.queue.async { self?.deliver(id, body, http, req) }
            } catch {
                if error is URLError { self?.note(MangaSourceTrouble(error)) }
                self?.answer(id, error: error.localizedDescription)
            }
            _ = self?.lock.withLock { self?.tasks.removeValue(forKey: id) }
        }
        lock.withLock { tasks[id] = task }
    }

    private func deliver(_ id: Int, _ data: Data, _ http: HTTPURLResponse, _ req: URLRequest) {
        nextToken += 1
        bodies[nextToken] = data
        bodies[nextToken - 24] = nil
        var headers: [String: String] = [:]
        for (k, v) in http.allHeaderFields { headers["\(k)"] = "\(v)" }
        let url = http.url ?? req.url!
        let cookies = Dictionary(HTTPCookie.cookies(withResponseHeaderFields: headers, for: url).map { ($0.name, $0.value) }, uniquingKeysWith: { $1 })
        let meta: [String: Any] = ["token": nextToken, "status": http.statusCode, "statusText": HTTPURLResponse.localizedString(forStatusCode: http.statusCode),
                                   "method": req.httpMethod ?? "GET", "url": url.absoluteString, "redirected": url != req.url,
                                   "headers": headers, "cookies": cookies, "length": data.count]
        guard let json = try? JSONSerialization.data(withJSONObject: meta) else { return }
        run("__harborFetched", [id, NSNull(), String(decoding: json, as: UTF8.self), String(decoding: data, as: UTF8.self)])
    }

    private func answer(_ id: Int, error: String) {
        queue.async { [weak self] in
            self?.run("__harborFetched", [id, error])
        }
    }

    /// Loopback, private and link-local addresses, and names only a home network answers.
    static func isPublic(_ host: String) -> Bool {
        isDebugOpen || ForeignWeb.isPublic(host: host)
    }

    /// Also asks where the name leads: a public name can point at an address on the home network.
    static func leadsOut(_ host: String) async -> Bool {
        if isDebugOpen { return true }
        guard ForeignWeb.isPublic(host: host) else { return false }
        return await ForeignWeb.resolvesPublicly(host)
    }

    private static var isDebugOpen: Bool {
        #if DEBUG
        UserDefaults.standard.bool(forKey: "debugLocalExtensions")
        #else
        false
        #endif
    }

    private final class RedirectPolicy: NSObject, URLSessionTaskDelegate {
        let mode: String
        init(mode: String) { self.mode = mode }
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest) async -> URLRequest? {
            guard mode == "follow", let host = request.url?.host, await MangaScript.leadsOut(host) else { return nil }
            return request
        }
    }
}
