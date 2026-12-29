import Network
import XCTest
@testable import Harbor

/// Made-up sites on this device: each writes down the headers it gets.
final class HeaderRelayTests: XCTestCase {
    private let sent = ["Authorization": "Bearer synthetic", "Cookie": "a=synthetic", "X-Plex-Token": "synthetic", "X-Emby-Token": "synthetic",
                        "x-api-token": "synthetic", "Referer": "http://film.test/watch?token=synthetic", "User-Agent": "Player/1"]
    private let secrets = ["authorization", "cookie", "x-plex-token", "x-emby-token", "x-api-token"]
    private var relay: HeaderRelay!
    private var first: MadeUpSite!, second: MadeUpSite!
    private var session: URLSession!

    override func setUp() async throws {
        relay = HeaderRelay()
        first = try MadeUpSite()
        second = try MadeUpSite()
        // Another name: on another port of the same home address it would be the same server.
        second.name = "localhost"
        let setup = URLSessionConfiguration.ephemeral
        setup.httpMaximumConnectionsPerHost = 40
        session = URLSession(configuration: setup)
    }

    override func tearDown() async throws {
        session.invalidateAndCancel()
        first.stop()
        second.stop()
    }

    private func open(_ path: String) throws -> HeaderRelay.Route {
        let route = relay.route(first.url(path), headers: sent)
        XCTAssertNotNil(route.door)
        XCTAssertEqual(route.url.host, "127.0.0.1")
        XCTAssertNotEqual(route.url.port.map(UInt16.init), first.port)
        XCTAssertEqual(route.headers, ["User-Agent": "Player/1"])
        return route
    }
    private func get(_ url: URL, range: String? = nil, method: String = "GET") async throws -> (Data, HTTPURLResponse) {
        var request = URLRequest(url: url)
        request.httpMethod = method
        if let range { request.setValue(range, forHTTPHeaderField: "Range") }
        let (data, response) = try await session.data(for: request)
        return (data, try XCTUnwrap(response as? HTTPURLResponse))
    }
    private func assertNothingPrivate(_ request: MadeUpSite.Request, _ line: UInt = #line) {
        for name in secrets { XCTAssertNil(request.headers[name], name, line: line) }
        XCTAssertFalse("\(request)".contains("synthetic"), "\(request)", line: line)
    }
    private func assertEverything(_ request: MadeUpSite.Request, _ line: UInt = #line) {
        for name in secrets { XCTAssertEqual(request.headers[name]?.contains("synthetic"), true, name, line: line) }
        XCTAssertEqual(request.headers["referer"], sent["Referer"], line: line)
        XCTAssertEqual(request.headers["user-agent"], "Player/1", line: line)
    }

    /// The same server at home on another of its ports, as when 8096 sends its visitors on to 8920.
    func testAServerAtHomeKeepsTheSignInOnItsOtherPort() async throws {
        let site = try MadeUpSite()
        defer { site.stop() }
        first.answer = { _ in .redirect(site.url("/film.mkv").absoluteString) }
        site.answer = { _ in .init(body: Data("film".utf8)) }
        let data = try await get(open("/start").url).0
        XCTAssertEqual(String(decoding: data, as: UTF8.self), "film")
        assertEverything(try XCTUnwrap(site.requests.last))
    }

    func testAnotherSiteGetsNoSignIn() async throws {
        for status in [301, 302, 303, 307, 308] {
            first.answer = { [second] _ in .redirect(second!.url("/film.mkv").absoluteString, status) }
            second.answer = { _ in .init(body: Data("film".utf8)) }
            let (data, response) = try await get(open("/start\(status)").url, range: "bytes=0-100")
            XCTAssertEqual(String(decoding: data, as: UTF8.self), "film")
            XCTAssertEqual(response.statusCode, 200)
            assertEverything(try XCTUnwrap(first.requests.last))
            let got = try XCTUnwrap(second.requests.last)
            assertNothingPrivate(got)
            XCTAssertEqual(got.headers["referer"], "http://film.test/")
            XCTAssertEqual(got.headers["user-agent"], "Player/1")
            XCTAssertEqual(got.headers["range"], "bytes=0-100")
        }
    }

