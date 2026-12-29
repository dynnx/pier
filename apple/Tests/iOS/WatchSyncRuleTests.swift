import Network
import XCTest
@testable import Harbor

/// Places, finished episodes and offline changes meeting a Stremio account.
@MainActor
final class WatchSyncRuleTests: XCTestCase {
    private let noon = Date(timeIntervalSince1970: 1_797_854_400)

    private func place(_ video: String, _ minutes: Double) -> WatchProgress {
        WatchProgress(videoId: video, position: 600, duration: 1500, updatedAt: noon.addingTimeInterval(minutes * 60))
    }
    private func item(_ id: String, _ minutes: Double, video: String = "", offset: Double = 0, times: Int = 0, removed: Bool = false) -> [String: Any] {
        ["_id": id, "_mtime": noon.addingTimeInterval(minutes * 60).ISO8601Format(), "removed": removed,
         "state": ["timeOffset": offset, "video_id": video, "timesWatched": times] as [String: Any]]
    }

    func testFinishedEpisodeDoesNotComeBack() {
        var show = LibraryEntry(id: "tt1", type: "series", name: "Show")
        show.watched = ["tt1:1:1"]
        show.lastWatched = noon
        XCTAssertFalse(WatchSyncRules.takes(place("tt1:1:1", 0), over: show))
        XCTAssertTrue(WatchSyncRules.takes(place("tt1:1:1", 30), over: show), "watched again elsewhere")
        XCTAssertTrue(WatchSyncRules.takes(place("tt1:1:2", 0), over: show))
    }

    func testDismissedTitleStaysAwayUntilPlayedElsewhere() {
        var film = LibraryEntry(id: "tt2", type: "movie", name: "Film")
        film.lastWatched = noon
        film.progress = place("tt2", 0)
        film.hiddenFromContinue = true
        XCTAssertFalse(WatchSyncRules.takes(place("tt2", 0), over: film))
        XCTAssertTrue(WatchSyncRules.takes(place("tt2", 45), over: film))
    }

    func testDismissedAfterItWasPlayedElsewhere() {
        var film = LibraryEntry(id: "tt2", type: "movie", name: "Film")
        film.lastWatched = noon
        film.hiddenFromContinue = true
        film.hiddenAt = noon.addingTimeInterval(3600)
        XCTAssertFalse(WatchSyncRules.takes(place("tt2", 30), over: film), "played there before it was taken off here")
        XCTAssertTrue(WatchSyncRules.takes(place("tt2", 90), over: film))
    }

    func testNewerPlaceWins() {
        var film = LibraryEntry(id: "tt2", type: "movie", name: "Film")
        XCTAssertTrue(WatchSyncRules.takes(place("tt2", -600), over: film))
        film.progress = place("tt2", 0)
        XCTAssertFalse(WatchSyncRules.takes(place("tt2", -5), over: film))
        XCTAssertTrue(WatchSyncRules.takes(place("tt2", 5), over: film))
    }

    func testEndedElsewhere() {
        let before = ["tt1": item("tt1", 0, video: "tt1:1:1", offset: 600_000)]
        let dismissed = WatchSyncRules.ended(item("tt1", 5, video: "tt1:1:1"), before: before)
        XCTAssertEqual(dismissed?.finished, false)
        XCTAssertNil(dismissed?.next)
        let movedOn = WatchSyncRules.ended(item("tt1", 5, video: "tt1:1:2", offset: 1), before: before)
        XCTAssertEqual(movedOn?.finished, true)
        XCTAssertEqual(movedOn?.next, "tt1:1:2")
        XCTAssertEqual(WatchSyncRules.ended(item("tt1", 5, video: "tt1:1:1", times: 1), before: before)?.finished, true)
        XCTAssertNil(WatchSyncRules.ended(item("tt1", 0, video: "tt1:1:1"), before: before), "nothing newer")
        XCTAssertNil(WatchSyncRules.ended(item("tt1", 5, video: "tt1:1:1", offset: 700_000), before: before), "still playing")
        XCTAssertNil(WatchSyncRules.ended(item("tt9", 5), before: before))
    }

    /// Another episode finished somewhere says nothing about the one begun here (BUG 947).
    func testOnlyTheOneDirectlyAfterItSaysFinished() {
        func ended(_ video: String, _ next: String, offset: Double = 1, times: Int = 0) -> WatchSyncRules.Ended? {
            WatchSyncRules.ended(item("tt1", 5, video: next, offset: offset, times: times), before: ["tt1": item("tt1", 0, video: video, offset: 600_000)])
        }
        for next in [6, 11, 15] {
            let end = ended("tt1:1:12", "tt1:1:\(next)")
            XCTAssertEqual(end?.finished, false, "went to \(next)")
            XCTAssertEqual(end?.next, "tt1:1:\(next)")
        }
        XCTAssertEqual(ended("tt1:1:12", "tt1:1:13")?.finished, true)
        XCTAssertEqual(ended("tt1:0:2", "tt1:0:3")?.finished, true, "a special")
        XCTAssertEqual(ended("tt1:0:2", "tt1:1:1")?.finished, false, "from a special to the show")
        XCTAssertEqual(ended("kitsu:7:12", "kitsu:7:13")?.finished, true)
        // How often a series was watched goes up with any of its episodes.
        XCTAssertEqual(ended("tt1:1:12", "tt1:1:15", times: 1)?.finished, false)
        XCTAssertEqual(ended("tt1:1:12", "tt1:1:10", offset: 0, times: 1)?.finished, false)
        XCTAssertNil(ended("tt1:1:12", "tt1:1:12", times: 1), "11 was finished, 12 is next: its place stays (BUG 958)")
        XCTAssertEqual(ended("tt1:1:12", "tt1:1:12", offset: 0, times: 1)?.finished, true, "the last one there is")
    }

