import XCTest

/// BUG 848 on the Apple TV: Pier is stopped after the library's file has what came from another device, and before the sync book has it.
/// tvOS may also have emptied the caches, where the library is. The note of what came in is beside the book, which stays.
@MainActor
final class TVBookTests: XCTestCase {
    private var library: LibraryStore { .shared }
    private var sync: RemoteSync { .shared }
    private let listed = "watchlist|a", added = "watchlist|b", minute = 60_000.0
    private var at = 0.0
    private let filler = DiskCache.data.directory.appendingPathComponent("filler")
    private func note(_ profile: String = "one") -> String { "harbor.p.\(profile).link.coming" }
    private var titles: [String] { library.mirror.listed.filter(\.value).keys.sorted() }
    private func title(_ at: Double) -> LinkItem { LinkItem(at: at, v: .object(["name": .string("Made up")])) }
    private func off(_ at: Double) -> LinkItem { LinkItem(at: at, v: .null, byHand: true) }

    override func setUp() async throws {
        clear()
        sync.startAgain("one")
        at = LinkSync.now - 10 * minute
        LinkSync.merge(sync.openForCloud(), sync.choices, [listed: title(at - 50 * minute)], now: LinkSync.now)
        library.saveNow()
        sync.closeForCloud()
        sync.startAgain()
        XCTAssertEqual(titles, ["a"])
        XCTAssertEqual(sync.openForCloud().items[listed]?.at, at - 50 * minute)
    }
    override func tearDown() async throws { clear() }
    private func clear() {
        library.saveTask?.cancel(); library.saveTask = nil
        DiskCache.data.removeAll()
        for profile in ["one", "two"] { for name in ["link.book", "link.coming"] { UserDefaults.standard.removeObject(forKey: "harbor.p.\(profile).\(name)") } }
    }
    private func comesIn(_ items: [String: LinkItem]? = nil) {
        LinkSync.merge(sync.openForCloud(), sync.choices, items ?? [listed: off(at), added: title(at)], now: LinkSync.now)
        XCTAssertNotNil(UserDefaults.standard.data(forKey: note()))
    }

    func testWhatCameInKeepsItsTime() async throws {
        comesIn()
        // The library writes its file by itself, the exchange with the iPhone is still under way.
        try await Task.sleep(for: .seconds(2))
        sync.startAgain()
        XCTAssertEqual(titles, ["b"])
        let book = sync.openForCloud()
        XCTAssertEqual(book.items[listed], off(at)); XCTAssertEqual(book.items[added]?.at, at)
        XCTAssertNil(UserDefaults.standard.data(forKey: note()), "the book has it now")
        LinkSync.merge(book, sync.choices, [listed: title(at + minute), added: off(at + minute)], now: LinkSync.now)
        XCTAssertEqual(titles, ["a"], "the newer change made elsewhere")
    }

    /// Two changes in a row, and the library's file is from in between: that one keeps its own time, and the later one still wins (BUG 869).
    func testStoppedBetweenTwoChanges() async throws {
        let later = [listed: title(at + minute), added: off(at + minute)]
        comesIn()
        try await Task.sleep(for: .seconds(2))
        LinkSync.merge(sync.open().choices, sync.choices, later, now: LinkSync.now)
        sync.startAgain()
        XCTAssertEqual(titles, ["b"])
        let book = sync.openForCloud()
        XCTAssertEqual(book.items[listed], off(at)); XCTAssertEqual(book.items[added]?.at, at)
        LinkSync.merge(book, sync.choices, later, now: LinkSync.now)
        XCTAssertEqual(titles, ["a"])
    }

