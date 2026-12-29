import XCTest

/// BUG 848: Pier is stopped after the library's file has what came from another device, and before the sync book has it. At the next start
/// that is still the other device's change, with its own time, and not one made here just now.
@MainActor
final class BookTests: XCTestCase {
    private var store: LibraryStore { .shared }
    private var center: LinkCenter { .shared }
    private let film = MetaItem(id: "tt1", type: "movie", name: "Made up"), other = MetaItem(id: "tt3", type: "movie", name: "Made up three")
    private let place = "watch|tt2|tt2", listed = "watchlist|tt1", added = "watchlist|tt3"
    private let minute = 60_000.0

    override func setUp() async throws {
        UserDefaults.standard.set("book-" + UUID().uuidString, forKey: ProfileSpace.activeKey)
        center.startAgain()
        _ = center.openForCloud()
        // What both devices have, from an hour ago: a film on the watchlist and one half watched.
        let ago = LinkSync.now - 60 * minute, (book, table) = center.openForCloud()
        LinkSync.merge(book, table, [listed: LinkItem(at: ago, v: title("Made up")), place: LinkItem(at: ago, v: half)], now: LinkSync.now)
        store.flush()
        center.closeForCloud()
        XCTAssertTrue(store.isInWatchlist("tt1"))
        XCTAssertEqual(store.entry("tt2")?.progress?.position, 600)
    }
    override func tearDown() async throws { try? FileManager.default.removeItem(at: Storage.url("Profiles/" + store.space.id)); UserDefaults.standard.removeObject(forKey: ProfileSpace.activeKey) }

    private func title(_ name: String) -> LinkValue { .object(["type": .string("movie"), "name": .string(name), "poster": .string("")]) }
    private var half: LinkValue { .object(["type": .string("movie"), "name": .string("Made up two"), "poster": .string(""), "position": .number(600), "duration": .number(6000)]) }
    private func off(_ at: Double) -> LinkItem { LinkItem(at: at, v: .null, byHand: true) }
    /// Takes these in, lets the library write its file by itself, and stops there: the rest of the exchange is still under way.
    private func stopped(after items: [String: LinkItem], isSaved: Bool = true) async throws -> LinkBook {
        let (book, table) = center.openForCloud()
        LinkSync.merge(book, table, items, now: LinkSync.now)
        if isSaved { try await Task.sleep(for: .milliseconds(900)) }
        center.startAgain()
        return center.openForCloud().book
    }

    func testWhatCameInKeepsItsTime() async throws {
        let at = LinkSync.now - 10 * minute
        let book = try await stopped(after: [listed: off(at), place: off(at), added: LinkItem(at: at, v: title("Made up three"))])
        XCTAssertFalse(store.isInWatchlist("tt1"))
        XCTAssertTrue(store.isInWatchlist("tt3"))
        XCTAssertNil(store.entry("tt2")?.progress)
        for key in [listed, place, added] { XCTAssertEqual(book.items[key]?.at, at, "\(key): told as done just now") }
        XCTAssertEqual(book.items[listed], off(at))
    }

    func testANewerChangeElsewhereWins() async throws {
        let at = LinkSync.now - 10 * minute, newer = at + 5 * minute
        let book = try await stopped(after: [listed: off(at), added: LinkItem(at: at, v: title("Made up three"))])
        LinkSync.merge(book, center.choices, [listed: LinkItem(at: newer, v: title("Made up")), added: off(newer)], now: LinkSync.now)
        XCTAssertTrue(store.isInWatchlist("tt1"), "put on again elsewhere, and lost here")
        XCTAssertFalse(store.isInWatchlist("tt3"), "taken off elsewhere, and back here")
    }

    /// The library's file is behind too: then nothing came in, and it is asked for again.
    func testWhatTheLibraryDoesNotHaveIsNotKnown() async throws {
        let before = center.openForCloud().book.items, at = LinkSync.now - 10 * minute
        let book = try await stopped(after: [listed: off(at), added: LinkItem(at: at, v: title("Made up three"))], isSaved: false)
        XCTAssertEqual(book.items, before)
        XCTAssertTrue(store.isInWatchlist("tt1"))
        LinkSync.merge(book, center.choices, [listed: off(at)], now: LinkSync.now)
        XCTAssertFalse(store.isInWatchlist("tt1"))
    }

