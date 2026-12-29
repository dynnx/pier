import XCTest
@testable import Harbor

/// The Apple TV's own lists against a device that notes when each title came and went, and one that doesn't (public 1.6.0).
@MainActor
final class ListSyncTests: XCTestCase {
    private let table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).filter { $0.key == "list|" })
    private var store: CustomListsStore { .shared }
    private var id = "", key = "", book = LinkBook(), now = 1_800_000_000_000.0

    override func setUp() async throws { store.reload(); id = UUID().uuidString.lowercased(); key = "list|" + id; book = LinkBook() }
    override func tearDown() async throws { store.delete(id) }

    private func film(_ id: String) -> MediaItem { MediaItem(id: id, type: .movie, title: "The Name of a Film", poster: URL(string: "https://images.metahub.space/poster/medium/\(id)/img")) }
    private var titles: [String] { store.list(id)?.items.map(\.id) ?? [] }
    private func has(_ titles: [String]) {
        var list = store.list(id) ?? CustomList(id: id, name: "Made-up list")
        list.items = titles.map(film)
        store.adopt(id, list)
        look()
    }
    private func look() { now += 1000; LinkSync.look(book, table, now: now) }
    /// Closed and opened again.
    private func restart() { if let data = book.takeChanges(brief: true) { book = LinkBook(data: data, now: now) }; look() }
    private func ids(_ value: LinkValue?) -> [String] { LinkSync.listRows(value ?? .null).map(\.id) }

    /// Another device with the shared code.
    @MainActor private final class Phone {
        var list = LinkValue.null, book = LinkBook()
        let key: String
        init(_ key: String) { self.key = key }
        var table: LinkTable {
            LinkTable([LinkLine(key: "list|", read: { self.list.isNull ? [:] : [self.key: self.list] }, write: { news in
                guard let value = news[self.key] else { return }
                var plain = value.object
                plain?["log"] = nil
                self.list = plain.map(LinkValue.object) ?? .null
            }).joined()])
        }
        func change(_ rows: ([LinkValue]) -> [LinkValue], now: Double) {
            var out = list.object ?? [:]
            out["items"] = .array(rows(out["items"]?.array ?? []))
            list = .object(out)
            LinkSync.look(book, table, now: now)
        }
    }
    private func meet(_ phone: Phone) {
        look()
        LinkSync.look(phone.book, phone.table, now: now)
        for _ in 0..<2 {
            LinkSync.merge(phone.book, phone.table, book.items, from: "tv", now: now)
            LinkSync.merge(book, table, phone.book.items, from: "phone", now: now)
        }
        restart()
    }

    /// Neither the settings nor the data cache has the lists any more (BUG 615).
    func testGoneListsAreNotToldAsTakenOff() {
        has(["tt1", "tt2"])
        for _ in 0..<2 {
            UserDefaults.standard.removeObject(forKey: store.defaultsKey)
            DiskCache.data.remove(AppSettings.shared.profileFile("custom-lists.json"))
            store.reload()
            XCTAssertTrue(store.lists.isEmpty)
            look()
            XCTAssertEqual(book.items[key]?.v.isNull, false)
            XCTAssertEqual(titles, ["tt1", "tt2"])
        }
        store.delete(id)
        store.reload(); look()
        XCTAssertEqual(book.items[key]?.v.isNull, true, "deleted by hand")
    }

    func testLongListsKeepTheirTitles() throws {
        for size in [300, 500, 900, 1500] {
            store.delete(id)
            (id, book) = (UUID().uuidString.lowercased(), LinkBook())
            key = "list|" + id
            look()
            let phone = Phone(key), had = (0..<size).map { "tt\(1_000_000 + $0)" }
            has(had)
            meet(phone)
            XCTAssertEqual(titles, had, "\(size)")

            // The first one goes to the very end here, and one is added there.
            has(Array(had.dropFirst()) + [had[0]])
            XCTAssertEqual(LinkSync.takenOff(try XCTUnwrap(book.items[key]?.v)), [], "\(size): moved, not taken off")
            phone.change({ [LinkSync.listRow(id: "tt5", type: "movie", name: "New", poster: "")] + $0 }, now: now)
            meet(phone)
            XCTAssertEqual(Set(titles), Set(had + ["tt5"]), "\(size)")

            // Taken off on both sides at once.
            has(titles.filter { $0 != had[10] })
            phone.change({ $0.filter { $0["id"]?.string != had[20] } }, now: now)
            meet(phone); meet(phone)
            XCTAssertEqual(Set(titles), Set(had + ["tt5"]).subtracting([had[10], had[20]]), "\(size)")
            XCTAssertTrue(Set(ids(phone.list)).isDisjoint(with: [had[10], had[20]]), "\(size)")
            let settled = book.items
            meet(phone); look()
            XCTAssertEqual(book.items, settled, "\(size): at rest")
        }
    }

    /// 1.6.0 sends the whole list as it has it, without notes.
    func testNextToAVersionWithoutNotes() throws {
        look()
        let had = (0..<40).map { "tt\(2_000_000 + $0)" }
        has(had)
        let sent = book.items
        LinkSync.wrote(sent, to: "cloud", book, table)
        var theirs = LinkSync.listRows(try XCTUnwrap(sent[key]?.v)).map(\.row)
        theirs.removeAll { $0["id"]?.string == had[3] }
        theirs.insert(LinkSync.listRow(id: "tt6", type: "movie", name: "Theirs", poster: ""), at: 0)
        has(["tt7"] + had.filter { $0 != had[5] })
        now += 1000
        LinkSync.merge(book, table, [key: LinkItem(at: now, v: .object(["name": .string("Made-up list"), "items": .array(theirs)]))], from: "cloud", now: now)
        restart()
        XCTAssertEqual(Set(titles), Set(had + ["tt6", "tt7"]).subtracting([had[3], had[5]]))
        // What goes back is still a list that version can read.
        let back = try XCTUnwrap(book.items[key]?.v)
        XCTAssertEqual(back["name"]?.string, "Made-up list")
        XCTAssertEqual(ids(back), titles)
    }
}
