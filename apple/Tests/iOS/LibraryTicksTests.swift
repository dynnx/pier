@testable import Harbor
import XCTest

/// Ticks of other devices in this device's library.
@MainActor
final class LibraryTicksTests: XCTestCase {
    private let now = 1_766_300_000_000.0
    private var store: LibraryStore { .shared }
    /// A new one each time: the ticks of an earlier run are still on the device, and they are newer.
    private let show = "tt9\(Int.random(in: 10_000_000...99_999_999))"

    override func tearDown() async throws {
        for id in [show, "tt1", "kitsu:9"] { store.removeFromHistory(id) }
        store.flush()
    }

    func testBeforeTheFirstSyncNothingHasATime() {
        var ticks = LibraryTicks()
        ticks.note(["tt1:1:1"], on: true, now: now)
        ticks.note(["tt1:1:2", "own:1:1"], on: false, now: now)
        XCTAssertEqual(ticks.all(["tt1:1:1", "tt1:1:2", "own:1:1"]), ["seen|tt1|1": ["1": 1, "2": -1]])
        // Ticked again after all.
        ticks.note(["tt1:1:2"], on: true, now: now)
        XCTAssertEqual(ticks.all(["tt1:1:1", "tt1:1:2"]), ["seen|tt1|1": ["1": 1, "2": 1]])
    }

    func testChangesAfterItAreTimed() {
        var ticks = LibraryTicks()
        let (on, off) = ticks.take(["seen|tt1|1": ["1": 100, "2": -100]])
        XCTAssertEqual(on.map(\.video), ["tt1:1:1"])
        XCTAssertTrue(LibraryTicks.isOff("tt1:1:2", off))
        ticks.note(["tt1:1:1"], on: false, now: now)
        XCTAssertEqual(ticks.times["seen|tt1|1"]?["1"], -now / 1000)
        // The library still holding it doesn't tick it again.
        XCTAssertEqual(ticks.all(["tt1:1:1"])["seen|tt1|1"]?["1"], -now / 1000)
        XCTAssertFalse(ticks.isOn("tt1:1:1"))
    }

    func testAnAccountOnlyTicksWhatWasWatchedAfterTheUntick() {
        var ticks = LibraryTicks()
        _ = ticks.take(["seen|tt1|1": ["1": -1000]])
        XCTAssertFalse(ticks.takes("tt1:1:1", watchedAt: nil))
        XCTAssertFalse(ticks.takes("tt1:1:1", watchedAt: Date(timeIntervalSince1970: 900)))
        XCTAssertTrue(ticks.takes("tt1:1:1", watchedAt: Date(timeIntervalSince1970: 1100)))
        XCTAssertEqual(ticks.times["seen|tt1|1"]?["1"], 1100)
        XCTAssertTrue(ticks.takes("tt1:1:9", watchedAt: nil))
    }

    /// An untick reached the file, but nobody here heard so. Ticked again, even in the same second, the tick wins there too:
    /// on the first sync, and later.
    func testTickedAgainAfterAnUntickWhoseAnswerWasLost() {
        for isFirst in [true, false] {
            var ticks = LibraryTicks()
            if !isFirst { _ = ticks.take(["seen|tt1|1": ["1": now / 1000 - 50]]) }
            var file = CloudFile()
            _ = file.join(["seen|tt1|1": ["1": now / 1000 - 50]], now: now)
            if isFirst { file = CloudFile() }
            ticks.note(["tt1:1:1"], on: false, now: now)
            // As in a sync: this device takes the sum before the file is sent. The answer to that never comes.
            _ = ticks.take(file.join(ticks.all([]), now: now).local)
            XCTAssertLessThan(ticks.times["seen|tt1|1"]?["1"] ?? 0, 0)
            ticks.note(["tt1:1:1"], on: true, now: now)
            let next = file.join(ticks.all(["tt1:1:1"]), now: now + 60_000)
            XCTAssertGreaterThan(WatchedTicks.ticks(file.items["seen|tt1|1"]?["v"])["1"] ?? 0, 0, "in the file")
            _ = ticks.take(next.local)
            XCTAssertTrue(ticks.isOn("tt1:1:1"), "and here")
        }
    }