    /// Changed here after it came in: that is this person's, and the newest.
    func testAChangeMadeHereAfterwardsStillCounts() async throws {
        let at = LinkSync.now - 10 * minute, (book, table) = center.openForCloud()
        LinkSync.merge(book, table, [listed: off(at), added: LinkItem(at: at, v: title("Made up three"))], now: LinkSync.now)
        center.closeForCloud()
        try await Task.sleep(for: .milliseconds(900))
        let start = LinkSync.now
        _ = store.toggleWatchlist(film)
        _ = store.toggleWatchlist(other)
        store.flush()
        center.startAgain()
        let later = center.openForCloud().book
        XCTAssertGreaterThanOrEqual(later.items[listed]?.at ?? 0, start)
        XCTAssertEqual(later.items[listed]?.v.isNull, false)
        XCTAssertGreaterThanOrEqual(later.items[added]?.at ?? 0, start)
        XCTAssertEqual(later.items[added]?.v, .null)
    }

    /// Once the book is written the note is gone.
    func testNothingIsLeftOnceTheBookIsWritten() async throws {
        let at = LinkSync.now - 10 * minute, (book, table) = center.openForCloud()
        LinkSync.merge(book, table, [listed: off(at)], now: LinkSync.now)
        center.closeForCloud()
        try await Task.sleep(for: .milliseconds(900))
        let files = try FileManager.default.contentsOfDirectory(atPath: Storage.url("Profiles/" + store.space.id).path)
        XCTAssertEqual(files.filter { $0.hasPrefix("link-") }, ["link-book.json"])
        center.startAgain()
        XCTAssertEqual(center.openForCloud().book.items[listed]?.at, at)
    }

    /// The same for a setting, also one that went back to how it started, and while its store can't be opened yet.
    func testASettingKeepsItsTime() {
        var held: [String: LinkValue] = ["pref|a": .bool(false), "pref|b": .bool(true)], isClosed = false
        let table = LinkTable(["pref|a", "pref|b"].map { key in
            var line = LinkLine.toggle(key, start: false, read: { held[key]?.bool == true }, write: { held[key] = .bool($0) })
            line.lost = { isClosed ? .infinity : nil }
            return line
        })
        let at = LinkSync.now - 10 * minute, book = LinkBook()
        var note: Data?
        book.note = { note = $0; return true }
        LinkSync.look(book, table, now: at - minute)
        let kept = book.takeChanges()
        LinkSync.merge(book, table, ["pref|a": LinkItem(at: at, v: .bool(true)), "pref|b": LinkItem(at: at, v: .null)], now: LinkSync.now)
        XCTAssertEqual(held, ["pref|a": .bool(true), "pref|b": .bool(false)])

        let later = LinkBook(data: kept, now: LinkSync.now)
        later.noted(note, now: LinkSync.now)
        isClosed = true
        LinkSync.look(later, table, now: LinkSync.now)
        XCTAssertFalse(later.written(table), "the note is still needed")
        isClosed = false
        LinkSync.look(later, table, now: LinkSync.now)
        XCTAssertTrue(later.written(table))
        XCTAssertEqual([later.items["pref|a"], later.items["pref|b"]], [LinkItem(at: at, v: .bool(true)), LinkItem(at: at, v: .null)])
    }

    /// Two changes in a row, and the library's file is from in between: that one keeps its own time, and the later one still wins.
    func testStoppedBetweenTwoChanges() async throws {
        let at = LinkSync.now - 10 * minute, (book, table) = center.openForCloud(), later = [listed: LinkItem(at: at + minute, v: title("Made up")), added: off(at + minute)]
        LinkSync.merge(book, table, [listed: off(at), added: LinkItem(at: at, v: title("Made up three"))], now: LinkSync.now)
        try await Task.sleep(for: .milliseconds(900))
        LinkSync.merge(book, table, later, now: LinkSync.now)
        center.startAgain()
        XCTAssertFalse(store.isInWatchlist("tt1")); XCTAssertTrue(store.isInWatchlist("tt3"))
        let again = center.openForCloud().book
        XCTAssertEqual(again.items[listed], off(at)); XCTAssertEqual(again.items[added]?.at, at)
        LinkSync.merge(again, center.choices, later, now: LinkSync.now)
        XCTAssertTrue(store.isInWatchlist("tt1")); XCTAssertFalse(store.isInWatchlist("tt3"))
    }

