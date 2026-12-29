@testable import Harbor
import XCTest

/// What is written to a Stremio account, against a pretend one.
@MainActor
final class StremioWriteTests: XCTestCase {
    @MainActor private final class Pretend {
        var items: [String: [String: Any]] = [:], puts: [[String: Any]] = [], reads = 0, delay = 0.0
        /// What a read answers instead; an error when it is `.some(nil)`.
        var read: (() -> Any?)?, refusesWrites = false, losesAnswers = false
        func answer(_ path: String, _ body: [String: Any]) async throws -> Any {
            if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
            switch path {
            case "datastoreGet":
                reads += 1
                if let read { guard let answer = read() else { throw URLError(.notConnectedToInternet) }; return answer }
                let ids = body["ids"] as? [String] ?? []
                return body["all"] as? Bool == true ? Array(items.values) : ids.compactMap { items[$0] }
            case "datastorePut":
                if refusesWrites { throw URLError(.notConnectedToInternet) }
                for item in body["changes"] as? [[String: Any]] ?? [] { puts.append(item); items[item["_id"] as! String] = item }
                if losesAnswers { throw URLError(.timedOut) }
                return ["success": true]
            default: return NSNull()
            }
        }
    }
    private let show = "ttsw" + UUID().uuidString.prefix(8), pretend = Pretend()
    private var store: LibraryStore { .shared }
    private var account: StremioAccount { .shared }
    private var meta: MetaItem { MetaItem(id: show, type: "series", name: "Test show") }
    private func video(_ n: Int) -> String { "\(show):1:\(n)" }
    private func plays(_ n: Int, finished: Bool = false) {
        store.playbackEnded(media: MediaRef(metaId: show, type: "series", videoId: video(n), name: "Test show", season: 1, episode: n), position: 700, duration: 1500, finished: finished)
    }
    private func record(_ marks: String, ago: Double, episode: Int = 4) -> [String: Any] {
        let at = StremioChange.time(Date().addingTimeInterval(-ago))
        return ["_id": show, "name": "Test show", "type": "series", "removed": false, "temp": false, "_mtime": at, "extra": "kept",
                "state": ["watched": marks, "timeOffset": 400_000, "duration": 1_500_000, "video_id": video(episode), "lastWatched": at, "timesWatched": 3] as [String: Any]]
    }
    private var state: [String: Any] { pretend.items[show]?["state"] as? [String: Any] ?? [:] }
    private func settle(_ puts: Int = 1) async { for _ in 0..<100 where pretend.puts.count < puts || account.hasWaiting { try? await Task.sleep(for: .milliseconds(20)) } }
    private func signIn() { account.adoptShared(.object(["authKey": .string("pretend-key-000000"), "email": .string("test@example.com")]), syncs: false) }
    private func isWhole(_ marks: String = "one", _ line: UInt = #line) {
        XCTAssertEqual(state["watched"] as? String, marks, "marks", line: line)
        XCTAssertEqual(pretend.items[show]?["removed"] as? Bool, false, "still in the library", line: line)
        XCTAssertEqual(pretend.items[show]?["extra"] as? String, "kept", line: line)
        XCTAssertEqual(state["timesWatched"] as? Int, 3, line: line)
    }

    override func setUp() async throws {
        let pretend = pretend
        // What an earlier run was still telling can come back when the simulator installs the app anew. It would be written here too.
        account.signOut()
        StremioAccount.pretend = { try await pretend.answer($0, $1) }
        pretend.items[show] = record("one", ago: 86_400)
    }
    override func tearDown() async throws {
        account.signOut()
        try? await Task.sleep(for: .milliseconds(100))
        StremioAccount.pretend = nil
        store.removeFromHistory(show)
        store.flush()
    }

    /// Marks that arrive for a show from long ago move its record, not its place in Continue Watching (BUG 991).
    func testAnOldShowStaysOldInContinueWatchingWhenMarksArrive() async throws {
        let recent = show + "b"
        defer { store.removeFromHistory(recent) }
        store.playbackEnded(media: MediaRef(metaId: recent, type: "series", videoId: "\(recent):1:2", name: "Another show", season: 1, episode: 2), position: 700, duration: 1500, finished: false)
        signIn()
        for marks in ["one", "two", "three"] {
            var there = record(marks, ago: 40 * 86_400)
            there["_mtime"] = StremioChange.time(Date().addingTimeInterval(5))
            pretend.items[show] = there
            await account.sync()
            let row = ContinueItem.merge(store.continueWatching, []).compactMap { item -> String? in if case .library(let e) = item, [show, recent].contains(e.id) { e.id } else { nil } }
            XCTAssertEqual(row, [recent, show], marks)
        }
    }

