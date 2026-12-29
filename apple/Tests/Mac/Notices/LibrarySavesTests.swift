import XCTest

/// BUG 800: a save of a long library doesn't hold up the screen, and nothing of BUG 788 is lost for it.
@MainActor
final class LibrarySavesTests: XCTestCase {
    private var store: LibraryStore { .shared }
    private func film(_ id: String) -> MediaRef { MediaRef(metaId: id, type: "movie", videoId: id, name: id) }
    private func open(_ profile: String) { UserDefaults.standard.set(profile, forKey: ProfileSpace.activeKey); LibraryStore.useActiveProfile() }
    private func saved(_ id: String, in name: String? = nil) -> Double? {
        Storage.load([String: LibraryEntry].self, from: name ?? store.space.file(LibraryStore.file))?[id]?.progress?.position
    }
    private func play(_ id: String, at seconds: Double) { store.playbackProgress(media: film(id), position: seconds, duration: 6000) }
    /// Until the main thread has heard of the last save.
    private func settle() async { try? await Task.sleep(for: .milliseconds(600)); LibraryFiles.shared.finish(); try? await Task.sleep(for: .milliseconds(30)) }
    private func fillUp(_ count: Int = 1000, episodes: Int = 1) {
        store.merge(remote: (0..<count).map { n in LibraryEntry(id: "tt9\(n)", type: "movie", name: "Made up title \(n)", inWatchlist: true, watched: Set((1...episodes).map { "tt9\(n):1:\($0)" })) })
        store.flush()
    }

    override func setUp() async throws { open("saves-" + UUID().uuidString); UIApplication.shared.applicationState = .active }
    override func tearDown() async throws { UIApplication.shared.applicationState = .active; try? FileManager.default.removeItem(at: Storage.url("Profiles/" + store.space.id)); open(ProfileSpace.firstID) }

    /// The longest the main thread was busy while a scheduled save ran, against a save at once.
    func testAScheduledSaveLeavesTheScreenAlone() async {
        fillUp(5000, episodes: 20)
        let clock = ContinuousClock(), atOnce = clock.measure { store.flush() }
        play("tt1", at: 100)
        var longest = Duration.zero, last = clock.now
        let end = last + .milliseconds(400) + atOnce * 3
        while last < end {
            try? await Task.sleep(for: .milliseconds(1))
            let now = clock.now
            (longest, last) = (max(longest, now - last), now)
        }
        print("at once \(atOnce), longest stop \(longest)")
        XCTAssertLessThan(longest, atOnce / 3)
        await settle()
        XCTAssertEqual(saved("tt1"), 100)
        XCTAssertEqual(saved("tt1", in: Storage.goodCopy(store.space.file(LibraryStore.file))), 100, "the copy too")
    }

    func testTheNewestIsLast() async {
        fillUp()
        for n in 1...20 { play("tt1", at: Double(n * 100)); store.onceSaved {} ; if n % 7 == 0 { try? await Task.sleep(for: .milliseconds(20)) } }
        await settle()
        XCTAssertEqual(saved("tt1"), 2000)
        // Left while one is under way.
        play("tt1", at: 2100); store.onceSaved {}
        play("tt1", at: 2200); store.flush()
        XCTAssertEqual(saved("tt1"), 2200, "at once")
        await settle()
        XCTAssertEqual(saved("tt1"), 2200, "the older one didn't come after it")
        play("tt1", at: 2300); store.onceSaved {}
        store.clearAll()
        await settle()
        XCTAssertEqual(Storage.load([String: LibraryEntry].self, from: store.space.file(LibraryStore.file)), [:], "erased stays erased")
    }

    func testNotInFrontItIsWrittenAtOnce() {
        play("tt1", at: 100)
        UIApplication.shared.applicationState = .background
        var ran = false
        store.onceSaved { ran = true }
        XCTAssertTrue(ran); XCTAssertEqual(saved("tt1"), 100)
        store.playbackEnded(media: film("tt1"), position: 200, duration: 6000, finished: false)
        XCTAssertEqual(saved("tt1"), 200)
    }

