import XCTest
@testable import Harbor

/// A title that a Stremio account has under its TMDB number moves to its own id, here and there: nothing that was taken off
/// comes back, nothing that was kept is lost, and it is there once.
@MainActor
final class StremioMoveTests: XCTestCase {
    /// The account, as a pretend server.
    @MainActor private final class Server {
        var items: [String: [String: Any]] = [:], puts: [String] = [], isDown = false, delay = 0.0
        /// Questions at one time.
        private var now = 0
        var most = 0
        /// These can't be written.
        var refused: Set<String> = []
        /// Every write that took something away under a number, while the own id didn't have it yet.
        var early: [String] = []
        func answer(_ path: String, _ body: [String: Any]) async throws -> Any {
            now += 1; most = max(most, now)
            defer { now -= 1 }
            if isDown { throw URLError(.notConnectedToInternet) }
            guard path.hasPrefix("datastore") else { return NSNull() }
            // As it was when it was asked for, and then on its way.
            let all = items, known = others
            if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
            if path == "datastoreGet" { read.merge(known) { $1 } }
            if path == "datastoreGet" { return body["all"] as? Bool == true ? Array(all.values) : (body["ids"] as? [String] ?? []).compactMap { all[$0] } }
            for item in body["changes"] as? [[String: Any]] ?? [] {
                let id = item["_id"] as! String
                if refused.contains(id) { throw URLError(.timedOut) }
                puts.append(id)
                if others[id] != nil, read[id] != others[id] { overwritten.insert(id) }
                if let own = watched[id] {
                    let was = said(id), now = said(own)
                    items[id] = item
                    let left = said(id)
                    if (was.listed && !left.listed && !now.listed) || (was.seen && !left.seen && !now.seen) || (was.place && !left.place && !now.place) { early.append(id) }
                }
                items[id] = item
            }
            return ["success": true]
        }
        var watched: [String: String] = [:]
        /// Another device's writes, and which of them were there when this phone last read. A record is always written whole, so
        /// one that comes between this phone's read and its write is gone for any title: Stremio has no way to tell.
        private var others: [String: Int] = [:], read: [String: Int] = [:]
        private(set) var overwritten: Set<String> = []
        func write(_ item: [String: Any], _ id: String) { items[id] = item; others[id, default: 0] += 1 }
        func said(_ id: String) -> (listed: Bool, seen: Bool, place: Bool) {
            guard let item = items[id], let state = item["state"] as? [String: Any] else { return (false, false, false) }
            func number(_ key: String) -> Double { (state[key] as? NSNumber)?.doubleValue ?? 0 }
            return (item["removed"] as? Bool != true && item["temp"] as? Bool != true, number("flaggedWatched") > 0 || number("timesWatched") > 0, number("timeOffset") > 1)
        }
    }

    private var server = Server(), made = "", before = ""
    private var store: LibraryStore { .shared }
    private var account: StremioAccount { .shared }

    override func setUp() async throws {
        before = ProfileStore.shared.activeID
        made = ProfileStore.shared.add(Profile(id: "", name: "Test move")).id
        ProfileStore.shared.switchTo(made)
        server = Server()
        StremioAccount.pretend = { [server] in try await server.answer($0, $1) }
        store.ownId = { _ in nil }
        signIn()
    }
    override func tearDown() async throws {
        server.isDown = false; server.delay = 0; server.refused = []
        account.signOut()
        try? await Task.sleep(for: .milliseconds(100))
        ProfileStore.shared.switchTo(before)
        ProfileStore.shared.delete(made)
        StremioAccount.pretend = nil
    }
    private func signIn() { account.adoptShared(.object(["authKey": .string("pretend-key-000002"), "email": .string("test@example.com")]), syncs: false) }

    private static func iso(_ ago: Double) -> String { StremioChange.time(Date().addingTimeInterval(-ago)) }
    private func record(_ id: String, _ type: String = "movie", listed: Bool = false, seen: Bool = false, place: String? = nil, at offset: Double = 600, ago: Double = 86_400) -> [String: Any] {
        var state: [String: Any] = [:]
        if seen { state["flaggedWatched"] = 1; state["timesWatched"] = 1 }
        if let place { state["timeOffset"] = offset * 1000; state["duration"] = 6_000_000; state["video_id"] = place }
        if seen || place != nil { state["lastWatched"] = Self.iso(ago) }
        return ["_id": id, "name": "Test " + id, "type": type, "removed": !listed, "temp": !listed, "_ctime": Self.iso(ago), "_mtime": Self.iso(ago), "state": state]
    }
    /// Everything that can be told is told.
    private func told() async {
        var quiet = 0, puts = -1
        for _ in 0..<600 where quiet < 4 {
            quiet = puts == server.puts.count && (server.isDown || !account.hasWaiting) ? quiet + 1 : 0
            puts = server.puts.count
            try? await Task.sleep(for: .milliseconds(server.isDown ? 10 : 20))
        }
    }

    // MARK: Every state, every act, every moment

