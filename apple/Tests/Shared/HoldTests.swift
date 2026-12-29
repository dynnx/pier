import XCTest
@testable import Harbor

/// Removals that nobody made, sent by an older version (BUG 91): held back, and only those.
@MainActor
final class HoldTests: XCTestCase {
    private let start = 1_790_000_000_000.0, day = 86_400_000.0
    private var lists: [String: LinkLine.Values] = [:]
    private var written: [String: LinkValue] = [:]
    private var said: [String: Double] = [:]
    private var book = LinkBook()
    private var table: LinkTable!

    override func setUp() async throws {
        (lists, written, said, book) = ([:], [:], [:], LinkBook())
        table = LinkTable(["watchlist|", "watch|", "team|"].map { name in
            LinkLine(key: name, read: { self.lists[name] ?? [:] }, write: { changes in
                self.written.merge(changes) { $1 }
                for (key, value) in changes { self.lists[name, default: [:]][key] = value.isNull ? nil : value }
            }, byHand: name != "team|", said: { self.said[$0] })
        })
    }
    private func have(_ keys: [String]) {
        for key in keys { lists[String(key.prefix { $0 != "|" }) + "|", default: [:]][key] = .number(1) }
        LinkSync.look(book, table, now: start)
    }
    private func films(_ n: Int) -> [String] { (1...n).map { "watchlist|tt\($0)" } }
    private func row(_ at: Double, _ v: LinkValue = .null, h: Bool = false) -> LinkValue {
        .object(h ? ["at": .number(at), "v": v, "h": .number(1)] : ["at": .number(at), "v": v])
    }
    /// As it comes from the network.
    private func come(_ rows: [String: LinkValue], now: Double) { LinkSync.merge(book, table, LinkSync.items(.object(rows), now: now), now: now) }
    private func gone(_ keys: [String], at: Double, h: Bool = false, now: Double? = nil) {
        come(Dictionary(uniqueKeysWithValues: keys.map { ($0, row(at, h: h)) }), now: now ?? at + 5)
    }
    private func here(_ keys: [String]) -> [String] { keys.filter { key in lists.values.contains { $0[key] != nil } } }
    private func reopen(now: Double) { _ = book.takeChanges().map { book = LinkBook(data: $0, now: now) } }

