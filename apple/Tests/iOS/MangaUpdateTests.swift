import XCTest
@testable import Harbor

final class MangaUpdateTests: XCTestCase {
    @MainActor func testTheLanguageAListIsMeasuredIn() {
        func chapter(_ n: Int, _ language: String) -> MangaChapter { MangaChapter(id: "\(n)", chapter: "\(n)", pages: 1, language: language) }
        XCTAssertEqual(MangaUpdates.language(of: [chapter(1, "fr"), chapter(2, "fr")]), "fr")
        XCTAssertEqual(MangaUpdates.language(of: [chapter(1, "fr"), chapter(2, "en")]), "", "a source that mixes them never starts over")
        XCTAssertEqual(MangaUpdates.language(of: []), "")
    }

    @MainActor func testAChapterThatComesWithOtherLanguagesIsStillAnnounced() {
        let updates = MangaUpdates(), pier = MangaSummary(id: "pier-test~1", title: "The Quiet Pier")
        func list(_ n: ClosedRange<Int>, _ language: String) -> [MangaChapter] { n.map { MangaChapter(id: "pier-test~\(language)\($0)", chapter: "\($0)", pages: 1, language: language) } }
        func news(_ c: [MangaChapter]) -> [String]? { updates.took(pier, c)?.chapters.compactMap(\.chapter) }
        XCTAssertNil(news(list(1...50, "fr")))
        XCTAssertEqual(news(list(1...51, "fr") + list(1...200, "en")), ["51"], "and not the other language's old ones")
        XCTAssertEqual(news(list(1...51, "fr") + list(1...201, "en")), ["201"])
        XCTAssertEqual(updates.found(pier.id).compactMap(\.chapter), ["51", "201"], "and the list has none of the old ones either (BUG 622)")
        // French alone again: it ends sooner, so it is measured anew.
        XCTAssertNil(news(list(1...51, "fr")))
        XCTAssertEqual(news(list(1...52, "fr")), ["52"])
        XCTAssertNil(news(list(1...210, "en")), "another language starts over")
        XCTAssertEqual(news(list(1...211, "en")), ["211"])
    }
}
