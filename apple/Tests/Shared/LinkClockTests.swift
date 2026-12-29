@testable import Harbor
import XCTest

/// Two devices that sync while the clock of one of them is wrong.
@MainActor
final class LinkClockTests: XCTestCase {
    @MainActor private final class Side {
        var held: [String: LinkValue] = [:]
        let book = LinkBook()
        /// When this device's store lost what it held.
        var lost: Double?
        var isSealed = false
        /// How far this device's clock runs ahead, in milliseconds.
        let ahead: Double
        init(ahead: Double = 0) { self.ahead = ahead }
        var table: LinkTable {
            var line = LinkLine(key: "pref|", read: { self.held }, write: { for (key, value) in $0 { self.held[key] = value.isNull ? nil : value } })
            line.lost = { self.lost }
            if isSealed { line.load = { self.held[$0] } }
            return LinkTable([line])
        }
    }
    private let start = 1_800_000_000_000.0, hour = 3_600_000.0

    private func meet(_ phone: Side, _ screen: Side, at now: Double) async throws {
        try await LinkSync.exchange(phone.book, phone.table, now: { now + phone.ahead }) { body in
            LinkSync.answer(.init(book: screen.book, table: screen.table), body, now: now + screen.ahead).body
        }
    }

    private func newestWins(phone: Side, screen: Side) async throws {
        try await meet(phone, screen, at: start)
        phone.held["pref|a"] = .string("phone")
        try await meet(phone, screen, at: start + 1000)
        XCTAssertEqual(screen.held["pref|a"], .string("phone"))
        screen.held["pref|a"] = .string("screen")
        try await meet(phone, screen, at: start + 60_000)
        try await meet(phone, screen, at: start + 61_000)
        XCTAssertEqual(phone.held["pref|a"], .string("screen"))
        XCTAssertEqual(screen.held["pref|a"], .string("screen"))
        phone.held["pref|a"] = nil
        try await meet(phone, screen, at: start + 120_000)
        try await meet(phone, screen, at: start + 121_000)
        XCTAssertNil(phone.held["pref|a"])
        XCTAssertNil(screen.held["pref|a"])
    }

    func testNewestWinsWithRightClocks() async throws { try await newestWins(phone: Side(), screen: Side()) }
    func testNewestWinsWhenThePhoneRunsAhead() async throws { try await newestWins(phone: Side(ahead: hour), screen: Side()) }
    func testNewestWinsWhenTheScreenRunsAhead() async throws { try await newestWins(phone: Side(), screen: Side(ahead: hour)) }

    /// An older version lowers times from the future when it takes them in.
    func testAnOlderPhoneThatRunsAheadStillTakesTheNewerChoice() {
        let screen = Side()
        func ask(_ value: String, _ at: Double, now: Double) -> LinkValue {
            let item = LinkValue.object(["at": .number(at), "v": .string(value)])
            return LinkSync.answer(.init(book: screen.book, table: screen.table), .object(["v": .number(1), "items": .object(["pref|a": item])]), now: now).body
        }
        _ = ask("phone", start + hour, now: start)
        XCTAssertEqual(screen.held["pref|a"], .string("phone"))
        screen.held["pref|a"] = .string("screen")
        let given = ask("phone", start + hour, now: start + 60_000)["items"]?["pref|a"]
        XCTAssertEqual(given?["v"], .string("screen"))
        XCTAssertGreaterThan(min(given?["at"]?.number ?? 0, start + 60_000 + hour), start + hour)
        XCTAssertEqual(screen.held["pref|a"], .string("screen"))
    }

    func testTheSameValueIsNotSentAgainAndAgain() {
        let screen = Side()
        let item = LinkValue.object(["at": .number(start + hour), "v": .string("phone")])
        _ = LinkSync.answer(.init(book: screen.book, table: screen.table), .object(["v": .number(1), "items": .object(["pref|a": item])]), now: start)
        let have = LinkValue.object(["v": .number(1), "items": .object([:]), "have": .object(["pref|a": .number(start + hour)])])
        XCTAssertEqual(LinkSync.answer(.init(book: screen.book, table: screen.table), have, now: start + 1000).body["items"], .object([:]))
    }

