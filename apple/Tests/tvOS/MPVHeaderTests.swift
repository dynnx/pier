import UIKit
import XCTest
@testable import Harbor

/// The real player with made-up sites on this device: who gets the video's sign-in. The video has no sound.
@MainActor final class MPVHeaderTests: XCTestCase {
    private let headers = ["Authorization": "Bearer synthetic", "Cookie": "a=synthetic", "X-Plex-Token": "synthetic", "X-Unknown": "synthetic",
                           "Referer": "http://film.test/watch?token=synthetic", "User-Agent": "Player/1"]
    private var first: MadeUpSite!, second: MadeUpSite!
    private var engine: PlayerEngine?
    private var events: [String] = []

    override func setUp() async throws {
        first = try MadeUpSite()
        second = try MadeUpSite()
        second.name = "localhost"
    }

    override func tearDown() async throws {
        HeaderRelay.isOn = true
        engine?.videoLayer.removeFromSuperlayer()
        engine?.shutdown()
        engine = nil
        first.stop()
        second.stop()
    }

    private func isPrivate(_ request: MadeUpSite.Request) -> Bool { "\(request)".contains("synthetic") }
    private func holdsAll(_ request: MadeUpSite.Request) -> Bool { ["authorization", "cookie", "x-plex-token", "x-unknown"].allSatisfy { request.headers[$0]?.contains("synthetic") == true } }

    private func wait(_ what: String, _ line: UInt = #line, until done: () -> Bool) async throws {
        for _ in 0 ..< 300 where !done() { try await Task.sleep(nanoseconds: 100_000_000) }
        XCTAssertTrue(done(), "\(what); events: \(events)", line: line)
    }

    private func play(_ options: PlayerLoadOptions) async throws -> PlayerEngine {
        let engine = try XCTUnwrap(PlayerEngineFactory.make())
        self.engine = engine
        engine.onEvent = { [weak self] event in MainActor.assumeIsolated { self?.events.append("\(event)") } }
        engine.videoLayer.frame = CGRect(x: 0, y: 0, width: 320, height: 180)
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first }.first?.layer.addSublayer(engine.videoLayer)
        engine.start(PlayerEngineConfig())
        engine.load(options)
        try await wait("starts") { events.contains("playbackRestart") }
        XCTAssertEqual(engine.state.duration, 60, accuracy: 1)
        return engine
    }

    private func seek(_ engine: PlayerEngine, to seconds: Double, _ line: UInt = #line) async throws {
        events = []
        engine.seek(to: seconds, exact: true)
        try await wait("reaches \(seconds)", line) { events.contains("playbackRestart") && abs(engine.state.position - seconds) < 4 }
    }

    /// A subtitle from the film's site and one from another, asked for together.
    private func addSubtitles(_ engine: PlayerEngine) async throws {
        let own = first.url("/own.srt").absoluteString, far = second.url("/far.srt").absoluteString
        engine.addSubtitle(url: own, title: "Own", lang: "en", select: true)
        engine.addSubtitle(url: far, title: "Far", lang: "en", select: false)
        // The app finds a loaded subtitle by its real address.
        try await wait("both subtitles") { Set(engine.state.subtitleTracks.compactMap(\.externalFilename)) == [own, far] }
        XCTAssertTrue(first.requests.filter { $0.path == "/own.srt" }.allSatisfy(holdsAll))
        XCTAssertFalse(second.requests.filter { $0.path == "/far.srt" }.isEmpty)
    }

    private func serve(redirecting: Bool) {
        first.answer = { [second] in
            if $0.path == "/own.srt" { return .init(body: Self.subtitle) }
            return redirecting ? .redirect(second!.url("/film.mp4").absoluteString) : Self.film($0)
        }
        second.answer = { $0.path == "/far.srt" ? .init(body: Self.subtitle) : Self.film($0) }
    }

    func testAVideoThatIsSentToAnotherSite() async throws {
        serve(redirecting: true)
        let engine = try await play(PlayerLoadOptions(url: first.url("/start.mp4"), headers: headers))
        try await seek(engine, to: 40)
        try await addSubtitles(engine)
        // The system closes the door of a sleeping app.
        HeaderRelay.shared.breakForTests()
        var same: Bool?
        _ = HeaderRelay.shared.whenAwake { same = $0 }
        try await wait("awake") { same != nil }
        XCTAssertEqual(same, true)
        try await seek(engine, to: 10)
        XCTAssertTrue(first.requests.allSatisfy(holdsAll))
        XCTAssertFalse(second.requests.contains(where: isPrivate))
        XCTAssertTrue(second.requests.contains { $0.path == "/film.mp4" && $0.headers["user-agent"] == "Player/1" })
    }

    /// Without the relay, as a comparison: here the subtitle's own rule has to hold (MPVSubtitleTurns).
    func testASubtitleFromAnotherSite() async throws {
        HeaderRelay.isOn = false
        serve(redirecting: false)
        let engine = try await play(PlayerLoadOptions(url: first.url("/film.mp4"), headers: headers))
        try await addSubtitles(engine)
        try await seek(engine, to: 40)
        XCTAssertTrue(first.requests.allSatisfy(holdsAll))
        XCTAssertFalse(second.requests.contains(where: isPrivate))
    }

    /// Two files played as one, as with audiobooks and separate sound: the second lies on another site.
    func testPartsOnTwoSites() async throws {
        serve(redirecting: false)
        let engine = try XCTUnwrap(PlayerEngineFactory.make())
        self.engine = engine
        engine.onEvent = { [weak self] event in MainActor.assumeIsolated { self?.events.append("\(event)") } }
        engine.start(PlayerEngineConfig())
        var options = PlayerLoadOptions(url: first.url("/film.mp4"), headers: headers)
        options.audioURL = second.url("/sound.mp4")
        engine.load(options)
        try await wait("both are asked for") { !first.requests.isEmpty && !second.requests.isEmpty }
        XCTAssertTrue(first.requests.allSatisfy(holdsAll))
        XCTAssertFalse(second.requests.contains(where: isPrivate))
    }

    func testThePicturesOfTheSeekBar() async throws {
        serve(redirecting: true)
        let generator = PlayerSeekPreviewGenerator(url: first.url("/start.mp4"), headers: headers, duration: 60)
        defer { generator.invalidate() }
        var made = 0
        generator.onImage = { _ in made += 1 }
        generator.request(30)
        try await wait("a picture") { made > 0 }
        XCTAssertTrue(first.requests.allSatisfy(holdsAll))
        XCTAssertFalse(second.requests.isEmpty)
        XCTAssertFalse(second.requests.contains(where: isPrivate))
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
