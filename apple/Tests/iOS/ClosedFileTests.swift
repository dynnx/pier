@testable import Harbor
import XCTest

/// A file that is there but can't be opened says nothing: nothing is told, nothing is lost, and it is read later.
@MainActor
final class ClosedFileTests: XCTestCase {
    func testWhatComesInMeanwhileIsHandedOverOnceItOpens() {
        var held: [String: Bool] = ["film|a": true, "film|b": true], closed = false
        let table = LinkTable([LinkLine(key: "film|", read: { held.mapValues(LinkValue.bool) },
                                        write: { for (k, v) in $0 { held[k] = v.isNull ? nil : true } }, lost: { closed ? .infinity : nil })])
        var book = LinkBook()
        LinkSync.look(book, table, now: 1000)
        let onDisk = held
        closed = true; held = [:]
        LinkSync.merge(book, table, ["film|a": LinkItem(at: 5000, v: .null), "film|c": LinkItem(at: 5000, v: .bool(true))], now: 6000)
        LinkSync.look(book, table, now: 6000)
        XCTAssertEqual(held, [:], "nothing is written over it")
        XCTAssertEqual(book.items["film|b"]?.v, .bool(true))
        // Remembered when the app is closed in between.
        book = LinkBook(data: book.takeChanges(), now: 6500)
        closed = false; held = onDisk
        LinkSync.look(book, table, now: 7000)
        XCTAssertEqual(held, ["film|b": true, "film|c": true])
        XCTAssertEqual(book.items["film|a"], LinkItem(at: 5000, v: .null))
        XCTAssertEqual(book.items["film|c"]?.at, 5000)
        // And a real removal counts again.
        held["film|b"] = nil
        LinkSync.look(book, table, now: 8000)
        XCTAssertEqual(book.items["film|b"], LinkItem(at: 8000, v: .null))
    }