    /// Ticked here long ago, unticked on another device, ticked again here before hearing of it: the last act counts.
    func testTickingAgainWhatIsTickedAlreadyIsNewerThanAnUntickElsewhere() {
        var ticks = LibraryTicks()
        _ = ticks.take(["seen|tt1|1": ["1": now / 1000 - 500]])
        var file = CloudFile()
        _ = file.join(["seen|tt1|1": ["1": -(now / 1000 - 100)]], now: now)
        ticks.note(["tt1:1:1"], on: true, now: now)
        _ = ticks.take(file.join(ticks.all(["tt1:1:1"]), now: now).local)
        XCTAssertTrue(ticks.isOn("tt1:1:1"))
        XCTAssertGreaterThan(WatchedTicks.ticks(file.items["seen|tt1|1"]?["v"])["1"] ?? 0, 0)
    }

    // MARK: Erasing here only (BUG 90)

    private let later = 1_900_000_000_000.0
    private func inOwnProfile(_ body: () throws -> Void) rethrows {
        let profiles = ProfileStore.shared, first = profiles.activeID, made = profiles.add(Profile(id: "", name: "Test erase")).id
        profiles.switchTo(made)
        defer { profiles.switchTo(first); profiles.delete(made) }
        try body()
    }
    private func ticked(_ file: CloudFile, _ title: String) -> [String: Double] { WatchedTicks.ticks(file.items["seen|\(title)|1"]?["v"]) }
    private func series(_ id: String) -> MetaItem { MetaItem(id: id, type: "series", name: "Test show") }

    func testErasingTellsNoOtherDeviceAndTheNextSyncBringsTheTicksBack() throws {
        for erase in [{ self.store.clearAll() }, { self.store.clearHistory() }] {
            try inOwnProfile {
                var file = CloudFile()
                _ = file.join(["seen|tt1|1": ["1": 100, "2": 200], "seen|tt2|1": ["1": 300]], now: now)
                store.adoptTicks(file.join(try XCTUnwrap(store.openTicks()), now: now).local)
                store.setWatched(true, meta: series("tt1"), videoIds: ["tt1:1:3"])
                store.setWatched(true, meta: series("tt2"), videoIds: ["tt2:1:2"])
                // Offline: neither the two ticks nor this untick were sent yet.
                store.setWatched(false, meta: series("tt1"), videoIds: ["tt1:1:1"])
                erase()
                XCTAssertNil(store.entry("tt1"))
                XCTAssertFalse(store.isWatched(metaId: "tt1", videoId: "tt1:1:2"))
                // Closed and opened again before the sync.
                LibraryStore.useActiveProfile()
                XCTAssertFalse(store.isWatched(metaId: "tt1", videoId: "tt1:1:2"), "still erased")
                // A title that comes back before the ticks do, as from Stremio.
                store.toggleWatchlist(series("tt2"))
                XCTAssertEqual(store.entry("tt2")?.watched, [])

                store.adoptTicks(file.join(try XCTUnwrap(store.openTicks()), now: later).local)
                XCTAssertEqual(ticked(file, "tt1").mapValues { $0 > 0 }, ["1": false, "2": true, "3": true], "only the untick by hand is sent")
                XCTAssertEqual(ticked(file, "tt2").mapValues { $0 > 0 }, ["1": true, "2": true])
                XCTAssertEqual(ticked(file, "tt1")["2"], 200)
                XCTAssertTrue(store.isWatched(metaId: "tt1", videoId: "tt1:1:2"), "and here they are again")
                XCTAssertFalse(store.isWatched(metaId: "tt1", videoId: "tt1:1:1"))
                XCTAssertEqual(store.entry("tt2")?.watched, ["tt2:1:1", "tt2:1:2"])
                // One title marked by hand still goes to the others.
                store.setWatched(false, meta: series("tt2"), videoIds: ["tt2:1:1"])
                store.adoptTicks(file.join(try XCTUnwrap(store.openTicks()), now: later).local)
                XCTAssertLessThan(ticked(file, "tt2")["1"] ?? 0, 0)
            }
        }
    }

    func testErasingJustBeforeTheFirstSync() throws {
        for erase in [{ self.store.clearAll() }, { self.store.clearHistory() }] {
            try inOwnProfile {
                store.setWatched(true, meta: series("tt1"), videoIds: ["tt1:1:1", "tt1:1:2"])
                erase()
                var file = CloudFile()
                // Another device ticked these, nobody knows when.
                _ = file.join(["seen|tt1|1": ["1": 1, "2": 1]], now: now)
                store.adoptTicks(file.join(try XCTUnwrap(store.openTicks()), now: now).local)
                XCTAssertEqual(ticked(file, "tt1"), ["1": 1, "2": 1])
                XCTAssertTrue(store.isWatched(metaId: "tt1", videoId: "tt1:1:1"))
            }
        }
    }

