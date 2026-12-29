import XCTest
@testable import Harbor

/// Answers requests from a closure, so nothing leaves the test.
final class StubProtocol: URLProtocol {
    enum Answer { case json(Int, String), redirect(String), never }
    nonisolated(unsafe) static var answer: (URLRequest) -> Answer = { _ in .json(404, "") }
    nonisolated(unsafe) private static var log: [URLRequest] = []
    private static let lock = NSLock()

    static var seen: [URLRequest] { lock.withLock { log } }
    static func session(_ answer: @escaping (URLRequest) -> Answer) -> URLSession {
        self.answer = answer
        lock.withLock { log = [] }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        return URLSession(configuration: config)
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        Self.lock.withLock { Self.log.append(request) }
        let url = request.url!
        switch Self.answer(request) {
        case .json(let status, let text):
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(text.utf8))
            client?.urlProtocolDidFinishLoading(self)
        case .redirect(let to):
            var next = request
            next.url = URL(string: to)!
            let answer = HTTPURLResponse(url: url, statusCode: 307, httpVersion: nil, headerFields: ["Location": to])!
            client?.urlProtocol(self, wasRedirectedTo: next, redirectResponse: answer)
            // When the app says no, the redirect itself is the answer.
            client?.urlProtocol(self, didReceive: answer, cacheStoragePolicy: .notAllowed)
            client?.urlProtocolDidFinishLoading(self)
        case .never: break
        }
    }
}

final class MediaServerClientTests: XCTestCase {
    private var real: URLSession!
    override func setUp() { real = MediaServerClient.session }
    override func tearDown() { MediaServerClient.session = real }

    private func target(_ to: String, _ origin: String) -> String? { MediaServerClient.redirect(to: URL(string: to)!, from: origin)?.absoluteString }

    func testARedirectStaysOnTheSameMachine() {
        XCTAssertNil(target("https://evil.example/Users", "https://home.example"))
        XCTAssertNil(target("https://home.example.evil.example/", "https://home.example"))
        XCTAssertNil(target("ftp://home.example/", "https://home.example"))
        XCTAssertEqual(target("https://HOME.example/jf/Users", "http://home.example"), "https://HOME.example/jf/Users", "up to https")
        XCTAssertEqual(target("http://home.example:8096/web", "http://home.example:8096"), "http://home.example:8096/web")
    }

    func testARedirectNeverGoesDownToHTTP() {
        XCTAssertEqual(target("http://home.example/jf/", "https://home.example"), "https://home.example/jf/", "a proxy that writes http links")
        XCTAssertEqual(target("http://home.example/jf/", "https://home.example:8443"), "https://home.example:8443/jf/")
        XCTAssertNil(target("http://home.example:8096/", "https://home.example"))
    }

    func testTheTokenIsNotSentToAnotherHost() async {
        MediaServerClient.session = StubProtocol.session { $0.url?.host == "home.example" ? .redirect("https://evil.example/take") : .json(200, "{}") }
        for provider in MediaServerProvider.allCases {
            let client = MediaServerClient(provider: provider, origin: "https://home.example", token: "SECRET")
            _ = try? await client.request("/x")
            _ = try? await client.picture("/p")
            _ = try? await client.authenticate(username: "me", password: "SECRET")
        }
        XCTAssertEqual(StubProtocol.seen.count, 9)
        XCTAssertEqual(Set(StubProtocol.seen.compactMap { $0.url?.host }), ["home.example"])
    }