    func testWhatWasLeftBehindDoesNotComeBack() async throws {
        first.answer = { [second] in $0.path == "/end.mkv" ? .init(body: Data("x".utf8)) : .redirect(second!.url("/two").absoluteString) }
        second.answer = { [first] in $0.path == "/two" ? .redirect("/three") : .redirect(first!.url("/end.mkv").absoluteString) }
        _ = try await get(open("/one").url)
        XCTAssertEqual(first.requests.map(\.path), ["/one", "/end.mkv"])
        XCTAssertEqual(second.requests.map(\.path), ["/two", "/three"])
        assertNothingPrivate(first.requests[1])
        second.requests.forEach { assertNothingPrivate($0) }
    }

    func testTheSameSiteKeepsEverything() async throws {
        first.answer = { $0.path == "/a/start" ? .redirect("../film.mkv") : .init(body: Data("x".utf8)) }
        _ = try await get(open("/a/start").url)
        XCTAssertEqual(first.requests.map(\.path), ["/a/start", "/film.mkv"])
        first.requests.forEach { assertEverything($0) }
    }

    func testARedirectWithASignInOfItsOwn() async throws {
        first.answer = { [second] _ in .redirect("http://webdav:p%40ss@localhost:\(second!.port)/content") }
        _ = try await get(open("/start").url)
        let got = try XCTUnwrap(second.requests.last)
        XCTAssertEqual(got.headers["authorization"], "Basic d2ViZGF2OnBAc3M=")
        XCTAssertNil(got.headers["cookie"])
    }

    func testLoopsAndOddRedirectsEnd() async throws {
        first.answer = { _ in .redirect("/start") }
        let looped = try await get(open("/start").url).1.statusCode
        XCTAssertEqual(looped, 502)
        XCTAssertEqual(first.requests.count, 11)
        first.answer = { _ in .redirect("ftp://127.0.0.1/film") }
        let odd = try await get(open("/other").url).1.statusCode
        XCTAssertEqual(odd, 502)
    }

    func testAListOnTwoSites() async throws {
        first.answer = { [first, second] in
            switch $0.path {
            case "/list": .redirect("/deep/list")
            case "/deep/list": .init(headers: ["Content-Type": "application/octet-stream"], body: Data("""
                #EXTM3U
                #EXT-X-KEY:METHOD=AES-128,URI="\(second!.url("/key").absoluteString)"
                #EXTINF:4,
                1.ts
                #EXTINF:4,
                \(second!.url("/2.ts").absoluteString)
                #EXTINF:4,
                \(first!.url("/3.ts").absoluteString)

                """.utf8))
            default: .init(body: Data($0.path.utf8))
            }
        }
        second.answer = { .init(body: Data($0.path.utf8)) }
        let route = try open("/list")
        let (data, response) = try await get(route.url, range: "bytes=0-")
        XCTAssertEqual(response.statusCode, 200)
        let text = String(decoding: data, as: UTF8.self)
        XCTAssertFalse(text.contains(":\(first.port)/") || text.contains(":\(second.port)/"), text)
        var paths: [String] = []
        for line in text.split(separator: "\n") {
            let address = line.hasPrefix("#") ? line.split(separator: "\"").first { $0.hasPrefix("http") } : line
            guard let address, let url = URL(string: String(address)) else { continue }
            paths.append(String(decoding: try await get(url).0, as: UTF8.self))
            XCTAssertEqual(url.pathExtension, paths.last == "/key" ? "" : "ts")
        }
        XCTAssertEqual(paths, ["/key", "/deep/1.ts", "/2.ts", "/3.ts"])
        XCTAssertEqual(first.requests.map(\.path), ["/list", "/deep/list", "/deep/1.ts", "/3.ts"])
        first.requests.forEach { assertEverything($0) }
        XCTAssertEqual(second.requests.count, 2)
        second.requests.forEach { assertNothingPrivate($0) }
        // Read again and again: the same pieces keep the same addresses.
        let again = try await get(route.url).0
        XCTAssertEqual(String(decoding: again, as: UTF8.self), text)
    }

