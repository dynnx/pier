import XCTest

@MainActor
final class PinLengthTests: XCTestCase {
    /// The keychain outlives a reinstall and the length, among the app's settings, doesn't. Taken for four digits, a longer PIN
    /// was sent off after the fourth, wrong every time.
    func testALongPinCanBeTypedAfterAReinstall() {
        UserDefaults.standard.removeObject(forKey: "parental.pinLength")
        ParentalKeychain.value = ParentalStore.record(for: "246810")
        let store = ParentalStore.shared
        XCTAssertTrue(store.hasPin)
        XCTAssertNil(store.pinLength, "nothing is sent off by itself until the length is known")
        XCTAssertFalse(store.unlock(pin: "2468"))
        XCTAssertTrue(store.unlock(pin: "246810"))
        XCTAssertEqual(store.pinLength, 6)
        XCTAssertEqual(UserDefaults.standard.integer(forKey: "parental.pinLength"), 6)
        store.removePin()
    }
}
