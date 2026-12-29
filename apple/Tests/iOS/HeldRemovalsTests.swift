@testable import Harbor
import XCTest

/// Rule 12 of tools/parity/KEYS.md on the iPhone (BUG 510): what an older app says was taken off all at once is held back, and
/// only that. With the real library, in a profile of its own.
@MainActor
final class HeldRemovalsTests: XCTestCase {
    private var store: LibraryStore { .shared }
    private var first = "", made: [String] = []
    private var book = LinkBook(), table = LinkTable([]), start = 0.0
    private let films = (1 ... 6).map { "tt70\($0)" }, shows = (1 ... 6).map { "tt80\($0)" }
    private var listed: [String] { films.map { "watchlist|" + $0 } }
    private var places: [String] { shows.map { place($0, 1) } }
    private func place(_ id: String, _ episode: Int) -> String { "watch|\(id)|\(id):1:\(episode)" }

    override func setUp() async throws {
        first = ProfileStore.shared.activeID
        start = LinkSync.now - 600_000
        device()
        fill()
    }
    override func tearDown() async throws {
        ProfileStore.shared.switchTo(first)
        for id in made { ProfileStore.shared.delete(id) }
    }
    /// Another one, with nothing on it.
    private func device() {
        made.append(ProfileStore.shared.add(Profile(id: "", name: "Test held")).id)
        ProfileStore.shared.switchTo(made.last!)
        table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).filter { ["watchlist|", "watch|"].contains($0.key) })
        book = LinkBook()
    }
    private func fill() {
        LinkSync.look(book, table, now: start)
        come(Dictionary(uniqueKeysWithValues: listed.map { ($0, film(at: start + 1)) } + places.map { ($0, episode(at: start + 1)) }), at: start + 10)
        XCTAssertEqual(store.watchlist.map(\.id).sorted(), films)
        XCTAssertEqual(store.continueWatching.map(\.id).sorted(), shows)
    }
    private func film(at: Double) -> LinkValue { .object(["at": .number(at), "v": .object(["type": .string("movie"), "name": .string("Film"), "poster": .string("")])]) }
    private func episode(at: Double, position: Double = 600) -> LinkValue {
        .object(["at": .number(at), "v": .object(["type": .string("series"), "name": .string("Show"), "poster": .string(""), "position": .number(position), "duration": .number(2400)])])
    }
    /// As version 1.6.1 writes it; a newer one marks what somebody did.
    private func off(_ keys: [String], at: Double, marked: Bool = false) -> [String: LinkValue] {
        Dictionary(uniqueKeysWithValues: keys.map { ($0, .object(marked ? ["at": .number(at), "v": .null, "h": .number(1)] : ["at": .number(at), "v": .null])) })
    }
    private func come(_ rows: [String: LinkValue], at now: Double) { LinkSync.merge(book, table, LinkSync.items(.object(rows), now: now), now: now) }
    private var here: [String] { table.lines.flatMap { ($0.read() ?? [:]).keys }.sorted() }
    /// Closed and opened again.
    private func reopen() {
        store.flush()
        if let data = book.takeChanges() { book = LinkBook(data: data, now: LinkSync.now) }
        LibraryStore.useActiveProfile()
    }

    // MARK: Held back

    func testABatchFromAnOlderAppTakesNothingOff() async throws {
        let before = here
        let gone = off(listed + places, at: start + 1000)
        // From a screen, twice, with the app closed in between; then as the file on GitHub has it, in parts.
        for _ in 0 ..< 2 {
            var sent: [String: LinkValue] = [:]
            try await LinkSync.exchange(book, table, now: { self.start + 2000 }) { body in
                sent.merge(body["items"]?.object ?? [:]) { $1 }
                return .object(["v": .number(1), "items": .object(gone), "more": .bool(false), "want": .array([])])
            }
            XCTAssertEqual(sent.values.filter { $0["v"]?.isNull == true }.count, 0, "it isn't passed on")
            XCTAssertEqual(here, before)
            reopen()
        }
        for key in (listed + places).sorted() { come([key: gone[key]!], at: start + 3000) }
        LinkSync.look(book, table, now: start + 4000)
        reopen()
        XCTAssertEqual(here, before)
        XCTAssertEqual(store.watchlist.count, 6)
        XCTAssertEqual(store.continueWatching.map { $0.progress?.position }, Array(repeating: 600, count: 6))
    }

    func testTwoAreHeldWhenThatWouldEmptyAList() {
        come(off(Array(listed.prefix(4)), at: start + 1000, marked: true), at: start + 1100)
        XCTAssertEqual(store.watchlist.count, 2)
        come(off(Array(listed.suffix(2)), at: start + 2000), at: start + 2100)
        XCTAssertEqual(store.watchlist.map(\.id).sorted(), Array(films.suffix(2)))
    }

    /// Nothing is lost and nothing comes back twice, whatever happens to a title after that.
    func testWhatIsHeldGoesOnAsBefore() {
        let before = here, gone = off(listed + places, at: start + 1000)
        come(gone, at: start + 1100)
        XCTAssertEqual(here, before)
        // Watched on, and put on again, on the device that sent them.
        come([places[0]: episode(at: start + 2000, position: 900), listed[0]: film(at: start + 2000)], at: start + 2100)
        XCTAssertEqual(here, before)
        XCTAssertEqual(store.entry(shows[0])?.progress?.position, 900)
        XCTAssertEqual(store.watchlist.filter { $0.id == films[0] }.count, 1)
        // Taken off by somebody after all: it goes, and an old batch doesn't bring it back or take the others.
        come(off([listed[1]], at: start + 3000, marked: true), at: start + 3100)
        come(gone, at: start + 3200)
        LinkSync.look(book, table, now: start + 3300)
        XCTAssertEqual(here, before.filter { $0 != listed[1] })
        // The same from here.
        store.toggleWatchlist(store.entry(films[2])!.meta)
        LinkSync.look(book, table, now: start + 4000)
        come(gone, at: start + 4100)
        reopen()
        XCTAssertEqual(here, before.filter { $0 != listed[1] && $0 != listed[2] })
        XCTAssertEqual(book.items[listed[2]]?.v, .null)
    }

    // MARK: Let through

    /// Written down and read again, also in the short form of a large library, a removal still says that somebody made it.
    func testTheMarkSurvivesARestart() throws {
        for count in [0, LinkSync.maxItems + 1] {
            let book = LinkBook()
            for n in 0..<count { book.items["watchlist|many\(n)"] = LinkItem(at: start, v: .bool(true)); book.marks["watchlist|many\(n)"] = "true" }
            book.items[listed[0]] = LinkItem(at: start, v: .null, byHand: true)
            book.items[listed[1]] = LinkItem(at: start, v: .null)
            LinkSync.merge(book, LinkTable([]), ["later|thing": LinkItem(at: start, v: .bool(true))], now: start)
            let again = LinkBook(data: try XCTUnwrap(book.takeChanges(brief: true)), now: start)
            XCTAssertEqual(again.items[listed[0]]?.byHand, true, "\(count)")
            XCTAssertEqual(again.items[listed[1]]?.byHand, false, "\(count)")
            if count > 0 { XCTAssertEqual(again.items["watchlist|many0"]?.v, LinkBook.inStore) }
        }
    }

    func testANormalRemovalGoesThrough() {
        come(off([listed[0], places[0]], at: start + 1000), at: start + 1100)
        come(off(Array(listed[1 ... 3]), at: start + 2000), at: start + 2100)
        XCTAssertEqual(here, (listed.suffix(2) + places.suffix(5)).sorted())
        // One after the other, each with its own time.
        for (n, key) in places.dropFirst().enumerated() { come(off([key], at: start + 3000 + Double(n)), at: start + 3100) }
        XCTAssertEqual(store.continueWatching.count, 0)
    }

    func testTheNextEpisodesAreNoRemoval() {
        var rows = off(places, at: start + 1000)
        for id in shows { rows[place(id, 2)] = episode(at: start + 1000) }
        come(rows, at: start + 1100)
        XCTAssertEqual(store.continueWatching.compactMap { $0.progress?.videoId }.sorted(), shows.map { "\($0):1:2" })
    }

    /// Everything taken off by the person here says so, and another device takes all of it off.
    func testAClearedListArrivesOnTheOtherDevice() {
        for id in films { store.toggleWatchlist(store.entry(id)!.meta) }
        for id in shows { store.hideFromContinue(id) }
        LinkSync.look(book, table, now: LinkSync.now)
        let sent = LinkSync.pick(book, table, theirs: [:]) { _ in true }.items, rows = LinkSync.value(sent).object ?? [:]
        XCTAssertEqual((listed + places).filter { rows[$0]?["v"] != .null || rows[$0]?["h"]?.number != 1 }, [], "off, and marked")
        // By way of the file on GitHub.
        var file = CloudFile()
        file.take(sent, now: LinkSync.now)
        let raw = LinkValue(data: Data(file.text.utf8))?["items"]?.object ?? [:]
        device()
        fill()
        come(raw, at: LinkSync.now)
        XCTAssertEqual(here, [])
        // It passes the mark on.
        XCTAssertEqual(LinkSync.value(book.items)[listed[0]]?["h"]?.number, 1)
    }

    /// BUG 112: what the Stremio account took off was not done here, so nothing says it was.
    func testWhatTheAccountTookOffIsNotMarked() {
        store.merge(remote: [], takenOff: Dictionary(uniqueKeysWithValues: films.map { ($0, Date()) }))
        XCTAssertEqual(store.watchlist.count, 0)
        LinkSync.look(book, table, now: LinkSync.now)
        let rows = LinkSync.value(book.items).object ?? [:]
        XCTAssertEqual(listed.filter { rows[$0]?["h"] != nil || rows[$0]?["v"]?.isNull == true }, [])
    }
}