    /// Another device, with a clock that runs ahead, took the title off; it is played again here before that time. The place goes
    /// to the account once, not over and over, and everything done with it afterwards still goes (BUG 938).
    func testPlayedAgainBeforeTheTimeItWasTakenOff() async throws {
        // Every wait below ends by itself. Stopping at the first failure would not: XCTest then leaves an async test hanging.
        executionTimeAllowance = 60
        signIn()
        for (n, ahead) in [5.0, 30, 90, 600].enumerated() {
            pretend.delay = 0.01
            pretend.items[show] = record("one", ago: 3600)
            await account.sync()
            let (book, table, _) = LinkCenter.shared.openForCloud(), at = (Date().timeIntervalSince1970 + ahead) * 1000, video = video(10 + n)
            LinkSync.merge(book, table, LinkSync.items(.object(["watch|\(show)|\(video)": .object(["at": .number(at), "v": .null, "h": .number(1)])]), now: at), now: at)
            func plays(at position: Double, finished: Bool = false) {
                store.playbackEnded(media: MediaRef(metaId: show, type: "series", videoId: video, name: "Test show", season: 1, episode: 10 + n), position: position, duration: 1500, finished: finished)
            }
            func sent(_ position: Int, _ line: UInt = #line) async {
                try? await Task.sleep(for: .milliseconds(400))
                XCTAssertEqual(pretend.puts.count, 1, "\(ahead) s, writes", line: line)
                XCTAssertFalse(account.hasWaiting, "\(ahead) s", line: line)
                XCTAssertEqual(state["video_id"] as? String, video, line: line)
                XCTAssertEqual(state["timeOffset"] as? Int, position, "\(ahead) s", line: line)
                XCTAssertEqual(store.entry(show)?.progress?.videoId, video, line: line)
                pretend.puts = []
            }
            // The older place at another episode goes with the series, which the account hears once (BUG 884).
            await settle()
            pretend.puts = []
            plays(at: 700.4567)
            await sent(700_456)
            // Read again, also after the app was closed.
            for _ in 0..<2 { await account.sync() }
            store.flush()
            LibraryStore.useActiveProfile()
            StremioAccount.useActiveProfile()
            // An unsigned build has no keychain to read the sign-in from again. Signed out, nothing would be read or written below.
            if !account.isSignedIn { signIn() }
            let reads = pretend.reads
            for _ in 0..<2 { await account.sync() }
            XCTAssertGreaterThanOrEqual(pretend.reads, reads + 2, "\(ahead) s, read again after it was closed")
            try? await Task.sleep(for: .milliseconds(200))
            XCTAssertEqual(pretend.puts.count, 0, "\(ahead) s, nothing new")
            // A new minute, one more while the first is on its way, and taken off by hand.
            plays(at: 760)
            await sent(760_000)
            pretend.delay = 0.05
            plays(at: 800)
            try? await Task.sleep(for: .milliseconds(20))
            plays(at: 860)
            await settle()
            pretend.delay = 0.01
            try? await Task.sleep(for: .milliseconds(200))
            XCTAssertEqual(state["timeOffset"] as? Int, 860_000, "\(ahead) s")
            XCTAssertLessThanOrEqual(pretend.puts.count, 2, "\(ahead) s")
            pretend.puts = []
            store.hideFromContinue(show)
            await sentOff()
            plays(at: 900)
            await sent(900_000)
            plays(at: 1490, finished: true)
            await sentOff()
            XCTAssertTrue(store.isWatched(metaId: show, videoId: video))
            func sentOff(_ line: UInt = #line) async {
                try? await Task.sleep(for: .milliseconds(300))
                XCTAssertEqual(pretend.puts.count, 1, "\(ahead) s, taken off", line: line)
                XCTAssertEqual(state["timeOffset"] as? Int, 0, "\(ahead) s", line: line)
                pretend.puts = []
            }
        }
    }
    /// An Apple TV marks a record as finished with its episode. The next one, or a place in it, isn't: the TV would go on to the one
    /// after that, tell it, and hear of it as the next one again, further with every sync (BUG 955).
    func testTheNextEpisodeIsNotFinishedAlready() async throws {
        signIn()
        for isNext in [true, false] {
            var there = record("one", ago: 60, episode: 30), ended = there["state"] as! [String: Any]
            (ended["timeOffset"], ended["flaggedWatched"]) = (1_495_000, 1)
            there["state"] = ended
            pretend.items[show] = there
            await account.sync()
            pretend.puts = []
            if isNext {
                let (book, table, _) = LinkCenter.shared.openForCloud(), now = LinkSync.now
                let next: LinkValue = .object(["type": .string("series"), "name": .string("Test show"), "poster": .string(""), "position": .number(0), "duration": .number(0), "next": .bool(true)])
                LinkSync.merge(book, table, ["watch|\(show)|\(video(31))": LinkItem(at: now, v: next)], now: now)
            } else { plays(31) }
            await settle()
            XCTAssertEqual(state["video_id"] as? String, video(31), "\(isNext)")
            XCTAssertEqual((state["timeOffset"] as? NSNumber)?.intValue, isNext ? 1 : 700_000)
            XCTAssertEqual((state["flaggedWatched"] as? NSNumber)?.intValue, 0, "\(isNext)")
            XCTAssertEqual(state["timesWatched"] as? Int, 3, "how often stays")
            store.removeFromHistory(show); await settle(2)
        }
    }
    /// 2 is begun here while another device finishes 12, and 13 was watched here before. The show goes on at 13: without a place here
    /// the other devices would hear that it was taken off, and it would leave them and the account (BUG 947).
    func testTheShowStaysWhenTheNextOneWasWatchedHereBefore() async throws {
        signIn()
        struct Case { var name: String, watched: [Int], offset = 1, isHidden = false, shows: Int? }
        for c in [Case(name: "13 watched", watched: [13], shows: 13), Case(name: "14 too", watched: [13, 14], shows: 13),
                  Case(name: "not watched", watched: [], shows: 13), Case(name: "12 is the last one", watched: [13], offset: 0, shows: nil),
                  Case(name: "taken off here", watched: [13], isHidden: true, shows: nil)] {
            pretend.items[show] = record("one", ago: 3600)
            await account.sync()
            for n in c.watched { plays(n, finished: true) }
            plays(2)
            await settle()
            await account.sync()
            XCTAssertEqual(store.entry(show)?.progress?.videoId, video(2), c.name)
            _ = LinkCenter.shared.openForCloud()
            if c.isHidden { store.hideFromContinue(show); await settle() }
            pretend.puts = []
            try await Task.sleep(for: .milliseconds(30))
            var there = record("one", ago: 0, episode: c.offset == 0 ? 12 : 13), next = there["state"] as! [String: Any]
            (next["timeOffset"], next["duration"], next["timesWatched"]) = (c.offset, c.offset == 0 ? 1_500_000 : 0, 4)
            there["state"] = next
            pretend.items[show] = there
            await account.sync()
            let shown = store.continueWatching.first { $0.id == show }?.progress
            XCTAssertEqual(shown?.videoId, c.shows.map(video), c.name)
            XCTAssertEqual(store.entry(show)?.watched.contains(video(2)), false, "\(c.name): nobody finished 2")
            XCTAssertEqual(LinkCenter.shared.openForCloud().book.items["watch|\(show)|\(video(13))"]?.v["next"]?.bool, c.shows == nil ? nil : true, "\(c.name): what the other devices hear")
            try await Task.sleep(for: .milliseconds(100))
            XCTAssertEqual(pretend.puts.count, 0, "\(c.name): the account keeps what it has")
            store.removeFromHistory(show); await settle()
            pretend.puts = []
        }
    }
    /// Another device is in 2 (or has 5 up next), and 12 is watched here to its end. 13 was watched before, or there is none: nothing
    /// follows, and the show stays where it was, here, in the account and for the other devices (BUG 973).
    func testThePlaceBeforeStaysWhenNothingFollows() async throws {
        signIn()
        struct Case { var name: String, watched: [Int] = [13], isNext = false, last = 20, plays = true, isHidden = false, again = false, shows: Int? }
        for c in [Case(name: "13 watched", shows: 2), Case(name: "finished at once", plays: false, shows: 2), Case(name: "5 up next", isNext: true, shows: 5),
                  Case(name: "12 is the last one", watched: [], last: 12, shows: 2), Case(name: "watched in two goes", again: true, shows: 2),
                  Case(name: "13 not watched", watched: [], shows: 13), Case(name: "taken off before", isHidden: true, shows: nil)] {
            func media(_ n: Int) -> MediaRef { MediaRef(metaId: show, type: "series", videoId: video(n), name: "Test show", season: 1, episode: n) }
            let before = c.isNext ? 5 : 2, at = Date().addingTimeInterval(-3600)
            var there = record("one", ago: 3600, episode: before), spot = there["state"] as! [String: Any]
            if c.isNext { (spot["timeOffset"], spot["duration"]) = (1, 0) }
            there["state"] = spot
            pretend.items[show] = there
            await account.sync()
            store.adoptProgress(meta, WatchProgress(videoId: video(before), position: c.isNext ? 0 : 400, duration: c.isNext ? 0 : 1500, season: 1, episode: before, updatedAt: at, upNext: c.isNext))
            await settle(0)
            if !c.watched.isEmpty { store.setWatched(true, meta: meta, videoIds: c.watched.map(video)); await settle(0) }
            if c.isHidden { store.hideFromContinue(show); await settle(0) }
            _ = LinkCenter.shared.openForCloud()
            try await Task.sleep(for: .milliseconds(20))
            if c.plays { store.playbackProgress(media: media(12), position: 300, duration: 1500) }
            if c.again { store.playbackEnded(media: media(12), position: 700, duration: 1500, finished: false); await settle(0); await account.sync() }
            store.playbackEnded(media: media(12), position: 1490, duration: 1500, finished: true)
            var list = meta
            list.videos = (1...c.last).map { Video(id: video($0), title: "Part \($0)", season: 1, episode: $0, released: "2020-01-01T00:00:00.000Z") }
            await store.findNext(show, lookUp: { _, _ in list }, downloaded: { _, _ in nil })
            await settle(0)
            for look in 0..<2 {
                let p = store.continueWatching.first { $0.id == show }?.progress
                XCTAssertEqual(p?.videoId, c.shows.map(video), "\(c.name): here, look \(look)")
                XCTAssertEqual(p?.position, c.shows.map { $0 == 2 ? 400 : 0 }, "\(c.name): its place, look \(look)")
                XCTAssertEqual((state["timeOffset"] as? NSNumber)?.intValue, c.shows.map { $0 == 2 ? 400_000 : 1 } ?? 0, "\(c.name): the account, look \(look)")
                if let n = c.shows { XCTAssertEqual(state["video_id"] as? String, video(n), "\(c.name): the account, look \(look)") }
                XCTAssertEqual(LinkCenter.shared.openForCloud().book.items.filter { $0.key.hasPrefix("watch|\(show)|") && !$0.value.v.isNull }.map(\.key),
                               c.shows.map { ["watch|\(show)|\(video($0))"] } ?? [], "\(c.name): what the other devices hear")
                await account.sync(); await settle(0)
            }
            XCTAssertTrue(store.isWatched(metaId: show, videoId: video(12)), c.name)
            store.removeFromHistory(show); await settle(0)
        }
    }

