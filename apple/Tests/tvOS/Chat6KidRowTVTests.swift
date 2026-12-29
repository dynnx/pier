import XCTest
@testable import Harbor

/// BUG 609: a child still has its Continue Watching row, at the first look, with everything but what is known to be too old.
/// On the iPhone the whole row was gone. These are the very lists Home, Movies, Shows and My Library draw.
@MainActor
final class Chat6KidRowTVTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var before = "", child = ""

    override func setUp() async throws {
        before = settings.activeProfileID
        child = settings.addProfile(name: "Made-up child", isKid: true).id
        try await enter(child)
        settings[.kidsAgeBand] = 7
        settings[.kidsMaxMovieCertification] = "PG"; settings[.kidsMaxTVCertification] = "TV-PG"
    }
    override func tearDown() async throws {
        try await enter(before)
        settings.deleteProfile(id: child)
    }
    /// The library follows a moment after the profile.
    private func enter(_ profile: String) async throws {
        settings.switchProfile(to: profile)
        let file = settings.profileFile("stremio-library.json")
        for _ in 0..<100 where LibraryStore.shared.file != file { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(LibraryStore.shared.file, file)
    }

    func testAChildKeepsTheRowAtTheFirstLook() throws { try row(key: "") }
    func testAChildKeepsTheRowWithAKeyToo() throws { try row(key: "made-up") }

    private func row(key: String) throws {
        let library = LibraryStore.shared, shelf = KidShelf.shared, keptKey = settings[.tmdbKey], check = shelf.check
        settings[.tmdbKey] = key; shelf.check = { _ in .failed }
        defer { settings[.tmdbKey] = keptKey; shelf.check = check }
        XCTAssertTrue(ParentalGate.isActive)
        XCTAssertTrue(WatchingItem.current(library.continueWatching).isEmpty, "a new child starts empty")
        func film(_ n: Int, _ type: MediaType = .movie) -> MediaItem { MediaItem(id: "tt9999064\(n)", type: type, title: "Made-up row \(n)") }
        let fits = film(1), unknown = film(2), old = film(3), show = film(4, .series)
        let episode = Episode(id: show.id + ":1:2", title: "Made-up", season: 1, number: 2)
        for item in [fits, unknown, old] { library.saveProgress(item: item, episode: nil, position: 3000, duration: 7200, isFinal: true) }
        library.saveProgress(item: show, episode: episode, position: 600, duration: 1500, isFinal: true)
        for (item, rating) in [(fits, "PG"), (old, "R"), (show, "TV-Y")] {
            var looked = item; looked.certification = rating
            _ = ParentalGate.settle(looked, card: item)
        }
        let right = Set([fits, unknown, show].map(\.id))
        // No waiting anywhere: the first look has to have them.
        let home = WatchingItem.current(library.continueWatching).compactMap { item -> String? in
            if case .library(let entry) = item { return entry.item.id } else { return nil }
        }
        XCTAssertEqual(Set(home), right, "Home"); XCTAssertEqual(home.count, 3)
        XCTAssertEqual(Set(BrowseRoomModel.movies.continueWatching.map(\.item.id)), [fits.id, unknown.id], "Movies")
        XCTAssertEqual(BrowseRoomModel.shows.continueWatching.map(\.item.id), [show.id], "Shows")
        let room = LibraryRoomModel()
        room.filter = .all
        XCTAssertEqual(Set(room.entries(for: .continueWatching).map(\.item.id)), right, "My Library")
        XCTAssertEqual(Set(library.own.continueWatching.map(\.item.id)), right.union([old.id]), "nothing was taken off")
    }
}
