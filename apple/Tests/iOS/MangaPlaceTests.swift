import XCTest
@testable import Harbor

final class MangaPlaceTests: XCTestCase {
    private func chapter(_ n: Int = 1, pages: Int = 40, read: Bool = false, page: Int? = nil) -> MangaChapter {
        MangaChapter(id: "s~1~\(n)", chapter: "\(n)", pages: pages, language: "", serverRead: read, serverPage: page)
    }

    func testTheFurtherPlaceOnTheServerWins() {
        XCTAssertEqual(MangaPlaces.page(here: 4, in: chapter(page: 29), of: 40), 29)
        XCTAssertEqual(MangaPlaces.page(here: 29, in: chapter(page: 4), of: 40), 29)
        XCTAssertEqual(MangaPlaces.page(here: nil, in: chapter(page: 12), of: 40), 12)
        XCTAssertEqual(MangaPlaces.page(here: 7, in: chapter(), of: 40), 7)
    }

    func testAChapterFinishedOnTheServerOpensAtItsEnd() {
        XCTAssertEqual(MangaPlaces.page(here: 4, in: chapter(read: true), of: 40), 39)
        // Suwayomi says "read" with a page.
        XCTAssertEqual(MangaPlaces.page(here: 4, in: chapter(read: true, page: 39), of: 40), 39)
        // Read again there: the page counts, not the mark.
        XCTAssertEqual(MangaPlaces.page(here: 4, in: chapter(read: true, page: 10), of: 40), 10)
        XCTAssertEqual(MangaPlaces.page(here: 9, in: chapter(read: true, page: 0), of: 40), 9)
    }

    func testAFinishedChapterThatIsOpenedAgainStartsAtTheFront() {
        XCTAssertEqual(MangaPlaces.page(here: nil, in: chapter(read: true), of: 40), 0)
        XCTAssertEqual(MangaPlaces.page(here: nil, in: chapter(read: true, page: 39), of: 40), 0)
    }

    func testGoingOnPassesWhatTheServerFinished() {
        let list = [chapter(1, read: true), chapter(2, read: true), chapter(3, read: true), chapter(4)]
        XCTAssertTrue(MangaPlaces.isFinished(list[0], after: 4, of: 40))
        XCTAssertEqual(MangaPlaces.next(after: 0, in: list), 3)
        XCTAssertEqual(MangaPlaces.next(after: 2, in: Array(list.prefix(3))), 2)
    }

    func testAnotherChapterLanguageGoesOnAtTheSameNumber() {
        func list(_ numbers: [String]) -> [MangaChapter] { numbers.map { MangaChapter(id: "fr\($0)", chapter: $0, pages: 40, language: "fr") } }
        func saved(_ number: String?, done: Bool = false) -> MangaProgressEntry {
            MangaProgressEntry(id: "m", title: "Pier", chapterId: "en50", chapterNumber: number, chapterLabel: "", page: 13, totalPages: 40, updatedAt: 1, completed: done)
        }
        func spot(_ e: MangaProgressEntry, _ c: [MangaChapter]) -> [Int]? { MangaPlaces.chapter(of: e, in: c).map { [$0.index, $0.isSame ? 1 : 0] } }
        let full = list(["1", "49", "50.0", "51"])
        XCTAssertEqual(spot(saved("50"), full), [2, 1])
        XCTAssertEqual(spot(saved("50"), list(["1", "49", "52"])), [2, 0])
        XCTAssertEqual(spot(saved("50"), list(["1", "30"])), [1, 0])
        XCTAssertNil(spot(saved(nil), full))
        XCTAssertEqual(MangaPlaces.page(of: saved("50"), in: full[2], among: full), 12)
        XCTAssertNil(MangaPlaces.page(of: saved("50"), in: full[1], among: full))
        XCTAssertNil(MangaPlaces.page(of: saved("50", done: true), in: full[2], among: full))
        // The chapter itself is here too: its double is another one.
        let both = full + [MangaChapter(id: "en50", chapter: "50", pages: 40, language: "en")]
        XCTAssertNil(MangaPlaces.page(of: saved("50"), in: full[2], among: both))
        XCTAssertEqual(MangaPlaces.page(of: saved("50"), in: both[4], among: both), 12)
    }

    func testTheSecondPageOfThePairItOpenedAtIsNoTurnedPage() {
        // Two pages side by side, opened at the fifth: the sixth is in front as well.
        var turns = MangaPlaces.Turns(start: 4)
        XCTAssertFalse(turns.tells(4, done: false))
        turns.opened(at: 5)
        XCTAssertFalse(turns.tells(5, done: false))
        XCTAssertTrue(turns.tells(7, done: false))
        // Turned sideways afterwards: what was turned stays turned.
        turns.opened(at: 7)
        XCTAssertTrue(turns.tells(7, done: false))
        var short = MangaPlaces.Turns()
        XCTAssertTrue(short.tells(0, done: true), "a chapter of one page is read once it is open")
    }

    func testALanguageThatEndsSoonerDoesNotTakeTheFurtherPlace() {
        func list(_ n: ClosedRange<Int>) -> [MangaChapter] { n.map { MangaChapter(id: "fr\($0)", chapter: "\($0)", pages: 40, language: "fr") } }
        let saved = MangaProgressEntry(id: "m", title: "Pier", chapterId: "en50", chapterNumber: "50", chapterLabel: "", page: 13, totalPages: 40, updatedAt: 1, completed: false)
        let short = list(28...30)
        XCTAssertTrue(MangaPlaces.standsIn(short[2], for: saved, in: short))
        XCTAssertFalse(MangaPlaces.standsIn(short[0], for: saved, in: short), "one that was picked counts")
        XCTAssertFalse(MangaPlaces.standsIn(short[2], for: nil, in: short))
        let full = list(49...52)
        XCTAssertFalse(MangaPlaces.standsIn(full[1], for: saved, in: full))
        XCTAssertFalse(MangaPlaces.standsIn(full[3], for: saved, in: full))
        let later = list(52...53)
        XCTAssertFalse(MangaPlaces.standsIn(later[0], for: saved, in: later), "the next one up is further")
    }
}
