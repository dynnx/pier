@testable import Harbor
import XCTest

/// A setting under the key every app shares and the key older versions of this app listen to.
@MainActor
final class LinkTwinTests: XCTestCase {
    private enum App { case new, old, other }
    @MainActor private final class Device {
        var value: Double, start: Double
        let app: App
        let book = LinkBook()
        init(_ app: App, start: Double = 10) { self.app = app; self.start = start; value = start }
        var isNew = false
        var table: LinkTable {
            func line(_ key: String) -> LinkLine {
                .one(key, start: .number(start), read: { .number(self.value) }, write: { self.value = $0.number ?? self.start })
            }
            let old = line("set|ios|seek"), shared = line("pref|seek")
            if app == .new || isNew { return LinkTable([shared.twin("set|ios|seek"), old]) }
            return LinkTable([app == .old ? old : shared])
        }
    }
    private let start = 1_800_000_000_000.0

    private func meet(_ a: Device, _ b: Device, _ seconds: Double) async throws {
        let now = start + seconds * 1000
        try await LinkSync.exchange(a.book, a.table, now: { now }) { LinkSync.answer(.init(book: b.book, table: b.table), $0, now: now).body }
    }
    private func note(_ device: Device, _ value: Double, _ seconds: Double) {
        device.value = value
        LinkSync.look(device.book, device.table, now: start + seconds * 1000)
    }

    func testAnotherStartingValueIsNoChoice() async throws {
        let phone = Device(.new, start: 10), mac = Device(.other, start: 5)
        for second in [0.0, 10, 20] { try await meet(phone, mac, second) }
        XCTAssertEqual([phone.value, mac.value], [10, 5])
        XCTAssertTrue(phone.book.items.isEmpty)
        // Until somebody chooses.
        note(phone, 30, 30)
        try await meet(phone, mac, 31)
        XCTAssertEqual(mac.value, 30)
    }

    func testOldAndNewVersionsHearEachOther() async throws {
        let phone = Device(.new), old = Device(.old), mac = Device(.other)
        for device in [old, mac] { try await meet(phone, device, 0) }
        note(old, 15, 10)
        try await meet(phone, old, 11)
        try await meet(phone, mac, 12)
        XCTAssertEqual([phone.value, mac.value], [15, 15])
        note(mac, 20, 20)
        try await meet(phone, mac, 21)
        try await meet(phone, old, 22)
        XCTAssertEqual([phone.value, old.value], [20, 20])
    }

    /// Both keys arrive at once, each with its own value.
    func testTheNewerOfTheTwoCounts() {
        for (shared, old) in [(100.0, 200.0), (200, 100)] {
            for before in [10.0, 5] {
                let phone = Device(.new)
                LinkSync.look(phone.book, phone.table, now: 1)
                if before != 10 { phone.value = before; LinkSync.look(phone.book, phone.table, now: 50) }
                LinkSync.merge(phone.book, phone.table, ["pref|seek": LinkItem(at: shared, v: .number(7)), "set|ios|seek": LinkItem(at: old, v: .number(5))], now: 1000)
                LinkSync.look(phone.book, phone.table, now: 2000)
                let wanted = shared > old ? 7.0 : 5
                XCTAssertEqual(phone.value, wanted)
                for key in ["pref|seek", "set|ios|seek"] { XCTAssertEqual(phone.book.items[key], LinkItem(at: 200, v: .number(wanted)), key) }
            }
        }
    }

    /// A value that came in late must not beat a choice made elsewhere in between.
    func testPassingAValueOnDoesNotMakeItNewer() async throws {
        let phone = Device(.new), old = Device(.old), mac = Device(.other)
        for device in [old, mac] { try await meet(phone, device, 0) }
        note(old, 15, 10)
        note(mac, 20, 20)
        try await meet(phone, old, 30)
        try await meet(phone, mac, 40)
        try await meet(phone, old, 50)
        XCTAssertEqual([phone.value, old.value, mac.value], [20, 20, 20])
    }

    func testNothingGoesBackAndForth() async throws {
        let phone = Device(.new), pad = Device(.new)
        try await meet(phone, pad, 0)
        note(phone, 30, 10)
        for second in stride(from: 11.0, to: 20, by: 1) { try await meet(phone, pad, second) }
        XCTAssertEqual([phone.value, pad.value], [30, 30])
        XCTAssertEqual(phone.book.items["pref|seek"]?.at, start + 10_000)
        XCTAssertEqual(pad.book.items, phone.book.items)
    }

    /// The choice was made before this version came, and another app has one of its own from later or earlier.
    func testAnUpdateKeepsTheTimeOfTheOldChoice() async throws {
        for (mine, theirs, wanted) in [(10.0, 20.0, 40.0), (20, 10, 30)] {
            let phone = Device(.old), mac = Device(.other)
            try await meet(phone, mac, 0)
            note(phone, 30, mine)
            note(mac, 40, theirs)
            // What the old version couldn't place went along in its book.
            try await meet(phone, mac, 25)
            phone.isNew = true
            for second in [30.0, 31, 32] { try await meet(phone, mac, second) }
            XCTAssertEqual([phone.value, mac.value], [wanted, wanted])
        }
    }
}