    private enum Moment: CaseIterable { case longBefore, justBefore, justAfter, longAfter }
    private enum Line: CaseIterable { case fine, slow, down }
    private struct Case {
        var n: Int, type = "movie", listed: Bool, seen: Bool, placed: Bool, forgets: Bool, unlists: Bool, unmarks: Bool
        var number: String { "tmdb:99\(1000 + n)" }
        var own: String { "tt99\(10_000 + n)" }
        @MainActor var meta: MetaItem { MetaItem(id: number, type: type, name: "Test " + number) }
        var name: String { "\(n): \(listed ? "listed " : "")\(seen ? "seen " : "")\(placed ? "place " : "")| \(forgets ? "forget " : "")\(unlists ? "unlist " : "")\(unmarks ? "unmark" : "")" }
        var isListed: Bool { listed && !unlists }
        var isSeen: Bool { seen && !forgets && !unmarks }
        var isPlaced: Bool { placed && !forgets && !unmarks }
    }
    private var cases: [Case] {
        var out: [Case] = []
        for state in 1..<8 {
            for (forgets, unlists, unmarks) in [(false, false, false), (true, false, false), (false, true, false), (false, false, true), (true, true, false)] {
                let c = Case(n: out.count, listed: state & 1 > 0, seen: state & 2 > 0, placed: state & 4 > 0, forgets: forgets, unlists: unlists, unmarks: unmarks)
                out.append(c)
            }
        }
        return out
    }

    private func act(_ c: Case) {
        // The way the screens do it: by what the title goes by at that moment.
        let id = store.held(c.meta).id
        if c.unlists, store.isInWatchlist(id) { store.toggleWatchlist(c.meta) }
        if c.unmarks, store.entry(id) != nil { store.setWatched(false, meta: c.meta, videoIds: [c.number]) }
        if c.forgets { store.removeFromHistory(id) }
    }

    private func check(_ c: Case, _ when: String, isTold: Bool, _ line: UInt = #line) {
        let id = store.held(c.meta).id, e = store.entry(id), name = when + " " + c.name
        XCTAssertEqual(store.isInWatchlist(id), c.isListed, "listed, " + name, line: line)
        XCTAssertEqual(store.isWatched(metaId: id, videoId: id), c.isSeen, "watched, " + name, line: line)
        XCTAssertEqual(e?.progress != nil, c.isPlaced, "place, " + name, line: line)
        if c.isPlaced { XCTAssertEqual(e?.progress?.videoId, id, name, line: line); XCTAssertEqual(e?.progress?.position, 600, name, line: line) }
        if c.forgets { XCTAssertFalse(store.history.contains { $0.id == id }, "history, " + name, line: line) }
        guard id != c.number else { return }
        XCTAssertNil(store.entry(c.number), "twice, " + name, line: line)
        guard isTold else { return }
        let there = server.said(c.own), left = server.said(c.number)
        XCTAssertFalse(left.listed || left.seen || left.place, "left under the number, " + name, line: line)
        XCTAssertEqual(there.listed, c.isListed, "listed there, " + name, line: line)
        XCTAssertEqual(there.seen, c.isSeen, "watched there, " + name, line: line)
        XCTAssertEqual(there.place, c.isPlaced, "place there, " + name, line: line)
    }

    private func run(_ moment: Moment, _ net: Line, knownThere: Bool = false) async {
        let cases = cases, when = "\(moment) \(net)"
        for c in cases {
            server.items[c.number] = record(c.number, listed: c.listed, seen: c.seen, place: c.placed ? c.number : nil)
            // Also there under its own id, long ago and with less.
            if knownThere { server.items[c.own] = record(c.own, listed: false, seen: false, place: nil, ago: 900_000) }
            server.watched[c.number] = c.unlists || c.forgets || c.unmarks ? nil : c.own
        }
        await account.sync()
        for c in cases { XCTAssertNotNil(store.entry(c.number), c.name) }
        if net == .down { server.isDown = true }
        if net == .slow { server.delay = 0.05 }
        func open() { for c in cases { store.join(c.meta, as: c.own) } }
        switch moment {
        case .longBefore: cases.forEach(act); await told(); open()
        case .justBefore: cases.forEach(act); open()
        case .justAfter: open(); cases.forEach(act)
        case .longAfter: open(); await told(); cases.forEach(act)
        }
        if net == .down {
            await account.sync(); await told()
            for c in cases { check(c, when + " offline", isTold: false) }
            server.isDown = false
        }
        for n in 1...2 {
            await account.sync(); await told()
            for c in cases { check(c, when + " sync \(n)", isTold: true) }
        }
        XCTAssertEqual(server.early, [], "cleared before it was safe, " + when)
        XCTAssertFalse(account.hasWaiting, when)
        let puts = server.puts.count
        await account.sync(); await told()
        XCTAssertEqual(server.puts.count, puts, "it comes to rest, " + when)
    }

    func testFilmsLongBefore() async { await run(.longBefore, .fine) }
    func testFilmsJustBefore() async { await run(.justBefore, .fine) }
    func testFilmsJustAfter() async { await run(.justAfter, .fine) }
    func testFilmsLongAfter() async { await run(.longAfter, .fine) }
    func testFilmsLongBeforeOffline() async { await run(.longBefore, .down) }
    func testFilmsJustBeforeOffline() async { await run(.justBefore, .down) }
    func testFilmsJustAfterOffline() async { await run(.justAfter, .down) }
    func testFilmsLongAfterOffline() async { await run(.longAfter, .down) }
    func testFilmsLongBeforeSlow() async { await run(.longBefore, .slow) }
    func testFilmsJustBeforeSlow() async { await run(.justBefore, .slow) }
    func testFilmsJustAfterSlow() async { await run(.justAfter, .slow) }
    func testFilmsLongAfterSlow() async { await run(.longAfter, .slow) }
    func testFilmsAlsoThereUnderTheirOwnId() async { await run(.longAfter, .fine, knownThere: true) }

