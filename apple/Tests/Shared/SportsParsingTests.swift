import XCTest
@testable import Harbor

/// The ESPN parsing both apps share (Shared/Sports).
final class SportsParsingTests: XCTestCase {
    private func json(_ text: String) throws -> SportsJSON { try SportsJSON(data: Data(text.utf8)) }

    func testNumbersPrintWithoutNeedlessDecimals() {
        XCTAssertEqual(SportsJSON.format(3), "3")
        XCTAssertEqual(SportsJSON.format(2.5), "2.5")
    }

    func testPublishedScorePrefersDisplayValue() throws {
        XCTAssertEqual(SportsESPNParser.publishedScore(try json(#""21""#)), "21")
        XCTAssertEqual(SportsESPNParser.publishedScore(try json("14")), "14")
        XCTAssertEqual(SportsESPNParser.publishedScore(try json(#"{"displayValue":"7","value":6}"#)), "7")
        XCTAssertEqual(SportsESPNParser.publishedScore(try json(#"{"value":6}"#)), "6")
        XCTAssertEqual(SportsESPNParser.publishedScore(try json("null")), "")
    }

    func testPeriodsKeepOrderAndCricketScores() throws {
        let side = try json(#"{"linescores":[{"value":1},{"displayValue":"0","period":2},{"score":"205/8 (20 ov)"},{"value":null},"x"]}"#)
        let periods = SportsESPNParser.periods(side)
        XCTAssertEqual(periods.map(\.value), ["1", "0", "205/8 (20 ov)"])
        XCTAssertEqual(periods.map(\.period), [1, 2, 3])
    }

    func testYearsCrossNewYear() throws {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        func day(_ y: Int, _ m: Int, _ d: Int) throws -> Date { try XCTUnwrap(utc.date(from: DateComponents(year: y, month: m, day: d))) }
        XCTAssertEqual(SportsDates.years(try day(2026, 12, 22), try day(2027, 1, 12), calendar: utc), ["2026", "2027"])
        XCTAssertEqual(SportsDates.years(try day(2026, 12, 31), try day(2027, 1, 1), calendar: utc), ["2026", "2027"])
        XCTAssertEqual(SportsDates.years(try day(2027, 1, 1), try day(2027, 1, 21), calendar: utc), ["2027"])
    }

    func testMissingKeysReadAsEmpty() throws {
        let value = try json(#"{"a":{"b":[1,2]}}"#)
        XCTAssertFalse(value["nope"]["deeper"].exists)
        XCTAssertEqual(value["a"]["b"].array.count, 2)
        XCTAssertFalse(value["a"]["b"][5].exists)
    }
}

/// Phone <-> TV link rules both apps share (Shared/Remote/LinkSync.swift).
@MainActor
final class LinkSyncRuleTests: XCTestCase {
    func testKeyFamiliesMatchByPrefix() {
        XCTAssertTrue(LinkSync.starts("watch|tt0111161", ["watch|"]))
        XCTAssertTrue(LinkSync.starts("watch|", ["watch|"]))
        XCTAssertFalse(LinkSync.starts("watchlist|tt1", ["watch|"]))
        XCTAssertTrue(LinkSync.starts("pref|exact", ["pref|exact"]))
        XCTAssertFalse(LinkSync.starts("pref|exactly", ["pref|exact"]))
    }

    func testLimits() {
        XCTAssertEqual(LinkSync.bodyMax, 512 * 1024)
        XCTAssertEqual(LinkSync.maxItems, 2000)
    }
}
