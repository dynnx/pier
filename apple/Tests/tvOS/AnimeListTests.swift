@testable import Harbor
import XCTest

/// A long anime while the anime add-on doesn't answer: Kitsu's own list, whole or not, takes no ticks away (BUG 258).
@MainActor
final class AnimeListTests: XCTestCase {
    private func rows(_ offset: Int, _ count: Int, of all: Int) -> JSONValue {
        let numbers = Array((1...all).dropFirst(offset).prefix(count))
        return .object(["meta": .object(["count": .number(Double(all))]), "data": .array(numbers.map {
            .object(["id": .string("\($0)"), "attributes": .object(["number": .number(Double($0))])])
        })])
    }

    func testWhetherKitsusListIsWhole() async {
        func list(_ all: Int, limit: Int, failing: Int? = nil) async -> KitsuClient.EpisodeList {
            let pages = Dictionary(uniqueKeysWithValues: stride(from: 0, to: max(all, 1), by: 20).filter { $0 != failing }.map { ($0, rows($0, 20, of: all)) })
            return await KitsuClient.episodes(limit: limit) { offset, _ in pages[offset] }
        }
        var got = await list(220, limit: 2000)
        XCTAssertEqual(got.episodes.map(\.number), Array(1...220)); XCTAssertTrue(got.isWhole)
        got = await list(220, limit: 100)
        XCTAssertEqual(got.episodes.count, 100); XCTAssertFalse(got.isWhole)
        got = await list(220, limit: 2000, failing: 60)
        XCTAssertEqual(got.episodes.count, 60); XCTAssertFalse(got.isWhole)
        got = await list(12, limit: 100, failing: 0)
        XCTAssertEqual(got.episodes.count, 0); XCTAssertFalse(got.isWhole)
        got = await list(12, limit: 100)
        XCTAssertEqual(got.episodes.count, 12); XCTAssertTrue(got.isWhole)
    }

    func testAShorterListTakesNoTicksAway() async throws {
        let library = LibraryStore.shared, settings = AppSettings.shared, before = settings.activeProfileID
        let made = settings.addProfile(name: "Test anime").id
        settings.switchProfile(to: made)
        try await Task.sleep(for: .milliseconds(150))
        defer { settings.switchProfile(to: before); settings.deleteProfile(id: made) }
        let number = Int.random(in: 90_000_000...99_000_000), id = "kitsu:\(number)"
        let show = MediaItem(id: id, type: .anime, title: "Made-up Long Anime", kitsuID: number)
        func episodes(_ range: ClosedRange<Int>) -> [Episode] { range.map { Episode(id: "\(id):\($0)", title: "", season: 1, number: $0) } }
        func isOn(_ n: Int) -> Bool { library.isWatched(item: show, episode: episodes(n...n)[0]) }

        library.registerEpisodes(for: show, episodes: episodes(1...220))
        for n in [3, 150, 220] { library.markWatched(item: show, episode: episodes(n...n)[0], watched: true) }
        library.registerEpisodes(for: show, episodes: episodes(1...100))
        XCTAssertEqual([3, 150, 220].filter(isOn), [3, 150, 220])
        library.noteEpisodeList(id, isPartial: true)
        library.registerEpisodes(for: show, episodes: episodes(1...60))
        library.markWatched(item: show, episode: episodes(4...4)[0], watched: true)
        XCTAssertEqual([3, 4, 150, 220].filter(isOn), [3, 4, 150, 220])
        // Whole again, and one longer.
        library.noteEpisodeList(id, isPartial: false)
        library.registerEpisodes(for: show, episodes: episodes(1...221))
        XCTAssertEqual([3, 4, 150, 220, 221].filter(isOn), [3, 4, 150, 220])
        XCTAssertEqual(library.mirror.videos[id]?.count, 221)
    }
}
