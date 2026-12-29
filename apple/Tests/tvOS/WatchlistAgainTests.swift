@testable import Harbor
import XCTest

/// A film that is added while it is still on the watchlist was chosen at that moment: taking it off on another device before that
/// no longer counts (BUG 317).
@MainActor
final class WatchlistAgainTests: XCTestCase {
    private let settings = AppSettings.shared, store = LibraryStore.shared
    private var before = "", made = "", book = LinkBook(), table = LinkTable([])
    private let film = MediaItem(id: "tt9601", type: .movie, title: "Film"), other = MediaItem(id: "tt9602", type: .movie, title: "Other")
    private let key = "watchlist|tt9601"

    override func setUp() async throws {
        before = settings.activeProfileID
        made = settings.addProfile(name: "Test again").id
        settings.switchProfile(to: made)
        await wait(300)
        store.isLost = false
        table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).filter { $0.key == "watchlist|" })
        look()
        store.add(film)
        store.add(other)
        await wait()
        look()
    }
    override func tearDown() async throws {
        settings.switchProfile(to: before)
        settings.deleteProfile(id: made)
    }
    private func look() { LinkSync.look(book, table, now: LinkSync.now) }
    private func wait(_ time: Int = 30) async { try? await Task.sleep(for: .milliseconds(time)) }
    private func come(off at: Double) {
        LinkSync.merge(book, table, LinkSync.items(.object([key: .object(["at": .number(at), "v": .null, "h": .number(1)])]), now: LinkSync.now), now: LinkSync.now)
    }

    func testAddedAgainAfterItWasTakenOffElsewhere() async {
        await wait()
        let off = LinkSync.now
        await wait()
        store.add(film)
        look()
        come(off: off)
        XCTAssertTrue(store.isInLibrary(film))
        XCTAssertGreaterThan(book.items[key]?.at ?? 0, off)
        // And then it rests.
        let held = book.items
        await wait()
        look()
        XCTAssertEqual(book.items, held)
    }

    func testAfterARestart() async throws {
        await wait()
        let off = LinkSync.now
        await wait()
        store.add(film)
        store.saveNow()
        let saved = try XCTUnwrap(DiskCache.data.load(StremioLibraryMirror.self, settings.profileFile("stremio-library.json")))
        XCTAssertGreaterThan(saved.chosen?[film.id] ?? 0, off)
    }

    func testTakenOffAfterwardsItGoes() async {
        store.add(film)
        look()
        await wait()
        come(off: LinkSync.now)
        XCTAssertFalse(store.isInLibrary(film))
    }

    func testWhatNobodyAddedAgainGoes() async {
        await wait()
        let off = LinkSync.now
        look()
        come(off: off)
        XCTAssertFalse(store.isInLibrary(film)); XCTAssertTrue(store.isInLibrary(other))
    }
}