    /// Finishing one episode ends only that episode's own place: one begun or up next elsewhere in the show stays, here, in the account and
    /// for the other devices. One iPhone alone finished 12 and began 13; or another one finished 12 and has 13 next. Then 11 is finished here (BUG 974).
    func testFinishingAnEarlierOneLeavesTheOtherPlaceAlone() async throws {
        signIn()
        for isAlone in [true, false] {
            let name = isAlone ? "one iPhone" : "two iPhones"
            func media(_ n: Int) -> MediaRef { MediaRef(metaId: show, type: "series", videoId: video(n), name: "Test show", season: 1, episode: n) }
            var list = meta
            list.videos = (1...20).map { Video(id: video($0), title: "Part \($0)", season: 1, episode: $0, released: "2020-01-01T00:00:00.000Z") }
            func finish(_ n: Int) async {
                store.playbackEnded(media: media(n), position: 1490, duration: 1500, finished: true)
                await store.findNext(show, lookUp: { _, _ in list }, downloaded: { _, _ in nil })
                await settle(0)
            }
            func look(_ n: Int?, _ position: Double?, _ what: String) {
                let p = store.continueWatching.first { $0.id == show }?.progress
                XCTAssertEqual(p?.videoId, n.map(video), "\(name), \(what): here")
                XCTAssertEqual(p?.position, position, "\(name), \(what): its place")
                XCTAssertEqual((state["timeOffset"] as? NSNumber)?.intValue, n.map { _ in position == 0 ? 1 : Int((position ?? 0) * 1000) } ?? 0, "\(name), \(what): the account")
                if let n { XCTAssertEqual(state["video_id"] as? String, video(n), "\(name), \(what): the account") }
                XCTAssertEqual(LinkCenter.shared.openForCloud().book.items.filter { $0.key.hasPrefix("watch|\(show)|") && !$0.value.v.isNull }.map(\.key),
                               n.map { ["watch|\(show)|\(video($0))"] } ?? [], "\(name), \(what): the other devices")
            }
            if isAlone {
                await finish(12)
                store.playbackEnded(media: media(13), position: 400, duration: 1500, finished: false)
                await settle(0)
            } else {
                store.playbackEnded(media: media(12), position: 300, duration: 1500, finished: false)
                await settle(0)
                try await Task.sleep(for: .milliseconds(20))
                store.setWatched(true, meta: meta, videoIds: [video(12)])
                store.adoptProgress(meta, WatchProgress(videoId: video(13), position: 0, duration: 0, season: 1, episode: 13, updatedAt: Date(), upNext: true))
                await settle(0)
            }
            _ = LinkCenter.shared.openForCloud()
            await account.sync()
            try await Task.sleep(for: .milliseconds(20))
            await finish(11)
            for n in 1...2 { look(13, isAlone ? 400 : 0, "11 finished, look \(n)"); await account.sync(); await settle(0) }
            // Its own end is still the end, and the old place doesn't come back from anywhere.
            try await Task.sleep(for: .milliseconds(20))
            await finish(13)
            for n in 1...2 { look(14, 0, "13 finished, look \(n)"); await account.sync(); await settle(0) }
            // Taken off with nothing begun: finishing 11 again brings nothing back.
            store.hideFromContinue(show); await settle(0)
            try await Task.sleep(for: .milliseconds(20))
            await finish(11)
            for n in 1...2 { look(nil, nil, "taken off, look \(n)"); await account.sync(); await settle(0) }
            store.removeFromHistory(show); await settle(0)
        }
    }

    /// The Apple TV or a computer finished 12: the account still has the show there, almost at the end, and 12 is ticked here. 11 is finished
    /// here: 13 is next, everywhere. With 12 the last one there is nothing left, in the account either (BUG 974).
    func testTheOneAfterAnEpisodeWatchedElsewhereIsNext() async throws {
        signIn()
        await account.sync()
        for (name, last, watched, shows) in [("13 is next", 20, [12], 13), ("13 was watched too", 20, [12, 13], 14), ("12 is the last one", 12, [12], nil)] as [(String, Int, [Int], Int?)] {
            func media(_ n: Int) -> MediaRef { MediaRef(metaId: show, type: "series", videoId: video(n), name: "Test show", season: 1, episode: n) }
            store.removeFromHistory(show); await settle(0)
            store.setWatched(true, meta: meta, videoIds: watched.map(video))
            await settle(0)
            var there = record("one", ago: 0, episode: 12), spot = there["state"] as! [String: Any]
            spot["timeOffset"] = 1_490_000
            there["state"] = spot
            pretend.items[show] = there
            await account.sync(); await settle(0)
            XCTAssertNil(store.continueWatching.first { $0.id == show }, "\(name): 12 is over here")
            _ = LinkCenter.shared.openForCloud()
            try await Task.sleep(for: .milliseconds(20))
            store.playbackEnded(media: media(11), position: 1490, duration: 1500, finished: true)
            var list = meta
            list.videos = (1...last).map { Video(id: video($0), title: "Part \($0)", season: 1, episode: $0, released: "2020-01-01T00:00:00.000Z") }
            await store.findNext(show, lookUp: { _, _ in list }, downloaded: { _, _ in nil })
            await settle(0)
            for look in 1...2 {
                XCTAssertEqual(store.continueWatching.first { $0.id == show }?.progress?.videoId, shows.map(video), "\(name): here, look \(look)")
                XCTAssertEqual((state["timeOffset"] as? NSNumber)?.intValue, shows == nil ? 0 : 1, "\(name): the account, look \(look)")
                if let shows { XCTAssertEqual(state["video_id"] as? String, video(shows), "\(name): the account, look \(look)") }
                await account.sync(); await settle(0)
            }
            store.removeFromHistory(show); await settle(0)
        }
    }

    /// 12 was watched before. 11 is begun or up next from another device, or was begun here before Pier was closed (what was before that is
    /// not known any more), and is finished here: the first unwatched one is next, not nothing. All watched: the show is over.
    func testAnEpisodeThatWasThePlaceAlreadyIsFollowedByTheFirstUnwatched() async throws {
        signIn()
        await account.sync()
        for (name, isNext, plays, last, shows) in [("begun elsewhere", false, false, 20, 13), ("begun elsewhere, watched on", false, true, 20, 13),
                                                   ("next from elsewhere", true, true, 20, 13), ("all watched", false, true, 12, nil)] as [(String, Bool, Bool, Int, Int?)] {
            store.removeFromHistory(show); await settle(0)
            let ref = MediaRef(metaId: show, type: "series", videoId: video(11), name: "Test show", season: 1, episode: 11)
            store.setWatched(true, meta: meta, videoIds: last == 12 ? (1...12).filter { $0 != 11 }.map(video) : [video(12)])
            await settle(0)
            store.adoptProgress(meta, WatchProgress(videoId: video(11), position: isNext ? 0 : 400, duration: isNext ? 0 : 1500, season: 1, episode: 11, updatedAt: Date(), upNext: isNext))
            await settle(0); await account.sync()
            try await Task.sleep(for: .milliseconds(20))
            if plays { store.playbackProgress(media: ref, position: 700, duration: 1500) }
            store.playbackEnded(media: ref, position: 1490, duration: 1500, finished: true)
            var list = meta
            list.videos = (1...last).map { Video(id: video($0), title: "Part \($0)", season: 1, episode: $0, released: "2020-01-01T00:00:00.000Z") }
            await store.findNext(show, lookUp: { _, _ in list }, downloaded: { _, _ in nil })
            await settle(0)
            for look in 1...2 {
                XCTAssertEqual(store.continueWatching.first { $0.id == show }?.progress?.videoId, shows.map(video), "\(name): here, look \(look)")
                XCTAssertEqual((state["timeOffset"] as? NSNumber)?.intValue, shows == nil ? 0 : 1, "\(name): the account, look \(look)")
                if let shows { XCTAssertEqual(state["video_id"] as? String, video(shows), "\(name): the account, look \(look)") }
                await account.sync(); await settle(0)
            }
        }
        store.removeFromHistory(show); await settle(0)
    }

