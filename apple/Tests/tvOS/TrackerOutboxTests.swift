import XCTest
@testable import Harbor

/// Finished titles that a tracker couldn't be told about go out later, once, for the right account.
@MainActor
final class TrackerOutboxTests: XCTestCase {
    private let show = MediaItem(id: "tt0944947", type: .series, title: "Show")
    private let anime = MediaItem(id: "kitsu:1", type: .anime, title: "Anime")
    private func episode(_ number: Int, of item: MediaItem? = nil) -> Episode {
        Episode(id: "\((item ?? show).id):1:\(number)", title: "", season: 1, number: number)
    }
    private var kept = TrackerOutbox()
    private var profile = ""

    override func setUp() async throws {
        profile = AppSettings.shared.activeProfileID
        kept = AppSettings.shared[.trackerOutbox]
        AppSettings.shared[.trackerOutbox] = TrackerOutbox()
    }
    override func tearDown() async throws {
        AppSettings.shared.switchProfile(to: profile)
        AppSettings.shared[.trackerOutbox] = kept
    }

    private var waiting: [TrackerOutbox.Item] { AppSettings.shared[.trackerOutbox].items }

    /// A sender after a restart, with a made-up service. `told` gets what it is told.
    private func sender(_ told: @escaping (TrackerOutbox.Item) async -> TrackerOutbox.Answer) -> TrackerSender {
        let sender = TrackerSender()
        sender.account = { _, _ in .init(name: "me") }
        sender.pause = { _ in .zero }
        sender.tell = { await told($0) }
        sender.takeBack = { _ in XCTFail("nothing to take back") }
        return sender
    }

    func testAFailedOneGoesOutOnceWithItsOwnTime() async {
        let at = Date(timeIntervalSinceNow: -7200)
        await sender { _ in .done }.finished(show, episode(1), for: .trakt, at: at) { .later }?.value
        XCTAssertEqual(waiting.count, 1)

        var told: [TrackerOutbox.Item] = []
        let next = sender { told.append($0); return told.count == 1 ? .later : .done }
        await next.sendWaiting()
        XCTAssertEqual(waiting.count, 1, "still out of reach")
        await next.sendWaiting()
        await next.sendWaiting()
        XCTAssertEqual(told.count, 2)
        XCTAssertEqual(told.last?.at.timeIntervalSince1970 ?? 0, at.timeIntervalSince1970, accuracy: 0.01)
        XCTAssertEqual(told.last?.title.item.imdbID, "tt0944947")
        XCTAssertEqual(told.last?.title.episode?.number, 1)
        XCTAssertTrue(waiting.isEmpty)
    }

    func testAnAppClosedBeforeTheAnswerStillHasIt() async {
        let gate = AsyncStream<Void>.makeStream()
        let first = sender { _ in .done }.finished(show, episode(1), for: .simkl) { for await _ in gate.stream {}; return .done }
        XCTAssertEqual(waiting.count, 1, "noted before it is sent")
        gate.continuation.finish()
        await first?.value
        XCTAssertTrue(waiting.isEmpty)
    }

    func testASuccessSendsTheRestAndARefusalIsDropped() async {
        await sender { _ in .done }.finished(show, episode(1), for: .trakt) { .later }?.value
        await sender { _ in .done }.finished(show, episode(2), for: .trakt) { .refused }?.value
        XCTAssertEqual(waiting.map(\.title.number), [1])
        var told: [Int?] = []
        await sender { told.append($0.title.number); return .done }.finished(show, episode(3), for: .trakt) { .done }?.value
        XCTAssertEqual(told, [1])
        XCTAssertTrue(waiting.isEmpty)
    }

