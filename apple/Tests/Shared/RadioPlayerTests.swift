import XCTest
@testable import Harbor

/// What the radio does when a station plays, breaks off, never answers, or somebody else needs the sound. Nothing here makes any.
@MainActor
final class RadioPlayerTests: XCTestCase {
    private final class Engine: RadioEngine {
        var onChange: ((RadioSound) -> Void)?
        var started: [String] = [], isOpen = false
        func start(_ url: URL) { started.append(url.absoluteString); isOpen = true }
        func stop() { isOpen = false }
    }
    private final class Buttons: RadioButtons {
        var log: [String] = []
        func show(_ station: Station, player: RadioPlayer) { log.append("show \(station.name)") }
        func update(isPaused: Bool) { log.append(isPaused ? "paused" : "on") }
        func hide() { log.append("hide") }
    }
    private final class World { var book = StationBook(), isChild = false, isOffline = false, counts = false }
    private let engine = Engine(), buttons = Buttons(), world = World()

    private func id(_ n: Int) -> String { String(format: "00000000-0000-4000-8000-%012d", n) }
    private func station(_ n: Int, url: String? = nil, tags: [String] = ["jazz"]) -> Station {
        Station(id: id(n), name: "Harbor \(n)", url: url ?? "https://stream.example/\(n)", tags: tags)
    }
    private func directory(_ answer: @escaping @Sendable (String) throws -> [[String: Any]]) -> StationDirectory {
        StationDirectory(defaults: UserDefaults(suiteName: "radio-\(UUID())")!, now: { Date() }) { url, _ in
            if url.path == "/json/servers" { return Data(#"[{"name":"de1.api.radio-browser.info"}]"#.utf8) }
            return try JSONSerialization.data(withJSONObject: answer(url.absoluteString))
        }
    }
    private func player(patience: Double = 60, _ answer: @escaping @Sendable (String) throws -> [[String: Any]] = { _ in [] }) -> RadioPlayer {
        let world = world
        return RadioPlayer(engine: engine, buttons: buttons, home: RadioHome(read: { world.book }, write: { world.book = $0 }, isChild: { world.isChild },
                                                                             isOffline: { world.isOffline }, counts: { world.counts }),
                           directory: directory(answer), patience: patience)
    }
    private func until(_ what: () -> Bool) async { for _ in 0..<200 where !what() { try? await Task.sleep(for: .milliseconds(10)) } }

    func testItPlaysAndPausingLetsGo() async {
        let p = player()
        await p.play(station(1))
        XCTAssertEqual(p.phase, .opening)
        XCTAssertTrue(world.book.recents.isEmpty)
        engine.onChange?(.playing)
        XCTAssertEqual(p.phase, .playing)
        XCTAssertEqual(world.book.recents.map(\.id), [id(1)])
        p.pause()
        XCTAssertFalse(engine.isOpen)
        engine.onChange?(.playing)
        XCTAssertEqual(p.phase, .paused)
        p.resume()
        await until { engine.started.count == 2 }
        XCTAssertEqual(engine.started.count, 2)
        p.stop()
        XCTAssertNil(p.station)
        XCTAssertEqual(buttons.log.last, "hide")
    }

    /// A child's time is up, also for Play on a remote.
    func testNothingPlaysWhenItMayNot() async {
        let p = player()
        var cleared = 0
        p.home.clears = { cleared += 1 }
        await p.play(station(1))
        XCTAssertEqual([engine.started.count, cleared], [1, 1])
        p.pause()
        p.home.refuses = { "That's all for today." }
        await p.play(station(1))
        XCTAssertFalse(engine.isOpen)
        XCTAssertFalse(p.isOn)
        XCTAssertEqual(p.error, "That's all for today.")
        XCTAssertEqual([engine.started.count, cleared], [1, 1])
    }

    func testAStationThatNeverAnswersSaysSo() async {
        let p = player(patience: 0.05)
        await p.play(station(1))
        await until { p.error != nil }
        XCTAssertEqual(p.error, "Harbor 1 isn't answering.")
        XCTAssertFalse(engine.isOpen)
        XCTAssertEqual(engine.started.count, 1)
        XCTAssertTrue(world.book.recents.isEmpty)
    }

    func testOneThatBreaksOffIsOpenedAgainOnce() async {
        let p = player()
        await p.play(station(1))
        engine.onChange?(.playing)
        engine.onChange?(.broke)
        XCTAssertEqual(engine.started.count, 2)
        XCTAssertNil(p.error)
        engine.onChange?(.playing)
        engine.onChange?(.broke)
        XCTAssertEqual(engine.started.count, 2)
        XCTAssertNotNil(p.error)
        XCTAssertEqual(buttons.log.last, "paused")
    }

    func testAFavoriteFromAnotherDeviceIsLookedUpFirst() async {
        world.book.toggle(station(1, url: ""), now: 1)
        let p = player { _ in [["stationuuid": "00000000-0000-4000-8000-000000000001", "name": "Harbor 1", "url": "https://stream.example/new", "tags": "jazz", "codec": "MP3"]] }
        await p.play(world.book.favorites[0])
        XCTAssertEqual(engine.started, ["https://stream.example/new"])
        XCTAssertEqual(world.book.favorites.first?.url, "https://stream.example/new")
        let gone = player()
        await gone.play(station(2, url: ""))
        XCTAssertEqual(gone.error, "Harbor 2 isn't in the list of stations any more.")
        struct Broken: Error {}
        let down = player { _ in throw Broken() }
        await down.play(station(3, url: ""))
        XCTAssertEqual(down.error, "The list of stations isn't answering. Try again in a moment.")
    }

    func testAnotherPressWhileOneIsLookedUpWins() async {
        let p = player { _ in Thread.sleep(forTimeInterval: 0.15); return [["stationuuid": "00000000-0000-4000-8000-000000000001", "name": "Harbor 1", "url": "https://stream.example/1", "tags": "jazz"]] }
        let first = Task { await p.play(self.station(1, url: "")) }
        try? await Task.sleep(for: .milliseconds(40))
        await p.play(station(2))
        await first.value
        XCTAssertEqual(engine.started, ["https://stream.example/2"])
        XCTAssertEqual(p.station?.id, id(2))
    }

    func testAChildAndNoInternet() async {
        world.isChild = true
        let p = player()
        await p.play(station(1, tags: ["news"]))
        XCTAssertNotNil(p.error)
        XCTAssertTrue(engine.started.isEmpty)
        await p.play(station(2))
        XCTAssertEqual(engine.started.count, 1)
        p.personChanged()
        XCTAssertNil(p.station)
        world.isOffline = true
        await p.play(station(2))
        XCTAssertEqual(p.error, "There is no internet right now.")
    }

    func testACallAndTheSleepTimer() async {
        let p = player()
        await p.play(station(1))
        engine.onChange?(.playing)
        p.callBegan()
        XCTAssertFalse(p.isOn)
        p.callEnded(true)
        await until { p.isOn }
        XCTAssertTrue(p.isOn)
        p.pause()
        p.callBegan()
        p.callEnded(true)
        try? await Task.sleep(for: .milliseconds(50))
        XCTAssertFalse(p.isOn)
        p.setSleep(minutes: 15)
        XCTAssertNotNil(p.sleepsAt)
        p.stop()
        XCTAssertNil(p.sleepsAt)
        await p.play(station(1))
        p.setSleep(minutes: 0)
        await until { !p.isOn }
        XCTAssertFalse(p.isOn)
        XCTAssertNotNil(p.station)
    }

    func testAPlayIsCountedOnlyWhenAllowedAndNeverForAChild() async {
        let asked = Asked()
        let p = player { asked.add($0); return [] }
        await p.play(station(1))
        world.counts = true; world.isChild = true
        await p.play(station(1))
        try? await Task.sleep(for: .milliseconds(60))
        XCTAssertTrue(asked.all.isEmpty)
        world.isChild = false
        await p.play(station(1))
        await until { !asked.all.isEmpty }
        XCTAssertEqual(asked.all.count, 1)
        XCTAssertTrue(asked.all.first?.hasSuffix("/json/url/" + id(1)) == true)
    }
    private final class Asked: @unchecked Sendable {
        private let lock = NSLock(); private var held: [String] = []
        func add(_ s: String) { lock.withLock { held.append(s) } }
        var all: [String] { lock.withLock { held } }
    }

    // MARK: The page

    nonisolated private static func rows(_ from: Int, _ count: Int, _ tags: String) -> [[String: Any]] {
        (from..<from + count).map { ["stationuuid": String(format: "00000000-0000-4000-8000-%012d", $0), "name": "Harbor \($0)", "url": "https://stream.example/\($0)", "tags": tags] }
    }

    func testThePageFillsAndGoesOn() async {
        let model = RadioModel(directory: directory { url in url.contains("offset=0") ? Self.rows(0, 60, "news") : Self.rows(59, 3, "news") }, isChild: { false })
        model.start()
        await model.settled()
        XCTAssertEqual(model.stations.count, 60)
        XCTAssertTrue(model.hasMore)
        model.loadMore()
        await model.settled()
        XCTAssertEqual(model.stations.count, 62)
        XCTAssertFalse(model.hasMore)
    }

    func testAChildsPageLooksFurther() async {
        let model = RadioModel(directory: directory { url in url.contains("offset=120") ? Self.rows(120, 20, "jazz") : Self.rows(url.contains("offset=0") ? 0 : 60, 60, "news") }, isChild: { true })
        model.start()
        await model.settled()
        XCTAssertEqual(model.stations.count, 20)
    }

    func testTheLastThingTypedIsWhatIsShown() async {
        let model = RadioModel(directory: directory { url in
            if url.contains("name=ja&") { Thread.sleep(forTimeInterval: 0.2) }
            return Self.rows(url.contains("name=ja&") ? 1 : 2, 1, "jazz")
        }, isChild: { false })
        model.typed = "ja"
        try? await Task.sleep(for: .milliseconds(420))
        model.typed = "jazz"
        await model.settled()
        try? await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(model.stations.map(\.id), [id(2)])
        XCTAssertFalse(model.isLoading)
    }

    func testADirectoryThatIsDownIsSaidAndTriedAgain() async {
        let asked = Asked()
        struct Down: Error {}
        let model = RadioModel(directory: directory { asked.add($0); if asked.all.count == 1 { throw Down() }; return Self.rows(1, 1, "jazz") }, isChild: { false })
        model.start()
        await model.settled()
        XCTAssertNotNil(model.error)
        model.reload()
        await model.settled()
        XCTAssertNil(model.error)
        XCTAssertEqual(model.stations.count, 1)
    }

    func testChoicesAreFoundWithoutTheirMarks() {
        let all = [StationDirectory.Choice(id: "TR", title: "Türkiye", count: 1), .init(id: "DE", title: "Germany", count: 2)]
        XCTAssertEqual(RadioModel.matches(all, " turk").map(\.id), ["TR"])
        XCTAssertEqual(RadioModel.matches(all, "").count, 2)
    }
}
