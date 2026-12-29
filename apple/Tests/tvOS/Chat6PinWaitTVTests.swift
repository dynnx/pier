import SwiftUI
import XCTest
@testable import Harbor

/// BUG 548, by the separate tester: guessing as fast as the wait allows, the app's own save and restore, damaged data, and the two
/// pads on screen. The same file for the new app (0100f0a2b) and the 1.5.1 line (69b5bb2ed).
@MainActor
final class Chat6PinWaitTVTests: XCTestCase {
    private let defaults = UserDefaults.standard
    override func setUp() async throws { defaults.removeObject(forKey: PinTries.key) }
    override func tearDown() async throws { defaults.removeObject(forKey: PinTries.key) }

    /// Tries that are looked at in a day by someone who never stops, starting the Apple TV again after each one or never.
    private func triesInADay(startingAgain: Bool) -> Int {
        var boot = 0, up: TimeInterval = 90_000, passed: TimeInterval = 0, looked = 0
        while passed < 86_400 {
            let now = PinTries.Moment(boot: "\(boot)", up: up)
            let wait = PinTries.wait(["2468"], now: now)
            if wait > 0 { up += wait; passed += wait; continue }
            XCTAssertFalse(PinTries.match("0000", ["2468"], now: now)); looked += 1
            up += 5; passed += 5
            if startingAgain { boot += 1; up = 20; passed += 20 }
        }
        return looked
    }

    func testNobodyTriesAllPINs() {
        let plain = triesInADay(startingAgain: false)
        defaults.removeObject(forKey: PinTries.key)
        let again = triesInADay(startingAgain: true)
        print("CHAT6 tries in a day:", plain, "with a restart after each:", again)
        XCTAssertLessThan(plain, 110); XCTAssertLessThanOrEqual(again, plain + 2)
    }

    func testAWrongPINCountsForEachGrownUpAndARightOneClearsOnlyItsOwn() {
        for _ in 1...4 { XCTAssertFalse(PinTries.match("0000", ["2468", "1357"])) }
        XCTAssertTrue(PinTries.match("1357", ["2468", "1357"]))
        XCTAssertFalse(PinTries.match("0000", ["2468", "1357"]))
        XCTAssertGreaterThan(PinTries.wait(["2468"]), 25, "the fifth for this one")
        XCTAssertEqual(PinTries.wait(["1357"]), 0)
        XCTAssertEqual(PinTries.wait([]), 0)
    }

    func testDamagedDataShutsNobodyOutAndTheCountWorksAgain() {
        for broken in ["", "null", "[]", "5", "{", #"{"x":null}"#, #"{"x":{"wrong":9}}"#] {
            defaults.set(Data(broken.utf8), forKey: PinTries.key)
            XCTAssertEqual(PinTries.wait(["2468"]), 0, broken); XCTAssertTrue(PinTries.match("2468", ["2468"]), broken)
            for _ in 1...5 { XCTAssertFalse(PinTries.match("0000", ["2468"])) }
            XCTAssertGreaterThan(PinTries.wait(["2468"]), 25, broken)
        }
    }

