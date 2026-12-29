@testable import Harbor
import XCTest

/// More synced things than one file or one request carries.
@MainActor
final class LinkManyTests: XCTestCase {
    @MainActor private final class Device {
        var watch: [String: LinkValue] = [:], step = 10.0
        var book = LinkBook()
        var table: LinkTable {
            var line = LinkLine(key: "watch|", read: { self.watch }, write: { news in
                for (key, value) in news { self.watch[key] = value.isNull ? nil : value }
            })
            // Known since when: the higher the number, the later.
            line.when = { Double($0.dropFirst(6)).map { 1_700_000_000_000 + $0 * 1000 } }
            return LinkTable([line, .one("pref|seek", start: .number(10), read: { .number(self.step) }, write: { self.step = $0.number ?? 10 })])
        }
        init(titles: Int) { for n in 0..<titles { watch["watch|\(n)"] = .number(Double(n)) } }

        /// One round with the file on GitHub, the way `CloudSync` does it.
        func round(_ file: inout CloudFile, at now: Double) {
            LinkSync.look(book, table, now: now)
            LinkSync.merge(book, table, file.readable(now: now), from: "cloud", now: now)
            var theirs = file.times, more = true
            while more {
                let picked = LinkSync.pick(book, table, theirs: theirs) { _ in true }
                file.take(picked.items, now: now)
                for (key, item) in picked.items { theirs[key] = item.at }
                more = picked.more && !picked.items.isEmpty
            }
        }
    }
    private let start = 1_800_000_000_000.0

    func testATitleTakenOffStaysOff() {
        let phone = Device(titles: 2100), other = Device(titles: 2100)
        var file = CloudFile()
        phone.round(&file, at: start)
        other.round(&file, at: start + 1000)
        // The next one is started right after, so there is no room for it.
        phone.watch["watch|1500"] = nil
        phone.watch["watch|3000"] = .number(1)
        for n in 2...6 {
            let now = start + Double(n) * 1000
            phone.round(&file, at: now)
            other.round(&file, at: now)
        }
        XCTAssertNil(phone.watch["watch|1500"], "taken off here")
        XCTAssertNil(other.watch["watch|1500"], "and there")
        XCTAssertEqual(phone.watch.count, 2100)
        XCTAssertEqual(other.watch, phone.watch)
        XCTAssertLessThanOrEqual(file.items.count, LinkSync.maxItems)
        let before = file
        phone.round(&file, at: start + 9000)
        XCTAssertEqual(file, before, "nothing is written again and again")
    }

    /// Chosen before the first sync, so older than every title.
    func testAnOldSettingTravels() {
        let phone = Device(titles: 2100), other = Device(titles: 0)
        phone.step = 30
        var file = CloudFile()
        phone.round(&file, at: start)
        other.round(&file, at: start + 1000)
        XCTAssertEqual(other.step, 30)
        XCTAssertNotNil(other.watch["watch|2099"], "of the titles, the latest")
    }

    func testAPairedScreenGetsThemAll() async throws {
        let phone = Device(titles: 2500), screen = Device(titles: 0)
        phone.step = 30
        try await LinkSync.exchange(phone.book, phone.table, now: { self.start }) {
            let answer = LinkSync.answer(.init(book: screen.book, table: screen.table), $0, now: self.start)
            XCTAssertEqual(answer.status, 200)
            return answer.body
        }
        XCTAssertEqual(screen.watch.count, 2500)
        XCTAssertEqual(screen.step, 30)
    }

    /// LinkSync.swift also builds by itself, so it has the start of a tick's key written out.
    func testTicksCountAsTitles() {
        XCTAssertTrue(LinkSync.isTitle(WatchedTicks.prefix + "tt1"))
        XCTAssertFalse(LinkSync.isTitle("pref|seek"))
    }

