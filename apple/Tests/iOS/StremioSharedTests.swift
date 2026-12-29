@testable import Harbor
import XCTest

/// Two people on one device with the same Stremio account (BUG 572): what comes from the other devices of one of them stays with
/// that person. What they do here themselves goes to the account.
@MainActor
final class StremioSharedTests: XCTestCase {
    @MainActor private final class Server {
        var items: [String: [String: Any]] = [:], puts: [[String: Any]] = []
        func answer(_ path: String, _ body: [String: Any]) -> Any {
            guard path.hasPrefix("datastore") else { return NSNull() }
            if path == "datastoreGet" { return body["all"] as? Bool == true ? Array(items.values) : (body["ids"] as? [String] ?? []).compactMap { items[$0] } }
            for item in body["changes"] as? [[String: Any]] ?? [] { items[item["_id"] as! String] = item; puts.append(item) }
            return ["success": true]
        }
        func isListed(_ id: String) -> Bool { items[id].map { $0["removed"] as? Bool != true && $0["temp"] as? Bool != true } ?? false }
        func place(_ id: String) -> Double { ((items[id]?["state"] as? [String: Any])?["timeOffset"] as? NSNumber)?.doubleValue ?? 0 }
    }
    private var server = Server(), before = "", made: [String] = [], book = LinkBook(), table = LinkTable([])
    private var store: LibraryStore { .shared }
    private var account: StremioAccount { .shared }
    private let film = "tt9701", show = "tt9702", new = "tt9703"