    // MARK: One at a time

    private let number = "tmdb:9950001", own = "tt9950001"
    private lazy var film = MetaItem(id: number, type: "movie", name: "Test film")
    private lazy var show = MetaItem(id: number, type: "series", name: "Test show")
    private func isEmptyThere(_ line: UInt = #line) {
        let left = server.said(number)
        XCTAssertFalse(left.listed || left.seen || left.place, "left under the number", line: line)
    }

    /// The fault as it was found.
    func testTakenOutOfHistoryItStaysOut() async {
        server.items[number] = record(number, seen: true)
        await account.sync()
        store.join(film, as: own)
        await told()
        store.removeFromHistory(own)
        for _ in 0..<2 {
            await account.sync(); await told()
            XCTAssertNil(store.entry(own)); XCTAssertNil(store.entry(number))
            XCTAssertFalse(store.isWatched(metaId: own, videoId: own))
        }
        isEmptyThere()
    }

    /// An older copy that was never cleared, as after a sync that this phone slept through.
    func testAnOldCopyDoesNotUndoARemoval() async {
        for joined in [false, true] {
            let number = joined ? "tmdb:9950002" : number, own = joined ? "tt9950002" : own
            let film = MetaItem(id: number, type: "movie", name: "Test film"), stale = record(number, seen: true)
            server.items[number] = stale
            await account.sync()
            if joined { store.adoptTicks([:]) }
            store.join(film, as: own)
            await told()
            store.removeFromHistory(own)
            await told()
            // Older than the removal, but new to this phone.
            server.items[number] = stale
            for _ in 0..<2 {
                await account.sync(); await told()
                XCTAssertNil(store.entry(own), "joined \(joined)")
            }
            XCTAssertFalse(server.said(number).seen)
            XCTAssertFalse(server.said(own).seen)
        }
    }

    func testTheNumberWaitsUntilTheOwnIdIsTaken() async {
        server.items[number] = record(number, listed: true, seen: true, place: number)
        await account.sync()
        server.refused = [own]
        store.join(film, as: own)
        await told()
        for _ in 0..<2 {
            await account.sync(); try? await Task.sleep(for: .milliseconds(80))
            let there = server.said(number)
            XCTAssertTrue(there.listed && there.seen && there.place, "nothing cleared yet")
            XCTAssertNil(store.entry(number)); XCTAssertTrue(store.isInWatchlist(own))
        }
        server.refused = []
        await account.sync(); await told()
        isEmptyThere()
        let there = server.said(own)
        XCTAssertTrue(there.listed && there.seen && there.place)
    }

    func testClearingIsTriedAgainAlsoAfterARestart() async {
        server.items[number] = record(number, seen: true)
        await account.sync()
        server.refused = [number]
        store.join(film, as: own)
        for _ in 0..<50 where !server.said(own).seen { try? await Task.sleep(for: .milliseconds(20)) }
        try? await Task.sleep(for: .milliseconds(100))
        XCTAssertTrue(server.said(number).seen)
        store.removeFromHistory(own)
        store.flush()
        try? await Task.sleep(for: .milliseconds(150))
        LibraryStore.useActiveProfile(); StremioAccount.useActiveProfile()
        PlayerPresenter.shared.reporter = store
        signIn()
        await account.sync(); try? await Task.sleep(for: .milliseconds(100))
        XCTAssertNil(store.entry(own))
        server.refused = []
        for _ in 0..<2 { await account.sync(); await told(); XCTAssertNil(store.entry(own)); isEmptyThere() }
    }

    /// Taken off the watchlist from the poster, opened, taken out of History, and all of it still on its way.
    func testTwoRemovalsOnTheirWay() async {
        for pause in [0, 60, 130, 200, 270] {
            let number = "tmdb:996\(1000 + pause)", own = "tt996\(1000 + pause)", film = MetaItem(id: number, type: "movie", name: "Test film")
            server.items[number] = record(number, listed: true, seen: true, place: number)
            await account.sync()
            server.delay = 0.1
            store.toggleWatchlist(film)
            store.join(film, as: own)
            store.removeFromHistory(own)
            try? await Task.sleep(for: .milliseconds(pause))
            await account.sync()
            XCTAssertNil(store.entry(own)?.progress, "\(pause)")
            server.delay = 0
            for _ in 0..<2 {
                await told(); await account.sync(); await told()
                XCTAssertFalse(store.isInWatchlist(own)); XCTAssertFalse(store.isWatched(metaId: own, videoId: own)); XCTAssertNil(store.entry(own)?.progress, "\(pause)")
                for id in [number, own] { let there = server.said(id); XCTAssertFalse(there.listed || there.seen || there.place, "\(pause) \(id)") }
            }
        }
    }

