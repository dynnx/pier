import UIKit
import XCTest
@testable import Harbor

/// The iPhone's player, seek pictures and downloads with made-up sites on this device: who gets a video's sign-in (BUG 43).
/// The video has no sound.
@MainActor final class SignInPathTests: XCTestCase {
    private let headers = ["Authorization": "Bearer synthetic", "Cookie": "a=synthetic", "X-Plex-Token": "synthetic", "X-Unknown": "synthetic",
                           "Referer": "http://film.test/watch?token=synthetic", "User-Agent": "Player/1"]
    private var first: MadeUpSite!, second: MadeUpSite!
    private var player: PlayerViewModel?

    override func setUp() async throws {
        first = try MadeUpSite()
        second = try MadeUpSite()
        // Another name: on another port of the same home address it would be the same server.
        second.name = "localhost"
    }

    override func tearDown() async throws {
        player?.engine?.layer.removeFromSuperlayer()
        player?.close()
        player = nil
        first.stop()
        second.stop()
    }

    private func isPrivate(_ request: MadeUpSite.Request) -> Bool { "\(request)".contains("synthetic") }
    private func holdsAll(_ request: MadeUpSite.Request) -> Bool { ["authorization", "cookie", "x-plex-token", "x-unknown"].allSatisfy { request.headers[$0]?.contains("synthetic") == true } }

    private func wait(_ what: String, _ line: UInt = #line, until done: () -> Bool) async throws {
        for _ in 0 ..< 300 where !done() { try await Task.sleep(nanoseconds: 100_000_000) }
        XCTAssertTrue(done(), "\(what); \(player.map { "\($0.phase) at \($0.position)" } ?? "")", line: line)
    }

    private func serve(redirecting: Bool) {
        first.answer = { [second] in
            if $0.path == "/own.srt" { return .init(body: Self.subtitle) }
            return redirecting ? .redirect(second!.url("/film.mp4").absoluteString) : Self.film($0)
        }
        second.answer = { $0.path == "/far.srt" ? .init(body: Self.subtitle) : Self.film($0) }
    }

