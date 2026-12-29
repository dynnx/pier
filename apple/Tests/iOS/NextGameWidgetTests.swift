import XCTest
@testable import Harbor

/// Where the Next game widget looks for a team's coming game.
final class NextGameWidgetTests: XCTestCase {
    private func team(_ path: String) -> SportsWidgetTeam { SportsWidgetTeam(id: "359", path: path, league: "", name: "", abbr: "", logo: "") }

    func testSoccerAsksForItsFixtures() {
        XCTAssertEqual(team("soccer/eng.1").comingURL?.absoluteString,
                       "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/teams/359/schedule?fixture=true")
        XCTAssertEqual(team("soccer/eng.1").playedURL?.query, nil)
        XCTAssertNotNil(team("soccer/eng.1").playedURL)
    }

    func testOtherSportsAskOnce() {
        XCTAssertEqual(team("football/nfl").comingURL?.absoluteString, "https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/359/schedule")
        XCTAssertNil(team("football/nfl").playedURL)
    }

    /// Then the widget keeps the game it had. Soccer's played matches alone don't say what is coming.
    func testAnErrorForTheComingGamesIsNoEmptyList() async {
        for path in ["football/nfl", "soccer/eng.1"] {
            let refused = StubProtocol.session { $0.url == self.team(path).comingURL ? .json(503, #"{"events":[{"id":"1"}]}"#) : .json(200, #"{"events":[{"id":"2"}]}"#) }
            let none = await SportsWidgetSchedule.load(team(path), refused)
            XCTAssertNil(none, path)
        }
        let soccer = team("soccer/eng.1")
        let half = StubProtocol.session { $0.url == soccer.comingURL ? .json(200, #"{"events":[{"id":"1"}]}"#) : .json(503, "") }
        let coming = await SportsWidgetSchedule.load(soccer, half)
        XCTAssertEqual(coming?.compactMap { $0["id"] as? String }, ["1"], "the coming ones are enough")
    }
}