    /// Something was watched under the number elsewhere, and this phone hasn't heard of it.
    func testSomethingNewUnderTheNumberIsNotLost() async {
        server.items[number] = record(number, listed: true, place: number)
        await account.sync()
        server.items[number] = record(number, listed: true, seen: true, place: number, at: 1800, ago: 30)
        store.join(film, as: own)
        await told()
        for _ in 0..<2 {
            XCTAssertEqual(store.entry(own)?.progress?.position, 1800)
            XCTAssertTrue(store.isWatched(metaId: own, videoId: own))
            XCTAssertTrue(server.said(own).seen)
            XCTAssertEqual(((server.items[own]?["state"] as? [String: Any])?["timeOffset"] as? NSNumber)?.intValue, 1_800_000)
            isEmptyThere()
            await account.sync(); await told()
        }
    }

    /// Watched again under the number on another device, after it was taken out of History here.
    func testWatchedAgainElsewhereItComesBack() async {
        server.items[number] = record(number, seen: true)
        await account.sync()
        store.adoptTicks([:])
        store.join(film, as: own)
        await told()
        store.removeFromHistory(own)
        await told()
        server.items[number] = record(number, seen: true, ago: -120)
        await account.sync(); await told()
        XCTAssertTrue(store.isWatched(metaId: own, videoId: own))
        XCTAssertNil(store.entry(number)); isEmptyThere()
        XCTAssertTrue(server.said(own).seen)
    }

    func testTheNewerOfTwoPlacesStays() async {
        for (ago, position) in [(60.0, 1800.0), (900_000, 600)] {
            server.items = [number: record(number, place: number), own: record(own, listed: true, place: own, at: 1800, ago: ago)]
            await account.sync()
            store.join(film, as: own)
            await told()
            for _ in 0..<2 {
                XCTAssertEqual(store.entry(own)?.progress?.position, position)
                XCTAssertTrue(store.isInWatchlist(own))
                XCTAssertEqual(((server.items[own]?["state"] as? [String: Any])?["timeOffset"] as? NSNumber)?.doubleValue, position * 1000)
                isEmptyThere()
                await account.sync(); await told()
            }
            store.keep(nil, as: own); store.twins = [:]
            account.signOut(); signIn()
        }
    }

    func testAShowKeepsItsEpisodesAndPlace() async {
        for removes in [false, true] {
            server.items = [number: record(number, "series", listed: true, place: number + ":1:3")]
            await account.sync()
            store.setWatched(true, meta: show, videoIds: [number + ":1:1", number + ":1:2"])
            await told()
            store.join(show, as: own)
            await told()
            if removes { store.removeFromHistory(own) }
            for _ in 0..<2 {
                await account.sync(); await told()
                let e = store.entry(own)
                XCTAssertEqual(e?.watched, removes ? [] : [own + ":1:1", own + ":1:2"])
                XCTAssertEqual(e?.progress?.videoId, removes ? nil : own + ":1:3")
                XCTAssertEqual(e?.inWatchlist, true)
                XCTAssertEqual(store.history.isEmpty, removes)
                XCTAssertNil(store.entry(number)); isEmptyThere()
                XCTAssertEqual(server.said(own).place, !removes); XCTAssertTrue(server.said(own).listed)
            }
            store.keep(nil, as: own); store.twins = [:]
            account.signOut(); signIn()
        }
    }

    /// The show with the film's number stays where it is.
    func testAFilmAndAShowWithOneNumber() async {
        server.items[number] = record(number, "series", listed: true)
        await account.sync()
        store.join(film, as: own)
        await told()
        XCTAssertTrue(store.isInWatchlist(number)); XCTAssertNil(store.entry(own))
        XCTAssertTrue(server.said(number).listed); XCTAssertNil(server.items[own])
    }

    func testErasedOnlyHereItIsStillTheAccounts() async {
        server.items[number] = record(number, listed: true, seen: true)
        await account.sync()
        store.clearHistory()
        store.join(film, as: own)
        await told()
        XCTAssertTrue(server.said(own).seen, "nobody took it off there")
        isEmptyThere()
        await account.sync(); await told()
        XCTAssertTrue(store.isWatched(metaId: own, videoId: own)); XCTAssertTrue(store.isInWatchlist(own))
    }

    /// The page is opened before the account answered for the first time.
    func testOpenedBeforeTheFirstAnswer() async {
        for removes in [false, true] {
            server.items = [number: record(number, listed: true, seen: true)]
            store.toggleWatchlist(film)
            store.setWatched(true, meta: film, videoIds: [number])
            store.join(film, as: own)
            if removes { store.toggleWatchlist(film); store.removeFromHistory(own) }
            for n in 1...3 {
                await account.sync(); await told()
                // Before its first answer nobody knows what the account has. From then on a removal holds.
                if removes, n == 1, store.isInWatchlist(own) { store.toggleWatchlist(film); await told() }
                XCTAssertEqual(store.isInWatchlist(own), !removes); XCTAssertEqual(store.isWatched(metaId: own, videoId: own), !removes)
                XCTAssertEqual(server.said(own).listed, !removes); XCTAssertEqual(server.said(own).seen, !removes)
                XCTAssertNil(store.entry(number)); isEmptyThere()
            }
            store.keep(nil, as: own); store.twins = [:]
            account.signOut(); signIn()
        }
    }

    /// What a loss gave back moves without telling the account of anything new, and what is taken off after that stays off.
    func testAfterALossWasMadeGood() async {
        server.items[number] = record(number, listed: true, seen: true)
        await account.sync()
        store.join(film, as: own, tells: false)
        await told()
        XCTAssertTrue(server.said(own).listed && server.said(own).seen); isEmptyThere()
        store.toggleWatchlist(film); store.removeFromHistory(own)
        for _ in 0..<2 { await account.sync(); await told(); XCTAssertNil(store.entry(own)); isEmptyThere() }
    }