    /// The whole way: the account is read while 12 is begun, and again once another device finished an episode.
    func testAnotherEpisodeFinishedElsewhereMarksNothing() async throws {
        let store = LibraryStore.shared, account = StremioAccount.shared
        defer { account.signOut(); StremioAccount.pretend = nil }
        for (next, expected) in [(6, false), (11, false), (13, true)] {
            let show = "ttae\(next)" + UUID().uuidString.prefix(8), start = Date().addingTimeInterval(-7200)
            defer { store.removeFromHistory(show) }
            func record(_ episode: Int, _ offset: Double, _ at: Date) -> [String: Any] {
                ["_id": show, "name": "Test show", "type": "series", "removed": true, "temp": true, "_ctime": StremioChange.time(start), "_mtime": StremioChange.time(at),
                 "state": ["video_id": "\(show):1:\(episode)", "timeOffset": offset, "duration": offset > 1 ? 1_500_000.0 : 0, "lastWatched": StremioChange.time(at)] as [String: Any]]
            }
            nonisolated(unsafe) var answer = record(12, 700_000, start)
            StremioAccount.pretend = { path, _ in path == "datastoreGet" ? [answer] as Any : ["success": true] as Any }
            account.adoptShared(.object(["authKey": .string("pretend-key-\(next)00000"), "email": .string("test@example.com")]), syncs: false)
            await account.sync()
            XCTAssertEqual(store.entry(show)?.progress?.videoId, "\(show):1:12")
            answer = record(next, 1, start.addingTimeInterval(3600))
            await account.sync()
            XCTAssertEqual(store.isWatched(metaId: show, videoId: "\(show):1:12"), expected, "went to \(next)")
            XCTAssertEqual(store.entry(show)?.progress?.videoId, "\(show):1:\(next)")
        }
    }

    /// 12 is begun here and 11 is finished elsewhere: the account then says 12 is next, and the place in it stays here (BUG 958).
    /// What happens to 12 elsewhere after that still counts, although the account no longer has a place in it.
    func testThePlaceStaysWhenTheAccountOnlySaysItIsNext() async throws {
        let store = LibraryStore.shared, account = StremioAccount.shared
        defer { account.signOut(); StremioAccount.pretend = nil }
        struct Case { var name: String, episode: Int, offset: Double, times: Int, isBegun = true, isMarked: Bool, shows: Int?, position: Double? }
        for (n, c) in [Case(name: "said again", episode: 12, offset: 1, times: 1, isMarked: false, shows: 12, position: 700),
                       Case(name: "finished", episode: 13, offset: 1, times: 2, isMarked: true, shows: 13, position: 0),
                       Case(name: "finished, the last one", episode: 12, offset: 0, times: 2, isMarked: true, shows: nil, position: nil),
                       Case(name: "taken off", episode: 12, offset: 0, times: 1, isMarked: false, shows: nil, position: nil),
                       Case(name: "went back to 6", episode: 6, offset: 1, times: 2, isMarked: false, shows: 6, position: 0),
                       Case(name: "played on", episode: 12, offset: 900_000, times: 1, isMarked: false, shows: 12, position: 900),
                       Case(name: "never begun here", episode: 13, offset: 1, times: 2, isBegun: false, isMarked: false, shows: nil, position: nil)].enumerated() {
            let show = "ttnx\(n)" + UUID().uuidString.prefix(8), start = Date().addingTimeInterval(-7200)
            defer { store.removeFromHistory(show) }
            func record(_ episode: Int, _ offset: Double, _ times: Int, _ hours: Double) -> [String: Any] {
                let at = StremioChange.time(start.addingTimeInterval(hours * 1800))
                return ["_id": show, "name": "Test show", "type": "series", "removed": false, "temp": false, "_ctime": StremioChange.time(start), "_mtime": at,
                        "state": ["video_id": "\(show):1:\(episode)", "timeOffset": offset, "duration": offset > 1 ? 1_500_000.0 : 0, "timesWatched": times, "lastWatched": at] as [String: Any]]
            }
            nonisolated(unsafe) var answer = record(12, c.isBegun ? 700_000 : 1, 0, 0)
            StremioAccount.pretend = { path, _ in path == "datastoreGet" ? [answer] as Any : ["success": true] as Any }
            account.adoptShared(.object(["authKey": .string("pretend-key-\(n)00000"), "email": .string("test@example.com")]), syncs: false)
            await account.sync()
            answer = record(12, 1, 1, 1)
            await account.sync()
            XCTAssertEqual(store.entry(show)?.progress?.videoId, c.isBegun ? "\(show):1:12" : nil, c.name)
            XCTAssertEqual(store.entry(show)?.progress?.position, c.isBegun ? 700 : nil, c.name)
            answer = record(c.episode, c.offset, c.times, 2)
            await account.sync()
            XCTAssertEqual(store.isWatched(metaId: show, videoId: "\(show):1:12"), c.isMarked, c.name)
            XCTAssertEqual(store.entry(show)?.progress?.videoId, c.shows.map { "\(show):1:\($0)" }, c.name)
            XCTAssertEqual(store.entry(show)?.progress?.position, c.position, c.name)
        }
    }

