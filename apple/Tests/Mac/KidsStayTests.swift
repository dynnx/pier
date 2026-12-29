import XCTest

/// What a child starts stays on this phone, where it is counted and where a grown-up's PIN holds.
@MainActor
final class KidsStayTests: XCTestCase {
    private var profiles: ProfileStore { .shared }
    private var remote: TVRemoteCasting { .shared }

    override func setUp() async throws { remote.isOn = true }
    override func tearDown() async throws {
        remote.isOn = false
        profiles.hasGrownUpPin = false
        profiles.active = Profile()
    }
    private func enter(_ kid: KidSettings?, pin: Bool) {
        profiles.active = Profile(kid: kid)
        profiles.hasGrownUpPin = pin
    }

    func testPlayButtonsDoNotGoToTheTVForAChild() {
        enter(nil, pin: true)
        XCTAssertNotNil(remote.tv)
        enter(KidSettings(), pin: true)
        XCTAssertNil(remote.tv)
        XCTAssertFalse(remote.play(LiveChannel()))
        enter(KidSettings(dailyMinutes: 60), pin: false)
        XCTAssertNil(remote.tv)
        enter(KidSettings(), pin: false)
        XCTAssertNotNil(remote.tv, "nothing is locked or counted")
    }

    func testAnotherPierIsNotOfferedToAChild() {
        let player = PlayerViewModel(film: "tt1234567")
        enter(nil, pin: true)
        XCTAssertNotNil(player.castTitle)
        enter(KidSettings(), pin: true)
        XCTAssertNil(player.castTitle)
        enter(KidSettings(dailyMinutes: 60), pin: false)
        XCTAssertNil(player.castTitle)
    }
}