    /// The app's own profiles, backup and restore. The wait outlives them, and so does taking the PIN off and on.
    func testRestoringABackupAndTakingThePINOffAndOnEndNoWait() throws {
        let settings = AppSettings.shared, before = settings.activeProfileID
        // A grown-up this simulator already had, with a PIN of its own, has no wait and would hide this one's.
        let others = settings.profiles.filter { !$0.pin.isEmpty }
        for one in others { var open = one; open.pin = ""; settings.updateProfile(open) }
        defer { for one in others { settings.updateProfile(one) } }
        let adult = settings.addProfile(name: "Adult").id, child = settings.addProfile(name: "Child", isKid: true).id
        defer { settings.switchProfile(to: before); for id in [adult, child] { settings.deleteProfile(id: id) } }
        func give(_ pin: String) { guard var one = settings.profiles.first(where: { $0.id == adult }) else { return }; one.pin = pin; settings.updateProfile(one) }
        give("2468")
        let file = try HarborBackup.current(code: nil).encoded()
        settings.switchProfile(to: child)
        for _ in 1...5 { XCTAssertFalse(PinTries.match("0000", ["2468"])) }
        let kept = try XCTUnwrap(defaults.data(forKey: PinTries.key))
        XCTAssertFalse(String(decoding: kept, as: UTF8.self).contains("2468"), "the PIN is not spelled out")
        try HarborBackup.decode(file).apply()
        XCTAssertEqual(settings.profiles.first { $0.id == adult }?.pin, "2468"); XCTAssertEqual(settings.profiles.first { $0.id == child }?.isKid, true)
        XCTAssertGreaterThan(PinTries.wait(ParentalGate.parentPINs), 20, "after a restore")
        give(""); give("2468")
        XCTAssertGreaterThan(PinTries.wait(["2468"]), 20, "the same PIN again")
        give("8642")
        XCTAssertEqual(PinTries.wait(["8642"]), 0, "a new PIN starts clean")
        XCTAssertTrue(PinTries.match("8642", ["8642"]))
    }

    // MARK: On screen

    /// Five wrong PINs, `ago` seconds ago: what the app wrote itself, with only the time moved.
    private func five(ago: TimeInterval) throws {
        for _ in 1...5 { _ = PinTries.match("0000", ["2468"]) }
        var all = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(defaults.data(forKey: PinTries.key))) as? [String: [String: Any]])
        for (name, one) in all {
            var one = one, at = try XCTUnwrap(one["at"] as? [String: Any])
            at["up"] = try XCTUnwrap(at["up"] as? Double) - ago; one["at"] = at; all[name] = one
        }
        defaults.set(try JSONSerialization.data(withJSONObject: all), forKey: PinTries.key)
    }

    private func focused(in window: UIWindow) -> CGPoint? {
        guard let item = UIFocusSystem.focusSystem(for: window)?.focusedItem else { return nil }
        if let view = item as? UIView { return view.convert(CGPoint(x: view.bounds.midX, y: view.bounds.midY), to: window) }
        guard let space = item.parentFocusEnvironment?.focusItemContainer?.coordinateSpace else { return nil }
        return space.convert(CGPoint(x: item.frame.midX, y: item.frame.midY), to: window)
    }

    private func picture(_ window: UIWindow, _ name: String) {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        let shot = XCTAttachment(image: image); shot.name = name; shot.lifetime = .keepAlways; add(shot)
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("chat6-\(name).png")
        try? image.pngData()?.write(to: file); print("CHAT6 picture", file.path)
    }

    /// Opened again during a wait: the remote is on Cancel (bottom row), and on a digit once the wait is over.
    private func check(_ name: String, _ pad: some View) async throws {
        try five(ago: 24)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let old = scene.keyWindow, window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: pad.background(Color.black)); window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil; old?.makeKeyAndVisible() }
        try await Task.sleep(for: .seconds(2))
        let during = focused(in: window); picture(window, "\(name)-wait"); let left = PinTries.wait(["2468"])
        XCTAssertGreaterThan(left, 0, "slow run: the wait was over before the picture")
        try await Task.sleep(for: .seconds(left + 1.5))
        let after = focused(in: window); picture(window, "\(name)-after")
        print("CHAT6 focus", name, "during", during as Any, "after", after as Any)
        guard let during, let after else { throw XCTSkip("no focus to read here: only the pictures count") }
        XCTAssertGreaterThan(during.y, window.bounds.height * 0.7, "Cancel is in the last row")
        XCTAssertLessThan(after.y, during.y - 100, "back on a digit")
    }

    func testSettingsPadOnScreen() async throws {
        try await check("settings-pad", SettingsPinPad(title: "Alex", expected: ["2468"], onComplete: { _ in XCTFail("opened by itself") }, onCancel: { XCTFail("closed by itself") }))
    }

    func testKidsPadOnScreen() async throws {
        try await check("kids-pad", PinEntryView(title: "Parent PIN", pin: "2468", onSuccess: { XCTFail("opened by itself") }, onCancel: { XCTFail("closed by itself") }))
    }
}
