import XCTest
@testable import Harbor

/// A title saved from a TMDB poster and its own page are one title in the library.
@MainActor
final class PosterSaveTests: XCTestCase {
    private var store: LibraryStore { LibraryStore.shared }
    private let own = "tt9900603", number = "tmdb:9900603"
    private lazy var film = MetaItem(id: number, type: "movie", name: "Test film")
    private lazy var show = MetaItem(id: number, type: "series", name: "Test show")

    override func setUp() async throws { clean(); store.ownId = { [own] _ in own } }
    override func tearDown() async throws {
        if StremioAccount.pretend != nil {
            account.signOut()
            try? await Task.sleep(for: .milliseconds(100))
            StremioAccount.pretend = nil
        }
        clean()
        store.ownId = { await TMDB.pageId(for: $0) }
    }
    private func clean() {
        store.keep(nil, as: own); store.keep(nil, as: number)
        store.twins = store.twins.filter { $0.value != own }
        store.flush()
    }
    private func settled() async { for _ in 0..<200 where store.entry(number) != nil { try? await Task.sleep(for: .milliseconds(5)) } }

    func testAFilmSavedFromAPosterIsKnownOnItsPage() async {
        store.toggleWatchlist(film)
        XCTAssertTrue(store.isInWatchlist(store.held(film).id), "at once, before anything answers")
        await settled()
        XCTAssertTrue(store.isInWatchlist(own))
        XCTAssertNil(store.entry(number), "not there twice")
        XCTAssertTrue(store.isInWatchlist(store.held(film).id), "and the poster still shows it")
        // The show with the same number is another title.
        XCTAssertFalse(store.isInWatchlist(store.held(show).id))
        // Taken off from the poster, it is off on the page.
        store.toggleWatchlist(film)
        XCTAssertFalse(store.isInWatchlist(own))
    }

    func testMarkedAsWatchedFromAPoster() async {
        store.setWatched(true, meta: film, videoIds: [film.id])
        await settled()
        XCTAssertTrue(store.isWatched(metaId: own, videoId: own))
        store.setWatched(false, meta: film, videoIds: [film.id])
        XCTAssertFalse(store.isWatched(metaId: own, videoId: own))
    }

    func testAnIdThatCannotBeFoundStaysAsItWas() async {
        store.ownId = { _ in nil }
        store.toggleWatchlist(film)
        try? await Task.sleep(for: .milliseconds(30))
        XCTAssertTrue(store.isInWatchlist(number))
        // Its page finds it later.
        store.join(film, as: own)
        XCTAssertTrue(store.isInWatchlist(own))
    }

    func testTheNewerPlaceStays() {
        let now = Date()
        func place(_ id: String, _ position: Double, _ ago: Double) -> WatchProgress {
            WatchProgress(videoId: id, position: position, duration: 1000, updatedAt: now.addingTimeInterval(-ago))
        }
        store.adoptProgress(MetaItem(id: own, type: "series", name: "Test show"), place(own + ":1:2", 300, 60))
        store.adoptProgress(show, place(number + ":1:1", 500, 600))
        store.join(show, as: own)
        XCTAssertEqual(store.entry(own)?.progress?.videoId, own + ":1:2")
        XCTAssertEqual(store.entry(own)?.positions[own + ":1:1"]?.position, 500)
        // And the other way round.
        store.adoptProgress(show, place(number + ":1:3", 200, 5))
        store.join(show, as: own)
        XCTAssertEqual(store.entry(own)?.progress?.videoId, own + ":1:3")
    }

    // MARK: With a Stremio account

    private var account: StremioAccount { .shared }
    private var inAccount: [String: [String: Any]] = [:]
    private func link(with ids: String...) async {
        let at = StremioChange.time(Date().addingTimeInterval(-86_400))
        for id in ids { inAccount[id] = ["_id": id, "name": "Test film", "type": "movie", "removed": false, "temp": false, "_ctime": at, "_mtime": at, "state": [String: Any]()] }
        StremioAccount.pretend = { @MainActor [unowned self] path, body in
            switch path {
            case "datastoreGet": return body["all"] as? Bool == true ? Array(inAccount.values) : (body["ids"] as? [String] ?? []).compactMap { inAccount[$0] }
            case "datastorePut":
                for item in body["changes"] as? [[String: Any]] ?? [] { inAccount[item["_id"] as! String] = item }
                return ["success": true]
            default: return NSNull()
            }
        }
        account.adoptShared(.object(["authKey": .string("pretend-key-000001"), "email": .string("test@example.com")]), syncs: false)
        await account.sync()
    }
    private func told() async {
        for _ in 0..<100 where account.hasWaiting { try? await Task.sleep(for: .milliseconds(20)) }
        try? await Task.sleep(for: .milliseconds(50))
    }
    private func isListedThere(_ id: String) -> Bool { inAccount[id].map { $0["removed"] as? Bool != true && $0["temp"] as? Bool != true } ?? false }