    /// The same while the book can't be written and the library can: the first one stays noted, for that is what its file has.
    func testStoppedBetweenTwoChangesWithoutTheBook() async throws {
        let at = LinkSync.now - 10 * minute, (book, table) = center.openForCloud(), files = FileManager.default
        let file = Storage.url(store.space.file("link-book.json")), aside = file.appendingPathExtension("aside")
        try files.moveItem(at: file, to: aside)
        try files.createDirectory(at: file.appendingPathComponent("in the way"), withIntermediateDirectories: true)
        LinkSync.merge(book, table, [listed: off(at)], now: LinkSync.now)
        try await Task.sleep(for: .milliseconds(900))
        LinkSync.merge(book, table, [listed: LinkItem(at: at + minute, v: title("Made up"))], now: LinkSync.now)
        center.startAgain()
        try files.removeItem(at: file)
        try files.moveItem(at: aside, to: file)
        XCTAssertFalse(store.isInWatchlist("tt1"))
        XCTAssertEqual(center.openForCloud().book.items[listed], off(at))
    }

    /// Taken off by the person right after the start: that is newer than what came in before the stop (BUG 872).
    func testAChangeRightAfterTheStart() async throws {
        let at = LinkSync.now - 10 * minute, (book, table) = center.openForCloud(), came = [added: LinkItem(at: at, v: title("Made up three"))]
        LinkSync.merge(book, table, came, now: LinkSync.now)
        try await Task.sleep(for: .milliseconds(900))
        center.startAgain()
        center.settleNote()
        XCTAssertTrue(store.isInWatchlist("tt3"))
        store.toggleWatchlist(try XCTUnwrap(store.entries["tt3"]).meta)
        let again = center.openForCloud().book
        XCTAssertTrue(again.items[added]?.v.isNull == true); XCTAssertGreaterThan(again.items[added]?.at ?? 0, at)
        LinkSync.merge(again, center.choices, came, now: LinkSync.now)
        XCTAssertFalse(store.isInWatchlist("tt3"))
    }

    /// Stopped before the library had the first change, then a newer one comes in: that one is noted all the same (BUG 869).
    func testANewerChangeAfterOneThatWasLost() async throws {
        let at = LinkSync.now - 10 * minute, (book, table) = center.openForCloud()
        LinkSync.merge(book, table, [listed: off(at)], now: LinkSync.now)
        center.startAgain()
        XCTAssertTrue(store.isInWatchlist("tt1"), "it never got into the file")
        LinkSync.merge(center.openForCloud().book, table, [listed: off(at + minute)], now: LinkSync.now)
        try await Task.sleep(for: .milliseconds(900))
        center.startAgain()
        XCTAssertFalse(store.isInWatchlist("tt1"))
        XCTAssertEqual(center.openForCloud().book.items[listed], off(at + minute))
    }

    /// Continue Watching tells its newest hundred. One further down that is taken off here, or watched to its end, is told all the same,
    /// also after a restart. One that newer ones only pushed off the end is not (BUG 876, BUG 100).
    func testTakenOffPastTheHundred() async throws {
        func id(_ n: Int) -> String { "tt9\(n)" }
        func key(_ n: Int) -> String { "watch|\(id(n))|\(id(n))" }
        func gone() -> [Int] { let items = center.openForCloud().book.items; return (1...160).filter { items[key($0)]?.v.isNull != false } }
        let start = Date(timeIntervalSinceNow: -3600)
        func watch(_ n: Int) { store.adoptProgress(MetaItem(id: id(n), type: "movie", name: "Made up \(n)"), WatchProgress(videoId: id(n), position: 900, duration: 3000, updatedAt: start.addingTimeInterval(Double(n)))) }
        for n in 1...100 { watch(n) }
        XCTAssertEqual(gone(), Array(101...160))
        for n in 101...160 { watch(n); if n % 20 == 0 { _ = center.openForCloud() } }
        XCTAssertEqual(gone(), [])
        store.flush(); center.startAgain()
        XCTAssertEqual(gone(), [])
        store.hideFromContinue(id(5)); store.hideFromContinue(id(150))
        XCTAssertEqual(gone(), [5, 150])
        store.playbackEnded(media: MediaRef(metaId: id(10), type: "movie", videoId: id(10), name: "Made up 10"), position: 2990, duration: 3000, finished: false)
        XCTAssertEqual(gone(), [5, 10, 150])
    }

