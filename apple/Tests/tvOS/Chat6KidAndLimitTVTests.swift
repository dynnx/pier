import XCTest
@testable import Harbor

/// BUG 247/248 and 234/235, by the separate tester: films without a rating in what TMDB lists for a child, and anime under an IMDb number.
@MainActor
final class Chat6KidAndLimitTVTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var library: LibraryStore { .shared }
    private var before = "", mine = ""

    private func open(kid: Bool) async throws {
        before = settings.activeProfileID
        mine = settings.addProfile(name: "Chat6", isKid: kid).id
        settings.switchProfile(to: mine)
        try await Task.sleep(for: .milliseconds(200))
    }
    override func tearDown() async throws {
        settings.switchProfile(to: before)
        settings.deleteProfile(id: mine)
        try await Task.sleep(for: .milliseconds(200))
    }

    /// TMDB puts "NR" below G, so "up to PG" alone also lists films without a rating, and those count as known to fit.
    func testAChildsFilmQueryLeavesOutFilmsWithoutARating() async throws {
        try await open(kid: true)
        for asked in [[:], ["with_genres": "35"], ["certification.gte": "R"]] {
            let film = ParentalGate.capped(asked, kind: .movie)
            XCTAssertTrue(film["certification.gte"] == "G" || film["certification"]?.hasPrefix("G") == true, "\(film)")
        }
    }

    /// An addon can list anime under an IMDb number. Card, place and tick have to go by the same limit there too.
    func testAnimeUnderAnIMDbNumberHasOneLimit() async throws {
        try await open(kid: false)
        settings[.playerWatchedThreshold] = 95
        settings[.playerAnimeWatchedThreshold] = 60
        let show = MediaItem(id: "tt99990777", type: .anime, title: "Chat6 anime"), episode = Episode(id: "tt99990777:1:1", title: "E1", season: 1, number: 1)
        for percent in [50, 75, 97] {
            library.clearHistory(for: show)
            library.saveProgress(item: show, episode: episode, position: Double(percent) * 30, duration: 3000, isFinal: true)
            let card = library.continueWatching.first { $0.item.id == show.id && $0.episodeID == episode.id && !$0.isUpNext }
            let place = library.resumePosition(for: show, episodeID: episode.id), isTicked = library.isWatched(item: show, episode: episode)
            print("CHAT6 anime", percent, "card:", card != nil, "place:", place as Any, "tick:", isTicked)
            XCTAssertEqual(card != nil, place != nil, "\(percent)%: a card that starts at 0:00")
            XCTAssertEqual(isTicked, place == nil, "\(percent)%")
        }
    }
}
