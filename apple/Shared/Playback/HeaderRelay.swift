import Foundation
import Network

// One file for the iPhone and the Apple TV (apple/Shared).

/// Plays a video that came with a sign-in without giving the sign-in to the player: the player asks this relay, on this
/// device only, and the relay adds the headers for the sites they belong to (HeaderRules). Players send them on to every
/// site a redirect or a playlist leads to.
///
/// The real address stays in the app. Only the last step before a player uses `route`.
final class HeaderRelay: @unchecked Sendable {
    static let shared = HeaderRelay()

    /// For comparing: false gives every player the address and the headers as they came, as before.
    static var isOn = true

    /// What a player is given.
    struct Route {
        var url: URL
        var headers: [String: String]
        /// Holds the relay's addresses open. nil: the player asks the site itself.
        var door: Door?

        /// The address for another file of the same video, such as its sound.
        func local(_ other: URL) -> URL { door.flatMap { URL(string: $0.local(other.absoluteString)) } ?? other }
    }

    /// One player's hold on a video. The addresses work until the last one is gone, and a little longer.
    final class Door {
        fileprivate let relay: HeaderRelay
        fileprivate let video: Video
        fileprivate init(_ relay: HeaderRelay, _ video: Video) { (self.relay, self.video) = (relay, video) }
        deinit { relay.leave(video) }

        func local(_ address: String) -> String { relay.address(of: address, in: video) }
        /// Whether the video's headers are meant for this address too.
        func keepsHeaders(for address: String) -> Bool {
            HeaderRules.address(address).map { HeaderRules.keepsHeaders(from: video.url, to: $0) } ?? false
        }
    }

    // MARK: Opening

    func route(_ url: URL, headers: [String: String]) -> Route {
        guard Self.isOn, HeaderRules.holdsPrivate(headers), ["http", "https"].contains(url.scheme?.lowercased() ?? "") else { return Route(url: url, headers: headers) }
        let harmless = headers.filter { HeaderRules.isHarmless($0.key) && $0.key.lowercased() != "range" }
        let bare = HeaderRules.takeSignIn(from: url)
        var list: HeaderRules.Headers = headers.compactMap { name, value in
            let name = name.lowercased() == "referrer" ? "Referer" : name
            return Self.ours.contains(name.lowercased()) ? nil : (name, value)
        }.sorted { $0.name < $1.name }
        if let own = bare.authorization { list = HeaderRules.setting("Authorization", own, in: list) }
        let key = url.absoluteString + "\n" + list.map { "\($0.name): \($0.value)" }.joined(separator: "\n")
        let video = lock.withLock {
            let video = videos.values.first { $0.key == key } ?? Video(key: key, url: bare.url, headers: list)
            videos[video.secret] = video
            video.players += 1
            return video
        }
        let door = Door(self, video)
        // Without the relay the video is asked for without its sign-in: it may not play, but nothing leaks.
        guard listen(), let local = URL(string: door.local(url.absoluteString)) else { return Route(url: url, headers: harmless) }
        return Route(url: local, headers: harmless, door: door)
    }

    /// The real address behind one of the relay's. Any other text comes back as it is.
    func real(_ text: String) -> String {
        guard text.hasPrefix(Self.host), let slash = text.dropFirst(Self.host.count).firstIndex(of: "/") else { return text }
        return find(String(text[slash...]))?.address ?? text
    }

    /// Calls `body` when videos can go on after the app was in the background: at once when none uses the relay.
    /// False: the addresses have changed, open the video again. Cancel the task when the app leaves again.
    @MainActor func whenAwake(_ body: @escaping @MainActor (Bool) -> Void) -> Task<Void, Never>? {
        guard lock.withLock({ !videos.isEmpty || listener != nil }) else {
            body(true)
            return nil
        }
        return Task {
            let same = await revive()
            if !Task.isCancelled { body(same) }
        }
    }