    /// Whether an episode ends its season, or stands before a gap, is in the show's list only.
    func testOverASeasonsEndTheListDecides() async throws {
        let store = LibraryStore.shared, account = StremioAccount.shared, show = "ttse" + UUID().uuidString.prefix(8), now = Date()
        let meta = MetaItem(id: show, type: "series", name: "Test show")
        account.adoptShared(.object(["authKey": .string("pretend-key-000000"), "email": .string("test@example.com")]), syncs: false)
        StremioAccount.pretend = { _, _ in throw URLError(.notConnectedToInternet) }
        defer { account.signOut(); StremioAccount.pretend = nil; store.removeFromHistory(show) }
        var list = meta
        let numbers: [(Int, Int)] = [(0, 1), (0, 2), (1, 1), (1, 2), (1, 4), (2, 1), (2, 2)]
        list.videos = numbers.map { (season, number) in Video(id: "\(show):\(season):\(number)", season: season, episode: number) }
        func isTicked(_ video: String, to next: String, known: Bool = true, untick: Bool = false) async -> Bool {
            let video = "\(show):\(video)", next = "\(show):\(next)"
            store.adoptProgress(meta, WatchProgress(videoId: video, position: 600, duration: 1500, updatedAt: now.addingTimeInterval(-3600)))
            guard let end = WatchSyncRules.ended(["_id": show, "_mtime": StremioChange.time(now), "state": ["timeOffset": 1.0, "video_id": next] as [String: Any]],
                before: [show: ["_id": show, "_mtime": StremioChange.time(now.addingTimeInterval(-3600)), "state": ["timeOffset": 600_000.0, "video_id": video] as [String: Any]]]) else { return false }
            XCTAssertFalse(end.finished, "not without the list: \(video) to \(next)")
            if end.needsList {
                await account.askList(end) { _, _ in
                    if untick { store.setWatched(true, meta: meta, videoIds: [video]); store.setWatched(false, meta: meta, videoIds: [video]) }
                    return known ? list : nil
                }
            }
            defer { store.setWatched(false, meta: meta, videoIds: [video]); store.removeFromHistory(show) }
            return store.isWatched(metaId: show, videoId: video)
        }
        for (video, next, expected) in [("1:4", "2:1", true), ("1:2", "1:4", true), ("1:1", "2:1", false), ("1:1", "1:4", false), ("2:2", "3:1", false), ("0:2", "1:1", false), ("1:9", "2:1", false)] {
            let isTicked = await isTicked(video, to: next)
            XCTAssertEqual(isTicked, expected, "\(video) to \(next)")
        }
        let unknown = await isTicked("1:4", to: "2:1", known: false)
        XCTAssertFalse(unknown, "no list, no mark")
        let unticked = await isTicked("1:4", to: "2:1", untick: true)
        XCTAssertFalse(unticked, "set to not watched while the list was asked")
    }

    func testEpisodeNumbers() {
        XCTAssertEqual(WatchSyncRules.episode("tt1:2:3").season, 2)
        XCTAssertEqual(WatchSyncRules.episode("tt1:2:3").episode, 3)
        XCTAssertNil(WatchSyncRules.episode("tt1").season)
    }
}

final class PlaybackRuleTests: XCTestCase {
    func testBrokenOffIsNotFinished() {
        XCTAssertTrue(EarlyEnd.isBroken(at: 1200, of: 6000, finishedRatio: 0.9))
        XCTAssertFalse(EarlyEnd.isBroken(at: 5700, of: 6000, finishedRatio: 0.9), "as good as over")
        XCTAssertFalse(EarlyEnd.isBroken(at: 40, of: 100, finishedRatio: 0.9), "a short clip")
        XCTAssertFalse(EarlyEnd.isBroken(at: 5980, of: 6000, finishedRatio: 1), "the last seconds")
    }

    @MainActor
    func testFilmsThatShareOneConnection() throws {
        func shares(_ url: String) throws -> Bool { SubtitleSoundSync.sharesOneConnection(try XCTUnwrap(URL(string: url))) }
        XCTAssertTrue(try shares("http://tv.example:8080/movie/user/pass/1234.mkv"))
        XCTAssertTrue(try shares("http://tv.example/series/user/pass/99.mp4"))
        XCTAssertFalse(try shares("https://cdn.example/movie/2026/film/Film.1080p.mkv"))
        XCTAssertFalse(try shares("https://cdn.example/1234.mkv"))
    }
}

final class DownloadRuleTests: XCTestCase {
    private func item(_ id: String, _ state: DownloadItem.State, total: Int64, got: Int64) throws -> DownloadItem {
        var made = DownloadItem(id: id, media: MediaRef(metaId: id, type: "movie", videoId: id, name: id), sourceURL: "https://example.com/\(id).mkv")
        made.state = state; made.bytesTotal = total; made.bytesReceived = got
        return made
    }