    /// The same when the newer ones came in from another device, and with a book from before what is past the end was noted.
    func testTakenOffAfterOthersCameIn() async throws {
        func id(_ n: Int) -> String { "tt9\(n)" }
        func key(_ n: Int) -> String { "watch|\(id(n))|\(id(n))" }
        func gone() -> [Int] { let items = center.openForCloud().book.items; return (1...160).filter { items[key($0)]?.v.isNull != false } }
        let start = Date(timeIntervalSinceNow: -3600)
        for n in 1...100 { store.adoptProgress(MetaItem(id: id(n), type: "movie", name: "Made up \(n)"), WatchProgress(videoId: id(n), position: 900, duration: 3000, updatedAt: start.addingTimeInterval(Double(n)))) }
        let row = try XCTUnwrap(center.openForCloud().book.items[key(100)]?.v)
        LinkSync.merge(center.openForCloud().book, center.choices, Dictionary(uniqueKeysWithValues: (101...160).map { (key($0), LinkItem(at: (start.timeIntervalSince1970 + Double($0)) * 1000, v: row)) }), from: "cloud", now: LinkSync.now)
        XCTAssertEqual(center.openForCloud().book.hid.count, 60 + 1, "and the one from the start")
        XCTAssertEqual(gone(), [])
        store.hideFromContinue(id(5)); store.hideFromContinue(id(150))
        XCTAssertEqual(gone(), [5, 150])
        // As a version that knew nothing of it leaves the book.
        store.flush(); center.closeForCloud()
        let file = Storage.url(store.space.file("link-book.json"))
        var raw = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        XCTAssertNotNil(raw["hid"])
        raw["hid"] = nil
        try JSONSerialization.data(withJSONObject: raw).write(to: file)
        center.startAgain()
        XCTAssertEqual(gone(), [5, 150], "nothing at the first look")
        store.hideFromContinue(id(6))
        XCTAssertEqual(gone(), [5, 6, 150])
    }

    /// Past the hundred, too, nothing is told as taken off that somebody else did in a shared Stremio account, nor what is erased on this phone only.
    func testOthersPlacesPastTheHundred() async throws {
        func id(_ n: Int) -> String { "tt9\(n)" }
        func key(_ n: Int) -> String { "watch|\(id(n))|\(id(n))" }
        func gone() -> [Int] { let items = center.openForCloud().book.items; return (1...160).filter { items[key($0)]?.v.isNull != false } }
        let start = Date(timeIntervalSinceNow: -3600), account = StremioAccount.shared
        account.isShared = true; defer { account.isShared = false }
        for n in 1...100 { store.adoptProgress(MetaItem(id: id(n), type: "movie", name: "Made up \(n)"), WatchProgress(videoId: id(n), position: 900, duration: 3000, updatedAt: start.addingTimeInterval(Double(n)))) }
        let row = try XCTUnwrap(center.openForCloud().book.items[key(100)]?.v)
        func comesIn(_ numbers: ClosedRange<Int>) { LinkSync.merge(center.openForCloud().book, center.choices, Dictionary(uniqueKeysWithValues: numbers.map { (key($0), LinkItem(at: (start.timeIntervalSince1970 + Double($0)) * 1000, v: row)) }), from: "cloud", now: LinkSync.now) }
        comesIn(101...140)
        // They watched on: some are past the end already, others are pushed off after it.
        store.merge(remote: (1...60).map { n in var e = LibraryEntry(id: id(n), type: "movie", name: "Made up \(n)"); e.progress = WatchProgress(videoId: id(n), position: 1500, duration: 3000, updatedAt: start.addingTimeInterval(Double(n) + 0.5)); return e }, watchedAt: [:], isShared: true)
        XCTAssertEqual((1...60).filter { store.entry(id($0))?.placeIsTheirs == true }.count, 60)
        comesIn(141...160)
        XCTAssertEqual(gone(), [])
        store.merge(remote: [], watchedAt: [:], ended: [4, 30, 70].map { .init(id: id($0), videoId: id($0), at: Date(), finished: true, next: nil) }, isShared: true)
        XCTAssertNil(store.entry(id(4))?.progress)
        XCTAssertEqual(gone(), [])
        store.flush(); center.closeForCloud(); center.startAgain()
        XCTAssertEqual(gone(), [], "after a restart")
        store.hideFromContinue(id(6))
        XCTAssertEqual(gone(), [6], "this person did that")
        store.clearHistory()
        XCTAssertEqual(gone(), [6], "erased on this phone only")
        XCTAssertEqual(gone(), [6])
    }

