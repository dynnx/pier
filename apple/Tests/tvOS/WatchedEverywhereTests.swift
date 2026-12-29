import XCTest
@testable import Harbor

/// "Mark watched" in a card's menu reaches Trakt and the viewer's servers, as on the title's own page (BUG 249). Nothing is sent here.
@MainActor
final class WatchedEverywhereTests: XCTestCase {
    private var before = "", mine = "", told: [String] = [], asked = 0
    private let found = WatchedEverywhere.find
    private let film = MediaItem(id: "tt99990249", type: .movie, title: "Film"), show = MediaItem(id: "tt99990250", type: .series, title: "Show")

    override func setUp() async throws {
        let settings = AppSettings.shared
        before = settings.activeProfileID
        mine = settings.addProfile(name: "Mark").id
        settings.switchProfile(to: mine)
        WatchedEverywhere.tell = { self.told.append("\($0.id) \($1.map { "\($0.season)x\($0.number)" } ?? "-") \($2)") }
    }
    override func tearDown() async throws {
        WatchedEverywhere.tell = WatchedEverywhere.send
        WatchedEverywhere.find = found
        AppSettings.shared.switchProfile(to: before)
        AppSettings.shared.deleteProfile(id: mine)
    }

    func testACardOnHomeAndInTheLibraryTellsThem() {
        HomeResume.markWatched(ContinueWatchingEntry(item: film, progress: 0.5, position: 50, duration: 100))
        HomeResume.markWatched(ContinueWatchingEntry(item: show, episodeID: "tt99990250:1:2", season: 1, episode: 2, progress: 0.5, position: 50, duration: 100))
        WatchedEverywhere.mark(film, nil, false)
        XCTAssertEqual(told, ["tt99990249 - true", "tt99990250 1x2 true", "tt99990249 - false"])
    }

    func testAWholeShowStaysInPier() {
        WatchedEverywhere.mark(show, nil, true)
        WatchedEverywhere.mark(show, nil, false)
        XCTAssertEqual(told, [])
    }

    // MARK: Anime: an entry's own numbers aren't the show's

    private let second = MediaItem(id: "kitsu:99990249", type: .anime, title: "Show 2nd Season", imdbID: "tt99990251")
    private let fifth = Episode(id: "kitsu:99990249:5", title: "", season: 1, number: 5)
    private func place(_ season: Int?, _ number: Int?) -> AnimeEpisodeInfo {
        AnimeEpisodeInfo(number: 5, imdbID: "tt99990251", imdbSeason: season, imdbEpisode: number)
    }
    private func answer(_ info: AnimeEpisodeInfo?) {
        WatchedEverywhere.find = { _, _ in self.asked += 1; return info }
    }

    func testAnAnimeEpisodeIsToldAsTheShowNumbersIt() async {
        answer(nil)
        WatchedEverywhere.mark(second, fifth, true, place: place(2, 5))
        WatchedEverywhere.mark(second, fifth, false, place: place(2, 5))
        await WatchedEverywhere.animeMarks?.value
        XCTAssertEqual(told, ["tt99990251 2x5 true", "tt99990251 2x5 false"])
        XCTAssertEqual(asked, 0, "the page knew it")
    }

    func testACardLooksItUpAndTheLibraryKeepsTheEntrysOwnNumber() async {
        answer(place(2, 5))
        HomeResume.markWatched(ContinueWatchingEntry(item: second, episodeID: fifth.id, season: 1, episode: 5, progress: 0.5, position: 50, duration: 100))
        XCTAssertTrue(LibraryStore.shared.isWatched(item: second, episode: fifth))
        await WatchedEverywhere.animeMarks?.value
        XCTAssertEqual(told, ["tt99990251 2x5 true"])
    }

    func testAnUnknownPlaceTellsNobody() async {
        answer(nil)
        WatchedEverywhere.mark(second, fifth, true, place: place(nil, nil))
        await WatchedEverywhere.animeMarks?.value
        XCTAssertEqual(asked, 1)
        XCTAssertEqual(told, [], "season 1 would be a guess")
    }

    func testAnotherPersonIsNotTold() async {
        answer(place(2, 5))
        WatchedEverywhere.mark(second, fifth, true)
        AppSettings.shared.switchProfile(to: before)
        await WatchedEverywhere.animeMarks?.value
        XCTAssertEqual(told, [])
        AppSettings.shared.switchProfile(to: mine)
    }

    func testAnAnimeFilmIsToldAndAWholeEntryIsNot() async {
        WatchedEverywhere.mark(second, nil, true)
        WatchedEverywhere.mark(MediaItem(id: "kitsu:99990252", type: .movie, title: "Film", imdbID: "tt99990252"), nil, true)
        await WatchedEverywhere.animeMarks?.value
        XCTAssertEqual(told, ["kitsu:99990252 - true"])
    }

    private var waiting: [TrackerOutbox.Item] { AppSettings.shared[.trackerOutbox].items }

