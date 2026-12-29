import XCTest
@testable import Harbor

final class BookPlaceTests: XCTestCase {
    private let monday = Date(timeIntervalSince1970: 1_780_000_000)
    private var tuesday: Date { monday.addingTimeInterval(86_400) }
    private var wednesday: Date { monday.addingTimeInterval(2 * 86_400) }
    private func place(_ part: Int, _ fraction: Double = 0, _ date: Date) -> BookPlace { BookPlace(part: part, href: nil, fraction: fraction, updatedAt: date) }

    func testOpeningABookDoesNotDateItsPlaceNow() {
        var here = BookPlaces(part: 3, fraction: 0.2, kept: place(3, 0.2, monday))
        here.move(part: 3, fraction: 0.2, now: wednesday)
        XCTAssertEqual(here.date, monday)
        here.move(part: 3, fraction: 0.4, now: wednesday)
        XCTAssertEqual(here.date, wednesday)
    }

    func testAnOlderPlaceIsNotSentOverANewerOne() {
        // Opened without an answer at Monday's place, while Tuesday's is on the server.
        var here = BookPlaces(part: 3, fraction: 0.2, kept: place(3, 0.2, monday))
        here.move(part: 3, fraction: 0.2, now: wednesday)
        XCTAssertFalse(here.isNews(over: place(9, 0.5, tuesday), at: 9))
        // Looking around a little changes nothing; reading past it does.
        here.move(part: 3, fraction: 0.3, now: wednesday)
        XCTAssertFalse(here.isNews(over: place(9, 0.5, tuesday), at: 9))
        here.move(part: 9, fraction: 0.6, now: wednesday)
        XCTAssertTrue(here.isNews(over: place(9, 0.5, tuesday), at: 9))
    }

    func testABookOpenedForTheFirstTimeSaysNothingYet() {
        var here = BookPlaces()
        here.move(part: 0, fraction: 0, now: wednesday)
        XCTAssertFalse(here.isNews(over: nil, at: nil))
        XCTAssertFalse(here.isNews(over: place(9, 0, tuesday), at: 9))
        XCTAssertTrue(BookPlaces.isNewer(place(9, 0, tuesday), than: place(0, 0, here.date)))
        here.move(part: 0, fraction: 0.1, now: wednesday)
        XCTAssertTrue(here.isNews(over: nil, at: nil))
    }

    func testWhatWasReadOfflineIsStillSent() {
        XCTAssertTrue(BookPlaces(part: 9, fraction: 0.5, kept: place(9, 0.5, tuesday)).isNews(over: place(3, 0, monday), at: 3))
        XCTAssertTrue(BookPlaces(part: 9, fraction: 0.5, kept: place(9, 0.5, tuesday)).isNews(over: nil, at: nil))
    }

    func testAPlaceTakenFromTheServerMovesBothWays() {
        // Going back a chapter on purpose counts, also when the server's clock is ahead.
        var here = BookPlaces(part: 9, fraction: 0, kept: place(9, 0, wednesday))
        XCTAssertFalse(here.isNews(over: place(9, 0, wednesday), at: 9))
        here.move(part: 8, fraction: 0, now: tuesday)
        XCTAssertTrue(here.isNews(over: place(9, 0, wednesday), at: 9))
    }
}