    /// A series that goes on to another episode past the hundred: the other devices keep the place they know until the new one can be told.
    /// Never as taken off by hand, unless it really was.
    func testASeriesMovesOnPastTheHundred() async throws {
        func id(_ n: Int) -> String { "tt9\(n)" }
        func key(_ n: Int, _ e: Int = 1) -> String { "watch|\(id(n))|\(id(n)):1:\(e)" }
        func items() -> [String: LinkItem] { center.openForCloud().book.items }
        func gone() -> [Int] { let items = items(); return (1...160).filter { items[key($0)]?.v.isNull != false } }
        let start = Date(timeIntervalSinceNow: -3600)
        func place(_ n: Int, _ e: Int, _ at: Date) -> WatchProgress { WatchProgress(videoId: "\(id(n)):1:\(e)", position: 900, duration: 3000, season: 1, episode: e, updatedAt: at) }
        func watch(_ n: Int, _ e: Int = 1, at: Date? = nil) { store.adoptProgress(MetaItem(id: id(n), type: "series", name: "Made up \(n)"), place(n, e, at ?? start.addingTimeInterval(Double(n)))) }
        /// As an import or a tracker does it: with the day it was watched.
        func movesOn(_ n: Int) { var e = LibraryEntry(id: id(n), type: "series", name: "Made up \(n)"); e.progress = place(n, 2, start.addingTimeInterval(Double(n) + 0.5)); store.merge(remote: [e], watchedAt: [:]) }
        for n in 1...100 { watch(n) }; XCTAssertEqual(gone(), Array(101...160))
        for n in 101...150 { watch(n) }; XCTAssertEqual(gone(), Array(151...160))
        for n in [5, 6, 7] { movesOn(n) }
        // From inside the hundred, and pushed off it before anybody looked.
        movesOn(55); for n in 151...160 { watch(n) }
        XCTAssertEqual([5, 55].map { store.entry(id($0))?.progress?.episode }, [2, 2])
        XCTAssertEqual(gone(), [], "nothing until the new one can be told")
        XCTAssertNil(items()[key(5, 2)])
        store.flush(); center.closeForCloud(); center.startAgain()
        XCTAssertEqual(gone(), [], "after a restart")
        // Watched on: both are told together.
        watch(6, 3, at: Date())
        XCTAssertEqual(gone(), [6]); XCTAssertEqual(items()[key(6)]?.byHand, false); XCTAssertEqual(items()[key(6, 3)]?.v.isNull, false)
        // Really taken off.
        store.hideFromContinue(id(5)); store.hideFromContinue(id(55))
        XCTAssertEqual(gone(), [5, 6, 55]); XCTAssertEqual([5, 55].map { items()[key($0)]?.byHand }, [true, true])
        // Those before it are gone: the hundred has room again, and what waited is told.
        for n in 60...160 { store.hideFromContinue(id(n)) }
        let now = items()
        XCTAssertEqual(now[key(7, 2)]?.v.isNull, false); XCTAssertEqual(now[key(7)]?.v.isNull, true); XCTAssertEqual(now[key(7)]?.byHand, false)
    }

    /// The same when another device takes newer titles off, which makes the room: old gone and new told together. Nothing else is told.
    func testOthersMakeRoomForASeriesThatWaits() async throws {
        func id(_ n: Int) -> String { "tt9\(n)" }
        func key(_ n: Int, _ e: Int = 1) -> String { "watch|\(id(n))|\(id(n)):1:\(e)" }
        let start = Date(timeIntervalSinceNow: -3600)
        func place(_ n: Int, _ e: Int, _ at: Double) -> WatchProgress { WatchProgress(videoId: "\(id(n)):1:\(e)", position: 900, duration: 3000, season: 1, episode: e, updatedAt: start.addingTimeInterval(at)) }
        for n in 1...105 { store.adoptProgress(MetaItem(id: id(n), type: "series", name: "Made up \(n)"), place(n, 1, Double(n))); if n == 100 { _ = center.openForCloud() } }
        _ = center.openForCloud()
        var e = LibraryEntry(id: id(5), type: "series", name: "Made up 5"); e.progress = place(5, 2, 5.5); store.merge(remote: [e], watchedAt: [:])
        let book = center.openForCloud().book, before = book.items
        XCTAssertNil(before[key(5, 2)]); XCTAssertEqual(before[key(5)]?.v.isNull, false)
        for n in 101...103 { LinkSync.merge(book, center.choices, [key(n): off(LinkSync.now)], now: LinkSync.now) }
        store.flush(); center.closeForCloud(); center.startAgain()
        let now = center.openForCloud().book.items
        XCTAssertEqual(now[key(5, 2)]?.v.isNull, false); XCTAssertEqual(now[key(5)]?.v.isNull, true); XCTAssertEqual(now[key(5)]?.byHand, false)
        XCTAssertEqual(Set(now.filter { before[$0.key] != $0.value }.keys), [key(5), key(5, 2), key(101), key(102), key(103)])
    }

