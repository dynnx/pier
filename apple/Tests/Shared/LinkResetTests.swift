@testable import Harbor
import XCTest

/// "Reset all settings" says it affects this device only.
@MainActor
final class LinkResetTests: XCTestCase {
    @MainActor private final class Device {
        var step = 10.0, key = ""
        var choices = LinkBook(), keys = LinkBook()
        private var tied: [String: Int] = [:]
        var table: LinkTable {
            LinkTable([.one("pref|seek", start: .number(10), read: { .number(self.step) }, write: { self.step = $0.number ?? 10 })])
        }
        var sealed: LinkTable {
            var line = LinkLine(key: "key|tmdb", read: { self.key.isEmpty ? [:] : ["key|tmdb": .string("stamp of " + self.key)] }, write: { self.key = $0["key|tmdb"]?.string ?? "" })
            line.load = { _ in self.key.isEmpty ? nil : .string(self.key) }
            return LinkTable([line])
        }
        var sides: [(book: LinkBook, table: LinkTable)] { [(choices, table), (keys, sealed)] }
        func reset() { step = 10; key = "" }
        func restart(now: Double) {
            tied = [:]
            if let data = choices.takeChanges() { choices = LinkBook(data: data, now: now) }
            if let data = keys.takeChanges() { keys = LinkBook(data: data, now: now) }
        }
        /// One round with the two files on GitHub, the way `CloudSync` does it.
        func round(_ files: inout [CloudFile], at now: Double) {
            for (n, side) in sides.enumerated() {
                LinkSync.look(side.book, side.table, now: now)
                let incoming = files[n].readable(now: now)
                LinkSync.yield(side.book, side.table, to: incoming, tied: &tied)
                LinkSync.merge(side.book, side.table, incoming, now: now)
                files[n].take(LinkSync.pick(side.book, side.table, theirs: files[n].times) { _ in true }.items, now: now)
            }
        }
    }
    private let start = 1_800_000_000_000.0

    private func meet(_ a: Device, _ b: Device, at seconds: Double) async throws {
        let now = start + seconds * 1000
        for (mine, theirs) in zip(a.sides, b.sides) {
            try await LinkSync.exchange(mine.book, mine.table, now: { now }) { LinkSync.answer(.init(book: theirs.book, table: theirs.table), $0, now: now).body }
        }
    }

    func testAResetStaysHere() async throws {
        let phone = Device(), other = Device()
        try await meet(phone, other, at: 0)
        phone.step = 30; phone.key = "a-key"
        try await meet(phone, other, at: 1)
        XCTAssertEqual(other.step, 30)
        XCTAssertEqual(other.key, "a-key")

        LinkSync.quietly(phone.sides, now: start + 10_000) { phone.reset() }
        for n in 2...4 { try await meet(phone, other, at: Double(n) * 10) }
        XCTAssertEqual(phone.step, 10, "still reset here")
        XCTAssertEqual(phone.key, "")
        XCTAssertEqual(other.step, 30, "and as it was there")
        XCTAssertEqual(other.key, "a-key")

        // What is chosen later goes both ways again.
        phone.step = 15
        try await meet(phone, other, at: 50)
        XCTAssertEqual(other.step, 15)
        other.step = 5
        try await meet(phone, other, at: 60)
        XCTAssertEqual(phone.step, 5)
    }

    /// Through the account's files, where the old value stands at the same time, and over a restart.
    func testAResetStaysHereWithTheFilesAndAfterARestart() {
        let phone = Device(), other = Device()
        var files = [CloudFile(), CloudFile(sealed: true)], second = 0.0
        func rounds(_ count: Int) {
            for _ in 0..<count { second += 10; phone.round(&files, at: start + second * 1000); other.round(&files, at: start + second * 1000 + 500) }
        }
        rounds(1)
        phone.step = 30; phone.key = "a-key"
        rounds(2)
        XCTAssertEqual(other.key, "a-key")

        LinkSync.quietly(phone.sides, now: start + second * 1000 + 900) { phone.reset() }
        let before = files
        for _ in 0..<3 {
            rounds(1)
            phone.restart(now: start + second * 1000)
        }
        XCTAssertEqual(phone.key, "", "still gone here")
        XCTAssertEqual(phone.step, 10)
        XCTAssertEqual(other.key, "a-key", "and as it was there")
        XCTAssertEqual(other.step, 30)
        XCTAssertEqual(files, before, "nothing is told to anyone")

        // A newer one from another device, and then one from here.
        other.key = "b-key"
        rounds(2)
        XCTAssertEqual(phone.key, "b-key")
        LinkSync.quietly(phone.sides, now: start + second * 1000 + 900) { phone.reset() }
        phone.restart(now: start + second * 1000)
        rounds(1)
        XCTAssertEqual(phone.key, "")
        phone.key = "b-key"
        rounds(2)
        XCTAssertEqual(phone.key, "b-key", "entered again")
        phone.key = ""
        rounds(2)
        XCTAssertEqual(other.key, "", "taken off the ordinary way")
    }

    // MARK: Settings only the computer has

    /// Where the computer shows December's invitation: this app has no such page (BUG 772).
    private let banner = "set|web|christmasBanner"
    func testNoLineHereTakesTheComputersChristmasBanner() {
        let lists = LinkPlaylistKeys { }
        XCTAssertNil(LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: lists) + LinkSyncTable.sealedLines(lists)).owner(banner))
    }
    /// It goes on as it came, over restarts and through the account's files, also when it changes and when it is taken off.
    func testASettingOnlyTheComputerHasIsPassedOnUnchanged() async throws {
        let one = Device(), phone = Device(), two = Device()
        func hold(_ value: LinkValue, at seconds: Double) { LinkSync.merge(one.choices, one.table, [banner: LinkItem(at: start + seconds * 1000, v: value, byHand: value.isNull)], now: start + seconds * 1000) }
        for (n, value) in [LinkValue.string("small"), .string("below-hero"), .string("disabled"), .null].enumerated() {
            let at = Double(n) * 100
            hold(value, at: at)
            try await meet(one, phone, at: at + 10)
            phone.step = Double(20 + n)
            phone.restart(now: start + (at + 20) * 1000)
            try await meet(phone, two, at: at + 30)
            XCTAssertEqual(two.choices.items[banner], one.choices.items[banner], "from device to device, with its time")
            XCTAssertEqual(two.choices.items[banner]?.v, value)
        }
        hold(.string("small"), at: 500)
        var files = [CloudFile(), CloudFile(sealed: true)]
        one.round(&files, at: start + 510_000)
        let sent = files[0].readable(now: start + 510_000)[banner]
        XCTAssertEqual(sent?.v, .string("small"))
        phone.round(&files, at: start + 520_000); phone.restart(now: start + 530_000)
        phone.step = 40
        phone.round(&files, at: start + 540_000)
        XCTAssertEqual(files[0].readable(now: start + 540_000)[banner], sent, "it stays in the account's file as it was")
        XCTAssertEqual(phone.choices.items[banner], sent)
    }

    /// Chosen just before the reset, and not yet noticed: the others still get it.
    func testAChoiceMadeBeforeStillGoes() async throws {
        let phone = Device(), other = Device()
        try await meet(phone, other, at: 0)
        phone.step = 30
        LinkSync.quietly(phone.sides, now: start + 10_000) { phone.reset() }
        try await meet(phone, other, at: 20)
        XCTAssertEqual(other.step, 30)
        XCTAssertEqual(phone.step, 10)
    }
}