    func testABatchIsHeldAndTheRestGoesOn() {
        have(films(6) + ["team|a"])
        come(Dictionary(uniqueKeysWithValues: films(6).map { ($0, row(start + 50)) } + [("team|a", row(start + 50)), ("team|b", row(start + 50, .number(2)))]), now: start + 60)
        XCTAssertEqual(here(films(6)), films(6))
        XCTAssertEqual(Set(written.keys), ["team|a", "team|b"], "the rest of the same round")
        XCTAssertEqual(book.held.count, 6)
        // Nothing goes back either.
        let theirs = Dictionary(uniqueKeysWithValues: films(6).map { ($0, start + 50) })
        XCTAssertEqual(LinkSync.pick(book, table, theirs: theirs) { $0.hasPrefix("watch") }.items, [:])
    }
    func testHeldAfterARestartAndInParts() {
        have(films(6))
        gone(films(6), at: start + 50)
        reopen(now: start + 100)
        gone(["watchlist|tt2"], at: start + 50, now: start + 200)
        // One more of the same look, in a second part.
        have(["watch|tt9|tt9:1:1"])
        gone(["watch|tt9|tt9:1:1"], at: start + 50, now: start + 200)
        LinkSync.look(book, table, now: start + 300)
        XCTAssertEqual(here(films(6)), films(6))
        XCTAssertEqual(written, [:])
    }
    func testHeldBeforeTheTitlesAreHere() {
        LinkSync.look(book, table, now: start)
        gone(films(5), at: start + 50)
        have(films(5))   // the person's own account answers
        gone(films(5), at: start + 50, now: start + 100)
        reopen(now: start + 200)
        gone(["watchlist|tt1"], at: start + 50, now: start + 300)
        XCTAssertEqual(here(films(5)), films(5))
        XCTAssertEqual(written, [:])
    }
    /// Taken off in Stremio itself (BUG 112): the time it says, no mark, and no time made up, so the others can hold it.
    func testTakenOffInStremioKeepsItsTime() {
        have(films(6))
        for film in films(5) { (lists["watchlist|"]![film], said[film]) = (nil, start + 50) }
        lists["watchlist|"]![films(6)[5]] = nil
        said[films(6)[5]] = 0
        LinkSync.look(book, table, now: start + 100)
        XCTAssertEqual(films(5).map { book.items[$0]?.at }, films(5).map { _ in start + 50 })
        XCTAssertEqual(films(5).filter { book.items[$0]?.v.isNull != true || book.items[$0]?.byHand == true }, [])
        XCTAssertEqual(book.items[films(6)[5]]?.v.isNull, false, "gone, and nobody took it off")
    }
    func testOneTitleGoes() {
        have(films(6) + ["watch|tt1|tt1", "watch|tt1|tt1:1:2"])
        gone(["watchlist|tt1", "watch|tt1|tt1", "watch|tt1|tt1:1:2"], at: start + 50)
        XCTAssertEqual(lists.values.flatMap(\.keys).sorted(), Array(films(6).dropFirst()).sorted())
        XCTAssertEqual(book.held, [:])
    }
    func testTheOnlyTitleGoes() {
        have(films(1))
        gone(films(1), at: start + 50)
        XCTAssertEqual(here(films(1)), [])
    }
    func testTwoOrThreeAreHeldOnlyWhenAListWouldBeEmpty() {
        have(films(4))
        gone(films(3), at: start + 50)
        XCTAssertEqual(here(films(4)), ["watchlist|tt4"])
        let places = ["watch|tt5|tt5", "watch|tt6|tt6", "watch|tt7|tt7:1:1"]
        have(places)
        gone(places, at: start + 5000)
        XCTAssertEqual(here(places), places)
    }
    func testManyByHandOneAfterTheOther() {
        have(films(8))
        come(Dictionary(uniqueKeysWithValues: films(8).enumerated().map { ($1, row(start + 50 + Double($0))) }), now: start + 60)
        XCTAssertEqual(here(films(8)), [])
    }
    /// Their clock runs ahead: each removal still has its own time, whatever this device makes of it.
    func testManyByHandFromAClockThatRunsAhead() {
        have(films(8))
        come(Dictionary(uniqueKeysWithValues: films(8).enumerated().map { ($1, row(start + day + Double($0))) }), now: start + 60)
        XCTAssertEqual(here(films(8)), [])
    }
    func testMarkedOnesGoTogether() {
        have(films(8))
        gone(films(8), at: start + 50, h: true)
        XCTAssertEqual(here(films(8)), [])
        XCTAssertEqual(book.held, [:])
    }
    func testAMarkedOneEndsTheHold() {
        have(films(8))
        gone(films(8), at: start + 50)
        gone(["watchlist|tt3"], at: start + 50, h: true)
        gone(["watchlist|tt4"], at: start + 90)
        XCTAssertEqual(here(films(8)).count, 6)
        XCTAssertEqual(book.held.count, 6)
        come(["watchlist|tt5": row(start + 95, .number(5))], now: start + 100)
        XCTAssertEqual(written["watchlist|tt5"], .number(5))
        XCTAssertNil(book.held["watchlist|tt5"])
    }
    func testAChangeHereIsNewerThanWhatIsHeld() {
        have(films(5))
        gone(films(5), at: start + 40 * day, now: start + 60)   // from a clock that runs ahead
        lists["watchlist|"]?["watchlist|tt1"] = .number(2)
        lists["watchlist|"]?["watchlist|tt2"] = nil
        LinkSync.look(book, table, now: start + 100)
        for key in ["watchlist|tt1", "watchlist|tt2"] {
            XCTAssertGreaterThan(book.items[key]?.at ?? 0, start + 40 * day)
            XCTAssertNil(book.held[key])
        }
    }
    func testAHeldOneNeverWinsByGrowingOld() {
        have(films(5))
        let at = start + 400 * day
        for n in stride(from: 0.0, through: 200, by: 10) { gone(films(5), at: at, now: start + n * day + 60) }
        gone(["watchlist|tt1"], at: at, now: start + 201 * day)
        XCTAssertEqual(here(films(5)), films(5))
        // It isn't sent any more: forgotten.
        come(["team|a": row(start + 232 * day, .number(1))], now: start + 232 * day)
        XCTAssertEqual(book.held, [:])
    }
    func testTheNinetyDaysCountFromHere() {
        have(films(5))
        gone(films(5), at: start - 80 * day, now: start + 60)
        for (days, count) in [(60.0, 5), (89, 5), (91, 0)] {
            come(["team|a": row(start + days * day, .number(days))], now: start + days * day)
            XCTAssertEqual(book.held.count, count, "after \(days) days")
        }
        XCTAssertEqual(here(films(5)), films(5))
    }
    func testTheMarkTravels() throws {
        have(films(2) + ["team|a"])
        gone(["watchlist|tt1"], at: start + 5, h: true)
        lists["team|"]?["team|a"] = nil
        LinkSync.look(book, table, now: start + 10)
        reopen(now: start + 20)
        let sent = LinkSync.pick(book, table, theirs: [:]) { _ in true }.items
        XCTAssertEqual(LinkSync.value(sent)["watchlist|tt1"]?["h"], .number(1))
        XCTAssertNil(LinkSync.value(sent)["team|a"]?["h"])
        XCTAssertNil(LinkSync.value(sent)["watchlist|tt2"]?["h"])
        var file = CloudFile()
        file.take(sent, now: start + 20)
        let read = try CloudFile(Data(file.text.utf8)).readable(now: start + 30)
        XCTAssertEqual(read["watchlist|tt1"]?.byHand, true)
        // Passed on by a device that only heard of it.
        let other = LinkBook()
        LinkSync.merge(other, LinkTable([]), read, now: start + 30)
        XCTAssertEqual(LinkSync.value(other.items)["watchlist|tt1"]?["h"], .number(1))
    }
    /// Known already without the mark, as from a version that doesn't write it.
    func testTheMarkComesLater() {
        have(films(5))
        gone(["watchlist|tt1"], at: start + 50)
        XCTAssertEqual(book.items["watchlist|tt1"]?.byHand, false)
        gone(["watchlist|tt1"], at: start + 50, h: true)
        XCTAssertEqual(LinkSync.pick(book, table, theirs: [:]) { _ in true }.items["watchlist|tt1"]?.byHand, true)
    }

