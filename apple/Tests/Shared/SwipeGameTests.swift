@testable import Harbor
import XCTest

final class SwipeGameTests: XCTestCase {
    private func card(_ id: String, _ name: String, type: String = "movie", year: String? = "2020", poster: Bool = true) -> SwipeGame.Card {
        .init(id: id, type: type, name: name, year: year, hasPoster: poster)
    }

    func testTheDeck() {
        let cards = [card("a", "One"), card("a", "One again"), card("b", " one "), card("c", "One", year: "1999"), card("d", "One", type: "series"),
                     card("e", "No picture", poster: false), card("f", "Channel", type: "channel"), card("g", "  "), card("h", "Two")]
        XCTAssertEqual(SwipeGame.deck(cards), ["a", "c", "d", "h"])
        XCTAssertEqual(SwipeGame.deck(cards, size: 2), ["a", "c"])
        XCTAssertEqual(SwipeGame.mixed([1, 2, 3], [10]), [1, 10, 2, 3])
        XCTAssertEqual(SwipeGame.mixed([Int](), []), [])
    }

    func testTheFirstTitleBothLikeWins() {
        var game = SwipeGame(ids: ["a", "b", "c"])
        game.vote(.first, "a", like: true)
        game.vote(.first, "b", like: true)
        game.vote(.second, "a", like: false)
        XCTAssertNil(game.match)
        game.vote(.second, "a", like: true)   // the first answer counts
        game.vote(.second, "z", like: true)
        XCTAssertNil(game.match)
        game.vote(.second, "b", like: true)
        XCTAssertEqual(game.match, "b")
        XCTAssertFalse(game.isOver)
        XCTAssertNil(game.next(.first))
        XCTAssertFalse(game.canUndo(.second))
        game.undo(.second)
        XCTAssertEqual(game.match, "b")
    }

    /// Five, then ten each, so the phone changes hands every second round only.
    func testTurns() {
        var game = SwipeGame(ids: (1...12).map(String.init)), turns: [SwipeGame.Person] = []
        while !game.isOver, let id = game.next(game.turn) {
            turns.append(game.turn)
            game.vote(game.turn, id, like: game.turn == .first)
        }
        XCTAssertEqual(turns.map(\.rawValue), Array(repeating: 0, count: 5) + Array(repeating: 1, count: 10) + Array(repeating: 0, count: 7) + [1, 1])
        XCTAssertTrue(game.isOver)
        XCTAssertNil(game.match)
    }

    func testUndoStaysInTheRound() {
        var game = SwipeGame(ids: (1...12).map(String.init))
        XCTAssertFalse(game.canUndo(.first))
        game.vote(.first, "1", like: true)
        game.vote(.first, "2", like: true)
        game.undo(.first)
        XCTAssertEqual(game.next(.first), "2")
        for id in 2...5 { game.vote(.first, String(id), like: false) }
        XCTAssertFalse(game.canUndo(.first))
        XCTAssertEqual(game.turn, .second)
    }
}
