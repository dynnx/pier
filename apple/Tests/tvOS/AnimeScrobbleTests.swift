import XCTest
@testable import Harbor

/// Playing an anime episode tells Trakt the show's own season and number, not the entry's season 1 (BUG 601). Nothing is sent here.
@MainActor
final class AnimeScrobbleTests: XCTestCase {
    private var before = "", mine: [String] = [], told: [String] = [], asked = 0
    private let trakt = TraktService.shared, sender = TrackerSender.shared
    private let find = WatchedEverywhere.find
    private let send = TraktService.shared.sendAnime
    private let account = TrackerSender.shared.account, tell = TrackerSender.shared.tell
    private let item = MediaItem(id: "kitsu:99990601", type: .anime, title: "Show 2nd Season", imdbID: "tt99990601")
    private let episode = Episode(id: "kitsu:99990601:5", title: "", season: 1, number: 5)
    private var waiting: [TrackerOutbox.Item] { AppSettings.shared[.trackerOutbox].items }

    override func setUp() async throws {
        before = AppSettings.shared.activeProfileID
        AppSettings.shared.switchProfile(to: add("Anna"))
        sender.account = { _, _ in .init(name: "anna") }
        sender.tell = { _ in .later }
        trakt.sendAnime = { action, target in
            if case .episode(let show, let season, let number) = target { self.told.append("\(action.name) \(show.imdb ?? "-") \(season)x\(number)") }
            return .recorded
        }
    }
    override func tearDown() async throws {
        await trakt.animeActions?.value
        WatchedEverywhere.find = find
        trakt.sendAnime = send
        sender.account = account
        sender.tell = tell
        AppSettings.shared.switchProfile(to: before)
        for id in mine { AppSettings.shared.deleteProfile(id: id) }
    }
    private func add(_ name: String) -> String {
        let id = AppSettings.shared.addProfile(name: name).id
        mine.append(id)
        return id
    }
    private func answer(_ season: Int?, after: Duration = .zero, _ also: @escaping @MainActor () -> Void = {}) {
        WatchedEverywhere.find = { _, _ in
            self.asked += 1
            try? await Task.sleep(for: after)
            also()
            return season.map { AnimeEpisodeInfo(number: 5, imdbID: "tt99990601", imdbSeason: $0, imdbEpisode: 5) }
        }
    }
    /// The stop goes through the outbox, which has no task to wait for here.
    private func settled(_ done: () -> Bool) async {
        for _ in 0..<100 where !done() { try? await Task.sleep(for: .milliseconds(20)) }
    }

    func testStartPauseAndStopHaveTheShowsNumberInOrder() async {
        answer(2, after: .milliseconds(200))
        trakt.tellAnime(.start(0), "one", item, episode)
        trakt.tellAnime(.pause(40), "one", item, episode)
        trakt.tellAnime(.stop(100), "one", item, episode)
        XCTAssertEqual(told, [], "playback went on without waiting")
        await settled { told.count == 3 && waiting.isEmpty }
        XCTAssertEqual(told, ["start tt99990601 2x5", "pause tt99990601 2x5", "stop tt99990601 2x5"])
        XCTAssertEqual(asked, 1)
        XCTAssertEqual(waiting.count, 0)
    }

    func testWithoutANumberNothingIsToldAndTheFinishedOneWaits() async {
        answer(nil)
        trakt.tellAnime(.start(0), "two", item, episode)
        trakt.tellAnime(.stop(100), "two", item, episode)
        await settled { waiting.first?.misses == 1 }
        XCTAssertEqual(told, [])
        XCTAssertEqual(waiting.map(\.title.id), [item.id])
        let again = await trakt.record(item, episode: episode, at: Date())
        XCTAssertEqual(again, .unknown, "the outbox doesn't guess either")
        let removed = await trakt.removeFromHistory(item, episodes: [episode])
        XCTAssertFalse(removed)
        XCTAssertNil(TraktTarget(item: item, episode: episode))
    }

    func testSomebodyElsePickedDuringTheLookup() async {
        let ben = add("Ben")
        answer(2) { AppSettings.shared.switchProfile(to: ben) }
        trakt.tellAnime(.start(0), "three", item, episode)
        await trakt.animeActions?.value
        XCTAssertEqual(told, [])
    }

