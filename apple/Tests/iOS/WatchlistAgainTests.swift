@testable import Harbor
import XCTest

/// A film that is added while it is still on the watchlist was chosen at that moment: taking it off on another device before that
/// no longer counts (BUG 317).
@MainActor
final class WatchlistAgainTests: XCTestCase {
    private var store: LibraryStore { .shared }
    private var made = "", before = "", book = LinkBook(), table = LinkTable([])
    private let film = MetaItem(id: "tt9601", type: "movie", name: "Film"), other = MetaItem(id: "tt9602", type: "movie", name: "Other")
    private let key = "watchlist|tt9601"

    override func setUp() async throws {
        before = ProfileStore.shared.activeID
        made = ProfileStore.shared.add(Profile(id: "", name: "Test again")).id
        ProfileStore.shared.switchTo(made)
        table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).filter { $0.key == "watchlist|" })
        look()
        store.toggleWatchlist(film)
        store.toggleWatchlist(other)
        await wait()
        look()
    }
    override func tearDown() async throws {
        ProfileStore.shared.switchTo(before)
        ProfileStore.shared.delete(made)
    }
    private func look() { LinkSync.look(book, table, now: LinkSync.now) }
    private func wait() async { try? await Task.sleep(for: .milliseconds(30)) }
    private func come(off at: Double) {
        LinkSync.merge(book, table, LinkSync.items(.object([key: .object(["at": .number(at), "v": .null, "h": .number(1)])]), now: LinkSync.now), now: LinkSync.now)
    }

    func testAddedAgainAfterItWasTakenOffElsewhere() async {
        await wait()
        let off = LinkSync.now
        await wait()
        store.addToWatchlist(film)
        XCTAssertEqual(store.watchlist.map(\.id), [other.id, film.id], "its place in the list stays")
        look()
        come(off: off)
        XCTAssertTrue(store.isInWatchlist(film.id))
        XCTAssertGreaterThan(book.items[key]?.at ?? 0, off)
        // And then it rests.
        let held = book.items
        await wait()
        look()
        XCTAssertEqual(book.items, held)
    }

    func testOffAndOnAgainBetweenTwoLooks() async {
        await wait()
        let off = LinkSync.now
        await wait()
        store.toggleWatchlist(film)
        store.toggleWatchlist(film)
        look()
        come(off: off)
        XCTAssertTrue(store.isInWatchlist(film.id))
    }

    func testAfterARestart() async {
        await wait()
        let off = LinkSync.now
        await wait()
        store.addToWatchlist(film)
        store.flush()
        LibraryStore.useActiveProfile()
        book = LinkBook(data: book.takeChanges(), now: LinkSync.now)
        look()
        come(off: off)
        XCTAssertTrue(store.isInWatchlist(film.id))
    }

    func testTakenOffAfterwardsItGoes() async {
        store.addToWatchlist(film)
        look()
        await wait()
        come(off: LinkSync.now)
        XCTAssertFalse(store.isInWatchlist(film.id))
    }

    func testWhatNobodyAddedAgainGoes() async {
        await wait()
        let off = LinkSync.now
        look()
        come(off: off)
        XCTAssertFalse(store.isInWatchlist(film.id))
        XCTAssertTrue(store.isInWatchlist(other.id))
    }

    /// The same rule in the account: somebody took it off there before it was added again here.
    func testTakenOffInTheAccountBeforeThat() async {
        let off = Date()
        await wait()
        store.addToWatchlist(film)
        store.merge(remote: [], watchedAt: [:], takenOff: [film.id: off, other.id: off])
        XCTAssertTrue(store.isInWatchlist(film.id))
        XCTAssertFalse(store.isInWatchlist(other.id))
    }

    // MARK: Undo in the Discovery Queue

    private func card(_ id: String) -> MetaItem { MetaItem(id: id, type: "movie", name: "Card " + id, poster: "https://example.com/p.jpg") }
    private func queue(_ cards: [MetaItem]) async -> DiscoveryQueueModel {
        let model = DiscoveryQueueModel { $0 == 1 ? cards : [] }
        await model.loadIfNeeded()
        return model
    }

    /// Put on the list from the card's own page, and then swiped to the right as well.
    func testUndoLeavesWhatWasOnTheListBefore() async {
        let model = await queue([card("tt9603")])
        XCTAssertEqual(model.cards.count, 1)
        store.toggleWatchlist(card("tt9603"))
        await wait()
        store.toggleWatchlist(card("tt9604"))
        let old = store.entry("tt9603")
        look()
        await wait()
        model.decide(.added)
        look()
        model.undo()
        XCTAssertEqual(model.cards.map(\.id), ["tt9603"])
        XCTAssertTrue(store.isInWatchlist("tt9603"))
        XCTAssertEqual(store.entry("tt9603")?.addedAt, old?.addedAt)
        XCTAssertNil(store.entry("tt9603")?.addedAgainAt)
        let order = store.watchlist.map(\.id)
        XCTAssertEqual(order.prefix(2), ["tt9604", "tt9603"])
        await wait()
        look()
        LinkSync.merge(book, table, book.items, now: LinkSync.now)
        XCTAssertEqual(store.watchlist.map(\.id), order)
        XCTAssertEqual(store.entry("tt9603")?.addedAt, old?.addedAt)
    }
    func testUndoTakesOffWhatTheTapAdded() async {
        let model = await queue([card("tt9603")])
        model.decide(.added)
        XCTAssertTrue(store.isInWatchlist("tt9603"))
        model.undo()
        XCTAssertFalse(store.isInWatchlist("tt9603"))
        XCTAssertTrue(store.isInWatchlist(film.id))
    }
    /// Only so many skipped ones are remembered. The one that made room is back after Undo.
    func testUndoOfASkipForgetsNoOther() async {
        let cards = (0...600).map { card("tt97\(1000 + $0)") }, model = await queue(cards)
        for _ in cards { model.decide(.skipped) }
        model.undo()
        let next = await queue([cards[0], cards[600]])
        XCTAssertEqual(next.cards.map(\.id), [cards[600].id])
    }
}