    /// A linked device only knows the number, with the mark from before.
    func testAPlaceFromAnotherDeviceBringsNoOldMark() async {
        server.items[number] = record(number, seen: true)
        await account.sync()
        store.adoptTicks([:])
        store.noteTicks([number], on: true)
        try? await Task.sleep(for: .seconds(1.1))
        store.join(film, as: own)
        await told()
        store.removeFromHistory(own)
        store.adoptProgress(film, WatchProgress(videoId: number, position: 600, duration: 6000, updatedAt: Date()))
        for _ in 0..<2 {
            await told(); await account.sync(); await told()
            XCTAssertEqual(store.entry(own)?.progress?.position, 600)
            XCTAssertFalse(store.isWatched(metaId: own, videoId: own))
            XCTAssertNil(store.entry(number)); isEmptyThere()
            XCTAssertFalse(server.said(own).seen); XCTAssertTrue(server.said(own).place)
        }
    }

    /// The other profile has the same film in the same account, and hasn't opened it.
    func testTheOtherProfileIsLeftAlone() async {
        server.items[number] = record(number, listed: true, seen: true)
        await account.sync()
        store.flush()
        let mine = store, other = ProfileStore.shared.add(Profile(id: "", name: "Test other")).id
        defer { ProfileStore.shared.delete(other) }
        ProfileStore.shared.switchTo(other)
        store.ownId = { _ in nil }
        StremioAccount.pretend = { [server] in try await server.answer($0, $1) }
        // The page's answer for the first person comes only now.
        mine.join(film, as: own)
        await mine.finishPosters()
        await told()
        XCTAssertTrue(server.said(number).seen, "not told by somebody else")
        XCTAssertNil(store.entry(own)); XCTAssertNil(store.entry(number))
        ProfileStore.shared.switchTo(made)
        store.ownId = { _ in nil }
        signIn()
        XCTAssertTrue(store.isInWatchlist(number), "still as it was")
        store.join(film, as: own)
        await told()
        store.removeFromHistory(own)
        for _ in 0..<2 { await account.sync(); await told(); XCTAssertFalse(store.isWatched(metaId: own, videoId: own)); XCTAssertTrue(store.isInWatchlist(own)); isEmptyThere() }
    }

    /// The switch comes while the account is still being told.
    func testASwitchWhileItMoves() async {
        server.items[number] = record(number, listed: true, seen: true)
        await account.sync()
        server.delay = 0.05
        server.watched[number] = own
        store.join(film, as: own)
        store.flush()
        let other = ProfileStore.shared.add(Profile(id: "", name: "Test other")).id
        defer { ProfileStore.shared.delete(other) }
        ProfileStore.shared.switchTo(other)
        try? await Task.sleep(for: .seconds(1))
        server.delay = 0
        XCTAssertNil(store.entry(own))
        ProfileStore.shared.switchTo(made)
        signIn()
        for _ in 0..<2 {
            await account.sync(); await told()
            XCTAssertTrue(store.isInWatchlist(own)); XCTAssertTrue(store.isWatched(metaId: own, videoId: own))
            XCTAssertTrue(server.said(own).listed && server.said(own).seen)
            XCTAssertNil(store.entry(number)); isEmptyThere()
        }
        XCTAssertEqual(server.early, [])
    }

    // MARK: Done here and on another device while it moves

    private enum Act: CaseIterable { case nothing, hide, forget, unlist, finish }
    /// The other device goes on watching: not at all, before the act here, or after it.
    private enum Elsewhere: CaseIterable { case not, before, after }

    /// Listed and played on this phone, by the app itself, and in the account under the number.
    private func play(_ number: String, _ type: String) {
        let meta = MetaItem(id: number, type: type, name: "Test film"), video = type == "movie" ? number : number + ":1:2"
        store.toggleWatchlist(meta)
        store.playbackEnded(media: MediaRef(metaId: number, type: type, videoId: video, name: "Test film", poster: nil, background: nil, season: nil, episode: nil, episodeTitle: nil), position: 600, duration: 6000, finished: false)
    }
    private func played(_ number: String, _ type: String) async {
        play(number, type)
        await told(); await account.sync(); await told()
        let there = server.said(number)
        XCTAssertTrue(there.listed && there.place)
    }
    /// What another device with this app writes when it plays on.
    private func playedElsewhere(_ number: String, _ type: String, at: Date) {
        let video = type == "movie" ? number : number + ":1:2"
        var e = LibraryEntry(id: number, type: type, name: "Test film")
        e.inWatchlist = true; e.lastWatched = at
        e.progress = WatchProgress(videoId: video, position: 1800, duration: 6000, updatedAt: at)
        var item = StremioChange(e, .played, at: at).put(into: server.items[number], held: server.items[number]).item
        item["_mtime"] = StremioChange.time(at)
        server.write(item, number)
    }
    private func offset(_ id: String) -> Double { ((server.items[id]?["state"] as? [String: Any])?["timeOffset"] as? NSNumber)?.doubleValue ?? 0 }