    /// Offline, or the add-on that knows the number is down: that uses up none of the tries, however often it happens.
    func testWithoutAnAnswerNothingIsDropped() async {
        WatchedEverywhere.find = { _, _ in self.asked += 1; throw WatchedEverywhere.NotReached() }
        trakt.tellAnime(.stop(100), "four", item, episode)
        await settled { asked == 1 }
        try? await Task.sleep(for: .milliseconds(100))
        sender.tell = TrackerSender.tellService
        let pause = sender.pause
        defer { sender.pause = pause }
        sender.pause = { _ in .zero }
        for _ in 0..<12 { await sender.sendWaiting() }
        XCTAssertEqual(asked, 13)
        XCTAssertEqual(waiting.map(\.misses), [0])
        XCTAssertEqual(told, [])
    }

    /// One unanswered lookup holds up the anime only, and once a round.
    func testAnUnansweredLookupDoesNotHoldUpTheRest() async {
        let one = TrackerSender()
        var asked: [String] = []
        one.account = { _, _ in .init(name: "anna") }
        one.pause = { _ in .zero }
        one.tell = { asked.append($0.title.id); return $0.title.isLookedUp ? .unreached : .done }
        let show = MediaItem(id: "tt99990602", type: .series, title: "Other")
        func waits(_ item: MediaItem, _ number: Int) -> TrackerOutbox.Item {
            .init(service: .trakt, owner: "anna", title: .init(item, Episode(id: "\(item.id):\(number)", title: "", season: 1, number: number)), at: Date())
        }
        AppSettings.shared[.trackerOutbox] = TrackerOutbox(items: [waits(item, 5), waits(item, 6), waits(show, 1)])
        await one.sendWaiting()
        XCTAssertEqual(asked, [item.id, show.id])
        XCTAssertEqual(waiting.map(\.title.number), [5, 6])
    }

    /// Finished, unticked and ticked again by hand while the first is still on its way: the tick stays, though it has the show's number.
    func testTheNewestTickWins() async {
        let show = MediaItem(id: "tt99990601", type: .series, title: "Show"), there = Episode(id: "tt99990601:2:5", title: "", season: 2, number: 5)
        for isTickedAgain in [true, false] {
            let one = TrackerSender()
            var undone = 0, isSent = false
            one.account = { _, _ in .init(name: "anna") }
            one.tell = { _ in .done }
            one.takeBack = { _ in undone += 1 }
            let gate = AsyncStream<Void>.makeStream()
            let first = one.finished(item, episode, for: .trakt) { for await _ in gate.stream {}; return .done }
            one.isSame(item, episode, show, there)
            // From the show's own page, so only the show's number is named.
            one.unwatched(show, there)
            XCTAssertEqual(waiting.count, 0)
            let again = isTickedAgain ? one.finished(show, there, for: .trakt, byHand: true) { isSent = true; return .done } : nil
            try? await Task.sleep(for: .milliseconds(50))
            XCTAssertFalse(isSent, "the newer one waits for the first")
            gate.continuation.finish()
            await first?.value
            await again?.value
            XCTAssertEqual(isSent, isTickedAgain)
            XCTAssertEqual(undone, isTickedAgain ? 0 : 1)
        }
    }

    /// The next episode starts at Trakt after the one before it has stopped there. Playback doesn't wait.
    func testTheNextStartWaitsForTheStop() async {
        trakt.sendAnime = { action, target in
            if case .stop = action { try? await Task.sleep(for: .milliseconds(200)) }
            if case .episode(_, _, let number) = target { self.told.append("\(action.name) \(number)") }
            return .recorded
        }
        WatchedEverywhere.find = { AnimeEpisodeInfo(number: $1.number, imdbID: $0.imdbID, imdbSeason: 2, imdbEpisode: $1.number) }
        trakt.tellAnime(.stop(100), "five", item, episode)
        trakt.tellAnime(.start(0), "six", item, Episode(id: "kitsu:99990601:6", title: "", season: 1, number: 6))
        XCTAssertEqual(told, [])
        await settled { told.count == 2 }
        XCTAssertEqual(told, ["stop 5", "start 6"])
    }
}