    func testAnotherAccountOrProfileGetsNothing() async {
        await sender { _ in .done }.finished(show, episode(1), for: .trakt) { .later }?.value
        let other = sender { _ in XCTFail("told the wrong account"); return .done }
        other.account = { _, _ in .init(name: "someone else") }
        await other.sendWaiting()
        XCTAssertEqual(waiting.count, 1)
        other.account = { _, _ in nil }
        await other.sendWaiting()
        XCTAssertEqual(waiting.count, 1, "no session isn't the same as signed out")

        // The profile changes while the first request is out: its answer touches neither profile.
        let second = AppSettings.shared.addProfile(name: "Second").id
        defer { AppSettings.shared.deleteProfile(id: second) }
        await sender { _ in .done }.finished(show, episode(2), for: .trakt) { @MainActor in
            AppSettings.shared.switchProfile(to: second)
            return .done
        }?.value
        XCTAssertTrue(waiting.isEmpty)
        AppSettings.shared.switchProfile(to: profile)
        XCTAssertEqual(waiting.count, 2)
        other.signedOut(.trakt)
        XCTAssertTrue(waiting.isEmpty)
    }

    func testMarkedUnwatched() async {
        let tv = sender { _ in .done }
        await tv.finished(show, episode(1), for: .trakt) { .later }?.value
        tv.unwatched(show, episode(1))
        XCTAssertTrue(waiting.isEmpty)

        // While it is being sent: the service has it by then, so it is taken off again.
        var takenBack = 0
        tv.takeBack = { _ in takenBack += 1 }
        await tv.finished(show, episode(2), for: .trakt) { @MainActor in tv.unwatched(self.show, self.episode(2)); return .done }?.value
        XCTAssertEqual(takenBack, 1)
        // Not when it was finished again since.
        await tv.finished(show, episode(3), for: .trakt) { @MainActor in
            tv.unwatched(self.show, self.episode(3))
            tv.finished(self.show, self.episode(3), for: .trakt) { .later }
            return .done
        }?.value
        XCTAssertEqual(takenBack, 1)
    }

    /// Simkl takes a film out of the person's library when it is removed from the history, so it isn't told (BUG 132).
    func testAFilmIsNeverTakenOffAtSimkl() async {
        let film = MediaItem(id: "tt0111161", type: .movie, title: "Film")
        var asked: [String] = []
        let tv = sender { _ in .done }
        tv.takeBack = { entry in
            await TrackerSender.takeBackFromService(entry) { service, item, episodes in
                asked.append("\(service.rawValue) \(item.id) \(episodes.map(\.number))")
            }
        }
        for service in [TrackerOutbox.Service.simkl, .trakt] {
            await tv.finished(film, nil, for: service) { @MainActor in tv.unwatched(film, nil); return .done }?.value
            await tv.finished(show, episode(2), for: service) { @MainActor in tv.unwatched(self.show, self.episode(2)); return .done }?.value
        }
        XCTAssertEqual(asked, ["simkl tt0944947 [2]", "trakt tt0111161 []", "trakt tt0944947 [2]"])
        XCTAssertTrue(waiting.isEmpty)
    }

    /// A number that couldn't be asked for keeps its own title waiting, not the ones behind it.
    func testAnUnreachedNumberDoesNotHoldUpTheList() async {
        XCTAssertEqual(AnimeListOutcome.unreached.answer, .unreached)
        XCTAssertEqual(AnimeListOutcome.unmatched.answer, .unknown)
        XCTAssertEqual(AnimeListOutcome.failed.answer, .later)
        let other = MediaItem(id: "anilist:2", type: .anime, title: "Other")
        var box = TrackerOutbox()
        for item in [anime, other] { box.add(.init(service: .aniList, owner: "me", title: .init(item, episode(1, of: item)), at: Date())) }
        AppSettings.shared[.trackerOutbox] = box
        var told: [String] = []
        await sender { told.append($0.title.id); return $0.title.id == "kitsu:1" ? .unreached : .done }.sendWaiting()
        XCTAssertEqual(told, ["kitsu:1", "anilist:2"])
        XCTAssertEqual(waiting.map(\.title.id), ["kitsu:1"])
        XCTAssertEqual(waiting.map(\.misses), [0])
    }

