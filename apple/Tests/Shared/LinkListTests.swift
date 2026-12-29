@testable import Harbor
import XCTest

/// One list of a person's own, changed on two devices before they met again.
@MainActor
final class LinkListTests: XCTestCase {
    @MainActor private final class Side {
        let name: String
        var lists: [String: LinkValue] = [:]
        var book = LinkBook()
        init(_ name: String) { self.name = name }
        var table: LinkTable {
            var line = LinkLine(key: "list|", read: { self.lists }, write: { for (key, value) in $0 { self.lists[key] = value.isNull ? nil : value } })
            line.joins = true
            return LinkTable([line])
        }
        func has(_ titles: String..., named: String = "Mine") {
            lists["list|a"] = .object(["name": .string(named), "items": .array(titles.map { .object(["id": .string($0), "type": .string("movie"), "name": .string($0)]) })])
        }
        var titles: [String] { (lists["list|a"]?["items"]?.array ?? []).compactMap { $0["id"]?.string } }
    }
    private let start = 1_800_000_000_000.0

    private func meet(_ phone: Side, _ screen: Side, at seconds: Double) async throws {
        let now = start + seconds * 1000
        try await LinkSync.exchange(phone.book, phone.table, peer: screen.name, now: { now }) {
            LinkSync.answer(.init(book: screen.book, table: screen.table, peer: phone.name), $0, now: now).body
        }
        // Kept over a restart.
        for side in [phone, screen] { if let data = side.book.takeChanges() { side.book = LinkBook(data: data, now: now) } }
    }
    private func change(_ side: Side, at seconds: Double, _ titles: [String], named: String = "Mine") {
        side.lists["list|a"] = .object(["name": .string(named), "items": .array(titles.map { .object(["id": .string($0), "type": .string("movie"), "name": .string($0)]) })])
        LinkSync.look(side.book, side.table, now: start + seconds * 1000)
    }

    func testATitleAddedOnEachDeviceIsOnBoth() async throws {
        let phone = Side("phone"), screen = Side("screen")
        phone.has("one", "two")
        try await meet(phone, screen, at: 1)
        XCTAssertEqual(screen.titles, ["one", "two"])
        for phoneFirst in [true, false] {
            let at = phoneFirst ? 10.0 : 40
            change(phoneFirst ? phone : screen, at: at, ["A\(at)"] + phone.titles)
            change(phoneFirst ? screen : phone, at: at + 5, ["B\(at)"] + screen.titles.filter { !$0.hasPrefix("A\(at)") })
            try await meet(phone, screen, at: at + 10)
            XCTAssertEqual(Set(phone.titles), Set(screen.titles))
            XCTAssertTrue(Set(phone.titles).isSuperset(of: ["one", "two", "A\(at)", "B\(at)"]), "\(phone.titles)")
        }
        // And then it rests.
        let held = phone.book.items
        try await meet(phone, screen, at: 100)
        XCTAssertEqual(phone.book.items, held)
        XCTAssertEqual(screen.book.items, held)
    }

    func testTakenOffOnOneAndAddedOnTheOther() async throws {
        let phone = Side("phone"), screen = Side("screen")
        phone.has("one", "two", "three")
        try await meet(phone, screen, at: 1)
        change(phone, at: 10, ["one", "three"])
        change(screen, at: 15, ["new", "one", "two", "three"], named: "Ours")
        try await meet(phone, screen, at: 20)
        XCTAssertEqual(phone.titles, ["new", "one", "three"])
        XCTAssertEqual(screen.titles, ["new", "one", "three"])
        XCTAssertEqual(phone.lists["list|a"]?["name"], .string("Ours"))
        // Changed on one only: as it is there.
        change(phone, at: 30, ["three"])
        try await meet(phone, screen, at: 40)
        XCTAssertEqual(screen.titles, ["three"])
    }

