import XCTest
@testable import Harbor

/// The feeds count in western years, whatever calendar the phone is set to.
final class SportsCalendarTests: XCTestCase {
    private func phone(_ identifier: Calendar.Identifier) -> Calendar {
        var calendar = Calendar(identifier: identifier)
        calendar.timeZone = TimeZone(identifier: "Asia/Bangkok")!
        return calendar
    }
    private func at(_ year: Int, _ month: Int, _ day: Int, _ hour: Int = 12) -> Date {
        phone(.gregorian).date(from: DateComponents(year: year, month: month, day: day, hour: hour))!
    }

    func testTheDayAskedForIsTheWesternOne() {
        for calendar in [Calendar.Identifier.buddhist, .japanese, .gregorian].map(phone) {
            XCTAssertEqual(SportsDates.stamp(at(2026, 12, 22), calendar: calendar), "20261222")
            XCTAssertEqual(SportsDates.monthStamp(at(2026, 12, 22), calendar: calendar), "202612")
        }
    }

    func testTheYearsAskedForAreTheWesternOnes() {
        XCTAssertEqual(SportsDates.years(at(2026, 12, 22), at(2027, 1, 12), calendar: phone(.buddhist)), ["2026", "2027"])
    }

    func testWinterSportsKeepTheirDates() throws {
        let race = try XCTUnwrap(SportsSkating.events.first { $0.start.year == 2027 })
        for calendar in [Calendar.Identifier.buddhist, .japanese, .gregorian].map(phone) {
            XCTAssertEqual(phone(.gregorian).component(.year, from: race.startDate(calendar)), 2027)
            XCTAssertEqual(phone(.gregorian).component(.year, from: race.endDate(calendar)), 2027)
        }
    }

    /// The day still turns where the viewer is, not in London.
    func testTheDayTurnsAtTheViewersMidnight() {
        XCTAssertEqual(SportsDates.stamp(at(2026, 12, 23, 1), calendar: phone(.buddhist)), "20261223")
    }
}