    func testRunningDownloadsCountAgainstFreeSpace() throws {
        let items = [try item("a", .downloading, total: 100, got: 40), try item("b", .completed, total: 500, got: 500),
                     try item("c", .paused, total: 300, got: 0), try item("d", .downloading, total: 0, got: 7)]
        XCTAssertEqual(DownloadRules.stillToCome(items), 60)
        XCTAssertEqual(DownloadRules.room(free: 200, reserve: 50, items: items), 90)
        XCTAssertEqual(DownloadRules.room(free: 200, reserve: 50, items: items, except: "a"), 150)
        XCTAssertEqual(DownloadRules.room(free: 80, reserve: 50, items: items), 0)
    }

    func testOldTransferSaysNothingAboutTheNewOne() {
        XCTAssertFalse(DownloadRules.isCurrent(task: 3, running: 4))
        XCTAssertTrue(DownloadRules.isCurrent(task: 4, running: 4))
        XCTAssertTrue(DownloadRules.isCurrent(task: 4, running: nil), "after a relaunch, before transfers are picked up")
    }
}

/// Titles finished without a connection, kept for Trakt and Simkl.
final class TrackerOutboxTests: XCTestCase {
    private let noon = Date(timeIntervalSince1970: 1_797_854_400)

    private func episode(_ n: Int) throws -> TrackerTarget {
        try XCTUnwrap(TrackerTarget(metaId: "tt1", type: "series", title: "Show", videoId: "tt1:1:\(n)", imdbHint: nil, season: 1, episode: n, isAnime: false))
    }

    func testKeepsTheTimeItWasWatched() throws {
        var box = TrackerOutbox()
        box.add(.trakt, try episode(1), at: noon)
        box.add(.simkl, try episode(1), at: noon)
        let read = try JSONDecoder().decode(TrackerOutbox.self, from: JSONEncoder().encode(box))
        XCTAssertEqual(read, box)
        XCTAssertEqual(read.items.map(\.at), [noon, noon])
    }

    func testFinishedAgainWhileSending() throws {
        var box = TrackerOutbox()
        box.add(.trakt, try episode(1), at: noon)
        let sending = box.items[0]
        box.add(.trakt, try episode(1), at: noon.addingTimeInterval(3600))
        XCTAssertEqual(box.items.count, 1)
        box.sent(sending)
        XCTAssertEqual(box.items.map(\.at), [noon.addingTimeInterval(3600)])
    }

    func testUnwatchedAndSignedOutAreNotSent() throws {
        var box = TrackerOutbox()
        for n in 1...3 { box.add(.trakt, try episode(n), at: noon) }
        box.add(.simkl, try episode(1), at: noon)
        box.remove(.trakt, keys: [try episode(2).key])
        XCTAssertEqual(box.items.filter { $0.service == .trakt }.compactMap(\.target.episode), [1, 3])
        box.remove(.trakt)
        XCTAssertEqual(box.items.map(\.service), [.simkl])
    }

    // MARK: Sending

    @MainActor private func sent(_ space: ProfileSpace, waiting: Int, during: @escaping (TrackerSender, Int) -> Void) async throws -> [String] {
        space.defaults.removePersistentDomain(forName: space.suite)
        defer { space.defaults.removePersistentDomain(forName: space.suite) }
        TrackerOutbox.update(space) { box in for n in 1...waiting { box.add(.trakt, try! episode(n), at: noon) } }
        var told: [String] = []
        let sender = TrackerSender()
        await sender.send(space, canSend: { _ in true }, pause: .zero, watched: { item in
            let n = item.target.episode ?? 0
            during(sender, n)
            told.append("watched \(n)")
        }, unwatched: { told.append("unwatched \($0.target.episode ?? 0)") })
        XCTAssertEqual(TrackerOutbox.read(space).items, [])
        return told
    }

    /// Marked unwatched while the ones before it go out: it isn't sent as watched any more.
    @MainActor func testUnwatchedBeforeItsTurnIsNotSent() async throws {
        let space = ProfileSpace(id: "test-outbox"), third = try episode(3).key
        let told = try await sent(space, waiting: 3) { sender, n in
            guard n == 1 else { return }
            sender.note([third], watched: false, in: space)
            TrackerOutbox.update(space) { $0.remove(.trakt, keys: [third]) }
        }
        XCTAssertEqual(told, ["watched 1", "watched 2"])
    }

    /// Marked unwatched while its own request is on the way: "unwatched" is what the service hears last.
    @MainActor func testUnwatchedWhileItIsSentIsToldAgain() async throws {
        let space = ProfileSpace(id: "test-outbox"), first = try episode(1).key
        let told = try await sent(space, waiting: 2) { sender, n in
            guard n == 1 else { return }
            sender.note([first], watched: false, in: space)
            TrackerOutbox.update(space) { $0.remove(.trakt, keys: [first]) }
        }
        XCTAssertEqual(told, ["watched 1", "unwatched 1", "watched 2"])
    }

    // MARK: Set to not watched while the service can't be reached (BUG 88)

