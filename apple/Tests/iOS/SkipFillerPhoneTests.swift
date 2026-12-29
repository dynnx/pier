@testable import Harbor
import XCTest

/// What Pier goes on with on the iPhone while "Skip filler episodes" is on. 1 to 3 and 6 are the story, 4, 5 and 7 filler, 8 is a
/// story episode that isn't out; 2x1 comes after a second list's filler end.
@MainActor
final class SkipFillerPhoneTests: XCTestCase {
    private let show = "kitsu:\(Int.random(in: 80_000_000...89_000_000))"
    private var library: LibraryStore { .shared }
    private var settings: AppSettings { .shared }
    private func id(_ n: Int) -> String { "\(show):\(n)" }
    private func media(_ n: Int) -> MediaRef { MediaRef(metaId: show, type: "series", videoId: id(n), name: "Made up", season: 1, episode: n) }
    private var list: MetaItem {
        var meta = MetaItem(id: show, type: "series", name: "Made up")
        meta.videos = (1...8).map { Video(id: id($0), title: "Part \($0)", season: 1, episode: $0, released: $0 == 8 ? "2999-01-01T00:00:00.000Z" : "2020-01-0\($0)T00:00:00.000Z") }
        return meta
    }
    override func setUp() async throws { settings.skipFiller = true; SkipFiller.learn((1...8).map(id), filler: [4, 5, 7].map(id)) }
    override func tearDown() async throws {
        settings.skipFiller = false
        SkipFiller.learn((1...8).map(id), filler: [])
        library.removeFromHistory(show); library.flush()
    }

    func testItIsOffAtFirst() {
        settings.skipFiller = false
        XCTAssertEqual(list.video(after: id(3))?.episode, 4)
        XCTAssertFalse(UserDefaults.standard.bool(forKey: "skipFiller"))
    }
    func testTheNextEpisode() {
        XCTAssertEqual(list.video(after: id(1))?.episode, 2)
        XCTAssertEqual(list.video(after: id(3))?.episode, 6)
        XCTAssertEqual(list.video(after: id(4))?.episode, 6, "filler picked by hand goes on with the story")
        XCTAssertNil(list.video(after: id(6)), "only filler before one that isn't out")
        SkipFiller.learn((1...8).map(id), filler: [])
        XCTAssertEqual(list.video(after: id(3))?.episode, 4, "not known: the plain next one")
    }
    func testAcrossSeasons() {
        var meta = list
        meta.videos = [Video(id: id(3), season: 1, episode: 3, released: "2020-01-01"), Video(id: id(4), season: 1, episode: 4, released: "2020-01-02"),
                       Video(id: id(6), season: 2, episode: 1, released: "2020-02-01")]
        XCTAssertEqual(meta.video(after: id(3))?.season, 2)
    }
    func testFinishingQueuesTheStoryAndTicksNothingElse() async {
        library.playbackEnded(media: media(3), position: 1500, duration: 1500, finished: true)
        await library.findNext(show, lookUp: { _, _ in self.list }, downloaded: { _, _ in nil })
        XCTAssertEqual(library.entry(show)?.progress?.videoId, id(6))
        XCTAssertEqual(library.entry(show)?.watched, [id(3)])
        XCTAssertEqual(DetailModel(meta: list).nextUp(library: library)?.episode, 6)
    }
    func testBegunFillerIsGoneOnWith() {
        library.playbackProgress(media: media(4), position: 300, duration: 1500)
        XCTAssertEqual(DetailModel(meta: list).nextUp(library: library)?.episode, 4)
        XCTAssertEqual(library.continueWatching.first { $0.id == show }?.progress?.videoId, id(4))
    }
    func testFillerNotedByAnOlderPierGivesWay() {
        let noted = WatchProgress(videoId: id(4), position: 0, duration: 0, season: 1, episode: 4, updatedAt: Date(), upNext: true)
        library.queueUpNext([(list, noted)])
        XCTAssertEqual(DetailModel(meta: list).nextUp(library: library)?.episode, 6)
        XCTAssertEqual(library.continueWatching.first { $0.id == show }?.progress?.videoId, id(6), "also before the show's list was read")
        XCTAssertEqual(library.places.first { $0.id == show }?.progress?.videoId, id(4), "other devices are told nothing new")
        settings.skipFiller = false
        XCTAssertEqual(DetailModel(meta: list).nextUp(library: library)?.episode, 4)
    }
    func testDownloads() {
        func item(_ n: Int) -> DownloadItem { var i = DownloadItem(id: id(n), media: media(n), sourceURL: ""); i.state = .completed; return i }
        let all = [3, 4, 5, 6].map(item)
        XCTAssertEqual(DownloadStore.next(in: all, of: show, after: id(3))?.videoId, id(6))
        for list in [nil, list] {
            guard case .saved(let next) = DownloadRules.next(after: item(3), in: all, list: list, isOnline: false) else { return XCTFail() }
            XCTAssertEqual(next.media.episode, 6)
        }
        guard case .problem(.notDownloaded(let missing)) = DownloadRules.next(after: item(3), in: [item(3), item(4)], list: list, isOnline: false) else { return XCTFail() }
        XCTAssertEqual(missing, 6)
    }
    func testTheSwitchTravels() {
        let line = LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).first { $0.key == "pref|skipFiller" }
        XCTAssertNotNil(line)
    }
    func testARoomsGuestLeavesItToTheHost() { XCTAssertEqual(list.video(after: id(3), skipping: false)?.episode, 4) }
    func testAnotherDeviceWentPastFiller() {
        XCTAssertTrue(WatchSyncRules.isNext(id(6), after: id(3), in: list), "3 was finished there")
        XCTAssertTrue(WatchSyncRules.isNext(id(4), after: id(3), in: list))
        XCTAssertFalse(WatchSyncRules.isNext(id(6), after: id(2), in: list))
        XCTAssertFalse(WatchSyncRules.isNext(id(5), after: id(3), in: list))
    }
    func testEachProfileHasItsOwnSwitch() {
        let store = ProfileStore.shared, home = store.activeID
        let other = store.add(Profile(id: "", name: "Made-up filler")).id
        store.switchTo(other)
        defer { store.switchTo(home); store.delete(other) }
        XCTAssertTrue(settings.skipFiller, "a new profile starts with the settings of the one that made it")
        settings.skipFiller = false
        XCTAssertEqual(list.video(after: id(3))?.episode, 4)
        store.switchTo(home)
        XCTAssertEqual(list.video(after: id(3))?.episode, 6)
    }
}