    /// The sync book may only be written when the library's file has all of it (BUG 635).
    func testTheBookWaitsForTheLibrary() async {
        fillUp()
        play("tt1", at: 100)
        var held: Double??, times = 0
        store.onceSaved { held = self.saved("tt1"); times += 1 }
        XCTAssertNil(held, "not yet")
        play("tt1", at: 200)
        await settle()
        XCTAssertEqual(held, 200, "with what came meanwhile"); XCTAssertEqual(times, 1)
        store.onceSaved { times += 1 }
        XCTAssertEqual(times, 2, "nothing waits")
        play("tt1", at: 300)
        store.onceSaved { times += 1 }
        store.flush()
        XCTAssertEqual(times, 3, "before the profile changes")
    }

    func testAnotherProfileWhileOneIsUnderWay() async {
        fillUp()
        let first = store.space.id, file = store.space.file(LibraryStore.file)
        play("tt1", at: 100); store.onceSaved {}
        open("saves-" + UUID().uuidString)
        XCTAssertNil(store.entry("tt1")); XCTAssertEqual(saved("tt1", in: file), 100)
        let other = store.space.id
        play("tt2", at: 50); store.onceSaved {}
        open(first)
        XCTAssertEqual(store.entry("tt1")?.progress?.position, 100); XCTAssertNil(store.entry("tt2"))
        // Taken away with everything in it: nothing comes after.
        let folder = Storage.url("Profiles/" + other)
        Storage.remove("Profiles/" + other)
        await settle()
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
    }