    /// BUG 616.
    func testClearingTheHistoryTakesWhatOnlyCameFromOtherDevices() throws {
        try inOwnProfile {
            store.toggleWatchlist(series("tt1"))
            // One on the watchlist, one that isn't in the library here.
            store.adoptTicks(["seen|tt1|1": ["1": 100], "seen|tt2|1": ["1": 200]])
            XCTAssertTrue(store.isWatched(metaId: "tt1", videoId: "tt1:1:1") && store.isWatched(metaId: "tt2", videoId: "tt2:1:1"))
            store.clearHistory()
            XCTAssertFalse(store.isWatched(metaId: "tt1", videoId: "tt1:1:1"))
            XCTAssertFalse(store.isWatched(metaId: "tt2", videoId: "tt2:1:1"))
            XCTAssertTrue(store.isInWatchlist("tt1"))
            XCTAssertEqual(store.openTicks()?["seen|tt1|1"]?["1"], 100, "no other device hears of it")
        }
    }

    func testABackupAfterErasingKeepsItsTicks() throws {
        for joined in [false, true] {
            try inOwnProfile {
                if joined { store.adoptTicks(["seen|tt9|1": ["1": 100]]) }
                store.setWatched(true, meta: series("tt1"), videoIds: ["tt1:1:1", "tt1:1:2"])
                let held = Array(store.entries.values)
                store.clearAll()
                store.merge(remote: held)
                XCTAssertEqual(store.entry("tt1")?.watched, ["tt1:1:1", "tt1:1:2"], "joined: \(joined)")
                XCTAssertGreaterThan(try XCTUnwrap(store.openTicks())["seen|tt1|1"]?["1"] ?? 0, 0)
            }
        }
    }

    func testABackupTicksAsOfNowAndNeverUnticks() throws {
        try inOwnProfile {
            store.adoptTicks(["seen|tt1|1": ["1": 100, "2": 200, "3": 300]])
            store.setWatched(true, meta: series("tt1"), videoIds: ["tt1:1:3"])
            var held = try XCTUnwrap(store.entry("tt1"))
            held.watched = ["tt1:1:1", "tt1:1:2"]; held.unticked = ["tt1:1:3": Date()]
            store.setWatched(false, meta: series("tt1"), videoIds: ["tt1:1:1"])
            let off = try XCTUnwrap(store.openTicks()?["seen|tt1|1"]?["1"])
            XCTAssertLessThan(off, 0)
            store.restore([held])
            let ticks = try XCTUnwrap(store.openTicks()?["seen|tt1|1"])
            XCTAssertGreaterThan(ticks["1"] ?? 0, -off, "newer than the untick")
            XCTAssertEqual(ticks["2"], 200, "was there already: its own time")
            XCTAssertGreaterThan(ticks["3"] ?? 0, 0)
            XCTAssertTrue((1 ... 3).allSatisfy { store.isWatched(metaId: "tt1", videoId: "tt1:1:\($0)") })
        }
    }

    func testATitleThatIsNotHereYetStartsWithItsTicks() {
        store.adoptTicks(["seen|\(show)|1": ["1": 100, "2": 200]])
        XCTAssertNil(store.entry(show))
        XCTAssertTrue(store.isWatched(metaId: show, videoId: "\(show):1:2"))
        store.toggleWatchlist(MetaItem(id: show, type: "series", name: "Test show"))
        XCTAssertEqual(store.entry(show)?.watched, ["\(show):1:1", "\(show):1:2"])
        store.adoptTicks(["seen|\(show)|1": ["1": 100, "2": -300]])
        XCTAssertEqual(store.entry(show)?.watched, ["\(show):1:1"])
        XCTAssertFalse(store.isWatched(metaId: show, videoId: "\(show):1:2"))
    }

    // MARK: The next episode, tools/parity/examples/next-episode.json

