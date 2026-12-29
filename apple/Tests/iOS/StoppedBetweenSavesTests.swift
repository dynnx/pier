@testable import Harbor
import XCTest

/// iOS stops the app right after a sync: whatever the sync book in its file says, the library's file has it too. Otherwise the next
/// start takes the old library for a change made here, and tells it as the newest (BUG 635).
@MainActor
final class StoppedBetweenSavesTests: XCTestCase {
    private var first = "", made = ""
    private let film = MetaItem(id: "tt1", type: "movie", name: "Made up")
    private let place = "watch|tt2|tt2"

    override func setUp() async throws {
        first = ProfileStore.shared.activeID
        made = ProfileStore.shared.add(Profile(id: "", name: "Test stopped")).id
        ProfileStore.shared.switchTo(made)
    }
    override func tearDown() async throws { ProfileStore.shared.switchTo(first); ProfileStore.shared.delete(made) }

    private func place(_ position: Double) -> LinkValue {
        .object(["type": .string("movie"), "name": .string("Made up too"), "poster": .string(""), "position": .number(position), "duration": .number(6000)])
    }
    /// Only what is in the files is left, a moment after the sync.
    private func startAgain(has at: Double) async throws -> LinkBook {
        // The book comes a moment after the library. Whenever it is there, the library's file has to be up to date.
        let file = Storage.url(ProfileSpace.current.file("link-book.json"))
        for _ in 0..<200 where LinkBook(data: try? Data(contentsOf: file), now: LinkSync.now).items[place]?.at != at { try await Task.sleep(for: .milliseconds(20)) }
        let data = try Data(contentsOf: Storage.url(ProfileSpace.current.file("link-book.json")))
        LibraryStore.useActiveProfile()
        return LinkBook(data: data, now: LinkSync.now)
    }

    func testWhatCameInIsInTheLibraryBeforeTheBook() async throws {
        _ = LibraryStore.shared.toggleWatchlist(film)
        var (book, table, _) = LinkCenter.shared.openForCloud()
        let start = LinkSync.now
        LinkSync.merge(book, table, [place: LinkItem(at: start - 5000, v: place(600))], now: start)
        LinkCenter.shared.closeForCloud(news: false)
        LibraryStore.shared.flush()
        XCTAssertEqual(LibraryStore.shared.entry("tt2")?.progress?.position, 600)

        // From another device: watched on, and the film taken off the watchlist.
        (book, table, _) = LinkCenter.shared.openForCloud()
        let off = "watchlist|tt1", at = max(LinkSync.now, (book.items[off]?.at ?? 0) + 1)
        LinkSync.merge(book, table, [place: LinkItem(at: at, v: place(1200)), off: LinkItem(at: at, v: .null, byHand: true)], now: at)
        XCTAssertFalse(LibraryStore.shared.isInWatchlist("tt1"))
        LinkCenter.shared.closeForCloud(news: false)

        let later = try await startAgain(has: at)
        XCTAssertEqual(later.items[place]?.at, at)
        XCTAssertFalse(LibraryStore.shared.isInWatchlist("tt1"), "the library's file is behind the book")
        XCTAssertEqual(LibraryStore.shared.entry("tt2")?.progress?.position, 1200)
        LinkSync.look(later, table, now: LinkSync.now + 60_000)
        XCTAssertEqual(later.items[off]?.v, .null, "put on again for everyone")
        XCTAssertEqual(later.items[place]?.at, at, "the old place is told as the newest")
        XCTAssertEqual(later.items[place]?.v["position"]?.number, 1200)
    }

    /// The book is written before the lists get what came in. A place that came with it isn't in that book, so it is asked for again.
    func testStoppedInTheMiddleOfAList() throws {
        let list = ListsStore.shared.create(name: "Mine", adding: film), key = "list|" + list.id.lowercased()
        let (book, table, _) = LinkCenter.shared.openForCloud()
        let at = max(LinkSync.now, (book.items[key]?.at ?? 0) + 1), write = book.save
        var between: Data?
        book.save = {
            write?()
            if between == nil { between = try? Data(contentsOf: Storage.url(ProfileSpace.current.file("link-book.json"))) }
        }
        defer { book.save = write }
        let row = LinkSync.listRow(id: "tt3", type: "movie", name: "Made up three", poster: "")
        LinkSync.merge(book, table, [key: LinkItem(at: at, v: .object(["name": .string("Mine"), "items": .array([row])])), place: LinkItem(at: at, v: place(1200))], now: at)
        let kept = LinkBook(data: try XCTUnwrap(between), now: LinkSync.now)
        XCTAssertNil(kept.items[place])
        XCTAssertTrue(kept.owed.contains(key))
    }
}