    /// BUG 884: a series taken off by hand elsewhere, at another episode than the one it is at here. It goes here too, unless it was watched
    /// after that or only moved on. Also where the other person who uses the account is: they keep it in their own list and in the account.
    func testASeriesTakenOffElsewhereAtAnotherEpisode() async throws {
        func id(_ n: Int) -> String { "tt9\(n)" }
        func key(_ n: Int, _ e: Int) -> String { "watch|\(id(n))|\(id(n)):1:\(e)" }
        let hour = LinkSync.now - 60 * minute, now = LinkSync.now - 5 * minute, account = StremioAccount.shared
        func place(_ n: Int, _ e: Int, _ at: Double) -> WatchProgress { WatchProgress(videoId: "\(id(n)):1:\(e)", position: 900, duration: 3000, season: 1, episode: e, updatedAt: Date(timeIntervalSince1970: at / 1000)) }
        func watch(_ n: Int, _ e: Int, _ at: Double) { store.adoptProgress(MetaItem(id: id(n), type: "series", name: "Made up \(n)"), place(n, e, at)) }
        func row(_ at: Double) -> LinkItem { LinkItem(at: at, v: .object(["type": .string("series"), "name": .string("Made up"), "poster": .string(""), "position": .number(900), "duration": .number(3000)])) }
        func at(_ n: Int) -> Int? { store.entry(id(n)).flatMap { $0.hiddenFromContinue ? nil : $0.progress?.episode } }
        func comesIn(_ items: [String: LinkItem]) { let (book, table) = center.openForCloud(); LinkSync.merge(book, table, items, now: LinkSync.now); store.flush(); center.closeForCloud(); center.startAgain() }
        func items() -> [String: LinkItem] { center.openForCloud().book.items }

        // 1 is at the second episode here. 2 was watched on after it was taken off. 3 was finished elsewhere, not taken off. 4 moved on.
        for n in 1...4 { watch(n, 2, n == 2 ? now + minute : hour) }
        comesIn([key(1, 1): off(now), key(2, 1): off(now), key(3, 1): LinkItem(at: now, v: .null), key(4, 1): off(now), key(4, 3): row(now)])
        XCTAssertEqual((1...4).map(at), [nil, 2, 2, 3])
        XCTAssertEqual(items()[key(1, 2)], off(now - 1), "told, so the others end up with the same")
        XCTAssertEqual([items()[key(2, 2)], items()[key(3, 2)]].map { $0?.v.isNull }, [false, false])
        // A place from before it was taken off that only comes in now.
        comesIn([key(1, 3): row(now - minute)])
        XCTAssertNil(at(1)); XCTAssertEqual(items()[key(1, 3)], off(now - 1))
        // Watched again.
        comesIn([key(1, 3): row(now + minute)])
        XCTAssertEqual(at(1), 3)

        // The last episode that ended here says nothing about the series, but taken off here it does.
        for n in 5...6 { watch(n, 2, hour) }
        _ = items()
        store.playbackEnded(media: MediaRef(metaId: id(5), type: "series", videoId: "\(id(5)):1:2", name: "Made up 5", season: 1, episode: 2), position: 2990, duration: 3000, finished: true)
        store.hideFromContinue(id(6))
        XCTAssertEqual([5, 6].map { items()[key($0, 2)]?.v.isNull }, [true, true])
        XCTAssertEqual([5, 6].map { items()[key($0, 2)]?.byHand }, [false, true])

        // Also where the other person is: this person took the series off their own list.
        account.isShared = true; defer { account.isShared = false }
        for n in 11...13 { watch(n, 2, hour) }
        _ = items()
        for (n, e) in [(11, 2), (12, 3)] { var one = LibraryEntry(id: id(n), type: "series", name: "Made up \(n)"); one.progress = place(n, e, hour + minute); store.merge(remote: [one], watchedAt: [:], isShared: true) }
        XCTAssertEqual((11...13).map { store.entry(id($0))?.placeIsTheirs == true }, [true, true, false])
        comesIn([key(11, 1): off(now), key(12, 1): off(now), key(13, 1): off(now)])
        XCTAssertEqual((11...13).map(at), [nil, nil, nil])
    }

