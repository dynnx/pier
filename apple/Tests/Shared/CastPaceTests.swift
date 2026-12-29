@testable import Harbor
import XCTest

final class CastPaceTests: XCTestCase {
    func testAPlaceEveryFifteenSecondsAndNeverTheStartOrTheEnd() {
        var pace = CastPace()
        let start = Date(timeIntervalSince1970: 1_797_854_400)
        func at(_ seconds: Double, _ position: Double, of length: Double = 5000, playing: Bool = true) -> Double? {
            pace.next(position: position, duration: length, isPlaying: playing, now: start.addingTimeInterval(seconds))
        }
        XCTAssertNil(at(0, 0))
        XCTAssertEqual(at(1, 100), 100)
        XCTAssertNil(at(10, 109))
        XCTAssertNil(at(17, 116, playing: false))
        XCTAssertEqual(at(18, 116), 116)
        XCTAssertNil(at(60, 5000), "the whole length")
        XCTAssertNil(at(61, .nan))
        XCTAssertEqual(at(62, 160, of: 0), 160, "a receiver that doesn't know the length")
    }
}
