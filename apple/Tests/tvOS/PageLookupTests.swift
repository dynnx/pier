import XCTest
@testable import Harbor

/// A page that is looked up first opens only while the viewer is still where it was asked from (BUG 251).
@MainActor
final class PageLookupTests: XCTestCase {
    private let lookup = PageLookup()
    private var answers: [CheckedContinuation<String, Never>] = []
    private var opened: [String] = []

    private func press(_ id: String) {
        lookup.start(id, { await withCheckedContinuation { self.answers.append($0) } }) { self.opened.append($0) }
    }
    private func settle() async { for _ in 0..<20 { await Task.yield() } }

    func testASlowAnswerOpensNothingAfterLeaving() async {
        press("a"); await settle()
        XCTAssertEqual(lookup.id, "a")
        lookup.drop()
        answers[0].resume(returning: "page a"); await settle()
        XCTAssertEqual(opened, [])
        press("b"); await settle()
        answers[1].resume(returning: "page b"); await settle()
        XCTAssertEqual(opened, ["page b"], "coming back it works again")
        XCTAssertNil(lookup.id)
    }

    func testASecondPressOpensItOnce() async {
        press("a"); press("a"); await settle()
        XCTAssertEqual(answers.count, 1)
        answers[0].resume(returning: "page a"); await settle()
        XCTAssertEqual(opened, ["page a"])
    }
}

/// A list that could not be read is not an empty list (d192).
@MainActor
final class FailedListTests: XCTestCase {
    private func nothing() async throws -> [MediaItem] { throw URLError(.notConnectedToInternet) }
    private let film = MediaItem(id: "tt9994001", type: .movie, title: "Film")

    func testAFailureSaysSoAndTheNextTryShowsTheTitles() async {
        let first = await LibraryRoomModel.answer(over: .loading, nothing)
        guard case .failed = first else { return XCTFail("\(first)") }
        let second = await LibraryRoomModel.answer(over: first) { [film] in [film] }
        XCTAssertEqual(second.value?.map(\.id), [film.id])
    }

    /// With or without an answer the grey row on Search ends.
    func testSearchDoesNotWaitForEver() async {
        let search = SearchRoomModel()
        XCTAssertTrue(search.isFindingTrending)
        await search.loadIdle()
        XCTAssertFalse(search.isFindingTrending)
    }

    func testWhatWasThereStays() async {
        let kept = await LibraryRoomModel.answer(over: .loaded([film]), nothing)
        XCTAssertEqual(kept.value?.map(\.id), [film.id])
    }

    /// BUG 879: Trakt history and a media server's page keep what they show, like the other lists.
    func testAFailedReloadKeepsHistoryAndTheServersPage() async {
        let model = LibraryRoomModel(), play = LibraryRoomEntry(id: "trakt-history:1", item: film, origin: .traktHistory)
        await model.renew(\.traktHistory) { [play] }
        await model.renew(\.traktHistory) { throw URLError(.notConnectedToInternet) }
        XCTAssertEqual(model.traktHistory.value?.map(\.id), [play.id])
        let shelf = Loadable.loaded(LibraryServerShelf(libraries: [], recent: [], resume: []))
        XCTAssertNotNil(LibraryRoomModel.failed(over: shelf, URLError(.timedOut)).value)
        guard case .failed = LibraryRoomModel.failed(over: Loadable<LibraryServerShelf>.loading, URLError(.timedOut)) else { return XCTFail("says nothing") }
    }
    func testAnAnswerAfterTheProfileWasSwitchedIsNotShown() async {
        let model = LibraryRoomModel()
        await model.renew(\.traktWatchlist) { [film] in model.reset(); return [film] }
        XCTAssertNil(model.traktWatchlist.value)
        await model.renew(\.traktWatchlist) { [film] in [film] }
        await model.renew(\.traktWatchlist) { model.reset(); throw URLError(.timedOut) }
        XCTAssertNil(model.traktWatchlist.value)
    }
}