    func testAFullPhoneKeepsTheBookWaiting() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["SMALL_DISK"] != nil)
        play("tt1", at: 100); store.flush()
        let filler = Storage.directory.appendingPathComponent("filler")
        defer { try? FileManager.default.removeItem(at: filler) }
        FileManager.default.createFile(atPath: filler.path, contents: nil)
        let file = try FileHandle(forWritingTo: filler)
        for size in [1 << 20, 1 << 12, 1] { while (try? file.write(contentsOf: Data(count: size))) != nil {} }
        try? file.close()
        play("tt1", at: 200)
        var told = 0
        store.onceSaved { told += 1 }
        await settle()
        XCTAssertEqual(saved("tt1"), 100); XCTAssertEqual(told, 0, "the book waits as well")
        XCTAssertFalse(store.flushWaiting())
        try FileManager.default.removeItem(at: filler)
        XCTAssertNil(UnsavedPlace.takeNotice("tt1"), "there is room again, so it is saved now")
        XCTAssertEqual(saved("tt1"), 200); XCTAssertEqual(told, 1)
    }

    // MARK: BUG 826, the next episode of many shows marked at once

    private func show(_ n: Int) -> MetaItem { MetaItem(id: "ttshow\(n)", type: "series", name: "Made up show \(n)") }
    private func mark(_ shows: Range<Int>, episode: Int = 1) { for n in shows { store.setWatched(true, meta: show(n), videoIds: ["ttshow\(n):1:\(episode)"]) } }
    /// What a new start would look for, by title.
    private func waiting(_ space: ProfileSpace) -> [String: String] { space.defaults.dictionary(forKey: "library.nextAfter") as? [String: String] ?? [:] }
    private func times(_ space: ProfileSpace) -> [String: Double] { space.defaults.dictionary(forKey: "library.nextAfter.at") as? [String: Double] ?? [:] }
    private func list(_ n: Int) -> MetaItem {
        var meta = show(n)
        meta.videos = (1...3).map { (e: Int) in Video(id: "ttshow\(n):1:\(e)", title: "Part \(e)", season: 1, episode: e, released: "2020-01-0\(e)T00:00:00.000Z") }
        return meta
    }
    private func find(_ n: Int) async { await store.findNext("ttshow\(n)", lookUp: { _, _ in self.list(n) }, downloaded: { _, _ in nil }) }
    private func next(_ n: Int, in name: String? = nil) -> String? {
        Storage.load([String: LibraryEntry].self, from: name ?? store.space.file(LibraryStore.file))?["ttshow\(n)"]?.progress?.videoId
    }

    func testManyShowsAtOnceAreWrittenOnce() async {
        final class Counter: @unchecked Sendable { var writes = 0 }
        let counter = Counter(), space = store.space
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: nil) { _ in counter.writes += 1 }
        defer { NotificationCenter.default.removeObserver(watch); space.defaults.removePersistentDomain(forName: space.suite) }
        let clock = ContinuousClock(), few = clock.measure { mark(0..<100) }, many = clock.measure { mark(100..<1100) }
        print("100 shows \(few), 1000 more \(many), written \(counter.writes) times")
        // Two for each show before. Its own Tasks look for the next ones; without a connection they find nothing and write nothing.
        await settle()
        XCTAssertLessThan(counter.writes, 20)
        XCTAssertEqual(waiting(space).count, 1100); XCTAssertEqual(times(space).count, 1100)
        // Found one after another.
        counter.writes = 0
        for n in 0..<1100 { await find(n) }
        await settle()
        XCTAssertLessThan(counter.writes, 40)
        XCTAssertEqual(waiting(space), [:]); XCTAssertEqual(times(space), [:])
        XCTAssertEqual(next(1099), "ttshow1099:1:2")
    }

    /// Whatever the files say when Pier is stopped, the next episode is in the library or still waited for.
    func testNothingIsLostWhenStopped() async throws {
        let space = store.space, file = space.file(LibraryStore.file)
        defer { space.defaults.removePersistentDomain(forName: space.suite) }
        mark(0..<3); store.flush()
        XCTAssertEqual(waiting(space), ["ttshow0": "ttshow0:1:1", "ttshow1": "ttshow1:1:1", "ttshow2": "ttshow2:1:1"])
        await find(0)
        XCTAssertNil(next(0), "not saved yet")
        XCTAssertNotNil(waiting(space)["ttshow0"], "so it is still waited for")
        // A new start reads it and finds it again.
        LibraryStore.useActiveProfile()
        await find(0); await settle()
        XCTAssertEqual(next(0), "ttshow0:1:2"); XCTAssertEqual(waiting(space).keys.sorted(), ["ttshow1", "ttshow2"])
        // Finished again after it was found and before that was saved: the newer one waits.
        await find(1); mark(1..<2, episode: 2); store.flush()
        XCTAssertEqual(waiting(space)["ttshow1"], "ttshow1:1:2")
    }

    func testAnotherProfileEraseAndDelete() async {
        let first = store.space, file = first.file(LibraryStore.file), old = store
        mark(0..<2)
        // The list comes when another profile is open.
        await store.findNext("ttshow0", lookUp: { _, _ in self.store.flush(); self.open("saves-" + UUID().uuidString); return self.list(0) }, downloaded: { _, _ in nil })
        let other = store.space
        await settle()
        XCTAssertEqual(waiting(first).count, 2, "both wait for that profile"); XCTAssertEqual(waiting(other), [:]); XCTAssertNil(store.entry("ttshow0"))
        open(first.id)
        await find(0); await settle()
        XCTAssertEqual(next(0, in: file), "ttshow0:1:2"); XCTAssertEqual(waiting(first), ["ttshow1": "ttshow1:1:1"])
        // Erased: nothing is left to look for, and nothing comes back.
        store.clearAll()
        await find(1); await settle()
        XCTAssertNil(store.entry("ttshow1")); XCTAssertEqual(waiting(first), [:])
        // Deleted while its lists are still being asked for.
        mark(5..<8)
        await store.findNext("ttshow5", lookUp: { _, _ in
            self.store.flush(); self.open(other.id)
            UserDefaults.standard.removePersistentDomain(forName: first.suite); Storage.remove("Profiles/" + first.id)
            return self.list(5)
        }, downloaded: { _, _ in nil })
        await old.findWaitingNext()
        await settle()
        XCTAssertEqual(waiting(first), [:]); XCTAssertEqual(times(first), [:])
        XCTAssertFalse(FileManager.default.fileExists(atPath: Storage.url("Profiles/" + first.id).path))
        other.defaults.removePersistentDomain(forName: other.suite)
    }
}
