import XCTest
@testable import Harbor

/// BUG 788, the tester's own cases: the copy of the library that is saved along. In made-up profiles of its own.
@MainActor
final class Chat6CopyTVTests: XCTestCase {
    private var library: LibraryStore { .shared }
    private var settings: AppSettings { .shared }
    private var own = "", made = ""
    private func film(_ n: Int) -> MediaItem { MediaItem(id: "tt77\(100_000 + n)", type: .movie, title: "Made-up Film \(n)") }
    private var main: URL { DiskCache.data.directory.appendingPathComponent(library.file) }
    private var copy: URL { DiskCache.data.directory.appendingPathComponent(DiskCache.copy(library.file)) }
    private func held(_ url: URL) -> Int? { (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(StremioLibraryMirror.self, from: $0) }?.items.values.filter(\.isBookmarked).count }

    override func setUp() async throws {
        own = settings.activeProfileID
        made = settings.addProfile(name: "Made up").id
        try await open(made)
    }
    override func tearDown() async throws { try await open(own); settings.deleteProfile(id: made) }
    private func open(_ id: String) async throws {
        settings.switchProfile(to: id)
        for _ in 0..<100 where !library.file.hasPrefix(id) { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertTrue(library.file.hasPrefix(id))
    }
    /// Closed without another save, changed on the disk, opened again.
    private func reopen(_ change: () throws -> Void = {}) async throws {
        library.saveNow(); try change(); library.file = ""
        NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
        for _ in 0..<100 where !library.file.hasPrefix(made) { try await Task.sleep(for: .milliseconds(50)) }
    }

    func testDamagedInManyWaysAndTheFirstSaveKeepsTheCopy() async throws {
        for n in 1...20 { library.add(film(n)) }
        library.markWatched(item: film(1), episode: nil, watched: true)
        library.saveNow()
        let whole = try Data(contentsOf: main), url = main
        XCTAssertEqual(held(main), 20); XCTAssertEqual(held(copy), 20)
        let bad: [(String, Data)] = [("empty", Data()), ("one byte", whole.prefix(1)), ("half", whole.prefix(whole.count / 2)), ("last byte gone", whole.dropLast()),
                                     ("zeros", Data(count: whole.count)), ("another shape", Data("[]".utf8)), ("a word", Data("null".utf8))]
        for (what, data) in bad {
            try await reopen { try Data(data).write(to: url) }
            XCTAssertTrue(library.isLost, "read from the copy, so the sync looks first: " + what)
            library.saveNow()   // the first save after it
            XCTAssertEqual(held(main), 20, what); XCTAssertEqual(held(copy), 20, what)
            XCTAssertEqual(library.mirror.items[film(1).id]?.isWatchedTitle, true, what)
        }
        // The copy is the damaged one: the file counts, and the next save repairs the copy.
        let second = copy
        try await reopen { try Data("{".utf8).write(to: second) }
        library.saveNow()
        XCTAssertEqual(held(main), 20); XCTAssertEqual(held(copy), 20)
        library.isLost = false; library.saveNow()
        // Both damaged: a loss, as before.
        try await reopen { try Data("{".utf8).write(to: second); try Data("{".utf8).write(to: url) }
        XCTAssertTrue(library.isLost)
        library.isLost = false
    }

    /// Stopped between the two writes: the copy is one save behind. The file counts, and the next save makes both alike.
    func testStoppedBetweenTheTwoWrites() async throws {
        library.add(film(1)); library.saveNow()
        let old = try Data(contentsOf: copy), second = copy
        library.add(film(2))
        try await reopen { try old.write(to: second) }
        XCTAssertEqual(library.mirror.items[film(2).id]?.isBookmarked, true)
        library.saveNow()
        XCTAssertEqual(held(main), 2); XCTAssertEqual(held(copy), 2)
    }

    /// An older copy is all there is: one title was put on and one taken off after it. `again`: another profile is opened before the
    /// sync has handed back, which the builder names as a known limit when Pier is closed there.
    private func olderCopy(again: Bool) async throws -> (off: Bool, on: Bool, told: Bool) {
        let table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).filter { ["watch|", "watchlist|"].contains($0.key) }), book = LinkBook()
        library.isLost = false
        library.add(film(1)); library.saveNow(); LinkSync.look(book, table, now: LinkSync.now)
        let old = try Data(contentsOf: copy), url = main, second = copy
        try await Task.sleep(for: .milliseconds(1100))
        library.remove(film(1)); library.add(film(2)); library.saveNow(); LinkSync.look(book, table, now: LinkSync.now)
        try await reopen { try old.write(to: second); try Data().write(to: url) }
        if again { try await open(own); try await open(made) }
        LinkSyncTable.handBackLibrary(book)
        LinkSync.look(book, table, now: LinkSync.now); LinkSync.look(book, table, now: LinkSync.now)
        return (library.mirror.items[film(1).id]?.isBookmarked != true, library.mirror.items[film(2).id]?.isBookmarked == true, book.items["watchlist|" + film(1).id]?.v.isNull == false)
    }
    func testAnOlderCopy() async throws {
        let got = try await olderCopy(again: false)
        XCTAssertTrue(got.off, "taken off stays off"); XCTAssertTrue(got.on, "put on comes back"); XCTAssertFalse(got.told, "nobody hears it is back")
    }
    func testAnOlderCopyAndAnotherProfileInBetween() async throws {
        let got = try await olderCopy(again: true)
        print("CHAT6 788 older copy, another profile in between: stays off \(got.off), put on is back \(got.on), told to others \(got.told)")
        XCTAssertTrue(got.off, "taken off stays off"); XCTAssertTrue(got.on)
    }

    func testTakenOffStaysOff() async throws {
        for n in 1...20 { library.add(film(n)); library.markWatched(item: film(n), episode: nil, watched: true) }
        library.saveNow()
        for n in 1...20 { library.clearHistory(for: film(n)); library.remove(film(n)) }
        library.saveNow()
        let url = main, second = copy
        for (what, change) in [("untouched", {}), ("damaged", { try Data("{".utf8).write(to: url) }), ("gone", { try FileManager.default.removeItem(at: url) }), ("copy gone", { try FileManager.default.removeItem(at: second) })] as [(String, () throws -> Void)] {
            try await reopen(change)
            for n in 1...20 {
                XCTAssertNotEqual(library.mirror.items[film(n).id]?.isBookmarked, true, "\(what): \(n) is back on the list")
                XCTAssertNotEqual(library.mirror.items[film(n).id]?.isWatchedTitle, true, "\(what): \(n) is watched again")
            }
        }
    }

    func testTheOtherProfileIsUntouched() async throws {
        let other = settings.addProfile(name: "Another").id
        try await open(other); for n in 31...35 { library.add(film(n)) }; library.saveNow()
        let files = [main, copy]
        try await open(made)
        let before = try files.map { try Data(contentsOf: $0) }
        for n in 1...3 { library.add(film(n)) }
        let url = main
        try await reopen { try Data("{".utf8).write(to: url) }
        library.saveNow()
        XCTAssertNil(library.mirror.items[film(31).id], "nothing of the other one")
        XCTAssertEqual(try files.map { try JSONDecoder().decode(StremioLibraryMirror.self, from: Data(contentsOf: $0)).items.count }, [5, 5])
        XCTAssertEqual(try files.map { try Data(contentsOf: $0) }, before)
        // Mine is lost with its copy: the other one's copy isn't taken for it.
        let second = copy
        try await reopen { try Data("{".utf8).write(to: url); try FileManager.default.removeItem(at: second) }
        XCTAssertTrue(library.isLost); XCTAssertNil(library.mirror.items[film(31).id])
        library.isLost = false
        settings.deleteProfile(id: other)
    }

    func testHowLongASaveTakes() async throws {
        var mirror = StremioLibraryMirror()
        for n in 0..<5000 { mirror.items["tt77\(100_000 + n)"] = StremioLibraryItem(id: "tt77\(100_000 + n)", type: n % 3 == 0 ? "series" : "movie", name: "Made-up title number \(n)", removed: false, temp: false, now: StremioDate.string(Date()))
            mirror.watched["tt77\(100_000 + n)"] = Set((1...10).map { "tt77\(100_000 + n):1:\($0)" }) }
        func time(_ work: () -> Void) -> Double { let from = Date(); work(); return Date().timeIntervalSince(from) * 1000 }
        let name = made + "-chat6-time.json"; var once: [Double] = [], twice: [Double] = []
        for _ in 0..<10 { once.append(time { DiskCache.data.save(name, mirror) }); twice.append(time { _ = DiskCache.data.saveWithCopies([(name, mirror)]) }) }
        let size = (try? Data(contentsOf: DiskCache.data.directory.appendingPathComponent(name)).count) ?? 0
        DiskCache.data.remove(name); DiskCache.data.remove(DiskCache.copy(name))
        print(String(format: "CHAT6 788 5000 titles, %d KB: before %.0f ms, after %.0f ms (middle of 10), longest %.0f and %.0f", size / 1024, once.sorted()[5], twice.sorted()[5], once.max()!, twice.max()!))
        XCTAssertLessThan(twice.sorted()[5], once.sorted()[5] * 1.5 + 20)
    }

    /// Saves without end until the app is stopped from outside (CHAT6_STOP=write); the next run (read) must find a whole library.
    func testStoppedInTheMiddle() async throws {
        let mode = ProcessInfo.processInfo.environment["CHAT6_STOP"] ?? "", name = "chat6-stop.json"
        try XCTSkipUnless(["write", "read"].contains(mode), "only with a stop from outside")
        if mode == "read" {
            let got = DiskCache.data.loadEither(StremioLibraryMirror.self, name)?.value
            print("CHAT6 788 after the stop:", got?.items.count ?? -1, "file whole:", DiskCache.data.load(StremioLibraryMirror.self, name) != nil, "copy whole:", DiskCache.data.load(StremioLibraryMirror.self, DiskCache.copy(name)) != nil)
            XCTAssertGreaterThanOrEqual(got?.items.count ?? 0, 3000); return
        }
        var mirror = StremioLibraryMirror()
        for n in 0..<3000 { mirror.items["tt77\(100_000 + n)"] = StremioLibraryItem(id: "tt77\(100_000 + n)", type: "movie", name: "Made-up \(n)", removed: false, temp: false, now: StremioDate.string(Date())) }
        for n in 3000..<9000 { mirror.items["x\(n)"] = StremioLibraryItem(id: "x\(n)", type: "movie", name: "More", removed: false, temp: false, now: StremioDate.string(Date())); _ = DiskCache.data.saveWithCopies([(name, mirror)]); if n == 3000 { print("CHAT6 STOP NOW") } }
    }
}
