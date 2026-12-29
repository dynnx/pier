@testable import Harbor
import XCTest

/// The examples every Pier app runs, from tools/parity/examples.
final class SportsCloseGameTests: XCTestCase {
    func testEachSportHasItsOwnIdeaOfLateAndClose() throws {
        let file = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../tools/parity/examples/close-game.json").standardizedFileURL
        let rows = try XCTUnwrap(try XCTUnwrap(LinkValue(data: Data(contentsOf: file)))["cases"]?.array)
        XCTAssertGreaterThan(rows.count, 20)
        for row in rows {
            func text(_ key: String) -> String { row[key]?.string ?? "" }
            XCTAssertEqual(SportsCloseGame.isClose(live: row["state"] == nil, detail: text("detail"), home: text("home"), away: text("away"), league: text("league"), group: text("group")),
                           row["close"]?.bool, "\(text("league")) \(text("detail")) \(text("away"))-\(text("home"))")
        }
    }

    private func game(_ id: String, home: String = "20") -> SportsGame {
        SportsGame(id: id, league: "NFL", state: .live, detail: "1:00 - 4th", home: SportsSide(id: "2", name: "Browns", score: home), away: SportsSide(id: "1", name: "Falcons", score: "20"))
    }

    func testAGameIsToldOnce() {
        let games = [game("1"), game("1"), game("2"), game("3", home: "40")]
        XCTAssertEqual(SportsCloseGame.due(games, told: ["NFL:2": 1], follows: { _ in true }).map(\.id), ["1"])
        XCTAssertTrue(SportsCloseGame.due(games, told: [:], follows: { _ in false }).isEmpty)
    }

    func testHiddenScoresStayHidden() {
        XCTAssertEqual(SportsCloseGame.words(game("1"), hidden: false).title, "Tied late")
        for score in ["20", "21"] {
            let words = SportsCloseGame.words(game("1", home: score), hidden: true)
            XCTAssertEqual(words.title, "Close game")
            XCTAssertEqual(words.body, "Falcons · Browns")
        }
    }
}
