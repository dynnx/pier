import XCTest
@testable import Harbor

/// Subling's saved language pairs over an update. Only for apps that have them: 1.6.0 build 1060099 as on the user's Apple TV
/// (0e70161c4) and newer, not the public 1.6.0 (b5edb5121), which has the same build number.
/// Old app: `testPairsWrite` in the same run as and before Chat6UpdateTVTests/testWrite. New app: `testPairsRead`.
@MainActor
final class Chat6PairsTVTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private let japanese = SublingPreset(target: "ja", native: "en"), spanish = SublingPreset(target: "es", native: "de")

    override func setUp() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["CHAT6_UPDATE"] == "1", "only for the update from an older version")
    }

    func testPairsWrite() async throws {
        XCTAssertEqual(settings[.sublingPresets], [], "this app must be freshly installed")
        SublingPresetsScreen.use(japanese, settings)
        SublingPresetsScreen.use(spanish, settings)
        try await Task.sleep(for: .seconds(2))
        XCTAssertEqual(settings[.sublingPresets].suffix(2), [japanese, spanish])
        XCTAssertEqual([settings[.sublingTarget], settings[.sublingNative]], ["es", "de"])
        print("UPDATE pairs written: \(settings[.sublingPresets].map { $0.target + "|" + $0.native })")
    }

    func testPairsRead() {
        print("UPDATE pairs read: \(settings[.sublingPresets].map { $0.target + "|" + $0.native }), in use \(settings[.sublingTarget])|\(settings[.sublingNative])")
        XCTAssertEqual(settings.activeProfile.name, "Grown-up")
        XCTAssertEqual(settings[.sublingPresets].suffix(2), [japanese, spanish])
        XCTAssertEqual([settings[.sublingTarget], settings[.sublingNative]], ["es", "de"])
    }
}
