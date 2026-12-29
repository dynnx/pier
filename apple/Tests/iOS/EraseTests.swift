@testable import Harbor
import XCTest

/// "Clear watch history" and "Erase library" change this device only (BUG 90): Stremio, linked screens and the Pier account keep
/// what they have, and give it back. The account is a pretend one.
@MainActor
final class EraseTests: XCTestCase {
    private var store: LibraryStore { .shared }
    private var account: StremioAccount { .shared }
    private var world: [String: [String: Any]] = [:], puts = 0, first = "", made = ""
    private let film = "tt1", show = "tt2", listed = "tt3"

    private func iso(_ ago: Double) -> String {
        let format = ISO8601DateFormatter()
        format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return format.string(from: Date().addingTimeInterval(-ago))
    }
    private func settle() async throws {
        try await Task.sleep(for: .seconds(0.2))
        for _ in 0 ..< 100 where account.hasWaiting || account.isSyncing { try await Task.sleep(for: .seconds(0.05)) }
    }
    private func item(_ id: String, _ type: String, _ state: [String: Any]) -> [String: Any] {
        ["_id": id, "name": "Test", "type": type, "removed": false, "temp": false, "_ctime": iso(900_000), "_mtime": iso(86_400), "state": state]
    }

    override func setUp() async throws {
        world = [film: item(film, "movie", ["timeOffset": 0, "duration": 5_400_000, "video_id": film, "lastWatched": iso(86_400), "timesWatched": 1, "flaggedWatched": 1]),
                 show: item(show, "series", ["timeOffset": 600_000, "duration": 2_400_000, "video_id": "tt2:1:2", "lastWatched": iso(86_400)])]
        StremioAccount.pretend = { @MainActor path, body in
            switch path {
            case "datastoreGet": return body["all"] as? Bool == true ? Array(self.world.values) : (body["ids"] as? [String] ?? []).compactMap { self.world[$0] }
            case "datastorePut":
                self.puts += 1
                for item in body["changes"] as? [[String: Any]] ?? [] { self.world[item["_id"] as! String] = item }
                return ["success": true]
            default: return NSNull()
            }
        }
        first = ProfileStore.shared.activeID
        made = ProfileStore.shared.add(Profile(id: "", name: "Test erase")).id
        ProfileStore.shared.switchTo(made)
    }
    override func tearDown() async throws {
        ProfileStore.shared.switchTo(first)
        try await settle()
        ProfileStore.shared.delete(made)
        StremioAccount.pretend = nil
    }

    func testStremioKeepsEverythingAndGivesItBack() async throws {
        account.adoptShared(.object(["authKey": .string("made-up"), "email": .string("test@example.com")]), syncs: false)
        for erase in [{ self.store.clearAll() }, { self.store.clearHistory() }] {
            await account.sync(); try await settle()
            XCTAssertTrue(store.isWatched(metaId: film, videoId: film))
            XCTAssertEqual(store.entry(show)?.progress?.videoId, "tt2:1:2")
            puts = 0
            erase()
            XCTAssertFalse(store.isWatched(metaId: film, videoId: film))
            XCTAssertTrue(store.history.isEmpty && store.continueWatching.isEmpty)
            try await settle()
            XCTAssertEqual(puts, 0, "nothing is written to the account")
            await account.sync(); try await settle()
            XCTAssertTrue(store.isWatched(metaId: film, videoId: film), "watched again")
            XCTAssertEqual(store.entry(show)?.progress?.videoId, "tt2:1:2", "and its place")
            XCTAssertEqual(store.entry(show)?.inWatchlist, true)
        }
    }