    /// The system may have closed the door while the app slept. False: the addresses have changed.
    func revive() async -> Bool {
        let (port, needed) = lock.withLock { (self.port, !videos.isEmpty || listener != nil) }
        guard needed, let port else { return true }
        if await Self.answers(port) { return true }
        return await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async { [self] in
                starting.lock()
                close()
                let same = start(on: port)
                if !same { _ = start(on: nil) }
                starting.unlock()
                done.resume(returning: same)
            }
        }
    }

    // MARK: Videos

    fileprivate final class Video {
        let key: String, url: URL, headers: HeaderRules.Headers
        /// 128 random bits: other apps on this device can reach the port but not guess this.
        let secret = (0 ..< 4).map { _ in String(format: "%08x", UInt32.random(in: .min ... .max)) }.joined()
        var players = 0
        var files: [String] = []
        var numbers: [String: Int] = [:]
        var lists: Set<Int> = []
        /// What sites set while this video plays. A player keeps those too: some lists only give their pieces to who has them.
        var cookies: [HTTPCookie] = []
        init(key: String, url: URL, headers: HeaderRules.Headers) { (self.key, self.url, self.headers) = (key, url, headers) }
    }

    fileprivate struct Found {
        var video: Video, number: Int, address: String
    }

    private static let host = "http://127.0.0.1:"
    /// The relay speaks for itself here.
    private static let ours: Set<String> = ["range", "accept-encoding", "connection", "keep-alive", "content-length", "transfer-encoding", "te", "upgrade", "host"]
    private static let lingers = 10.0

    private let lock = NSLock()
    private var videos: [String: Video] = [:]
    private var port: UInt16?
    private var listener: NWListener?
    /// Held while the listener starts, so that two players don't start two.
    private let starting = NSLock()
    private let queue = DispatchQueue(label: "harbor.relay", qos: .userInitiated)
    private var talks: [ObjectIdentifier: RelayTalk] = [:] // on `queue`

    /// Sessions nobody uses at the moment, with their open connections: the next piece of a stream needs no new one.
    private var idle: [URLSession] = [] // on `queue`

    /// Every request has a session to itself while it runs, because it holds back the site by making the session's own
    /// queue wait (RelayGate). Suspending a task doesn't do that: after the second time the site's bytes pile up in memory.
    private func makeSession() -> URLSession {
        let setup = URLSessionConfiguration.ephemeral
        setup.httpCookieStorage = nil
        setup.httpShouldSetCookies = false
        setup.urlCredentialStorage = nil
        setup.urlCache = nil
        setup.requestCachePolicy = .reloadIgnoringLocalCacheData
        setup.httpMaximumConnectionsPerHost = 64
        // The player has its own patience and hangs up when it runs out.
        // A film that is paused for hours brings nothing meanwhile, and that is no fault of the site.
        setup.timeoutIntervalForRequest = 86_400
        let delegates = OperationQueue()
        delegates.maxConcurrentOperationCount = 1
        delegates.underlyingQueue = DispatchQueue(label: "harbor.relay.site", qos: .userInitiated)
        return URLSession(configuration: setup, delegate: nil, delegateQueue: delegates)
    }

    private func leave(_ video: Video) {
        lock.withLock { video.players -= 1 }
        // A little later: the next opening of the same video or a second player may be on its way.
        queue.asyncAfter(deadline: .now() + Self.lingers) { [self] in
            let (gone, isLast) = lock.withLock { (video.players == 0 && videos.removeValue(forKey: video.secret) != nil, videos.isEmpty) }
            guard gone else { return }
            for talk in talks.values where talk.video === video { talk.stop() }
            if isLast {
                idle.forEach { $0.invalidateAndCancel() }
                idle = []
            }
            if isLast, starting.try() {
                if lock.withLock({ videos.isEmpty }) { close() }
                starting.unlock()
            }
        }
    }

    private func address(of address: String, in video: Video, folder: Bool = false) -> String {
        lock.lock()
        defer { lock.unlock() }
        let key = (folder ? "/" : "") + address
        let number = video.numbers[key] ?? video.files.count
        if number == video.files.count {
            video.files.append(address)
            video.numbers[key] = number
        }
        return "\(Self.host)\(port ?? 0)/\(video.secret)/\(number)" + (folder ? "/" : Self.ending(of: address))
    }

    /// Players look at the ending of an address, so it stays.
    static func ending(of address: String) -> String {
        let path = address.prefix { $0 != "?" && $0 != "#" }
        for part in [path, address[...]] {
            guard let dot = part.lastIndex(of: "."), let start = address.range(of: "://")?.upperBound, dot > (address[start...].firstIndex(of: "/") ?? address.endIndex) else { continue }
            let ending = part[part.index(after: dot)...]
            if (1 ... 5).contains(ending.count), ending.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber) }) { return "." + ending }
        }
        return ""
    }

    /// "/secret/12.ts" is file 12, "/secret/12/rest" is what lies in folder 12.
    fileprivate func find(_ target: String) -> Found? {
        let parts = target.split(separator: "/", maxSplits: 2, omittingEmptySubsequences: false)
        guard parts.count >= 3, parts[0].isEmpty else { return nil }
        lock.lock()
        defer { lock.unlock() }
        guard let video = videos[String(parts[1])] else { return nil }
        let digits = parts[2].prefix { $0.isASCII && $0.isNumber }
        guard let number = Int(digits), video.files.indices.contains(number) else { return nil }
        let rest = parts[2].dropFirst(digits.count)
        return Found(video: video, number: number, address: video.files[number] + (rest.hasPrefix("/") ? rest.dropFirst() : ""))
    }

    fileprivate func isList(_ found: Found) -> Bool { lock.withLock { found.video.lists.contains(found.number) } }
    fileprivate func markList(_ found: Found) { _ = lock.withLock { found.video.lists.insert(found.number) } }
    fileprivate func keepCookies(_ answer: HTTPURLResponse, from url: URL, for video: Video) {
        guard let given = answer.value(forHTTPHeaderField: "Set-Cookie") else { return }
        let new = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": given], for: url)
        lock.withLock {
            video.cookies.removeAll { old in new.contains { $0.name == old.name && $0.domain == old.domain && $0.path == old.path } }
            video.cookies += new
        }
    }
    /// Only those the site itself set.
    fileprivate func cookies(for url: URL, of video: Video) -> String? {
        guard let host = url.host?.lowercased() else { return nil }
        let path = url.path.isEmpty ? "/" : url.path
        let fitting = lock.withLock { video.cookies }.filter { cookie in
            let domain = cookie.domain.lowercased()
            return (host == domain || (domain.hasPrefix(".") && (host.hasSuffix(domain) || host == domain.dropFirst())))
                && (path == cookie.path || path.hasPrefix(cookie.path.hasSuffix("/") ? cookie.path : cookie.path + "/"))
                && (!cookie.isSecure || url.scheme?.lowercased() == "https") && cookie.expiresDate.map { $0 > Date() } ?? true
        }
        return fitting.isEmpty ? nil : fitting.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
    }
    fileprivate func rewrite(_ text: String, _ kind: PlaylistRewriter.Kind, base: URL, video: Video) -> String {
        PlaylistRewriter.rewrite(text, kind, base: base, file: { address(of: $0, in: video) }, folder: { address(of: $0, in: video, folder: true) })
    }
    fileprivate func takeSession() -> URLSession { idle.popLast() ?? makeSession() }
    /// `isFree`: its last request came to its end, so the next one can use it.
    fileprivate func giveBack(_ session: URLSession, isFree: Bool) {
        if isFree, idle.count < 6, lock.withLock({ !videos.isEmpty }) { idle.append(session) } else { session.invalidateAndCancel() }
    }
    fileprivate func onQueue<T>(_ work: () -> T) -> T { queue.sync(execute: work) }
    fileprivate func ended(_ talk: RelayTalk) { talks[ObjectIdentifier(talk)] = nil }

    // MARK: Listening

    private func listen() -> Bool {
        starting.lock()
        defer { starting.unlock() }
        return lock.withLock { self.listener != nil } || start(on: nil)
    }

    private func close() {
        let old = lock.withLock {
            defer { self.listener = nil }
            return self.listener
        }
        old?.cancel()
    }

    #if DEBUG
    /// What the system does to a sleeping app.
    func breakForTests() { close() }
    #endif

    /// Waits for the port: a few milliseconds. With `starting` held.
    private func start(on wanted: UInt16?) -> Bool {
        for attempt in 0 ..< (wanted == nil ? 1 : 10) {
            if attempt > 0 { Thread.sleep(forTimeInterval: 0.1) }
            let setup = NWParameters.tcp
            setup.allowLocalEndpointReuse = wanted != nil
            // This device only.
            setup.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: wanted.flatMap(NWEndpoint.Port.init(rawValue:)) ?? .any)
            guard let made = try? NWListener(using: setup) else { continue }
            let settled = DispatchSemaphore(value: 0)
            var isReady = false
            made.newConnectionHandler = { [weak self] in self?.welcome($0) }
            made.stateUpdateHandler = { [weak self, weak made] state in
                switch state {
                case .ready:
                    isReady = true
                    settled.signal()
                case .failed, .cancelled:
                    settled.signal()
                    guard let self, let made else { return }
                    lock.withLock { if self.listener === made { self.listener = nil } }
                default: break
                }
            }
            made.start(queue: DispatchQueue(label: "harbor.relay.door", qos: .userInitiated))
            guard settled.wait(timeout: .now() + 2) == .success, isReady, let port = made.port?.rawValue else {
                made.cancel()
                continue
            }
            lock.withLock { (listener, self.port) = (made, port) }
            return true
        }
        return false
    }

    private func welcome(_ connection: NWConnection) {
        queue.async { [self] in
            guard talks.count < 128 else { return connection.cancel() }
            let talk = RelayTalk(connection, relay: self)
            talks[ObjectIdentifier(talk)] = talk
            talk.start(on: queue)
        }
    }

    private static func answers(_ port: UInt16) async -> Bool {
        await withCheckedContinuation { done in
            let queue = DispatchQueue(label: "harbor.relay.probe")
            let connection = NWConnection(host: .ipv4(.loopback), port: NWEndpoint.Port(rawValue: port) ?? .any, using: .tcp)
            var asked = true
            func finish(_ alive: Bool) {
                guard asked else { return }
                asked = false
                connection.cancel()
                done.resume(returning: alive)
            }
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    connection.send(content: Data("GET / HTTP/1.1\r\n\r\n".utf8), completion: .idempotent)
                    connection.receive(minimumIncompleteLength: 1, maximumLength: 64) { data, _, _, _ in finish(data?.isEmpty == false) }
                case .failed, .waiting, .cancelled: finish(false)
                default: break
                }
            }
            queue.asyncAfter(deadline: .now() + 1) { finish(false) }
            connection.start(queue: queue)
        }
    }
}