    /// A removal is forgotten after 90 days. With a clock that far ahead, one just made elsewhere looked that old (BUG 656).
    func testAClockFarAheadForgetsNoNewRemoval() throws {
        let day = 86_400_000.0, now = start + 95 * day, key = "team|A|1", gone = [key: LinkItem(at: start, v: .null)]
        func kept() -> [Bool] {
            let book = LinkBook()
            LinkSync.merge(book, LinkTable([]), gone, now: now)
            var file = CloudFile()
            file.take(gone, now: now)
            return [book.items[key] != nil, file.items[key] != nil, !LibraryRemovals(["f|a": start]).kept(300, now: now).isEmpty]
        }
        func hear(_ date: String?, _ reset: String? = nil) { LinkClock.hear(date: date, reset: reset, now: now) }
        // The clock is the whole app's: an earlier test may have told it a made-up time.
        func setRight() { LinkClock.hear(date: nil, reset: "1800000000", now: start) }
        setRight()
        defer { setRight() }
        XCTAssertEqual(kept(), [false, false, false], "the clock is right as far as anyone knows")
        hear("Fri, 15 Jan 2027 08:00:05 GMT")
        XCTAssertEqual(kept(), [true, true, true])
        hear(nil)
        XCTAssertEqual(kept(), [true, true, true], "an answer that doesn't say")
        // Set right again, or only a little off.
        hear(nil, String(Int((now - day / 2) / 1000)))
        XCTAssertEqual(kept(), [false, false, false])
        hear("nonsense", String(Int(start / 1000)))
        XCTAssertEqual(kept(), [true, true, true])
    }

    /// A sign-in an older version put with the wrong profile is taken out, and an absent one isn't news.
    func testASignInOfSomebodyElseIsTakenOut() {
        let side = Side()
        var line = LinkLine(key: "key|subling", read: { side.held }, write: { _ in })
        line.away = { _ in true }
        side.held["key|subling"] = .string("theirs")
        LinkSync.look(side.book, LinkTable([line]), now: start)
        line.withheld = { true }
        side.held = [:]
        LinkSync.look(side.book, LinkTable([line]), now: start + 1000)
        XCTAssertEqual(side.book.items["key|subling"], LinkItem(at: start + 1000, v: .null))
        LinkSync.look(side.book, LinkTable([line]), now: start + 2000)
        XCTAssertEqual(side.book.items["key|subling"]?.at, start + 1000)
    }

    /// A title pushed off a short list isn't gone, and coming back unchanged isn't news.
    func testWhatIsOnlyOutOfReachIsNotRemoved() {
        let side = Side()
        var pushedOff = false
        var line = LinkLine(key: "watch|", read: { pushedOff ? [:] : side.held }, write: { _ in })
        line.away = { side.held[$0] != nil }
        let table = LinkTable([line])
        LinkSync.look(side.book, table, now: start)
        side.held["watch|a"] = .string("half")
        LinkSync.look(side.book, table, now: start + 1000)
        pushedOff = true
        LinkSync.look(side.book, table, now: start + 2000)
        XCTAssertEqual(side.book.items["watch|a"]?.v, .string("half"))
        pushedOff = false
        LinkSync.look(side.book, table, now: start + 3000)
        XCTAssertEqual(side.book.items["watch|a"]?.at, start + 1000)
        side.held["watch|a"] = nil
        LinkSync.look(side.book, table, now: start + 4000)
        XCTAssertEqual(side.book.items["watch|a"]?.v, .null)
    }