    func testAStoreForEverybodyIsReadAgain() throws {
        let store = SportsFavoritesStore.shared, before = store.favorites, path = Storage.url(SportsFavoritesStore.file).path
        let had = FileManager.default.fileExists(atPath: path)
        defer { if !had { Storage.remove(SportsFavoritesStore.file) } }
        if !had { Storage.save(before, to: SportsFavoritesStore.file) }
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: path)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: path) }
        XCTAssertNil(Storage.restore(SportsFavorites.self, from: SportsFavoritesStore.file))
        XCTAssertFalse(Storage.canOpenAgain)
        store.openAgain()
        XCTAssertTrue(Storage.isClosed(SportsFavoritesStore.file))
        try FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: path)
        XCTAssertTrue(Storage.canOpenAgain)
        store.openAgain()
        XCTAssertFalse(Storage.isClosed(SportsFavoritesStore.file))
        XCTAssertEqual(store.favorites, before)
    }

    /// Found hours later, the next episode goes to the other devices with the time the one before it was finished.
    func testALateNextEpisodeIsAsOldAsTheFinish() async throws {
        let show = "test-late-" + UUID().uuidString, store = LibraryStore.shared
        defer { store.removeFromHistory(show); store.flush() }
        let line = try XCTUnwrap(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).first { $0.key == "watch|" })
        let table = LinkTable([line]), book = LinkBook()
        LinkSync.look(book, table, now: LinkSync.now)
        var meta = MetaItem(id: show, type: "series", name: "Test show")
        meta.videos = (1...2).map { (n: Int) in Video(id: "\(show):1:\(n)", title: "Part \(n)", season: 1, episode: n, released: "2020-01-0\(n)T00:00:00.000Z") }
        store.playbackEnded(media: MediaRef(metaId: show, type: "series", videoId: "\(show):1:1", name: "Test show", season: 1, episode: 1),
                            position: 1500, duration: 1500, finished: true)
        await store.findNext(show, lookUp: { _, _ in nil }, downloaded: { _, _ in nil })
        let finished = try XCTUnwrap(store.entry(show)?.lastWatched).timeIntervalSince1970 * 1000
        await store.findNext(show, lookUp: { _, _ in meta }, downloaded: { _, _ in nil })
        LinkSync.look(book, table, now: LinkSync.now + 3_600_000)
        XCTAssertEqual(store.entry(show)?.progress?.videoId, "\(show):1:2")
        let item = try XCTUnwrap(book.items["watch|\(show)|\(show):1:2"])
        XCTAssertEqual(item.at, finished, accuracy: 1000)
    }

    /// A finished episode is off the list since its end, not since the phone was online again.
    func testAFinishedEpisodeIsOffSinceItsEnd() throws {
        let show = "test-off-" + UUID().uuidString, store = LibraryStore.shared, key = "watch|\(show)|\(show):1:1"
        defer { store.removeFromHistory(show); store.flush() }
        let table = LinkTable([try XCTUnwrap(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).first { $0.key == "watch|" })]), book = LinkBook()
        LinkSync.look(book, table, now: LinkSync.now)
        let media = MediaRef(metaId: show, type: "series", videoId: "\(show):1:1", name: "Test show", season: 1, episode: 1)
        store.playbackProgress(media: media, position: 400, duration: 1500)
        LinkSync.look(book, table, now: LinkSync.now)
        XCTAssertEqual(book.items[key]?.v.isNull, false)
        Thread.sleep(forTimeInterval: 0.02)
        store.playbackEnded(media: media, position: 1500, duration: 1500, finished: true)
        let ended = LinkSync.now, later = ended + 3_600_000
        LinkSync.look(book, table, now: later)
        XCTAssertEqual(book.items[key]?.v.isNull, true)
        XCTAssertEqual(try XCTUnwrap(book.items[key]).at, ended, accuracy: 1000)
        // Started again on another device in between: that one counts.
        let again: LinkValue = .object(["type": .string("series"), "name": .string("Test show"), "poster": .string(""), "position": .number(300), "duration": .number(1500)])
        LinkSync.merge(book, table, [key: LinkItem(at: ended + 1_800_000, v: again)], now: later)
        XCTAssertEqual(book.items[key]?.v.isNull, false)
        XCTAssertEqual(store.entry(show)?.progress?.position, 300)
    }

    /// Played, then ticked an hour later before the sync looked: the tick is what counts, not the last time it was played.
    func testATickLaterThanTheOtherPlace() throws {
        let store = LibraryStore.shared, show = "ttcf" + UUID().uuidString.prefix(8), video = "\(show):1:1", key = "watch|\(show)|\(video)", now = LinkSync.now
        let meta = MetaItem(id: show, type: "series", name: "Test show")
        defer { store.removeFromHistory(show); store.flush() }
        let line = try XCTUnwrap(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).first { $0.key == "watch|" }), table = LinkTable([line]), book = LinkBook()
        LinkSync.look(book, table, now: now - 8_000_000)
        for ago in [7_200_000.0, 3_600_000] {
            store.adoptProgress(meta, WatchProgress(videoId: video, position: 8_000 - ago / 1000, duration: 9_000, season: 1, episode: 1, updatedAt: Date(timeIntervalSince1970: (now - ago) / 1000)))
            if ago > 4_000_000 { LinkSync.look(book, table, now: now - 7_100_000) }
        }
        store.setWatched(true, meta: meta, videoIds: [video])
        LinkSync.look(book, table, now: LinkSync.now)
        let theirs: LinkValue = .object(["type": .string("series"), "name": .string("Test show"), "poster": .string(""), "position": .number(300), "duration": .number(9_000)])
        LinkSync.merge(book, table, [key: LinkItem(at: now - 1_800_000, v: theirs)], now: LinkSync.now)
        XCTAssertNil(store.entry(show)?.progress)
        LinkSync.merge(book, table, [key: LinkItem(at: LinkSync.now + 60_000, v: theirs)], now: LinkSync.now + 60_000)
        XCTAssertEqual(store.entry(show)?.progress?.position, 300, "started again after the tick")
    }

    func testAClosedFileThatIsGoneIsSavedToAgain() throws {
        let file = "test-\(UUID().uuidString).json", path = Storage.url(file).path
        defer { Storage.remove(file) }
        Storage.save(["a": 1], to: file)
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: path)
        XCTAssertNil(Storage.restore([String: Int].self, from: file))
        try FileManager.default.removeItem(atPath: path)
        XCTAssertNil(Storage.restore([String: Int].self, from: file))
        Storage.save(["c": 3], to: file)
        XCTAssertEqual(Storage.load([String: Int].self, from: file), ["c": 3])
    }

    /// One title with a name as long as a book, first, alone or in the middle: never sent as an empty list.
    func testATitleTooLargeByItselfTravelsShortened() throws {
        let store = ListsStore.shared, id = "test-" + UUID().uuidString.lowercased(), key = "list|" + id
        defer { store.adopt(id, nil) }
        let line = try XCTUnwrap(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).first { $0.key == "list|" })
        for (count, long) in [(1, 0), (20, 0), (20, 5)] {
            var list = UserList(id: id, name: "Long")
            list.items = (0..<count).map { (n: Int) in
                UserListItem(meta: MetaItem(id: "tt\(1_000_000 + n)", type: "movie", name: n == long ? String(repeating: "\u{1}é", count: 35_000) : "A film",
                                            poster: n == long ? "https://images.metahub.space/" + String(repeating: "p", count: 70_000) : nil))
            }
            store.adopt(id, list)
            let value = try XCTUnwrap(line.read()?[key])
            XCTAssertEqual(value["items"]?.array?.count, count)
            XCTAssertNil(value["more"])
            XCTAssertLessThanOrEqual(value.data.count, 64 * 1024)
            line.write([key: value])
            XCTAssertEqual(store.list(id)?.items, list.items, "its own name stays here")
        }
    }

    /// Long names and pictures: fewer titles go along, and the rest is neither lost here nor on the other device.
    func testAListTooLargeToTravelIsCutNotDropped() throws {
        let store = ListsStore.shared, id = "test-" + UUID().uuidString.lowercased(), poster = "https://images.metahub.space/" + String(repeating: "p", count: 180) + "/"
        defer { store.adopt(id, nil) }
        var list = UserList(id: id, name: "Long")
        list.items = (0..<450).map { (n: Int) in UserListItem(meta: MetaItem(id: "tt\(1_000_000 + n)", type: "movie", name: "A film \(n)", poster: poster + "\(n).jpg")) }
        store.adopt(id, list)
        let line = try XCTUnwrap(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).first { $0.key == "list|" }), key = "list|" + id
        let value = try XCTUnwrap(line.read()?[key]), rows = try XCTUnwrap(value["items"]?.array)
        XCTAssertLessThanOrEqual(value.data.count, 64 * 1024)
        XCTAssertGreaterThan(rows.count, 100)
        XCTAssertLessThan(rows.count, 450)
        XCTAssertEqual(value["more"]?.bool, true)
        // It comes back as it was sent: all 450 stay.
        line.write([key: value])
        XCTAssertEqual(store.list(id)?.items.count, 450)
        // Another device, which holds only what was sent, takes one off.
        line.write([key: .object(["name": .string("Long"), "items": .array(Array(rows.dropFirst()))])])
        XCTAssertEqual(store.list(id)?.items.count, 449)
        XCTAssertFalse(try XCTUnwrap(store.list(id)).items.contains { $0.id == "tt1000000" })
    }
}