    private struct Joint {
        var n: Int, type: String, act: Act, isFirst: Bool, elsewhere: Elsewhere
        var number: String { "tmdb:\(n)" }
        var own: String { "tt\(n)" }
        var video: String { type == "movie" ? "" : ":1:2" }
        var name: String { "\(type) \(act) \(isFirst ? "before" : "after") opening, elsewhere \(elsewhere)" }
        @MainActor var meta: MetaItem { MetaItem(id: number, type: type, name: "Test film") }
        var isGone: Bool { [.hide, .forget, .finish].contains(act) && elsewhere != .after }
        var position: Double { elsewhere == .not ? 600 : 1800 }
    }
    private func both(_ type: String, _ net: Line) async {
        var all: [Joint] = []
        for elsewhere in Elsewhere.allCases { for act in Act.allCases { for isFirst in [true, false] {
            all.append(Joint(n: 9_971_000 + all.count, type: type, act: act, isFirst: isFirst, elsewhere: elsewhere))
        } } }
        for c in all { play(c.number, type) }
        await told(); await account.sync(); await told()
        for c in all { let there = server.said(c.number); XCTAssertTrue(there.listed && there.place) }
        for c in all where c.elsewhere == .before { playedElsewhere(c.number, type, at: Date()) }
        try? await Task.sleep(for: .milliseconds(5))
        server.isDown = net == .down; server.delay = net == .slow ? 0.1 : 0
        func act(_ c: Joint) {
            let id = store.held(c.meta).id
            switch c.act {
            case .nothing: break
            case .hide: store.hideFromContinue(id)
            case .forget: store.removeFromHistory(id)
            case .unlist: store.toggleWatchlist(c.meta)
            case .finish: store.setWatched(true, meta: c.meta, videoIds: [id + c.video])
            }
        }
        for c in all where c.isFirst { act(c) }
        for c in all { store.join(c.meta, as: c.own) }
        // Slow: the own id is just being told, and the number is still to be cleared.
        try? await Task.sleep(for: .milliseconds(net == .slow ? 250 : 0))
        for c in all where !c.isFirst { act(c) }
        for c in all where c.elsewhere == .after { playedElsewhere(c.number, type, at: Date().addingTimeInterval(120)) }
        if net == .down { await account.sync(); try? await Task.sleep(for: .milliseconds(20)); server.isDown = false }
        for _ in 0..<2 {
            await account.sync(); await told(); server.delay = 0
            await account.sync(); await told()
            XCTAssertLessThanOrEqual(server.overwritten.count, net == .slow ? 8 : 0)
            for c in all where !server.overwritten.contains(c.number) {
                let own = c.own, name = "\(net) " + c.name
                XCTAssertEqual(store.isInWatchlist(own), c.act != .unlist, "listed, " + name)
                XCTAssertEqual(store.continueWatching.first { $0.id == own }?.progress?.position, c.isGone ? nil : c.position, "place, " + name)
                XCTAssertEqual(store.isWatched(metaId: own, videoId: own + c.video), c.act == .finish, "watched, " + name)
                XCTAssertEqual(server.said(own).listed, c.act != .unlist, "listed there, " + name)
                XCTAssertEqual(offset(own), c.isGone ? 0 : c.position * 1000, "place there, " + name)
                XCTAssertNil(store.entry(c.number), name)
                let left = server.said(c.number)
                XCTAssertFalse(left.listed || left.seen || left.place, "left under the number, " + name)
            }
        }
    }
    func testFilmsAlsoWatchedElsewhere() async { await both("movie", .fine) }
    func testFilmsAlsoWatchedElsewhereSlow() async { await both("movie", .slow) }
    func testFilmsAlsoWatchedElsewhereOffline() async { await both("movie", .down) }
    func testShowsAlsoWatchedElsewhere() async { await both("series", .fine) }
    func testShowsAlsoWatchedElsewhereSlow() async { await both("series", .slow) }
    func testShowsAlsoWatchedElsewhereOffline() async { await both("series", .down) }

    /// Taken off Continue Watching here, then opened. Another device with the same account doesn't show it either.
    func testWhatWasHiddenStaysHiddenOnOtherDevices() async {
        for type in ["movie", "series"] {
            let number = type == "movie" ? "tmdb:800001" : "tmdb:800002", own = type == "movie" ? "tt800001" : "tt800002"
            await played(number, type)
            store.hideFromContinue(number)
            await told()
            XCTAssertFalse(server.said(number).place)
            store.join(MetaItem(id: number, type: type, name: "Test film"), as: own)
            await told()
            XCTAssertTrue(store.continueWatching.isEmpty)
            XCTAssertFalse(server.said(own).place)
            store.flush()
            let other = ProfileStore.shared.add(Profile(id: "", name: "Test other")).id
            defer { ProfileStore.shared.delete(other) }
            ProfileStore.shared.switchTo(other)
            signIn()
            await account.sync(); await told()
            XCTAssertTrue(store.isInWatchlist(own))
            XCTAssertTrue(store.continueWatching.isEmpty, type)
            ProfileStore.shared.switchTo(made)
            store.ownId = { _ in nil }
            signIn()
        }
    }

    /// Marking an episode says nothing about the place that was taken off Continue Watching.
    func testMarkingAnEpisodeOfAHiddenShowKeepsItHidden() async {
        await played(number, "series")
        store.hideFromContinue(number)
        await told()
        store.setWatched(true, meta: show, videoIds: [number + ":1:1"])
        await told()
        XCTAssertFalse(server.said(number).place)
        store.setWatched(false, meta: show, videoIds: [number + ":1:1"])
        await told()
        XCTAssertFalse(server.said(number).place)
    }

