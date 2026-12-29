@testable import Harbor
import XCTest

/// Cases of an independent tester: offline finishes, files that cannot be opened, accounts, long lists.
@MainActor
final class SecondLookTests: XCTestCase {
    private let show = "c6-show-" + UUID().uuidString
    private var store: LibraryStore { .shared }
    private func video(_ n: Int) -> String { "\(show):1:\(n)" }
    private func media(_ n: Int) -> MediaRef { MediaRef(metaId: show, type: "series", videoId: video(n), name: "Test show", season: 1, episode: n) }
    private var list: MetaItem {
        var meta = MetaItem(id: show, type: "series", name: "Test show")
        meta.videos = (1...6).map { Video(id: video($0), title: "Part \($0)", season: 1, episode: $0, released: "2020-01-0\($0)T00:00:00.000Z") }
        return meta
    }
    private func ahead(_ n: Int, _ at: Date) -> WatchProgress { WatchProgress(videoId: video(n), position: 0, duration: 0, season: 1, episode: n, updatedAt: at, upNext: true) }
    private func noList() async { await store.findNext(show, lookUp: { _, _ in nil }, downloaded: { _, _ in nil }) }
    private func withList() async { await store.findNext(show, lookUp: { _, _ in self.list }, downloaded: { _, _ in nil }) }
    private var line: (String) -> LinkLine = { key in
        LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).first { $0.key == key }!
    }

    /// What `LinkLine.fed(by:)` does, which only its own file can call.
    private func fed(_ line: LinkLine, _ file: String) -> LinkLine { var line = line; line.lost = { Storage.lostAt([file]) }; return line }

    override func tearDown() async throws { store.removeFromHistory(show); store.flush() }

    // A: finished offline here, watched on elsewhere, then this phone comes online.
    func testA1NewerUpNextFromAnotherDeviceStays() async {
        store.playbackEnded(media: media(1), position: 1500, duration: 1500, finished: true)
        await noList()
        store.adoptProgress(list, ahead(4, Date().addingTimeInterval(1)))
        await withList()
        XCTAssertEqual(store.entry(show)?.progress?.videoId, video(4), "episodes 2 and 3 were watched on the TV")
    }
    func testA2TheNextOneIsNoNewerThanTheEpisodeBeforeIt() async throws {
        store.playbackEnded(media: media(1), position: 1500, duration: 1500, finished: true)
        await noList()
        let finished = try XCTUnwrap(store.entry(show)?.lastWatched)
        try await Task.sleep(for: .seconds(2))
        await withList()
        let next = try XCTUnwrap(store.entry(show)?.progress)
        XCTAssertLessThan(next.updatedAt.timeIntervalSince(finished), 1, "it beats everything watched elsewhere since")
        store.queueUpNext([(list, ahead(4, finished.addingTimeInterval(1.5)))])
        XCTAssertEqual(store.entry(show)?.progress?.videoId, video(4))
    }
    func testA3WatchingTheSameEpisodeAgainKeepsItsPlace() async {
        store.playbackEnded(media: media(1), position: 1500, duration: 1500, finished: true)
        await noList()
        store.playbackProgress(media: media(1), position: 400, duration: 1500)
        await withList()
        XCTAssertEqual(store.entry(show)?.progress?.position, 400)
    }

    // B: a file that can't be opened is not a list somebody emptied.
    func testB1NothingIsRemovedWhileAFileCannotBeOpened() throws {
        let file = "c6-\(UUID().uuidString).json", path = Storage.url(file).path
        var held = ["film|a": true, "film|b": true]
        let table = LinkTable([fed(LinkLine(key: "film|", read: { held.mapValues(LinkValue.bool) }, write: { for (k, v) in $0 { held[k] = v.isNull ? nil : true } }), file)])
        let book = LinkBook()
        Storage.save(held, to: file)
        LinkSync.look(book, table, now: 1000)
        XCTAssertEqual(book.items.count, 2)
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: path)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: path); _ = Storage.restore([String: Bool].self, from: file); Storage.remove(file) }
        held = Storage.restore([String: Bool].self, from: file) ?? [:]
        XCTAssertTrue(Storage.isClosed(file))
        LinkSync.look(book, table, now: 2000)
        XCTAssertEqual(book.items.values.filter { $0.v.isNull }.count, 0, "removals nobody made")
    }
    func testB2TheRealWatchlistWithTheRealLine() throws {
        store.adoptWatchlist(list, true); store.flush()
        let table = LinkTable([line("watchlist|")]), book = LinkBook(), key = "watchlist|" + show
        LinkSync.look(book, table, now: 1000)
        XCTAssertEqual(book.items[key]?.v.isNull, false)
        let file = ProfileSpace.current.file(LibraryStore.file), path = Storage.url(file).path
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: path)
        LibraryStore.useActiveProfile()
        XCTAssertNil(LibraryStore.shared.entry(show))
        LinkSync.look(book, table, now: 2000)
        XCTAssertEqual(book.items[key]?.v.isNull, false, "a removal nobody made")
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: path)
        LibraryStore.useActiveProfile()
        XCTAssertEqual(LibraryStore.shared.isInWatchlist(show), true, "back once it can be opened")
        store.adoptWatchlist(list, false)
    }

    // The good copy with the sync.
    func testG1ACutOffLibraryIsNeverARemovalAndTheCopyBringsNothingBack() throws {
        let file = "c6-\(UUID().uuidString).json"
        defer { Storage.remove(file) }
        var held: [String: Bool] = ["film|a": true, "film|b": true]
        let table = LinkTable([fed(LinkLine(key: "film|", read: { held.mapValues(LinkValue.bool) }, write: { for (k, v) in $0 { held[k] = v.isNull ? nil : true } }), file)])
        let book = LinkBook()
        Storage.save(held, to: file); _ = Storage.restore([String: Bool].self, from: file)   // the good copy: a, b
        LinkSync.look(book, table, now: 1000)
        held = ["film|b": true, "film|c": true]; Storage.save(held, to: file)                 // since then: a off, c on
        LinkSync.look(book, table, now: 2000)
        try Data(#"{"film|b":true,"fil"#.utf8).write(to: Storage.url(file))
        held = Storage.restore([String: Bool].self, from: file) ?? [:]
        let before = book.items
        LinkSync.look(book, table, now: 3000)
        XCTAssertEqual(held, ["film|b": true, "film|c": true])
        XCTAssertEqual(book.items, before, "nothing to tell the others")
        LinkSync.look(book, table, now: 4000)
        XCTAssertEqual(book.items, before)
    }
    func testG2BothTheFileAndTheCopyGone() throws {
        let file = "c6-\(UUID().uuidString).json"
        defer { Storage.remove(file) }
        var held: [String: Bool] = ["film|a": true, "film|b": true]
        let table = LinkTable([fed(LinkLine(key: "film|", read: { held.mapValues(LinkValue.bool) }, write: { for (k, v) in $0 { held[k] = v.isNull ? nil : true } }), file)])
        let book = LinkBook()
        LinkSync.look(book, table, now: 1000)
        try Data("\0\0\0".utf8).write(to: Storage.url(file))
        held = Storage.restore([String: Bool].self, from: file) ?? [:]
        XCTAssertEqual(held, [:])
        LinkSync.look(book, table, now: 2000)
        XCTAssertEqual(held, ["film|a": true, "film|b": true])
        // A real removal still counts afterwards.
        held["film|a"] = nil
        LinkSync.look(book, table, now: 3000)
        XCTAssertEqual(book.items["film|a"]?.v.isNull, true)
    }
    func testG3TheCopyIsKeptPerProfile() throws {
        let one = ProfileSpace(id: "c6-one"), two = ProfileSpace(id: "c6-two")
        defer { Storage.remove("Profiles/c6-one"); Storage.remove("Profiles/c6-two") }
        Storage.save(["a": 1], to: one.file("library.json")); _ = Storage.restore([String: Int].self, from: one.file("library.json"))
        Storage.save(["b": 2], to: two.file("library.json")); _ = Storage.restore([String: Int].self, from: two.file("library.json"))
        try Data("{".utf8).write(to: Storage.url(two.file("library.json")))
        XCTAssertEqual(Storage.restore([String: Int].self, from: two.file("library.json")), ["b": 2])
        XCTAssertNil(Storage.lostAt([one.file("library.json")]))
    }

    // C: Stremio accounts, without asking Stremio anything (syncs: false).
    private func account(_ waiting: [String]) -> (StremioAccount, ProfileSpace) {
        let space = ProfileSpace(id: "c6-" + UUID().uuidString)
        space.defaults.set("one@example.com", forKey: "stremio.email")
        space.defaults.set(waiting, forKey: "stremio.pending")
        try? JSONSerialization.data(withJSONObject: [["_id": "tt1", "name": "One"]]).write(to: Storage.url(space.file("stremio-library.json")))
        return (StremioAccount(space), space)
    }
    private func clean(_ space: ProfileSpace) {
        Keychain.set(nil, for: space.vault("stremio.authKey"))
        space.defaults.removePersistentDomain(forName: space.suite); Storage.remove("Profiles/" + space.id)
    }
    func testC1AnotherAccountStartsEmpty() {
        let (held, space) = account(["tt1"]); defer { clean(space) }
        held.adoptShared(.object(["authKey": .string("key-of-two-aaaaaaaa"), "email": .string("two@example.com")]), syncs: false)
        XCTAssertFalse(held.hasWaiting)
        XCTAssertFalse(FileManager.default.fileExists(atPath: Storage.url(space.file("stremio-library.json")).path))
        XCTAssertFalse(StremioAccount(space).hasWaiting)
    }
    func testC2ANewKeyOfTheSameAccountKeepsWhatWaits() {
        let (held, space) = account(["tt1"]); defer { clean(space) }
        held.adoptShared(.object(["authKey": .string("key-of-one-aaaaaaaa"), "email": .string(" One@Example.com")]), syncs: false)
        XCTAssertTrue(held.hasWaiting)
    }
    // Lists past 500.
    func testL1TakingOneOffElsewhereKeepsThePartPast500() {
        let id = "c6-" + UUID().uuidString
        var mine = UserList(id: id, name: "Long")
        mine.items = (0..<600).map { UserListItem(meta: MetaItem(id: "tt\($0)", type: "movie", name: "Film \($0)")) }
        ListsStore.shared.adopt(id, mine)
        defer { ListsStore.shared.adopt(id, nil) }
        let line = self.line("list|"), key = "list|" + id.lowercased()
        let sent = line.read()![key]!, rows = sent["items"]!.array!
        XCTAssertEqual(rows.count, 500)
        line.write([key: sent])
        XCTAssertEqual(ListsStore.shared.lists.first { $0.id == id }?.items.count, 600)
        line.write([key: .object(["name": .string("Long"), "items": .array(Array(rows.dropFirst()))])])
        XCTAssertEqual(ListsStore.shared.lists.first { $0.id == id }?.items.count, 599, "one taken off elsewhere, 100 others gone here")
    }

    // BUG 13, the other order: taken back, then finished again while the first is on its way.
    func testT1TakenBackAndFinishedAgainGoesOutAgain() async throws {
        let space = ProfileSpace(id: "c6-" + UUID().uuidString), sender = TrackerSender()
        defer { space.defaults.removePersistentDomain(forName: space.suite) }
        let film = try XCTUnwrap(TrackerTarget(media: MediaRef(metaId: "tt1", type: "movie", videoId: "tt1", name: "One")))
        let first = Date(timeIntervalSince1970: 1_797_854_400), later = first.addingTimeInterval(3600)
        TrackerOutbox.update(space) { $0.add(.trakt, film, at: first) }
        var said: [String] = []
        for _ in 0..<2 {
            await sender.send(space, canSend: { _ in true }, pause: .zero, watched: { item in
                said.append("watched \(Int(item.at.timeIntervalSince(first)))")
                guard item.at == first else { return }
                sender.note([film.key], watched: false, in: space); TrackerOutbox.update(space) { $0.remove(.trakt, keys: [film.key]) }
                sender.note([film.key], watched: true, in: space); TrackerOutbox.update(space) { $0.add(.trakt, film, at: later) }
            }, unwatched: { _ in said.append("unwatched") })
        }
        XCTAssertEqual(said, ["watched 0", "watched 3600"])
        XCTAssertTrue(TrackerOutbox.read(space).items.isEmpty)
    }
    func testT2AnotherProfileIsNotTouched() async throws {
        let one = ProfileSpace(id: "c6-" + UUID().uuidString), two = ProfileSpace(id: "c6-" + UUID().uuidString), sender = TrackerSender()
        defer { for s in [one, two] { s.defaults.removePersistentDomain(forName: s.suite) } }
        let film = try XCTUnwrap(TrackerTarget(media: MediaRef(metaId: "tt1", type: "movie", videoId: "tt1", name: "One")))
        for s in [one, two] { TrackerOutbox.update(s) { $0.add(.trakt, film, at: Date()) } }
        sender.note([film.key], watched: false, in: two)
        var said = 0
        await sender.send(one, canSend: { _ in true }, pause: .zero, watched: { _ in said += 1 }, unwatched: { _ in said = -99 })
        XCTAssertEqual(said, 1)
        XCTAssertEqual(TrackerOutbox.read(two).items.count, 1)
    }
}
