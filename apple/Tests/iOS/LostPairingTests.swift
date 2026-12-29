@testable import Harbor
import XCTest

/// A screen that no longer knows this phone leaves the list, and that is said once with the right name (BUG 658).
@MainActor
final class LostPairingTests: XCTestCase {
    private var store: TVRemoteStore { .shared }
    private func screen(_ id: String, _ kind: String?) -> TVRemoteTarget {
        TVRemoteTarget(id: "test-\(id)", name: "My \(id)", host: "127.0.0.1", port: 9, token: id, kind: kind)
    }
    private func clear() {
        for id in ["mac", "tv"] { store.forget("test-\(id)") }
        store.errorMessage = nil; store.pairingNotice = nil
    }

    func testTheMessageNamesTheRightDevice() {
        XCTAssertTrue(screen("tv", nil).lostPairing.contains("with the TV any"))
        XCTAssertTrue(screen("tv", "googletv").lostPairing.contains("with the TV any"))
        XCTAssertTrue(screen("mac", "mac").lostPairing.contains("with My mac any"))
        XCTAssertTrue(screen("mac", "browser").lostPairing.contains("with My mac any"))
    }

    func testNoOtherMessageCallsAComputerATV() {
        let mac = screen("mac", "mac").place, tv = screen("tv", nil).place
        for error in [TVRemoteError.unreachable, .notPaired, .wrongCode, .codeExpired, .nothingPlaying, .server(500)] {
            XCTAssertTrue(error.plainWords(on: mac).contains("My mac"), "\(error)")
            XCTAssertFalse(error.plainWords(on: mac).contains("TV"), "\(error)")
            XCTAssertTrue(error.plainWords(on: tv).lowercased().contains("the tv"), "\(error)")
        }
        XCTAssertEqual(TVRemoteError.unreachable.words(tv), "The TV isn't answering. Open Pier on it and check both are on the same Wi-Fi.")
    }

    func testANarrowButtonSaysTheComputer() {
        XCTAssertEqual(screen("mac", "mac").shortPlace, "the computer")
        XCTAssertEqual(screen("mac", "browser").shortPlace, "the computer")
        XCTAssertEqual(screen("tv", nil).shortPlace, "the TV")
        XCTAssertEqual(screen("tv", "googletv").shortPlace, "the TV")
    }

    func testAScreenThatIsNotSelectedLeavesWithAWord() {
        clear(); defer { clear() }
        let mac = screen("mac", "mac"), tv = screen("tv", nil)
        store.adopt(mac); store.adopt(tv)
        store.forgetRejected(mac)
        XCTAssertFalse(store.targets.contains { $0.id == mac.id })
        XCTAssertEqual(store.target?.id, tv.id, "the remote stays where it was")
        XCTAssertEqual(store.pairingNotice, mac.lostPairing)
        XCTAssertNil(store.errorMessage)
        store.pairingNotice = nil
        store.forgetRejected(mac)
        XCTAssertNil(store.pairingNotice, "only once")
    }
}
