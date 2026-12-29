import XCTest
@testable import Harbor

/// An anime episode ticked and unticked by hand (BUG 249): what waits for Trakt, and the order when a lookup is slow. Nothing is sent.
@MainActor
final class Chat6AnimeMarkTVTests: XCTestCase {
    private var before = "", mine = "", told: [String] = []
    private let found = WatchedEverywhere.find
    private let entry = MediaItem(id: "kitsu:99990349", type: .anime, title: "Made-up 2nd Season", imdbID: "tt99990351")
    private let show = MediaItem(id: "tt99990351", type: .series, title: "Made-up")

    override func setUp() async throws {
        before = AppSettings.shared.activeProfileID
        mine = AppSettings.shared.addProfile(name: "Anna").id
        AppSettings.shared.switchProfile(to: mine)
        WatchedEverywhere.tell = { self.told.append("\($0.id) \($1.map { "\($0.season)x\($0.number)" } ?? "-") \($2)") }
    }
    override func tearDown() async throws {
        await WatchedEverywhere.animeMarks?.value
        WatchedEverywhere.tell = WatchedEverywhere.send
        WatchedEverywhere.find = found
        AppSettings.shared.switchProfile(to: before)
        AppSettings.shared.deleteProfile(id: mine)
    }
    private func own(_ number: Int) -> Episode { Episode(id: "kitsu:99990349:\(number)", title: "", season: 1, number: number) }
    private func shows(_ season: Int, _ number: Int) -> Episode { Episode(id: "tt99990351:\(season):\(number)", title: "", season: season, number: number) }
    private func place(_ number: Int) -> AnimeEpisodeInfo { AnimeEpisodeInfo(number: number, imdbID: "tt99990351", imdbSeason: 2, imdbEpisode: number) }

    /// A tick that couldn't be sent waits under the show's number. The untick takes that one off, and only that one.
    func testAnUntickTakesTheWaitingTickBack() async {
        func waits(_ season: Int, _ number: Int) -> TrackerOutbox.Item {
            TrackerOutbox.Item(service: .trakt, owner: "anna", title: .init(show, shows(season, number)), at: Date(), byHand: true)
        }
        AppSettings.shared[.trackerOutbox] = TrackerOutbox(items: [waits(2, 5), waits(1, 5), waits(2, 6)])
        WatchedEverywhere.mark(entry, own(5), false, place: place(5))
        await WatchedEverywhere.animeMarks?.value
        XCTAssertEqual(AppSettings.shared[.trackerOutbox].items.map { "\($0.title.season ?? 0)x\($0.title.number ?? 0)" }.sorted(), ["1x5", "2x6"])
        XCTAssertEqual(told, ["tt99990351 2x5 false"])
    }

    /// The first lookup takes long, the later marks need none.
    func testASlowLookupKeepsTheOrder() async {
        WatchedEverywhere.find = { _, _ in
            try? await Task.sleep(for: .milliseconds(300))
            return self.place(5)
        }
        WatchedEverywhere.mark(entry, own(5), true)
        WatchedEverywhere.mark(entry, own(5), false, place: place(5))
        WatchedEverywhere.mark(entry, own(5), true, place: place(5))
        await WatchedEverywhere.animeMarks?.value
        XCTAssertEqual(told, ["tt99990351 2x5 true", "tt99990351 2x5 false", "tt99990351 2x5 true"])
        XCTAssertTrue(LibraryStore.shared.isWatched(item: entry, episode: own(5)))
    }

    /// Somebody else is picked during the lookup: neither their waiting list nor their Trakt hears of it.
    func testAnUntickDuringASwitchLeavesTheNextOnesWaitingListAlone() async {
        let ben = AppSettings.shared.addProfile(name: "Ben").id
        let waiting = TrackerOutbox.Item(service: .trakt, owner: "ben", title: .init(show, shows(2, 5)), at: Date(), byHand: true)
        AppSettings.shared.set(.trackerOutbox, TrackerOutbox(items: [waiting]), of: ben)
        WatchedEverywhere.find = { _, _ in
            AppSettings.shared.switchProfile(to: ben)
            return self.place(5)
        }
        WatchedEverywhere.mark(entry, own(5), false)
        await WatchedEverywhere.animeMarks?.value
        XCTAssertEqual(AppSettings.shared.value(.trackerOutbox, of: ben).items.count, 1)
        XCTAssertEqual(told, [])
        AppSettings.shared.switchProfile(to: mine)
        AppSettings.shared.deleteProfile(id: ben)
    }
}