// MARK: - Holding back

/// Stands between a site and its talk, on the queue of the talk's session. While it is closed that queue waits, so the
/// session takes nothing more from the site.
private final class RelayGate: NSObject, URLSessionDataDelegate {
    weak var talk: RelayTalk?
    private let relay: HeaderRelay
    private let moved = NSCondition()
    private var isClosed = false

    init(_ relay: HeaderRelay) { self.relay = relay }

    func close() { moved.withLock { isClosed = true } }
    func open() {
        moved.withLock {
            isClosed = false
            moved.broadcast()
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        // The proposed request still holds every header. The redirect comes in as an answer instead.
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        // The players check no certificates, and many home servers have one they made themselves: refusing it here would
        // stop videos that play today.
        if challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust, let trust = challenge.protectionSpace.serverTrust {
            return completionHandler(.useCredential, URLCredential(trust: trust))
        }
        completionHandler(.performDefaultHandling, nil)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        relay.onQueue {
            if let talk { talk.answered(dataTask, response, completionHandler: completionHandler) } else { completionHandler(.cancel) }
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        relay.onQueue { talk?.came(dataTask, data) }
        moved.withLock { while isClosed { moved.wait() } }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        relay.onQueue { talk?.completed(task, error) }
    }
}

// MARK: - One request

/// Answers one request of a player: asks the site, follows its redirects and passes the bytes on as fast as the player
/// takes them. Everything runs on the relay's queue.
private final class RelayTalk: NSObject {
    private let connection: NWConnection
    private let relay: HeaderRelay
    private(set) var video: HeaderRelay.Video?

    private var heard = Data()
    private var found: HeaderRelay.Found?
    private var isHead = false
    private var range: String?
    private var extra: HeaderRules.Headers = []

    private var task: URLSessionDataTask?
    private var session: URLSession?
    private let gate: RelayGate
    private var url: URL?
    private var headers: HeaderRules.Headers = []
    private var steps = 0
    private var asksWhole = false

    private var answer: HTTPURLResponse?
    /// The start of an answer, until it is clear whether it is a list; then the whole list.
    private var held: Data?
    private var kind: PlaylistRewriter.Kind?
    private var isChunked = false
    private var onTheWay = 0
    private var isOver = false
    private var isClosed = false

    private static let most = 1 << 20
    private static let longestList = 8 << 20

    init(_ connection: NWConnection, relay: HeaderRelay) {
        (self.connection, self.relay, gate) = (connection, relay, RelayGate(relay))
        super.init()
        gate.talk = self
    }

    func start(on queue: DispatchQueue) {
        connection.stateUpdateHandler = { [weak self] state in
            if case .failed = state { self?.stop() }
        }
        connection.start(queue: queue)
        listen()
        queue.asyncAfter(deadline: .now() + 15) { [weak self] in
            if let self, video == nil { stop() }
        }
    }

    /// The player hung up, or the video is closed.
    func stop() {
        guard !isClosed else { return }
        isClosed = true
        drop()
        gate.open()
        connection.cancel()
        relay.ended(self)
    }

    /// Ends the request to the site. Its session goes with it: what is still under way in there belongs to nobody.
    private func drop() {
        task?.cancel()
        task = nil
        if let session { relay.giveBack(session, isFree: false) }
        session = nil
    }

    private func listen() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, isComplete, error in
            guard let self, !isClosed else { return }
            if let data, video == nil, task == nil, !isOver {
                heard.append(data)
                if let end = heard.range(of: Data("\r\n\r\n".utf8)) {
                    read(String(decoding: heard[..<end.lowerBound], as: UTF8.self))
                    heard = Data()
                } else if heard.count > 65536 {
                    return stop()
                }
            }
            // Goes on listening: that is how it learns at once that the player left.
            if isComplete || error != nil { stop() } else { listen() }
        }
    }