    /// A tick whose place couldn't be looked up waits for Trakt, uses up a try only when the answer was that nobody knows it,
    /// and goes with an untick. An account that isn't the one it was ticked for never gets it.
    func testATickThatCouldNotBeLookedUpWaits() async {
        let sender = TrackerSender.shared, account = sender.account, tell = sender.tell, pause = sender.pause
        defer { sender.account = account; sender.tell = tell; sender.pause = pause }
        var name = "anna"
        sender.account = { _, _ in .init(name: name) }
        sender.tell = { _ in .later }
        sender.pause = { _ in .zero }
        func settled(_ misses: Int) async {
            for _ in 0..<50 where waiting.first?.misses != misses { try? await Task.sleep(for: .milliseconds(20)) }
        }
        for isAnswered in [true, false] {
            WatchedEverywhere.find = { _, _ in
                try? await Task.sleep(for: .milliseconds(50))
                if isAnswered { return nil }
                throw WatchedEverywhere.NotReached()
            }
            WatchedEverywhere.mark(second, fifth, true)
            await WatchedEverywhere.animeMarks?.value
            await settled(isAnswered ? 1 : 0)
            XCTAssertEqual(waiting.map(\.title.id), [second.id])
            XCTAssertEqual(waiting.map(\.byHand), [true])
            XCTAssertEqual(waiting.map(\.misses), [isAnswered ? 1 : 0])

            // Somebody else is signed in to Trakt: it stays, and isn't for them.
            name = "ben"
            var asked = 0
            sender.tell = { _ in asked += 1; return .done }
            await sender.sendWaiting()
            XCTAssertEqual(asked, 0)
            XCTAssertEqual(waiting.count, 1)
            name = "anna"
            sender.tell = { _ in .later }

            WatchedEverywhere.mark(second, fifth, false)
            await WatchedEverywhere.animeMarks?.value
            XCTAssertEqual(waiting.count, 0, "unticked")
            // The untick comes while the tick is still looked up.
            WatchedEverywhere.mark(second, fifth, true)
            WatchedEverywhere.mark(second, fifth, false)
            await WatchedEverywhere.animeMarks?.value
            try? await Task.sleep(for: .milliseconds(100))
            XCTAssertEqual(waiting.count, 0, "unticked during the lookup")
        }
        XCTAssertEqual(told, [])
    }

    /// Found, played and marked on the viewer's own servers by the show's season, or not at all (BUG 606).
    func testOwnServersAreAskedForTheRealSeason() async throws {
        let name = WatchedEverywhere.name
        defer { WatchedEverywhere.name = name }
        WatchedEverywhere.name = { MediaItem(id: $0.id, type: $0.type, title: "Show", year: 2020) }
        answer(place(2, 5))
        let found = try await WatchedEverywhere.onServers(second, fifth)
        XCTAssertEqual(found?.0.imdbID, "tt99990251")
        XCTAssertEqual(found?.0.title, "Show", "Plex goes by the name")
        XCTAssertEqual(found?.0.type.isEpisodic, true)
        XCTAssertEqual(found?.1?.season, 2)
        XCTAssertEqual(found?.1?.number, 5)
        answer(nil)
        let unknown = try await WatchedEverywhere.onServers(second, fifth)
        XCTAssertNil(unknown, "never the first season's")
        WatchedEverywhere.find = { _, _ in throw WatchedEverywhere.NotReached() }
        do {
            _ = try await WatchedEverywhere.onServers(second, fifth)
            XCTFail("not looked up isn't the same as not known")
        } catch { XCTAssertTrue(error is WatchedEverywhere.NotReached) }
        // A show by its own number, and a film, as they are.
        let show = MediaItem(id: "tt99990253", type: .series, title: "Other"), there = Episode(id: "tt99990253:1:5", title: "", season: 1, number: 5)
        let plain = try await WatchedEverywhere.onServers(show, there)
        XCTAssertEqual(plain?.0.id, show.id)
        XCTAssertEqual(plain?.1?.season, 1)
        let film = try await WatchedEverywhere.onServers(MediaItem(id: "kitsu:99990252", type: .movie, title: "Film", imdbID: "tt99990252"), nil)
        XCTAssertEqual(film?.0.id, "kitsu:99990252")
    }