    func testTheSignInSurvivesARedirectAtHome() async throws {
        MediaServerClient.session = StubProtocol.session { $0.url?.path == "/x" ? .redirect("https://home.example/jf/x") : .json(200, #"{"ok":1}"#) }
        let json = try await MediaServerClient(provider: .jellyfin, origin: "https://home.example", token: "T").request("/x") as? [String: Any]
        XCTAssertNotNil(json?["ok"])
        XCTAssertTrue(StubProtocol.seen.last?.value(forHTTPHeaderField: "Authorization")?.contains("Token=\"T\"") == true)
    }

    func testLeavingIsACancellation() async {
        MediaServerClient.session = StubProtocol.session { _ in .never }
        let asking = Task { try await MediaServerClient(provider: .jellyfin, origin: "https://home.example").request("/x") }
        try? await Task.sleep(for: .milliseconds(100))
        asking.cancel()
        do { _ = try await asking.value; XCTFail("it answered") } catch { XCTAssertTrue(error is CancellationError, "\(error)") }
    }

    private static let signedIn = #"{"AccessToken":"T","User":{"Id":"u","Name":"Me"}}"#
    private func signIn(_ address: String) async throws -> String {
        try await MediaServerClient.signIn(provider: .jellyfin, address: address, username: "me", secret: "pw").origin
    }

    func testSomethingElseSayingNoDoesNotEndTheSearch() async throws {
        // A router's page answers on 443, the server is on 8096.
        MediaServerClient.session = StubProtocol.session { $0.url?.port == 8096 && $0.url?.scheme == "http" ? .json(200, Self.signedIn) : .json(401, "<html>") }
        let found = try await signIn("home.example")
        XCTAssertEqual(found, "http://home.example:8096")
    }

    func testAWrongPasswordIsTriedOnce() async {
        MediaServerClient.session = StubProtocol.session { $0.url?.path == "/System/Info/Public" ? .json(200, #"{"Id":"a","Version":"10.10"}"#) : .json(401, "") }
        do { _ = try await signIn("home.example"); XCTFail("signed in") } catch MediaServerError.unauthorized {} catch { XCTFail("\(error)") }
        XCTAssertEqual(StubProtocol.seen.filter { $0.httpMethod == "POST" }.count, 1)
    }

    func testANoIsToldInPreferenceToASilentPort() async {
        MediaServerClient.session = StubProtocol.session { $0.url?.port == nil && $0.url?.scheme == "https" ? .json(401, "") : .json(502, "") }
        do { _ = try await signIn("home.example"); XCTFail("signed in") } catch MediaServerError.unauthorized {} catch { XCTFail("\(error)") }
    }

    /// A child gets nothing from a media server whose rating is unknown or too old (BUG 581).
    @MainActor
    func testAChildGetsOnlyWhatIsKnownToSuitTheirAge() async throws {
        let store = ProfileStore.shared, before = store.activeID
        let kid = store.add(Profile(id: "", name: "Kid", kid: KidSettings()))
        store.switchTo(kid.id, parent: true)
        let settings = AppSettings.shared, key = settings.tmdbKey
        settings.tmdbKey = "k"
        TMDB.pretend = { path in
            if path.hasPrefix("/find/") { return ["movie_results": [["id": Int(path.filter(\.isNumber)) ?? 0]]] }
            let rating = ["/movie/901/release_dates": "PG", "/movie/902/release_dates": "R", "/movie/903/release_dates": "NR"][path] ?? ""
            return ["results": [["iso_3166_1": "US", "release_dates": [["certification": rating]]]]]
        }
        defer {
            TMDB.pretend = nil; settings.tmdbKey = key
            store.switchTo(before, parent: true); store.delete(kid.id)
        }
        // No such server here, so what is let through ends at its sign-in.
        func refused(_ imdb: String?) async -> Bool {
            let film = MediaServerItem(id: "made-up", connectionId: "none", kind: .movie, title: "Made up", imdbId: imdb)
            do { _ = try await MediaServerStore.shared.playbackRequest(for: film); return false } catch MediaServerError.notForChildren { return true } catch { return false }
        }
        for (imdb, expected) in ["tt901": false, "tt902": true, "tt903": true, nil: true] as [String?: Bool] {
            let answer = await refused(imdb)
            XCTAssertEqual(answer, expected, imdb ?? "no number")
        }
        store.switchTo(before, parent: true)
        let grownUp = await refused("tt902")
        XCTAssertFalse(grownUp)
    }
}
