import XCTest
@testable import Harbor

/// What the grids behind "See all" and Discover keep and drop while they load.
@MainActor
final class GridPagesTests: XCTestCase {
    private struct Title: Identifiable, Equatable { var id: String }
    private func titles(_ name: String, _ range: Range<Int>) -> [Title] { range.map { Title(id: "\(name)\($0)") } }

    /// SwiftUI starts the grid's work again when the title opened from it is closed.
    func testComingBackFromATitleKeepsTheListAsItWas() async {
        let pages = GridPages<Title>()
        var asked: [Int] = []
        let loader: GridPages<Title>.Loader = { skip in asked.append(skip); return self.titles("a", skip..<(skip + 20)) }
        await pages.start("top", loader)
        await pages.more(loader)
        XCTAssertEqual(pages.items.count, 40)
        await pages.start("top", loader)
        XCTAssertEqual(pages.items, titles("a", 0..<40))
        XCTAssertEqual(asked, [0, 20], "nothing had to be asked again")
        // Another genre is another list.
        await pages.start("top|Drama") { _ in self.titles("d", 0..<5) }
        XCTAssertEqual(pages.items, titles("d", 0..<5))
    }

    /// Answers when the test says so, like a slow catalog.
    @MainActor private final class Slow {
        private var waiting: [CheckedContinuation<[Title], any Error>] = []
        func ask() async throws -> [Title] { try await withCheckedThrowingContinuation { waiting.append($0) } }
        /// At most two seconds, so a list that never asks is a failure and not a wait without an end.
        func isAsked() async {
            for _ in 0..<1000 where waiting.isEmpty { try? await Task.sleep(for: .milliseconds(2)) }
            XCTAssertFalse(waiting.isEmpty, "asked")
        }
        func answer(_ result: Result<[Title], any Error>) { if !waiting.isEmpty { waiting.removeFirst().resume(with: result) } }
    }

    func testAnotherGenreWhileTheFirstOneLoads() async {
        let pages = GridPages<Title>(), slow = Slow()
        let first = Task { await pages.start("top") { _ in try await slow.ask() } }
        await slow.isAsked()
        first.cancel()
        let second = Task { await pages.start("top|Drama") { _ in self.titles("d", 0..<20) } }
        await second.value
        XCTAssertEqual(pages.items, titles("d", 0..<20))
        XCTAssertEqual(pages.loadedKey, "top|Drama")
        // What an address gives when its task is cancelled is not always a CancellationError.
        slow.answer(.failure(URLError(.cancelled)))
        await first.value
        XCTAssertEqual(pages.items, titles("d", 0..<20))
        XCTAssertNil(pages.error)
    }

    func testMoreOfTheOldGenreIsNotPutUnderTheNewOne() async {
        let pages = GridPages<Title>(), slow = Slow()
        await pages.start("top") { _ in self.titles("a", 0..<20) }
        let more = Task { await pages.more { _ in try await slow.ask() } }
        await slow.isAsked()
        await pages.start("top|Drama") { _ in self.titles("d", 0..<20) }
        slow.answer(.success(titles("a", 20..<40)))
        await more.value
        XCTAssertEqual(pages.items, titles("d", 0..<20))
        XCTAssertFalse(pages.isLoading)
    }

    func testLeavingWhileItLoadsAsksAgainOnReturn() async {
        let pages = GridPages<Title>(), slow = Slow()
        let first = Task { await pages.start("top") { _ in try await slow.ask() } }
        await slow.isAsked()
        first.cancel()
        slow.answer(.failure(URLError(.cancelled)))
        await first.value
        XCTAssertNil(pages.error)
        XCTAssertNil(pages.loadedKey, "not known to be empty")
        await pages.start("top") { _ in self.titles("a", 0..<20) }
        XCTAssertEqual(pages.items, titles("a", 0..<20))
    }

    func testAFailedLaterPartIsNotTheEnd() async {
        let pages = GridPages<Title>()
        await pages.start("top") { _ in self.titles("a", 0..<20) }
        await pages.more { _ in throw URLError(.notConnectedToInternet) }
        XCTAssertEqual(pages.items.count, 20)
        await pages.more { _ in self.titles("a", 20..<40) }
        XCTAssertEqual(pages.items.count, 40)
    }

    func testAnEmptyListAndAFailedOneAreTold() async {
        let pages = GridPages<Title>()
        await pages.start("top") { _ in [] }
        XCTAssertEqual(pages.loadedKey, "top")
        XCTAssertNil(pages.error)
        await pages.start("new") { _ in throw URLError(.timedOut) }
        XCTAssertNotNil(pages.error)
    }