    /// The last episode is finished, but not all before it were watched: the show stays, where it was begun last, or at the first
    /// unwatched one after one that was ticked before. Earlier ones that were never ticked are not offered. What was before isn't known here: 20 was begun on another device, as after Pier was closed. One with
    /// nothing of that left leaves, and one that was taken off (BUG 977).
    func testFinishingTheLastOneKeepsAShowWithUnwatchedEpisodes() async throws {
        signIn()
        await account.sync()
        struct Case { var name: String, watched: [Int] = [], begun: Int?, isOff = false, isFresh = false, shows: Int? }
        for c in [Case(name: "16 begun", watched: Array(1...5), begun: 16, shows: 16), Case(name: "nothing begun", watched: Array(1...5), begun: nil, shows: 6),
                  Case(name: "16 begun, then taken off", watched: Array(1...5), begun: 16, isOff: true, shows: 6),
                  Case(name: "all watched", watched: Array(1...19), begun: nil, shows: nil),
                  Case(name: "1 to 18 never ticked", watched: [19], begun: nil, shows: nil), Case(name: "nothing ticked", begun: nil, shows: nil),
                  Case(name: "nothing ticked, 16 begun", begun: 16, shows: 16), Case(name: "3 and 19 ticked", watched: [3, 19], begun: nil, shows: 4),
                  Case(name: "taken off, then 20 at once", watched: Array(1...5), begun: 16, isOff: true, isFresh: true, shows: nil)] {
            store.removeFromHistory(show); await settle(0)
            func ref(_ n: Int) -> MediaRef { MediaRef(metaId: show, type: "series", videoId: video(n), name: "Test show", season: 1, episode: n) }
            if !c.watched.isEmpty { store.setWatched(true, meta: meta, videoIds: c.watched.map(video)); await settle(0) }
            if let n = c.begun { store.playbackEnded(media: ref(n), position: 400, duration: 1500, finished: false); await settle(0) }
            if c.isOff { store.hideFromContinue(show); await settle(0) }
            try await Task.sleep(for: .milliseconds(20))
            if !c.isFresh {
                store.adoptProgress(meta, WatchProgress(videoId: video(20), position: 300, duration: 1500, season: 1, episode: 20, updatedAt: Date()))
                await settle(0); await account.sync()
                try await Task.sleep(for: .milliseconds(20))
                store.playbackProgress(media: ref(20), position: 700, duration: 1500)
            }
            store.playbackEnded(media: ref(20), position: 1490, duration: 1500, finished: true)
            var list = meta
            list.videos = (1...20).map { Video(id: video($0), title: "Part \($0)", season: 1, episode: $0, released: "2020-01-01T00:00:00.000Z") }
            await store.findNext(show, lookUp: { _, _ in list }, downloaded: { _, _ in nil })
            await settle(0)
            for look in 1...2 {
                let p = store.continueWatching.first { $0.id == show }?.progress
                XCTAssertEqual(p?.videoId, c.shows.map(video), "\(c.name): here, look \(look)")
                XCTAssertEqual(p?.position, c.shows.map { $0 == 16 ? 400 : 0 }, "\(c.name): its place, look \(look)")
                XCTAssertEqual((state["timeOffset"] as? NSNumber)?.intValue, c.shows.map { $0 == 16 ? 400_000 : 1 } ?? 0, "\(c.name): the account, look \(look)")
                if let n = c.shows { XCTAssertEqual(state["video_id"] as? String, video(n), "\(c.name): the account, look \(look)") }
                await account.sync(); await settle(0)
            }
        }
        store.removeFromHistory(show); await settle(0)
    }

    /// An old place this iPhone remembers never comes back over what another device did since: went on elsewhere in the show, finished that
    /// episode or took the show off. Done before that episode was begun here, or after;
    /// heard of before the finish here, by it, or only after it, from the account or from the link (BUG 980).
    func testThePlaceBeforeNeverBeatsWhatAnotherDeviceDidSince() async throws {
        signIn()
        enum Act { case begins(Int), finishes, takesOff }
        enum Heard: CaseIterable { case beforeItWasBegun, offline, before, atTheFinish, later, linkBefore, linkLater }
        for (name, act, shows) in [("went on at 30", .begins(30), 30), ("finished it", .finishes, 23), ("took it off", .takesOff, nil)] as [(String, Act, Int?)] {
            for heard in Heard.allCases {
                for (last, own) in [(60, 60), (60, 11)] {
                    let what = "\(name), \(heard), \(own) finished here"
                    store.removeFromHistory(show); await settle(0)
                    func ref(_ n: Int) -> MediaRef { MediaRef(metaId: show, type: "series", videoId: video(n), name: "Test show", season: 1, episode: n) }
                    var list = meta
                    list.videos = (1...last).map { Video(id: video($0), title: "Part \($0)", season: 1, episode: $0, released: "2020-01-01T00:00:00.000Z") }
                    pretend.items[show] = record("one", ago: 3600, episode: 22)
                    await account.sync()
                    store.setWatched(true, meta: meta, videoIds: [video(12)]); await settle(0)
                    store.adoptProgress(meta, WatchProgress(videoId: video(22), position: 400, duration: 1500, season: 1, episode: 22, updatedAt: Date().addingTimeInterval(-3600)))
                    await settle(0); await account.sync()
                    let (book, table, _) = LinkCenter.shared.openForCloud()
                    try await Task.sleep(for: .milliseconds(20))
                    let isFirst = heard == .beforeItWasBegun || heard == .offline
                    if !isFirst { store.playbackEnded(media: ref(own), position: 300, duration: 1500, finished: false); await settle(0) }
                    try await Task.sleep(for: .milliseconds(20))
                    let at = Date(), ticked: WatchedTicks.Shelf = ["seen|\(show)|1": ["22": at.timeIntervalSince1970]]
                    func elsewhere() {
                        if heard == .linkBefore || heard == .linkLater {
                            let ms = (at.timeIntervalSince1970 * 1000).rounded()
                            func row(_ n: Int, _ next: Bool) -> LinkValue {
                                .object(["at": .number(ms), "v": .object(["type": .string("series"), "name": .string("Test show"), "position": .number(next ? 0 : 200), "duration": .number(next ? 0 : 1500)].merging(next ? ["next": .bool(true)] : [:]) { a, _ in a })])
                            }
                            var rows: [String: LinkValue] = ["watch|\(show)|\(video(22))": .object(["at": .number(ms), "v": .null])]
                            switch act {
                            case .begins(let n): rows["watch|\(show)|\(video(n))"] = row(n, false)
                            case .finishes:
                                store.adoptTicks(ticked)
                                rows["watch|\(show)|\(video(23))"] = row(23, true)
                            case .takesOff: rows["watch|\(show)|\(video(own))"] = .object(["at": .number(ms), "v": .null, "h": .number(1)])
                            }
                            LinkSync.merge(book, table, LinkSync.items(.object(rows), now: ms), now: ms)
                        }
                        // That device writes it to the account too.
                        do {
                            var there = pretend.items[show] ?? [:], spot = there["state"] as? [String: Any] ?? [:]
                            (there["_mtime"], spot["lastWatched"]) = (StremioChange.time(at), StremioChange.time(at))
                            switch act {
                            case .begins(let n): (spot["video_id"], spot["timeOffset"], spot["duration"]) = (video(n), 200_000, 1_500_000)
                            case .finishes: (spot["video_id"], spot["timeOffset"], spot["duration"]) = (video(23), 1, 0); store.adoptTicks(ticked)
                            case .takesOff: spot["timeOffset"] = 0
                            }
                            there["state"] = spot
                            pretend.items[show] = there
                        }
                    }
                    if heard == .before || heard == .linkBefore || isFirst { elsewhere() }
                    if heard == .offline { (pretend.read, pretend.refusesWrites) = ({ nil }, true) }
                    if isFirst {
                        try await Task.sleep(for: .milliseconds(20))
                        store.playbackEnded(media: ref(own), position: 300, duration: 1500, finished: false)
                        try await Task.sleep(for: .milliseconds(100))
                    }
                    if heard == .before { await account.sync() }
                    if heard == .atTheFinish { elsewhere() }
                    if heard == .later { (pretend.read, pretend.refusesWrites) = ({ nil }, true) }
                    try await Task.sleep(for: .milliseconds(20))
                    store.playbackEnded(media: ref(own), position: 1490, duration: 1500, finished: true)
                    await store.findNext(show, lookUp: { _, _ in list }, downloaded: { _, _ in nil })
                    if heard == .later { try await Task.sleep(for: .milliseconds(100)); (pretend.read, pretend.refusesWrites) = (nil, false); elsewhere(); await account.sync() }
                    if heard == .offline { try await Task.sleep(for: .milliseconds(100)); (pretend.read, pretend.refusesWrites) = (nil, false); await account.sync() }
                    await settle(0)
                    if heard == .linkLater { elsewhere(); await settle(0) }
                    for look in 1...2 {
                        await store.findNext(show, lookUp: { _, _ in list }, downloaded: { _, _ in nil })
                        await account.sync(); await settle(0)
                        XCTAssertEqual(store.continueWatching.first { $0.id == show }?.progress?.videoId, shows.map(video), "\(what): here, look \(look)")
                        XCTAssertEqual(((state["timeOffset"] as? NSNumber)?.intValue ?? 0) > 0, shows != nil, "\(what): the account, look \(look)")
                        if let shows { XCTAssertEqual(state["video_id"] as? String, video(shows), "\(what): the account, look \(look)") }
                        XCTAssertEqual(LinkCenter.shared.openForCloud().book.items.filter { $0.key.hasPrefix("watch|\(show)|") && !$0.value.v.isNull }.map(\.key),
                                       shows.map { ["watch|\(show)|\(video($0))"] } ?? [], "\(what): the other devices, look \(look)")
                    }
                    XCTAssertTrue(store.isWatched(metaId: show, videoId: video(own)), what)
                }
            }
        }
        store.removeFromHistory(show); await settle(0)
    }

