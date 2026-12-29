import XCTest
@testable import Harbor

/// What a profile leaves behind: a child's library survives an emptied cache (BUG 254), a deleted profile's lists go (BUG 535).
/// Everything goes through the app's own save and load.
@MainActor
final class ChildBookTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var library: LibraryStore { .shared }
    private var before = "", mine: [String] = [], wasPast = false

    override func setUp() async throws {
        (before, wasPast) = (settings.activeProfileID, AppGates.isPastGates)
        AppGates.isPastGates = true
    }
    override func tearDown() async throws {
        settings.switchProfile(to: before)
        for id in mine { settings.deleteProfile(id: id) }
        AppGates.isPastGates = wasPast
    }
    private func open(_ name: String, kid: Bool) -> String {
        let id = settings.addProfile(name: name, isKid: kid).id
        mine.append(id)
        settings.switchProfile(to: id)
        return id
    }
    private func wait(_ seconds: Double = 12, until done: () -> Bool) async throws {
        for _ in 0..<Int(seconds * 10) where !done() { try await Task.sleep(for: .milliseconds(100)) }
    }

    func testAChildsTitlesComeBackAfterTheCacheWasEmptied() async throws {
        let child = open("Made-up child", kid: true), film = MediaItem(id: "tt99980042", type: .movie, title: "Made-up Film", genres: ["Family"])
        let file = settings.profileFile("stremio-library.json"), key = "harbor.p.\(child).link.book"
        try await wait { library.file == file }
        library.add(film)
        library.adoptProgress(film, video: film.id, position: 700, duration: 6000, next: false, at: Date().addingTimeInterval(-3600))
        library.saveNow()
        func book() -> LinkBook { LinkBook(data: UserDefaults.standard.data(forKey: key)?.unpacked, now: LinkSync.now) }
        try await wait { book().items["watchlist|" + film.id] != nil && book().items.keys.contains { $0.hasPrefix("watch|" + film.id) } }
        XCTAssertNotNil(book().items["watchlist|" + film.id], "written down for a child too")
        // Never for anybody else.
        XCTAssertNil(TVCloudHome.shared.openChoices()); XCTAssertNil(TVCloudHome.shared.openSealed()); XCTAssertNil(TVCloudHome.shared.openLibrary())

        settings.switchProfile(to: before)
        try await wait { library.file != file }
        try await Task.sleep(for: .seconds(1))
        DiskCache.data.remove(file)
        settings.switchProfile(to: child)
        try await wait { library.file == file && library.mirror.items[film.id] != nil }
        XCTAssertEqual(library.mirror.items[film.id]?.isBookmarked, true)
        XCTAssertEqual(library.own.continueWatching.first { $0.item.id == film.id }?.position, 700)
    }

    func testADeletedProfilesListsGo() async throws {
        let person = open("Made-up person", kid: false), store = CustomListsStore.shared, file = settings.profileFile("custom-lists.json")
        try await wait { store.defaultsKey == "customLists.\(file)" }
        store.create(name: "Made-up list", adding: MediaItem(id: "tt99980043", type: .movie, title: "Made-up Film"))
        XCTAssertNotNil(UserDefaults.standard.data(forKey: store.defaultsKey)); XCTAssertNotNil(DiskCache.data.read(file))
        let key = store.defaultsKey
        UserDefaults.standard.set(true, forKey: key + CustomListsStore.tooLong)
        settings.deleteProfile(id: person)
        for name in UserDefaults.standard.dictionaryRepresentation().keys where name.contains("customLists.") { XCTAssertFalse(name.contains(person), name) }
        XCTAssertNil(DiskCache.data.read(file))
        try await wait { store.defaultsKey != key }
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertNil(UserDefaults.standard.data(forKey: key), "not written again")
    }
}