    /// A server with one show called "Show" from 2020.
    private struct Server: MediaServerClient {
        var seasons = [1], title = "Show", isDown = false
        let connection = MediaServerConnection(id: "s", provider: .jellyfin, name: "Home", origin: "http://localhost:1", userID: "u", token: "t")
        private func entry(_ id: String, _ kind: MediaServerEntry.Kind) -> MediaServerEntry {
            MediaServerEntry(serverID: id, connectionID: "s", kind: kind, title: kind == .series ? title : id, year: 2020)
        }
        func search(_ query: String, limit: Int) async throws -> [MediaServerEntry] {
            if isDown { throw MediaServerError.status(503) }
            return [entry("show", .series), entry("Show", .movie)]
        }
        func episodes(ofShow showID: String, season: Int?) async throws -> [MediaServerEntry] {
            seasons.flatMap { season in (1...12).map { number in
                var one = entry("s\(season)e\(number)", .episode)
                (one.season, one.episode) = (season, number)
                return one
            } }
        }
        func libraries() async throws -> [MediaServerLibrary] { [] }
        func recentlyAdded(library: MediaServerLibrary?, limit: Int) async throws -> [MediaServerEntry] { [] }
        func continueWatching(limit: Int) async throws -> [MediaServerEntry] { [] }
        func items(in library: MediaServerLibrary, kind: MediaServerEntry.Kind, start: Int, limit: Int) async throws -> MediaServerPage { throw MediaServerError.noVersion }
        func seasons(ofShow showID: String) async throws -> [MediaServerEntry] { [] }
        func detail(_ serverID: String) async throws -> MediaServerEntry? { nil }
        func find(imdb: String?, tmdb: Int?, title: String, year: Int?, kind: MediaServerEntry.Kind) async throws -> [MediaServerEntry] { [] }
        func playback(entry: MediaServerEntry, versionID: String?, quality: MediaServerQuality, startAt: Double?) async throws -> MediaServerPlayback { throw MediaServerError.noVersion }
        func reportProgress(entry: MediaServerEntry, position: Double, duration: Double?, paused: Bool, sessionID: String?) async throws {}
        func reportStopped(entry: MediaServerEntry, position: Double, duration: Double?, sessionID: String?) async throws {}
        func setWatched(entry: MediaServerEntry, watched: Bool) async throws {}
    }

    /// Its place in the show isn't known: by name only where it can't be another season's episode (BUG 606).
    func testAnUnknownSeasonIsOnlyMatchedWhenItIsCertain() async throws {
        func found(_ server: Server, _ names: [String] = ["Show"], _ year: Int? = 2020, imdb: String? = nil, _ number: Int = 5) async throws -> [String] {
            try await MediaServerMatching.certain(names, year: year, imdb: imdb, number: number, on: server).map(\.serverID)
        }
        let one = try await found(Server()), special = try await found(Server(seasons: [0, 1])), other = try await found(Server(), ["Anders", "SHOW!"])
        XCTAssertEqual(one, ["s1e5"], "a single season plays as before")
        XCTAssertEqual(special, ["s1e5"], "specials are no season")
        XCTAssertEqual(other, ["s1e5"], "another known name")
        let two = try await found(Server(seasons: [1, 2])), year = try await found(Server(), ["Show"], 2021), none = try await found(Server(), ["Show"], nil)
        let name = try await found(Server(), ["Show 2nd Season"]), late = try await found(Server(), ["Show"], 2020, 13)
        XCTAssertEqual([two, year, none, name, late], [[], [], [], [], []], "never a guess")
        let second = try await found(Server(seasons: [2])), both = try await found(Server(seasons: [0, 2]))
        XCTAssertEqual([second, both], [[], []], "only a later season is there")
        for name in ["Show 2nd Season", "Show Part 2", "Show III", "Show 2"] { XCTAssertTrue(MediaServerMatching.namesPart(name), name) }
        for name in ["Show", "Mob Psycho 100", "Department", "Vivid"] { XCTAssertFalse(MediaServerMatching.namesPart(name), name) }
        do { _ = try await found(Server(isDown: true)); XCTFail("a server that is down has not answered") } catch {}
    }

    /// Only a server that answered can lack the episode.
    func testWhatThePageSaysWithoutACopy() {
        XCTAssertEqual(MediaServerMiss.notThere.title, "Not found on your server")
        XCTAssertEqual(MediaServerMiss.unknownSeason.title, "Pier couldn't tell which season this is")
        XCTAssertTrue(MediaServerMiss.notAsked.message.contains("try again"))
        XCTAssertFalse(MediaServerMiss.notAsked.title.contains("Not found"))
    }

    /// With the place not known or not looked up, a server that can't be reached is no server without the episode.
    func testAServerThatIsAwayIsNotCalledEmpty() async throws {
        let store = MediaServerStore.shared, names = WatchedEverywhere.otherNames, name = WatchedEverywhere.name
        try XCTSkipIf(store.hasServers, "this simulator has servers of its own")
        store.add(Server().connection)
        defer { store.remove(id: "s"); WatchedEverywhere.otherNames = names; WatchedEverywhere.name = name }
        WatchedEverywhere.otherNames = { _ in ([], nil) }
        WatchedEverywhere.name = { $0 }
        var item = second
        item.year = 2020
        for known in [place(2, 5), nil] {
            answer(known)
            do {
                _ = try await store.findVersions(for: item, episode: fifth)
                XCTFail("nothing was found")
            } catch { XCTAssertEqual(error as? MediaServerMiss, .notAsked) }
        }
    }
}
