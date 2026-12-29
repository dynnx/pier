import XCTest

/// A title opened from the Saved shelf after the extension it came from was removed.
@MainActor
final class SavedMangaTests: XCTestCase {
    private let title = MangaSummary(id: "ext|one")
    private func page(refresh: Bool = false) async -> TitlePage {
        let page = TitlePage()
        page.picked = title
        await page.load(refresh: refresh)
        return page
    }
    override func setUp() async throws {
        MangaDownloads.shared.saved = [:]
        MangaStore.shared.owner = nil
        MangaStore.shared.chapterCache = [:]
    }

    func testTheSavedChaptersAreThereWithoutTheSource() async {
        MangaDownloads.shared.saved = [title.id: [MangaChapter(id: "c1"), MangaChapter(id: "c2")]]
        for again in [false, true] {
            let page = await page(refresh: again)
            XCTAssertEqual(page.chapters.map(\.id), ["c1", "c2"])
            XCTAssertNil(page.error)
            XCTAssertFalse(page.isLoading)
        }
    }

    func testWithNothingSavedItStillSaysWhy() async {
        let page = await page()
        XCTAssertEqual(page.chapters, [])
        XCTAssertEqual(page.error, "The source this title came from is no longer added.")
        XCTAssertFalse(page.isLoading)
    }

    func testASourceThatIsThereIsAskedAsBefore() async {
        MangaStore.shared.owner = Source()
        let page = await page()
        XCTAssertEqual(page.chapters.map(\.id), ["from the source"])
        XCTAssertEqual(page.detail?.id, "told by the source")
        XCTAssertNil(page.error)
    }
}

// MARK: What the page and MangaStore ask of the rest of Pier

struct MangaSummary: Equatable, Sendable { var id: String }
struct MangaChapter: Equatable, Sendable { var id: String }
protocol MangaSourceClient: Sendable {
    func detail(_ id: String) async throws -> MangaSummary?
    func chapters(_ id: String, refresh: Bool) async throws -> [MangaChapter]
}
struct Source: MangaSourceClient {
    func detail(_ id: String) async throws -> MangaSummary? { MangaSummary(id: "told by the source") }
    func chapters(_ id: String, refresh: Bool) async throws -> [MangaChapter] { [MangaChapter(id: "from the source")] }
}
struct SeanimeMangaClient: MangaSourceClient {
    func detail(for manga: MangaSummary) async throws -> MangaSummary? { nil }
    func detail(_ id: String) async throws -> MangaSummary? { nil }
    func chapters(_ id: String, refresh: Bool) async throws -> [MangaChapter] { [] }
}
struct SuwayomiError: LocalizedError { var message: String; var errorDescription: String? { message } }
extension Error { var plainWords: String { localizedDescription } }

@MainActor final class OfflineMode { static let shared = OfflineMode(); let isOn = false }
@MainActor final class MangaDownloads {
    static let shared = MangaDownloads()
    var saved: [String: [MangaChapter]] = [:]
    func chapters(of id: String) -> [MangaChapter] { saved[id] ?? [] }
}
@MainActor final class MangaStore {
    static let shared = MangaStore()
    var owner: (any MangaSourceClient)?
    var chapterCache: [String: [MangaChapter]] = [:]
    func cachedChapters(_ id: String) -> [MangaChapter]? { chapterCache[id] }
    func keep(_ list: [MangaChapter], of id: String) { chapterCache[id] = list }
    func client(owning manga: MangaSummary) -> (any MangaSourceClient)? { owner }
}
@MainActor final class AniListStore { static let shared = AniListStore(); let isConnected = false }
@MainActor final class MALStore { static let shared = MALStore(); let isConnected = false }
@MainActor final class Tracking { func link(_ manga: MangaSummary?) async {} }
@MainActor class TitlePageState {
    let store = MangaStore.shared, tracking = Tracking()
    var picked: MangaSummary?, listing: MangaSummary?, detail: MangaSummary?
    var current: MangaSummary? { picked }
    var chapters: [MangaChapter] = [], isLoading = true, error: String?
}