    // MARK: The pages of a TMDB list

    private func films(_ range: Range<Int>) -> [MetaItem] { range.map { MetaItem(id: "tmdb:\($0)", type: "movie", name: "Film \($0)") } }

    /// Titles without a poster are left out, so the first page here gives 17.
    func testAShortFirstPageIsNotTheEndOfATMDBList() async {
        let pages = GridPages<MetaItem>(), pager = TMDBPager()
        var asked: [Int] = []
        let loader: GridPages<MetaItem>.Loader = { shown in
            try await pager.next(after: shown) { page in
                asked.append(page)
                switch page {
                case 1: return (self.films(0..<17), true)
                case 2: return (self.films(20..<40), true)
                case 3: return ([], true)
                case 4: return (self.films(60..<65), false)
                default: return ([], false)
                }
            }
        }
        await pages.start("Popular", loader)
        for _ in 0..<4 { await pages.more(loader) }
        XCTAssertEqual(pages.items.count, 42)
        XCTAssertEqual(asked, [1, 2, 3, 4, 5])
    }

    func testAFailedTMDBPageIsAskedForAgain() async {
        let pages = GridPages<MetaItem>(), pager = TMDBPager()
        var isDown = false
        let loader: GridPages<MetaItem>.Loader = { shown in
            try await pager.next(after: shown) { page in
                if isDown { throw URLError(.timedOut) }
                return (self.films((page * 20)..<(page * 20 + 20)), true)
            }
        }
        await pages.start("Popular", loader)
        isDown = true
        await pages.more(loader)
        isDown = false
        await pages.more(loader)
        XCTAssertEqual(pages.items.map(\.id), films(20..<60).map(\.id))
    }

    /// The grid behind a list in one of Home's own rows, with TMDB's answers made up.
    func testAFailedPageOfAHomeShelfIsAskedForAgain() async {
        var isDown = false, asked: [Int] = []
        let shelf = HomeShelf(id: 0, title: "Shelf", content: .tmdb(TMDBSource(path: "/discover/movie", query: [:], type: "movie")))
        let pager = HomeShelfPager { _, page in
            asked.append(page)
            if isDown { throw URLError(.timedOut) }
            // The second page holds nothing with a poster.
            return page == 2 ? ([], true) : page > 4 ? ([], false) : (self.films((page * 20)..<(page * 20 + 17)), page < 4)
        }
        let pages = GridPages<MetaItem>(), loader: GridPages<MetaItem>.Loader = { try await pager.next(of: shelf, after: $0) }
        isDown = true
        await pages.start("Shelf", loader)
        XCTAssertNotNil(pages.error, "not an empty shelf")
        isDown = false
        await pages.reload("Shelf", loader)
        isDown = true
        await pages.more(loader)
        isDown = false
        for _ in 0..<4 { await pages.more(loader) }
        XCTAssertEqual(pages.items.count, 51)
        XCTAssertEqual(asked, [1, 1, 2, 2, 3, 4, 5])
    }

    // MARK: Asking again

    func testPullingDownAsksAgainAndKeepsTheListMeanwhile() async {
        let pages = GridPages<Title>(), slow = Slow()
        await pages.start("top") { _ in self.titles("old", 0..<20) }
        let pull = Task { await pages.refresh("top") { _ in try await slow.ask() } }
        await slow.isAsked()
        XCTAssertEqual(pages.items, titles("old", 0..<20))
        slow.answer(.success(titles("new", 0..<20)))
        await pull.value
        XCTAssertEqual(pages.items, titles("new", 0..<20))
        await pages.more { skip in self.titles("new", skip..<(skip + 20)) }
        XCTAssertEqual(pages.items.count, 40)
        // Without a connection the list stays.
        await pages.refresh("top") { _ in throw URLError(.notConnectedToInternet) }
        XCTAssertEqual(pages.items.count, 40)
        XCTAssertFalse(pages.isLoading)
    }

    func testAnotherAdultOrLanguageSettingIsAnotherList() async {
        let settings = AppSettings.shared, metadata = MetadataStore.shared
        let adult = settings.hideAdult, language = metadata.language, translates = metadata.translatesTitles
        defer { settings.hideAdult = adult; metadata.language = language; metadata.translatesTitles = translates }
        settings.hideAdult = true; metadata.language = ""; metadata.translatesTitles = true
        let first = gridKey("top")
        XCTAssertEqual(gridKey("top"), first)
        settings.hideAdult = false
        let second = gridKey("top")
        metadata.language = "es"
        XCTAssertEqual(Set([first, second, gridKey("top"), gridKey("new")]).count, 4)
    }
}