    @MainActor private final class Shelf: LibraryShelf {
        var removals = LibraryRemovals([:]), read: [LibraryTitle] = []
        func take(reading: [LibraryTitle], follows: [LibraryTitle], removals: LibraryRemovals, now: Double) {}
        func told(_ list: LibraryTitle.List) -> [LibraryTitle] { list == .reading ? read : [] }
    }
    /// A chapter read on a device whose clock runs ahead keeps its moment on GitHub, so the next one can be later than it.
    func testMangaKeepsTheMomentItWasReadAt() {
        let shelf = Shelf()
        shelf.read = [LibraryTitle(id: nil, anilistID: 1, malID: nil, title: "One", cover: nil, at: start + hour,
                                   reading: .init(chapterID: nil, number: "6", label: "Chapter 6", page: 0, pages: 0, isDone: true))]
        var files: [LibraryTitle.List: CloudFile] = [.reading: CloudFile()]
        CloudLibrary.merge(shelf, &files, now: start)
        XCTAssertEqual(files[.reading]?.times.values.first, start + hour)
    }

    // MARK: A store that lost what it held

    /// Without `lost`, a file that couldn't be read looked like someone taking everything off, on every device.
    func testWhatAStoreLostIsNotRemovedElsewhere() async throws {
        let phone = Side(), screen = Side()
        phone.held = ["pref|a": .string("one"), "pref|b": .string("two")]
        try await meet(phone, screen, at: start)
        screen.held["pref|b"] = .string("newer")
        try await meet(phone, screen, at: start + 1000)
        XCTAssertEqual(phone.held["pref|b"], .string("newer"))

        // One is gone, and the other is as an older copy had it.
        phone.held = ["pref|b": .string("two"), "pref|c": .string("only here")]
        phone.lost = start + 2000
        try await meet(phone, screen, at: start + 3000)
        let all: [String: LinkValue] = ["pref|a": .string("one"), "pref|b": .string("newer"), "pref|c": .string("only here")]
        XCTAssertEqual(phone.held, all)
        XCTAssertEqual(screen.held, all)

        // Taken off by someone afterwards, it is gone everywhere again.
        phone.held["pref|a"] = nil
        try await meet(phone, screen, at: start + 4000)
        XCTAssertNil(screen.held["pref|a"])
    }

    /// The book holds no secret values, so they come from the other device.
    func testLostSecretsComeBackFromTheOtherDevice() async throws {
        let phone = Side(), screen = Side()
        phone.isSealed = true
        phone.held = ["pref|a": .string("one"), "pref|b": .string("two")]
        try await meet(phone, screen, at: start)
        XCTAssertEqual(screen.held, phone.held)
        phone.held = ["pref|b": .string("old")]
        phone.lost = start + 1000
        try await meet(phone, screen, at: start + 2000)
        XCTAssertEqual(phone.held, ["pref|a": .string("one"), "pref|b": .string("two")])
        XCTAssertEqual(screen.held, phone.held)
    }
}

/// Answers about the synced file that don't say what is in it.
final class CloudAnswerTests: XCTestCase {
    func testAnAnswerWithoutFilesIsNotAnEmptyOne() {
        XCTAssertThrowsError(try CloudGitHub.gist(["id": "abc123"]))
        XCTAssertThrowsError(try CloudGitHub.gist(["id": "abc123", "files": NSNull()]))
        XCTAssertEqual(try CloudGitHub.gist(["id": "abc123", "files": [String: Any]()]).files.count, 0)
    }

    func testAFileThatCannotBeReadIsNotAMissingOne() async throws {
        let gist = try CloudGitHub.gist(["id": "abc123", "files": [CloudFile.rosterName: NSNull()]])
        do {
            _ = try await CloudGitHub().file(CloudFile.rosterName, in: gist)
            XCTFail("read as empty")
        } catch {}
        let missing = try await CloudGitHub().file(CloudFile.profileName("a"), in: gist)
        XCTAssertTrue(missing.items.isEmpty)
    }
}
