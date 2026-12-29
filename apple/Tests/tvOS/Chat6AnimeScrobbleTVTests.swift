import XCTest
@testable import Harbor

/// A finished anime episode on its way to Trakt (BUG 601): a switch of person, an entry that was waiting already, and an untick meanwhile.
/// Nothing is sent: no lookup here ends in a request.
@MainActor
final class Chat6AnimeScrobbleTVTests: XCTestCase {
    private var before = "", mine: [String] = [], told: [String] = [], asked: [String] = [], undone: [String] = []
    private let trakt = TraktService.shared, sender = TrackerSender.shared
    private let find = WatchedEverywhere.find, send = TraktService.shared.sendAnime
    private let account = TrackerSender.shared.account, tell = TrackerSender.shared.tell, takeBack = TrackerSender.shared.takeBack
    private let item = MediaItem(id: "kitsu:99990611", type: .anime, title: "Made-up 2nd Season", imdbID: "tt99990611")
    private let episode = Episode(id: "kitsu:99990611:5", title: "", season: 1, number: 5)

    override func setUp() async throws {
        before = AppSettings.shared.activeProfileID
        AppSettings.shared.switchProfile(to: add("Anna"))
        sender.account = { _, _ in .init(name: "anna") }
        sender.tell = { _ in .later }
        sender.takeBack = { self.undone.append("\($0.title.id) \($0.title.season ?? 0)x\($0.title.number ?? 0)") }
        trakt.sendAnime = { action, target in
            if case .episode(_, let season, let number) = target { self.told.append("\(action.name) \(season)x\(number)") }
            return .recorded
        }
    }
    override func tearDown() async throws {
        await trakt.animeActions?.value
        WatchedEverywhere.find = find
        trakt.sendAnime = send
        sender.account = account
        sender.tell = tell
        sender.takeBack = takeBack
        AppSettings.shared.switchProfile(to: before)
        for id in mine { AppSettings.shared.deleteProfile(id: id) }
    }
    private func add(_ name: String) -> String {
        let id = AppSettings.shared.addProfile(name: name).id
        mine.append(id)
        return id
    }
    private func box(_ id: String) -> [TrackerOutbox.Item] { AppSettings.shared.value(.trackerOutbox, of: id).items }
    private func place() -> AnimeEpisodeInfo { AnimeEpisodeInfo(number: 5, imdbID: "tt99990611", imdbSeason: 2, imdbEpisode: 5) }
    private func settled(_ done: () -> Bool) async {
        for _ in 0..<100 where !done() { try? await Task.sleep(for: .milliseconds(20)) }
    }

    /// Ben is picked while Anna's finished episode is looked up: Trakt hears nothing, and it waits with Anna only.
    func testAStopDuringASwitchWaitsWithTheFirstPerson() async {
        let anna = AppSettings.shared.activeProfileID, ben = add("Ben")
        var isLookedUp = false
        WatchedEverywhere.find = { _, _ in
            AppSettings.shared.switchProfile(to: ben)
            isLookedUp = true
            return self.place()
        }
        trakt.tellAnime(.stop(100), "chat6-switch", item, episode)
        await settled { isLookedUp }
        try? await Task.sleep(for: .milliseconds(200))
        XCTAssertTrue(isLookedUp)
        XCTAssertEqual(told, [])
        XCTAssertEqual(box(anna).map(\.title.id), [item.id])
        XCTAssertEqual(box(anna).map(\.misses), [0])
        XCTAssertEqual(box(ben).count, 0)
    }

    /// One that was waiting from before the update still has the entry's own number. It is looked up, and kept when that fails.
    func testAnEntryFromBeforeIsLookedUpAndKept() async {
        let anna = AppSettings.shared.activeProfileID
        let old = TrackerOutbox.Item(service: .trakt, owner: "anna", title: .init(item, episode), at: Date(timeIntervalSinceNow: -86_400))
        AppSettings.shared.set(.trackerOutbox, TrackerOutbox(items: [old]), of: anna)
        sender.tell = TrackerSender.tellService
        WatchedEverywhere.find = { item, episode in
            self.asked.append("\(item.id) \(episode.season)x\(episode.number)")
            return nil
        }
        await sender.sendWaiting()
        XCTAssertEqual(asked, ["kitsu:99990611 1x5"])
        XCTAssertEqual(box(anna).map(\.title), [old.title])
        XCTAssertEqual(box(anna).map(\.misses), [1])
    }

    /// Unticked in Pier while the finished one is still looked up: it is taken off Trakt again once it arrived.
    func testAnUntickDuringTheLookupTakesItBack() async {
        WatchedEverywhere.find = { _, _ in
            try? await Task.sleep(for: .milliseconds(200))
            return self.place()
        }
        trakt.tellAnime(.stop(100), "chat6-untick", item, episode)
        sender.unwatched(item, episode)
        XCTAssertEqual(box(AppSettings.shared.activeProfileID).count, 0)
        await settled { !undone.isEmpty }
        XCTAssertEqual(told, ["stop 2x5"])
        XCTAssertEqual(undone, ["kitsu:99990611 1x5"])
    }
}