    /// So many that their names alone fill half a request.
    func testNoRequestIsTooLargeForAPairedScreen() async throws {
        let phone = Device(titles: 0), screen = Device(titles: 0)
        let poster = "https://image.tmdb.org/t/p/w500/" + String(repeating: "p", count: 200)
        for n in 0..<6000 {
            phone.watch["watch|\(100_000_000 + n)"] = .object(["type": .string("movie"), "name": .string("Title number \(n)"), "poster": .string(poster)])
        }
        phone.step = 30
        try await LinkSync.exchange(phone.book, phone.table, now: { self.start }) {
            let size = $0.data.count
            guard size <= LinkSync.bodyMax else { XCTFail("\(size) bytes are refused"); throw LinkSyncError.unreadable }
            return LinkSync.answer(.init(book: screen.book, table: screen.table), $0, now: self.start).body
        }
        XCTAssertEqual(screen.watch.count, 6000)
        XCTAssertEqual(screen.step, 30)
    }

    /// On the Apple TV a large book is stored without names and posters, and is whole again at the first look.
    func testABriefBookIsFilledFromTheStore() throws {
        let screen = Device(titles: 0)
        for n in 0..<2500 { screen.watch["watch|\(n)"] = .object(["name": .string("Title \(n)"), "poster": .string("https://image.tmdb.org/\(n * 7919).jpg")]) }
        LinkSync.look(screen.book, screen.table, now: start)
        screen.watch["watch|7"] = nil
        LinkSync.look(screen.book, screen.table, now: start + 1000)
        let whole = screen.book.items, everything = try XCTUnwrap(screen.book.takeChanges())
        screen.book = LinkBook(data: everything, now: start)
        screen.watch["watch|8"] = nil
        LinkSync.look(screen.book, screen.table, now: start + 2000)
        let brief = try XCTUnwrap(screen.book.takeChanges(brief: true))
        XCTAssertLessThan(brief.count, everything.count * 2 / 3)

        // Before the store can be read, nothing of it is sent to anyone.
        screen.book = LinkBook(data: brief, now: start)
        let sent = LinkSync.pick(screen.book, screen.table, theirs: [:]) { _ in true }.items
        XCTAssertEqual(Set(sent.keys), ["watch|7", "watch|8"])
        XCTAssertTrue(sent.values.allSatisfy(\.v.isNull))

        // One taken off before the first look, and the rest as it was, times included.
        screen.watch["watch|9"] = nil
        LinkSync.look(screen.book, screen.table, now: start + 3000)
        var expected = whole
        expected["watch|8"] = LinkItem(at: start + 2000, v: .null)
        expected["watch|9"] = LinkItem(at: start + 3000, v: .null)
        XCTAssertEqual(screen.book.items, expected)
    }

    /// And when that store lost some of it, those come in again from the others instead of staying empty.
    func testABriefBookWhoseStoreLostTitles() throws {
        let screen = Device(titles: 2500), other = Device(titles: 2500)
        LinkSync.look(screen.book, screen.table, now: start)
        LinkSync.look(other.book, other.table, now: start)
        screen.book = LinkBook(data: try XCTUnwrap(screen.book.takeChanges(brief: true)), now: start)
        screen.watch = screen.watch.filter { $0.key != "watch|7" }
        var line = screen.table.lines[0]
        line.lost = { 1 }
        let table = LinkTable([line])
        LinkSync.look(screen.book, table, now: start + 1000)
        XCTAssertNil(screen.watch["watch|7"], "nothing made up")
        XCTAssertNil(screen.book.items["watch|7"], "nor called taken off")
        XCTAssertEqual(screen.book.items["watch|8"], other.book.items["watch|8"])
        LinkSync.merge(screen.book, table, other.book.items, now: start + 2000)
        XCTAssertEqual(screen.watch, other.watch)
        XCTAssertEqual(screen.book.items, other.book.items)
    }

    func testTheBookIsReadBackWhole() {
        let phone = Device(titles: 2500)
        LinkSync.look(phone.book, phone.table, now: start)
        let held = phone.book.items
        phone.book = LinkBook(data: phone.book.takeChanges(), now: start)
        XCTAssertEqual(phone.book.items, held)
    }
}
