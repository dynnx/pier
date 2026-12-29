import XCTest
@testable import Harbor

/// Ticks of other devices of the Pier account in this library: they show, and nothing of them is changed or sent here.
@MainActor
final class TickedElsewhereTests: XCTestCase {
    private var id = "", film = ""
    private var library: LibraryStore { .shared }
    private var show: MediaItem { MediaItem(id: id, type: .series, title: "Made-up Show") }
    private var movie: MediaItem { MediaItem(id: film, type: .movie, title: "Made-up Film") }
    private func video(_ n: Int) -> String { "\(id):1:\(n)" }
    private var episodes: [Episode] { (1...6).map { Episode(id: video($0), title: "", season: 1, number: $0) } }
    private var refs: [StremioVideoRef] { episodes.map { StremioVideoRef($0) } }
    private var season: String { "seen|\(id)|1" }
    private var ticked: [Int] { (1...6).filter { library.isWatched(item: show, episode: episodes[$0 - 1]) } }
    private var now: Double { Date().timeIntervalSince1970.rounded(.down) }
    private var before = LibraryTicks(), wasLost = false, lastPull = Date.distantPast

    override func setUp() async throws {
        id = "tt9996\(Int.random(in: 1000...9999))"
        film = "tt9995\(Int.random(in: 1000...9999))"
        (before, wasLost, lastPull) = (library.ticks, library.isLost, library.lastPull)
        library.ticks = LibraryTicks()
        library.isLost = false
        library.lastPull = Date()
        library.registerEpisodes(for: show, episodes: episodes)
        // Added up with the others once.
        library.closeTicks([:])
    }
    override func tearDown() async throws {
        let (unticked, declined, agreed, off) = (library.mirror.unticked, library.mirror.declined, library.mirror.agreed, library.mirror.off)
        for id in [id, film] { library.mirror.take(id, from: StremioLibraryMirror()) }
        func rest<V>(_ all: [String: V]?) -> [String: V]? { all?.filter { !$0.key.hasPrefix(id) && !$0.key.hasPrefix(film) } }
        (library.mirror.unticked, library.mirror.declined, library.mirror.agreed, library.mirror.off) = (rest(unticked), rest(declined), rest(agreed), rest(off))
        library.ticks = before
        library.lastPull = lastPull
        library.isLost = wasLost
        library.changed()
    }
    private func record(watched: [Int], at time: Double, place: Int = 6) -> StremioLibraryItem {
        var out = StremioLibraryItem(id: id, type: "series", name: "Made-up Show", removed: true, temp: true, now: StremioDate.string(Date(timeIntervalSince1970: time)))
        out.state.lastWatched = out.mtime
        out.state.videoID = video(place)
        out.state.watched = StremioWatchedBitfield.encode(Set(watched.map(video)), videos: refs)
        return out
    }

    func testTheyShowAndNothingIsSent() {
        library.markWatched(item: show, episode: episodes[0], watched: true)
        library.mirror.dirty[id] = nil
        let own = library.mirror
        library.closeTicks([season: ["1": -(now + 5), "2": now, "3": now], "seen|\(film)": ["0": now]])
        XCTAssertEqual(ticked, [2, 3])
        XCTAssertEqual(library.watchedVideoIDs(for: show), [video(2), video(3)])
        XCTAssertTrue(library.isWatched(item: movie, episode: nil))
        XCTAssertEqual(library.mirror.items[id], own.items[id])
        XCTAssertEqual(library.mirror.watched[id], own.watched[id])
        XCTAssertNil(library.mirror.dirty[id]); XCTAssertNil(library.mirror.dirty[film])
        XCTAssertNil(library.mirror.items[film], "a tick puts no film in the library")

        library.closeTicks([season: ["2": -(now + 10)], "seen|\(film)": ["0": -(now + 10)]])
        XCTAssertEqual(ticked, [3])
        XCTAssertFalse(library.isWatched(item: movie, episode: nil))
        XCTAssertNil(library.mirror.dirty[id])
    }

    /// Tester, for BUG 991: marks that arrive for a show from long ago leave its place in Continue Watching, and nothing is doubled.
    func testTesterOldShowStaysOld() {
        let now = now, old = record(watched: [1], at: now - 40 * 86_400, place: 2)
        var a = old; a.state.timeOffset = 400_000; a.state.duration = 1_500_000
        var b = StremioLibraryItem(id: film, type: "movie", name: "Made-up Film", removed: true, temp: true, now: StremioDate.string(Date(timeIntervalSince1970: now - 60)))
        b.state.lastWatched = b.mtime; b.state.timeOffset = 400_000; b.state.duration = 5_000_000
        library.mirror.items[id] = a; library.mirror.items[film] = b; library.changed()
        func row() -> [String] { library.continueWatching.map(\.item.id).filter { [id, film].contains($0) } }
        XCTAssertEqual(row(), [film, id])
        for n in 3...5 {
            library.closeTicks([season: ["\(n)": now + Double(n)]])
            XCTAssertEqual(row(), [film, id], "tick \(n)")
            var c = a; c.state.watched = StremioWatchedBitfield.encode(Set((1...n).map(video)), videos: refs)
            c.mtime = StremioDate.string(Date(timeIntervalSince1970: now + Double(n)))
            library.merge([c, library.mirror.items[film]!])
            XCTAssertEqual(row(), [film, id], "marks \(n)")
        }
        XCTAssertTrue(ticked.contains(4))
    }

