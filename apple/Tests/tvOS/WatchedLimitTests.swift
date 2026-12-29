import XCTest
@testable import Harbor

/// BUG 234, 235 and 246: one limit for the tick, Continue Watching and the place a film starts at, and what the trackers hear.
@MainActor
final class WatchedLimitTests: XCTestCase {
    private var library: LibraryStore { .shared }
    private var settings: AppSettings { .shared }
    private let film = MediaItem(id: "tt99990234", type: .movie, title: "Limit film")
    private let show = MediaItem(id: "tt99990235", type: .series, title: "Limit show")
    private let episodes = (1...3).map { Episode(id: "tt99990235:1:\($0)", title: "E\($0)", season: 1, number: $0) }
    private var before = "", mine = ""

    override func setUp() async throws {
        before = settings.activeProfileID
        mine = settings.addProfile(name: "Limit").id
        settings.switchProfile(to: mine)
        try await Task.sleep(for: .milliseconds(200))
    }
    override func tearDown() async throws {
        settings.switchProfile(to: before)
        settings.deleteProfile(id: mine)
        try await Task.sleep(for: .milliseconds(200))
    }

    private var card: ContinueWatchingEntry? { library.continueWatching.first { $0.item.id == film.id } }

    /// Whatever the limit is: while the card is there, the film goes on where it was, and afterwards it is watched.
    func testTheCardAndThePlaceGoTogether() {
        for limit in [70, 85, 100] {
            settings[.playerWatchedThreshold] = limit
            for percent in stride(from: 60, through: 95, by: 5) {
                library.clearHistory(for: film)
                library.saveProgress(item: film, episode: nil, position: Double(percent) * 72, duration: 7200, isFinal: true)
                let isDone = percent >= limit, text = "\(percent)% with a limit of \(limit)%"
                XCTAssertEqual(card == nil, isDone, "card, " + text)
                XCTAssertEqual(library.resumePosition(for: film, episodeID: nil) == nil, isDone, "place, " + text)
                XCTAssertEqual(library.isWatched(item: film, episode: nil), isDone, "tick, " + text)
            }
        }
    }

    func testAnEpisodePastTheLimitIsTickedAndTheNextOneIsUp() {
        settings[.playerWatchedThreshold] = 70
        library.registerEpisodes(for: show, episodes: episodes)
        library.saveProgress(item: show, episode: episodes[0], position: 2250, duration: 3000, isFinal: true, episodes: episodes)
        XCTAssertTrue(library.isWatched(item: show, episode: episodes[0]))
        let entry = library.continueWatching.first { $0.item.id == show.id }
        XCTAssertEqual(entry?.isUpNext, true)
        XCTAssertEqual(entry?.episode, 2)
    }

    func testAnimeHasItsOwnLimit() {
        settings[.playerWatchedThreshold] = 95
        settings[.playerAnimeWatchedThreshold] = 60
        XCTAssertEqual(LibraryStore.finishedRatio("kitsu:1"), 0.6)
        XCTAssertEqual(LibraryStore.finishedRatio("tt1", "anime"), 0.6)
        XCTAssertEqual(LibraryStore.finishedRatio("tt1", "movie"), 0.95)
    }

    /// The app's update alone changes nothing: without a limit of the person's own the card goes at 90 % and a start is new from 85 %.
    func testWithoutAChoiceEverythingIsAsItWas() {
        XCTAssertFalse(settings.isChosen(.playerWatchedThreshold))
        for (percent, hasCard, hasPlace, isTicked) in [(80, true, true, false), (87, true, false, false), (89, true, false, false), (90, false, false, true)] {
            library.clearHistory(for: film)
            library.saveProgress(item: film, episode: nil, position: Double(percent) * 72, duration: 7200, isFinal: true)
            XCTAssertEqual(card != nil, hasCard, "card, \(percent)%")
            XCTAssertEqual(library.resumePosition(for: film, episodeID: nil) != nil, hasPlace, "place, \(percent)%")
            XCTAssertEqual(library.isWatched(item: film, episode: nil), isTicked, "tick, \(percent)%")
        }
        settings[.playerWatchedThreshold] = 85
        XCTAssertTrue(settings.isChosen(.playerWatchedThreshold), "85 chosen by hand is a choice")
    }

    /// "Standard" in Settings is the way back, here and on the other Apple TVs.
    func testStandardIsTheWayBack() throws {
        for anime in [false, true] {
            let choice = PlayerSettingsOptions.watchedChoice(anime: anime), key: SettingKey<Int> = anime ? .playerAnimeWatchedThreshold : .playerWatchedThreshold
            let line = try XCTUnwrap(CloudSettings.lines.first { $0.key == "set|tvos|" + key.name })
            func sent() throws -> LinkValue { try XCTUnwrap(line.read()?[line.key]) }
            XCTAssertEqual(choice.wrappedValue, 0)
            let standard = try sent()
            XCTAssertEqual(standard, .number(Double(key.defaultValue)), "what versions before this one send")
            choice.wrappedValue = key.defaultValue
            let byHand = try sent()
            XCTAssertNotEqual(byHand, standard); XCTAssertEqual(PlayerSettingsOptions.chosenRatio(anime: anime), 0.85)
            choice.wrappedValue = 0
            XCTAssertFalse(settings.isChosen(key)); XCTAssertNil(PlayerSettingsOptions.chosenRatio(anime: anime)); XCTAssertEqual(try sent(), standard)
            line.write([line.key: standard]); XCTAssertFalse(settings.isChosen(key), "hearing the standard is no choice")
            line.write([line.key: byHand]); XCTAssertEqual(choice.wrappedValue, key.defaultValue); XCTAssertEqual(try sent(), byHand)
            line.write([line.key: .number(70)]); XCTAssertEqual(choice.wrappedValue, 70)
            line.write([line.key: .number(700)]); XCTAssertEqual(choice.wrappedValue, 70)
            line.write([line.key: standard]); XCTAssertEqual(choice.wrappedValue, 0)
        }
    }

