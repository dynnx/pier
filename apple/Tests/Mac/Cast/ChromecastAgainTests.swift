import Network
import XCTest

extension Error { var plainWords: String { localizedDescription } }

/// BUG 513: the app's own Chromecast code against `tv.py`. A connection that breaks is not the end of the film.
@MainActor
final class ChromecastAgainTests: XCTestCase {
    private let film = URL(string: "http://film.invalid/film.mp4")!
    private var tv: Process!, tell: FileHandle!, said = Said()
    private var store: CastStore { .shared }
    private final class Said: @unchecked Sendable {
        private let lock = NSLock(), text = NSMutableString()
        func add(_ s: String) { lock.withLock { text.append(s) } }
        var all: String { lock.withLock { text as String } }
    }

    private func start() async throws -> CastDevice {
        tv = Process()
        let here = ProcessInfo.processInfo.environment, input = Pipe(), output = Pipe()
        tv.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        tv.arguments = [here["TV"]!, here["CERT"]!, here["CERTKEY"]!]
        tv.standardInput = input; tv.standardOutput = output
        tell = input.fileHandleForWriting
        said = Said()
        output.fileHandleForReading.readabilityHandler = { [said] in said.add(String(decoding: $0.availableData, as: UTF8.self)) }
        try tv.run()
        let isUp = await until { self.said.all.contains("port") }
        XCTAssertTrue(isUp)
        let port = try XCTUnwrap(said.all.split(separator: "\n").first?.split(separator: " ").last.flatMap { UInt16($0) })
        return CastDevice(id: "cc-1", name: "Living room", kind: .chromecast, endpoint: .hostPort(host: "127.0.0.1", port: .init(rawValue: port)!))
    }
    override func tearDown() async throws { await store.stop(); tv?.terminate() }
    private func now(_ word: String) { tell.write(Data((word + "\n").utf8)) }
    private func until(_ seconds: Double = 12, _ test: @escaping () -> Bool) async -> Bool {
        for _ in 0..<Int(seconds * 10) where !test() { try? await Task.sleep(for: .milliseconds(100)) }
        return test()
    }

    func testAFilmThatPlayedOnIsFoundAgain() async throws {
        let device = try await start()
        var ends = 0
        let isOn = await store.cast(CastMedia(url: film, title: "Film", position: 1000), to: device, onEnded: { _ in ends += 1 })
        XCTAssertTrue(isOn, store.errorMessage ?? "")
        let plays = await until { self.store.playerState == .playing && self.store.position >= 1000 }
        XCTAssertTrue(plays)
        now("drop")
        try await Task.sleep(for: .seconds(1.5))
        now("back")
        let before = ContinuousClock.now
        let isBack = await until { (self.store.heardAt ?? before) > before }
        XCTAssertTrue(isBack, "nobody looked for the film")
        XCTAssertTrue(store.isCasting)
        XCTAssertGreaterThan(store.position, 1001)
        XCTAssertEqual(ends, 0)
        XCTAssertFalse(said.all.contains("load 2"), "it goes on, it isn't started again")
        await store.stop()
        let stopped = await until(3) { self.said.all.contains("stop") }
        XCTAssertTrue(stopped, "a stop reaches the TV again")
    }

    func testAFilmThatIsGoneIsNotTakenForTheNextOne() async throws {
        for word in ["stopped", "other"] {
            let device = try await start()
            let isOn = await store.cast(CastMedia(url: film, title: "Film", position: 1000), to: device)
            XCTAssertTrue(isOn, store.errorMessage ?? "")
            _ = await until { self.store.playerState == .playing && self.store.position >= 1000 }
            now("drop"); now(word)
            try await Task.sleep(for: .seconds(1.5))
            now("back")
            let isOver = await until { !self.store.isCasting }
            XCTAssertTrue(isOver, word)
            XCTAssertFalse(said.all.contains("stop\n"), "somebody else's film goes on")
            tv.terminate()
        }
    }

    /// BUG 549: Pier was closed meanwhile. What it wrote down is enough to ask the TV, and to stop it.
    func testAFilmIsFoundWithWhatWasWrittenDown() async throws {
        let device = try await start()
        let isOn = await store.cast(CastMedia(url: film, title: "Film", position: 1000), to: device)
        XCTAssertTrue(isOn, store.errorMessage ?? "")
        let plays = await until { self.store.playerState == .playing && self.store.position >= 1000 }
        XCTAssertTrue(plays)
        let trace = try JSONDecoder().decode(CastTrace.self, from: JSONEncoder().encode(XCTUnwrap(store.trace)))
        try await Task.sleep(for: .seconds(1.5))
        guard case .on(let place, true) = await store.look(for: trace) else { return XCTFail("not found") }
        XCTAssertGreaterThan(place, trace.place)
        XCTAssertFalse(said.all.contains("stop"), "asking changes nothing")
        var other = trace
        other.url = URL(string: "http://film.invalid/other.mp4")!
        let sight = await store.look(for: other)
        XCTAssertEqual(sight, .gone(at: nil))
        await store.stop(other)
        XCTAssertFalse(said.all.contains("stop"), "somebody else's film goes on")
        await store.stop(trace)
        let stopped = await until(3) { self.said.all.contains("stop") }
        XCTAssertTrue(stopped)
        tv.terminate()
        let silent = await store.look(for: trace)
        XCTAssertEqual(silent, .silent)
    }