    /// Players keep what a site sets while a list plays; some give their pieces to nobody else.
    func testCookiesASiteSets() async throws {
        let headers = ["X-Plex-Token": "synthetic"]
        first.answer = { [second] in
            switch $0.path {
            case "/list": .init(headers: ["Set-Cookie": "pass=one; Path=/; HttpOnly"], body: Data("#EXTM3U\n#EXTINF:6,\npiece.ts\n#EXTINF:6,\n\(second!.url("/far.ts"))\n".utf8))
            case "/again": .init(headers: ["Set-Cookie": "pass=two; Path=/"])
            default: .init()
            }
        }
        let route = relay.route(first.url("/list"), headers: headers)
        let list = String(decoding: try await get(route.url).0, as: UTF8.self)
        for line in list.split(separator: "\n") where !line.hasPrefix("#") { _ = try await get(XCTUnwrap(URL(string: String(line)))) }
        XCTAssertNil(first.requests[0].headers["cookie"])
        XCTAssertEqual(first.requests.last?.headers["cookie"], "pass=one")
        XCTAssertNil(second.requests.last?.headers["x-plex-token"])
        _ = try await get(route.local(first.url("/again")))
        _ = try await get(route.local(first.url("/piece.ts")))
        XCTAssertEqual(first.requests.last?.headers["cookie"], "pass=two")
        // Cookies go by name, not by port, so the other site needs another name here.
        _ = try await get(XCTUnwrap(route.door.flatMap { URL(string: $0.local("http://localhost:\(second.port)/named.ts")) }))
        XCTAssertNil(second.requests.last?.headers["cookie"])
        // Another video starts without them, and a cookie that came with the video goes first.
        _ = try await get(relay.route(first.url("/other"), headers: headers).url)
        XCTAssertNil(first.requests.last?.headers["cookie"])
        let own = relay.route(first.url("/again"), headers: ["Cookie": "mine=1"])
        for _ in 0 ..< 2 { _ = try await get(own.url) }
        XCTAssertEqual(first.requests.last?.headers["cookie"], "mine=1")
    }

    func testDash() async throws {
        first.answer = { [second] in
            $0.path == "/v/film.mpd" ? .init(body: Data("""
            <?xml version="1.0"?><MPD><Period><SegmentTemplate media="$Number$.m4s"/><SegmentTemplate media="\(second!.url("/s/").absoluteString)$Number$.m4s?a=1"/></Period></MPD>
            """.utf8)) : .init(body: Data($0.path.utf8))
        }
        second.answer = { .init(body: Data($0.path.utf8)) }
        let data = try await get(open("/v/film.mpd").url).0
        let text = String(decoding: data, as: UTF8.self)
        let base = try XCTUnwrap(text.components(separatedBy: "<BaseURL>").last?.components(separatedBy: "<").first)
        let near = try await get(XCTUnwrap(URL(string: base + "7.m4s"))).0
        XCTAssertEqual(String(decoding: near, as: UTF8.self), "/v/7.m4s")
        let far = try XCTUnwrap(text.components(separatedBy: "media=\"").last?.components(separatedBy: "\"").first)
        let other = try await get(XCTUnwrap(URL(string: far.replacingOccurrences(of: "$Number$", with: "8")))).0
        XCTAssertEqual(String(decoding: other, as: UTF8.self), "/s/8.m4s?a=1")
        assertEverything(try XCTUnwrap(first.requests.last))
        assertNothingPrivate(try XCTUnwrap(second.requests.last))
    }

    func testAnswersKeepTheirMeaning() async throws {
        for status in [204, 400, 401, 403, 404, 410, 416, 429, 500, 503] {
            first.answer = { _ in .init(status: status, headers: ["Retry-After": "7", "Content-Type": "text/plain"], body: status == 204 ? Data() : Data("why".utf8)) }
            let (data, response) = try await get(open("/x").url)
            XCTAssertEqual(response.statusCode, status)
            XCTAssertEqual(response.value(forHTTPHeaderField: "Retry-After"), "7")
            XCTAssertEqual(String(decoding: data, as: UTF8.self), status == 204 ? "" : "why")
        }
    }