    // MARK: The next episode, titles of the same round, and what is taken off here

    private func place(_ n: Int, _ episode: Int) -> String { "watch|tt\(n)|tt\(n):1:\(episode)" }
    func testTheNextEpisodeIsNoRemoval() {
        have((1...5).map { place($0, 1) })
        var rows = Dictionary(uniqueKeysWithValues: (1...5).map { (place($0, 1), row(start + 50)) })
        for n in 1...5 { rows[place(n, 2)] = row(start + 50, .number(0)) }
        come(rows, now: start + 60)
        XCTAssertEqual(lists["watch|"]?.keys.sorted(), (1...5).map { place($0, 2) })
        XCTAssertEqual(book.held, [:])
    }
    /// The next episodes were known first; the ones before them are taken off in a later round.
    func testTheNextEpisodeCameBefore() {
        have((1...5).map { place($0, 1) } + (1...5).map { place($0, 2) })
        for n in 1...5 { book.items[place(n, 2)]?.at = start + 50 }
        gone((1...5).map { place($0, 1) }, at: start + 50)
        XCTAssertEqual(lists["watch|"]?.keys.sorted(), (1...5).map { place($0, 2) })
        XCTAssertEqual(book.held, [:])
    }
    /// Three that move on don't make a batch of three others, and a real batch doesn't hold up one that moves on.
    func testNextEpisodesDoNotCountButDoNotHideABatch() {
        have((1...8).map { place($0, 1) })
        func round(_ off: ClosedRange<Int>, _ at: Double) {
            var rows = Dictionary(uniqueKeysWithValues: (Array(1...3) + off).map { (place($0, Int(at)), row(start + at * 50)) })
            for n in 1...3 { rows[place(n, Int(at) + 1)] = row(start + at * 50, .number(0)) }
            for n in off { rows[place(n, 1)] = row(start + at * 50); if at > 1 { rows[place(n, Int(at))] = nil } }
            come(rows, now: start + at * 50 + 5)
        }
        round(4...4, 1)
        XCTAssertEqual(here((1...8).map { place($0, 1) }), (5...8).map { place($0, 1) })
        XCTAssertEqual(book.held, [:])
        round(5...8, 2)
        XCTAssertEqual(lists["watch|"]?.keys.sorted(), ((1...3).map { place($0, 3) } + (5...8).map { place($0, 1) }).sorted())
        XCTAssertEqual(Set(book.held.keys), Set((5...8).map { place($0, 1) }))
    }
    func testTitlesOfTheSameRoundDoNotKeepAListFromBeingEmptied() {
        have(films(3))
        var rows = Dictionary(uniqueKeysWithValues: films(3).map { ($0, row(start + 50)) })
        rows["watchlist|tt9"] = row(start + 40, .number(1))
        come(rows, now: start + 60)
        XCTAssertEqual(here(films(3)), films(3))
        XCTAssertEqual(here(["watchlist|tt9"]), ["watchlist|tt9"])
    }
    /// One of each list: neither is emptied, though together they name every title of the watchlist.
    func testEachListIsLookedAtByItself() {
        have(films(2) + [place(2, 1), place(3, 1)])
        gone([films(2)[0], place(2, 1)], at: start + 50)
        XCTAssertEqual(lists.values.flatMap(\.keys).sorted(), [place(3, 1), films(2)[1]].sorted())
    }
    private func takeOffAll(_ keys: [String], now: Double) {
        for key in keys { lists[String(key.prefix { $0 != "|" }) + "|"]?[key] = nil }
        LinkSync.look(book, table, now: now)
    }
    /// What another device with the same titles makes of it.
    private func arrives(_ keys: [String], had: [String]) -> [String] {
        let sent = LinkSync.value(LinkSync.pick(book, table, theirs: [:]) { _ in true }.items).object ?? [:]
        (lists, written, said, book) = ([:], [:], [:], LinkBook())
        have(had)
        come(sent.filter { keys.contains($0.key) }, now: start + 200)
        return here(had)
    }
    func testManyTakenOffHereSaySoAndArrive() {
        let all = films(8) + (1...8).map { place($0, 1) }
        have(all)
        takeOffAll(all, now: start + 100)
        XCTAssertEqual(all.filter { book.items[$0]?.byHand != true }, [])
        XCTAssertEqual(arrives(all, had: all), [])
        XCTAssertEqual(book.held, [:])
    }
    func testMovingOnHereIsNotMarked() {
        have((1...5).map { place($0, 1) })
        for n in 1...5 { lists["watch|"]?[place(n, 2)] = .number(0) }
        takeOffAll((1...5).map { place($0, 1) }, now: start + 100)
        XCTAssertEqual((1...5).map { book.items[place($0, 1)] }, Array(repeating: LinkItem(at: start + 100, v: .null), count: 5))
        XCTAssertEqual((1...5).map { book.items[place($0, 2)]?.at }, Array(repeating: start + 100, count: 5))
    }
}
