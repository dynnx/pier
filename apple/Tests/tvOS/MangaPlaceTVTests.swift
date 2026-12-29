@testable import Harbor
import XCTest

/// Where a manga goes on: in another chapter language (BUG 256), and where its own server is further (BUG 255).
@MainActor
final class MangaPlaceTVTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var library: MangaLibraryStore { .shared }
    private var before = "", made = ""
    private let manga = MangaSummary(id: MangaID.qualify("test-places", "1"), title: "Made-up Manga", cover: nil)

    override func setUp() async throws {
        before = settings.activeProfileID
        made = settings.addProfile(name: "Test places").id
        settings.switchProfile(to: made)
        for _ in 0..<50 where !library.history.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(100))
    }
    override func tearDown() async throws {
        settings.switchProfile(to: before)
        settings.deleteProfile(id: made)
    }
    private func chapter(_ n: Int, _ language: String = "en", read: Bool = false, page: Int? = nil) -> MangaChapter {
        MangaChapter(id: MangaID.qualify("test-places", "1~\(language)\(n)"), number: "\(n)", pages: 40, language: language, serverRead: read, serverPage: page)
    }
    private func list(_ n: ClosedRange<Int>, _ language: String) -> [MangaChapter] { n.map { chapter($0, language) } }
    private func resume(_ chapters: [MangaChapter]) -> [Int]? {
        library.resumePoint(for: manga.id, in: chapters).map { [Int($0.chapter.sortNumber ?? 0), $0.page] }
    }

    func testAnotherChapterLanguageGoesOnAtTheSameChapter() {
        library.record(manga: manga, chapter: chapter(50), page: 12, totalPages: 40)
        XCTAssertEqual(resume(list(1...60, "en")), [50, 12])
        XCTAssertEqual(resume(list(1...60, "es")), [50, 12])
        XCTAssertEqual(resume(list(1...49, "es") + list(52...60, "es")), [52, 0], "the next one it has")
        library.record(manga: manga, chapter: chapter(50), page: 39, totalPages: 40)
        XCTAssertEqual(resume(list(1...60, "es")), [51, 0])
    }
    func testALanguageThatEndsSoonerKeepsThePlace() {
        library.record(manga: manga, chapter: chapter(50), page: 12, totalPages: 40)
        let short = list(1...30, "es"), saved = library.progress(for: manga.id)
        XCTAssertEqual(resume(short), [30, 0])
        XCTAssertTrue(MangaPlaces.standsIn(short[29], for: saved, in: short))
        XCTAssertFalse(MangaPlaces.standsIn(short[4], for: saved, in: short), "one that was picked counts")
        library.record(manga: manga, chapter: short[29], page: 39, totalPages: 40, keepsPlace: true)
        XCTAssertEqual(resume(list(1...60, "en")), [50, 12])
        XCTAssertTrue(library.isRead(short[29], in: manga.id))
    }

    // MARK: Further on its own server

    func testTheFurtherPlaceOnTheServerWins() {
        library.record(manga: manga, chapter: chapter(3), page: 4, totalPages: 40, tells: false)
        XCTAssertEqual(resume([chapter(3, page: 29), chapter(4)]), [3, 29])
        XCTAssertEqual(resume([chapter(3, page: 2), chapter(4)]), [3, 4])
        XCTAssertEqual(resume([chapter(3, read: true), chapter(4, read: true), chapter(5)]), [5, 0], "finished there: on to the next unread one")
        XCTAssertEqual(resume([chapter(2), chapter(3, read: true)]), [3, 0])
        // Suwayomi keeps "read" while it is read again.
        XCTAssertEqual(resume([chapter(3, read: true, page: 10), chapter(4)]), [3, 10])
    }
    /// Read on here, also back to an earlier page: the list still says what the server said before.
    func testWhatWasReadHereSinceCounts() {
        let start = Date()
        library.record(manga: manga, chapter: chapter(3), page: 7, totalPages: 40)
        let old = [chapter(3, page: 29), chapter(4)]
        XCTAssertEqual(resume(old), [3, 7])
        library.heardAnew(old, since: start)
        XCTAssertEqual(resume(old), [3, 7], "asked before that was sent")
    }
    func testThePageAChapterOpensAt() {
        XCTAssertEqual(MangaPlaces.page(here: nil, in: chapter(1, page: 12), of: 40), 12)
        XCTAssertEqual(MangaPlaces.page(here: nil, in: chapter(1, read: true), of: 40), 0)
        XCTAssertEqual(MangaPlaces.page(here: 4, in: chapter(1, read: true), of: 40), 39)
    }
}