/// A season whose answer fails says so and is asked again; it is not a season without episodes (BUG 252).
@MainActor
final class FailedSeasonTests: XCTestCase {
    private let show = MediaItem(id: "tmdb:99940252", type: .series, title: "Show", tmdbID: 99940252)
    private var failing: Set<Int> = [2]
    private var asked: [Int] = []

    private func opened() async -> TitleDetailModel {
        let model = TitleDetailModel(item: show) { _, season in await self.answer(season) }
        var detail = TitleDetail(item: show, source: .tmdb)
        detail.seasons = (1...3).map { TitleDetail.Season(number: $0, name: "Season \($0)", overview: nil, poster: nil, episodeCount: 1, airDate: nil) }
        await model.apply(detail)
        return model
    }
    private func answer(_ season: Int) -> MetadataService.SeasonAnswer {
        asked.append(season)
        if failing.contains(season) { return .init(episodes: [], failed: true) }
        return .init(episodes: season == 3 ? [] : [Episode(id: "\(show.id):\(season):1", title: "One", season: season, number: 1)])
    }

    func testAFailedSeasonOffersTryAgain() async {
        let model = await opened()
        await model.selectSeason(2)
        XCTAssertTrue(model.episodesFailed)
        XCTAssertTrue(model.episodes.isEmpty)
        failing = []
        await model.retrySeason()
        XCTAssertFalse(model.episodesFailed)
        XCTAssertEqual(model.episodes.map(\.season), [2])
        XCTAssertEqual(model.allEpisodes.map(\.season), [1, 2], "Play goes on from one to the other")
        let count = asked.count
        await model.selectSeason(2)
        XCTAssertEqual(asked.count, count, "known now")
    }

    func testAnEmptySeasonIsNoFailure() async {
        let model = await opened()
        await model.selectSeason(3)
        XCTAssertFalse(model.episodesFailed)
        XCTAssertTrue(model.episodes.isEmpty)
    }
}

/// "Add to Multiview" keeps the channels of a playlist that isn't shown now (d47).
@MainActor
final class MultiviewPlaceTests: XCTestCase {
    func testAnEmptyTileComesFirst() {
        let listed: (String) -> Bool = { $0.hasPrefix("b") }
        XCTAssertEqual(LiveMultiviewLineup.place(in: ["a1", "b1", "", ""], isListed: listed), 2)
        XCTAssertEqual(LiveMultiviewLineup.place(in: ["b1", "a1", "b2", "b3"], isListed: listed), 1)
        XCTAssertEqual(LiveMultiviewLineup.place(in: ["b1", "b2", "b3", "b4"], isListed: listed), 3)
    }
}

/// Turning back lands on the last page of the chapter before; until a page is turned that chapter is not read (d185).
@MainActor
final class MangaLandingTests: XCTestCase {
    func testAnotherLayoutAfterLandingDoesNotMakeItRead() {
        let store = MangaLibraryStore.shared, manga = MangaSummary(id: "made-up:185", title: "Made-up")
        let chapter = MangaChapter(id: "c185", number: "4", title: nil, pages: 3, language: "en", group: nil, published: nil)
        let model = MangaReaderModel(session: MangaReaderSession(manga: manga, chapters: [chapter], chapterID: chapter.id)), gap = model.hasGap
        defer { model.close(); model.hasGap = gap; store.removeFromHistory(manga.id) }
        let pages = (1...3).map { MangaPageRef(url: URL(string: "http://127.0.0.1:9/\($0).jpg")!) }
        model.begin(pages, landing: .last, chapter: chapter)
        model.hasGap.toggle()
        XCTAssertNil(store.progress(for: manga.id), "only landed on")
        model.begin(pages, landing: .page(2, of: nil), chapter: chapter)
        XCTAssertEqual(store.progress(for: manga.id)?.page, 2, "opened there by hand it counts")
    }
}
