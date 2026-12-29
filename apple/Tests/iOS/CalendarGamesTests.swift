import XCTest
@testable import Harbor

@MainActor
final class CalendarGamesTests: XCTestCase {
    private let day = Date(timeIntervalSince1970: 1_797_000_000)

    private func game(_ id: String, _ state: SportsGameState = .pre, start: Date?) -> SportsGame {
        SportsGame(id: id, league: "NFL", state: state, detail: "",
                   home: SportsSide(id: "1", name: "Harbor Gulls", score: state == .pre ? "" : "24"),
                   away: SportsSide(id: "2", name: "Pine Foxes", score: state == .pre ? "" : "17"), start: start)
    }

    func testOneEntryAGameInsideTheDays() {
        let found = CalendarGames.entries([game("a", start: day), game("a", start: day), game("b", start: day.addingTimeInterval(-90_000)), game("c", start: nil)],
                                          from: day.addingTimeInterval(-3600), until: day.addingTimeInterval(3600))
        XCTAssertEqual(found.map(\.game?.id), ["a"])
        XCTAssertEqual(found.first?.show.name, "Harbor Gulls vs Pine Foxes")
        XCTAssertEqual(found.first?.media, .games)
    }

    func testAHiddenScoreIsNotTold() {
        XCTAssertNil(CalendarGames.result(game("a", start: day), showsScore: true))
        XCTAssertEqual(CalendarGames.result(game("a", .post, start: day), showsScore: true), "Final, 24 - 17")
        XCTAssertEqual(CalendarGames.result(game("a", .post, start: day), showsScore: false), "Final")
        XCTAssertEqual(CalendarGames.result(game("a", .live, start: day), showsScore: false), "Live")
        var off = game("a", .post, start: day)
        off.detail = "Postponed"
        XCTAssertEqual(CalendarGames.result(off, showsScore: true), "Postponed")
        // As the feed gives it, with the score it stood at.
        for (name, word) in [("STATUS_ABANDONED", "Abandoned"), ("STATUS_CANCELED", "Off"), ("STATUS_FINAL", "Final/OT")] {
            func side(_ id: String, _ place: String) -> [String: Any] { ["id": id, "homeAway": place, "score": "1", "team": ["id": id, "displayName": "Team " + id]] }
            let event: [String: Any] = ["id": "7", "date": "2026-10-09T23:00Z", "competitions": [["id": "7", "status": ["type": ["name": name, "state": "post", "shortDetail": word]],
                                                                                                   "competitors": [side("1", "home"), side("2", "away")]] as [String: Any]]]
            let game = SportsTeamParser.schedule(SportsJSON(["events": [event]]), league: SportsLeagueCatalog.league(tag: "NFL")!)[0]
            XCTAssertEqual(CalendarGames.result(game, showsScore: true), name == "STATUS_FINAL" ? "Final, 1 - 1" : word)
            XCTAssertEqual(CalendarGames.result(game, showsScore: false), name == "STATUS_FINAL" ? "Final" : word)
        }
    }
}