    /// A show that went back to an earlier place and was then taken off here: what another device begins after that is its place, here and in
    /// the account, and until then it stays off (BUG 980).
    func testAPlaceGoneBackToAndTakenOffEndsNoLaterOne() async throws {
        signIn()
        store.removeFromHistory(show); await settle(0)
        var list = meta
        list.videos = (1...60).map { Video(id: video($0), title: "Part \($0)", season: 1, episode: $0, released: "2020-01-01T00:00:00.000Z") }
        let last = MediaRef(metaId: show, type: "series", videoId: video(60), name: "Test show", season: 1, episode: 60)
        pretend.items[show] = record("one", ago: 3600, episode: 22)
        await account.sync()
        store.adoptProgress(meta, WatchProgress(videoId: video(22), position: 400, duration: 1500, season: 1, episode: 22, updatedAt: Date().addingTimeInterval(-3600)))
        await settle(0); await account.sync()
        store.playbackEnded(media: last, position: 300, duration: 1500, finished: false); await settle(0)
        try await Task.sleep(for: .milliseconds(20))
        store.playbackEnded(media: last, position: 1490, duration: 1500, finished: true)
        await store.findNext(show, lookUp: { _, _ in list }, downloaded: { _, _ in nil })
        await settle(0); await account.sync()
        func place() -> String? { store.continueWatching.first { $0.id == show }?.progress?.videoId }
        XCTAssertEqual(place(), video(22))
        store.hideFromContinue(show); await settle(0)
        for look in 1...2 {
            await account.sync(); await settle(0)
            XCTAssertNil(place(), "taken off, look \(look)")
            XCTAssertEqual((state["timeOffset"] as? NSNumber)?.intValue, 0, "taken off in the account, look \(look)")
        }
        try await Task.sleep(for: .milliseconds(20))
        var there = pretend.items[show] ?? [:], spot = there["state"] as? [String: Any] ?? [:]
        (there["_mtime"], spot["lastWatched"]) = (StremioChange.time(Date()), StremioChange.time(Date()))
        (spot["video_id"], spot["timeOffset"], spot["duration"]) = (video(30), 200_000, 1_500_000)
        there["state"] = spot
        pretend.items[show] = there
        for look in 1...2 {
            await account.sync(); await settle(0)
            // So soon after it was taken off here it isn't shown again yet, but nothing older is either.
            XCTAssertNotEqual(place(), video(22), "here, look \(look)")
            XCTAssertEqual(state["video_id"] as? String, video(30), "the account, look \(look)")
            XCTAssertEqual((state["timeOffset"] as? NSNumber)?.intValue, 200_000, "the account, look \(look)")
        }
        store.removeFromHistory(show); await settle(0)
    }

    /// The place a show had before is an episode that was watched here already, as when another device only got that far now: the show doesn't go
    /// back there, and the one after what was finished is next (BUG 980).
    func testAPlaceWatchedHereAlreadyDoesNotStopTheNextOne() async throws {
        signIn()
        store.removeFromHistory(show); await settle(0)
        var list = meta
        list.videos = (1...60).map { Video(id: video($0), title: "Part \($0)", season: 1, episode: $0, released: "2020-01-01T00:00:00.000Z") }
        func ref(_ n: Int) -> MediaRef { MediaRef(metaId: show, type: "series", videoId: video(n), name: "Test show", season: 1, episode: n) }
        pretend.items[show] = record("one", ago: 3600, episode: 13)
        await account.sync()
        store.playbackEnded(media: ref(13), position: 1490, duration: 1500, finished: true); await settle(0)
        try await Task.sleep(for: .milliseconds(20))
        store.adoptProgress(meta, WatchProgress(videoId: video(13), position: 0, duration: 0, season: 1, episode: 13, updatedAt: Date(), upNext: true))
        XCTAssertEqual(store.entry(show)?.progress?.videoId, video(13))
        try await Task.sleep(for: .milliseconds(20))
        store.playbackEnded(media: ref(2), position: 300, duration: 1500, finished: false); await settle(0)
        try await Task.sleep(for: .milliseconds(20))
        store.playbackEnded(media: ref(2), position: 1490, duration: 1500, finished: true)
        await store.findNext(show, lookUp: { _, _ in list }, downloaded: { _, _ in nil })
        for look in 1...2 {
            await account.sync(); await settle(0)
            XCTAssertEqual(store.continueWatching.first { $0.id == show }?.progress?.videoId, video(3), "here, look \(look)")
            XCTAssertEqual(state["video_id"] as? String, video(3), "the account, look \(look)")
        }
        store.removeFromHistory(show); await settle(0)
    }

    /// An episode is left in the middle, another one is finished, and Pier is closed before the one after that is found: opened again, that one
    /// is next all the same, not the place the show went back to meanwhile (af50d5c's rows a to j). What was begun since stays.
    func testClosedBeforeTheNextOneIsFound() async throws { try await closedBefore(isLast: false) }
    /// The same when it was the last episode: then the show stays at the one that was left.
    func testClosedAfterTheLastOne() async throws { try await closedBefore(isLast: true) }

    private func closedBefore(isLast: Bool) async throws {
        signIn()
        func ref(_ n: Int) -> MediaRef { MediaRef(metaId: show, type: "series", videoId: video(n), name: "Test show", season: 1, episode: n) }
        var list = meta
        list.videos = (1...(isLast ? 6 : 60)).map { Video(id: video($0), title: "Part \($0)", season: 1, episode: $0, released: "2020-01-01T00:00:00.000Z") }
        func open(_ isOnline: Bool) { (pretend.read, pretend.refusesWrites) = (isOnline ? nil : { nil }, !isOnline) }
        for isOffline in [true, false] {
            for isClosed in [true, false] {
                for isTheirs in [false, true] {
                    for isTicked in [false, true] {
                        for goesOn in [false, true] {
                            let what = "\(isOffline ? "offline" : "online"), \(isClosed ? "closed" : "open"), 5 left \(isTheirs ? "elsewhere" : "here"), 4 ticked \(isTicked), 20 begun since \(goesOn)"
                            store.removeFromHistory(show); await settle(0)
                            pretend.items[show] = record("one", ago: 3600, episode: isTheirs ? 5 : 3)
                            await account.sync()
                            if isTicked { store.setWatched(true, meta: meta, videoIds: [video(4)]) }
                            if !isTheirs { store.playbackEnded(media: ref(5), position: 400, duration: 1500, finished: false) }
                            await settle(0); await account.sync()
                            XCTAssertEqual(store.entry(show)?.progress?.videoId, video(5), "\(what): before")
                            if isOffline { open(false) }
                            try await Task.sleep(for: .milliseconds(20))
                            store.playbackEnded(media: ref(6), position: 300, duration: 1500, finished: false)
                            try await Task.sleep(for: .milliseconds(20))
                            store.playbackEnded(media: ref(6), position: 1490, duration: 1500, finished: true)
                            try await Task.sleep(for: .milliseconds(20))
                            func close() { store.flush(); LibraryStore.useActiveProfile(); StremioAccount.useActiveProfile() }
                            if isClosed { close(); signIn() }
                            if goesOn { store.playbackEnded(media: ref(20), position: 200, duration: 1500, finished: false) }
                            open(true)
                            await store.findNext(show, lookUp: { _, _ in list }, downloaded: { _, _ in nil })
                            let shows = goesOn ? 20 : isLast ? 5 : 7
                            for look in 1...2 {
                                await account.sync(); await settle(0)
                                XCTAssertEqual(store.continueWatching.first { $0.id == show }?.progress?.videoId, video(shows), "\(what): here, look \(look)")
                                XCTAssertEqual(state["video_id"] as? String, video(shows), "\(what): the account, look \(look)")
                                XCTAssertGreaterThan((state["timeOffset"] as? NSNumber)?.intValue ?? 0, 0, "\(what): the account, look \(look)")
                            }
                            XCTAssertTrue(store.isWatched(metaId: show, videoId: video(6)), what)
                        }
                    }
                }
            }
        }
        store.removeFromHistory(show); await settle(0)
    }