    func testAPieceBeyondFourGigabytes() async throws {
        let whole: Int64 = 6 << 30, start: Int64 = 5 << 30
        first.answer = { _ in .init(status: 206, headers: ["Content-Range": "bytes \(start)-\(start + 9)/\(whole)", "Accept-Ranges": "bytes", "ETag": "\"e\""], body: Data("0123456789".utf8)) }
        let (data, response) = try await get(open("/film.mkv").url, range: "bytes=\(start)-\(start + 9)")
        XCTAssertEqual(first.requests.last?.headers["range"], "bytes=\(start)-\(start + 9)")
        XCTAssertEqual(first.requests.last?.headers["accept-encoding"], "identity")
        XCTAssertEqual(response.statusCode, 206)
        XCTAssertEqual(response.value(forHTTPHeaderField: "Content-Range"), "bytes \(start)-\(start + 9)/\(whole)")
        XCTAssertEqual(response.value(forHTTPHeaderField: "ETag"), "\"e\"")
        XCTAssertEqual(data.count, 10)
        let head = try await get(open("/film.mkv").url, method: "HEAD")
        XCTAssertEqual(head.0.count, 0)
        XCTAssertEqual(first.requests.last?.method, "HEAD")
    }

    /// A film of 6 GB made on the fly: the relay must not take more of it than the player does, and must stop when it leaves.
    func testAPlayerThatRestsAndLeaves() async throws {
        first.answer = { _ in .init(headers: ["Content-Length": "\(Int64(6) << 30)", "Content-Type": "video/x-matroska"], endless: true) }
        let route = try open("/film.mkv")
        let port = try XCTUnwrap(NWEndpoint.Port(rawValue: UInt16(try XCTUnwrap(route.url.port))))
        let player = NWConnection(host: "127.0.0.1", port: port, using: .tcp)
        player.start(queue: .global())
        player.send(content: Data("GET \(route.url.path) HTTP/1.1\r\n\r\n".utf8), completion: .idempotent)
        let start: String = await withCheckedContinuation { done in
            player.receive(minimumIncompleteLength: 200, maximumLength: 1000) { data, _, _, _ in done.resume(returning: String(decoding: data ?? Data(), as: UTF8.self)) }
        }
        XCTAssertTrue(start.contains("Content-Length: 6442450944\r\n"), start)
        try await Task.sleep(for: .seconds(1.5))
        let given = first.given
        try await Task.sleep(for: .seconds(1))
        XCTAssertEqual(first.given, given, "still taking")
        XCTAssertLessThan(given, 24 << 20)
        XCTAssertEqual(first.open, 1)
        player.cancel()
        for _ in 0 ..< 40 where first.open > 0 { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(first.open, 0)
    }

    /// The site writes as fast as it can. Each time the player rests the relay has to rest too: suspending a task did that
    /// only the first time, and gigabytes piled up in memory.
    func testAFastSiteIsHeldBackEveryTime() async throws {
        let site = try PlainSite()
        defer { site.stop() }
        let route = relay.route(site.url("/film.mkv"), headers: sent), player = try PlainPlayer(route.url)
        defer { player.stop() }
        for _ in 0 ..< 3 {
            player.read(20 << 20)
            XCTAssertEqual(player.taken % (20 << 20), 0)
            for _ in 0 ..< 3 {
                try await Task.sleep(for: .milliseconds(400))
                XCTAssertLessThan(site.given - player.taken, 48 << 20)
            }
        }
        player.stop()
        for _ in 0 ..< 40 where site.open > 0 { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(site.open, 0)
        withExtendedLifetime(route) {}
    }
    /// The next piece of a stream goes over the connection that is there.
    func testPiecesShareAConnection() async throws {
        let site = try PlainSite()
        defer { site.stop() }
        let route = relay.route(site.url("/1.ts"), headers: sent)
        for _ in 0 ..< 6 { let piece = try await get(route.url).0; XCTAssertEqual(piece.count, 5) }
        XCTAssertEqual(site.asked, 6)
        // On a busy computer the next piece can be asked for before the connection is free again.
        XCTAssertLessThan(site.connections, 6)
        withExtendedLifetime(route) {}
    }

    func testManyAtOnce() async throws {
        first.answer = { .init(body: Data($0.path.utf8), after: 0.3) }
        let route = try open("/0")
        let door = try XCTUnwrap(route.door), base = first.url("/")
        let began = Date()
        try await withThrowingTaskGroup(of: (Int, String).self) { group in
            for n in 1 ... 24 {
                let url = try XCTUnwrap(URL(string: door.local(base.absoluteString + "\(n)")))
                group.addTask { (n, String(decoding: try await self.get(url).0, as: UTF8.self)) }
            }
            for try await (n, text) in group { XCTAssertEqual(text, "/\(n)") }
        }
        XCTAssertLessThan(Date().timeIntervalSince(began), 3)
    }

    func testASiteThatIsGoneOrBreaksOff() async throws {
        first.answer = { _ in .init(headers: ["Content-Length": "100"], body: Data("half".utf8), breaks: true) }
        do { _ = try await get(open("/film.mkv").url); XCTFail("looks whole") } catch {}
        let gone = second.url("/film.mkv")
        second.stop()
        try await Task.sleep(for: .milliseconds(200))
        do { _ = try await get(relay.route(gone, headers: sent).url); XCTFail("answered") } catch {}
    }

    func testWhoMayAsk() async throws {
        first.answer = { _ in .init(body: Data("film".utf8)) }
        var route: HeaderRelay.Route? = try open("/film.mkv")
        let url = try XCTUnwrap(route).url
        let root = "http://127.0.0.1:\(try XCTUnwrap(url.port))"
        for path in ["/", "/film.mkv", "/00000000000000000000000000000000/0.mkv", url.path.replacingOccurrences(of: "/0.mkv", with: "/9.mkv"), url.deletingLastPathComponent().path] {
            let (data, response) = try await get(XCTUnwrap(URL(string: root + path)))
            XCTAssertEqual(response.statusCode, 404, path)
            XCTAssertEqual(data.count, 0)
        }
        let posted = try await get(url, method: "POST").1.statusCode
        XCTAssertEqual(posted, 405)
        XCTAssertEqual(first.requests.count, 0)
        XCTAssertGreaterThanOrEqual(url.pathComponents[1].count, 32)
        // A second player of the same video shares the door; it stays open until both are gone, and a little longer.
        var other: HeaderRelay.Route? = try open("/film.mkv")
        XCTAssertEqual(other?.url, url)
        route = nil
        let shared = try await get(url).1.statusCode
        XCTAssertEqual(shared, 200)
        other = nil
        _ = other
        try await Task.sleep(for: .seconds(11))
        do { _ = try await get(url); XCTFail("still open") } catch {}
    }

    func testWhichVideosUseIt() throws {
        let url = first.url("/film.mkv")
        for headers in [[:], ["User-Agent": "x"], ["user-agent": "x", "Accept": "*/*"]] {
            let route = relay.route(url, headers: headers)
            XCTAssertNil(route.door)
            XCTAssertEqual(route.url, url)
            XCTAssertEqual(route.headers, headers)
        }
        HeaderRelay.isOn = false
        defer { HeaderRelay.isOn = true }
        XCTAssertNil(relay.route(url, headers: sent).door)
        XCTAssertEqual(relay.route(url, headers: sent).headers, sent)
    }

    func testTheRealAddressComesBack() throws {
        let route = try open("/film.mkv?t=1")
        XCTAssertEqual(relay.real(route.url.absoluteString), first.url("/film.mkv?t=1").absoluteString)
        XCTAssertEqual(relay.real("https://a.test/x"), "https://a.test/x")
        XCTAssertEqual(relay.real("http://127.0.0.1:1/x"), "http://127.0.0.1:1/x")
        let door = try XCTUnwrap(route.door)
        XCTAssertTrue(door.keepsHeaders(for: first.url("/s.srt").absoluteString))
        XCTAssertFalse(door.keepsHeaders(for: second.url("/s.srt").absoluteString))
    }

    func testAfterSleep() async throws {
        first.answer = { _ in .init(body: Data("film".utf8)) }
        let route = try open("/film.mkv")
        let awake = await relay.revive()
        XCTAssertTrue(awake)
        relay.breakForTests()
        try await Task.sleep(for: .milliseconds(200))
        do { _ = try await get(route.url); XCTFail("answered") } catch {}
        let same = await relay.revive()
        XCTAssertTrue(same)
        let status = try await get(route.url).1.statusCode
        XCTAssertEqual(status, 200)
    }
}

/// A web server of a few lines.
final class MadeUpSite: @unchecked Sendable {
    struct Request { var method: String, path: String, headers: [String: String] }
    struct Answer {
        var status = 200
        var headers: [String: String] = [:]
        var body = Data()
        var after = 0.0
        /// Bytes without end, as fast as they are taken.
        var endless = false
        /// Hangs up although more was promised.
        var breaks = false
        static func redirect(_ place: String, _ status: Int = 302) -> Answer { Answer(status: status, headers: ["Location": place]) }
    }

    var answer: (Request) -> Answer = { _ in Answer() }
    private(set) var port: UInt16 = 0
    private let queue = DispatchQueue(label: "made.up.site")
    private let listener: NWListener
    private var heard: [Request] = [], taken = 0, connections = 0
    private var all: [NWConnection] = []

    var requests: [Request] { queue.sync { heard } }
    var given: Int { queue.sync { taken } }
    var open: Int { queue.sync { connections } }
    var name = "127.0.0.1"
    func url(_ path: String) -> URL { URL(string: "http://\(name):\(port)\(path)")! }
    func stop() { listener.cancel(); queue.sync { all.forEach { $0.cancel() } } }

    init() throws {
        let setup = NWParameters.tcp
        setup.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
        listener = try NWListener(using: setup)
        let ready = DispatchSemaphore(value: 0)
        listener.stateUpdateHandler = { if case .ready = $0 { ready.signal() } }
        listener.newConnectionHandler = { [weak self] in self?.serve($0) }
        listener.start(queue: DispatchQueue(label: "made.up.site.door"))
        _ = ready.wait(timeout: .now() + 5)
        port = listener.port?.rawValue ?? 0
    }

    private func serve(_ connection: NWConnection) {
        queue.async { [self] in
            connections += 1
            all.append(connection)
            connection.stateUpdateHandler = { [weak self] in if case .cancelled = $0 { self?.connections -= 1 } }
            connection.start(queue: queue)
            read(connection, Data())
        }
    }

    private func read(_ connection: NWConnection, _ before: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, isComplete, error in
            guard let self else { return }
            let all = before + (data ?? Data())
            if isComplete || error != nil { return connection.cancel() }
            guard let end = all.range(of: Data("\r\n\r\n".utf8)) else { return read(connection, all) }
            let lines = String(decoding: all[..<end.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
            let words = lines[0].split(separator: " ")
            var request = Request(method: String(words[0]), path: String(words[1]), headers: [:])
            for line in lines.dropFirst() {
                guard let colon = line.firstIndex(of: ":") else { continue }
                request.headers[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            }
            heard.append(request)
            let answer = answer(request)
            queue.asyncAfter(deadline: .now() + answer.after) { self.write(answer, to: connection, request) }
            read(connection, Data())
        }
    }

    private func write(_ answer: Answer, to connection: NWConnection, _ request: Request) {
        var head = "HTTP/1.1 \(answer.status) X\r\nConnection: close\r\n"
        for (name, value) in answer.headers { head += "\(name): \(value)\r\n" }
        if answer.headers["Content-Length"] == nil { head += "Content-Length: \(answer.body.count)\r\n" }
        let body = request.method == "HEAD" ? Data() : answer.body
        connection.send(content: Data((head + "\r\n").utf8) + body, completion: .contentProcessed { [weak self] error in
            guard error == nil else { return connection.cancel() }
            answer.endless ? self?.pour(connection) : connection.cancel()
        })
    }

    private func pour(_ connection: NWConnection) {
        let bytes = Data(count: 1 << 18)
        connection.send(content: bytes, completion: .contentProcessed { [weak self] error in
            guard let self, error == nil else { return connection.cancel() }
            taken += bytes.count
            pour(connection)
        })
    }
}

/// A site on plain sockets, which writes as fast as it is read: 6 GB for a film, five bytes for anything else.
private final class PlainSite: @unchecked Sendable {
    private let door: Int32, port: UInt16, lock = NSLock()
    private var counts = (given: 0, open: 0, asked: 0, connections: 0)
    var given: Int { lock.withLock { counts.given } }
    var open: Int { lock.withLock { counts.open } }
    var asked: Int { lock.withLock { counts.asked } }
    var connections: Int { lock.withLock { counts.connections } }

    init() throws {
        let door = socket(AF_INET, SOCK_STREAM, 0)
        var place = sockaddr_in.here(0), size = socklen_t(MemoryLayout<sockaddr_in>.size)
        let isUp = withUnsafeMutablePointer(to: &place) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(door, $0, size) == 0 && listen(door, 8) == 0 && getsockname(door, $0, &size) == 0 }
        }
        guard isUp else { throw POSIXError(.EADDRNOTAVAIL) }
        (self.door, port) = (door, UInt16(bigEndian: place.sin_port))
        Thread.detachNewThread { [self] in
            while case let one = accept(door, nil, nil), one >= 0 { Thread.detachNewThread { self.serve(one) } }
        }
    }
    func url(_ path: String) -> URL { URL(string: "http://127.0.0.1:\(port)\(path)")! }
    func stop() { shutdown(door, SHUT_RDWR); close(door) }

    private func serve(_ one: Int32) {
        one.staysQuiet()
        lock.withLock { counts.open += 1; counts.connections += 1 }
        var heard = [UInt8](repeating: 0, count: 65536)
        while case let count = recv(one, &heard, heard.count, 0), count > 0 {
            lock.withLock { counts.asked += 1 }
            let isFilm = String(decoding: heard[..<count], as: UTF8.self).hasPrefix("GET /film"), whole = isFilm ? 6 << 30 : 5
            guard one.write(Array("HTTP/1.1 200 OK\r\nContent-Type: video/x-matroska\r\nContent-Length: \(whole)\r\n\r\n".utf8)) > 0 else { break }
            let block = [UInt8](repeating: 7, count: 256 << 10)
            var left = whole
            while left > 0 {
                let sent = one.write(Array(block.prefix(left)))
                guard sent > 0 else { break }
                left -= sent
                lock.withLock { counts.given += sent }
            }
            if left > 0 { break }
        }
        close(one)
        lock.withLock { counts.open -= 1 }
    }
}

/// A player that takes only what it is told to.
private final class PlainPlayer {
    private let line = socket(AF_INET, SOCK_STREAM, 0)
    private var isOpen = true
    private(set) var taken = 0

    init(_ url: URL) throws {
        var place = sockaddr_in.here(UInt16(url.port ?? 0))
        line.staysQuiet()
        let isThere = withUnsafePointer(to: &place) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { [line] in connect(line, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) == 0 } }
        guard isThere, line.write(Array("GET \(url.path) HTTP/1.1\r\n\r\n".utf8)) > 0 else { throw POSIXError(.ECONNREFUSED) }
    }
    func read(_ more: Int) {
        var left = more, bytes = [UInt8](repeating: 0, count: 256 << 10)
        while left > 0, case let count = recv(line, &bytes, min(left, bytes.count), 0), count > 0 { (left, taken) = (left - count, taken + count) }
    }
    func stop() {
        if isOpen { close(line) }
        isOpen = false
    }
}

private extension sockaddr_in {
    static func here(_ port: UInt16) -> sockaddr_in {
        var place = sockaddr_in()
        (place.sin_family, place.sin_port, place.sin_addr.s_addr) = (sa_family_t(AF_INET), port.bigEndian, inet_addr("127.0.0.1"))
        return place
    }
}
private extension Int32 {
    func staysQuiet() { var on: Int32 = 1; setsockopt(self, SOL_SOCKET, SO_NOSIGPIPE, &on, 4) }
    func write(_ bytes: [UInt8]) -> Int { send(self, bytes, bytes.count, 0) }
}
