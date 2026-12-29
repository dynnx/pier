@testable import Harbor
import XCTest

/// "Languages I understand" between the computers (English names), the iPhone (codes, and its older key) and the Apple TV.
@MainActor
final class LanguageSyncTests: XCTestCase {
    private enum App { case computer, phone, oldPhone, tv }
    @MainActor private final class Device {
        let app: App, book = LinkBook()
        var mine: [String]?
        /// What this device speaks, which is what counts until somebody chooses.
        let speaks: String
        init(_ app: App, _ mine: [String]? = nil, speaks: String = "en") { (self.app, self.mine, self.speaks) = (app, mine, speaks) }
        var used: [String] { mine ?? [speaks] }
        var table: LinkTable {
            let names = LinkLine.one("set|web|preferredLanguages", start: .array([.string("English")]),
                                     read: { .array((self.mine ?? ["English"]).map(LinkValue.string)) }, write: { self.mine = $0.array?.compactMap(\.string) })
            let old = LinkLine.one("set|ios|preferredLanguages", start: .array([.string(speaks)]),
                                   read: { .array(self.used.map(LinkValue.string)) }, write: { self.mine = $0.array?.compactMap(\.string) ?? [self.speaks] })
            let shared = MyLanguages.line(read: { self.mine }, write: { self.mine = $0 })
            return switch app {
            case .computer: LinkTable([names])
            case .oldPhone: LinkTable([old])
            case .phone: LinkTable([shared.twin("set|ios|preferredLanguages"), MyLanguages.olderLine(read: { self.mine }, write: { self.mine = $0 })])
            case .tv: LinkTable([shared])
            }
        }
    }
    private var now = 1_800_000_000_000.0
    private func meet(_ a: Device, _ b: Device) async throws {
        now += 10_000
        let at = now
        try await LinkSync.exchange(a.book, a.table, now: { at }) { LinkSync.answer(.init(book: b.book, table: b.table), $0, now: at).body }
    }
    private func pick(_ device: Device, _ mine: [String]) {
        now += 10_000
        device.mine = mine
        LinkSync.look(device.book, device.table, now: now)
    }

    func testEveryAppHearsTheListInItsOwnWords() async throws {
        let mac = Device(.computer), phone = Device(.phone), tv = Device(.tv)
        for one in [phone, tv] { try await meet(mac, one) }
        XCTAssertNil(tv.mine, "nobody chose yet")
        pick(phone, ["de", "en", "pt-br"])
        try await meet(phone, mac)
        try await meet(mac, tv)
        XCTAssertEqual(mac.mine?.prefix(2), ["German", "English"])
        XCTAssertEqual(tv.mine, ["de", "en", "pt-br"])
        pick(mac, ["Korean", "English"])
        try await meet(mac, phone)
        XCTAssertEqual(phone.mine, ["ko", "en"])
        pick(tv, [])
        try await meet(tv, phone)
        try await meet(phone, mac)
        XCTAssertEqual([phone.mine, mac.mine], [[], []], "any language")
    }

    func testAnOlderPhoneStillTakesPart() async throws {
        let mac = Device(.computer), phone = Device(.phone), old = Device(.oldPhone)
        try await meet(phone, old)
        pick(old, ["fr", "en"])
        try await meet(old, phone)
        try await meet(phone, mac)
        XCTAssertEqual(mac.mine, ["French", "English"])
        pick(mac, ["Japanese"])
        try await meet(mac, phone)
        try await meet(phone, old)
        XCTAssertEqual(old.mine, ["ja"])
    }

    /// Updated from 1060409: what was chosen there stays, and reaches the others.
    func testAnUpdateKeepsWhatWasChosen() async throws {
        let before = Device(.oldPhone)
        LinkSync.look(before.book, before.table, now: now)
        pick(before, ["ko", "en"])
        let after = Device(.phone, before.mine)
        after.book.items = before.book.items
        let mac = Device(.computer)
        try await meet(after, mac)
        XCTAssertEqual(after.mine, ["ko", "en"])
        XCTAssertEqual(mac.mine, ["Korean", "English"])
    }

    func testRubbishIsLeftAlone() {
        let tv = Device(.tv, ["de"])
        LinkSync.look(tv.book, tv.table, now: now)
        for bad in [LinkValue.string("German"), .array([.number(3)]), .array(Array(repeating: .string("German"), count: 61))] {
            now += 10_000
            LinkSync.merge(tv.book, tv.table, ["set|web|preferredLanguages": LinkItem(at: now, v: bad)], now: now)
            XCTAssertEqual(tv.mine, ["de"])
        }
    }

    /// Every language in the book, and one that only a newer version knows, comes to each device and back again.
    func testEveryLanguageArrivesAndAnUnknownOneIsKept() async throws {
        for code in LanguageBook.codes.filter({ $0 != "en" }) + ["Quechua of the high valleys", "qu"] {
            let mac = Device(.computer), phone = Device(.phone), tv = Device(.tv), other = Device(.phone)
            for one in [phone, tv, other] { try await meet(mac, one) }
            pick(phone, [code, "en"].reduce(into: []) { if !$0.contains($1) { $0.append($1) } })
            let sent = phone.mine
            try await meet(phone, mac)
            try await meet(mac, tv)
            try await meet(mac, other)
            XCTAssertEqual(tv.mine, sent, code); XCTAssertEqual(other.mine, sent, code)
            XCTAssertEqual(mac.mine?.first, LanguageBook.englishName(code))
            pick(tv, ["fr"] + (sent ?? []).filter { $0 != "fr" })
            try await meet(tv, mac)
            try await meet(mac, phone)
            XCTAssertEqual(phone.mine, tv.mine, code)
        }
    }

