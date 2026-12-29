import XCTest
@testable import Harbor

/// Planned recordings after a restored backup and before anybody was picked (BUG 237, 240), and the names of an Xtream account (BUG 239).
@MainActor
final class LiveListTests: XCTestCase {
    private var plans: [LivePlannedRecording] = [], gate = false

    override func setUp() async throws {
        plans = AppSettings.shared[.livePlannedRecordings]
        gate = AppGates.isPastGates
    }
    override func tearDown() async throws {
        AppGates.isPastGates = gate
        AppSettings.shared[.livePlannedRecordings] = plans
        LiveRecordingScheduler.shared.reload()
    }
    private func plan(_ title: String, from start: Date) -> LivePlannedRecording {
        let channel = IPTVFavorite(IPTVChannel(id: "pl-1::a::#1", tvgID: nil, name: "A", logo: nil, group: nil, url: "http://127.0.0.1:9/a"))
        return LivePlannedRecording(show: LiveShow(channel: channel, title: title, start: start, end: start + 3600), headers: [:], padBefore: 0, padAfter: 0)
    }

    func testARestoredBackupIsPickedUp() {
        let scheduler = LiveRecordingScheduler.shared, restored = plan("Restored", from: Date() + 5 * 86400)
        AppSettings.shared[.livePlannedRecordings] = [restored]
        scheduler.reload()
        XCTAssertEqual(scheduler.planned, [restored])
    }

    /// One that is long over is only cleared away: it shows that planned recordings are looked at, and nothing is recorded.
    func testPlannedOnesAreLookedAtBeforeAnybodyIsPicked() {
        let scheduler = LiveRecordingScheduler.shared
        AppGates.isPastGates = false
        AppSettings.shared[.livePlannedRecordings] = [plan("Over", from: Date() - 86400)]
        scheduler.reload()
        scheduler.tick()
        XCTAssertEqual(scheduler.planned, [])
    }

    func testShortNamesStayAsTheyAre() {
        for name in ["TSN1", "CNN1", "ESPN", "FOX4NEWS", "RTL2"] { XCTAssertEqual(Xtream.name(["name": name]), name) }
        XCTAssertEqual(Xtream.name(["name": Data("Sky Sports Main Event".utf8).base64EncodedString()]), "Sky Sports Main Event")
        XCTAssertEqual(Xtream.name([:]), "")
        XCTAssertEqual(Xtream.decodeBase64(Data("News".utf8).base64EncodedString()), "News", "guide texts as before")
    }
}
