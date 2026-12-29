import XCTest
@testable import Harbor

/// BUG 628 with the Apple TV's real list store and its stored book: a title put back past the end stays, also over restarts.
@MainActor
final class Chat6PutBackTVTests: XCTestCase {
    private let table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).filter { $0.key == "list|" })
    private var store: CustomListsStore { .shared }
    private var id = "", key = "", book = LinkBook(), now = 1_800_000_000_000.0
    private var theirs = LinkValue.null, theirBook = LinkBook()

    override func setUp() async throws { store.reload(); id = UUID().uuidString.lowercased(); key = "list|" + id }
    override func tearDown() async throws { store.delete(id) }

    private var theirTable: LinkTable {
        LinkTable([LinkLine(key: "list|", read: { self.theirs.isNull ? [:] : [self.key: self.theirs] }, write: { news in
            guard let value = news[self.key] else { return }
            var plain = value.object
            plain?["log"] = nil
            self.theirs = plain.map(LinkValue.object) ?? .null
        }).joined()])
    }
    private func film(_ id: String) -> MediaItem { MediaItem(id: id, type: .movie, title: "The Name of a Film", poster: URL(string: "https://images.metahub.space/poster/medium/\(id)/img")) }
    private var titles: [String] { store.list(id)?.items.map(\.id) ?? [] }
    private func has(_ titles: [String]) {
        var list = store.list(id) ?? CustomList(id: id, name: "Made-up list")
        list.items = titles.map(film)
        store.adopt(id, list)
    }
    private func look() { now += 1000; LinkSync.look(book, table, now: now) }
    /// Both from what was really stored.
    private func restart() {
        if let data = book.takeChanges(brief: true) { book = LinkBook(data: data, now: now) }
        store.reload()
        look()
    }
    private func meet() {
        look()
        LinkSync.look(theirBook, theirTable, now: now)
        for _ in 0..<2 {
            LinkSync.merge(theirBook, theirTable, book.items, from: "tv", now: now)
            LinkSync.merge(book, table, theirBook.items, from: "phone", now: now)
        }
        restart()
    }
    private func theyTakeOff(_ title: String) {
        var out = theirs.object ?? [:]
        out["items"] = .array((out["items"]?.array ?? []).filter { $0["id"]?.string != title })
        theirs = .object(out)
        now += 1000
        LinkSync.look(theirBook, theirTable, now: now)
    }

    func testPutBackPastTheEndStaysOverRestarts() throws {
        for isSeen in [false, true] {
            store.delete(id)
            (id, book, theirs, theirBook) = (UUID().uuidString.lowercased(), LinkBook(), .null, LinkBook())
            key = "list|" + id
            look()
            let had = (0..<700).map { "tt\(3_000_000 + $0)" }, back = had[0]
            has(had); meet()
            has(Array(had.dropFirst())); meet()
            XCTAssertFalse(LinkSync.listRows(theirs).contains { $0.id == back })
            if isSeen { has(had); look() }
            has(Array(had.dropFirst()) + [back]); look()
            restart()
            for n in [20, 21] {
                theyTakeOff(had[n]); meet()
                XCTAssertTrue(titles.contains(back), "lost after \(n), seen \(isSeen)")
                XCTAssertFalse(titles.contains(had[n]))
            }
            XCTAssertEqual(Set(titles), Set(had).subtracting([had[20], had[21]]))
            // Taken off for good it stays off, here and there.
            has(titles.filter { $0 != back }); meet()
            theyTakeOff(had[22]); meet()
            XCTAssertFalse(titles.contains(back)); XCTAssertFalse(LinkSync.listRows(theirs).contains { $0.id == back })
        }
    }
}