    // MARK: The device's own language is never told, and what was chosen by hand wins everywhere

    /// What a device has after the update: the same store and the same book, read by the newer version.
    private func updated(_ old: Device) -> Device {
        let new = Device(.phone, old.mine, speaks: old.speaks)
        (new.book.items, new.book.marks, new.book.lines) = (old.book.items, old.book.marks, old.book.lines)
        return new
    }
    private func told(_ device: Device) -> [String] { device.book.items.keys.filter { $0.hasSuffix("preferredLanguages") }.sorted() }

    func testTheDevicesOwnLanguageIsNeitherKeptNorTold() async throws {
        let mac = Device(.computer), phone = Device(.phone, speaks: "de"), tv = Device(.tv, speaks: "fr"), old = Device(.oldPhone, speaks: "es")
        for _ in 0..<2 { for one in [phone, tv, old] { try await meet(mac, one); try await meet(phone, one) } }
        XCTAssertNil(phone.mine); XCTAssertNil(tv.mine); XCTAssertNil(mac.mine); XCTAssertNil(old.mine)
        XCTAssertEqual(told(phone) + told(tv) + told(mac), [])
        XCTAssertEqual([phone.used, tv.used], [["de"], ["fr"]])
    }
    /// Only the device's own language, but chosen by hand: a choice like any other.
    func testTheDevicesOwnLanguageChosenByHandIsTold() async throws {
        let mac = Device(.computer), phone = Device(.phone, speaks: "de"), tv = Device(.tv, speaks: "fr")
        try await meet(phone, mac)
        pick(phone, ["de"])
        try await meet(phone, mac); try await meet(mac, tv)
        XCTAssertEqual(mac.mine, ["German"]); XCTAssertEqual(tv.mine, ["de"])
    }
    /// The desktop's fault: German taken off by hand, and a German phone that is updated later put it back.
    func testAnUpdateLaterDoesNotBringBackWhatWasTakenOff() async throws {
        for chose in [nil, ["de", "en"]] as [[String]?] {
            let mac = Device(.computer), tv = Device(.tv, speaks: "de"), old = Device(.oldPhone, speaks: "de"), first = Device(.phone, speaks: "de")
            for one in [first, tv, old] { try await meet(mac, one) }
            if let chose { pick(old, chose); try await meet(old, first); try await meet(first, mac); XCTAssertEqual(mac.mine, ["German", "English"]) } else { pick(mac, ["German", "English"]) }
            pick(mac, ["English"])
            // One round where a version that knows only the old key marked its own language as seen.
            LinkSync.quietly([(old.book, old.table)], now: now) { }
            let late = updated(old)
            for _ in 0..<2 { for one in [late, first, tv] { try await meet(late, one === late ? mac : one); try await meet(mac, one) } }
            for one in [late, first, tv] { XCTAssertEqual(one.mine, ["en"]) }
            XCTAssertEqual(mac.mine, ["English"])
        }
    }
    /// The update itself takes nothing away from the others, even when this phone meets one of them first that chose long ago.
    func testAnUpdateWithoutAChoiceTellsNothing() async throws {
        let old = Device(.oldPhone, speaks: "de")
        LinkSync.look(old.book, old.table, now: now)
        LinkSync.quietly([(old.book, old.table)], now: now) { }
        let late = updated(old)
        now += 10_000
        LinkSync.look(late.book, late.table, now: now)
        XCTAssertEqual(told(late), [])
        let tv = Device(.tv, ["ko"])
        try await meet(late, tv)
        XCTAssertEqual([late.mine, tv.mine], [["ko"], ["ko"]])
    }
    /// "Reset all settings" goes back to the device's language here and leaves the others alone.
    func testAResetStaysHere() async throws {
        let phone = Device(.phone, speaks: "de"), tv = Device(.tv, speaks: "de")
        pick(phone, ["fr"]); try await meet(phone, tv)
        now += 10_000; phone.mine = nil
        try await meet(phone, tv); try await meet(tv, phone)
        XCTAssertNil(phone.mine); XCTAssertEqual(tv.mine, ["fr"])
        pick(tv, ["ko"]); try await meet(tv, phone)
        XCTAssertEqual(phone.mine, ["ko"])
    }
    /// A version from before says "as it started": nothing is kept, and the device's language counts again.
    func testAsItStartedKeepsNothing() {
        let tv = Device(.tv, ["fr"], speaks: "de")
        LinkSync.look(tv.book, tv.table, now: now)
        now += 10_000
        LinkSync.merge(tv.book, tv.table, ["set|web|preferredLanguages": LinkItem(at: now, v: .null)], now: now)
        XCTAssertNil(tv.mine); XCTAssertEqual(tv.used, ["de"])
    }
    /// The same language chosen by hand again afterwards is a new choice.
    func testTheSameChoiceAgainIsToldAgain() async throws {
        let phone = Device(.phone, speaks: "de"), tv = Device(.tv, speaks: "de")
        pick(phone, ["fr"]); try await meet(phone, tv)
        now += 10_000
        for one in [phone, tv] { LinkSync.merge(one.book, one.table, ["set|web|preferredLanguages": LinkItem(at: now, v: .null)], now: now) }
        XCTAssertNil(phone.mine); XCTAssertNil(tv.mine)
        LinkSync.look(phone.book, phone.table, now: now)
        pick(phone, ["fr"]); try await meet(phone, tv)
        XCTAssertEqual(tv.mine, ["fr"])
    }
}