    @MainActor private final class Service {
        var isDown = false, isRefusing = false, delay = Duration.zero, said: [String] = [], name = "one"
        func hear(_ on: Bool, _ targets: [TrackerTarget]) async throws {
            try? await Task.sleep(for: delay)
            if isDown { throw TrackerError.unreachable }
            if isRefusing { throw TrackerError.http(404, "") }
            said += targets.map { "\(on ? "watched" : "unwatched") \($0.episode ?? 0)" }
        }
    }
    @MainActor func testNotWatchedIsKeptAndTheLatestCounts() async throws {
        let space = ProfileSpace(id: "test-outbox-unwatched"), sender = TrackerSender(), service = Service(), first = try episode(1)
        space.defaults.removePersistentDomain(forName: space.suite)
        defer { space.defaults.removePersistentDomain(forName: space.suite) }
        // As TrackerHub does it.
        func does(_ on: Bool) -> Task<Void, Never> {
            let at = Date(), account = service.name
            sender.note([first.key], watched: on, in: space, at: at)
            TrackerOutbox.update(space) { if on { $0.removeUnwatched([first.key]) } else { $0.remove(.trakt, keys: [first.key]) } }
            return sender.tell(.trakt, on, [first], at: at, in: space, account: account, isAccount: { service.name == account }) { try await service.hear(on, $0) }
        }
        func waits() -> [Bool] { TrackerOutbox.read(space).items.map { $0.isUnwatched == true } }
        func sendWaiting() async {
            await sender.send(space, canSend: { $0.account == service.name }, pause: .zero,
                              watched: { try await service.hear($0.isUnwatched != true, [$0.target]) }, unwatched: { _ in XCTFail("not needed") })
        }
        service.isDown = true
        await does(false).value
        XCTAssertEqual(waits(), [true], "kept")
        // Another account hears nothing.
        service.isDown = false; service.name = "two"
        await sendWaiting()
        XCTAssertEqual(service.said, [])
        service.name = "one"
        await sendWaiting()
        XCTAssertEqual(service.said, ["unwatched 1"])
        XCTAssertEqual(waits(), [])

        // Each way round without a connection: only the last one is sent.
        for on in [true, false] {
            service.said = []; service.isDown = true
            await does(!on).value
            await does(on).value
            XCTAssertEqual(waits(), [!on])
            service.isDown = false
            await sendWaiting()
            XCTAssertEqual(service.said, [on ? "watched 1" : "unwatched 1"])
        }
        // Right after each other on a slow line: the last one arrives last, also while one that waited is on its way.
        service.isDown = true
        await does(false).value
        service.isDown = false; service.delay = .milliseconds(50); service.said = []
        async let waiting: Void = sendWaiting()
        try? await Task.sleep(for: .milliseconds(20))
        let on = does(true), off = does(false), again = does(true)
        for task in [on, off, again] { await task.value }
        await waiting
        XCTAssertEqual(service.said.last, "watched 1")
        XCTAssertEqual(waits(), [])
        // Refused, not unreachable: nothing to try again.
        service.isRefusing = true
        await does(false).value
        XCTAssertEqual(waits(), [])
        // Someone else signs in.
        service.isRefusing = false; service.isDown = true
        await does(false).value
        TrackerOutbox.update(space) { $0.keepOnly(.trakt, of: "One") }
        XCTAssertEqual(waits(), [true])
        TrackerOutbox.update(space) { $0.keepOnly(.trakt, of: "two") }
        XCTAssertEqual(waits(), [])
    }