    /// Taken off by the person soon after "Who's watching?": that is newer than what came in before the stop (BUG 872).
    func testAChangeRightAfterTheStart() async throws {
        let came = [added: title(at)]
        comesIn(came)
        try await Task.sleep(for: .seconds(2))
        sync.startAgain()
        AppGates.isPastGates = false
        defer { AppGates.isPastGates = true }
        sync.install()
        try await Task.sleep(for: .seconds(2))
        XCTAssertNil(sync.books, "nobody is picked yet")
        AppGates.isPastGates = true
        try await Task.sleep(for: .seconds(0.8))
        library.set("b", false)
        let book = sync.openForCloud()
        XCTAssertTrue(book.items[added]?.v.isNull == true); XCTAssertGreaterThan(book.items[added]?.at ?? 0, at)
        LinkSync.merge(book, sync.choices, came, now: LinkSync.now)
        XCTAssertEqual(titles, ["a"])
    }

    /// Stopped before the library had the first change, then a newer one comes in: that one is noted all the same (BUG 869).
    func testANewerChangeAfterOneThatWasLost() async throws {
        comesIn([listed: off(at)])
        sync.startAgain()
        XCTAssertEqual(titles, ["a"], "it never got into the file")
        comesIn([listed: off(at + minute)])
        try await Task.sleep(for: .seconds(2))
        sync.startAgain()
        XCTAssertEqual(titles, [])
        XCTAssertEqual(sync.openForCloud().items[listed], off(at + minute))
    }

    /// Missing, empty, half written, not packed or older than the book: no title comes or goes, and nothing is told.
    func testABrokenNoteChangesNothing() throws {
        let before = sync.openForCloud().items
        comesIn()
        let whole = try XCTUnwrap(UserDefaults.standard.data(forKey: note()))
        let old = LinkSync.value([listed: off(at - 80 * minute), added: title(at - 80 * minute)]).data.packed
        for (n, one) in [nil, Data(), whole.prefix(whole.count / 2), Data("{\"watchlist|a\"".utf8), Data("[1]".utf8).packed, old, whole].enumerated() {
            // None of it got into the library.
            sync.startAgain()
            UserDefaults.standard.set(one, forKey: note())
            XCTAssertEqual(sync.openForCloud().items, before, "\(n)"); XCTAssertEqual(titles, ["a"], "\(n)")
        }
    }

    /// tvOS emptied the caches: the library comes back from the book as it was, and what came in is asked for again.
    func testTheCachesAreEmptied() async throws {
        comesIn()
        try await Task.sleep(for: .seconds(2))
        DiskCache.data.removeAll()
        sync.startAgain()
        XCTAssertTrue(library.isLost)
        let book = sync.openForCloud()
        XCTAssertEqual(titles, ["a"]); XCTAssertEqual(book.items[listed]?.at, at - 50 * minute); XCTAssertNil(book.items[added])
        LinkSync.merge(book, sync.choices, [listed: off(at), added: title(at)], now: LinkSync.now)
        XCTAssertEqual(titles, ["b"])
    }

    /// Only the note is gone, with the library as it was before.
    func testTheNoteAloneIsGone() {
        comesIn()
        UserDefaults.standard.removeObject(forKey: note())
        sync.startAgain()
        XCTAssertEqual(sync.openForCloud().items[listed]?.at, at - 50 * minute); XCTAssertEqual(titles, ["a"])
    }

    /// The other profile has the same titles, and hears nothing of this one's note.
    func testAnotherProfilesNote() async throws {
        sync.startAgain("two")
        LinkSync.merge(sync.openForCloud(), sync.choices, [listed: title(at - 90 * minute)], now: LinkSync.now)
        library.saveNow(); sync.closeForCloud()
        sync.startAgain("one")
        comesIn()
        try await Task.sleep(for: .seconds(2))
        sync.startAgain("two")
        XCTAssertEqual(sync.openForCloud().items, [listed: title(at - 90 * minute)]); XCTAssertEqual(titles, ["a"])
        sync.startAgain("one")
        XCTAssertEqual(sync.openForCloud().items[listed], off(at)); XCTAssertEqual(titles, ["b"])
    }

