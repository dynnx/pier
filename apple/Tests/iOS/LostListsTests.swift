@testable import Harbor
import XCTest

/// The file of the own lists is gone, and its copy too (BUG 615): nobody took the lists off.
@MainActor
final class LostListsTests: XCTestCase {
    private var first = "", made = ""

    override func setUp() async throws {
        first = ProfileStore.shared.activeID
        made = ProfileStore.shared.add(Profile(id: "", name: "Test lost")).id
        ProfileStore.shared.switchTo(made)
    }
    override func tearDown() async throws { ProfileStore.shared.switchTo(first); ProfileStore.shared.delete(made) }

    func testAMissingFileTakesNoListOffElsewhere() throws {
        let table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).filter { $0.key == "list|" }), book = LinkBook()
        let file = ProfileSpace.current.file(ListsStore.file), now = LinkSync.now
        LinkSync.look(book, table, now: now)
        let list = ListsStore.shared.create(name: "Mine", adding: MetaItem(id: "tt1", type: "movie", name: "Made up")), key = "list|" + list.id.lowercased()
        LinkSync.look(book, table, now: now + 1000)
        for hadCopy in [false, true] {
            if hadCopy { ListsStore.useActiveProfile() }
            for name in [file, Storage.goodCopy(file)] { try? FileManager.default.removeItem(at: Storage.url(name)) }
            ListsStore.useActiveProfile()
            LinkSync.look(book, table, now: now + 2000)
            XCTAssertEqual(book.items[key]?.v.isNull, false, "told as taken off")
            XCTAssertEqual(ListsStore.shared.lists.first?.items.map(\.id), ["tt1"], "and here it is again")
            // The next look tells nothing either; one the person deletes is told.
            LinkSync.look(book, table, now: now + 3000)
            XCTAssertEqual(book.items[key]?.v.isNull, false)
        }
        ListsStore.shared.delete(try XCTUnwrap(ListsStore.shared.lists.first).id)
        ListsStore.useActiveProfile()
        LinkSync.look(book, table, now: now + 4000)
        XCTAssertEqual(book.items[key]?.v.isNull, true)
    }

    /// Lost or damaged before Pier was opened a second time, on a phone that was never in sync: the marks come back with the rest (BUG 788).
    func testTheLibraryOfAFirstDayKeepsItsMarks() throws {
        func film(_ id: String) -> MetaItem { MetaItem(id: id, type: id == "tt3" ? "series" : "movie", name: "Made up " + id) }
        func open(_ profile: String) -> LibraryStore { ProfileStore.shared.switchTo(profile); return .shared }
        let table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).filter { ["watchlist|", "watch|"].contains($0.key) })
        for isGone in [true, false] {
            let person = ProfileStore.shared.add(Profile(id: "", name: "Test marks")).id, other = ProfileStore.shared.add(Profile(id: "", name: "Test other")).id
            defer { ProfileStore.shared.switchTo(made); ProfileStore.shared.delete(person); ProfileStore.shared.delete(other) }
            var store = open(other)
            store.setWatched(true, meta: film("tt9"), videoIds: ["tt9"]); store.flush()
            store = open(person)
            store.adoptWatchlist(film("tt1"), true)
            store.setWatched(true, meta: film("tt1"), videoIds: ["tt1"])
            store.setWatched(true, meta: film("tt2"), videoIds: ["tt2"])
            store.setWatched(true, meta: film("tt3"), videoIds: ["tt3:1:1", "tt3:1:2", "tt3:1:3"])
            store.flush()
            store.setWatched(false, meta: film("tt3"), videoIds: ["tt3:1:2"])
            store.flush()
            let book = LinkBook(), before = store.entries, ticks = try XCTUnwrap(store.openTicks()), file = Storage.url(store.space.file(LibraryStore.file))
            LinkSync.look(book, table, now: LinkSync.now)
            let told = book.items
            _ = open(other)
            if isGone { try FileManager.default.removeItem(at: file) } else { try Data(#"{"tt1":{"id"#.utf8).write(to: file) }
            store = open(person)
            LinkSync.look(book, table, now: LinkSync.now)
            XCTAssertEqual(store.entries.mapValues(\.watched), ["tt1": ["tt1"], "tt2": ["tt2"], "tt3": ["tt3:1:1", "tt3:1:3"]], "gone: \(isGone)")
            XCTAssertEqual(store.entries.mapValues(\.name), before.mapValues(\.name))
            XCTAssertEqual(Set(store.history.map(\.id)), ["tt1", "tt2", "tt3"])
            XCTAssertEqual(store.openTicks(), ticks, "no other device hears of a new tick")
            XCTAssertEqual(book.items, told, "nor of anything else")
            XCTAssertEqual(open(other).entries.mapValues(\.watched), ["tt9": ["tt9"]])
        }
    }

    /// One of the two can't be written: the newest that could be is what the next start reads, and the older one stays whole.
    func testTheNewestLibraryWinsWhenOneOfTheTwoCannotBeWritten() throws {
        func film(_ id: String) -> MetaItem { MetaItem(id: id, type: "movie", name: "Made up " + id) }
        var store: LibraryStore { .shared }
        func watch(_ id: String) { store.setWatched(true, meta: film(id), videoIds: [id]); store.flush() }
        func locked(_ name: String, _ on: Bool) throws { try FileManager.default.setAttributes([.immutable: on], ofItemAtPath: Storage.url(name).path) }
        let file = store.space.file(LibraryStore.file), copy = Storage.goodCopy(file)
        func held(_ name: String) -> [String]? { Storage.load([String: LibraryEntry].self, from: name)?.keys.sorted() }
        LibraryStore.useActiveProfile()
        watch("tt1")
        try locked(copy, true)
        defer { for name in [file, copy] { try? locked(name, false) } }
        watch("tt2")
        XCTAssertEqual(held(file), ["tt1", "tt2"]); XCTAssertEqual(held(copy), ["tt1"], "the older copy stays")
        LibraryStore.useActiveProfile()
        XCTAssertEqual(store.entries.keys.sorted(), ["tt1", "tt2"], "the file is the newer one")
        XCTAssertEqual(held(copy), ["tt1"], "nor does a start take it away")
        try locked(copy, false)
        watch("tt3")
        XCTAssertEqual(held(copy), ["tt1", "tt2", "tt3"])
        try locked(file, true)
        watch("tt4")
        XCTAssertEqual(held(file), ["tt1", "tt2", "tt3"]); XCTAssertEqual(held(copy), ["tt1", "tt2", "tt3"], "never ahead of the file")
        try locked(file, false)
        // Damaged or empty, it never goes over the copy.
        for bad in ["", #"{"tt1":{"id"#] {
            try Data(bad.utf8).write(to: Storage.url(file))
            LibraryStore.useActiveProfile()
            XCTAssertEqual(store.entries.keys.sorted(), ["tt1", "tt2", "tt3"]); XCTAssertEqual(held(copy), ["tt1", "tt2", "tt3"])
        }
    }

    /// A whole file that isn't a library counts as damaged: the copy is read, and nothing of it goes over the copy.
    func testAListInsteadOfALibraryIsDamaged() throws {
        var store: LibraryStore { .shared }
        let film = MetaItem(id: "tt1", type: "movie", name: "Made up"), file = store.space.file(LibraryStore.file)
        LibraryStore.useActiveProfile()
        store.setWatched(true, meta: film, videoIds: ["tt1"]); store.flush()
        let copy = Storage.url(Storage.goodCopy(file)), kept = try Data(contentsOf: copy)
        try Data("[]".utf8).write(to: Storage.url(file))
        LibraryStore.useActiveProfile()
        XCTAssertEqual(store.entry("tt1")?.watched, ["tt1"])
        XCTAssertEqual(try Data(contentsOf: copy), kept)
    }

    func testMissingCountsAsLostOnce() {
        let name = "Profiles/\(made)/made-up.json"
        XCTAssertEqual(Storage.restoreSynced([String].self, from: name, empty: []), [])
        let at = Storage.lostAt([name])
        XCTAssertNotNil(at)
        Thread.sleep(forTimeInterval: 0.01)
        XCTAssertEqual(Storage.restoreSynced([String].self, from: name, empty: []), [])
        XCTAssertEqual(Storage.lostAt([name]), at)
    }
}