    /// Another device of this person already took its own place off along with the series, and tells both, at once or one after the other.
    func testASeriesTakenOffAlongElsewhere() async throws {
        func id(_ n: Int) -> String { "tt9\(n)" }
        func key(_ n: Int, _ e: Int) -> String { "watch|\(id(n))|\(id(n)):1:\(e)" }
        let hour = LinkSync.now - 60 * minute, now = LinkSync.now - 5 * minute, account = StremioAccount.shared
        func at(_ n: Int) -> Int? { store.entry(id(n)).flatMap { $0.hiddenFromContinue ? nil : $0.progress?.episode } }
        func theirs(_ n: Int, _ e: Int) {
            var one = LibraryEntry(id: id(n), type: "series", name: "Made up \(n)")
            one.progress = WatchProgress(videoId: "\(id(n)):1:\(e)", position: 900, duration: 3000, season: 1, episode: e, updatedAt: Date(timeIntervalSince1970: hour / 1000))
            store.merge(remote: [one], watchedAt: [:], isShared: true)
        }
        // What this person's other device ends up with and tells.
        let table = LinkTable([LinkLine(key: "watch|", read: { [:] }, write: { _ in }, byHand: true)]), other = LinkBook()
        func row(_ at: Double) -> LinkItem { LinkItem(at: at, v: .object(["type": .string("series"), "name": .string("Made up"), "poster": .string(""), "position": .number(900), "duration": .number(3000)])) }
        for n in 21...24 where n != 23 { LinkSync.merge(other, table, [key(n, 2): row(hour - minute)], now: LinkSync.now); LinkSync.merge(other, table, [key(n, 1): off(now)], now: LinkSync.now) }
        XCTAssertEqual(other.items[key(21, 2)].map { $0.v.isNull && $0.byHand }, true)

        account.isShared = true; defer { account.isShared = false }
        for n in 21...24 { theirs(n, 2) }
        XCTAssertEqual((21...24).map { store.entry(id($0))?.placeIsTheirs == true }, [true, true, true, true])
        func told(_ n: Int) -> [String: LinkItem] { other.items.filter { $0.key.hasPrefix("watch|\(id(n))|") } }
        let (book, choices) = center.openForCloud()
        LinkSync.merge(book, choices, told(21), now: LinkSync.now)
        XCTAssertNil(at(21))
        // One after the other.
        LinkSync.merge(book, choices, told(22).filter { $0.key == key(22, 1) }, now: LinkSync.now)
        LinkSync.merge(book, choices, told(22).filter { $0.key == key(22, 2) }, now: LinkSync.now)
        XCTAssertNil(at(22))
        // Exactly this episode was taken off, as before.
        LinkSync.merge(book, choices, [key(23, 2): off(now)], now: LinkSync.now)
        XCTAssertNil(at(23))
        // On their own again, the place is this person's to take off.
        account.isShared = false
        LinkSync.merge(book, choices, told(24), now: LinkSync.now)
        XCTAssertNil(at(24))
    }

    /// BUG 1221: a removal first comes from an app that doesn't pass on that it was made by hand, then from one that does.
    func testByHandOnlyHeardLater() async throws {
        func key(_ e: Int) -> String { "watch|tt9|tt9:1:\(e)" }
        let hour = LinkSync.now - 60 * minute, now = LinkSync.now - 5 * minute
        store.adoptProgress(MetaItem(id: "tt9", type: "series", name: "Made up"), WatchProgress(videoId: "tt9:1:2", position: 900, duration: 3000, season: 1, episode: 2, updatedAt: Date(timeIntervalSince1970: hour / 1000)))
        let (book, table) = center.openForCloud()
        LinkSync.merge(book, table, [key(1): LinkItem(at: now, v: .null)], now: LinkSync.now)
        XCTAssertEqual(store.entry("tt9")?.progress?.episode, 2)
        LinkSync.merge(book, table, [key(1): off(now)], now: LinkSync.now)
        XCTAssertNil(store.entry("tt9")?.progress)
        XCTAssertEqual(book.items[key(2)], off(now - 1))
        XCTAssertEqual(book.items[key(1)], off(now))
    }