    /// Until the service has heard, and also when it never does, its older tick doesn't come back. A later one does.
    @MainActor func testAnOlderTickInAnAccountStaysOff() throws {
        let store = LibraryStore.shared, show = "ttun" + UUID().uuidString.prefix(8), video = "\(show):1:1", other = "\(show):1:2"
        let meta = MetaItem(id: show, type: "series", name: "Test show"), film = MetaItem(id: show + "f", type: "movie", name: "Test film")
        defer { store.removeFromHistory(show); store.removeFromHistory(film.id) }
        store.setWatched(true, meta: meta, videoIds: [video])
        store.setWatched(false, meta: meta, videoIds: [video])
        store.setWatched(true, meta: film, videoIds: [film.id])
        store.setWatched(false, meta: film, videoIds: [film.id])
        XCTAssertEqual(try JSONDecoder().decode(LibraryEntry.self, from: JSONEncoder().encode(try XCTUnwrap(store.entry(show)))), store.entry(show))
        func pulls(_ at: Date?) {
            var there = LibraryEntry(id: show, type: "series", name: "Test show"), seen = LibraryEntry(id: film.id, type: "movie", name: "Test film")
            there.watched = [video, other]; there.lastWatched = Date().addingTimeInterval(3600); seen.watched = [film.id]
            var times = [other: Date()]; times[video] = at; times[film.id] = at
            store.merge(remote: [there, seen], watchedAt: times)
        }
        for at in [nil, Date().addingTimeInterval(-3600), Date().addingTimeInterval(20)] {
            pulls(at)
            XCTAssertFalse(store.isWatched(metaId: show, videoId: video))
            XCTAssertFalse(store.isWatched(metaId: film.id, videoId: film.id))
            XCTAssertTrue(store.isWatched(metaId: show, videoId: other))
        }
        pulls(Date().addingTimeInterval(600))
        XCTAssertTrue(store.isWatched(metaId: show, videoId: video), "watched somewhere after that")
        XCTAssertTrue(store.isWatched(metaId: film.id, videoId: film.id))
        XCTAssertNil(store.entry(show)?.unticked)
        store.setWatched(false, meta: meta, videoIds: [video])
        store.setWatched(true, meta: meta, videoIds: [video])
        XCTAssertTrue(store.isWatched(metaId: show, videoId: video))
    }
    /// The Apple TV leaves a finished episode's place at its end. Here it only arrived as a mark, and the older place stayed.
    @MainActor func testAPlacePastTheFinishedMarkTakesTheOlderOneAway() {
        let store = LibraryStore.shared, show = "ttpm" + UUID().uuidString.prefix(8), video = "\(show):1:1", other = "\(show):1:2"
        let meta = MetaItem(id: show, type: "series", name: "Test show"), now = Date()
        defer { store.removeFromHistory(show) }
        func at(_ video: String, _ ago: Double) -> WatchProgress { WatchProgress(videoId: video, position: 600, duration: 1500, updatedAt: now.addingTimeInterval(-ago)) }
        func finishedThere(_ ago: Double) {
            var there = LibraryEntry(id: show, type: "series", name: "Test show")
            there.watched = [video]; there.lastWatched = now.addingTimeInterval(-ago)
            store.merge(remote: [there], watchedAt: [video: now.addingTimeInterval(-ago)])
        }
        store.adoptProgress(meta, at(video, 7200))
        finishedThere(3600)
        XCTAssertTrue(store.isWatched(metaId: show, videoId: video))
        XCTAssertNil(store.entry(show)?.progress)
        XCTAssertEqual(store.entry(show)?.positions, [:])
        XCTAssertFalse(store.continueWatching.contains { $0.id == show })
        XCTAssertEqual(store.entry(show)?.lastWatched, now.addingTimeInterval(-3600))
        // Watched again here since, this device's own place as it comes back, and one in another episode: they stay.
        for place in [at(video, 60), at(video, 3600.0005), at(other, 7200)] {
            store.adoptProgress(meta, place)
            finishedThere(3600)
            XCTAssertEqual(store.entry(show)?.progress, place)
        }
    }
    func testSimklSaysWhenEachWasWatched() {
        let data: [String: Any] = ["shows": [["status": "watching", "last_watched_at": "2026-12-20T10:00:00Z", "show": ["title": "Show", "ids": ["imdb": "tt1"]],
            "seasons": [["number": 1, "episodes": [["number": 1, "watched_at": "2026-12-19T10:00:00Z"], ["number": 2]]]]] as [String: Any]]]
        let pull = SimklPull(data, history: true, watchlist: true) { _ in nil }
        XCTAssertEqual(pull.entries.first?.watched, ["tt1:1:1", "tt1:1:2"])
        XCTAssertEqual(pull.watchedAt, ["tt1:1:1": Date(timeIntervalSince1970: 1_797_674_400)])
    }

    func testOnlyAnOutageIsTriedAgain() {
        XCTAssertTrue(TrackerOutbox.canRetry(TrackerError.unreachable))
        XCTAssertTrue(TrackerOutbox.canRetry(TrackerError.http(503, "")))
        XCTAssertTrue(TrackerOutbox.canRetry(TrackerError.http(429, "")))
        XCTAssertFalse(TrackerOutbox.canRetry(TrackerError.http(404, "")))
        XCTAssertFalse(TrackerOutbox.canRetry(TrackerError.notConnected))
    }
}

/// Changes the Stremio account still has to hear about belong to that account only.
@MainActor
final class StremioWaitingTests: XCTestCase {
    private let space = ProfileSpace(id: "test-stremio")

    override func tearDown() async throws {
        space.defaults.removePersistentDomain(forName: space.suite)
        Keychain.set(nil, for: space.vault("stremio.authKey"))
        Storage.remove("Profiles/\(space.id)")
    }

    private func adopted(email: String?) throws -> (account: StremioAccount, hasFile: Bool) {
        // Signed in, and with nothing left from another round.
        Keychain.set("first-key", for: space.vault("stremio.authKey"))
        space.defaults.set("sam@example.com", forKey: "stremio.email")
        space.defaults.set(["tt1", "tt2"], forKey: "stremio.pending")
        let file = Storage.url(space.file("stremio-library.json"))
        try Data(#"[{"_id":"tt1","name":"Film"}]"#.utf8).write(to: file)
        let account = StremioAccount(space)
        XCTAssertTrue(account.hasWaiting)
        account.adoptShared(.object(["authKey": .string("another-key"), "email": email.map(LinkValue.string) ?? .null]), syncs: false)
        return (account, FileManager.default.fileExists(atPath: file.path))
    }

    func testAnotherAccountIsNotToldOfThem() throws {
        for email in ["kim@example.com", nil] {
            let (account, hasFile) = try adopted(email: email)
            XCTAssertFalse(account.hasWaiting)
            XCTAssertFalse(hasFile)
            XCTAssertEqual(space.defaults.stringArray(forKey: "stremio.pending") ?? [], [])
        }
    }

    func testANewSignInToTheSameAccountKeepsThem() throws {
        let (account, hasFile) = try adopted(email: "Sam@example.com")
        XCTAssertTrue(account.hasWaiting)
        XCTAssertTrue(hasFile)
    }
}

/// Serves made-up films to this Mac only: `/quick…` at once, everything else a little at a time. Goes on where it is asked to.
final class LoopbackFilms: @unchecked Sendable {
    private let listener: NWListener, queue = DispatchQueue(label: "loopback-films"), lock = NSLock()
    private var log: [(path: String, from: Int)] = []
    var seen: [(path: String, from: Int)] { lock.withLock { log } }
    private(set) var port: UInt16 = 0

