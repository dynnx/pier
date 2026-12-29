@testable import Harbor
import XCTest

/// "Your year" counts what was watched in that year, not all there ever was of a title (BUG 376).
@MainActor
final class YearReviewTests: XCTestCase {
    private var store: LibraryStore { .shared }
    private var made = "", before = ""
    private let year = Calendar.current.component(.year, from: Date()), show = "tt9501"
    private var review: YearReview { .make(year: year) }

    override func setUp() async throws {
        before = ProfileStore.shared.activeID
        made = ProfileStore.shared.add(Profile(id: "", name: "Test year")).id
        ProfileStore.shared.switchTo(made)
    }
    override func tearDown() async throws {
        ProfileStore.shared.switchTo(before)
        ProfileStore.shared.delete(made)
    }
    private func day(_ n: Int, _ year: Int) -> Date { Calendar.current.date(from: DateComponents(year: year, month: 1 + n / 28, day: 1 + n % 28, hour: 20))! }
    private func watch(_ episode: Int?, of id: String, position: Double = 2400, finished: Bool = true) {
        let media = MediaRef(metaId: id, type: episode == nil ? "movie" : "series", videoId: episode.map { "\(id):1:\($0)" } ?? id, name: "Test " + id, season: episode.map { _ in 1 }, episode: episode)
        store.playbackEnded(media: media, position: position, duration: 2400, finished: finished)
    }
    private func hours(_ r: YearReview, _ hours: Double, _ line: UInt = #line) { XCTAssertEqual(r.hours, hours, accuracy: 0.001, line: line) }
    /// Sixty episodes, one a day, ticked on another device.
    private func sixty(in year: Int) {
        store.adoptTicks(["seen|\(show)|1": Dictionary(uniqueKeysWithValues: (1...60).map { (String($0), day($0, year).timeIntervalSince1970) })])
    }

    func testOneEpisodeOfALongShowCountsAsOne() {
        sixty(in: year - 1)
        watch(61, of: show)
        XCTAssertEqual(store.entry(show)?.watched.count, 61)
        XCTAssertEqual(review.episodes, 1)
        hours(review, 0.7)
        XCTAssertEqual(YearReview.make(year: year - 1).episodes, 60)
        hours(YearReview.make(year: year - 1), 42)
    }

    func testAfterARestart() {
        sixty(in: year - 1)
        watch(61, of: show); watch(62, of: show); watch(nil, of: "tt9502")
        store.flush()
        LibraryStore.useActiveProfile()
        XCTAssertEqual([review.episodes, review.shows, review.movies, review.titles], [2, 1, 1, 2])
        hours(review, 1.4 + 1.75)
    }

    func testOnlyMarkedIsNotWatched() {
        store.setWatched(true, meta: MetaItem(id: show, type: "series", name: "Show"), videoIds: (1...20).map { "\(show):1:\($0)" })
        XCTAssertEqual(review.titles, 0)
        watch(21, of: show)
        XCTAssertEqual(review.episodes, 1)
        // The marks of one evening on another device.
        store.adoptTicks(["seen|tt9503|1": Dictionary(uniqueKeysWithValues: (1...9).map { (String($0), day(3, year).timeIntervalSince1970) })])
        XCTAssertEqual(review.episodes, 1)
    }

    /// Watched before the dates were kept with the library, and then the whole season is marked by hand.
    func testMarkingASeasonKeepsWhatWasWatched() {
        for (n, id) in [show, "tt9507"].enumerated() {
            let meta = MetaItem(id: id, type: "series", name: "Show")
            // The second one isn't in the library here when it is marked.
            if n == 0 { store.toggleWatchlist(meta) }
            store.adoptTicks(["seen|\(id)|1": Dictionary(uniqueKeysWithValues: (1...3).map { (String($0), day($0, year).timeIntervalSince1970) })])
            if n == 0 { XCTAssertEqual(review.episodes, 3) } else { XCTAssertNil(store.entry(id)) }
            store.setWatched(true, meta: meta, videoIds: (1...10).map { "\(id):1:\($0)" })
            XCTAssertEqual(review.episodes, 3 * (n + 1))
        }
        // One of which only the title's last time is known.
        var old = LibraryEntry(id: "tt9506", type: "series", name: "Old")
        old.watched = ["tt9506:1:1"]; old.lastWatched = day(9, year - 1)
        store.merge(remote: [old])
        store.setWatched(true, meta: old.meta, videoIds: (1...4).map { "tt9506:1:\($0)" })
        XCTAssertEqual(YearReview.make(year: year - 1).episodes, 1)
        XCTAssertEqual(review.episodes, 6)
    }

    func testAnOldPlaceDoesNotCount() {
        store.adoptProgress(MetaItem(id: show, type: "series", name: "Show"), WatchProgress(videoId: show + ":1:1", position: 1800, duration: 2400, updatedAt: day(5, year - 1)))
        watch(2, of: show, position: 1200, finished: false)
        hours(review, 1.0 / 3)
        XCTAssertEqual(review.episodes, 0)
        hours(YearReview.make(year: year - 1), 0.5)
    }

    /// From before the dates were kept: all that is known is when the title was last watched.
    func testALibraryWithoutDates() {
        var old = LibraryEntry(id: show, type: "series", name: "Show"), film = LibraryEntry(id: "tt9504", type: "movie", name: "Film")
        old.watched = Set((1...30).map { "\(show):1:\($0)" }); old.lastWatched = Date()
        film.watched = [film.id]; film.lastWatched = day(9, year - 1)
        store.merge(remote: [old, film])
        XCTAssertEqual([review.episodes, review.movies], [1, 0])
        XCTAssertEqual([YearReview.make(year: year - 1).episodes, YearReview.make(year: year - 1).movies], [0, 1])
        watch(31, of: show); watch(32, of: show)
        XCTAssertEqual(review.episodes, 2)
    }

    func testTheDateMovesWithATitleAndGoesWithTheTick() {
        let poster = MetaItem(id: "tmdb:9505", type: "movie", name: "Film")
        watch(nil, of: poster.id)
        store.join(poster, as: "tt9505")
        XCTAssertEqual(review.movies, 1)
        store.setWatched(false, meta: MetaItem(id: "tt9505", type: "movie", name: "Film"), videoIds: ["tt9505"])
        XCTAssertEqual(review.movies, 0)
        watch(1, of: show)
        store.clearHistory()
        XCTAssertEqual(review.titles, 0)
    }
}
