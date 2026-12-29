import XCTest
@testable import Harbor

/// An Apple TV set to the Buddhist or Japanese calendar still asks for this year's films and games.
final class WesternYearTests: XCTestCase {
    func testOtherCalendarsCountInWesternYears() {
        let day = Date(timeIntervalSince1970: 1_798_027_200)   // 2026-12-23 12:00 UTC
        for id in [Calendar.Identifier.gregorian, .buddhist, .japanese] {
            var calendar = Calendar(identifier: id)
            calendar.timeZone = TimeZone(identifier: "UTC")!
            XCTAssertEqual(BrowseSeed.daily(day, calendar: calendar), 20_261_223, "\(id)")
            XCTAssertEqual(BrowseSeed.dayOfYear(day, calendar: calendar), 357, "\(id)")
            XCTAssertEqual(SportsBoardStore.years(from: day, to: day.addingTimeInterval(14 * 86400), calendar: calendar), ["2026", "2027"], "\(id)")
        }
    }
}