    /// Kept as it was: with clocks that agree every place of an evening is written, once each.
    func testAnEveningIsWrittenOnceEach() async {
        signIn()
        await account.sync()
        for n in 1...30 {
            store.playbackEnded(media: MediaRef(metaId: show, type: "series", videoId: video(5 + n / 10), name: "Test show", season: 1, episode: 5 + n / 10), position: Double(n % 10) * 60 + 30.3, duration: 1500, finished: false)
            await settle(n)
            if n % 7 == 0 { await account.sync() }
        }
        try? await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(pretend.puts.count, 30)
    }

    func testPlayedBeforeTheLibraryIsHere() async {
        signIn()
        pretend.delay = 0.1
        let first = Task { await account.sync() }
        try? await Task.sleep(for: .milliseconds(120))
        plays(5)
        await first.value
        await settle()
        isWhole()
        XCTAssertEqual(state["video_id"] as? String, video(5), "and the place arrives")
    }
    func testPlayedAfterAFirstReadThatFailed() async {
        signIn()
        pretend.read = { nil }
        await account.sync()
        plays(5)
        try? await Task.sleep(for: .milliseconds(100))
        XCTAssertTrue(pretend.puts.isEmpty)
        XCTAssertTrue(account.hasWaiting)
        pretend.read = nil
        await account.sync()
        await settle()
        isWhole()
        XCTAssertEqual(state["video_id"] as? String, video(5))
    }
    /// The whole library empty, this title missing in it, or without its state.
    func testAnOddAnswerForAKnownTitle() async {
        signIn()
        await account.sync()
        let bare = pretend.items[show]!.filter { $0.key != "state" }
        let odd: [[[String: Any]]] = [[], [["_id": "ttother", "state": [String: Any]()]], [bare]]
        for (n, odd) in odd.enumerated() {
            pretend.read = { odd }
            await account.sync()
            pretend.read = nil
            plays(5 + n)
            await settle(n + 1)
            isWhole()
            XCTAssertEqual(state["video_id"] as? String, video(5 + n))
        }
    }
    func testANewTitleIsStillSent() async {
        pretend.items = [:]
        signIn()
        await account.sync()
        plays(1)
        await settle()
        XCTAssertEqual(state["video_id"] as? String, video(1))
        XCTAssertEqual(pretend.items[show]?["removed"] as? Bool, true)
        XCTAssertEqual(pretend.items[show]?["temp"] as? Bool, true)
        XCTAssertFalse(account.hasWaiting)
    }

    // MARK: What other devices wrote in between