    /// A known limit of BUG 884. With more than a hundred titles an iPhone from before BUG 885 says "by hand" when a series only moved on, and
    /// doesn't tell the new episode. What goes then is one place: another episode of that series that was watched here before it moved on there.
    func testWhatAWrongByHandTakes() async throws {
        func key(_ e: Int) -> String { "watch|tt9|tt9:1:\(e)" }
        let hour = LinkSync.now - 60 * minute, now = LinkSync.now - 5 * minute
        store.adoptProgress(MetaItem(id: "tt9", type: "series", name: "Made up"), WatchProgress(videoId: "tt9:1:4", position: 900, duration: 3000, season: 1, episode: 4, updatedAt: Date(timeIntervalSince1970: hour / 1000)))
        store.adoptProgress(MetaItem(id: "tt9", type: "series", name: "Made up"), WatchProgress(videoId: "tt9:1:5", position: 900, duration: 3000, season: 1, episode: 5, updatedAt: Date(timeIntervalSince1970: hour / 1000 + 60)))
        let others = store.entries.filter { $0.key != "tt9" }.keys
        let (book, table) = center.openForCloud()
        LinkSync.merge(book, table, [key(1): off(now)], now: LinkSync.now)
        let left = try XCTUnwrap(store.entry("tt9"))
        XCTAssertNil(left.progress, "lost: where it was, episode 5")
        XCTAssertEqual(left.positions.keys.sorted(), ["tt9:1:4"], "kept: how far the other episodes were")
        XCTAssertEqual(Set(store.entries.keys), Set(others).union(["tt9"]))
        // The phone tells where it is once there is room, or it is watched on: the series is back.
        LinkSync.merge(book, table, [key(2): LinkItem(at: now + minute, v: .object(["type": .string("series"), "name": .string("Made up"), "poster": .string(""), "position": .number(60), "duration": .number(3000)]))], now: LinkSync.now)
        XCTAssertEqual(store.entry("tt9")?.progress?.episode, 2)
    }

    /// Missing, half written, empty or no note at all: as if there was none, and no title comes or goes.
    func testABrokenNoteChangesNothing() async throws {
        let file = Storage.url(store.space.file("link-coming.json")), at = LinkSync.now - 10 * minute
        let before = center.openForCloud().book.items, watchlist = store.watchlist.map(\.id)
        LinkSync.merge(center.openForCloud().book, center.choices, [listed: off(at), added: LinkItem(at: at, v: title("Made up three"))], now: LinkSync.now)
        let whole = try Data(contentsOf: file)
        for note in [nil, Data(), whole.prefix(whole.count / 2), Data("[1]".utf8), Data("{\"watchlist|tt1\":{\"at\":\"x\"}}".utf8), whole] {
            // None of it got into the library.
            center.startAgain()
            if let note { try note.write(to: file) } else { try FileManager.default.removeItem(at: file) }
            XCTAssertEqual(center.openForCloud().book.items, before)
            XCTAssertEqual(store.watchlist.map(\.id), watchlist)
        }
    }

    /// The disk is full while something comes in. Stopped then, all is as before and it is asked for again. With room again it is
    /// noted before the library is written.
    func testAFullDisk() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["SMALL_DISK"] != nil)
        let filler = Storage.directory.appendingPathComponent("filler"), note = Storage.url(store.space.file("link-coming.json"))
        defer { try? FileManager.default.removeItem(at: filler) }
        func fill() throws {
            FileManager.default.createFile(atPath: filler.path, contents: nil)
            let file = try FileHandle(forWritingTo: filler)
            for size in [1 << 20, 1 << 12, 1] { while (try? file.write(contentsOf: Data(count: size))) != nil {} }
            try? file.close()
        }
        let before = center.openForCloud().book.items, at = LinkSync.now - 10 * minute
        try fill()
        LinkSync.merge(center.openForCloud().book, center.choices, [listed: off(at)], now: LinkSync.now)
        center.closeForCloud()
        try await Task.sleep(for: .milliseconds(900))
        XCTAssertFalse(FileManager.default.fileExists(atPath: note.path))
        center.startAgain()
        var book = center.openForCloud().book
        XCTAssertEqual(book.items, before)
        XCTAssertTrue(store.isInWatchlist("tt1"))

        LinkSync.merge(book, center.choices, [listed: off(at)], now: LinkSync.now)
        XCTAssertFalse(FileManager.default.fileExists(atPath: note.path))
        try FileManager.default.removeItem(at: filler)
        center.closeForCloud()
        XCTAssertTrue(FileManager.default.fileExists(atPath: note.path), "before the library")
        try await Task.sleep(for: .milliseconds(900))
        center.startAgain()
        book = center.openForCloud().book
        XCTAssertEqual(book.items[listed], off(at))
        XCTAssertFalse(store.isInWatchlist("tt1"))
    }

    /// A first sync of a long library: how long the screen waits for it.
    func testALongLibraryComesInQuickly() {
        let (book, table) = center.openForCloud(), at = LinkSync.now - minute
        let items = Dictionary(uniqueKeysWithValues: (0..<2000).map { ("watchlist|tt9\($0)", LinkItem(at: at, v: title("Made up title \($0)"))) })
        let time = ContinuousClock().measure { LinkSync.merge(book, table, items, now: LinkSync.now) }
        print("2000 titles taken in: \(time)")
        XCTAssertEqual(store.watchlist.count, 2001)
    }
}
