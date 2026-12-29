@testable import Harbor
import XCTest

final class SportsFrontPageTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_766_340_000)
    private var calendar: Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "UTC")!; return c }

    private func game(_ id: String, _ state: SportsGameState, hours: Double? = 0, league: String = "NFL", away: String = "Falcons", timeSet: Bool = true) -> SportsGame {
        var game = SportsGame(id: id, league: league, state: state, detail: "", home: SportsSide(id: "2", name: "Browns"), away: SportsSide(id: "1", name: away))
        game.start = hours.map { now.addingTimeInterval($0 * 3600) }
        game.timeSet = timeSet
        return game
    }

    func testTheStripPutsYourTeamsFirst() {
        let games = [game("over-mine", .post, hours: -2), game("live-other", .live), game("next-mine", .pre, hours: 1), game("live-mine", .live, hours: 0),
                     game("next-other", .pre, hours: 1), game("live-mine", .live), game("tomorrow-mine", .pre, hours: 40), game("no-time-mine", .pre, hours: nil), game("card-mine", .live, away: "")]
        XCTAssertEqual(SportsScoreStrip.games(games, follows: { $0.id.hasSuffix("mine") }, now: now, calendar: calendar).map(\.id), ["live-mine", "live-other", "next-mine", "over-mine"])
        XCTAssertTrue(SportsScoreStrip.games([game("next-other", .pre)], follows: { _ in false }, now: now, calendar: calendar).isEmpty)
        XCTAssertEqual(SportsScoreStrip.games((0..<60).map { game("\($0)", .live) }, follows: { _ in false }, now: now, calendar: calendar).count, 24)
    }

    func testTheDayInOrder() {
        let day = SportsDayTimeline([game("late", .pre, hours: 5), game("soon", .pre, hours: 1), game("soon2", .pre, hours: 1), game("live", .live), game("first", .post, hours: -8),
                                     game("last", .post, hours: -2), game("open", .pre, hours: 0, timeSet: false), game("none", .pre, hours: nil), game("soon", .pre, hours: 1)], now: now)
        XCTAssertEqual(day.later.map(\.id), ["soon", "soon2", "late"])
        XCTAssertEqual(day.earlier.map(\.id), ["last", "first"])
        XCTAssertEqual(day.anytime.map(\.id), ["open", "none"])
    }

    func testALongListKeepsYourTeams() {
        XCTAssertEqual(SportsDayTimeline.short(Array(1...8), limit: 6) { _ in false }, Array(1...8))
        XCTAssertEqual(SportsDayTimeline.short(Array(1...20), limit: 6) { $0 == 15 }, [1, 2, 3, 4, 5, 6, 15])
    }
}
