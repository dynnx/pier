import XCTest
@testable import Harbor

/// What is left of a title is written the same on every page.
@MainActor
final class TimeLeftTests: XCTestCase {
    func testOneWayOfWritingIt() {
        XCTAssertEqual(TimeLeft.text(minutes: 45), "45m left"); XCTAssertEqual(TimeLeft.text(minutes: 60), "1h left"); XCTAssertEqual(TimeLeft.text(minutes: 70), "1h 10m left")
        XCTAssertNil(TimeLeft.text(seconds: 20)); XCTAssertNil(TimeLeft.text(seconds: .nan)); XCTAssertNil(TimeLeft.text(seconds: -5))
    }
    func testEveryPageSaysTheSame() {
        for (minutes, words) in [(45.0, "45m left"), (60, "1h left"), (70, "1h 10m left"), (69.6, "1h 10m left")] {
            let film = ContinueWatchingEntry(item: MediaItem(id: "tt99990001", type: .movie, title: "Made-up"), progress: 0.2, position: 600, duration: 600 + minutes * 60)
            XCTAssertEqual(HomeResume.timeLeft(for: film), words); XCTAssertEqual(HomeWords.left(film), words)
            XCTAssertEqual(film.browseTimeLeft, words); XCTAssertEqual(film.browseSubtitle, words)
            XCTAssertEqual(DetailFormat.remaining(position: 600, duration: film.duration), words)
        }
        XCTAssertEqual(DetailFormat.remaining(position: 100, duration: 110), "1m left")
    }
}