    func testOnlyWhatWasDoneHereIsWritten() async {
        signIn()
        await account.sync()
        pretend.items[show] = record("two", ago: 60, episode: 6)
        plays(5)
        await settle()
        isWhole("two")
        XCTAssertEqual(state["video_id"] as? String, video(5))
        pretend.items[show] = record("three", ago: -5, episode: 5)
        store.setWatched(true, meta: meta, videoIds: [video(7)])
        await settle(1)
        isWhole("three")
        // Off the watchlist: only that.
        XCTAssertFalse(store.toggleWatchlist(meta))
        await settle(2)
        XCTAssertEqual(pretend.items[show]?["removed"] as? Bool, true)
        XCTAssertEqual(state["watched"] as? String, "three")
    }
    /// A place that waited: over an older one with the marks kept, never over a newer one.
    func testAPlaceThatWaited() async {
        signIn()
        await account.sync()
        pretend.refusesWrites = true
        plays(5)
        try? await Task.sleep(for: .milliseconds(100))
        plays(5)
        try? await Task.sleep(for: .milliseconds(100))
        pretend.refusesWrites = false
        pretend.items[show] = record("two", ago: 60)
        await account.sync()
        await settle()
        isWhole("two")
        XCTAssertEqual(state["video_id"] as? String, video(5))
        XCTAssertEqual(pretend.puts.count, 1, "two that waited go as one")

        pretend.refusesWrites = true
        plays(6)
        try? await Task.sleep(for: .milliseconds(100))
        pretend.refusesWrites = false
        pretend.items[show] = record("three", ago: -30, episode: 8)
        await account.sync()
        for _ in 0..<50 where account.hasWaiting { try? await Task.sleep(for: .milliseconds(20)) }
        isWhole("three")
        XCTAssertEqual(state["video_id"] as? String, video(8), "watched further elsewhere since")
        XCTAssertEqual(store.entry(show)?.progress?.videoId, video(8), "and here it is known too")
        XCTAssertFalse(account.hasWaiting)
    }
    /// A player left paused and closed later without a touch: that place is as old as it is, and one watched elsewhere since stays.
    func testAnUntouchedPausedPlayerIsNothingNew() async {
        func paused() { store.adoptProgress(meta, WatchProgress(videoId: video(5), position: 700, duration: 1500, season: 1, episode: 5, updatedAt: Date().addingTimeInterval(-1000))) }
        signIn()
        await account.sync()
        pretend.items[show] = record("one", ago: 5000)
        await account.sync()
        paused()
        await settle()
        XCTAssertEqual(state["video_id"] as? String, video(5))
        pretend.items[show] = record("two", ago: 300, episode: 8)
        plays(5)
        await settle()
        isWhole("two")
        XCTAssertEqual(state["video_id"] as? String, video(8), "watched elsewhere since")
        XCTAssertEqual(store.entry(show)?.progress?.videoId, video(8), "and here it is known now")
        // Further on in it is new.
        store.removeFromHistory(show)
        pretend.items[show] = record("one", ago: 5000)
        await account.sync()
        paused()
        await settle()
        pretend.items[show] = record("two", ago: 300, episode: 8)
        store.playbackEnded(media: MediaRef(metaId: show, type: "series", videoId: video(5), name: "Test show", season: 1, episode: 5), position: 760, duration: 1500, finished: false)
        await settle()
        XCTAssertEqual(state["video_id"] as? String, video(5))
        XCTAssertEqual(state["timeOffset"] as? Int, 760_000)
    }
    /// Coming back to the app reads nothing while a player is open, so closing it does.
    func testTheAccountIsReadWhenThePlayerCloses() async {
        signIn()
        await account.sync()
        pretend.items[show] = record("two", ago: 300, episode: 8)
        let reads = pretend.reads
        await StremioAccount.playerClosed(after: .zero)
        try? await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(pretend.reads, reads, "just read")
        ProfileSpace.current.defaults.set(Date().addingTimeInterval(-3600), forKey: "stremio.lastSync")
        StremioAccount.useActiveProfile()
        // An unsigned build has no keychain to read the sign-in from again.
        if !account.isSignedIn { signIn() }
        await StremioAccount.playerClosed(after: .zero)
        for _ in 0..<50 where store.entry(show)?.progress?.videoId != video(8) { try? await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(store.entry(show)?.progress?.videoId, video(8))
    }
    /// Finishing an episode takes that place away, not one in an episode the account went on to.
    func testFinishedHereAndWentOnElsewhere() async {
        signIn()
        await account.sync()
        pretend.items[show] = record("two", ago: 60, episode: 8)
        plays(4, finished: true)
        await settle(0)
        isWhole("two")
        XCTAssertEqual(state["video_id"] as? String, video(8))
        XCTAssertEqual(state["timeOffset"] as? Int, 400_000)
        plays(8, finished: true)
        await settle()
        XCTAssertEqual(state["timeOffset"] as? Int, 0)
        isWhole("two")
    }
    func testOneWriteAtATimeInOrder() async {
        signIn()
        await account.sync()
        pretend.delay = 0.05
        for n in 5...8 { plays(n) }
        await settle(4)
        XCTAssertEqual(pretend.puts.compactMap { ($0["state"] as? [String: Any])?["video_id"] as? String }, (5...8).map(video))
        let times = pretend.puts.compactMap { $0["_mtime"] as? String }
        XCTAssertEqual(times, times.sorted())
        isWhole()
    }
    /// Finishing one and finding the next are noted in the same instant. The next one has to arrive, also when it is found
    /// while the first is still on its way.
    func testTheNextOneFoundAtOnceArrives() async {
        await nextArrives { plays(4, finished: true) }
    }
    /// The same for a season marked at once, of a show on the list that was never played.
    func testTheNextOneAfterAMarkedSeasonArrives() async {
        pretend.items[show]?["state"] = ["watched": "one", "timeOffset": 0, "duration": 0, "video_id": "", "timesWatched": 3] as [String: Any]
        await nextArrives { store.setWatched(true, meta: meta, videoIds: (1...4).map(video)) }
    }
    private func nextArrives(_ done: () -> Void, line: UInt = #line) async {
        signIn()
        await account.sync()
        pretend.delay = 0.05
        var list = meta
        list.videos = (1...5).map { Video(id: video($0), title: "Part \($0)", season: 1, episode: $0, released: "2020-01-0\($0)T00:00:00.000Z") }
        done()
        await store.findNext(show, lookUp: { _, _ in list }, downloaded: { _, _ in nil })
        XCTAssertEqual(store.entry(show)?.progress?.videoId, video(5), "found here", line: line)
        XCTAssertEqual(pretend.puts.count, 0, "the first is still on its way", line: line)
        await settle()
        XCTAssertEqual(state["video_id"] as? String, video(5), "in the account", line: line)
        XCTAssertEqual(state["timeOffset"] as? Int, 1, line: line)
        XCTAssertEqual(store.entry(show)?.progress?.videoId, video(5), "still here", line: line)
        isWhole("one", line)
    }
    /// Finished, marked or taken off offline: an older place goes, one from later stays. The same for a film.
    func testDoneOfflineAndWatchedAgainElsewhere() async {
        for (n, later) in [false, true, false, true, false, true].enumerated() {
            let isFilm = n >= 4, video = isFilm ? show : video(4)
            func there(_ ago: Double) { var item = record("one", ago: ago); if isFilm { item["type"] = "movie"; var s = state; s["watched"] = "one"; s["timesWatched"] = 3; s["video_id"] = show; s["timeOffset"] = 400_000; s["duration"] = 1_500_000; s["lastWatched"] = item["_mtime"]; item["state"] = s }; pretend.items[show] = item }
            account.signOut(); store.removeFromHistory(show); if store.isInWatchlist(show) { store.adoptWatchlist(meta, false) }; store.removeFromHistory(show)
            there(86_400)
            signIn()
            await account.sync()
            XCTAssertEqual(store.entry(show)?.progress?.videoId, video, "\(n)")
            pretend.refusesWrites = true
            if n / 2 == 1 { store.hideFromContinue(show) } else {
                store.playbackEnded(media: MediaRef(metaId: show, type: isFilm ? "movie" : "series", videoId: video, name: "Test show", season: isFilm ? nil : 1, episode: isFilm ? nil : 4),
                                    position: 1500, duration: 1500, finished: true)
            }
            try? await Task.sleep(for: .milliseconds(100))
            XCTAssertTrue(account.hasWaiting)
            pretend.refusesWrites = false
            there(later ? -5 : 60)
            await account.sync()
            for _ in 0..<50 where account.hasWaiting { try? await Task.sleep(for: .milliseconds(20)) }
            XCTAssertFalse(account.hasWaiting)
            XCTAssertEqual(state["timeOffset"] as? Int, later ? 400_000 : 0, "\(n)")
            isWhole()
            XCTAssertEqual(store.continueWatching.contains { $0.id == show }, later, "\(n)")
        }
    }
    /// A linked TV says it was finished: at the time it says.
    func testFinishedOnALinkedTV() async {
        signIn()
        await account.sync()
        store.dropProgress(show, videoId: video(4), at: Date().addingTimeInterval(-600))
        await settle()
        XCTAssertEqual(state["timeOffset"] as? Int, 0)
        pretend.items[show] = record("two", ago: 60)
        await account.sync()
        pretend.items[show] = record("three", ago: 30)
        store.dropProgress(show, videoId: video(4), at: Date().addingTimeInterval(-300))
        await settle(0)
        XCTAssertEqual(state["timeOffset"] as? Int, 400_000, "started again somewhere after that")
        isWhole("three")
    }
    /// 1.6.0 kept its own record of a title whether it arrived or not. It is known only if it surely came from the account.
    func testWhatAnEarlierVersionKept() async throws {
        let own: [String: Any] = ["_id": show, "name": "Test show", "type": "series", "posterShape": "poster", "removed": true, "temp": true, "_mtime": StremioChange.time(Date()),
                                  "state": ["timeOffset": 1000, "watched": NSNull(), "timeWatched": 0, "timesWatched": 1] as [String: Any]]
        let real = record("one", ago: 60)
        XCTAssertFalse(WatchSyncRules.wasThere(own))
        XCTAssertTrue(WatchSyncRules.wasThere(real))
        for (held, others, isSent) in [(own, false, true), (own, true, true), (real, false, false), (real, true, false)] {
            account.signOut()
            signIn()     // Whose records these are.
            try JSONSerialization.data(withJSONObject: [held]).write(to: Storage.url(ProfileSpace.current.file("stremio-library.json")))
            StremioAccount.useActiveProfile()
            signIn()     // The simulator has no Keychain to find it in.
            pretend.items = others ? ["ttother": ["_id": "ttother", "name": "Other", "type": "movie", "removed": true, "temp": true, "state": ["timeOffset": 0] as [String: Any]]] : [:]
            pretend.puts = []
            await account.sync()
            plays(1)
            for _ in 0..<20 where account.hasWaiting { try? await Task.sleep(for: .milliseconds(20)) }
            XCTAssertEqual(pretend.puts.count, isSent ? 1 : 0)
            XCTAssertEqual(account.hasWaiting, !isSent)
        }
    }
    // MARK: Written, but nobody here heard so (BUG 80); then done the other way round

    private enum Way: CaseIterable { case lost, appClosed, syncFirst, profileChanged, backInTime }
    /// Does `first` so that the account gets it and this device doesn't know, then `then`, and syncs.
    private func unheard(_ way: Way, _ first: () -> Void, _ then: () -> Void) async {
        let landed = pretend.puts.count + 1
        func pause(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }
        switch way {
        case .lost, .appClosed, .syncFirst:
            pretend.losesAnswers = true
            first()
            for _ in 0..<100 where pretend.puts.count < landed { await pause(0.02) }
            await pause(0.1)
            pretend.losesAnswers = false
            if way == .appClosed { store.flush(); LibraryStore.useActiveProfile(); StremioAccount.useActiveProfile(); signIn() }
            if way == .syncFirst { await account.sync(); await settle(0) }
        case .profileChanged, .backInTime:
            let home = UserDefaults.standard.string(forKey: ProfileSpace.activeKey)
            pretend.delay = 0.15
            first()
            // While the write is under way.
            await pause(0.2)
            store.flush()
            UserDefaults.standard.set("test-stremio-other", forKey: ProfileSpace.activeKey)
            LibraryStore.useActiveProfile(); StremioAccount.useActiveProfile()
            if way == .profileChanged { await pause(0.6) }
            UserDefaults.standard.set(home, forKey: ProfileSpace.activeKey)
            LibraryStore.useActiveProfile(); StremioAccount.useActiveProfile(); signIn()
            if way == .profileChanged { pretend.delay = 0 }
        }
        then()
        for _ in 0..<100 where account.hasWaiting { await pause(0.02) }
        pretend.delay = 0
        await account.sync()
        await settle(0)
        XCTAssertFalse(account.hasWaiting)
    }
    private func startOver(_ item: [String: Any]) async {
        account.signOut(); store.removeFromHistory(show)
        if store.isInWatchlist(show) { store.adoptWatchlist(meta, false) }
        store.removeFromHistory(show)
        pretend.items[show] = item; pretend.puts = []
        signIn()
        await account.sync()
    }
    func testTheLatestActWinsAlsoWhenAnAnswerNeverComes() async {
        defer { Storage.remove("Profiles/test-stremio-other"); UserDefaults.standard.removePersistentDomain(forName: ProfileSpace(id: "test-stremio-other").suite) }
        for way in Way.allCases {
            // Off the watchlist and on again.
            await startOver(record("one", ago: 86_400))
            XCTAssertTrue(store.isInWatchlist(show), "\(way)")
            await unheard(way, { store.toggleWatchlist(meta) }, { store.toggleWatchlist(meta) })
            isWhole()
            XCTAssertTrue(store.isInWatchlist(show), "on again, \(way)")

            // Off Continue Watching and played again.
            await startOver(record("one", ago: 86_400))
            await unheard(way, { store.hideFromContinue(show) }, { plays(5) })
            isWhole()
            XCTAssertEqual(state["video_id"] as? String, video(5), "played again, \(way)")
            XCTAssertEqual(state["timeOffset"] as? Int, 700_000, "\(way)")
            XCTAssertEqual(store.entry(show)?.progress?.videoId, video(5), "\(way)")
            XCTAssertEqual(store.entry(show)?.hiddenFromContinue, false, "\(way)")

            // Not watched and watched again: marks stay as last set here.
            await startOver(record("one", ago: 86_400))
            store.setWatched(true, meta: meta, videoIds: [video(3)])
            await settle(0)
            await unheard(way, { store.setWatched(false, meta: meta, videoIds: [video(3)]) }, { store.setWatched(true, meta: meta, videoIds: [video(3)]) })
            isWhole()
            XCTAssertTrue(store.isWatched(metaId: show, videoId: video(3)), "ticked again, \(way)")

            // Finished, so the account goes on to the next one; then set to not watched.
            await startOver(record("one", ago: 86_400))
            await unheard(way, {
                store.queueUpNext([(meta, WatchProgress(videoId: video(5), position: 0, duration: 0, season: 1, episode: 5, updatedAt: Date(), upNext: true))])
                store.setWatched(true, meta: meta, videoIds: [video(4)])
            }, { store.setWatched(false, meta: meta, videoIds: [video(4)]) })
            isWhole()
            XCTAssertFalse(store.isWatched(metaId: show, videoId: video(4)), "not watched after all, \(way)")

            // A film finished, then set to not watched; and back.
            for back in [false, true] {
                var film = record("", ago: 86_400), s = film["state"] as! [String: Any]
                film["type"] = "movie"; s["video_id"] = show; s["timesWatched"] = 0; film["state"] = s
                let meta = MetaItem(id: show, type: "movie", name: "Test film")
                await startOver(film)
                if back { store.setWatched(true, meta: meta, videoIds: [show]); await settle(0) }
                await unheard(way, { store.setWatched(!back, meta: meta, videoIds: [show]) }, { store.setWatched(back, meta: meta, videoIds: [show]) })
                XCTAssertEqual(store.isWatched(metaId: show, videoId: show), back, "film, \(way)")
                XCTAssertEqual(state["flaggedWatched"] as? Int, back ? 1 : 0, "film in the account, \(way)")
                XCTAssertEqual((state["timesWatched"] as? Int ?? 0) > 0, back, "film in the account, \(way)")
                XCTAssertEqual(state["timeOffset"] as? Int, 0, "\(way)")
            }
        }
    }
    /// Finished somewhere else after it was set to not watched here: that counts.
    func testFinishedElsewhereAfterSettingToNotWatched() async {
        signIn()
        await account.sync()
        pretend.refusesWrites = true
        store.setWatched(false, meta: meta, videoIds: [video(4)])
        try? await Task.sleep(for: .milliseconds(100))
        pretend.refusesWrites = false
        var item = record("two", ago: -5, episode: 5), s = item["state"] as! [String: Any]
        s["timeOffset"] = 1; s["duration"] = 0; item["state"] = s
        pretend.items[show] = item
        await account.sync()
        await settle(0)
        XCTAssertTrue(store.isWatched(metaId: show, videoId: video(4)))
        isWhole("two")
    }
    /// Taken off the watchlist here, and the account couldn't be told. Then the file of the library is lost, with its copy: the
    /// account's answer doesn't put the title back, and no other device hears that it is wanted.
    func testTakenOffHereBeforeTheAccountHeardOfItAndTheLibraryIsLost() async throws {
        let first = ProfileStore.shared.activeID, made = ProfileStore.shared.add(Profile(id: "", name: "Test lost")).id
        ProfileStore.shared.switchTo(made)
        defer { account.signOut(); ProfileStore.shared.switchTo(first); ProfileStore.shared.delete(made) }
        let table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).filter { $0.key == "watchlist|" }), book = LinkBook()
        let key = "watchlist|" + show, now = LinkSync.now, film = "ttother" + show
        pretend.items[film] = ["_id": film, "name": "Test film", "type": "movie", "removed": false, "temp": false,
                               "_mtime": StremioChange.time(Date().addingTimeInterval(-3600)), "state": [String: Any]()]
        signIn()
        await account.sync()
        LinkSync.look(book, table, now: now)
        XCTAssertEqual(store.entry(show)?.inWatchlist, true)
        XCTAssertEqual(book.items[key]?.v.isNull, false)
        pretend.refusesWrites = true
        store.toggleWatchlist(meta)
        XCTAssertEqual(store.entry(show)?.inWatchlist, false)
        store.flush()
        LinkSync.look(book, table, now: now + 1000)
        XCTAssertEqual(book.items[key]?.v.isNull, true)
        try? await Task.sleep(for: .milliseconds(100))
        XCTAssertTrue(account.hasWaiting)