    func testListsKeepTheFurthestEpisode() {
        var box = TrackerOutbox()
        func add(_ service: TrackerOutbox.Service, _ number: Int) {
            box.add(.init(service: service, owner: "me", title: .init(anime, episode(number, of: anime)), at: Date()))
        }
        [1, 3, 2].forEach { add(.aniList, $0) }
        XCTAssertEqual(box.items.map(\.title.number), [3])
        [1, 3, 2, 2].forEach { add(.trakt, $0) }
        XCTAssertEqual(box.items.filter { $0.service == .trakt }.map(\.title.number), [1, 3, 2])
    }

    func testLimits() {
        var box = TrackerOutbox()
        box.add(.init(service: .trakt, title: .init(show, episode(1)), at: Date(timeIntervalSinceNow: -91 * 86_400)))
        XCTAssertTrue(box.items.isEmpty, "too old")
        for number in 1...250 { box.add(.init(service: .trakt, title: .init(show, episode(number)), at: Date())) }
        XCTAssertEqual(box.items.count, TrackerOutbox.limit)
        XCTAssertEqual(box.items.last?.title.number, 250)
        XCTAssertLessThan((try? JSONEncoder().encode(box).count) ?? .max, 60_000)

        var one = TrackerOutbox()
        one.add(.init(service: .mal, title: .init(anime, episode(1, of: anime)), at: Date()))
        for _ in 1...TrackerOutbox.maxMisses { one.items.first.map { one.settle($0, .unknown) } }
        XCTAssertTrue(one.items.isEmpty, "a title the service never knew is given up")
    }

    func testWhatIsWorthAnotherTry() {
        XCTAssertTrue(TrackerOutbox.canRetry(URLError(.notConnectedToInternet)))
        XCTAssertTrue(TrackerOutbox.canRetry(TraktAPI.Failure(status: 503, body: "")))
        XCTAssertTrue(TrackerOutbox.canRetry(AnimeListFailure(status: 429, message: "")))
        XCTAssertFalse(TrackerOutbox.canRetry(TraktAPI.Failure(status: 404, body: "")))
        XCTAssertFalse(TrackerOutbox.canRetry(AnimeListFailure(status: 400, message: "")))
    }