    /// The storage is full while something comes in: the book waits for the library, so that after a stop both are as before.
    func testAFullDisk() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["SMALL_DISK"] != nil)
        FileManager.default.createFile(atPath: filler.path, contents: nil)
        let file = try FileHandle(forWritingTo: filler)
        for size in [1 << 20, 1 << 12, 1] { while (try? file.write(contentsOf: Data(count: size))) != nil {} }
        try? file.close()
        defer { try? FileManager.default.removeItem(at: filler) }
        let before = sync.openForCloud().items
        comesIn(); sync.closeForCloud()
        try await Task.sleep(for: .seconds(2))
        XCTAssertTrue(LibraryFile.isFull)
        sync.startAgain()
        XCTAssertEqual(titles, ["a"]); XCTAssertEqual(sync.openForCloud().items, before, "told as put on again just now")

        // Again, and now there is room.
        comesIn(); sync.closeForCloud()
        try FileManager.default.removeItem(at: filler)
        try await Task.sleep(for: .seconds(2))
        sync.startAgain()
        XCTAssertEqual(titles, ["b"]); XCTAssertEqual(sync.openForCloud().items[listed], off(at))
    }

    /// Continue Watching tells its newest hundred. A title further down that is taken off here is told all the same, also after a restart.
    /// One that newer ones only pushed off the end is not, nor is anything at the first look with a book from before this (BUG 876, BUG 100).
    func testTakenOffPastTheHundred() throws {
        func key(_ n: Int) -> String { "watch|t\(n)|t\(n)" }
        func gone() -> [Int] { let items = sync.openForCloud().items; return (1...160).filter { items[key($0)]?.v.isNull != false } }
        for n in 1...100 { library.watch("t\(n)") }
        XCTAssertEqual(gone(), Array(101...160))
        for n in 101...160 { library.watch("t\(n)"); if n % 20 == 0 { _ = sync.openForCloud() } }
        XCTAssertEqual(gone(), [])
        library.saveNow(); sync.closeForCloud()
        // As the version before this left it.
        let store = UserDefaults.standard, book = "harbor.p.one.link.book"
        var raw = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(store.data(forKey: book)?.unpacked)) as? [String: Any])
        XCTAssertEqual((raw["hid"] as? [String: Any])?.count, 60)
        raw["hid"] = nil
        store.set(try JSONSerialization.data(withJSONObject: raw).packed, forKey: book)
        sync.startAgain()
        XCTAssertEqual(gone(), [], "nothing at the first look")
        library.saveNow(); sync.closeForCloud(); sync.startAgain()
        library.takeOff("t5"); library.takeOff("t150")
        XCTAssertEqual(gone(), [5, 150])
        XCTAssertEqual(sync.openForCloud().items[key(5)]?.byHand, true)
        library.watch("t7"); library.watch("t161")
        XCTAssertEqual(gone(), [5, 150])
        // Another library, that knows none of them: nobody took anything off.
        library.mirror.places = []; library.mirror.started = []
        XCTAssertEqual(gone(), [5, 150])
    }

    /// A series that goes on to another episode past the hundred: the other devices keep the place they know until the new one can be told.
    /// Never as taken off by hand, unless it really was (BUG 885).
    func testASeriesMovesOnPastTheHundred() {
        func key(_ n: Int, _ episode: Int? = nil) -> String { "watch|t\(n)|t\(n)" + (episode.map { ":\($0)" } ?? "") }
        func items() -> [String: LinkItem] { sync.openForCloud().items }
        func gone() -> [Int] { let items = items(); return (1...160).filter { items[key($0)]?.v.isNull != false } }
        for n in 1...100 { library.watch("t\(n)") }; XCTAssertEqual(gone(), Array(101...160))
        for n in 101...150 { library.watch("t\(n)") }; XCTAssertEqual(gone(), Array(151...160))
        for n in [5, 6, 7] { library.mirror.episodes?["t\(n)"] = 2 }
        // From inside the hundred, and pushed off it before anybody looked.
        library.mirror.episodes?["t55"] = 2; for n in 151...160 { library.watch("t\(n)") }
        XCTAssertEqual(gone(), [], "nothing until the new one can be told")
        XCTAssertNil(items()[key(5, 2)])
        library.saveNow(); sync.closeForCloud(); sync.startAgain()
        XCTAssertEqual(gone(), [], "after a restart")
        // Watched on: both are told together.
        library.mirror.episodes?["t6"] = 3; library.watch("t6")
        XCTAssertEqual(gone(), [6]); XCTAssertEqual(items()[key(6)]?.byHand, false); XCTAssertEqual(items()[key(6, 3)]?.v.isNull, false)
        // Really taken off.
        library.takeOff("t5"); library.takeOff("t55")
        XCTAssertEqual(gone(), [5, 6, 55]); XCTAssertEqual([5, 55].map { items()[key($0)]?.byHand }, [true, true])
        // Those before it are gone: the hundred has room again, and what waited is told.
        for n in 60...160 { library.takeOff("t\(n)") }
        let now = items()
        XCTAssertEqual(now[key(7, 2)]?.v.isNull, false); XCTAssertEqual(now[key(7)]?.v.isNull, true); XCTAssertEqual(now[key(7)]?.byHand, false)
    }

    /// The same when another device takes newer titles off, which makes the room: old gone and new told together. Nothing else is told.
    func testOthersMakeRoomForASeriesThatWaits() {
        func key(_ n: Int, _ episode: Int? = nil) -> String { "watch|t\(n)|t\(n)" + (episode.map { ":\($0)" } ?? "") }
        for n in 1...105 { library.watch("t\(n)"); if n == 100 { _ = sync.openForCloud() } }
        _ = sync.openForCloud()
        library.mirror.episodes?["t5"] = 2
        let book = sync.openForCloud(), before = book.items
        XCTAssertNil(before[key(5, 2)]); XCTAssertEqual(before[key(5)]?.v.isNull, false)
        for n in 101...103 { LinkSync.merge(book, sync.choices, [key(n): off(LinkSync.now)], now: LinkSync.now) }
        library.saveNow(); sync.closeForCloud(); sync.startAgain()
        let now = sync.openForCloud().items
        XCTAssertEqual(now[key(5, 2)]?.v.isNull, false); XCTAssertEqual(now[key(5)]?.v.isNull, true); XCTAssertEqual(now[key(5)]?.byHand, false)
        XCTAssertEqual(Set(now.filter { before[$0.key] != $0.value }.keys), [key(5), key(5, 2), key(101), key(102), key(103)])
    }

    /// BUG 884: a series taken off by hand elsewhere, at another episode than here, goes here too, and the others hear of it. Not when it only moved
    /// on, or when somebody watched it after that. The app's own rows are in SyncLookTests.
    func testASeriesTakenOffElsewhereAtAnotherEpisode() {
        func key(_ n: Int, _ episode: Int) -> String { "watch|s\(n)|s\(n):\(episode)" }
        func row(_ at: Double) -> LinkItem { LinkItem(at: at, v: .object(["name": .string("Made up")])) }
        func comesIn(_ items: [String: LinkItem]) { LinkSync.merge(sync.openForCloud(), sync.choices, items, now: LinkSync.now); library.saveNow(); sync.closeForCloud(); sync.startAgain() }
        func here() -> [String] { library.mirror.places.filter { $0.hasPrefix("s") }.map { "\($0):\(library.mirror.episodes?[$0] ?? 0)" }.sorted() }
        let now = LinkSync.now - minute
        comesIn([key(1, 2): row(at), key(2, 2): row(now + 1000), key(3, 2): row(at), key(4, 2): row(at)])
        comesIn([key(1, 1): off(now), key(2, 1): off(now), key(3, 1): LinkItem(at: now, v: .null), key(4, 1): off(now), key(4, 3): row(now)])
        XCTAssertEqual(here(), ["s2:2", "s3:2", "s4:3"])
        let items = sync.openForCloud().items
        XCTAssertEqual(items[key(1, 2)], off(now - 1)); XCTAssertEqual(items[key(2, 2)]?.v.isNull, false); XCTAssertEqual(items[key(3, 2)]?.v.isNull, false)
        // From before it was taken off, but only heard now. Then watched again.
        comesIn([key(1, 3): row(now - 1000)])
        XCTAssertEqual(sync.openForCloud().items[key(1, 3)], off(now - 1)); XCTAssertEqual(here(), ["s2:2", "s3:2", "s4:3"])
        comesIn([key(1, 3): row(now + 2000)])
        XCTAssertEqual(here(), ["s1:3", "s2:2", "s3:2", "s4:3"])
    }

    /// BUG 1221: a removal first comes from an app that doesn't pass on that it was made by hand, then from one that does.
    func testByHandOnlyHeardLater() {
        func key(_ episode: Int) -> String { "watch|s1|s1:\(episode)" }
        let now = LinkSync.now - minute, book = sync.openForCloud()
        LinkSync.merge(book, sync.choices, [key(2): LinkItem(at: at, v: .object(["name": .string("Made up")]))], now: LinkSync.now)
        LinkSync.merge(book, sync.choices, [key(1): LinkItem(at: now, v: .null)], now: LinkSync.now)
        XCTAssertTrue(library.mirror.places.contains("s1"))
        LinkSync.merge(book, sync.choices, [key(1): off(now)], now: LinkSync.now)
        XCTAssertFalse(library.mirror.places.contains("s1"))
        XCTAssertEqual(book.items[key(2)], off(now - 1)); XCTAssertEqual(book.items[key(1)], off(now))
    }

    /// How much room the book takes with many titles past the end. UserDefaults has 1 MB on the Apple TV.
    func testTheBookStaysSmall() throws {
        for count in [2000, 5000] {
            let rows = (0..<count).map { n in ("watch|tt\(10_000_000 + n * 7919 % 9_000_000)|tt\(10_000_000 + n * 7919 % 9_000_000)", LinkItem(at: at - Double(n * 7_654_321 % 900_000_007), v: .object(["name": .string("Made up \(n)")]))) }
            LinkSync.merge(sync.openForCloud(), sync.choices, Dictionary(uniqueKeysWithValues: rows), now: LinkSync.now)
            library.saveNow(); sync.closeForCloud()
            let size = UserDefaults.standard.data(forKey: "harbor.p.one.link.book")?.count ?? 0
            print("\(count) titles: book \(size / 1024) KB, \(sync.openForCloud().hid.count) past the end")
            XCTAssertLessThan(size, 200 * 1024); XCTAssertLessThanOrEqual(sync.openForCloud().hid.count, LinkSync.maxItems)
        }
    }

    /// A first sync with everything in it: how much room the note takes, and that it stays within its limit.
    func testTheNoteStaysSmall() throws {
        let row = LinkValue.object(["type": .string("series"), "name": .string("Made up title"), "poster": .string("https://image.tmdb.org/t/p/w500/abc.jpg")])
        for count in [2000, 30_000] {
            let time = ContinuousClock().measure {
                LinkSync.merge(sync.openForCloud(), sync.choices, Dictionary(uniqueKeysWithValues: (0..<count).map { ("watchlist|tt9\($0 + count)", LinkItem(at: at + Double($0), v: row)) }), now: LinkSync.now)
            }
            let size = UserDefaults.standard.data(forKey: note())?.count ?? 0
            print("\(count) titles: note \(size / 1024) KB, taken in within \(time)")
            XCTAssertLessThanOrEqual(size, 100 * 1024)
        }
    }
}
