import XCTest
@testable import Harbor

/// iOS takes a score off the Lock Screen eight hours after it went up.
final class LockScreenScoreTests: XCTestCase {
    private let kickoff = Date(timeIntervalSince1970: 1_790_000_000)

    func testAScoreAskedForInTheMorningWaitsForTheGame() {
        XCTAssertEqual(SportsLiveActivities.begins(start: kickoff, now: kickoff.addingTimeInterval(-10 * 3600)), kickoff.addingTimeInterval(-3600))
    }

    func testAScoreAskedForNearTheGameGoesUpAtOnce() {
        XCTAssertNil(SportsLiveActivities.begins(start: kickoff, now: kickoff.addingTimeInterval(-2 * 3600)))
        XCTAssertNil(SportsLiveActivities.begins(start: kickoff, now: kickoff.addingTimeInterval(600)))
        XCTAssertNil(SportsLiveActivities.begins(start: nil, now: kickoff))
    }

    /// The feed is asked again while a score waits.
    func testAGameThatMovesOrIsCalledOffTakesItsScoreAlong() {
        let later = kickoff.addingTimeInterval(1800)
        XCTAssertEqual(SportsLiveActivities.wait(for: kickoff, feed: "pre", start: kickoff), .keep)
        XCTAssertEqual(SportsLiveActivities.wait(for: kickoff, feed: "pre", start: nil), .keep)
        XCTAssertEqual(SportsLiveActivities.wait(for: kickoff, feed: "pre", start: later), .anew)
        XCTAssertEqual(SportsLiveActivities.wait(for: kickoff, feed: "in", start: kickoff), .anew, "began early")
        XCTAssertEqual(SportsLiveActivities.wait(for: kickoff, feed: "post", start: kickoff), .drop, "the feed files called off games under over")
    }

    /// Whenever it is asked for, it is still there four hours after the start.
    func testItLastsUntilTheGameIsOver() {
        for hours in 0...24 {
            let asked = kickoff.addingTimeInterval(Double(-hours) * 3600)
            let up = SportsLiveActivities.begins(start: kickoff, now: asked) ?? asked
            XCTAssertGreaterThanOrEqual(up.addingTimeInterval(8 * 3600), kickoff.addingTimeInterval(4 * 3600), "asked \(hours) hours ahead")
        }
    }

    /// The page counts with noon when no hour was published. The feed's midnight made the score "move" at every look.
    func testAGameWithoutAnHourStaysWhereItWaits() async throws {
        URLProtocol.registerClass(MadeUpSummary.self)
        defer { URLProtocol.unregisterClass(MadeUpSummary.self) }
        for (date, said, place) in [("2026-12-27T05:00Z", false, "game"), ("2026-12-27T05:00Z", false, "header"), ("2026-12-27T00:00Z", false, "game"),
                                     ("2026-07-12T04:00Z", false, "game"), ("2026-12-27T05:00Z", nil, "game"), ("2026-12-27T18:00Z", true, "game"),
                                     ("2026-12-27T18:00Z", nil, "game"), ("2026-12-27T00:00Z", nil, "game")] as [(String, Bool?, String)] {
            let mark = said.map { #","timeValid":\#($0)"# } ?? ""
            MadeUpSummary.answer = #"{"header":{"id":"1"\#(place == "header" ? mark : ""),"competitions":[{"date":"\#(date)"\#(place == "game" ? mark : ""),"status":{"type":{"state":"pre"}},"competitors":[]}]}}"#
            let page = SportsDates.start(date, timeValid: try SportsJSON(data: Data((said == false || date.contains("T05:00") ? "false" : "true").utf8))).date
            let fresh = await SportsActivityFeed.state(path: "football/nfl", eventID: "1")
            let feed = try XCTUnwrap(fresh)
            XCTAssertEqual(feed.start, page, "\(date) \(String(describing: said)) \(place)")
            XCTAssertEqual(SportsLiveActivities.wait(for: page, feed: feed.state, start: feed.start), .keep, date)
        }
    }
}

private final class MadeUpSummary: URLProtocol {
    nonisolated(unsafe) static var answer = ""
    override class func canInit(with request: URLRequest) -> Bool { request.url?.path.hasSuffix("/summary") == true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(Self.answer.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