    /// The own id was already told a place, then the number got further, and its clearing was still waiting.
    func testTheFurtherPlaceReachesTheAccount() async {
        await played(number, "movie")
        server.refused = [number]
        store.join(film, as: own)
        for _ in 0..<100 where !server.said(own).place { try? await Task.sleep(for: .milliseconds(20)) }
        try? await Task.sleep(for: .milliseconds(100))
        playedElsewhere(number, "movie", at: Date())
        server.refused = []
        await account.sync(); await told()
        XCTAssertEqual(offset(own), 1_800_000); isEmptyThere()
        XCTAssertEqual(store.entry(own)?.progress?.position, 1800)
    }

    /// Closed and opened again between taking it off and the account hearing of it.
    func testTakenOffWhileItMovesAlsoAfterARestart() async {
        await played(number, "movie")
        playedElsewhere(number, "movie", at: Date())
        try? await Task.sleep(for: .milliseconds(5))
        server.isDown = true
        store.join(film, as: own)
        store.toggleWatchlist(film); store.removeFromHistory(own)
        store.flush()
        try? await Task.sleep(for: .milliseconds(100))
        LibraryStore.useActiveProfile(); StremioAccount.useActiveProfile()
        PlayerPresenter.shared.reporter = store
        signIn()
        server.isDown = false
        for _ in 0..<2 { await account.sync(); await told(); XCTAssertNil(store.entry(own)); isEmptyThere(); XCTAssertFalse(server.said(own).listed || server.said(own).place) }
    }

    /// A backup from before the title moved, and a service that goes by the number.
    func testABackupAndAServiceWithTheNumber() async {
        store.setWatched(true, meta: film, videoIds: [number])
        let backup = store.entry(number)
        store.join(film, as: own)
        store.setWatched(false, meta: film, videoIds: [number])
        store.restore([backup].compactMap { $0 })
        XCTAssertNil(store.entry(number))
        XCTAssertTrue(store.isWatched(metaId: own, videoId: own), "a backup brings back what was taken off since")
        store.toggleWatchlist(show)
        store.join(show, as: own + "1")
        store.queueUpNext([(show, WatchProgress(videoId: number + ":1:2", position: 0, duration: 0, updatedAt: Date(), upNext: true))])
        XCTAssertNil(store.entry(number), "twice")
        XCTAssertEqual(store.entry(own + "1")?.progress?.videoId, own + "1:1:2")
    }

