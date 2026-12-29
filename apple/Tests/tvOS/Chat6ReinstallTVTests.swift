import Security
import XCTest
@testable import Harbor

/// The app deleted and installed again, through the books RemoteSync really saves and reads back. The key is made up.
@MainActor
final class Chat6ReinstallTVTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var before = "", made = "", held = ""
    private var bookName: String { "harbor.p.\(made).link.book" }
    private let key = "key|rpdb"

    override func setUp() async throws {
        before = settings.activeProfileID
        // Without a Keychain the sealed book is never kept, and two of these would pass for the wrong reason.
        let probe = [kSecClass: kSecClassGenericPassword, kSecAttrService: "chat6.probe", kSecAttrAccount: "probe"] as [CFString: Any]
        SecItemDelete(probe as CFDictionary)
        let status = SecItemAdd(probe.merging([kSecValueData: Data("x".utf8)]) { $1 } as CFDictionary, nil)
        SecItemDelete(probe as CFDictionary)
        try XCTSkipIf(status != errSecSuccess, "This build has no Keychain (\(status))")
        RemoteSync.shared.install()
        made = settings.addProfile(name: "Test reinstall").id
        settings.switchProfile(to: made)
        held = settings[.rpdbKey]
    }
    override func tearDown() async throws {
        guard !made.isEmpty else { return }
        settings[.rpdbKey] = held
        settings.switchProfile(to: before)
        settings.deleteProfile(id: made)
        UserDefaults.standard.removeObject(forKey: bookName)
    }
    /// As after a restart: what was only in memory is gone.
    private func restart() {
        settings.switchProfile(to: before)
        settings.switchProfile(to: made)
    }
    private func sealedAfterLook() -> LinkItem? {
        _ = RemoteSync.shared.openForCloud()
        let item = RemoteSync.shared.openSealedForCloud().book.items[key]
        RemoteSync.shared.closeForCloud()
        return item
    }
    private func shareAKey() {
        settings[.rpdbKey] = "made-up-key"
        XCTAssertEqual(sealedAfterLook()?.v.isNull, false)
        // The open book waits for the library's file (BUG 800).
        LibraryStore.shared.saveNow()
        XCTAssertNotNil(UserDefaults.standard.data(forKey: bookName), "without this book the sealed one is ignored at every start")
        settings[.rpdbKey] = ""
    }

    func testInstalledAgainAKeyIsNotToldAsTakenOff() {
        shareAKey()
        UserDefaults.standard.removeObject(forKey: bookName)
        restart()
        XCTAssertNil(sealedAfterLook())
    }
    /// Installed again, only the choices are saved at first, then a restart: the old sealed book must not come back beside them.
    func testTheOldSealedBookDoesNotComeBackLater() {
        shareAKey()
        UserDefaults.standard.removeObject(forKey: bookName)
        restart()
        _ = RemoteSync.shared.openForCloud()
        RemoteSync.shared.closeForCloud()
        XCTAssertNotNil(UserDefaults.standard.data(forKey: bookName))
        restart()
        XCTAssertNil(sealedAfterLook())
    }
    func testTakenOffByHandIsStillToldAfterARestart() {
        shareAKey()
        restart()
        XCTAssertEqual(sealedAfterLook()?.v.isNull, true)
    }
    /// Stopped after the sealed book was written and before the open one: an older open book lies beside a newer sealed one (BUG 800).
    func testStoppedBeforeTheOpenBookWasWritten() {
        let old = "harbor.chat6.old"
        shareAKey(); settings[.rpdbKey] = "made-up-key"; _ = sealedAfterLook(); LibraryStore.shared.saveNow()
        UserDefaults.standard.set(UserDefaults.standard.data(forKey: bookName), forKey: old); defer { UserDefaults.standard.removeObject(forKey: old) }
        for (value, isGone) in [("another-made-up-key", false), ("", true)] {
            settings[.rpdbKey] = value
            let told = sealedAfterLook(); XCTAssertEqual(told?.v.isNull, isGone)
            LibraryStore.shared.saveNow(); UserDefaults.standard.set(UserDefaults.standard.data(forKey: old), forKey: bookName)
            restart()
            XCTAssertEqual(sealedAfterLook(), told, "neither its value nor its time changes")
        }
    }
}