    /// A grown-up's film is only forgotten when the TV itself says that it is off (BUG 875).
    func testAGrownUpsFilmIsKeptUntilTheTVSaysItIsOff() async throws {
        defer { UserDefaults.standard.removeObject(forKey: GrownUpFilms.key) }
        for word in ["stop", "stopped", "off"] {
            let device = try await start()
            let isOn = await store.cast(CastMedia(url: film, title: "Film", position: 1000, duration: 6000), to: device)
            XCTAssertTrue(isOn, store.errorMessage ?? "")
            _ = await until { self.store.playerState == .playing && self.store.position >= 1000 }
            let trace = try XCTUnwrap(store.trace), sent = LeftCast(sent: trace, limit: 600)
            GrownUpFilms.began(trace, isGrownUps: true)
            XCTAssertEqual(GrownUpFilms.claim(sent), .inDoubt)
            if word == "stopped" {
                now("drop"); now("stopped"); try await Task.sleep(for: .seconds(1.5)); now("back")
                _ = await until { !self.store.isCasting }
            } else {
                if word == "off" { tv.terminate(); tv.waitUntilExit() }
                await store.stop()
            }
            XCTAssertFalse(store.isCasting)
            XCTAssertEqual(GrownUpFilms.claim(sent), word == "off" ? .inDoubt : .none, word)
            if word != "off" { tv.terminate() }
        }
    }

    /// BUG 875: it ended while Pier was closed. The TV is asked before it gets the child's, which is the very same film.
    func testTheTVIsAskedForTheGrownUpsFilmFirst() async throws {
        defer { UserDefaults.standard.removeObject(forKey: GrownUpFilms.key) }
        let media = CastMedia(url: film, title: "Film", position: 1000, duration: 6000)
        for word in ["on", "stopped", "other"] {
            let device = try await start()
            let isOn = await store.cast(media, to: device)
            XCTAssertTrue(isOn, store.errorMessage ?? "")
            GrownUpFilms.began(try XCTUnwrap(store.trace), isGrownUps: true)
            now("drop"); try await Task.sleep(for: .seconds(0.3))
            await store.stop()
            now("back"); now(word); now("deaf"); try await Task.sleep(for: .seconds(0.3))
            var told: [CastSending] = []
            let isChilds = await store.cast(media, to: device, onLoading: { told.append($0) })
            XCTAssertFalse(isChilds)
            XCTAssertEqual(GrownUpFilms.claim(LeftCast(sent: try XCTUnwrap(sent(told.first)), limit: 600)), word == "on" ? .theirs : .none, word)
            tv.terminate()
        }
    }

    /// BUG 833: Pier may be closed while the TV still loads. What it says before is enough to find the film, and a start that fails takes it back.
    func testAFilmIsWrittenDownBeforeTheTVHasIt() async throws {
        let device = try await start()
        var told: [CastSending] = [], loaded: [Bool] = []
        let media = CastMedia(url: film, title: "Film", position: 1000, duration: 6000)
        let isOn = await store.cast(media, to: device, onLoading: { told.append($0); loaded.append(self.store.isCasting) })
        XCTAssertTrue(isOn, store.errorMessage ?? "")
        XCTAssertEqual(told.count, 1); XCTAssertEqual(loaded, [false])
        let trace = try JSONDecoder().decode(CastTrace.self, from: JSONEncoder().encode(XCTUnwrap(sent(told.first))))
        XCTAssertEqual(trace.place, 1000); XCTAssertEqual(trace.duration, 6000)
        XCTAssertTrue(try trace.isSame(as: XCTUnwrap(store.trace)))
        guard case .on(let place, true) = await store.look(for: trace) else { return XCTFail("not found") }
        XCTAssertGreaterThanOrEqual(place, 1000)
        await store.stop(trace)
        let stopped = await until(3) { self.said.all.contains("stop") }
        XCTAssertTrue(stopped)
        await store.stop()
        // A Roku that isn't there.
        told = []
        let roku = CastDevice(id: "r", name: "Roku", kind: .roku, controlURL: "http://127.0.0.1:9/", endpoint: nil)
        let failed = await store.cast(media, to: roku, onLoading: { told.append($0) })
        XCTAssertFalse(failed)
        XCTAssertEqual(told.map { sent($0) == nil }, [false, true])
        XCTAssertFalse(isUnanswered(told.last), "it was never sent the film")
    }
    private func sent(_ news: CastSending?) -> CastTrace? { if case .loading(let trace)? = news { trace } else { nil } }
    private func isUnanswered(_ news: CastSending?) -> Bool { if case .unanswered? = news { true } else { false } }

