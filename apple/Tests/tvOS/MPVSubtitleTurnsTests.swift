import XCTest
@testable import Harbor

final class MPVSubtitleTurnsTests: XCTestCase {
    private func ask(_ token: UInt64, _ withHeaders: Bool) -> MPVSubtitleTurns.Request { .init(token: token, args: ["\(token)"], withHeaders: withHeaders) }

    func testTheTwoKindsNeverOpenTogether() {
        var turns = MPVSubtitleTurns()
        XCTAssertTrue(turns.withHeaders)
        XCTAssertEqual(turns.ask(ask(1, false)).map(\.token), [1])
        XCTAssertFalse(turns.withHeaders)
        XCTAssertEqual(turns.ask(ask(2, true)).map(\.token), [])
        XCTAssertEqual(turns.ask(ask(3, false)).map(\.token), [3])
        XCTAssertEqual(turns.finished(1).map(\.token), [])
        XCTAssertFalse(turns.withHeaders)
        XCTAssertEqual(turns.finished(3).map(\.token), [2])
        XCTAssertTrue(turns.withHeaders)
        XCTAssertEqual(turns.finished(2).map(\.token), [])
        XCTAssertTrue(turns.withHeaders)
    }

    func testANewFileStartsClean() {
        var turns = MPVSubtitleTurns()
        _ = turns.ask(ask(1, false))
        _ = turns.ask(ask(2, true))
        XCTAssertEqual(turns.reset().map(\.token), [2])
        XCTAssertTrue(turns.withHeaders)
        XCTAssertEqual(turns.finished(1).map(\.token), [])
        XCTAssertEqual(turns.ask(ask(4, true)).map(\.token), [4])
    }
}