    private var line: LinkTable {
        LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).filter { $0.key == "watch|" })
    }
    private func examples(_ list: String) throws -> [LinkValue] {
        let file = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../tools/parity/examples/next-episode.json").standardizedFileURL
        let rows = try XCTUnwrap(try XCTUnwrap(LinkValue(data: Data(contentsOf: file)))[list]?.array)
        XCTAssertFalse(rows.isEmpty)
        return Array(rows)
    }
    private func hold(_ held: LinkValue?, of title: String) {
        store.removeFromHistory(title)
        guard let held, let video = held["video"]?.string else { return }
        store.adoptProgress(MetaItem(id: title, type: "series", name: "Show"),
                            WatchProgress(videoId: video, position: held["position"]?.number ?? 0, duration: held["duration"]?.number ?? 0,
                                          updatedAt: Date(timeIntervalSince1970: (held["at"]?.number ?? now) / 1000), upNext: held["next"]?.bool == true))
    }

    func testNextEpisodesComeIn() throws {
        for row in try examples("incoming") {
            let name = row["name"]?.string ?? "", key = try XCTUnwrap(row["key"]?.string), title = String(key.split(separator: "|")[1])
            hold(row["held"], of: title)
            let table = line, book = LinkBook()
            XCTAssertEqual(table.lines.count, 1)
            LinkSync.look(book, table, now: now)
            LinkSync.merge(book, table, [key: LinkItem(at: row["at"]?.number ?? 0, v: try XCTUnwrap(row["value"]))], now: now + 60_000)
            let got = store.entry(title)?.progress, after = row["after"]
            XCTAssertEqual(got?.videoId, after?["video"]?.string, name)
            XCTAssertEqual(got?.position, after?["position"]?.number, name)
            XCTAssertEqual(got?.duration, after?["duration"]?.number, name)
            XCTAssertEqual(got?.upNext, after?["next"]?.bool, name)
        }
    }

    /// Another device finishes 12 and goes on to 13. The account tells this one first that 12 is finished, then the link says that
    /// 12 is over and 13 is next, all of the same moment. The show goes on with 13 (BUG 966).
    func testTheNextEpisodeComesInAfterTheAccountToldTheFinishedOne() throws {
        let at = (now / 1000).rounded() * 1000 - 60_000, moment = Date(timeIntervalSince1970: at / 1000), earlier = moment.addingTimeInterval(-3600)
        enum Here: String, CaseIterable { case wasNext = "12 was next here", begun = "12 was begun here", nextSeen = "13 is watched here", later = "watched here later", hidden = "taken off here later", alone = "only the end of 12" }
        for here in Here.allCases {
            let title = "ttnl" + UUID().uuidString.prefix(8), meta = MetaItem(id: title, type: "series", name: "Show")
            func video(_ n: Int) -> String { "\(title):1:\(n)" }
            defer { store.removeFromHistory(title) }
            store.adoptProgress(meta, WatchProgress(videoId: video(12), position: here == .wasNext ? 0 : 700, duration: here == .wasNext ? 0 : 1500, season: 1, episode: 12, updatedAt: earlier, upNext: here == .wasNext))
            let table = line, book = LinkBook()
            LinkSync.look(book, table, now: at - 30_000)
            var told = LibraryEntry(id: title, type: "series", name: "Show")
            told.watched = here == .nextSeen ? [video(12), video(13)] : [video(12)]
            told.lastWatched = here == .later ? moment.addingTimeInterval(20) : moment
            store.merge(remote: [told], watchedAt: Dictionary(uniqueKeysWithValues: told.watched.map { ($0, told.lastWatched!) }))
            if here == .hidden { store.hideFromContinue(title) }
            var news = ["watch|\(title)|\(video(12))": LinkItem(at: at, v: .null)]
            if here != .alone { news["watch|\(title)|\(video(13))"] = LinkItem(at: at, v: .object(["type": .string("series"), "name": .string("Show"), "poster": .string(""), "position": .number(0), "duration": .number(0), "next": .bool(true)])) }
            LinkSync.merge(book, table, news, now: now)
            let shown = store.continueWatching.first { $0.id == title }?.progress
            let goesOn = here == .wasNext || here == .begun
            XCTAssertEqual(shown?.videoId, goesOn ? video(13) : nil, here.rawValue)
            if goesOn { XCTAssertEqual(shown?.upNext, true, here.rawValue) }
        }
    }

    func testNextEpisodesGoOut() throws {
        for row in try examples("outgoing") {
            let name = row["name"]?.string ?? "", key = try XCTUnwrap(row["key"]?.string)
            hold(row["held"], of: String(key.split(separator: "|")[1]))
            let sent = line.lines[0].read()?[key]
            for (field, value) in row["value"]?.object ?? [:] { XCTAssertEqual(sent?[field], value, "\(name): \(field)") }
        }
    }
}