    /// BUG 834: the Wi-Fi goes off after the film was sent. The TV plays it all the same.
    func testAFilmTheTVNeverAnsweredForMayBeOn() async throws {
        let device = try await start()
        var told: [CastSending] = []
        now("deaf"); try await Task.sleep(for: .seconds(0.3))
        let isOn = await store.cast(CastMedia(url: film, title: "Film", position: 1000, duration: 6000), to: device, onLoading: { told.append($0) })
        XCTAssertFalse(isOn); XCTAssertEqual(told.count, 2)
        XCTAssertTrue(isUnanswered(told.last), "it isn't a no")
        XCTAssertNil(told.last.flatMap(stopped), "nobody said that it is over")
        now("back")
        guard case .on = await store.look(for: try XCTUnwrap(sent(told.first))) else { return XCTFail("not found") }
    }

    /// BUG 871: it says no, and Pier ends what was on there before. That is told after the no.
    func testAFilmThatIsRefusedEndsWhatWasOn() async throws {
        let device = try await start()
        var told: [CastSending] = []
        now("refuse"); try await Task.sleep(for: .seconds(0.3))
        let isOn = await store.cast(CastMedia(url: film, title: "Film", position: 1000, duration: 6000), to: device, onLoading: { told.append($0) })
        XCTAssertFalse(isOn); XCTAssertEqual(told.count, 3); XCTAssertTrue(said.all.contains("stop"))
        guard told.count == 3, case .refused = told[1] else { return XCTFail("\(told)") }
        XCTAssertEqual(stopped(told[2]), device.id)
    }
    private func stopped(_ news: CastSending) -> String? { if case .stopped(let id) = news { id } else { nil } }

    func testWhatATVSaysOfTheFilm() {
        let trace = CastTrace(kind: .dlna, id: "a", name: "TV", controlURL: nil, service: nil, session: nil, item: nil, url: film, place: 1000, duration: 6000, isPlaying: true, isLive: false)
        func sight(_ state: CastPlayerState?, at place: Double? = nil, of length: Double? = nil, _ address: String? = nil, finished: Bool = false) -> CastTrace.Sight {
            trace.sight(CastStatus(state: state, position: place, duration: length, finished: finished, address: address))
        }
        XCTAssertEqual(sight(.playing, at: 1200, film.absoluteString), .on(place: 1200, isPlaying: true))
        XCTAssertEqual(sight(.paused, at: 1200, film.absoluteString), .on(place: 1200, isPlaying: false))
        XCTAssertEqual(sight(.playing, at: 1200, "http://film.invalid/other.mp4"), .gone(at: nil))
        XCTAssertEqual(sight(.playing, at: 1200, of: 900), .gone(at: nil), "a Roku with another film")
        XCTAssertEqual(sight(.playing, at: 1200, of: 6000.4), .on(place: 1200, isPlaying: true))
        XCTAssertEqual(sight(.idle, at: 1300, film.absoluteString), .gone(at: 1300), "it still says where")
        XCTAssertEqual(sight(.idle, at: 0, film.absoluteString), .gone(at: nil))
        XCTAssertEqual(sight(.idle, finished: true), .gone(at: 6000))
        XCTAssertEqual(trace.sight(CastStatus(state: .idle, failed: true)), .failed, "it couldn't play it")
        XCTAssertEqual(trace.sight(CastStatus(state: .idle, position: 1300, failed: true)), .gone(at: 1300), "it broke off")
        XCTAssertEqual(CastXML.unescape(CastXML.escape("a&b='<\"&lt;")), "a&b='<\"&lt;")
    }

    func testWhatNobodySaw() {
        let start = ContinuousClock.now
        func unseen(_ isPlaying: Bool, _ left: Double?) -> Double { CastEnded.unseen(lastOn: (start, isPlaying), left: left, now: start + .seconds(3600)) }
        XCTAssertEqual(unseen(true, 5000), 3600)
        XCTAssertEqual(unseen(true, 600), 600, "no longer than the film")
        XCTAssertEqual(unseen(true, nil), 3600)
        XCTAssertEqual(unseen(false, 5000), 0, "it stood still")
        XCTAssertEqual(CastEnded.unseen(lastOn: nil, left: 5000), 0)
    }
}
