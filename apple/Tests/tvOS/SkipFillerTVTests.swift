@testable import Harbor
import XCTest

/// What Pier goes on with on the Apple TV while "Skip filler episodes" is on. Filler: 4, 5 and 7; 8 isn't out.
@MainActor
final class SkipFillerTVTests: XCTestCase {
    private let number = Int.random(in: 80_000_000...89_000_000)
    private var show: String { "kitsu:\(number)" }
    private var library: LibraryStore { .shared }
    private var settings: AppSettings { .shared }
    private var home = "", made = ""
    private func episode(_ n: Int, season: Int = 1) -> Episode {
        Episode(id: "\(show):\(n)", title: "", season: season, number: n, released: n == 8 ? .distantFuture : Date(timeIntervalSince1970: 1_600_000_000))
    }
    private var all: [Episode] { (1...8).map { episode($0) } }
    private var item: MediaItem { MediaItem(id: show, type: .anime, title: "Made up", kitsuID: number) }
    private var shown: ContinueWatchingEntry? { library.continueWatching.first { $0.item.id == show } }

    override func setUp() async throws {
        home = settings.activeProfileID; made = settings.addProfile(name: "Made-up filler").id
        settings.switchProfile(to: made)
        try await Task.sleep(for: .milliseconds(150))
        settings[.skipFiller] = true
        SkipFiller.learn(all.map(\.id), filler: [4, 5, 7].map { episode($0).id })
        library.registerEpisodes(for: item, episodes: all)
    }
    override func tearDown() async throws {
        SkipFiller.learn(all.map(\.id), filler: [])
        settings.switchProfile(to: home); settings.deleteProfile(id: made)
    }

    func testTheNextEpisode() {
        XCTAssertEqual(PlayEngine.nextEpisode(after: episode(1), in: all)?.number, 2)
        XCTAssertEqual(PlayEngine.nextEpisode(after: episode(3), in: all)?.number, 6)
        XCTAssertEqual(PlayEngine.nextEpisode(after: episode(4), in: all)?.number, 6)
        XCTAssertNil(PlayEngine.nextEpisode(after: episode(6), in: all), "only filler before one that isn't out")
        XCTAssertEqual(PlayEngine.nextEpisode(after: episode(3), in: [episode(3), episode(4), episode(6, season: 2)])?.season, 2)
        settings[.skipFiller] = false
        XCTAssertEqual(PlayEngine.nextEpisode(after: episode(3), in: all)?.number, 4)
    }
    func testContinueWatchingAfterTheStory() {
        library.adoptProgress(item, video: episode(3).id, position: 1500, duration: 1500, next: false)
        library.changed()
        XCTAssertEqual(shown?.episode, 6)
        XCTAssertFalse(library.isWatched(item: item, episode: episode(4)))
        XCTAssertEqual(AnimeLibraryBridge.pick(item: item, episodes: all)?.episode.number, 6)
        settings[.skipFiller] = false; library.changed()
        XCTAssertEqual(shown?.episode, 4)
    }
    func testOnlyFillerLeft() {
        library.adoptProgress(item, video: episode(6).id, position: 1500, duration: 1500, next: false)
        library.changed()
        XCTAssertNil(shown)
        XCTAssertEqual(library.own.continueWatching.first { $0.item.id == show }?.episode, 7, "nobody took it off, so other devices keep it")
    }
    func testBegunFillerIsGoneOnWith() {
        library.adoptProgress(item, video: episode(4).id, position: 300, duration: 1500, next: false)
        library.changed()
        XCTAssertEqual(shown?.episode, 4)
        XCTAssertEqual(PlayEngine.startEpisode(for: item, in: all)?.number, 4)
        XCTAssertEqual(AnimeLibraryBridge.pick(item: item, episodes: all)?.episode.number, 4)
    }
    func testFillerNotedByAnotherDeviceGivesWay() {
        library.adoptProgress(item, video: episode(4).id, position: 0, duration: 0, next: true)
        library.changed()
        XCTAssertEqual(shown?.episode, 6)
        XCTAssertEqual(library.own.continueWatching.first { $0.item.id == show }?.episode, 4, "other devices are told nothing new")
        settings[.skipFiller] = false; library.changed()
        XCTAssertEqual(shown?.episode, 4)
    }
    func testAShowThatBeginsWithFiller() {
        SkipFiller.learn(all.map(\.id), filler: [episode(1).id])
        XCTAssertEqual(PlayEngine.startEpisode(for: item, in: all)?.number, 2)
        XCTAssertEqual(AnimeLibraryBridge.pick(item: item, episodes: all)?.episode.number, 2)
    }
    func testTheSwitchTravels() {
        XCTAssertNotNil(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).first { $0.key == "pref|skipFiller" })
        XCTAssertEqual(SettingKey.skipFiller.name, "skipFiller")
        XCTAssertFalse(SettingKey.skipFiller.defaultValue)
    }
}
