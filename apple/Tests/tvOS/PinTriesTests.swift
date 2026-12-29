import XCTest
@testable import Harbor

/// Wrong PINs wait, in the same steps as in the other Pier apps.
@MainActor
final class PinTriesTests: XCTestCase {
    private let start = PinTries.Moment(boot: "a", up: 500_000)
    private func later(_ seconds: TimeInterval, boot: String = "a") -> PinTries.Moment { .init(boot: boot, up: start.up + seconds) }
    override func setUp() async throws { UserDefaults.standard.removeObject(forKey: PinTries.key) }
    override func tearDown() async throws { UserDefaults.standard.removeObject(forKey: PinTries.key) }

    func testTheWaitGrows() {
        var now = start, passed = 0.0
        for _ in 1...4 { XCTAssertFalse(PinTries.match("1111", ["2468"], now: now)); XCTAssertEqual(PinTries.wait(["2468"], now: now), 0) }
        for wait in [30.0, 60, 120, 300, 900, 900] {
            XCTAssertFalse(PinTries.match("1111", ["2468"], now: now))
            XCTAssertEqual(PinTries.wait(["2468"], now: now), wait)
            XCTAssertFalse(PinTries.match("2468", ["2468"], now: later(passed + wait - 1)), "nothing is right during a wait")
            passed += wait; now = later(passed)
            XCTAssertEqual(PinTries.wait(["2468"], now: now), 0)
        }
        XCTAssertTrue(PinTries.match("2468", ["2468"], now: now))
        XCTAssertFalse(PinTries.match("1111", ["2468"], now: now))
        XCTAssertEqual(PinTries.wait(["2468"], now: now), 0, "the right PIN starts the count again")
    }

    func testOnlyARealDayForgetsTheTries() {
        for _ in 1...5 { _ = PinTries.match("1111", ["2468"], now: start) }
        XCTAssertFalse(PinTries.match("1111", ["2468"], now: later(86_000)))
        XCTAssertEqual(PinTries.wait(["2468"], now: later(86_000)), 60, "not a day yet: the sixth")
        XCTAssertFalse(PinTries.match("1111", ["2468"], now: later(86_000 + 86_500)))
        XCTAssertEqual(PinTries.wait(["2468"], now: later(86_000 + 86_500)), 0, "a day: the first again")
    }

    /// Restarting the Apple TV: only what has passed since is certain, so the wait begins again and nothing is forgotten.
    func testRestartingTheAppleTVShortensNothing() {
        for _ in 1...5 { _ = PinTries.match("1111", ["2468"], now: start) }
        func on(_ boot: String, _ up: TimeInterval) -> PinTries.Moment { .init(boot: boot, up: up) }
        XCTAssertEqual(PinTries.wait(["2468"], now: on("b", 10)), 20)
        XCTAssertFalse(PinTries.match("2468", ["2468"], now: on("b", 29)))
        XCTAssertEqual(PinTries.wait(["2468"], now: on("b", 30)), 0)
        XCTAssertEqual(PinTries.wait(["2468"], now: on("b", start.up + 1)), 0, "and does not come back")
        XCTAssertFalse(PinTries.match("1111", ["2468"], now: on("c", 40)))
        XCTAssertEqual(PinTries.wait(["2468"], now: on("c", 40)), 60, "still counted on")
    }

    /// The real time source: it goes on by itself and isn't the clock on the wall. What is saved holds no date that a clock could pass.
    func testTheWaitDoesNotReadTheClock() async throws {
        let one = PinTries.Moment.now
        XCTAssertFalse(one.boot.isEmpty, "this system tells which start it is")
        XCTAssertLessThan(one.up, Date().timeIntervalSince1970 / 2)
        try await Task.sleep(for: .milliseconds(300))
        let two = PinTries.Moment.now
        XCTAssertEqual(two.boot, one.boot); XCTAssertEqual(two.since(one), 0.3, accuracy: 0.25)
        for _ in 1...5 { _ = PinTries.match("1111", ["2468"]) }
        // As a new start of the app finds it: from what was written, with nothing kept in memory.
        UserDefaults.standard.synchronize()
        let kept = try XCTUnwrap(UserDefaults.standard.persistentDomain(forName: Bundle.main.bundleIdentifier ?? "")?[PinTries.key] as? Data)
        UserDefaults.standard.removeObject(forKey: PinTries.key)
        XCTAssertEqual(PinTries.wait(["2468"]), 0)
        UserDefaults.standard.set(kept, forKey: PinTries.key)
        XCTAssertGreaterThan(PinTries.wait(["2468"]), 28)
    }

    func testEachPINHasItsOwnTries() {
        for _ in 1...5 { _ = PinTries.match("1111", ["2468"], now: start) }
        XCTAssertEqual(PinTries.wait(["2468", "1357"], now: start), 0)
        XCTAssertFalse(PinTries.match("2468", ["2468", "1357"], now: start))
        XCTAssertTrue(PinTries.match("1357", ["2468", "1357"], now: start))
        XCTAssertEqual(PinTries.message(30), "Too many wrong PINs. Try again in 0:30.")
        XCTAssertEqual(PinTries.message(899.2), "Too many wrong PINs. Try again in 15:00.")
    }

    /// With profiles as the app saves them: a child can't go on guessing on the next pad, and its own PIN doesn't clear the count.
    func testEveryPadThatAsksForAGrownUpSharesTheTries() throws {
        let settings = AppSettings.shared, before = settings.activeProfileID, pins = settings.profiles.map { ($0.id, $0.pin) }
        func give(_ id: String, _ pin: String) {
            guard var one = settings.profiles.first(where: { $0.id == id }) else { return }
            one.pin = pin; settings.updateProfile(one)
        }
        for (id, _) in pins { give(id, "") }
        let adult = settings.addProfile(name: "Adult").id, open = settings.addProfile(name: "No PIN").id, child = settings.addProfile(name: "Child", isKid: true).id
        defer {
            settings.switchProfile(to: before)
            for id in [adult, open, child] { settings.deleteProfile(id: id) }
            for (id, pin) in pins { give(id, pin) }
        }
        give(adult, "2468"); give(child, "3333")
        settings.switchProfile(to: child)
        let leaving = ProfilePickerView.pins(toOpen: try XCTUnwrap(settings.profiles.first { $0.id == open }))
        for _ in 1...5 { XCTAssertFalse(PinTries.match("0000", leaving)) }
        for pad in [SettingsLock.parentPINs, ParentalGate.parentPINs, SettingsLock.grownUpPINs, ProfilePickerEditorTarget.new.pins()] {
            XCTAssertGreaterThan(PinTries.wait(pad), 25)
            XCTAssertFalse(PinTries.match("2468", pad), "also not with the right one")
        }
        XCTAssertTrue(PinTries.match("3333", ["3333"]), "the child's own profile still opens")
        XCTAssertGreaterThan(PinTries.wait(leaving), 25)
        let backup = String(decoding: try HarborBackup.current(code: nil).encoded(), as: UTF8.self)
        XCTAssertFalse(backup.contains(PinTries.key), "the count stays on this Apple TV")
    }
}
