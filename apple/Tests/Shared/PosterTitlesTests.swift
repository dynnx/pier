@testable import Harbor
import XCTest

/// "Hide titles under posters" is one switch for the computers, the iPhone and the Apple TV.
@MainActor
final class PosterTitlesTests: XCTestCase {
    #if os(tvOS)
    private var isHidden: Bool { get { AppSettings.shared[.hidePosterTitles] } set { AppSettings.shared[.hidePosterTitles] = newValue } }
    #else
    private var isHidden: Bool { get { AppSettings.shared.hidePosterTitles } set { AppSettings.shared.hidePosterTitles = newValue } }
    #endif
    private var kept = false
    override func setUp() async throws { kept = isHidden; isHidden = false }
    override func tearDown() async throws { isHidden = kept }

    private var now = 1_800_000_000_000.0
    private func meet(_ a: (LinkBook, LinkTable), _ b: (LinkBook, LinkTable)) async throws {
        now += 10_000
        let at = now
        try await LinkSync.exchange(a.0, a.1, now: { at }) { LinkSync.answer(.init(book: b.0, table: b.1), $0, now: at).body }
    }

    func testTheSwitchGoesBothWays() async throws {
        let line = try XCTUnwrap(CloudSettings.lines.first { $0.key == "set|web|hidePosterTitles" })
        let here = (LinkBook(), LinkTable([line]))
        var hidden = false
        let computer = (LinkBook(), LinkTable([.toggle("set|web|hidePosterTitles", start: false, read: { hidden }, write: { hidden = $0 })]))
        try await meet(here, computer)
        XCTAssertFalse(isHidden, "names are there until somebody hides them"); XCTAssertFalse(hidden)
        now += 10_000; hidden = true; LinkSync.look(computer.0, computer.1, now: now)
        try await meet(here, computer)
        XCTAssertTrue(isHidden)
        now += 10_000; isHidden = false; LinkSync.look(here.0, here.1, now: now)
        try await meet(here, computer)
        XCTAssertFalse(hidden)
    }

    /// An app from before the switch knows nothing of the key: it takes nothing away.
    func testAnOlderAppLeavesItAlone() async throws {
        let line = try XCTUnwrap(CloudSettings.lines.first { $0.key == "set|web|hidePosterTitles" })
        let here = (LinkBook(), LinkTable([line])), old = (LinkBook(), LinkTable([]))
        now += 10_000; isHidden = true; LinkSync.look(here.0, here.1, now: now)
        try await meet(here, old); try await meet(old, here)
        XCTAssertTrue(isHidden)
    }
}
