import XCTest
@testable import Harbor

/// "Skip filler episodes", the part both apps share.
final class SkipFillerTests: XCTestCase {
    private let show = "kitsu:\(Int.random(in: 80_000_000...89_000_000))"
    private func id(_ n: Int) -> String { "\(show):\(n)" }

    func testMarksAreKeptUntilTheListSaysOtherwise() {
        XCTAssertFalse(SkipFiller.isFiller(id(2)), "not known is not filler")
        XCTAssertTrue(SkipFiller.learn((1...5).map(id), filler: [id(2), id(3)]))
        XCTAssertFalse(SkipFiller.learn((1...5).map(id), filler: [id(2), id(3)]))
        XCTAssertEqual((1...5).filter { SkipFiller.isFiller(id($0)) }, [2, 3])
        SkipFiller.learn((1...5).map(id), filler: [id(3)])
        XCTAssertEqual((1...5).filter { SkipFiller.isFiller(id($0)) }, [3])
        SkipFiller.learn((1...5).map(id), filler: [])
    }
    func testTheNumberToGoOnWith() {
        XCTAssertEqual(SkipFiller.number(from: 4, last: 12) { _ in false }, 4)
        XCTAssertEqual(SkipFiller.number(from: 4, last: 12) { (4...6).contains($0) }, 7)
        XCTAssertEqual(SkipFiller.number(from: 11, last: 12) { $0 >= 11 }, 11, "only filler left: nothing to go on with")
        XCTAssertEqual(SkipFiller.number(from: 11, last: nil) { (11...12).contains($0) }, 13)
    }
    func testAJumpOverNothingButFiller() {
        let ids = (1...6).map(id)
        SkipFiller.learn(ids, filler: [id(4), id(5)])
        XCTAssertTrue(SkipFiller.isJump(from: id(3), to: id(6), in: ids))
        XCTAssertTrue(SkipFiller.isJump(from: id(4), to: id(6), in: ids), "the guest is in filler, the host went on")
        XCTAssertFalse(SkipFiller.isJump(from: id(2), to: id(6), in: ids), "3 is the story")
        XCTAssertFalse(SkipFiller.isJump(from: id(2), to: id(3), in: ids), "the plain next one")
        XCTAssertFalse(SkipFiller.isJump(from: id(6), to: id(3), in: ids))
        SkipFiller.learn(ids, filler: [])
        XCTAssertFalse(SkipFiller.isJump(from: id(3), to: id(6), in: ids))
    }
}