    init() async throws {
        let rules = NWParameters.tcp
        rules.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: rules)
        listener.newConnectionHandler = { [self] in $0.start(queue: queue); read($0, Data()) }
        listener.start(queue: queue)
        for _ in 0..<100 where (listener.port?.rawValue ?? 0) == 0 { try await Task.sleep(for: .milliseconds(20)) }
        port = try XCTUnwrap(listener.port?.rawValue)
    }
    deinit { listener.cancel() }
    func stop() { listener.cancel() }
    func url(_ path: String) -> String { "http://127.0.0.1:\(port)/\(path)" }

    private func read(_ line: NWConnection, _ so: Data) {
        line.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [self] data, _, done, error in
            let so = so + (data ?? Data())
            guard let text = String(data: so, encoding: .utf8), text.contains("\r\n\r\n") else { if !done, error == nil { read(line, so) }; return }
            let path = text.split(separator: " ").dropFirst().first.map(String.init) ?? ""
            let from = text.lowercased().components(separatedBy: "range: bytes=").dropFirst().first.flatMap { Int($0.prefix { $0.isNumber }) } ?? 0
            lock.withLock { log.append((path, from)) }
            let isQuick = path.contains("quick"), size = isQuick ? 50_000 : 40_000_000
            let part = text.lowercased().contains("range:") ? "Content-Range: bytes \(from)-\(size - 1)/\(size)\r\n" : ""
            let head = "HTTP/1.1 \(part.isEmpty ? "200 OK" : "206 Partial Content")\r\nContent-Type: video/x-matroska\r\nAccept-Ranges: bytes\r\nETag: \"one\"\r\n"
                + "Last-Modified: Mon, 01 Dec 2025 10:00:00 GMT\r\n\(part)Content-Length: \(size - from)\r\nConnection: close\r\n\r\n"
            line.send(content: Data(head.utf8), completion: .contentProcessed { [self] _ in send(line, left: size - from, isQuick) })
        }
    }
    private func send(_ line: NWConnection, left: Int, _ isQuick: Bool) {
        guard left > 0 else { return line.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .idempotent) }
        let n = min(left, 200_000)
        line.send(content: Data(count: n), completion: .contentProcessed { [self] error in
            guard error == nil else { return line.cancel() }
            queue.asyncAfter(deadline: .now() + (isQuick ? 0 : 0.1)) { self.send(line, left: left - n, isQuick) }
        })
    }
}