    private func read(_ text: String) {
        let lines = text.components(separatedBy: "\r\n")
        let words = lines[0].split(separator: " ", omittingEmptySubsequences: false)
        guard words.count == 3, let found = relay.find(String(words[1])) else { return refuse(404, "Not Found") }
        guard words[0] == "GET" || words[0] == "HEAD" else { return refuse(405, "Method Not Allowed") }
        isHead = words[0] == "HEAD"
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { continue }
            let name = line[..<colon].lowercased(), value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            switch name {
            case "range": range = value
            case "user-agent", "accept": extra.append((name == "accept" ? "Accept" : "User-Agent", value))
            default: break
            }
        }
        self.found = found
        video = found.video
        asksWhole = relay.isList(found)
        begin()
    }

    private func begin() {
        guard let found, let given = HeaderRules.address(found.address) else { return refuse(502, "Bad Gateway") }
        let own = HeaderRules.takeSignIn(from: given)
        steps = 0
        headers = HeaderRules.carry(found.video.headers, from: found.video.url, to: own.url)
        if let sign = own.authorization { headers = HeaderRules.setting("Authorization", sign, in: headers) }
        for header in extra where !headers.contains(where: { $0.name.lowercased() == header.name.lowercased() }) { headers.append(header) }
        if let range, !asksWhole { headers.append(("Range", range)) }
        // URLSession would unpack a packed answer, and its length would be wrong.
        headers.append(("Accept-Encoding", "identity"))
        go(to: own.url, keeping: given)
    }

    /// `keeping`: the address with its sign-in, which relative addresses in a list go on using.
    private func go(to url: URL, keeping full: URL) {
        self.url = full
        var request = URLRequest(url: url)
        request.httpMethod = isHead ? "HEAD" : "GET"
        for header in headers { request.setValue(header.value, forHTTPHeaderField: header.name) }
        request.httpShouldHandleCookies = false
        // A cookie that came with the video goes first, as in the players.
        if let video, !headers.contains(where: { $0.name.lowercased() == "cookie" }), let cookies = relay.cookies(for: url, of: video) {
            request.setValue(cookies, forHTTPHeaderField: "Cookie")
        }
        let session = session ?? relay.takeSession()
        self.session = session
        let task = session.dataTask(with: request)
        task.delegate = gate
        self.task = task
        task.resume()
    }

    // MARK: The site's answer

    func answered(_ dataTask: URLSessionTask, _ response: URLResponse, completionHandler: (URLSession.ResponseDisposition) -> Void) {
        guard dataTask === task, let response = response as? HTTPURLResponse, let from = url else { return completionHandler(.cancel) }
        if let video { relay.keepCookies(response, from: from, for: video) }
        if [301, 302, 303, 307, 308].contains(response.statusCode), let place = response.value(forHTTPHeaderField: "Location") {
            completionHandler(.cancel)
            task = nil
            guard steps < HeaderRules.maxRedirects, let next = HeaderRules.target(place, from: from) else { return refuse(502, "Bad Gateway") }
            steps += 1
            headers = HeaderRules.carry(headers, from: from, to: next)
            let own = HeaderRules.takeSignIn(from: next)
            // It came with the address, so it is that site's own.
            if let sign = own.authorization { headers = HeaderRules.setting("Authorization", sign, in: headers) }
            return go(to: own.url, keeping: next)
        }
        answer = response
        let isStart = response.statusCode == 200 || (response.statusCode == 206 && Self.span(response).map { $0.first == 0 } ?? false)
        if isStart, !isHead { held = Data() } else { sendHead() }
        completionHandler(.allow)
    }

    func came(_ dataTask: URLSessionTask, _ data: Data) {
        guard dataTask === task, !isClosed else { return }
        guard var start = held else { return pass(data) }
        start.append(data)
        held = start
        if kind == nil {
            guard let known = PlaylistRewriter.kind(of: start, ended: false) else { return }
            guard let known else { return release() }
            kind = known
            if let found, let answer, let span = Self.span(answer), span.last + 1 != span.whole || span.whole == nil {
                // Only a piece of a list came: ask again for all of it.
                guard !asksWhole else { return refuse(502, "Bad Gateway") }
                (asksWhole, held, kind, self.answer) = (true, nil, nil, nil)
                relay.markList(found)
                task?.cancel()
                return begin()
            }
        }
        if start.count > Self.longestList {
            refuse(502, "Bad Gateway")
        }
    }

    func completed(_ task: URLSessionTask, _ error: Error?) {
        guard task === self.task, !isClosed else { return }
        self.task = nil
        if let session { relay.giveBack(session, isFree: error == nil) }
        session = nil
        if error == nil, let start = held {
            if kind == nil { kind = PlaylistRewriter.kind(of: start, ended: true) ?? nil }
            if let kind { return sendList(start, kind) }
            release()
        }
        // Without an answer, or with half of one, the player sees the connection end, as it would at the site itself.
        // It then tries again by its own rules.
        end(whole: error == nil)
    }

    // MARK: To the player

    private func release() {
        guard let start = held else { return }
        held = nil
        sendHead()
        pass(start)
    }

    private func sendHead() {
        guard let answer else { return }
        var lines = ["HTTP/1.1 \(answer.statusCode) \(HTTPURLResponse.localizedString(forStatusCode: answer.statusCode))"]
        let isPacked = !["", "identity"].contains((answer.value(forHTTPHeaderField: "Content-Encoding") ?? "").lowercased())
        for name in ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified", "Retry-After"] {
            guard let value = answer.value(forHTTPHeaderField: name), !(isPacked && name == "Content-Length") else { continue }
            lines.append("\(name): \(value)")
        }
        let hasNoBody = isHead || answer.statusCode == 204 || answer.statusCode == 304
        if !hasNoBody, isPacked || answer.value(forHTTPHeaderField: "Content-Length") == nil {
            isChunked = true
            lines.append("Transfer-Encoding: chunked")
        }
        send(Self.head(lines))
    }

    private func sendList(_ data: Data, _ kind: PlaylistRewriter.Kind) {
        guard let found, let answer, let url else { return stop() }
        held = nil
        relay.markList(found)
        let text = Data(relay.rewrite(String(decoding: data, as: UTF8.self), kind, base: url, video: found.video).utf8)
        var body = text, status = "200 OK", more: [String] = []
        // Only a player that lost its connection halfway asks for the rest of a list.
        if let first = range.flatMap({ $0.hasPrefix("bytes=") && $0.hasSuffix("-") ? Int($0.dropFirst(6).dropLast()) : nil }), first > 0, first < text.count {
            (body, status) = (text.dropFirst(first), "206 Partial Content")
            more = ["Content-Range: bytes \(first)-\(text.count - 1)/\(text.count)"]
        }
        let type = answer.value(forHTTPHeaderField: "Content-Type") ?? (kind == .hls ? "application/vnd.apple.mpegurl" : "application/dash+xml")
        send(Self.head(["HTTP/1.1 \(status)", "Content-Type: \(type)", "Content-Length: \(body.count)"] + more))
        send(body)
        end(whole: true)
    }

    private func refuse(_ status: Int, _ reason: String) {
        drop()
        held = nil
        send(Self.head(["HTTP/1.1 \(status) \(reason)", "Content-Length: 0"]))
        end(whole: true)
    }

    private static func head(_ lines: [String]) -> Data { Data((lines + ["Connection: close", "", ""]).joined(separator: "\r\n").utf8) }

    private func pass(_ data: Data) {
        guard !data.isEmpty, !isHead else { return }
        send(isChunked ? Data("\(String(data.count, radix: 16))\r\n".utf8) + data + Data("\r\n".utf8) : data)
    }

    private func send(_ data: Data) {
        onTheWay += data.count
        connection.send(content: data, completion: .contentProcessed { [weak self] error in
            guard let self, !isClosed else { return }
            onTheWay -= data.count
            if error != nil { return stop() }
            if isOver {
                if onTheWay == 0 { finish() }
            } else if onTheWay < Self.most / 2 {
                gate.open()
            }
        })
        if onTheWay > Self.most { gate.close() }
    }

    private func end(whole: Bool) {
        isOver = true
        if whole, isChunked { return send(Data("0\r\n\r\n".utf8)) }
        if onTheWay == 0 { finish() }
    }

    private func finish() {
        connection.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { [weak self] _ in self?.stop() })
    }

    /// What a "Content-Range: bytes 0-99/100" says.
    private static func span(_ answer: HTTPURLResponse) -> (first: Int64, last: Int64, whole: Int64?)? {
        guard let text = answer.value(forHTTPHeaderField: "Content-Range"), text.lowercased().hasPrefix("bytes ") else { return nil }
        let parts = text.dropFirst(6).split(whereSeparator: { $0 == "-" || $0 == "/" })
        guard parts.count == 3, let first = Int64(parts[0]), let last = Int64(parts[1]) else { return nil }
        return (first, last, Int64(parts[2]))
    }
}