        let file = store.space.file(LibraryStore.file)
        for name in [file, Storage.goodCopy(file)] { try? FileManager.default.removeItem(at: Storage.url(name)) }
        LibraryStore.useActiveProfile()
        XCTAssertNil(store.entry(show), "it is lost")
        LinkSync.look(book, table, now: now + 2000)
        await account.sync()
        for n in 3...4 {
            LinkSync.look(book, table, now: now + Double(n) * 1000)
            XCTAssertNotEqual(store.entry(show)?.inWatchlist, true, "back on the list")
            XCTAssertEqual(book.items[key]?.v.isNull, true, "told as wanted")
        }
        XCTAssertEqual(store.entry(film)?.inWatchlist, true, "the other one is there")
        pretend.refusesWrites = false
        await account.sync()
        await settle(0)
        XCTAssertEqual(pretend.items[show]?["removed"] as? Bool, true, "and the account hears of it")
        XCTAssertEqual(pretend.items[film]?["removed"] as? Bool, false)
        XCTAssertNotEqual(store.entry(show)?.inWatchlist, true)
    }
    func testWhatWaitsIsKeptOverARestart() throws {
        let space = ProfileSpace(id: "test-stremio-waits")
        defer { space.defaults.removePersistentDomain(forName: space.suite); Storage.remove("Profiles/" + space.id) }
        var entry = LibraryEntry(id: show, type: "series", name: "Test show")
        entry.progress = WatchProgress(videoId: video(2), position: 60, duration: 600, updatedAt: Date(timeIntervalSince1970: 1_800_000_000))
        let change = StremioChange(entry, .played, at: Date())
        space.defaults.set(try JSONEncoder().encode([show: [change]]), forKey: "stremio.waiting")
        XCTAssertTrue(StremioAccount(space).hasWaiting)
        XCTAssertEqual(try JSONDecoder().decode([String: [StremioChange]].self, from: space.defaults.data(forKey: "stremio.waiting")!)[show], [change])
        entry.progress = nil
        let hidden = change.followed(by: StremioChange(entry, .hidden, at: Date()))
        XCTAssertEqual((hidden.put(into: nil, held: nil).item["state"] as? [String: Any])?["timeOffset"] as? Int, 0)
    }
}
