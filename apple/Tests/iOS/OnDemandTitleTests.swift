import XCTest
@testable import Harbor

/// On demand tells titles apart in every script, not only in Latin letters.
final class OnDemandTitleTests: XCTestCase {
    private func films(_ names: [String]) -> [String] {
        LiveVodBuilder.movies(names.enumerated().map { ["stream_id": $0.offset + 1, "name": $0.element] }, categories: [:], playlistID: "p").map(\.title)
    }

    func testFilmsOfAnyScriptStay() {
        let names = ["الرسالة", "عمر المختار", "Титаник", "Брат", "Брат 2", "Ελλάδα", "שלום", "英雄", "千と千尋の神隠し", "기생충", "दिल", "दल", "…"]
        XCTAssertEqual(Set(films(names)), Set(names))
    }

    func testTheSameFilmStillCountsOnce() {
        XCTAssertEqual(films(["Титаник", "титаник", "The Matrix", "the  matrix"]).count, 2)
    }

    func testShowsInAListStayApart() {
        let list = """
        #EXTM3U
        #EXTINF:-1 group-title="Series",باب الحارة S01E01
        http://example.com/series/u/p/1.mkv
        #EXTINF:-1 group-title="Series",باب الحارة S01E02
        http://example.com/series/u/p/2.mkv
        #EXTINF:-1 group-title="Series",الهيبة S01E01
        http://example.com/series/u/p/3.mkv
        """
        let entries = M3UParser.parse(Data(list.utf8), playlistID: "p").channels
        let shows = LiveVodBuilder.library(fromEntries: entries, playlistID: "p").series
        XCTAssertEqual(shows.map(\.episodes.count).sorted(), [1, 2])
        XCTAssertEqual(Set(shows.map(\.id)).count, 2)
    }

    /// Part of a show's id, so what was made before must stay the same.
    func testLatinTitlesKeepTheirKey() {
        XCTAssertEqual(LiveVodTitle.slug("Breaking Bad"), "breaking-bad")
        XCTAssertEqual(LiveVodTitle.slug("Amélie & Co."), "am-lie-co")
        XCTAssertEqual(LiveVodTitle.slug("9-1-1"), "9-1-1")
        for mark in ["ᴴᴰ", "ᵁᴴᴰ", "ᴿᴬᵂ", "ⓗⓓ", "𝗛𝗗"] { XCTAssertEqual(LiveVodTitle.slug("Breaking Bad \(mark)"), "breaking-bad", mark) }
        XCTAssertEqual(LiveVodTitle.slug("Ɱoon Ꜳ"), "oon")
    }

    func testAQualityMarkMakesNoSecondTitle() {
        XCTAssertEqual(films(["The Matrix", "The Matrix ᵁᴴᴰ", "Титаник", "Титаник ᴴᴰ"]).count, 2)
        XCTAssertEqual(films(["𝗗𝗨𝗡𝗘 2", "𝗦𝗔𝗪 2"]).count, 2, "titles written in such letters stay apart")
    }
}
