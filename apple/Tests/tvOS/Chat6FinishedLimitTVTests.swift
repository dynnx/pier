import XCTest
@testable import Harbor

/// Separate tester. BUG 234/235: changing "Mark as watched at" is about what the screens show. It takes nothing off on the
/// other devices and leaves the saved titles alone. Every saved thing here is written by the app's own code.
@MainActor
final class Chat6FinishedLimitTVTests: XCTestCase {
    private var library: LibraryStore { .shared }
    private var settings: AppSettings { .shared }
    private let films = (1...6).map { MediaItem(id: "tt9999630\($0)", type: .movie, title: "Made-up Film \($0)") }
    private let show = MediaItem(id: "tt99996400", type: .series, title: "Made-up Show")
    private let episodes = (1...3).map { Episode(id: "tt99996400:1:\($0)", title: "E\($0)", season: 1, number: $0) }
    private let table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).filter { $0.key == "watch|" })
    private var before = "", mine = ""

    override func setUp() async throws {
        before = settings.activeProfileID
        mine = settings.addProfile(name: "Limit").id
        settings.switchProfile(to: mine)
        try await Task.sleep(for: .milliseconds(200))
        settings[.stremioSession] = .signedOut
        library.isLost = false
        settings[.playerWatchedThreshold] = 90
    }
    override func tearDown() async throws {
        settings.switchProfile(to: before)
        settings.deleteProfile(id: mine)
        try await Task.sleep(for: .milliseconds(200))
    }

    /// As the setting's page does it.
    private func limit(_ percent: Int) { settings[.playerWatchedThreshold] = percent; library.changed() }
    /// As `RemoteSync.lookAtChoices`.
    private func look(_ book: LinkBook) {
        let before = book.items
        LinkSync.look(book, table, now: LinkSync.now)
        LinkSyncTable.dateWatching(book, before: before)
    }
    private func removals(_ book: LinkBook) -> [String] { book.items.filter(\.value.v.isNull).map(\.key).sorted() }
    private func key(_ film: MediaItem) -> String { "watch|\(film.id)|\(film.id)" }

    /// Films left at 70 to 88 %, noted for the other devices; then the limit goes down to 60 and back up.
    func testALowerLimitTakesNoFilmOffOnOtherDevices() {
        let book = LinkBook(); look(book)
        for (n, film) in films.enumerated() { library.saveProgress(item: film, episode: nil, position: (70 + Double(n) * 3.6) * 72, duration: 7200, isFinal: true) }
        look(book)
        XCTAssertEqual(films.filter { book.items[key($0)]?.v.isNull == false }.count, films.count, "all noted")
        let known = book.items
        limit(60)
        look(book)
        print("CHAT6 limit 90 to 60, removals told:", removals(book), "by hand:", book.items.values.filter { $0.v.isNull && $0.byHand }.count)
        XCTAssertEqual(removals(book), [], "nobody took these off")
        limit(90)
        look(book)
        XCTAssertEqual(book.items, known, "and back again it is as before")
    }

    /// The same with an episode: elsewhere its place stays, and the next one isn't pushed forward.
    func testALowerLimitMovesNoShowOnElsewhere() {
        let book = LinkBook(); look(book)
        library.registerEpisodes(for: show, episodes: episodes)
        library.saveProgress(item: show, episode: episodes[0], position: 2400, duration: 3000, isFinal: true, episodes: episodes)
        look(book)
        let known = book.items
        XCTAssertEqual(book.items["watch|\(show.id)|\(episodes[0].id)"]?.v.isNull, false)
        limit(70)
        look(book)
        print("CHAT6 show, limit 90 to 70:", book.items.map { "\($0.key) null=\($0.value.v.isNull)" }.sorted())
        XCTAssertEqual(book.items, known)
    }

    /// The iPhone's own limit is 92 %: a film left at 88 there is still being watched there.
    func testAPlaceFromAPhoneWithAHigherLimitIsNotGivenBackAsTakenOff() {
        settings[.playerWatchedThreshold] = 85
        let book = LinkBook(); look(book)
        func row(_ position: Double) -> LinkValue {
            .object(["type": .string("movie"), "name": .string("Made-up Film"), "poster": .string(""), "position": .number(position), "duration": .number(7200)])
        }
        let hour = 3_600_000.0
        LinkSync.merge(book, table, [key(films[0]): LinkItem(at: LinkSync.now - 2 * hour, v: row(3000))], now: LinkSync.now)
        look(book)
        LinkSync.merge(book, table, [key(films[0]): LinkItem(at: LinkSync.now - hour, v: row(6336))], now: LinkSync.now)
        look(book); library.changed(); look(book)
        XCTAssertEqual(removals(book), [])
        XCTAssertEqual(book.items[key(films[0])]?.v["position"]?.number, 6336)
    }

    /// Really watched past the limit still counts as done everywhere.
    func testAFilmWatchedPastTheLimitIsStillTakenOff() {
        let book = LinkBook(); look(book)
        library.saveProgress(item: films[0], episode: nil, position: 3600, duration: 7200)
        look(book)
        library.saveProgress(item: films[0], episode: nil, position: 6900, duration: 7200, isFinal: true)
        look(book)
        XCTAssertEqual(removals(book), [key(films[0])])
    }

    /// Nothing is marked, changed or waiting to be sent because of the setting.
    func testTheSavedTitlesStayAsTheyAre() {
        library.registerEpisodes(for: show, episodes: episodes)
        library.saveProgress(item: show, episode: episodes[0], position: 2400, duration: 3000, episodes: episodes)
        for film in films { library.saveProgress(item: film, episode: nil, position: 5400, duration: 7200) }
        let mirror = library.mirror, ticks = library.ticks
        for percent in [50, 100, 70, 90] {
            limit(percent)
            XCTAssertEqual(library.mirror.items, mirror.items, "\(percent)")
            XCTAssertEqual(library.mirror.watched, mirror.watched, "\(percent)")
            XCTAssertEqual(library.mirror.resume, mirror.resume, "\(percent)")
            XCTAssertEqual(library.mirror.dirty, mirror.dirty, "\(percent)")
            XCTAssertEqual(library.ticks, ticks, "\(percent)")
            XCTAssertNil(library.pushTask, "nothing on its way to Stremio")
        }
    }
}