    /// Three devices: the phone has what the screen did from the screen itself, before it reads the same in the file.
    func testWhatWasUndoneHereStaysUndoneWhenTheFileBringsItLater() async throws {
        let phone = Side("phone"), screen = Side("screen"), tablet = Side("tablet")
        var file: [String: LinkItem] = [:]
        func round(_ side: Side, at seconds: Double) {
            let now = start + seconds * 1000
            LinkSync.look(side.book, side.table, now: now)
            LinkSync.merge(side.book, side.table, file, from: "cloud", now: now)
            let picked = LinkSync.pick(side.book, side.table, theirs: file.mapValues(\.at)) { _ in true }.items
            file.merge(picked) { $1 }
            LinkSync.wrote(picked, to: "cloud", side.book, side.table)
        }
        phone.has("one", "two")
        round(phone, at: 1); round(screen, at: 2); round(tablet, at: 3)
        try await meet(phone, screen, at: 4)

        // Added on the screen, taken off on the phone.
        change(screen, at: 10, ["B", "one", "two"])
        round(screen, at: 11)
        try await meet(phone, screen, at: 12)
        XCTAssertEqual(phone.titles, ["B", "one", "two"])
        change(phone, at: 20, ["one", "two"])
        round(phone, at: 21); round(screen, at: 22); round(tablet, at: 23)
        for side in [phone, screen, tablet] { XCTAssertEqual(side.titles, ["one", "two"], side.name) }

        // Taken off on the screen, put back on the phone, while the tablet adds one.
        change(screen, at: 30, ["one"])
        round(screen, at: 31)
        try await meet(phone, screen, at: 32)
        XCTAssertEqual(phone.titles, ["one"])
        change(phone, at: 40, ["two", "one"])
        round(tablet, at: 41)
        change(tablet, at: 42, ["C", "one"])
        round(tablet, at: 43); round(phone, at: 44); round(screen, at: 45); round(tablet, at: 46)
        for side in [phone, screen, tablet] { XCTAssertEqual(Set(side.titles), ["C", "one", "two"], side.name) }

        // Taken off here, and later chosen anew by somebody who knew that: it is on again.
        change(phone, at: 50, ["one", "two"])
        round(phone, at: 51); round(tablet, at: 52)
        change(tablet, at: 53, ["C", "one", "two"])
        round(tablet, at: 54)
        change(phone, at: 55, ["D", "one", "two"])
        round(phone, at: 56); round(tablet, at: 57)
        for side in [phone, tablet] { XCTAssertEqual(Set(side.titles), ["C", "D", "one", "two"], side.name) }
    }

    /// The file on GitHub: each device reads it, takes it in and writes what is newer.
    func testThroughTheFile() {
        let a = Side("a"), b = Side("b")
        var file: [String: LinkItem] = [:]
        func round(_ side: Side, at seconds: Double, isWritten: Bool = true) {
            let now = start + seconds * 1000
            LinkSync.look(side.book, side.table, now: now)
            LinkSync.merge(side.book, side.table, file, from: "cloud", now: now)
            let picked = LinkSync.pick(side.book, side.table, theirs: file.mapValues(\.at)) { _ in true }.items
            if isWritten {
                file.merge(picked) { $1 }
                LinkSync.wrote(picked, to: "cloud", side.book, side.table)
            }
        }
        a.has("one")
        round(a, at: 1); round(b, at: 2); round(a, at: 3)
        change(a, at: 10, ["A", "one"])
        change(b, at: 11, ["B", "one"])
        round(a, at: 12, isWritten: false)      // GitHub couldn't be reached
        round(b, at: 13); round(a, at: 14); round(b, at: 15)
        XCTAssertEqual(Set(a.titles), ["A", "B", "one"])
        XCTAssertEqual(Set(b.titles), ["A", "B", "one"])
        // Taken off by the one that had just got it.
        change(b, at: 20, ["one"])
        round(b, at: 21); round(a, at: 22)
        XCTAssertEqual(a.titles, ["one"])
    }
}