    func testAFilmTakenOffInStremioStaysOff() {
        var gone = StremioLibraryItem(id: film, type: "movie", name: "Made-up Film", removed: true, temp: false, now: StremioDate.string())
        gone.state.lastWatched = nil
        library.mirror.items[film] = gone
        library.closeTicks(["seen|\(film)": ["0": now]])
        XCTAssertEqual(library.mirror.items[film], gone)
        XCTAssertEqual(library.shown.items[film]?.isBookmarked, false)
        XCTAssertFalse(library.continueWatching.contains { $0.item.id == film })
        XCTAssertNil(library.mirror.dirty[film])
    }

    func testALostLibraryIsNotAnEmptyOne() {
        library.markWatched(item: show, episode: episodes[0], watched: true)
        XCTAssertGreaterThan(library.openTicks()?[season]?["1"] ?? 0, 0)
        library.isLost = true
        XCTAssertNil(library.openTicks())
    }

    func testWhatIsDoneHereGoesToTheOthers() throws {
        func held(_ key: String) throws -> [String: Bool] { (try XCTUnwrap(library.openTicks())[key] ?? [:]).mapValues { $0 > 0 } }
        library.markWatched(item: show, episode: episodes[0], watched: true)
        library.markWatched(item: show, episode: episodes[1], watched: true)
        library.markWatched(item: show, episode: episodes[1], watched: false)
        library.saveProgress(item: show, episode: episodes[2], position: 2950, duration: 3000, episodes: episodes)
        library.saveProgress(item: show, episode: episodes[3], position: 700, duration: 3000, episodes: episodes)
        XCTAssertEqual(try held(season), ["1": true, "2": false, "3": true])
        let first = library.ticks.times[season]?["3"]
        library.saveProgress(item: show, episode: episodes[2], position: 2950, duration: 3000, episodes: episodes)
        library.saveProgress(item: show, episode: episodes[2], position: 2960, duration: 3000, episodes: episodes)
        let second = library.ticks.times[season]?["3"]
        library.saveProgress(item: show, episode: episodes[2], position: 2970, duration: 3000, episodes: episodes)
        XCTAssertEqual(library.ticks.times[season]?["3"], second, "one viewing is one tick")
        XCTAssertGreaterThanOrEqual(second ?? 0, first ?? .infinity)
        library.markWatched(item: movie, episode: nil, watched: true)
        XCTAssertEqual(try held("seen|\(film)"), ["0": true])
        // The whole show, with an episode only another device ticked.
        library.closeTicks([season: ["5": now]])
        library.markWatched(item: show, episode: nil, watched: false)
        XCTAssertEqual(try held(season).values.contains(true), false)
        XCTAssertEqual(try held(season)["5"], false)
        XCTAssertNil(try held("seen|\(id)")["0"], "a show has no tick of its own")
        XCTAssertEqual(ticked, [])
    }

    func testOnlyALaterViewingInStremioEndsAnUntick() {
        library.closeTicks([season: ["1": -(now - 100), "2": -(now - 100)]])
        library.merge([record(watched: [1], at: now - 200)])
        XCTAssertEqual(ticked, [], "watched before it was unticked")
        library.merge([record(watched: [1, 2], at: now - 50)])
        XCTAssertEqual(ticked, [2], "watched again since")
    }

    func testAnUntickAlsoTakesThePlaceNearTheEnd() {
        library.saveProgress(item: show, episode: episodes[2], position: 2950, duration: 3000, episodes: episodes)
        XCTAssertEqual(ticked, [3])
        library.mirror.dirty[id] = nil
        library.closeTicks([season: ["3": -(now + 60)]])
        XCTAssertEqual(ticked, [])
        // And again after something else changed.
        library.changed(id)
        XCTAssertEqual(ticked, [])
        library.saveProgress(item: show, episode: episodes[2], position: 2950, duration: 3000, episodes: episodes)
        XCTAssertEqual(ticked, [3], "watched here after all")
    }

    func testTheyAreKeptWithTheProfile() throws {
        library.closeTicks([season: ["4": 100]])
        library.saveNow()
        let saved = try XCTUnwrap(DiskCache.data.load(LibraryTicks.self, AppSettings.shared.profileFile(LibraryTicks.file)))
        XCTAssertEqual(saved, library.ticks)
    }

    func testTwoDevicesEndUpTheSame() throws {
        var file = CloudFile()
        _ = file.join([season: ["1": now - 500, "2": now - 500]], now: now * 1000)
        library.markWatched(item: show, episode: episodes[2], watched: true)
        library.closeTicks(file.join(try XCTUnwrap(library.openTicks()), now: now * 1000).local)
        XCTAssertEqual(ticked, [1, 2, 3])
        library.markWatched(item: show, episode: episodes[0], watched: false)
        library.closeTicks(file.join(try XCTUnwrap(library.openTicks()), now: now * 1000).local)
        XCTAssertEqual(ticked, [2, 3])
        XCTAssertEqual(WatchedTicks.ticks(file.items[season]?["v"]).mapValues { $0 > 0 }, ["1": false, "2": true, "3": true])
    }
}
