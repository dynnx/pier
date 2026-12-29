import XCTest
@testable import Harbor

/// Separate tester. BUG 554: a real backup and restore, and a start with the time used up.
@MainActor
final class Chat6KidsTimeTVTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private let defaults = UserDefaults.standard
    private var before = "", child = "", wasPast = false
    private var clock: KidsClock { .shared }

    override func setUp() async throws {
        wasPast = AppGates.isPastGates
        AppGates.isPastGates = true
        before = settings.activeProfileID
        child = settings.addProfile(name: "Child", isKid: true).id
        settings.switchProfile(to: child)
        try await Task.sleep(for: .milliseconds(200))
        settings[.kidsDailyMinutes] = 30
        clock.pause()
        clock.tick(0)
    }
    override func tearDown() async throws {
        PlayerPresenter.shared.dismiss()
        MangaReaderWindow.shared.close()
        settings.switchProfile(to: before)
        settings.deleteProfile(id: child)
        clock.tick(0)
        AppGates.isPastGates = wasPast
        clock.start()
    }
    private var kept: Data? { defaults.data(forKey: KidsClock.key(child)) }

    func testARestoreGivesNoNewDayAndKeepsTheLimitSetHere() throws {
        clock.tick(20 * 60)
        let early = try HarborBackup.current(code: "K7QM-2XRD-9HTV").encoded()
        clock.tick(10 * 60)
        XCTAssertTrue(KidsClock.isClosed)
        let count = kept
        XCTAssertNotNil(count)
        XCTAssertNil(String(data: early, encoding: .utf8)?.range(of: KidsClock.keptName))
        try HarborBackup.decode(early).apply()
        clock.tick(0)
        XCTAssertEqual(kept, count)
        XCTAssertTrue(KidsClock.isClosed, "the same day, and it is used up")
        // Made with more time than there is now.
        settings[.kidsDailyMinutes] = 180
        let generous = try HarborBackup.current(code: nil).encoded()
        settings[.kidsDailyMinutes] = 30
        try HarborBackup.decode(generous).apply()
        clock.tick(0)
        XCTAssertEqual(settings[.kidsDailyMinutes], 30, "a restore only adds")
        XCTAssertTrue(KidsClock.isClosed)
        // From before there was a limit.
        var file = try XCTUnwrap(JSONSerialization.jsonObject(with: generous) as? [String: Any])
        var values = try XCTUnwrap(file["values"] as? [String: Any])
        XCTAssertNotNil(values.removeValue(forKey: "harbor.p.\(child).kids.dailyMinutes"))
        file["values"] = values
        try HarborBackup.decode(JSONSerialization.data(withJSONObject: file)).apply()
        clock.tick(0)
        XCTAssertEqual(settings[.kidsDailyMinutes], 30)
        XCTAssertTrue(KidsClock.isClosed)
    }

    /// The child's profile is gone and comes back with the file: the limit comes along.
    func testAChildThatComesBackHasTheLimit() throws {
        let file = try HarborBackup.current(code: nil).encoded()
        settings.switchProfile(to: before)
        settings.deleteProfile(id: child)
        try HarborBackup.decode(file).apply()
        settings.switchProfile(to: child)
        XCTAssertTrue(settings.activeProfile.isKid)
        XCTAssertEqual(settings[.kidsDailyMinutes], 30)
        clock.tick(30 * 60)
        XCTAssertTrue(KidsClock.isClosed)
    }

    func testAStartWithTheTimeUsedUpShowsThePageAndOnlyPastTheGates() {
        clock.tick(30 * 60)
        AppGates.isPastGates = false
        let fresh = KidsClock(tv: CastStore.shared)
        fresh.tick(0)
        XCTAssertTrue(fresh.isUp, "read from what is kept")
        XCTAssertFalse(KidsTimePage.shared.isShown, "not over Who's watching")
        AppGates.isPastGates = true
        XCTAssertTrue(KidsTimePage.shared.isShown)
    }
}