    /// A film stopped at 92 % under a limit of 95 % is still being watched, here and for the other devices, also after a lower limit.
    func testTheOtherDevicesHearTheLimitItWasPlayedUnder() {
        func isKept() -> Bool { library.own.continueWatching.contains { $0.item.id == film.id } }
        settings[.playerWatchedThreshold] = 95
        library.saveProgress(item: film, episode: nil, position: 6624, duration: 7200, isFinal: true)
        XCTAssertNotNil(card); XCTAssertTrue(isKept())
        settings[.playerWatchedThreshold] = 60
        library.changed()
        XCTAssertNil(card, "hidden here"); XCTAssertTrue(isKept(), "but nobody took it off")
        library.saveProgress(item: film, episode: nil, position: 5000, duration: 7200, isFinal: true)
        XCTAssertFalse(isKept(), "played past the limit it is done everywhere")
    }

    /// BUG 614: a film at 93 % from a device with a limit of 95. Here it is past the limit, and no other device hears that it was taken off.
    func testAPlaceFromAHigherLimitIsNotToldAsTakenOff() {
        let table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).filter { $0.key == "watch|" })
        let key = "watch|\(film.id)|\(film.id)", hour = 3_600_000.0
        for limit in [nil, 85] as [Int?] {
            if let limit { settings[.playerWatchedThreshold] = limit }
            library.clearHistory(for: film)
            let book = LinkBook(); LinkSync.look(book, table, now: LinkSync.now)
            let row: LinkValue = .object(["type": .string("movie"), "name": .string("Limit film"), "poster": .string(""), "position": .number(6696), "duration": .number(7200)])
            LinkSync.merge(book, table, [key: LinkItem(at: LinkSync.now, v: row)], now: LinkSync.now)
            LinkSync.look(book, table, now: LinkSync.now + hour)
            XCTAssertEqual(book.items[key]?.v.isNull, false, "limit \(limit ?? 0)")
            // Played here past the limit it is done everywhere.
            library.saveProgress(item: film, episode: nil, position: 3000, duration: 7200, isFinal: true)
            LinkSync.look(book, table, now: LinkSync.now + 2 * hour)
            library.saveProgress(item: film, episode: nil, position: 6700, duration: 7200, isFinal: true)
            LinkSync.look(book, table, now: LinkSync.now + 3 * hour)
            XCTAssertEqual(book.items[key]?.v.isNull, true)
        }
    }

    /// The setting decides what is shown. What was saved before stays as it is, and nothing about it goes to an account.
    func testAnotherLimitChangesNothingThatIsSaved() {
        settings[.playerWatchedThreshold] = 95
        library.saveProgress(item: film, episode: nil, position: 5760, duration: 7200, isFinal: true)
        library.registerEpisodes(for: show, episodes: episodes)
        library.saveProgress(item: show, episode: episodes[0], position: 2400, duration: 3000, isFinal: true, episodes: episodes)
        library.mirror.dirty = [:]
        let items = library.mirror.items, resume = library.mirror.resume, watched = library.mirror.watched, ticks = library.ticks
        for limit in [70, 95] {
            settings[.playerWatchedThreshold] = limit
            library.changed()
            XCTAssertEqual(library.mirror.items, items); XCTAssertEqual(library.mirror.resume, resume); XCTAssertEqual(library.mirror.watched, watched)
            XCTAssertTrue(library.mirror.dirty.isEmpty, "nothing is waiting to be sent")
            XCTAssertEqual(library.ticks, ticks)
            XCTAssertEqual(card == nil, limit == 70)
        }
    }

    // MARK: What the trackers hear

    private typealias Tracker = IntegrationScrobbleTracker
    private func play(_ tracker: inout Tracker, _ seconds: [Double], limit: Double = 90) -> [Tracker.Action] {
        // Played, not jumped: as much time goes by as film.
        seconds.compactMap {
            tracker.progress(key: "film", position: $0, duration: 1000, finished: $0 >= 850, threshold: limit, now: Date(timeIntervalSince1970: 1_800_000_000 + $0))
        }
    }

    func testTheTrackersHaveTheirOwnLimit() {
        var tracker = Tracker()
        XCTAssertEqual(play(&tracker, [800, 860, 890]), [.start(80)])
        XCTAssertEqual(play(&tracker, [905]), [.stop(100)])
    }

    func testWatchingItAgainRightAwayIsSentAgain() {
        var tracker = Tracker()
        XCTAssertEqual(play(&tracker, [800, 950]), [.start(80), .stop(100)])
        XCTAssertNil(tracker.stopped(key: "film", position: 980, duration: 1000, threshold: 90))
        XCTAssertEqual(play(&tracker, [10, 14, 950]), [.start(1), .stop(100)])
    }

    /// Another source for the last minutes is the same viewing.
    func testAnotherSourceNearTheEndIsNotASecondViewing() {
        var tracker = Tracker()
        XCTAssertEqual(play(&tracker, [800, 950]), [.start(80), .stop(100)])
        XCTAssertNil(tracker.stopped(key: "film", position: 955, duration: 1000, threshold: 90))
        XCTAssertEqual(play(&tracker, [955, 960]), [])
    }
}
