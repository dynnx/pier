@testable import Harbor
import XCTest

/// Deleted and installed again: the Keychain still has the sealed book, the app has nothing.
@MainActor
final class LinkReinstallTests: XCTestCase {
    func testTheAppInstalledAgainTakesNoPlaylistOffElsewhere() throws {
        var held: [String: LinkValue] = ["live.list|a": .string("made up")]
        let table = LinkTable([LinkLine(key: "live.list|", read: { held }, write: { _ in }, load: { held[$0] })])
        let before = LinkBook(), now = 1_800_000_000_000.0
        LinkSync.look(before, table, now: now)
        let old = String(decoding: try XCTUnwrap(before.takeChanges()), as: UTF8.self)
        var kept: String? = old
        held = [:]
        let fresh = LinkBook.sealed(kept, besideOther: false, now: now + 1000) { kept = nil }
        LinkSync.look(fresh, table, now: now + 1000)
        XCTAssertNil(fresh.items["live.list|a"])
        // Closed before the passphrase was typed in: only the other book was written by then.
        let next = LinkBook.sealed(kept, besideOther: true, now: now + 2000) { XCTFail("Nothing to take away") }
        LinkSync.look(next, table, now: now + 2000)
        XCTAssertNil(next.items["live.list|a"])
        // The person took it off in the app that is still there: that is told.
        let same = LinkBook.sealed(old, besideOther: true, now: now + 1000) { XCTFail("This one counts") }
        LinkSync.look(same, table, now: now + 1000)
        XCTAssertEqual(same.items["live.list|a"]?.v.isNull, true)
    }
}
