import XCTest
@testable import Harbor

/// BUG 253 and 516, by the separate tester: the open profile is deleted by the sync while something plays, and what a restore,
/// a restart and a grown-up's PIN for Add-ons do then. The profiles go through the app's own save, sync door and backup.
@MainActor
final class Chat6WhoIsWatchingTVTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var before = "", mine: [String] = []

    override func setUp() async throws { before = settings.activeProfileID; SettingsLock.shared.lock() }
    override func tearDown() async throws {
        PlayerPresenter.shared.dismiss()
        SettingsLock.shared.lock()
        settings.switchProfile(to: before)
        for id in mine { settings.deleteProfile(id: id) }
    }
    private func add(_ name: String, kid: Bool = false, _ pin: String = "") -> String {
        var one = settings.addProfile(name: name, isKid: kid)
        one.pin = pin; settings.updateProfile(one); mine.append(one.id)
        return one.id
    }

    /// Nothing the child had open may stay over "Who's watching?", and its place may not go to the profile that stands in.
    func testWhatPlaysClosesWhenItsProfileIsDeletedElsewhere() async throws {
        _ = add("Adult", "2468")
        let child = add("Child", kid: true)
        settings.switchProfile(to: child)
        let request = PlaybackRequest(url: URL(fileURLWithPath: "/nowhere/chat6.mp4"), title: "Chat6")
        PlayerPresenter.shared.play(request)
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertNotNil(PlayerPresenter.shared.current)
        TVCloudHome.shared.remove(child)
        XCTAssertEqual(settings.openProfileGone, .child)
        for _ in 1...20 where PlayerPresenter.shared.current != nil { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertNil(PlayerPresenter.shared.current, "it still plays over \"Who's watching?\"")
    }

    /// Someone else's deleted profile stops nobody.
    func testWhatPlaysGoesOnWhenAnotherProfileIsDeleted() async throws {
        let adult = add("Adult", "2468"), other = add("Other", kid: true)
        settings.switchProfile(to: adult)
        PlayerPresenter.shared.play(PlaybackRequest(url: URL(fileURLWithPath: "/nowhere/chat6.mp4"), title: "Chat6"))
        TVCloudHome.shared.remove(other)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertNil(settings.openProfileGone); XCTAssertNotNil(PlayerPresenter.shared.current)
    }

    func testARestoreAndARestartKeepTheQuestionAndTheChild() throws {
        let adult = add("Adult", "2468"), child = add("Child", kid: true)
        settings.switchProfile(to: child)
        let file = try HarborBackup.current(code: nil).encoded()
        TVCloudHome.shared.remove(child)
        XCTAssertTrue(settings.isChildWatching)
        try HarborBackup.decode(file).apply()
        XCTAssertEqual(settings.openProfileGone, .child, "after a restore")
        XCTAssertTrue(settings.isChildWatching)
        XCTAssertEqual(AppSettings().openProfileGone, .child, "after a restart")
        XCTAssertEqual(settings.profiles.first { $0.id == adult }?.pin, "2468")
        settings.switchProfile(to: adult)
        XCTAssertNil(settings.openProfileGone); XCTAssertFalse(settings.isChildWatching)
        // A backup made now carries no question to another day.
        try HarborBackup.decode(try HarborBackup.current(code: nil).encoded()).apply()
        XCTAssertNil(settings.openProfileGone)
    }

    /// Only says what happens: whether one PIN should open both until the profile changes is a question for the builder.
    func testHowLongAGrownUpsPINLasts() {
        _ = add("Adult", "2468")
        let child = add("Child", kid: true)
        settings.switchProfile(to: child)
        XCTAssertTrue(SettingsLock.shared.isLocked)
        SettingsLock.shared.unlock()
        print("CHAT6 after a PIN for Add-ons, Settings locked:", SettingsLock.shared.isLocked)
        settings.switchProfile(to: child)
        print("CHAT6 after choosing the child again, Settings locked:", SettingsLock.shared.isLocked)
    }
}