/// "Wi-Fi only" switched on while a film comes in over mobile data (d150).
@MainActor
final class WifiOnlySwitchTests: XCTestCase {
    func testARunningDownloadLeavesMobileDataAndGoesOnWhereItWas() async throws {
        let store = DownloadStore.shared, was = store.wifiOnly, films = try await LoopbackFilms()
        store.wifiOnly = false
        defer { store.wifiOnly = was; films.stop() }
        let item = try await store.enqueue(meta: MetaItem(id: "test-wifi-" + UUID().uuidString, type: "movie", name: "Film"), video: nil,
                                           stream: AddonStream(name: "Test", url: films.url("slow.mkv")))
        defer { store.delete(item.id) }
        func now() -> DownloadItem? { store.items.first { $0.id == item.id } }
        for _ in 0..<200 where (now()?.bytesReceived ?? 0) < 1_000_000 { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertGreaterThanOrEqual(now()?.bytesReceived ?? 0, 1_000_000, "it runs")
        XCTAssertEqual(films.seen.count, 1)

        store.wifiOnly = true
        for _ in 0..<100 where films.seen.count < 2 { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertEqual(films.seen.count, 2, "the transfer that may use mobile data is over, a new one took its place")
        XCTAssertGreaterThan(films.seen.last?.from ?? 0, 0, "nothing is loaded twice")
        XCTAssertEqual(now()?.state, .downloading)
        try await Task.sleep(for: .seconds(1))
        let then = now()?.bytesReceived ?? 0
        for _ in 0..<50 where (now()?.bytesReceived ?? 0) <= then { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertGreaterThan(now()?.bytesReceived ?? 0, then, "and it comes in")
    }
}

/// What was sent, in words.
private final class Said: @unchecked Sendable {
    private let lock = NSLock()
    private var texts: [String] = []
    var all: [String] { lock.withLock { texts } }
    func count(_ part: String) -> Int { all.filter { $0.contains(part) }.count }
    func add(_ request: URLRequest) {
        var data = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            var piece = [UInt8](repeating: 0, count: 65_536)
            stream.open()
            while case let n = stream.read(&piece, maxLength: piece.count), n > 0 { data.append(contentsOf: piece[..<n]) }
            stream.close()
        }
        lock.withLock { texts.append(String(decoding: data, as: UTF8.self)) }
    }
}

/// Anime finished without a connection (d137).
@MainActor
final class AnimeOutboxTests: XCTestCase {
    fileprivate let noon = Date(timeIntervalSince1970: 1_797_854_400)
    fileprivate var space: ProfileSpace { .current }
    fileprivate func media(_ n: Int) -> MediaRef {
        MediaRef(metaId: "anilist:990001", type: "series", videoId: "anilist:990001:\(n)", name: "Test anime", season: 1, episode: n, isAnime: true)
    }
    override func setUp() async throws {
        TrackerOutbox.update(space) { $0 = TrackerOutbox() }
        AniListStore.shared.adoptShared(.object(["accessToken": .string("made-up"), "userId": .number(1), "userName": .string("Tester"),
                                                "expiresAt": .number(Date().addingTimeInterval(86_400).timeIntervalSince1970 * 1000)]))
    }
    override func tearDown() async throws {
        AniListStore.shared.signOut()
        TrackerOutbox.update(space) { $0 = TrackerOutbox() }
    }

    /// Outside addresses are refused in tests, so this is a phone without a connection.
    func testItWaitsForAConnection() async throws {
        XCTAssertTrue(AniListStore.shared.isConnected)
        TrackerHub.shared.markedWatched(media: media(3))
        for _ in 0..<100 where TrackerOutbox.read(space).items.isEmpty { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertEqual(TrackerOutbox.read(space).items.compactMap(\.target.episode), [3])
    }
}
extension AnimeOutboxTests {
    func testItIsSentOnceThereIsOne() async throws {
        let real = TrackerHTTP.session
        defer { TrackerHTTP.session = real }
        TrackerHTTP.session = StubProtocol.session { _ in .json(503, "") }
        for n in 1...3 { TrackerHub.shared.markedWatched(media: media(n)) }
        for _ in 0..<100 where TrackerOutbox.read(space).items.count < 3 { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(TrackerOutbox.read(space).items.map(\.account), ["tester", "tester", "tester"])
        let said = Said()
        TrackerHTTP.session = StubProtocol.session { request in
            said.add(request)
            return .json(200, #"{"data":{"Media":{"id":990001,"episodes":12,"mediaListEntry":null},"SaveMediaListEntry":{"id":1,"progress":3,"status":"CURRENT"}}}"#)
        }
        TrackerHub.shared.sendWaiting()
        for _ in 0..<100 where !TrackerOutbox.read(space).items.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(TrackerOutbox.read(space).items, [])
        XCTAssertEqual(AniListStore.shared.lastUpdate, "Test anime: episode 3")
        XCTAssertEqual(said.count("Media(id: $id, type: ANIME)"), 1, "one look for the whole show")
        XCTAssertEqual(said.count("SaveMediaListEntry("), 1, "and one change")
        // A show that is new to the lists has them read again. That says nothing about what was watched.
        XCTAssertEqual(said.all.filter { !$0.contains("MediaListCollection") }.count, 2, "nothing else is said")
    }

    func testAListThatCountsUpNeedsOnlyTheFurthest() throws {
        func target(_ n: Int) throws -> TrackerTarget { try XCTUnwrap(TrackerTarget(media: media(n))) }
        var box = TrackerOutbox()
        for n in 1...3 { box.add(.aniList, try target(n), at: noon, account: "a"); box.add(.trakt, try target(n), at: noon, account: "a") }
        XCTAssertEqual(box.inTurn.map { $0.target.episode ?? 0 }, [1, 2, 3, 3, 2, 1])
        let far = try XCTUnwrap(box.items.first { $0.service == .aniList && $0.target.episode == 3 })
        var refused = box
        refused.sent(far, isRefused: true)
        XCTAssertEqual(refused.items.filter { $0.service == .aniList }.compactMap(\.target.episode), [1, 2], "it may be the next season there")
        box.sent(far)
        XCTAssertEqual(box.items.map(\.service), [.trakt, .trakt, .trakt])
    }
}

/// The screen keeps a brightness set by an app, also after the app is gone (d151).
final class HeldBrightnessTests: XCTestCase {
    func testLeavingPutsItBackAndReturningSetsItAgain() {
        var held = HeldBrightness()
        XCTAssertNil(held.leave(), "never touched")
        held.set(0.9, now: 0.4)
        held.set(1, now: 0.9)
        XCTAssertEqual(held.leave(), 0.4)
        XCTAssertEqual(held.back(now: 0.4), 1)
        XCTAssertNil(held.back(now: 1), "only once")
        XCTAssertEqual(held.end(), 0.4)
        XCTAssertNil(held.end())
    }
    func testABrightnessChosenMeanwhileStays() {
        var held = HeldBrightness()
        held.set(1, now: 0.4)
        XCTAssertEqual(held.leave(), 0.4)
        XCTAssertNil(held.back(now: 0.7))
        XCTAssertNil(held.end())
    }
    func testClosedWhileAwayChangesNothing() {
        var held = HeldBrightness()
        held.set(1, now: 0.4)
        _ = held.leave()
        XCTAssertNil(held.end())
    }
}