    /// Without a connection it comes back out of what this phone last had in sync: all of it, and nothing half erased is told to anyone.
    func testOfflineItComesBackWhole() throws {
        let lines = LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).filter { ["watchlist|", "watch|"].contains($0.key) }
        let shows = (1 ... 30).map { "tt9\($0)" }
        func library() -> [String: [String]] {
            shows.reduce(into: ["list": store.watchlist.map(\.id).sorted(), "places": store.continueWatching.map { "\($0.id) \($0.progress?.videoId ?? "") \($0.progress?.position ?? 0)" }.sorted()]) { out, id in
                out[id] = (1 ... 5).map { "\(id):1:\($0)" }.filter { store.isWatched(metaId: id, videoId: $0) }
            }
        }
        for (n, erase) in [{ self.store.clearAll() }, { self.store.clearHistory() }].enumerated() {
            let table = LinkTable(lines), book = LinkBook(), start = LinkSync.now - 100_000
            LinkSync.look(book, table, now: start)
            if n == 0 { store.adoptTicks(["seen|tt91|1": ["1": 100]]) }
            for (n, id) in shows.enumerated() {
                let meta = MetaItem(id: id, type: "series", name: "Show \(id)")
                if n % 3 == 0, !store.isInWatchlist(id) { store.toggleWatchlist(meta) }
                if n % 2 == 0 { store.adoptProgress(meta, WatchProgress(videoId: "\(id):1:4", position: 600, duration: 2400, season: 1, episode: 4, updatedAt: Date(timeIntervalSince1970: start / 1000 + Double(n)))) }
                store.setWatched(true, meta: meta, videoIds: ["\(id):1:1", "\(id):1:2"])
            }
            LinkSync.look(book, table, now: LinkSync.now)
            let before = library(), items = book.items, ticks = try XCTUnwrap(store.openTicks())
            XCTAssertEqual(before["list"]?.count, 10)
            XCTAssertEqual(before["tt92"]?.count, 2)
            erase()
            XCTAssertEqual(store.openTicks(), ticks, "a sync at this very moment sends every tick")
            XCTAssertTrue(store.history.isEmpty && store.continueWatching.isEmpty)
            store.bringTicksBack(healed: book.healed["watchlist|"])
            XCTAssertEqual(library()["tt92"], [], "not before the rest is back")
            // Closed and opened again, still offline.
            LibraryStore.useActiveProfile()
            LinkSync.look(book, table, now: LinkSync.now + 1000)
            store.bringTicksBack(healed: book.healed["watchlist|"])
            XCTAssertEqual(library(), before)
            XCTAssertEqual(book.items, items)
            LinkSync.look(book, table, now: LinkSync.now + 2000)
            XCTAssertEqual(book.items, items, "and nothing is sent afterwards")
            XCTAssertEqual(store.openTicks(), ticks)
        }
    }

    /// With Stremio and a Pier account: what comes back from the one is not written to the other, and is as old as it was.
    func testComingBackIsNoNewAct() async throws {
        account.adoptShared(.object(["authKey": .string("made-up"), "email": .string("test@example.com")]), syncs: false)
        await account.sync(); try await settle()
        let lines = LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).filter { ["watchlist|", "watch|"].contains($0.key) }
        let table = LinkTable(lines), book = LinkBook()
        LinkSync.look(book, table, now: LinkSync.now)
        let list = store.watchlist.map(\.id), place = store.entry(show)?.progress
        XCTAssertEqual(Set(list), [film, show])
        for erase in [{ self.store.clearAll() }, { self.store.clearHistory() }] {
            puts = 0
            erase()
            LinkSync.look(book, table, now: LinkSync.now + 1000)
            try await settle()
            XCTAssertEqual(puts, 0)
            XCTAssertEqual(Set(store.watchlist.map(\.id)), Set(list))
            XCTAssertEqual(store.entry(film).map { $0.addedAt.timeIntervalSinceNow < -800_000 }, true)
            XCTAssertEqual(try XCTUnwrap(store.entry(show)?.progress).updatedAt.timeIntervalSince1970, try XCTUnwrap(place).updatedAt.timeIntervalSince1970, accuracy: 1)
        }
    }

    /// Linked screens and the Pier account.
    func testTheWatchlistAndPlacesOfOtherDevicesStay() throws {
        let lines = LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).filter { ["watchlist|", "watch|"].contains($0.key) }
        XCTAssertEqual(lines.count, 2)
        for erase in [{ self.store.clearAll() }, { self.store.clearHistory() }] {
            let table = LinkTable(lines), book = LinkBook(), start = LinkSync.now - 100_000
            LinkSync.look(book, table, now: start)
            let meta = MetaItem(id: show, type: "series", name: "Test")
            if !store.isInWatchlist(listed) { store.toggleWatchlist(MetaItem(id: listed, type: "movie", name: "Listed")) }
            store.adoptProgress(meta, WatchProgress(videoId: "tt2:1:2", position: 600, duration: 2400, season: 1, episode: 2, updatedAt: Date(timeIntervalSince1970: start / 1000)))
            LinkSync.look(book, table, now: LinkSync.now)
            let before = book.items
            XCTAssertEqual(before.count, 2)
            erase()
            XCTAssertTrue(store.continueWatching.isEmpty)
            LinkSync.look(book, table, now: LinkSync.now + 1000)
            XCTAssertEqual(book.items, before, "nothing is told as taken off")
            XCTAssertTrue(store.isInWatchlist(listed))
            XCTAssertEqual(store.entry(show)?.progress?.position, 600)
            // One title taken off by hand still is.
            store.removeFromHistory(show)
            LinkSync.look(book, table, now: LinkSync.now + 2000)
            XCTAssertEqual(book.items["watch|tt2|tt2:1:2"]?.v, .null)
        }
    }
}