    /// An earlier version saved it under the number, in the account too.
    func testTakenOffFromItsPosterItStaysOffAfterASync() async {
        await link(with: number)
        XCTAssertTrue(store.isInWatchlist(number))
        store.toggleWatchlist(film)
        await settled()
        await told()
        XCTAssertFalse(isListedThere(number), "the account hears that it is off")
        await account.sync()
        await told()
        XCTAssertFalse(store.isInWatchlist(own), "and doesn't hand it back")
        XCTAssertFalse(store.isInWatchlist(number))
        XCTAssertFalse(isListedThere(own))
    }

    func testTakenOffBeforeTheLookUpAnswers() async {
        await link(with: number)
        store.ownId = { _ in try? await Task.sleep(for: .seconds(60)); return nil }
        store.toggleWatchlist(film)
        await told()
        await account.sync()
        XCTAssertFalse(store.isInWatchlist(number))
        XCTAssertFalse(isListedThere(number))
    }

    func testATitleKnownToTheAccountMovesToItsOwnIdThere() async {
        await link(with: number)
        store.join(film, as: own)
        await told()
        XCTAssertTrue(isListedThere(own))
        XCTAssertFalse(isListedThere(number))
        await account.sync()
        XCTAssertTrue(store.isInWatchlist(own))
        XCTAssertNil(store.entry(number))
    }

    func testANewTitleIsOnlyTheAccountsUnderItsOwnId() async {
        await link(with: "tt9900699")
        defer { store.keep(nil, as: "tt9900699") }
        store.toggleWatchlist(film)
        await settled()
        await told()
        XCTAssertTrue(isListedThere(own))
        XCTAssertNil(inAccount[number], "no trace of the number")
    }

    /// Somebody else came to watch, or the app was closed, before the look-up answered.
    func testTheAccountHearsOfItTheNextTime() async {
        await link(with: "tt9900699")
        defer { store.keep(nil, as: "tt9900699") }
        store.ownId = { _ in try? await Task.sleep(for: .milliseconds(150)); return "tt9900603" }
        store.toggleWatchlist(film)
        store.flush()
        LibraryStore.useActiveProfile()
        PlayerPresenter.shared.reporter = store
        store.ownId = { [own] _ in own }
        XCTAssertTrue(store.isInWatchlist(number))
        await settled()
        await told()
        XCTAssertTrue(store.isInWatchlist(own))
        XCTAssertTrue(isListedThere(own), "without its page being opened")
    }

    // MARK: From a linked device

    func testALinkedDeviceThatOnlyHasTheNumber() async throws {
        store.toggleWatchlist(film)
        await settled()
        store.toggleWatchlist(film)
        XCTAssertFalse(store.isInWatchlist(own))
        // Saved on the other device, which goes by the number.
        let key = "watchlist|" + number, line = try XCTUnwrap(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).first { $0.key == "watchlist|" })
        let table = LinkTable([line]), book = LinkBook()
        LinkSync.look(book, table, now: LinkSync.now)
        LinkSync.merge(book, table, [key: LinkItem(at: LinkSync.now + 1000, v: .object(["type": .string("movie"), "name": .string("Test film"), "poster": .string("")]))], now: LinkSync.now + 1000)
        await settled()
        XCTAssertNil(store.entry(number))
        XCTAssertTrue(store.isInWatchlist(own))
        LinkSync.look(book, table, now: LinkSync.now + 2000)
        XCTAssertEqual(book.items[key]?.v.isNull, true, "the other device hears that it moved")
        XCTAssertEqual(book.items["watchlist|" + own]?.v.isNull, false)
        // Taken off here, from the poster: gone, and no second copy.
        store.toggleWatchlist(film)
        XCTAssertFalse(store.isInWatchlist(own))
        XCTAssertFalse(store.isInWatchlist(number))
    }

    func testAPlaceFromALinkedDeviceThatOnlyHasTheNumber() async {
        store.toggleWatchlist(film)
        await settled()
        store.adoptProgress(film, WatchProgress(videoId: number, position: 600, duration: 6000, updatedAt: Date()))
        await settled()
        XCTAssertNil(store.entry(number))
        XCTAssertEqual(store.entry(own)?.progress?.videoId, own)
        XCTAssertEqual(store.entry(own)?.progress?.position, 600)
    }
}
