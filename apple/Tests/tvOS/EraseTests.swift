import XCTest
@testable import Harbor

/// Signing out, a sign-in that is turned down and an emptied cache change this Apple TV only (BUG 91), and putting settings back
/// takes no more than the screen says (BUG 92). In a profile of its own; nothing outside answers.
@MainActor
final class EraseTests: XCTestCase {
    private var library: LibraryStore { .shared }
    private var settings: AppSettings { .shared }
    private var own = "", made = "", id = ""
    private var show: MediaItem { MediaItem(id: id, type: .series, title: "Made-up Show") }
    private func video(_ n: Int) -> String { "\(id):1:\(n)" }
    private var episodes: [Episode] { (1...6).map { Episode(id: video($0), title: "", season: 1, number: $0) } }
    private var listed: String { "watchlist|" + id }
    private var next: String { "watch|\(id)|\(video(2))" }

    override func setUp() async throws {
        id = "tt9996\(Int.random(in: 1000...9999))"
        own = settings.activeProfileID
        made = settings.addProfile(name: "Made up").id
        settings.switchProfile(to: made)
        try await settle()
    }
    override func tearDown() async throws {
        settings.switchProfile(to: own)
        settings.deleteProfile(id: made)
        for _ in 0..<60 where !library.file.hasPrefix(own) { try await Task.sleep(for: .milliseconds(50)) }
    }
    private func settle() async throws {
        for _ in 0..<60 where !library.file.hasPrefix(made) { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertTrue(library.file.hasPrefix(made))
    }
    /// Closed and opened again: both the library and what the sync knows are read from the device.
    private func reopen(emptied: Bool = false) async throws {
        let url = DiskCache.data.directory.appendingPathComponent(library.file)
        library.saveNow()
        if emptied { try FileManager.default.removeItem(at: url); DiskCache.data.remove(DiskCache.copy(library.file)) }
        library.file = ""   // so that it isn't saved again first
        NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
        try await settle()
    }
    /// One look of the sync, as for the Pier account and for a phone that asks.
    private func look() -> [String: LinkItem] {
        let items = RemoteSync.shared.openForCloud().book.items
        RemoteSync.shared.closeForCloud()
        return items
    }
    private func answer() {
        var record = StremioLibraryItem(id: id, type: "series", name: "Made-up Show", removed: false, temp: false, now: StremioDate.string(Date().addingTimeInterval(-3600)))
        record.state.lastWatched = record.mtime
        (record.state.videoID, record.state.timeOffset, record.state.duration) = (video(1), 2_950_000, 3_000_000)
        library.mirror.items[id] = record
        library.lastPull = Date()
        library.changed()
    }
    /// Signed in, with a title on the watchlist whose second episode is up next. The sync has seen both.
    private func start(signedIn: Bool = true) async throws {
        _ = look()
        if signedIn {
            settings[.stremioSession] = StremioSession(authKey: "made-up", user: StremioUser(id: "made-up", email: "made-up@example.com"))
            library.file = ""
            NotificationCenter.default.post(name: .stremioSessionChanged, object: nil)
            try await settle()
        }
        answer()
        library.registerEpisodes(for: show, episodes: episodes)
        let items = look()
        for key in [listed, next] { XCTAssertEqual(items[key]?.v.isNull, false, key) }
    }
    private func assertNothingTold(_ what: String, line: UInt = #line) {
        let items = look(), again = look()
        for key in [listed, next] {
            XCTAssertEqual(items[key]?.v.isNull, false, "\(what): told the other devices to remove \(key)", line: line)
            XCTAssertEqual(again[key]?.v.isNull, false, "\(what), second look: \(key)", line: line)
        }
    }
    private func gone() async throws {
        for _ in 0..<60 where library.mirror.items[id] != nil { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertNil(library.mirror.items[id], "the library copy leaves this profile")
    }

    // MARK: Signed out

    func testSignedOutByHand() async throws {
        try await start()
        StremioAccount.shared.signOut()
        try await gone()
        assertNothingTold("signed out")
        try await reopen()
        assertNothingTold("signed out and opened again")
    }
    func testSignedOutAndClosedRightAfter() async throws {
        try await start()
        StremioAccount.shared.signOut()
        try await gone()
        try await reopen()
        assertNothingTold("signed out and closed")
    }
    /// The account's answer brings the title back without its episodes, before the sync has looked.
    func testSignedOutAndInAgainBeforeALook() async throws {
        try await start()
        StremioAccount.shared.signOut()
        try await gone()
        settings[.stremioSession] = StremioSession(authKey: "made-up-2", user: StremioUser(id: "made-up", email: "made-up@example.com"))
        NotificationCenter.default.post(name: .stremioSessionChanged, object: nil)
        for _ in 0..<60 where library.mirror.account != "made-up" { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(library.mirror.account, "made-up")
        answer()
        try await reopen()
        assertNothingTold("signed out and in again")
    }

    // MARK: Another account

    /// A whole library, not one title: all of it leaves this screen with the account.
    private func fill() -> [String] {
        let ids = (1...5).map { "\(id)\($0)" }
        for one in ids {
            library.mirror.items[one] = StremioLibraryItem(id: one, type: "movie", name: "Made-up Film", removed: false, temp: false, now: StremioDate.string(Date().addingTimeInterval(-3600)))
        }
        library.changed()
        let keys = ids.map { "watchlist|" + $0 }, items = look()
        XCTAssertEqual(keys.filter { items[$0]?.v.isNull != false }, [])
        return keys + [listed, next]
    }
    private func assertNoneTold(_ keys: [String], _ what: String, line: UInt = #line) {
        for time in ["first", "second"] {
            let items = look()
            XCTAssertEqual(keys.filter { items[$0]?.v.isNull != false }, [], "\(what), \(time) look: told as taken off", line: line)
        }
    }
    private func change(answers: Bool) async throws {
        settings[.stremioSession] = StremioSession(authKey: "made-up-other", user: StremioUser(id: "made-up-other", email: "other@example.com"))
        NotificationCenter.default.post(name: .stremioSessionChanged, object: nil)
        for _ in 0..<60 where library.mirror.account != "made-up-other" { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(library.mirror.account, "made-up-other")
        XCTAssertNil(library.mirror.items[id])
        if answers { theirs() }
    }
    private func theirs() {
        library.mirror.items["tt99990001"] = StremioLibraryItem(id: "tt99990001", type: "movie", name: "Another Film", removed: false, temp: false, now: StremioDate.string(Date().addingTimeInterval(-7200)))
        library.lastPull = Date()
        library.changed()
    }
    func testSignedOutWithAWholeLibrary() async throws {
        try await start()
        let keys = fill()
        StremioAccount.shared.signOut()
        try await gone()
        assertNoneTold(keys, "signed out")
        try await reopen()
        assertNoneTold(keys, "signed out and opened again")
    }
    func testAnotherAccount() async throws {
        try await start()
        let keys = fill()
        try await change(answers: false)
        assertNoneTold(keys, "another account")
        theirs()
        assertNoneTold(keys, "another account that answered")
        try await reopen()
        library.lastPull = Date()
        assertNoneTold(keys, "another account, opened again")
    }
    func testAnotherAccountThatAnswersAndIsClosedBeforeALook() async throws {
        try await start()
        let keys = fill()
        try await change(answers: true)
        try await reopen()
        library.lastPull = Date()
        assertNoneTold(keys, "another account, answered and closed")
    }

    // MARK: Turned down

    func testSignInTurnedDown() async throws {
        try await start()
        await StremioAccount.shared.refreshUser { _ in throw StremioAPI.Failure(message: "Session does not exist") }
        XCTAssertFalse(StremioAccount.shared.isSignedIn)
        XCTAssertTrue(StremioAccount.shared.isRejected)
        assertNothingTold("turned down")
        try await reopen()
        XCTAssertNotNil(library.mirror.items[id], "the library stays")
        assertNothingTold("turned down and opened again")
    }
    func testNoConnectionSignsNobodyOut() async throws {
        try await start()
        await StremioAccount.shared.refreshUser { _ in throw URLError(.notConnectedToInternet) }
        XCTAssertTrue(StremioAccount.shared.isSignedIn)
        try await reopen()
        assertNothingTold("no connection")
    }

    // MARK: Emptied by tvOS

    func testEmptiedWithoutAConnection() async throws {
        try await start()
        try await reopen(emptied: true)
        assertNothingTold("emptied")
        try await reopen()
        assertNothingTold("emptied and opened again")
    }
    func testEmptiedAndTheAccountAnswersFirst() async throws {
        try await start()
        try await reopen(emptied: true)
        answer()
        assertNothingTold("emptied, the account answered first")
    }
    func testEmptiedAnsweredAndClosedBeforeALook() async throws {
        try await start()
        try await reopen(emptied: true)
        answer()
        try await reopen()
        library.lastPull = Date()
        assertNothingTold("emptied, answered and closed")
    }
    func testEmptiedAndNeverSignedIn() async throws {
        try await start(signedIn: false)
        try await reopen(emptied: true)
        assertNothingTold("emptied, never signed in")
    }

    // MARK: Taken off in Stremio itself (BUG 112)

    /// The account's own record, changed a moment from now.
    private func remote(_ change: (inout StremioLibraryItem) -> Void) async throws -> StremioLibraryItem {
        var record = library.mirror.items[id]!
        try await Task.sleep(for: .milliseconds(30))
        record.mtime = StremioDate.string()
        change(&record)
        try await Task.sleep(for: .milliseconds(30))
        return record
    }
    private func milliseconds(_ text: String) -> Double { ((StremioDate.parse(text)?.timeIntervalSince1970 ?? 0) * 1000).rounded() }
    /// Listed in one answer of the account and seen by the sync.
    private func startListed() async throws {
        try await start()
        library.merge([library.mirror.items[id]!])
        _ = look()
    }
    private func assertOffHereOnly(_ what: String, line: UInt = #line) {
        XCTAssertFalse(library.own.watchlist.contains { $0.id == id }, what, line: line)
        assertNothingTold(what, line: line)
    }
    private func takenOffThere(temp: Bool) async throws {
        try await startListed()
        let known = look()[listed]!.at
        let off = try await remote { ($0.removed, $0.temp) = (true, temp) }
        library.merge([off])
        XCTAssertFalse(library.own.watchlist.contains { $0.id == id })
        for time in ["first", "second"] {
            let items = look()
            XCTAssertEqual(items[listed]?.v.isNull, true, time)
            XCTAssertEqual(items[listed]?.at, milliseconds(off.mtime), "Stremio's own time, \(time) look")
            XCTAssertEqual(items[next]?.v.isNull, false, "its place stays, \(time) look")
        }
        XCTAssertGreaterThan(milliseconds(off.mtime), known)
        XCTAssertTrue(library.own.continueWatching.contains { $0.item.id == id }, "its place stays here")
        // The same answer again, and a new start.
        library.merge([off])
        try await reopen()
        library.lastPull = Date()
        XCTAssertEqual(look()[listed]?.at, milliseconds(off.mtime))
        XCTAssertEqual(look()[next]?.v.isNull, false)
    }
    func testTakenOffInStremioKeepsItsTime() async throws { try await takenOffThere(temp: false) }
    /// As another Pier writes it.
    func testTakenOffByAnotherPierThroughStremioKeepsItsTime() async throws { try await takenOffThere(temp: true) }
    func testClosedBeforeTheSyncHasLooked() async throws {
        try await startListed()
        let off = try await remote { $0.removed = true }
        library.merge([off])
        try await reopen()
        library.lastPull = Date()
        XCTAssertEqual(look()[listed]?.at, milliseconds(off.mtime))
        XCTAssertEqual(look()[listed]?.v.isNull, true)
    }
    func testTheFirstAnswerTakesNothingOff() async throws {
        try await start()
        library.merge([try await remote { $0.removed = true }])
        assertOffHereOnly("the first answer")
    }
    func testOnlyWatchedIsNoRemoval() async throws {
        try await startListed()
        library.merge([try await remote { $0.temp = true }])
        assertOffHereOnly("removed: false, temp: true")
    }
    func testMissingInAnAnswerIsNoRemoval() async throws {
        try await startListed()
        library.merge([])
        assertNothingTold("missing")
        library.merge([try await remote { $0.removed = true }])
        assertOffHereOnly("not listed at the last answer")
    }
    func testWithoutAUsableTimeNobodyIsTold() async throws {
        try await startListed()
        library.merge([try await remote { ($0.removed, $0.mtime) = (true, "soon") }])
        assertOffHereOnly("no time")
    }
    func testNotLaterThanTheLastAnswerIsNoRemoval() async throws {
        try await startListed()
        let before = library.mirror.items[id]!.mtime
        library.merge([try await remote { ($0.removed, $0.mtime) = (true, before) }])
        assertOffHereOnly("the same time")
    }
    /// The desktop's repair of a wrong entry: an anime's episode under an IMDb title, marked removed. Nobody took that off.
    func testTheAnimeRepairIsNoRemoval() async throws {
        for (n, video) in ["kitsu:1:2", "mal:1:2", "anilist:1", "anidb:1:2"].enumerated() {
            let one = id + "\(n + 1)", key = "watchlist|" + one
            var record = StremioLibraryItem(id: one, type: n == 2 ? "movie" : "series", name: "Made-up", removed: false, temp: false, now: StremioDate.string(Date().addingTimeInterval(-3600)))
            library.merge([record])
            XCTAssertEqual(look()[key]?.v.isNull, false, video)
            for temp in [false, true] {
                record.mtime = StremioDate.string()
                (record.removed, record.temp, record.state.videoID) = (true, temp, video)
                library.merge([record])
                XCTAssertTrue(library.own.watchlist.contains { $0.id == one }, video)
                XCTAssertEqual(look()[key]?.v.isNull, false, video)
            }
            // Taken off by a person after that.
            try await Task.sleep(for: .milliseconds(30))
            (record.mtime, record.state.videoID) = (StremioDate.string(), nil)
            library.merge([record])
            XCTAssertEqual(look()[key]?.v.isNull, true, video)
            XCTAssertEqual(look()[key]?.at, milliseconds(record.mtime), video)
        }
    }
    /// That record has no place any more. On the list here, the place stays; not on it, no other device hears that it is over.
    func testTheAnimeRepairEndsNoPlace() async throws {
        try await startListed()
        func repair(_ record: inout StremioLibraryItem) { (record.removed, record.state.videoID, record.state.timeOffset) = (true, "kitsu:1:2", 0) }
        library.merge([try await remote(repair)])
        XCTAssertTrue(library.own.continueWatching.contains { $0.item.id == id })
        XCTAssertEqual(look()[next]?.v.isNull, false)

        let one = id + "9", place = "watch|\(one)|\(one)"
        var record = StremioLibraryItem(id: one, type: "movie", name: "Made-up", removed: true, temp: true, now: StremioDate.string(Date().addingTimeInterval(-3600)))
        (record.state.videoID, record.state.timeOffset, record.state.duration) = (one, 600_000, 3_000_000)
        library.merge([library.mirror.items[id]!, record])
        XCTAssertEqual(look()[place]?.v.isNull, false)
        record.mtime = StremioDate.string()
        repair(&record)
        library.merge([library.mirror.items[id]!, record])
        for time in ["first", "second"] { XCTAssertEqual(look()[place]?.v.isNull, false, "\(time) look") }
    }
    /// Put back in Pier on another device after it was taken off in Stremio.
    func testANewerChoiceElsewhereWins() async throws {
        try await startListed()
        let off = try await remote { $0.removed = true }, later = LinkSync.now
        let sync = RemoteSync.shared.openForCloud()
        LinkSync.merge(sync.book, sync.table, [listed: LinkItem(at: later, v: .object(["type": .string("series"), "name": .string("Made-up Show"), "poster": .string("")]))], now: later)
        RemoteSync.shared.closeForCloud()
        XCTAssertGreaterThan(later, milliseconds(off.mtime))
        library.merge([off])
        XCTAssertEqual(look()[listed]?.v.isNull, false)
        XCTAssertEqual(look()[listed]?.at, later)
    }
    func testBackOnTheListHereBeforeALook() async throws {
        try await startListed()
        library.merge([try await remote { $0.removed = true }])
        library.add(show)
        XCTAssertEqual(look()[listed]?.v.isNull, false)
        library.remove(show)
        let before = LinkSync.now
        XCTAssertEqual(look()[listed]?.v.isNull, true)
        XCTAssertGreaterThanOrEqual(look()[listed]?.at ?? 0, before - 1000, "by hand it counts from now")
    }
    /// Signed out and in again: the account answers for the first time again.
    func testASignOutForgetsWhatWasListed() async throws {
        try await startListed()
        let off = try await remote { $0.removed = true }
        StremioAccount.shared.signOut()
        try await gone()
        settings[.stremioSession] = StremioSession(authKey: "made-up-2", user: StremioUser(id: "made-up", email: "made-up@example.com"))
        NotificationCenter.default.post(name: .stremioSessionChanged, object: nil)
        for _ in 0..<60 where library.mirror.account != "made-up" { try await Task.sleep(for: .milliseconds(50)) }
        library.merge([off])
        library.lastPull = Date()
        assertOffHereOnly("signed out and in")
    }
    /// A film that was finished in Stremio leaves Continue Watching here. Nobody took it off.
    func testAPlaceThatEndsInStremioIsNotTold() async throws {
        try await start()
        let film = id + "7", place = "watch|\(film)|\(film)"
        var record = StremioLibraryItem(id: film, type: "movie", name: "Made-up Film", removed: true, temp: true, now: StremioDate.string(Date().addingTimeInterval(-3600)))
        record.state.lastWatched = record.mtime
        (record.state.videoID, record.state.timeOffset, record.state.duration) = (film, 600_000, 3_000_000)
        library.merge([record])
        XCTAssertEqual(look()[place]?.v.isNull, false)
        record.mtime = StremioDate.string()
        (record.state.flaggedWatched, record.state.timesWatched) = (1, 1)
        library.merge([record])
        XCTAssertFalse(library.own.continueWatching.contains { $0.item.id == film })
        XCTAssertEqual(look()[place]?.v.isNull, false)
        XCTAssertEqual(look()[place]?.v.isNull, false)
    }
    /// Deleted in Stremio long ago, with a place in it: it doesn't turn up here now.
    func testATitleDeletedLongAgoStaysAway() async throws {
        try await start()
        var record = StremioLibraryItem(id: id + "8", type: "movie", name: "Made-up Film", removed: true, temp: false, now: StremioDate.string(Date().addingTimeInterval(-86_400)))
        record.state.lastWatched = record.mtime
        (record.state.videoID, record.state.timeOffset, record.state.duration) = (record.id, 600_000, 3_000_000)
        library.merge([record])
        library.merge([record])
        XCTAssertFalse(library.own.continueWatching.contains { $0.item.id == record.id })
    }

    // MARK: By hand

    private func takeOff() { library.remove(show); library.clearHistory(for: show) }
    func testTakenOffByHandGoesEverywhere() async throws {
        try await start()
        takeOff()
        let items = look()
        for key in [listed, next] { XCTAssertEqual(items[key]?.v.isNull, true, key) }
    }
    func testTakenOffByHandAndClosedRightAfter() async throws {
        try await start()
        takeOff()
        try await reopen()
        let items = look()
        for key in [listed, next] { XCTAssertEqual(items[key]?.v.isNull, true, key) }
    }
    /// Its time is set back to when that was done; the mark stays.
    func testAPlaceTakenOffByHandSaysSo() async throws {
        try await start()
        takeOff()
        let sync = RemoteSync.shared.openForCloud()
        RemoteSync.shared.closeForCloud()
        XCTAssertEqual([listed, next].map { sync.book.items[$0]?.byHand }, [true, true])
        let before = sync.book.items.mapValues { LinkItem(at: $0.at - 1, v: $0.v) }
        sync.book.items[next]?.at += 5000
        LinkSyncTable.dateWatching(sync.book, before: before)
        XCTAssertEqual(sync.book.items[next]?.byHand, true)
    }
    func testTakenOffByHandAfterTheCacheWasEmptied() async throws {
        try await start()
        try await reopen(emptied: true)
        answer()
        library.registerEpisodes(for: show, episodes: episodes)
        assertNothingTold("emptied")
        takeOff()
        let items = look()
        XCTAssertEqual(items[listed]?.v.isNull, true)
        XCTAssertEqual(items.filter { $0.key.hasPrefix("watch|\(id)|") && !$0.value.v.isNull }.map(\.key), [])
    }

    /// The list that is told ends at a hundred. What newer titles push off it, nobody took off.
    func testPushedOffTheEndIsNotTakenOff() async throws {
        _ = look()
        func watched(_ n: Int, _ ago: TimeInterval) -> String {
            let one = "\(id)\(100 + n)"
            var record = StremioLibraryItem(id: one, type: "movie", name: "Made-up Film", removed: false, temp: false, now: StremioDate.string(Date().addingTimeInterval(-ago)))
            record.state.lastWatched = record.mtime
            (record.state.videoID, record.state.timeOffset, record.state.duration) = (one, 600_000, 3_000_000)
            library.mirror.items[one] = record
            return "watch|\(one)|\(one)"
        }
        let keys = (0..<100).map { watched($0, 3600 + Double($0) * 60) }
        library.changed()
        XCTAssertEqual(keys.filter { look()[$0]?.v.isNull != false }, [])
        let new = watched(100, 60)
        library.changed()
        let items = look()
        XCTAssertEqual(items[new]?.v.isNull, false)
        XCTAssertEqual(keys.filter { items[$0]?.v.isNull != false }, [], "told as taken off")
    }

    // MARK: From another device

    private func receive(_ keys: [String], at: Double) {
        let sync = RemoteSync.shared.openForCloud()
        LinkSync.merge(sync.book, sync.table, Dictionary(uniqueKeysWithValues: keys.map { ($0, LinkItem(at: at, v: .null)) }), now: LinkSync.now)
        RemoteSync.shared.closeForCloud()
    }
    func testOneTitleTakenOffElsewhereGoesHereAndToStremio() async throws {
        try await start()
        receive([listed, next], at: LinkSync.now)
        XCTAssertEqual(library.mirror.items[id]?.removed, true)
        XCTAssertNotNil(library.mirror.dirty[id], "on its way to the person's own Stremio account")
        XCTAssertFalse(library.own.continueWatching.contains { $0.item.id == id })
    }
    /// An older version elsewhere signed out of Stremio and says that everything was taken off (BUG 91).
    func testEverythingTakenOffElsewhereAtOnceStays() async throws {
        try await start()
        let ids = (1...6).map { "\(id)\($0)" }
        for one in ids {
            library.mirror.items[one] = StremioLibraryItem(id: one, type: "movie", name: "Made-up Film", removed: false, temp: false, now: StremioDate.string(Date().addingTimeInterval(-3600)))
        }
        library.changed()
        _ = look()
        library.mirror.dirty = [:]
        let sent = LinkSync.now
        receive(([id] + ids).map { "watchlist|" + $0 }, at: sent)
        func assertUntouched(_ when: String, line: UInt = #line) {
            XCTAssertEqual(ids.filter { library.mirror.items[$0]?.removed != false }, [], "taken off here, " + when, line: line)
            XCTAssertEqual(ids.filter { library.mirror.dirty[$0] != nil }, [], "on their way to the person's own Stremio account, " + when, line: line)
        }
        assertUntouched("at once")
        // The next start, and the same removals again, now in parts.
        try await reopen()
        _ = look()
        receive(["watchlist|" + ids[0]], at: sent)
        assertUntouched("after a start")
        // Signed out and in again: the account answers with what it still has.
        let account = ids.compactMap { library.mirror.items[$0] }
        StremioAccount.shared.signOut()
        try await gone()
        _ = look()
        receive(ids.map { "watchlist|" + $0 }, at: sent)
        settings[.stremioSession] = StremioSession(authKey: "made-up-2", user: StremioUser(id: "made-up", email: "made-up@example.com"))
        NotificationCenter.default.post(name: .stremioSessionChanged, object: nil)
        for _ in 0..<60 where library.mirror.account != "made-up" { try await Task.sleep(for: .milliseconds(50)) }
        for record in account { library.mirror.items[record.id] = record }
        library.lastPull = Date()
        library.changed()
        _ = look()
        receive(ids.map { "watchlist|" + $0 }, at: sent)
        _ = look()
        assertUntouched("signed in again")
        // By hand it still goes, here and to the account.
        library.remove(MediaItem(id: ids[0], type: .movie, title: "Made-up Film"))
        library.remove(MediaItem(id: ids[1], type: .movie, title: "Made-up Film"))
        let items = look()
        for one in ids.prefix(2) {
            XCTAssertEqual(items["watchlist|" + one]?.v.isNull, true)
            XCTAssertNotNil(library.mirror.dirty[one])
        }
        XCTAssertEqual(ids.prefix(2).map { items["watchlist|" + $0]?.byHand }, [true, true])
    }

    // MARK: Reset settings

    /// "Sign-ins, API keys, add-ons, servers, playlists and favorites stay."
    func testResettingSettingsKeepsWhatItSays() {
        let defaults = UserDefaults.standard
        func key(_ name: String) -> String { "harbor.p.\(made).\(name)" }
        let kept = ["ownServers", "foreign.addons", "videoSites", "books.shelf", "trackers.outbox", "link.book", "addons.installed", "keys.tmdb", "iptv.playlists", "sports.favorites", SettingKey<String>.homeTiles.name, SettingKey<[SublingPreset]>.sublingPresets.name]
        for name in kept + ["player.volume"] { defaults.set(Data("[]".utf8), forKey: key(name)) }
        SettingsReset.resetActiveProfile()
        XCTAssertEqual(kept.filter { defaults.data(forKey: key($0)) == nil }, [], "gone, and so removed on the other devices too")
        XCTAssertNil(defaults.data(forKey: key("player.volume")), "a preference goes back")
    }

    // MARK: Films the account only marks as watched

    private var movie: MediaItem { MediaItem(id: id, type: .movie, title: "Made-up Film") }
    private var isTicked: Bool { library.isWatched(item: movie, episode: nil) }
    /// As the account has it: watched, without a place.
    private func film(watched: Date?, flagged: Int = 1, times: Int = 0, removed: Bool = false, temp: Bool = true, changed: Date = Date()) -> StremioLibraryItem {
        var record = StremioLibraryItem(id: id, type: "movie", name: "Made-up Film", removed: removed, temp: temp, now: StremioDate.string(changed))
        (record.state.flaggedWatched, record.state.timesWatched) = (flagged, times)
        record.state.lastWatched = watched.map { StremioDate.string($0) }
        return record
    }
    private var before: Date { Date().addingTimeInterval(-86400) }

    func testAFilmTheAccountOnlyMarksIsTicked() {
        library.merge([film(watched: before)])
        XCTAssertTrue(isTicked); XCTAssertNil(library.progress(for: movie, episodeID: nil))
        XCTAssertEqual(library.history.first?.isWatched, true)
        XCTAssertTrue(library.mirror.dirty.isEmpty, "nothing is written to the account for it")
        library.merge([])
        XCTAssertTrue(isTicked, "an empty answer takes nothing off")
        id += "1"
        library.merge([film(watched: nil, flagged: 0, times: 2)])
        XCTAssertTrue(isTicked); XCTAssertFalse(library.history.contains { $0.id == id }, "no date is made up")
        XCTAssertNil(library.record(for: movie)?.state.lastWatched)
    }

    func testAFilmTakenOffInStremioOrAnAnimeIsNotTicked() async throws {
        let taken = film(watched: before, removed: true, temp: false)
        library.merge([taken])
        XCTAssertFalse(isTicked)
        XCTAssertEqual(library.mirror.items[id], taken, "the record stays as the account has it"); XCTAssertTrue(library.mirror.dirty.isEmpty)
        try await reopen()
        XCTAssertFalse(isTicked, "also after a restart")
        library.merge([film(watched: before, removed: true, temp: true)])
        XCTAssertTrue(isTicked, "watched without being on the list")
        id = "kitsu:9996"
        library.merge([film(watched: before)])
        XCTAssertFalse(isTicked)
    }

    /// What is ticked on this Apple TV stays so, whatever becomes of the film in the account.
    func testATickThatIsHereStays() {
        library.markWatched(item: movie, episode: nil, watched: true)
        library.mirror.dirty = [:]
        library.merge([film(watched: Date(), removed: true, temp: false)])
        XCTAssertTrue(isTicked)
    }

    func testANewerUntickWins() {
        library.merge([film(watched: before)])
        library.markWatched(item: movie, episode: nil, watched: false)
        XCTAssertFalse(isTicked)
        library.mirror.dirty = [:]
        library.merge([film(watched: before, changed: Date().addingTimeInterval(60))])
        XCTAssertFalse(isTicked, "the record changed later, the film was watched before")
        library.merge([film(watched: nil, changed: Date().addingTimeInterval(61))])
        XCTAssertFalse(isTicked, "no date")
        XCTAssertTrue(library.mirror.dirty.isEmpty)
        library.merge([film(watched: Date().addingTimeInterval(60))])
        XCTAssertTrue(isTicked, "watched again since")
    }

    func testAFilmThatShowsNoTickCanBeTicked() {
        library.merge([film(watched: before, removed: true, temp: false)])
        library.add(movie)
        XCTAssertFalse(isTicked, "on the list again, still without a tick")
        XCTAssertEqual(library.mirror.items[id]?.state.flaggedWatched, 1, "the account's mark isn't taken away")
        library.markWatched(item: movie, episode: nil, watched: true)
        XCTAssertTrue(isTicked)
    }
}