    func testTraktIsAskedByTimeAndTitle() throws {
        let target = try XCTUnwrap(TraktTarget(item: show, episode: episode(2)))
        let at = Date(timeIntervalSince1970: 1_700_000_000)
        let body = String(decoding: try JSONSerialization.data(withJSONObject: target.historyBody(at: at)), as: UTF8.self)
        XCTAssertTrue(body.contains(IntegrationDates.iso(at)), body)
        func row(_ imdb: String, _ number: Int) -> TraktHistoryEntry? {
            let json = try? JSONDecoder().decode(JSONValue.self, from: Data(#"{"title":"Show","ids":{"imdb":"\#(imdb)"}}"#.utf8))
            return TraktTitle(kind: .show, node: json).map { TraktHistoryEntry(id: 1, watchedAt: at, title: $0, season: 1, episode: number) }
        }
        XCTAssertTrue(target.matches(try XCTUnwrap(row("tt0944947", 2))))
        XCTAssertFalse(target.matches(try XCTUnwrap(row("tt0944947", 1))))
        XCTAssertFalse(target.matches(try XCTUnwrap(row("tt1", 2))))
    }

    // MARK: Ticks right after each other

    /// Each change is slower than the one after it, and still they arrive in the order they were made.
    func testQuickTicksArriveInOrder() async {
        let tv = sender { _ in .done }
        var arrived: [String] = []
        func arrive(_ what: String, _ wait: Int) async { try? await Task.sleep(for: .milliseconds(wait)); arrived.append(what) }
        func tick(_ number: Int, _ wait: Int) -> Task<Void, Never>? {
            tv.finished(show, episode(number), for: .trakt, byHand: true) { await arrive("on \(number)", wait); return .done }
        }
        func untick(_ number: Int, _ wait: Int) -> Task<Void, Never> {
            tv.unwatched(show, episode(number))
            return tv.remove(show, episode(number), from: .trakt) { await arrive("off \(number)", wait) }
        }
        tv.takeBack = { _ in }
        let first = untick(1, 200), second = tick(1, 100), third = untick(1, 1)
        await first.value; await second?.value; await third.value
        XCTAssertEqual(arrived, ["off 1", "on 1", "off 1"])

        // Another title doesn't wait for it, nor does another service.
        arrived = []
        let slow = untick(1, 300)
        await tv.finished(anime, nil, for: .trakt) { await arrive("film", 1); return .done }?.value
        await tv.finished(show, episode(1), for: .simkl) { await arrive("simkl", 1); return .done }?.value
        XCTAssertEqual(arrived, ["film", "simkl"])
        await slow.value
    }

    /// Unticked while the tick is out: the tick is taken back, and a tick made after that stays.
    func testATickAfterATakenBackOneIsTheLast() async {
        let tv = sender { _ in .done }
        var isOn = false
        tv.takeBack = { _ in try? await Task.sleep(for: .milliseconds(150)); isOn = false }
        let first = tv.finished(show, episode(1), for: .trakt) { try? await Task.sleep(for: .milliseconds(100)); await MainActor.run { isOn = true }; return .done }
        tv.unwatched(show, episode(1))
        try? await Task.sleep(for: .milliseconds(170))     // It is being taken back now.
        let second = tv.finished(show, episode(1), for: .trakt) { await MainActor.run { isOn = true }; return .done }
        await first?.value; await second?.value
        XCTAssertTrue(isOn)
        XCTAssertTrue(waiting.isEmpty)
    }

    // MARK: A new season

    func testANewSeasonShowsAsNextByItself() async throws {
        let library = LibraryStore.shared, trackers = TrackerLibrary.shared, ask = trackers.episodes
        let id = "tt9996\(Int.random(in: 1000...9999))", show = MediaItem(id: id, type: .series, title: "Made-up Show")
        func video(_ season: Int, _ number: Int) -> Episode { Episode(id: "\(id):\(season):\(number)", title: "", season: season, number: number) }
        defer {
            trackers.episodes = ask
            library.mirror.take(id, from: StremioLibraryMirror())
            library.changed()
        }
        var record = StremioLibraryItem(id: id, type: "series", name: "Made-up Show", removed: false, temp: false, now: StremioDate.string(Date(timeIntervalSinceNow: -86_400)))
        record.state.lastWatched = record.mtime
        (record.state.videoID, record.state.flaggedWatched, record.state.timesWatched) = (video(1, 2).id, 1, 1)
        library.mirror.items[id] = record
        library.registerEpisodes(for: show, episodes: [video(1, 1), video(1, 2)])
        library.changed()
        func next() -> String? { library.continueWatching.first { $0.item.id == id }?.episodeID }
        XCTAssertNil(next())
        var asked = 0
        trackers.episodes = { item in
            guard item.id == id else { return [] }
            asked += 1
            return [video(1, 1), video(1, 2), video(2, 1)]
        }
        await trackers.findNextEpisodes()
        XCTAssertEqual(next(), video(2, 1).id)
        await trackers.findNextEpisodes()
        XCTAssertEqual(asked, 1)

        // Only when the last one was finished, the list ends there, and it isn't long ago.
        var mirror = StremioLibraryMirror()
        mirror.items[id] = record
        mirror.videos[id] = [video(1, 1), video(1, 2)].map { StremioVideoRef($0) }
        func goesOn() -> Bool { !TrackerMerge.mayGoOn(mirror, within: LibraryStore.upNextWindow).isEmpty }
        XCTAssertTrue(goesOn())
        mirror.items[id]?.state.videoID = video(1, 1).id
        XCTAssertFalse(goesOn(), "there is a next one already")
        mirror.items[id] = record
        (mirror.items[id]!.state.timeOffset, mirror.items[id]!.state.duration) = (600_000, 3_000_000)
        XCTAssertFalse(goesOn(), "in the middle")
        mirror.items[id] = record
        mirror.items[id]?.state.lastWatched = StremioDate.string(Date(timeIntervalSinceNow: -90 * 86_400))
        XCTAssertFalse(goesOn(), "long ago")
    }
}