    /// BUG 566: opened while signed out, then signed in to an account that has them all under their numbers. One after the other,
    /// each of them wrote down everything that waited.
    func testManyAtOnceDoNotHoldUpTheApp() async {
        account.signOut()
        let films = (1...300).map { MetaItem(id: "tmdb:77\(1000 + $0)", type: "movie", name: "Test film") }
        func own(_ film: MetaItem) -> String { "tt77" + film.id.dropFirst(7) }
        for film in films {
            store.setWatched(true, meta: film, videoIds: [film.id])
            store.join(film, as: own(film))
            server.items[film.id] = record(film.id, seen: true, place: film.id)
        }
        signIn()
        server.delay = 0.01; server.most = 0
        var longest = Duration.zero
        let watch = Task {
            var last = ContinuousClock.now
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(5))
                longest = max(longest, .now - last); last = .now
            }
        }
        await account.sync(); await told()
        watch.cancel()
        print("longest stop", longest, "most at once", server.most)
        XCTAssertLessThan(longest, .seconds(1))
        XCTAssertLessThanOrEqual(server.most, 8)
        XCTAssertFalse(account.hasWaiting)
        XCTAssertEqual(films.filter { server.said(own($0)).seen && !server.said($0.id).seen && !server.said($0.id).place }.count, films.count)
        // All of it is written down in the end.
        try? await Task.sleep(for: .milliseconds(400))
        let saved = StremioAccount(.current)
        XCTAssertFalse(saved.hasWaiting)
        // An unsigned test app has no Keychain to read the key from.
        saved.adoptShared(.object(["authKey": .string("pretend-key-000002"), "email": .string("test@example.com")]), syncs: false)
        XCTAssertTrue(films.allSatisfy { saved.copy(of: own($0))?.watched.contains(own($0)) == true })
    }

    /// The app is closed while many are on their way: they go on afterwards.
    func testManyAtOnceSurviveARestart() async {
        account.signOut()
        let films = (1...60).map { MetaItem(id: "tmdb:78\(1000 + $0)", type: "movie", name: "Test film") }
        func own(_ film: MetaItem) -> String { "tt78" + film.id.dropFirst(7) }
        for film in films { store.join(film, as: own(film)); server.items[film.id] = record(film.id, listed: true, seen: true) }
        signIn()
        for film in films { store.setWatched(true, meta: film, videoIds: [film.id]); store.join(film, as: own(film)) }
        await account.sync()
        server.isDown = true
        await told()
        XCTAssertTrue(account.hasWaiting)
        store.flush()
        LibraryStore.useActiveProfile(); StremioAccount.useActiveProfile()
        signIn()
        XCTAssertTrue(account.hasWaiting)
        server.isDown = false
        for _ in 0..<2 { await account.sync(); await told() }
        for film in films {
            let there = server.said(own(film)), left = server.said(film.id)
            XCTAssertTrue(there.listed && there.seen && !left.listed && !left.seen, film.id)
        }
    }

    /// BUG 565: an earlier version kept no time of hiding. What another device watched further since stays.
    func testHiddenByAnEarlierVersionTheFurtherPlaceStays() async {
        await played(number, "movie")
        store.hideFromContinue(number)
        await told()
        var e = store.entry(number)!
        e.hiddenAt = nil; e.progress?.updatedAt = Date().addingTimeInterval(-7200); e.lastWatched = e.progress?.updatedAt
        store.keep(e, as: number)
        server.items[own] = record(own, place: own, at: 300, ago: 9000)
        await account.sync(); await told()
        // On another device, and this one hasn't heard.
        playedElsewhere(own, "movie", at: Date().addingTimeInterval(-60))
        store.join(film, as: own)
        for _ in 0..<2 { await told(); await account.sync() }
        XCTAssertEqual(offset(own), 1_800_000)
        XCTAssertEqual(store.entry(own)?.progress?.position, 1800)
        XCTAssertEqual(store.entry(own)?.hiddenFromContinue, false)
    }

    /// BUG 564: a device that hasn't heard of the move writes the number again, then the title is taken off here.
    func testARemovalAlsoGoesForWhatCameUnderTheNumberMeanwhile() async {
        for (n, takesOff) in [{ (s: LibraryStore, id: String) in s.removeFromHistory(id) }, { s, id in s.hideFromContinue(id) }].enumerated() {
            let number = "tmdb:996000\(n)", own = "tt996000\(n)", film = MetaItem(id: number, type: "movie", name: "Test film")
            await played(number, "movie")
            store.join(film, as: own)
            await told()
            playedElsewhere(number, "movie", at: Date().addingTimeInterval(-1))
            takesOff(store, own)
            for _ in 0..<2 {
                await account.sync(); await told()
                XCTAssertTrue(store.continueWatching.isEmpty, "\(n)")
                if n == 0 { XCTAssertNil(store.entry(own)?.progress) }
                XCTAssertFalse(server.said(number).place || server.said(own).place, "\(n)")
            }
            // Watched more than a minute after that, it is back: under a minute could be two clocks a little apart.
            playedElsewhere(number, "movie", at: Date().addingTimeInterval(90))
            await account.sync(); await told()
            XCTAssertEqual(store.continueWatching.map(\.id), [own], "\(n)")
            store.removeFromHistory(own); await told()
        }
    }

    /// BUG 625: an older app on the same account writes a place under the number, and another device of this person says that the
    /// place is gone.
    func testAPlaceTakenOffElsewhereAlsoGoesForWhatAnOlderAppWroteUnderTheNumber() async {
        for isLate in [false, true] {
            let number = "tmdb:996200\(isLate ? 1 : 0)", own = "tt996200\(isLate ? 1 : 0)"
            await played(number, "movie")
            store.join(MetaItem(id: number, type: "movie", name: "Test film"), as: own)
            await told()
            XCTAssertEqual(store.continueWatching.map(\.id), [own])
            let off = Date().addingTimeInterval(3)
            if isLate {
                // Heard of first; what the older app wrote before that only arrives now.
                let (book, table, _) = LinkCenter.shared.openForCloud(), at = off.timeIntervalSince1970 * 1000
                LinkSync.merge(book, table, LinkSync.items(.object(["watch|\(own)|\(own)": .object(["at": .number(at), "v": .null, "h": .number(1)])]), now: at), now: at)
                await told()
                playedElsewhere(number, "movie", at: off.addingTimeInterval(-1))
            } else {
                playedElsewhere(number, "movie", at: off.addingTimeInterval(-1))
                store.dropProgress(own, videoId: own, at: off)
            }
            for _ in 0..<2 {
                await account.sync(); await told()
                XCTAssertTrue(store.continueWatching.isEmpty, "\(isLate)")
                XCTAssertFalse(server.said(number).place || server.said(own).place, "\(isLate)")
            }
            // Watched after that, it is back.
            playedElsewhere(number, "movie", at: off.addingTimeInterval(60))
            await account.sync(); await told()
            XCTAssertEqual(store.continueWatching.map(\.id), [own], "\(isLate)")
            store.removeFromHistory(own); await told()
        }
    }
    /// The same when it arrives under the title's own id: the account doesn't keep it either.
    func testAPlaceTakenOffElsewhereIsAlsoToldWhenItArrivesUnderTheOwnId() async {
        let own = "tt9962010"
        await played(own, "movie")
        XCTAssertEqual(store.continueWatching.map(\.id), [own])
        let off = Date().addingTimeInterval(3), at = off.timeIntervalSince1970 * 1000, (book, table, _) = LinkCenter.shared.openForCloud()
        LinkSync.merge(book, table, LinkSync.items(.object(["watch|\(own)|\(own)": .object(["at": .number(at), "v": .null, "h": .number(1)])]), now: at), now: at)
        await told()
        playedElsewhere(own, "movie", at: off.addingTimeInterval(-1))
        for _ in 0..<2 {
            await account.sync(); await told()
            XCTAssertTrue(store.continueWatching.isEmpty)
            XCTAssertFalse(server.said(own).place)
        }
    }
}