    private func play(_ path: String) async throws -> PlayerViewModel {
        let vm = PlayerViewModel(request: PlaybackRequest(url: first.url(path), headers: headers, title: "Test film"))
        player = vm
        vm.start()
        try await wait("an engine") { vm.engine != nil }
        let layer = try XCTUnwrap(vm.engine?.layer)
        layer.frame = CGRect(x: 0, y: 0, width: 320, height: 180)
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first }.first?.layer.addSublayer(layer)
        try await wait("plays") { vm.isReady && vm.duration > 50 }
        return vm
    }

    private func assertKept(_ line: UInt = #line) {
        XCTAssertTrue(first.requests.allSatisfy(holdsAll), line: line)
        XCTAssertFalse(second.requests.isEmpty, line: line)
        XCTAssertFalse(second.requests.contains(where: isPrivate), line: line)
    }

    // MARK: Multiview

    /// Paused by hand, a channel in Multiview stays quiet when the app comes back; Play goes on with what is live.
    func testAPausedChannelStaysPausedWhenTheAppComesBack() async throws {
        serve(redirecting: false)
        let tile = MultiviewTile(channel: LiveChannel(id: "test::1", playlistID: "test", name: "Harbor 1", url: first.url("/film.mp4").absoluteString))
        tile.start(focused: false)
        defer { tile.layer?.removeFromSuperlayer(); tile.stop() }
        let layer = try XCTUnwrap(tile.layer)
        layer.frame = CGRect(x: 0, y: 0, width: 320, height: 180)
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first }.first?.layer.addSublayer(layer)
        try await wait("plays") { tile.phase == .playing && tile.position > 0 }
        tile.setPaused(true)
        tile.suspend()
        try await Task.sleep(for: .milliseconds(400))
        tile.resume()
        try await Task.sleep(for: .seconds(3))
        XCTAssertTrue(tile.isPaused); XCTAssertEqual(tile.phase, .playing)
        tile.setPaused(false)
        XCTAssertFalse(tile.isPaused); XCTAssertEqual(tile.phase, .loading)
        try await wait("plays again") { tile.phase == .playing && tile.position > 0 }
        tile.suspend(); tile.resume()
        try await wait("one that wasn't paused goes on by itself") { tile.phase == .playing }
    }

    // MARK: Playing

    func testAVideoThatIsSentToAnotherSite() async throws {
        serve(redirecting: true)
        let vm = try await play("/start.mp4")
        XCTAssertEqual(vm.currentURL, first.url("/start.mp4"), "the app keeps the real address")
        vm.engine?.seek(to: 40)
        try await wait("reaches 40") { abs(vm.position - 40) < 4 }
        assertKept()
    }

    func testSubtitlesOfTheOwnSiteAndOfAnother() async throws {
        serve(redirecting: false)
        let vm = try await play("/film.mp4")
        let own = first.url("/own.srt").absoluteString, far = second.url("/far.srt").absoluteString
        vm.engine?.addSubtitle(url: own, title: "Own", lang: "en")
        vm.engine?.addSubtitle(url: far, title: "Far", lang: "en", select: false)
        // The app finds a loaded subtitle by its real address.
        try await wait("both subtitles") { Set(vm.subtitleTracks.compactMap(\.externalFilename)) == [own, far] }
        assertKept()
    }

    func testAfterSleep() async throws {
        serve(redirecting: true)
        let vm = try await play("/start.mp4")
        vm.engine?.seek(to: 20)
        try await wait("reaches 20") { abs(vm.position - 20) < 4 }
        vm.pause()
        try await wait("paused") { vm.isPaused }
        // Asleep, the system closes the relay's door.
        vm.enteredBackground()
        HeaderRelay.shared.breakForTests()
        vm.enteringForeground()
        try await wait("awake") { vm.waking == nil }
        vm.engine?.seek(to: 45)
        try await wait("reaches 45") { abs(vm.position - 45) < 4 }

        // Played from the lock screen: the video breaks off before the app comes to the front.
        vm.enteredBackground()
        HeaderRelay.shared.breakForTests()
        vm.lastWake = .distantPast
        // In the background only the sound is opened, and this film has none.
        vm.engine?.setVideoEnabled(true)
        vm.loadFailed("loading failed")
        XCTAssertFalse(vm.hasFailed)
        try await wait("open again") { vm.waking == nil && vm.isReady && abs(vm.position - 45) < 6 }
        // The same again right away is a real failure.
        vm.loadFailed("loading failed")
        XCTAssertTrue(vm.hasFailed)
        vm.enteringForeground()
        assertKept()
    }

    func testThePicturesOfTheSeekBar() async throws {
        serve(redirecting: true)
        let generator = SeekPreviewGenerator(url: first.url("/start.mp4"), headers: headers, duration: 60)
        defer { generator.invalidate() }
        var made = 0
        generator.onImage = { _ in made += 1 }
        generator.request(30)
        try await wait("a picture") { made > 0 }
        assertKept()
    }

    func testWithoutASignInTheRelayIsLeftOut() async throws {
        serve(redirecting: false)
        XCTAssertNil(HeaderRelay.shared.route(first.url("/film.mp4"), headers: ["User-Agent": "Player/1"]).door)
    }

    // MARK: The last address

    func testTheLastAddress() async throws {
        serve(redirecting: true)
        var last = try await LastAddress.find(first.url("/start.mp4"), headers: headers)
        XCTAssertEqual(last.url, second.url("/film.mp4"))
        XCTAssertTrue(last.leftSignIn)
        XCTAssertEqual(last.headers, ["User-Agent": "Player/1", "Referer": "http://film.test/"])
        assertKept()

        first.answer = { [first] in $0.path == "/start.mp4" ? .redirect(first!.url("/film.mp4").absoluteString) : Self.film($0) }
        last = try await LastAddress.find(first.url("/start.mp4"), headers: headers)
        XCTAssertEqual(last.url, first.url("/film.mp4"))
        XCTAssertFalse(last.leftSignIn)
        XCTAssertEqual(last.headers, headers)
    }

    /// Out and back to the first site: what was left behind does not come back.
    func testTheWayBack() async throws {
        first.answer = { [second] in $0.path == "/start.mp4" ? .redirect(second!.url("/on").absoluteString) : Self.film($0) }
        second.answer = { [first] _ in .redirect(first!.url("/film.mp4").absoluteString) }
        let last = try await LastAddress.find(first.url("/start.mp4"), headers: headers)
        XCTAssertEqual(last.url, first.url("/film.mp4"))
        XCTAssertTrue(last.leftSignIn)
        XCTAssertNil(last.headers["Authorization"])
        XCTAssertFalse(first.requests.filter { $0.path == "/film.mp4" }.contains(where: isPrivate))
    }

    /// AirPlay: what stays on its own site is handed over as it always was.
    func testATVGetsAVideoOfItsOwnSiteWithEverything() async throws {
        first.answer = { $0.headers["authorization"] == nil ? .init(status: 401) : Self.film($0) }
        var given = await TVAddress.find(first.url("/film.mp4"), headers: headers)
        XCTAssertEqual(given?.url, first.url("/film.mp4"))
        XCTAssertEqual(given?.headers, headers)

        let answer = Self.lists(pieces: "/")
        first.answer = { $0.headers["authorization"] == nil ? .init(status: 401) : answer($0) }
        given = await TVAddress.find(first.url("/all.m3u8"), headers: headers)
        XCTAssertEqual(given?.url, first.url("/all.m3u8"))
        XCTAssertEqual(given?.headers, headers)

        // A list anybody may have goes without: then nothing can be given away.
        first.answer = answer
        given = await TVAddress.find(first.url("/all.m3u8"), headers: headers)
        XCTAssertEqual(given?.url, first.url("/all.m3u8"))
        XCTAssertEqual(given?.headers, ["User-Agent": "Player/1", "Referer": "http://film.test/"])
    }

    /// BUG 509: only the first three pieces were asked where they lead.
    func testATVGetsNoSignInWhenALaterPieceLeadsElsewhere() async throws {
        for last in [60, 4] {
            let answer = Self.lists(pieces: "/", count: 60)
            first.answer = { [second] in
                $0.headers["authorization"] == nil ? .init(status: 401) : $0.path == "/\(last).ts" ? .redirect(second!.url("/far.ts").absoluteString) : answer($0)
            }
            second.answer = { _ in .init(body: Data("piece".utf8)) }
            let given = await TVAddress.find(first.url("/all.m3u8"), headers: headers)
            XCTAssertNil(given, "piece \(last)")
        }
        XCTAssertFalse(second.requests.contains(where: isPrivate))

        // The same list, all of it at home.
        let answer = Self.lists(pieces: "/", count: 60)
        first.answer = { $0.headers["authorization"] == nil ? .init(status: 401) : answer($0) }
        let given = await TVAddress.find(first.url("/all.m3u8"), headers: headers)
        XCTAssertEqual(given?.headers, headers)
        // One that says less without the sign-in, as a site that shows a trailer to strangers.
        let short = Self.lists(pieces: "/", count: 2)
        first.answer = { $0.headers["authorization"] == nil ? short($0) : answer($0) }
        let whole = await TVAddress.find(first.url("/all.m3u8"), headers: headers)
        XCTAssertEqual(whole?.headers, headers)
    }

    /// BUG 509, on: only the first 40 lists were read, so a later one could take the sign-in along.
    func testATVGetsNoSignInWhenALaterListLeadsElsewhere() async throws {
        for lists in [40, 42] {
            let answer = Self.lists(pieces: "/", lists: lists)
            first.answer = { [second] in
                $0.headers["authorization"] == nil ? .init(status: 401) : $0.path == "/low\(lists).m3u8" ? .redirect(second!.url("/far.m3u8").absoluteString) : answer($0)
            }
            second.answer = answer
            let given = await TVAddress.find(first.url("/all.m3u8"), headers: headers)
            XCTAssertNil(given, "list \(lists)")
        }
        XCTAssertFalse(second.requests.contains(where: isPrivate))
        // Forty of its own are fine.
        let answer = Self.lists(pieces: "/", lists: 40)
        first.answer = { $0.headers["authorization"] == nil ? .init(status: 401) : answer($0) }
        let given = await TVAddress.find(first.url("/all.m3u8"), headers: headers)
        XCTAssertEqual(given?.headers, headers)
    }

    /// 80 minutes in five qualities, on a site that takes its time: it was refused after 25 seconds.
    func testATVGetsALongFilmFromASlowSite() async throws {
        let answer = Self.lists(pieces: "/", count: 800, lists: 5)
        first.answer = {
            var given = $0.headers["authorization"] == nil ? .init(status: 401) : answer($0)
            given.after = 0.08
            return given
        }
        let given = await TVAddress.find(first.url("/all.m3u8"), headers: headers)
        XCTAssertEqual(given?.headers, headers)
    }

    /// Strangers get the list and its start, and a busy site says so now and then.
    func testATVGetsTheSignInWhenAStrangerWouldGetOnlyTheStart() async throws {
        let answer = Self.lists(pieces: "/", count: 60)
        for wall in [4 ... 4, 4 ... 60] {
            first.answer = { request in
                let piece = Int(request.path.dropFirst().prefix { $0.isNumber }) ?? 0
                return request.headers["authorization"] == nil && wall.contains(piece) ? .init(status: 403) : answer(request)
            }
            let given = await TVAddress.find(first.url("/all.m3u8"), headers: headers)
            XCTAssertEqual(given?.headers, headers, "\(wall)")
        }
        var refused = 0
        first.answer = { request in
            if request.path.hasSuffix("50.ts"), request.headers["authorization"] != nil, refused < 2 { refused += 1; return .init(status: 429) }
            return request.headers["authorization"] == nil ? .init(status: 401) : answer(request)
        }
        let given = await TVAddress.find(first.url("/all.m3u8"), headers: headers)
        XCTAssertEqual(given?.headers, headers)
        XCTAssertEqual(refused, 2)
    }

    func testATVGetsTheLastAddressWithoutTheSignIn() async throws {
        first.answer = { [second] in $0.headers["authorization"] == nil ? .init(status: 401) : .redirect(second!.url("/film.mp4").absoluteString) }
        second.answer = { Self.film($0) }
        let given = await TVAddress.find(first.url("/start.mp4"), headers: headers)
        XCTAssertEqual(given?.url, second.url("/film.mp4"))
        XCTAssertEqual(given?.headers, ["User-Agent": "Player/1", "Referer": "http://film.test/"])
        XCTAssertFalse(second.requests.contains(where: isPrivate))
    }

    /// A list that only wants a Referer, with its pieces on another site: the name of the site is enough.
    func testATVGetsAListWithTheNameOfItsSite() async throws {
        let answer = Self.lists(pieces: second.url("/").absoluteString)
        first.answer = { $0.headers["referer"]?.hasPrefix("http://film.test/") == true ? answer($0) : .init(status: 403) }
        second.answer = { $0.headers["referer"]?.hasPrefix("http://film.test/") == true ? .init(body: Data("piece".utf8)) : .init(status: 403) }
        let given = await TVAddress.find(first.url("/all.m3u8"), headers: ["Referer": "http://film.test/watch?token=synthetic"])
        XCTAssertEqual(given?.url, first.url("/all.m3u8"))
        XCTAssertEqual(given?.headers, ["Referer": "http://film.test/"])
        XCTAssertFalse(second.requests.isEmpty)
        XCTAssertFalse(second.requests.contains(where: isPrivate))
    }

    /// The last resort: the list needs the sign-in and its pieces lie elsewhere.
    func testATVGetsNothingThatWouldGiveTheSignInAway() async throws {
        let answer = Self.lists(pieces: second.url("/").absoluteString)
        first.answer = { $0.headers["authorization"] == nil ? .init(status: 401) : answer($0) }
        second.answer = { _ in .init(body: Data("piece".utf8)) }
        let given = await TVAddress.find(first.url("/all.m3u8"), headers: headers)
        XCTAssertNil(given)
        XCTAssertFalse(second.requests.contains(where: isPrivate))
    }

    nonisolated private static func lists(pieces: String, count: Int = 2, lists: Int = 1) -> (MadeUpSite.Request) -> MadeUpSite.Answer {
        let kind = ["Content-Type": "application/vnd.apple.mpegurl"]
        func name(_ list: Int) -> String { list == 1 ? "low" : "low\(list)" }
        let all = "#EXTM3U\n" + (1 ... lists).map { "#EXT-X-STREAM-INF:BANDWIDTH=\($0)000\n\(name($0)).m3u8\n" }.joined()
        let each = Dictionary(uniqueKeysWithValues: (1 ... lists).map { list in
            ("/\(name(list)).m3u8", "#EXTM3U\n#EXT-X-TARGETDURATION:4\n" + (1 ... count).map { "#EXTINF:4,\n\(pieces)\(list == 1 ? "" : "\(list)-")\($0).ts\n" }.joined() + "#EXT-X-ENDLIST\n")
        })
        return { request in
            switch request.path {
            case "/all.m3u8": .init(headers: kind, body: Data(all.utf8))
            case let path where each[path] != nil: .init(headers: kind, body: Data(each[path]!.utf8))
            default: .init(body: Data("piece".utf8))
            }
        }
    }

    // MARK: Downloads

    private func download(_ path: String) async throws -> DownloadItem {
        let stream = try JSONDecoder().decode(AddonStream.self, from: JSONSerialization.data(withJSONObject: [
            "url": first.url(path).absoluteString, "behaviorHints": ["proxyHeaders": ["request": headers]]] as [String: Any]))
        let store = DownloadStore.shared
        let item = try await store.enqueue(meta: MetaItem(id: "tt9\(Int.random(in: 10_000_000 ... 99_999_999))", type: "movie", name: "Test film"), video: nil, stream: stream)
        for _ in 0 ..< 600 where store.items.first(where: { $0.id == item.id })?.state == .downloading { try await Task.sleep(nanoseconds: 100_000_000) }
        let done = try XCTUnwrap(store.items.first { $0.id == item.id })
        store.delete(item.id)
        return done
    }

    func testADownloadThatIsSentToAnotherSite() async throws {
        serve(redirecting: true)
        let done = try await download("/start.mp4")
        XCTAssertEqual(done.state, .completed, done.error ?? "")
        XCTAssertEqual(done.bytesReceived, Int64(Self.video.count))
        assertKept()
    }

    func testADownloadThatStaysOnItsSite() async throws {
        first.answer = { [first] in
            if $0.headers["authorization"] == nil { return .init(status: 401) }
            return $0.path == "/start.mp4" ? .redirect(first!.url("/film.mp4").absoluteString) : Self.film($0)
        }
        let done = try await download("/start.mp4")
        XCTAssertEqual(done.state, .completed, done.error ?? "")
        XCTAssertTrue(first.requests.allSatisfy(holdsAll))
    }

    nonisolated private static let subtitle = Data("1\n00:00:01,000 --> 00:00:50,000\nHello\n".utf8)

    nonisolated private static func film(_ request: MadeUpSite.Request) -> MadeUpSite.Answer {
        guard let range = request.headers["range"]?.dropFirst("bytes=".count).split(separator: "-", omittingEmptySubsequences: false), let start = Int(range[0]) else {
            return .init(headers: ["Accept-Ranges": "bytes"], body: video)
        }
        guard start < video.count else { return .init(status: 416, headers: ["Content-Range": "bytes */\(video.count)"]) }
        let end = min(range.count > 1 ? Int(range[1]) ?? .max : .max, video.count - 1)
        return .init(status: 206, headers: ["Accept-Ranges": "bytes", "Content-Range": "bytes \(start)-\(end)/\(video.count)"], body: video.subdata(in: start ..< end + 1))
    }

    /// A minute of grey, 64 by 64, one picture a second, packed.
    nonisolated private static let video: Data = {
        let packed = Data(base64Encoded: """
        7VZPaB1FGJ+XJm3ViCmNUNugk1qUYrPZ3fenaehCQojmYMGLxYOwnZ2Zl13f/pnMzHt5L3iIB8GT9aIHhXoQPIgKglAQlAY85OBRaBs86EWrh6p4sAft85t9eclLrK2BiFhc9tv55pvf
        9/3m+2Z2dhFCuKpbIlJZglAfMi2ISxrUSUTJQQjtr0rOEdr3QsKIBsyHewfa7fe+mv3+02+vzl1848QVfPXR6z823UoJj2GaSY6dShnLouu6OCiWK3aZwMCcBYDxM8/MPjVWwtNnZwDJ
        OIWBmUy0Yl7V2LXt4phru2UwhlqLyfHxxcVFqxExnsUktTI5P25YrFAnMWAyoaMsVZOYkoBQz8GSVz2nghkP4ozWPGdyrAg3JimJW4p7drM4aTedYhEn3KsnIVb1ADTHxkK1wB2evmSe
        a9n2pG2dtHESNTnz86jg4kuSznPPLWEayiwhvvHFWvI4jpTn4onmBKMaTHQh8WyYBWFLWQoOzgnHwVWitC9ULRIG0QmwIPysWlVce1ASHUrwMIHiLKuREDp+1+ZgFUeUbxpsnMqcg0YJ
        0WYeUaq5jAmAwB7EdUlaPs0SQTT0KZRJSxKlEAKAkhhMVZKEK6+EA1+0QI8gddAJI0LnWhARw8QiySGvIl7k0XyoAyDLBE/9+UzAaMcowKHGWxDbK68rfhKlZuKUp5zWtVeycU5t6im5
        CsFXUn8jV/CT1KOyipMAampSgo7nFi0bL5hEPNuqgCpM2LwlTa9yChSluYAsIgELBBvCcyygIguw/I7l2mgZdvBR/spLaOCXt2/++uXFLz64/sS5T84vHV9dffjrldcPP7565PLH8Qqg
        7p9+854jQ/6p9s21d9+ZAsN90xeGXsWfqTZyR023cOHQGTOOXLzeXXst7452OJaXCy9+twOO6Z1w4F3JA2/lGN2VPHbE8ffyuHSHWu1GHrvCsdM8/oF9dWln++pfyAPfJe/H7uRxR469
        B5Msa4A5ThohQ1uuPdcQ+uEcKiBzb16Frajt/Sl026sPoQE4dUkN9Od1Lefc8+dowItuz3NL3qmNCRzjTCtoR3is9KaHibu87tu/lrCIgIITtj13CPIAQs9+nnfGQhbL7oj5R+hFnjX/
        DHMkZTE3mP6X4atRBWW4keRBe6d5jHXGRhh8mXrSGKzLGHf0/lmlgxj0FaUV68F8ZH6T/qIUZr5TaA7auS5i8GnA4zgKzG/MrRbiULsNz5OAmikwdG/7G/TQPLTvNw4MvVUYMouSP/DP
        R597soD2hddmzh8ctX+/ccM4DwmixPpEjAzDknar/FuXQOl8BboTPt1dI0isax9cH9trNqaJC/IgyGGQR0zBQI6DWCBFkAmA/0Q3457u+C93OApTaEt/g3ub/X/cfwk3AvuF9uyjwua6
        F/phbKlnU4O97wq0B1D+/m7IY3exbVhpmvXUxwbx6kybk62c8Lw112jvKQYnnyRCxL0nwv4Ijso/AA==
        """, options: .ignoreUnknownCharacters)!
        return try! (packed as NSData).decompressed(using: .zlib) as Data
    }()
}