    override func setUp() async throws {
        before = ProfileStore.shared.activeID
        // The sign-ins are in it. Without one both people are signed out, and every "nothing is told" would hold for no reason.
        let probe = "stremioSharedTests.probe", canKeep = Keychain.replace("1", for: probe)
        _ = Keychain.replace(nil, for: probe)
        try XCTSkipUnless(canKeep, "This build has no Keychain")
        server = Server()
        StremioAccount.pretend = { [server] in server.answer($0, $1) }
        server.items = [film: record(film, "movie", listed: true), show: record(show, "series", listed: true, place: 600)]
        for name in ["Test lender", "Test guest"] {
            made.append(ProfileStore.shared.add(Profile(id: "", name: name)).id)
            ProfileStore.shared.switchTo(made.last!)
            signIn(name == "Test lender" ? "pretend-key-000001" : "pretend-key-000002")
            await account.sync()
        }
        table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).filter { ["watchlist|", "watch|"].contains($0.key) })
        LinkSync.look(book, table, now: LinkSync.now)
        XCTAssertEqual(store.watchlist.map(\.id).sorted(), [film, show])
        XCTAssertEqual(store.continueWatching.map(\.id), [show])
    }
    override func tearDown() async throws {
        await rest()
        for id in made { ProfileStore.shared.switchTo(id); account.signOut() }
        ProfileStore.shared.switchTo(before)
        for id in made { ProfileStore.shared.delete(id) }
        StremioAccount.pretend = nil
    }
    private func signIn(_ key: String) { account.adoptShared(.object(["authKey": .string(key), "email": .string("both@example.com")]), syncs: false) }
    private func record(_ id: String, _ type: String, listed: Bool, place: Double = 0, ago: Double = 86_400) -> [String: Any] {
        let at = StremioChange.time(Date().addingTimeInterval(-ago))
        return ["_id": id, "name": "Test " + id, "type": type, "removed": !listed, "temp": !listed, "_ctime": at, "_mtime": at,
                "state": ["timeOffset": place * 1000, "duration": 2_400_000, "video_id": id + ":1:1", "lastWatched": at] as [String: Any]]
    }
    private func rest() async {
        var quiet = 0
        for _ in 0..<300 where quiet < 5 { quiet = account.hasWaiting ? 0 : quiet + 1; try? await Task.sleep(for: .milliseconds(20)) }
    }
    /// From another device of the one who is watching.
    private func come(_ key: String, _ value: LinkValue) {
        let now = LinkSync.now + 5
        LinkSync.look(book, table, now: now)
        LinkSync.merge(book, table, LinkSync.items(.object([key: .object(["at": .number(now), "v": value, "h": .number(1)])]), now: now), now: now)
    }
    private func title(_ type: String, position: Double? = nil) -> LinkValue {
        var out: [String: LinkValue] = ["type": .string(type), "name": .string("Test"), "poster": .string("")]
        if let position { out["position"] = .number(position); out["duration"] = .number(2400) }
        return .object(out)
    }
    /// Asked again, closed and opened, and asked once more.
    private func again() async {
        await rest()
        await account.sync()
        store.flush()
        LibraryStore.useActiveProfile(); StremioAccount.useActiveProfile()
        await account.sync()
        await rest()
    }

    func testTakenOffElsewhereStaysWithThatPerson() async {
        come("watchlist|" + film, .null)
        come("watch|\(show)|\(show):1:1", .null)
        await again()
        XCTAssertEqual(server.puts.count, 0)
        XCTAssertTrue(server.isListed(film))
        XCTAssertEqual(server.place(show), 600_000)
        XCTAssertEqual(store.watchlist.map(\.id), [show], "it doesn't come back")
        XCTAssertEqual(store.continueWatching.map(\.id), [])
        ProfileStore.shared.switchTo(made[0])
        await account.sync()
        XCTAssertEqual(store.watchlist.map(\.id).sorted(), [film, show])
        XCTAssertEqual(store.continueWatching.map(\.id), [show])
    }

    /// Taken off on another device of this person; then an episode is set to watched or not watched here. The place in the
    /// account is the other one's and stays; what is watched here after that does go there (BUG 884).
    func testMarkedAfterItWasTakenOffElsewhere() async {
        for (off, video, on) in [(1, 1, true), (1, 1, false), (3, 1, true), (3, 1, false), (1, 3, true), (3, 3, true), (1, 3, false), (1, 5, true)] {
            let name = "off \(off), then \(video) \(on)", meta = MetaItem(id: show, type: "series", name: "Test")
            var item = record(show, "series", listed: true, place: 900, ago: 60), state = item["state"] as! [String: Any]
            state["video_id"] = show + ":1:3"; item["state"] = state
            server.items[show] = item
            await account.sync()
            store.playbackEnded(media: MediaRef(metaId: show, type: "series", videoId: show + ":1:3", name: "Test", season: 1, episode: 3), position: 900, duration: 2400, finished: false)
            await rest()
            come("watch|\(show)|\(show):1:\(off)", .null)
            await again()
            XCTAssertEqual(store.continueWatching.map(\.id), [], name)
            let puts = server.puts.count, lastWatched = (server.items[show]?["state"] as? [String: Any])?["lastWatched"] as? String
            store.setWatched(on, meta: meta, videoIds: ["\(show):1:\(video)"])
            await again()
            XCTAssertEqual(server.place(show), 900_000, name)
            XCTAssertEqual((server.items[show]?["state"] as? [String: Any])?["lastWatched"] as? String, lastWatched, name)
            XCTAssertEqual(server.puts.count, puts, name)
            XCTAssertEqual(store.continueWatching.map(\.id), [], name)
            store.toggleWatchlist(meta)
            store.toggleWatchlist(meta)
            await again()
            XCTAssertEqual(server.place(show), 900_000, name)
            XCTAssertEqual(store.continueWatching.map(\.id), [], name + ", listed")
            ProfileStore.shared.switchTo(made[0])
            await account.sync()
            XCTAssertEqual(store.continueWatching.map(\.id), [show], name)
            ProfileStore.shared.switchTo(made[1])
            store.playbackEnded(media: MediaRef(metaId: show, type: "series", videoId: show + ":1:6", name: "Test", season: 1, episode: 6), position: 300, duration: 2400, finished: false)
            await again()
            XCTAssertEqual(server.place(show), 300_000, name)
            store.setWatched(true, meta: meta, videoIds: [show + ":1:6"])
            await again()
            XCTAssertEqual(server.place(show), 0, name + ", its own place is over")
        }
    }

    /// The next episode that marking one turns up is this person's own, too: the place in the account is the other one's, and stays as
    /// long as this person doesn't watch (BUG 884).
    func testTheNextEpisodeAfterAMarkLeavesTheOtherOnesPlaceAlone() async throws {
        var show = "", count = 0      // another title each time
        func meta(_ videos: [Video]? = nil) -> MetaItem { var meta = MetaItem(id: show, type: "series", name: "Test"); meta.videos = videos; return meta }
        func full() throws -> MetaItem { meta( try (1...8).map { try JSONDecoder().decode(Video.self, from: Data(#"{"id":"\#(show):1:\#($0)","season":1,"episode":\#($0),"released":"2020-01-0\#($0)T00:00:00.000Z"}"#.utf8)) }) }
        func next() async throws { let full = try full(); await store.findNext(show, lookUp: { _, _ in full }); await again() }
        func spot() -> String {
            let state = server.items[show]?["state"] as? [String: Any] ?? [:]
            return "\((state["video_id"] as? String ?? "").suffix(1))@\(Int(server.place(show)))"
        }
        /// The other one is at episode 3, unless `place` is 0; then this comes from this person's other device.
        func start(_ arrives: (Int, LinkValue), place: Double = 900, at episode: Int = 3) async {
            count += 1; show = "tt98\(10 + count)"
            var item = record(show, "series", listed: true, place: place, ago: 60), state = item["state"] as! [String: Any]
            state["video_id"] = "\(show):1:\(episode)"; item["state"] = state
            server.items[show] = item
            await again()
            come("watch|\(show)|\(show):1:\(arrives.0)", arrives.1)
            await again()
            server.puts = []
        }
        func mark(_ n: Int, _ on: Bool = true) { store.setWatched(on, meta: meta(), videoIds: ["\(show):1:\(n)"]) }
        var step = LinkValue.null
        if case .object(var row) = title("series", position: 0) { row["next"] = .bool(true); row["duration"] = .number(0); step = .object(row) }
        let arrivals: [(String, (Int, LinkValue))] = [("off 1", (1, .null)), ("off 3", (3, .null)), ("next 2 there", (2, step)), ("at 2 there", (2, title("series", position: 600)))]
        for (what, arrives) in arrivals {
            for restarts in [false, true] {
                for marks in restarts ? [[1]] : [[1, 5], [5], [2]] {
                    let name = "\(what), marked \(marks)\(restarts ? ", restarted" : "")"
                    await start(arrives)
                    let before = (server.items[show]?["state"] as? [String: Any])?["lastWatched"] as? String
                    for n in marks {
                        mark(n)
                        if restarts { store.flush(); LibraryStore.useActiveProfile(); StremioAccount.useActiveProfile() }
                        try await next()
                        XCTAssertEqual(spot(), "3@900000", "\(name), at \(n)")
                    }
                    mark(marks[0], false)
                    await again(); await again()
                    XCTAssertEqual(spot(), "3@900000", "\(name), and one set to not watched")
                    XCTAssertEqual((server.items[show]?["state"] as? [String: Any])?["lastWatched"] as? String, before, name)
                    XCTAssertEqual(server.puts.count, 0, name)
                    store.hideFromContinue(show); await again()
                    XCTAssertEqual(spot(), "3@900000", "\(name), and taken off here")
                    XCTAssertFalse(store.continueWatching.contains { $0.id == show }, "\(name), and taken off here")
                    ProfileStore.shared.switchTo(made[0]); await again()
                    XCTAssertEqual(store.continueWatching.first { $0.id == show }?.progress?.videoId, show + ":1:3", "\(name), the other one's list")
                    ProfileStore.shared.switchTo(made[1])
                }
            }
        }
        // Watched here to the end: that is this person's place in the account from now on, as ever.
        for (what, arrives) in arrivals {
            await start(arrives)
            store.playbackEnded(media: MediaRef(metaId: show, type: "series", videoId: show + ":1:5", name: "Test", season: 1, episode: 5), position: 2400, duration: 2400, finished: true)
            try await next()
            XCTAssertEqual(spot(), "6@1", "\(what), then watched 5")
        }
        // Nobody is anywhere in it: the next episode is told.
        await start((1, .null), place: 0); mark(1); try await next()
        XCTAssertEqual(spot(), "2@1", "nobody's place")
        // This person's other device told the account itself: the place there is their own.
        await start((3, step), place: 0.001); mark(5); try await next()
        XCTAssertEqual(spot(), "6@1", "their own next one")
        // The other one no longer uses it.
        await start((1, .null)); ProfileStore.shared.switchTo(made[0]); account.signOut(); ProfileStore.shared.switchTo(made[1]); await again()
        mark(1); try await next()
        XCTAssertEqual(spot(), "2@1", "alone with it")
    }

    /// The same for a film: the account hears whether it was watched, and keeps the place for the other one.
    func testAFilmMarkedAfterItWasTakenOffElsewhere() async {
        for on in [true, false] {
            let id = on ? "tt9711" : "tt9712", name = "watched \(on)", meta = MetaItem(id: id, type: "movie", name: "Test")
            var item = record(id, "movie", listed: false, place: 900, ago: 60), state = item["state"] as! [String: Any]
            state["video_id"] = id
            if !on { state["timesWatched"] = 1 }
            item["state"] = state
            server.items[id] = item
            await account.sync()
            XCTAssertTrue(store.continueWatching.contains { $0.id == id }, name)
            come("watch|\(id)|\(id)", .null)
            await again()
            XCTAssertFalse(store.continueWatching.contains { $0.id == id }, name)
            store.setWatched(on, meta: meta, videoIds: [id])
            await again()
            let now = server.items[id]?["state"] as? [String: Any]
            XCTAssertEqual(server.place(id), 900_000, name)
            XCTAssertEqual(now?["lastWatched"] as? String, state["lastWatched"] as? String, name)
            XCTAssertEqual((now?["timesWatched"] as? NSNumber)?.intValue, on ? 1 : 0, name)
            XCTAssertEqual((now?["flaggedWatched"] as? NSNumber)?.intValue ?? 0, 0, name)
            XCTAssertFalse(store.continueWatching.contains { $0.id == id }, name)
            ProfileStore.shared.switchTo(made[0])
            await account.sync()
            XCTAssertTrue(store.continueWatching.contains { $0.id == id }, name)
            ProfileStore.shared.switchTo(made[1])
        }
    }

    func testAddedElsewhereStaysWithThatPerson() async {
        come("watchlist|" + new, title("movie"))
        come("watch|\(show)|\(show):1:1", title("series", position: 1200))
        come("watch|tt9704|tt9704", title("movie", position: 900))
        await again()
        XCTAssertEqual(server.puts.count, 0)
        XCTAssertEqual(store.watchlist.map(\.id).sorted(), [film, show, new])
        XCTAssertEqual(store.entry(show)?.progress?.position, 1200)
        XCTAssertEqual(store.entry("tt9704")?.progress?.position, 900)
    }

    func testWhatIsDoneHereGoesToTheAccount() async {
        store.toggleWatchlist(MetaItem(id: film, type: "movie", name: "Test"))
        store.toggleWatchlist(MetaItem(id: new, type: "movie", name: "Test"))
        store.hideFromContinue(show)
        await again()
        XCTAssertFalse(server.isListed(film))
        XCTAssertTrue(server.isListed(new))
        XCTAssertEqual(server.place(show), 0)
    }

    func testOnlyWhatIsDoneHereGoes() async {
        come("watchlist|" + new, title("movie"))
        store.playbackEnded(media: MediaRef(metaId: new, type: "movie", videoId: new, name: "Test"), position: 700, duration: 2400, finished: false)
        come("watch|\(show)|\(show):1:1", title("series", position: 1200))
        store.toggleWatchlist(MetaItem(id: show, type: "series", name: "Test"))
        await again()
        XCTAssertEqual(server.place(new), 700_000)
        XCTAssertFalse(server.isListed(new))
        XCTAssertTrue(store.isInWatchlist(new))
        XCTAssertFalse(server.isListed(show))
        XCTAssertEqual(server.place(show), 600_000)
        XCTAssertEqual(store.entry(show)?.progress?.position, 1200)
        // Put on here by hand: now it is told.
        store.addToWatchlist(MetaItem(id: new, type: "movie", name: "Test"))
        await again()
        XCTAssertTrue(server.isListed(new))
    }

    func testWhatTheAccountChangesLaterCounts() async {
        come("watchlist|" + film, .null)
        come("watch|\(show)|\(show):1:1", .null)
        await again()
        server.items[film] = record(film, "movie", listed: false, ago: -1)
        await account.sync()
        server.items[film] = record(film, "movie", listed: true, ago: -2)
        server.items[show] = record(show, "series", listed: true, place: 1500, ago: -120)
        await again()
        XCTAssertTrue(store.isInWatchlist(film))
        XCTAssertEqual(store.entry(show)?.progress?.position, 1500)
    }

    /// Taken off in the account by whoever: off this screen, but not off the other devices of the one who is watching (BUG 778).
    /// Taken off here by hand, or by somebody who has the account alone, it is told as before.
    func testTakenOffInTheAccountStaysOnOnesOwnDevices() async {
        let key = "watchlist|" + film
        func told() -> LinkItem? { self.told[key] }
        store.addToWatchlist(MetaItem(id: film, type: "movie", name: "Test"))
        await again()
        XCTAssertEqual(told()?.v.isNull, false)
        server.items[film] = record(film, "movie", listed: false, ago: -1)
        for _ in 1...2 {
            await again()
            XCTAssertFalse(store.isInWatchlist(film), "as the account says")
            XCTAssertEqual(told()?.v.isNull, false, "nobody hears that it was taken off")
        }
        // Later alone with the account: what was taken off before then stays untold.
        ProfileStore.shared.switchTo(made[0]); account.signOut(); ProfileStore.shared.switchTo(made[1])
        XCTAssertFalse(account.isShared)
        await again()
        XCTAssertEqual(told()?.v.isNull, false)
        store.addToWatchlist(MetaItem(id: film, type: "movie", name: "Test"))
        _ = told()
        store.toggleWatchlist(MetaItem(id: film, type: "movie", name: "Test"))
        XCTAssertEqual(told()?.v.isNull, true, "by hand")
        store.addToWatchlist(MetaItem(id: film, type: "movie", name: "Test"))
        await again()
        XCTAssertEqual(told()?.v.isNull, false)
        server.items[film] = record(film, "movie", listed: false, ago: -60)
        await again()
        XCTAssertFalse(store.isInWatchlist(film))
        XCTAssertEqual(store.takenOffInAccount.keys.sorted(), [key], "alone with the account it is told with its time")
    }

    /// What the other devices of the one who is watching hear.
    private var told: [String: LinkItem] { LinkCenter.shared.openForCloud().book.items }
    private func meta(_ id: String) -> MetaItem { MetaItem(id: id, type: id == show ? "series" : "movie", name: "Test") }
    /// From this person's own file on GitHub, also when an older app wrote it.
    private func comeFromFile(_ key: String, _ value: LinkValue, at: Double = LinkSync.now + 5) {
        let (book, table, _) = LinkCenter.shared.openForCloud()
        LinkSync.merge(book, table, LinkSync.items(.object([key: .object(["at": .number(at), "v": value, "h": .number(1)])]), now: at), now: at)
    }

    /// On the watchlist only through the shared account: shown here, and not told as this person's own (BUG 778).
    func testAWatchlistThatOnlyCameFromTheSharedAccountIsHeldBack() async {
        XCTAssertEqual(store.watchlist.map(\.id).sorted(), [film, show])
        XCTAssertNil(told["watchlist|" + film])
        XCTAssertNil(told["watchlist|" + show])
        // Put on by hand, and named by another device of this person: own from then on, also after it goes from the account.
        store.addToWatchlist(meta(film))
        comeFromFile("watchlist|" + show, title("series"))
        store.toggleWatchlist(meta(new))
        await again()
        for id in [film, show, new] { XCTAssertEqual(told["watchlist|" + id]?.v.isNull, false, id) }
        for id in [film, show] { server.items[id] = record(id, id == show ? "series" : "movie", listed: false, ago: -1) }
        await again()
        XCTAssertEqual(store.watchlist.map(\.id), [new])
        for id in [film, show, new] { XCTAssertEqual(told["watchlist|" + id]?.v.isNull, false, id) }
        // The one who had the account first was alone with it then: told as ever.
        ProfileStore.shared.switchTo(made[0])
        XCTAssertEqual(told["watchlist|" + film]?.v.isNull, false)
    }

    /// Held back is never told as removed: neither when the other person signs out, nor when somebody signs in again after that.
    func testNothingHeldBackIsToldAsRemoved() async {
        func look(_ step: String) { for (key, item) in told where key.hasPrefix("watchlist|") { XCTAssertFalse(item.v.isNull, "\(step) \(key)") } }
        look("held back")
        ProfileStore.shared.switchTo(made[0]); account.signOut(); ProfileStore.shared.switchTo(made[1])
        await again()
        look("alone")
        XCTAssertEqual(told["watchlist|" + film]?.v.isNull, false, "alone with the account, as ever")
        ProfileStore.shared.switchTo(made[0]); signIn("pretend-key-000001"); await account.sync(); ProfileStore.shared.switchTo(made[1])
        XCTAssertTrue(account.isShared)
        await again()
        look("shared again")
        // By hand it is.
        store.toggleWatchlist(meta(film))
        XCTAssertEqual(told["watchlist|" + film]?.v.isNull, true)
    }

    /// A place somebody else may have left in the shared account is shown, and not told as this person's own. Nor does it, or its
    /// end, take away what this person's other devices have.
    func testPlacesOfTheSharedAccountAreHeldBack() async {
        let first = "watch|\(show)|\(show):1:1", second = "watch|\(show)|\(show):1:2"
        func watchHere() async {
            store.playbackEnded(media: MediaRef(metaId: show, type: "series", videoId: show + ":1:1", name: "Test"), position: 700, duration: 2400, finished: false)
            await again()
            XCTAssertEqual(told[first]?.v["position"]?.number, 700, "their own, also after the account gave it back")
        }
        /// Done in the account by somebody, a little later.
        func there(_ video: String, _ place: Double) async {
            var item = record(show, "series", listed: true, place: place, ago: -5), state = item["state"] as! [String: Any]
            state["video_id"] = show + video
            item["state"] = state
            server.items[show] = item
            await again()
        }
        XCTAssertEqual(store.entry(show)?.progress?.position, 600)
        XCTAssertNil(told[first])

        await watchHere()
        await there(":1:2", 1500)
        XCTAssertEqual(store.entry(show)?.progress?.videoId, show + ":1:2", "shown as ever")
        XCTAssertNil(told[second])
        XCTAssertEqual(told[first]?.v["position"]?.number, 700)
        // Taken off by hand: that is told.
        store.hideFromContinue(show)
        XCTAssertEqual(told[first]?.v.isNull, true)
    }
    func testAnEndInTheSharedAccountIsNotTold() async {
        let place = "watch|\(show)|\(show):1:1"
        func watchHere() {
            store.playbackEnded(media: MediaRef(metaId: show, type: "series", videoId: show + ":1:1", name: "Test"), position: 700, duration: 2400, finished: false)
        }
        watchHere()
        // The sync looks (each second, 20 with the player open). For an end that comes in before that, see the next test.
        XCTAssertEqual(told[place]?.v["position"]?.number, 700)
        await again()
        server.items[show] = record(show, "series", listed: true, place: 0, ago: -5)
        await again()
        XCTAssertNil(store.entry(show)?.progress)
        XCTAssertEqual(told[place]?.v["position"]?.number, 700)
        // Marked as watched there.
        watchHere()
        XCTAssertEqual(told[place]?.v["position"]?.number, 700)
        var seen = LibraryEntry(id: show, type: "series", name: "Test")
        seen.watched = [show + ":1:1"]
        store.merge(remote: [seen], watchedAt: [show + ":1:1": Date().addingTimeInterval(5)], isShared: true)
        XCTAssertNil(store.entry(show)?.progress)
        XCTAssertEqual(told[place]?.v["position"]?.number, 700)
        // By hand it is told.
        store.setWatched(true, meta: meta(show), videoIds: [show + ":1:1"])
        XCTAssertEqual(told[place]?.v.isNull, true)
    }

    /// The place was left a moment ago, before the sync looked by itself, and somebody ends the title in the shared account: this
    /// person's other devices still hear of the place (BUG 825).
    func testAPlaceIsToldAlsoWhenItEndsInTheSharedAccountRightAfter() async throws {
        let place = "watch|\(show)|\(show):1:1", tv = "test-825"
        // Without another device nothing is kept for one.
        TVRemoteStore.shared.adopt(TVRemoteTarget(id: tv, name: "TV", host: "127.0.0.1", port: 9, token: "test", profile: made.last))
        defer { TVRemoteStore.shared.forget(tv) }
        XCTAssertTrue(LinkCenter.shared.screens.contains { $0.id == tv })
        XCTAssertTrue(account.isShared)
        await again()
        // A look that was already planned is over by then, so it isn't what tells the place.
        try await Task.sleep(for: .milliseconds(1500))
        XCTAssertNil(told[place])
        store.playbackEnded(media: MediaRef(metaId: show, type: "series", videoId: show + ":1:1", name: "Test"), position: 700, duration: 2400, finished: false)
        XCTAssertEqual(store.entry(show)?.progress?.position, 700)
        server.items[show] = record(show, "series", listed: true, place: 0, ago: -5)
        await account.sync()
        XCTAssertNil(store.entry(show)?.progress, "it ended there")
        XCTAssertEqual(told[place]?.v["position"]?.number, 700)
        await again()
        XCTAssertEqual(told[place]?.v["position"]?.number, 700)
    }

    /// What somebody ticked in the shared account is shown, and not told as this person's own (BUG 786).
    func testTicksOfTheSharedAccountAreHeldBack() async throws {
        func told(_ video: String) -> Double? { WatchedTicks.place(of: video).flatMap { store.openTicks()?[$0.key]?[$0.episode] } }
        /// A round with this person's own file.
        func round(_ more: WatchedTicks.Shelf = [:]) throws { store.adoptTicks(try XCTUnwrap(store.openTicks()).merging(more, uniquingKeysWith: WatchedTicks.join)) }
        func there(_ videos: [String], at: Date = Date()) {
            var seen = LibraryEntry(id: show, type: "series", name: "Test")
            seen.watched = Set(videos)
            store.merge(remote: [seen], watchedAt: Dictionary(uniqueKeysWithValues: videos.map { ($0, at) }), isShared: account.isShared)
        }
        let one = show + ":1:1", two = show + ":1:2", three = show + ":1:3", four = show + ":1:4"
        XCTAssertTrue(account.isShared)
        // Before the first round every tick has the time "unknown".
        try round()
        store.setWatched(true, meta: meta(show), videoIds: [one])
        try round()
        there([one, two, three, four])
        store.flush(); LibraryStore.useActiveProfile()
        for video in [one, two, three, four] { XCTAssertTrue(store.isWatched(metaId: show, videoId: video), "shown as ever") }
        XCTAssertGreaterThan(told(one) ?? 0, WatchedTicks.unknown)
        for video in [two, three, four] { XCTAssertNil(told(video)) }
        // Theirs: by hand, and from another device.
        store.setWatched(true, meta: meta(show), videoIds: [two])
        XCTAssertGreaterThan(told(two) ?? 0, WatchedTicks.unknown)
        try round(["seen|\(show)|1": ["3": 1_700_000_000]])
        XCTAssertEqual(told(three), 1_700_000_000)
        XCTAssertNil(told(four)); XCTAssertTrue(store.isWatched(metaId: show, videoId: four))
        // Set to not watched here, watched later by the other one: shown, and what this person did stays told.
        store.setWatched(false, meta: meta(show), videoIds: [two])
        let off = try XCTUnwrap(told(two))
        XCTAssertLessThan(off, 0)
        there([two], at: Date().addingTimeInterval(600))
        try round()
        XCTAssertTrue(store.isWatched(metaId: show, videoId: two)); XCTAssertEqual(told(two), off)
        // Gone from the account: nothing is taken off, here or elsewhere.
        there([])
        XCTAssertTrue(store.isWatched(metaId: show, videoId: one)); XCTAssertGreaterThan(told(one) ?? 0, 0); XCTAssertNil(told(four))
    }

    /// The same for add-ons: one the shared account brought isn't told, until this person does something with it.
    func testAddOnsOfTheSharedAccountAreHeldBack() {
        XCTAssertTrue(account.isShared)
        let addOns = AddonStore.shared
        func addOn(_ name: String) -> Addon {
            Addon(transportUrl: "https://\(name).example/manifest.json", manifest: AddonManifest(id: "test.shared.\(name)", version: "1", name: name, types: ["movie"]))
        }
        func key(_ a: Addon) -> String { CloudAddons.family + CloudAddons.id(a.transportUrl) }
        let own = addOn("own"), theirs = ["one", "two", "three"].map(addOn)
        defer { for a in [own] + theirs { addOns.remove(a) }; addOns.forgetRemoved() }
        addOns.merge(accountAddons: theirs, isShared: true)
        addOns.add(own)
        XCTAssertTrue(theirs.allSatisfy { addOns.isInstalled($0.transportUrl) }, "here it is as ever")
        XCTAssertEqual(Set(addOns.syncValues.keys), [key(own)])
        XCTAssertTrue(addOns.isTheirs(key: key(theirs[0])), "held back, not gone")
        // Another device moves this person's own one: nothing of the others goes away or moves.
        let order = addOns.addons
        addOns.applySynced([key(own): .object(["url": .string(own.transportUrl), "n": .number(0)])])
        XCTAssertEqual(addOns.addons, order)
        XCTAssertEqual(Set(addOns.syncValues.keys), [key(own)])
        // Turned off by hand, and named by another device.
        addOns.setOff(true, theirs[0])
        addOns.applySynced([key(theirs[1]): .object(["url": .string(theirs[1].transportUrl), "n": .number(1)])])
        XCTAssertEqual(Set(addOns.syncValues.keys), Set([own, theirs[0], theirs[1]].map(key)))
        // Alone with the account, as ever.
        ProfileStore.shared.switchTo(made[0]); account.signOut(); ProfileStore.shared.switchTo(made[1])
        XCTAssertEqual(Set(AddonStore.shared.syncValues.keys), Set(([own] + theirs).map(key)))
    }

    /// A library from before this was noted (1.6.0): nobody knows whose it is, so it stays and is told as ever.
    func testAnUnmarkedTitleIsToldAsEver() async {
        var old = store.entry(film)
        old?.isTheirs = nil
        store.keep(old, as: film)
        await again()
        XCTAssertTrue(store.isInWatchlist(film))
        XCTAssertEqual(told["watchlist|" + film]?.v.isNull, false)
        XCTAssertNil(told["watchlist|" + show])
    }

    /// One the account still has under its TMDB number.
    func testUnderANumber() async {
        let number = "tmdb:9705", own = "tt9705"
        server.items[number] = record(number, "movie", listed: true)
        await account.sync()
        XCTAssertTrue(store.isInWatchlist(number))
        LinkSync.look(book, table, now: LinkSync.now)
        come("watchlist|" + number, .null)
        XCTAssertFalse(store.isInWatchlist(number))
        store.join(MetaItem(id: number, type: "movie", name: "Test"), as: own)
        await again()
        XCTAssertTrue(server.isListed(number) || server.isListed(own))
        XCTAssertFalse(store.isInWatchlist(own) || store.isInWatchlist(number))
    }

    /// A place comes in under the number the account has the title under, then its own id is found, and the title is taken out
    /// of the history here: it stays out, under both, and what else the account has of it stays.
    func testTakenOutHereAfterAPlaceUnderANumber() async {
        for (n, isListed) in [(9706, false), (9707, true)] {
            let number = "tmdb:\(n)", own = "tt\(n)"
            server.items[number] = record(number, "series", listed: isListed, place: 600)
            await account.sync()
            store.adoptProgress(MetaItem(id: number, type: "series", name: "Test"), WatchProgress(videoId: number + ":1:1", position: 900, duration: 2400, season: 1, episode: 1, updatedAt: Date()))
            store.join(MetaItem(id: number, type: "series", name: "Test"), as: own)
            await again()
            XCTAssertEqual(store.entry(own)?.progress?.position, 900)
            XCTAssertEqual(server.place(number), 600_000, "the other person's place")
            store.removeFromHistory(own)
            for _ in 1...3 {
                await again()
                XCTAssertFalse(store.continueWatching.contains { [own, number].contains($0.id) })
                XCTAssertEqual(server.place(number) + server.place(own), 0)
                XCTAssertEqual(server.isListed(number) || server.isListed(own), isListed)
                XCTAssertEqual(store.isInWatchlist(own), isListed)
            }
        }
    }

    /// The same, taken off on another device: then only this person no longer has it.
    func testTakenOffElsewhereAfterAPlaceUnderANumber() async {
        let number = "tmdb:9708", own = "tt9708"
        server.items[number] = record(number, "series", listed: false, place: 600)
        await account.sync()
        store.adoptProgress(MetaItem(id: number, type: "series", name: "Test"), WatchProgress(videoId: number + ":1:1", position: 900, duration: 2400, season: 1, episode: 1, updatedAt: Date()))
        store.join(MetaItem(id: number, type: "series", name: "Test"), as: own)
        await again()
        XCTAssertEqual(store.entry(own)?.progress?.position, 900)
        store.dropProgress(own, videoId: own + ":1:1", at: Date())
        for _ in 1...2 {
            await again()
            XCTAssertNil(store.entry(own)?.progress)
            XCTAssertEqual(server.place(number), 600_000)
        }
    }

    /// Taken off on another device of this person, and what an older app wrote before that only arrives now: it stays away here,
    /// and the other person keeps it (BUG 625).
    func testAPlaceTakenOffElsewhereStaysForTheOtherPerson() async {
        for isNumber in [true, false] {
            let number = "tmdb:971\(isNumber ? 1 : 0)", own = "tt971\(isNumber ? 1 : 0)", video = own + ":1:1"
            server.items[number] = record(number, "series", listed: true, place: 600)
            await account.sync()
            store.join(MetaItem(id: number, type: "series", name: "Test"), as: own)
            await again()
            XCTAssertEqual(store.entry(own)?.progress?.position, 600)
            let (book, table, _) = LinkCenter.shared.openForCloud(), off = Date().addingTimeInterval(5), at = off.timeIntervalSince1970 * 1000
            LinkSync.merge(book, table, LinkSync.items(.object(["watch|\(own)|\(video)": .object(["at": .number(at), "v": .null, "h": .number(1)])]), now: at), now: at)
            await rest()
            XCTAssertNil(store.entry(own)?.progress)
            let late = isNumber ? number : own
            server.items[late] = record(late, "series", listed: true, place: 1800, ago: -3)
            for _ in 1...3 {
                await again()
                XCTAssertNil(store.entry(own)?.progress, late)
                XCTAssertFalse(store.continueWatching.contains { [own, number].contains($0.id) }, late)
                XCTAssertEqual(max(server.place(own), server.place(number)), 1_800_000, late)
                XCTAssertTrue(store.isInWatchlist(own), late)
            }
            ProfileStore.shared.switchTo(made[0])
            for _ in 1...2 { await account.sync(); await rest() }
            XCTAssertEqual(store.entries.values.filter { [own, number].contains($0.id) }.compactMap { $0.progress?.position }.max(), 1800, late)
            ProfileStore.shared.switchTo(made[1])
            await again()
            XCTAssertFalse(store.continueWatching.contains { [own, number].contains($0.id) }, late)
        }
    }

    /// The same when the title was moved to its own id before this person ever had it under the number (BUG 688): by the other
    /// person here, or on another phone while its page is opened here before or after the older place arrives.
    func testAPlaceUnderANumberOnlyOthersKnewStaysAway() async {
        func look() async { for _ in 1...3 { await account.sync(); await rest() } }
        for (n, way) in ["moved here", "page opened before", "page opened after"].enumerated() {
            let number = "tmdb:972\(n)", own = "tt972\(n)", video = own + ":1:1", meta = MetaItem(id: number, type: "series", name: "Test")
            func shown() -> [String] { store.continueWatching.map(\.id).filter { [own, number].contains($0) } }
            if n == 0 {
                ProfileStore.shared.switchTo(made[0])
                server.items[number] = record(number, "series", listed: true, place: 600)
                await account.sync()
                store.join(meta, as: own)
                await rest()
                ProfileStore.shared.switchTo(made[1])
            } else {
                server.items[number] = record(number, "series", listed: false)
                server.items[own] = record(own, "series", listed: true, place: 600)
            }
            await look()
            XCTAssertEqual(server.place(number), 0, way)
            if n == 1 { store.join(meta, as: own) }
            XCTAssertEqual(shown(), [own], way)

            let (book, table, _) = LinkCenter.shared.openForCloud(), at = Date().addingTimeInterval(5).timeIntervalSince1970 * 1000
            LinkSync.merge(book, table, LinkSync.items(.object(["watch|\(own)|\(video)": .object(["at": .number(at), "v": .null, "h": .number(1)])]), now: at), now: at)
            await rest()
            XCTAssertEqual(shown(), [], way)
            server.items[number] = record(number, "series", listed: true, place: 1800, ago: -3)
            if n == 2 { await account.sync(); store.join(meta, as: own) }
            for _ in 1...3 {
                await account.sync(); await rest()
                XCTAssertEqual(shown(), [], way)
                XCTAssertEqual(max(server.place(own), server.place(number)), 1_800_000, way)
            }

            ProfileStore.shared.switchTo(made[0])
            await look()
            XCTAssertEqual(store.entries.values.filter { [own, number].contains($0.id) }.compactMap { $0.progress?.position }.max(), 1800, way)
            ProfileStore.shared.switchTo(made[1])
            await look()
            XCTAssertEqual(shown(), [], way)
            // Watched on after it was taken off.
            server.items[number] = record(number, "series", listed: true, place: 2000, ago: -10)
            await look()
            XCTAssertEqual(shown(), [own], way)
            XCTAssertEqual(store.entry(own)?.progress?.position, 2000, way)
            XCTAssertEqual(max(server.place(own), server.place(number)), 2_000_000, way)
        }
    }

    /// BUG 884, 1218: this person's other devices take a series off, at the episode the other one who uses the account is at, or at another.
    /// In every order the two removals can come in, with "by hand" and without it (as 1.6.0 passes them on), at once or with a restart in
    /// between: the account isn't written to, and the other one's list keeps their place, here and on a device of their own. This
    /// person's own list loses it, also when the account is read again, until somebody watches on.
    func testASeriesTakenOffElsewhereNeverTouchesTheOtherOnesPlace() async throws {
        func key(_ id: String, _ n: Int) -> String { "watch|\(id)|\(id):1:\(n)" }
        struct Case { var id: String, theirs: Int, marks: Int, order: [[Int]], name: String }
        let orders: [[[Int]]] = [[[4], [2]], [[2], [4]], [[2, 4]], [[4]], [[2]]]

        /// This person's other devices: one is at 2 and takes the series off there, one was at 4 and takes that off along with it. Both as
        /// the sync itself tells them.
        func removals(_ id: String) -> [Int: LinkItem] {
            func row() -> LinkValue { .object(["type": .string("series"), "name": .string("Test"), "poster": .string(""), "position": .number(600), "duration": .number(2400)]) }
            var held = [key(id, 2): row()]
            let one = LinkBook(), two = LinkBook(), start = LinkSync.now
            let reads = LinkTable([LinkLine(key: "watch|", read: { held }, write: { _ in }, byHand: true)]), writes = LinkTable([LinkLine(key: "watch|", read: { [:] }, write: { _ in }, byHand: true)])
            LinkSync.look(one, reads, now: start - 20); held = [:]; LinkSync.look(one, reads, now: start)
            LinkSync.merge(two, writes, [key(id, 4): LinkItem(at: start - 20, v: row())], now: start); LinkSync.merge(two, writes, one.items, now: start)
            return [2, 4].reduce(into: [:]) { $0[$1] = two.items[key(id, $1)] }
        }
        /// As it arrives. 1.6.0 passes a removal on with its time and without "by hand".
        func wire(_ id: String, _ all: [Int: LinkItem], marked: (Int) -> Bool) -> [String: LinkItem] {
            LinkSync.items(.object(Dictionary(uniqueKeysWithValues: all.map { n, item in
                (key(id, n), marked(n) ? item.row : .object(["at": .number(item.at), "v": .null]))
            })), now: LinkSync.now)
        }
        func play(_ id: String, _ n: Int, _ position: Double) {
            store.playbackEnded(media: MediaRef(metaId: id, type: "series", videoId: "\(id):1:\(n)", name: "Test", season: 1, episode: n), position: position, duration: 2400, finished: false)
        }
        func at(_ id: String) -> Int? { store.continueWatching.first { $0.id == id }?.progress.flatMap { Int($0.videoId.split(separator: ":").last ?? "") } }
        func person(_ n: Int) async { store.flush(); ProfileStore.shared.switchTo(made[n]); await account.sync(); await rest() }
        for restarts in [false, true] {
            var cases: [Case] = []
            for theirs in [2, 4, 5] { for marks in 0...3 { for order in orders {
                cases.append(Case(id: "tt98\(restarts ? 1 : 0)\(100 + cases.count)", theirs: theirs, marks: marks, order: order, name: "theirs \(theirs), marks \(marks), \(order), restarts \(restarts)"))
            } } }
            XCTAssertEqual(cases.count, 60)
            // This person at 2 here, then the other one further, or at the same.
            for c in cases { play(c.id, 2, 600) }
            await rest()
            XCTAssertEqual(server.puts.filter { p in cases.contains { $0.id == p["_id"] as? String } }.isEmpty, false, "what is done here is sent")
            try await Task.sleep(for: .milliseconds(1100))
            for c in cases {
                var item = record(c.id, "series", listed: true, place: 900, ago: 0), state = item["state"] as! [String: Any]
                state["video_id"] = "\(c.id):1:\(c.theirs)"; item["state"] = state
                server.items[c.id] = item
            }
            await person(0); await person(1)
            for c in cases { XCTAssertEqual(at(c.id), c.theirs, c.name); XCTAssertEqual(store.entry(c.id)?.placeIsTheirs, true, c.name) }
            try await Task.sleep(for: .milliseconds(50))
            let all = Dictionary(uniqueKeysWithValues: cases.map { ($0.id, removals($0.id)) }), account = server.items as NSDictionary
            for c in cases { XCTAssertEqual(all[c.id]?.values.filter { $0.v.isNull && $0.byHand }.count, 2, c.name) }
            server.puts = []

            func check(_ step: String) async {
                await rest(); store.flush()
                XCTAssertEqual(server.puts.compactMap { $0["_id"] as? String }, [], "\(step), the account is left alone")
                XCTAssertTrue(account.isEqual(to: server.items), "\(step), the account has what it had")
                await person(0)
                for c in cases {
                    XCTAssertEqual(at(c.id), c.theirs, "\(step), the other one's list, \(c.name)")
                    XCTAssertEqual(store.entry(c.id)?.progress?.position, 900, "\(step), the other one's list, \(c.name)")
                }
                XCTAssertEqual(told.filter { item in item.value.v.isNull && cases.contains { item.key.hasPrefix("watch|\($0.id)|") } }.count, 0, "\(step), nor do their devices hear of it")
                await person(1)
                XCTAssertEqual(server.puts.count, 0, step)
                for c in cases { let n = at(c.id); XCTAssertTrue(n == nil || n == c.theirs, "\(step), \(c.name)") }
            }
            func arrive(_ items: [String: LinkItem]) {
                let (book, table, _) = LinkCenter.shared.openForCloud()
                LinkSync.merge(book, table, items, now: LinkSync.now)
            }
            for step in 0...1 {
                for c in cases where step < c.order.count {
                    let now = all[c.id]!.filter { c.order[step].contains($0.key) }
                    arrive(wire(c.id, now) { c.marks == 0 || (c.marks == 2 && $0 == 2) || (c.marks == 3 && $0 == 4) })
                }
                if restarts || step == 1 { await check("step \(step + 1)") }
            }
            // Then the rest, as it was told.
            for c in cases { arrive(wire(c.id, all[c.id]!) { _ in true }) }
            await check("everything"); await again(); await check("asked again")
            for c in cases {
                XCTAssertNil(at(c.id), "this person took the series off, whichever episode the other one is at, \(c.name)")
            }
            // A device of the other one's own, that only has the account.
            let own = ProfileStore.shared.add(Profile(id: "", name: "Test own device")).id
            made.append(own); ProfileStore.shared.switchTo(own); signIn("pretend-key-000003"); await self.account.sync(); await rest()
            for c in cases { XCTAssertEqual(at(c.id), c.theirs, "their own device, \(c.name)") }
            // They watch on, and both see it.
            await person(0)
            for c in cases { play(c.id, 6, 700) }
            await rest(); await person(1)
            for c in cases { XCTAssertEqual(at(c.id), 6, "watched on, \(c.name)"); XCTAssertEqual(server.place(c.id), 700_000, c.name) }
            server.puts = []
        }
    }

    /// Taken off elsewhere before the other one watched on: that is later, so it stays in this person's list too (BUG 625, 884).
    func testTheOtherOneWatchedOnAfterItWasTakenOffElsewhere() async {
        var item = record(show, "series", listed: true, place: 900, ago: 0), state = item["state"] as! [String: Any]
        state["video_id"] = show + ":1:3"; item["state"] = state; server.items[show] = item
        await again()
        let (book, table, _) = LinkCenter.shared.openForCloud()
        LinkSync.merge(book, table, ["watch|\(show)|\(show):1:1": LinkItem(at: LinkSync.now - 60_000, v: .null, byHand: true)], now: LinkSync.now)
        await again()
        XCTAssertEqual(store.entry(show)?.progress?.videoId, show + ":1:3")
        XCTAssertEqual(server.puts.count, 0)
    }

    /// The removal is here before the account says where the other one is: they watched before it, so the series doesn't come up here (BUG 884).
    func testTakenOffElsewhereBeforeTheAccountWasRead() async {
        // One this library already has, and one it never heard of.
        let new = "tt9703", (book, table, _) = LinkCenter.shared.openForCloud()
        for id in [show, new] {
            LinkSync.merge(book, table, ["watch|\(id)|\(id):1:1": LinkItem(at: LinkSync.now - 60_000, v: .null, byHand: true)], now: LinkSync.now)
            var item = record(id, "series", listed: true, place: 900, ago: 3600), state = item["state"] as! [String: Any]
            state["video_id"] = id + ":1:3"; item["state"] = state; server.items[id] = item
        }
        for _ in 1...2 { await again(); XCTAssertEqual([show, new].map { store.entry($0)?.progress?.videoId }, [nil, nil]) }
        XCTAssertEqual(store.watchlist.map(\.id).contains(new), true)
        XCTAssertEqual(server.puts.count, 0)
    }

    /// Alone with the account everything is told, as before.
    func testAloneItIsTold() async {
        ProfileStore.shared.switchTo(made[0]); account.signOut()
        ProfileStore.shared.switchTo(made[1])
        await account.sync()
        // Known here before it is taken off, so the two don't get the same time.
        LinkSync.look(book, table, now: LinkSync.now)
        come("watchlist|" + film, .null)
        come("watch|\(show)|\(show):1:1", .null)
        await again()
        XCTAssertFalse(server.isListed(film))
        XCTAssertEqual(server.place(show), 0)
    }
}
