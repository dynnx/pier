@testable import Harbor
import XCTest

/// The library only leaves when the person takes something off. A Stremio account that goes or changes is no removal (BUG 91), nor
/// is a backup (BUG 93). Looks at what linked devices and the Pier account would be told. The account is a pretend one.
@MainActor
final class KeptLibraryTests: XCTestCase {
    private var store: LibraryStore { .shared }
    private var account: StremioAccount { .shared }
    private var worlds: [String: [String: [String: Any]]] = [:], first = "", made = "", isExpired = false
    private let film = "tt1", show = "tt2", place = "watch|tt2|tt2:1:2"

    private func iso(_ ago: Double) -> String {
        let format = ISO8601DateFormatter()
        format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return format.string(from: Date().addingTimeInterval(-ago))
    }
    private func item(_ id: String, _ type: String, removed: Bool = false, changed: Double = 86_400, _ state: [String: Any] = [:]) -> [String: Any] {
        ["_id": id, "name": "Test", "type": type, "removed": removed, "temp": false, "_ctime": iso(900_000), "_mtime": iso(changed), "state": state]
    }
    private func settle() async throws {
        try await Task.sleep(for: .seconds(0.2))
        for _ in 0 ..< 100 where account.isSyncing { try await Task.sleep(for: .seconds(0.05)) }
    }
    private func signIn(_ name: String) async throws {
        account.adoptShared(.object(["authKey": .string(name), "email": .string("\(name)@example.com")]))
        try await settle()
    }
    private var told: [String: LinkItem] { LinkCenter.shared.openForCloud().book.items.filter { $0.key.hasPrefix("watch") } }

    override func setUp() async throws {
        isExpired = false
        worlds = ["a": [film: item(film, "movie"), show: item(show, "series", ["timeOffset": 600_000, "duration": 2_400_000, "video_id": "tt2:1:2", "lastWatched": iso(86_400)])],
                  // The other person took both off, later than anything in the first account.
                  "b": [film: item(film, "movie", removed: true, changed: 60), show: item(show, "series", removed: true, changed: 60)]]
        StremioAccount.pretend = { @MainActor path, body in
            if self.isExpired { throw StremioAccount.APIError(message: "Session does not exist") }
            let key = body["authKey"] as? String ?? ""
            switch path {
            case "datastoreGet": return body["all"] as? Bool == true ? Array((self.worlds[key] ?? [:]).values) : (body["ids"] as? [String] ?? []).compactMap { self.worlds[key]?[$0] }
            case "datastorePut":
                for item in body["changes"] as? [[String: Any]] ?? [] { self.worlds[key]?[item["_id"] as! String] = item }
                return ["success": true]
            default: return NSNull()
            }
        }
        first = ProfileStore.shared.activeID
        made = ProfileStore.shared.add(Profile(id: "", name: "Test kept")).id
        ProfileStore.shared.switchTo(made)
    }
    override func tearDown() async throws {
        ProfileStore.shared.switchTo(first)
        try await settle()
        ProfileStore.shared.delete(made)
        StremioAccount.pretend = nil
    }

    // MARK: The Stremio account (BUG 91)

    private func whenItLeaves(_ leave: () async throws -> Void) async throws {
        try await signIn("a")
        let before = told
        XCTAssertEqual(before.filter { !$0.value.v.isNull }.count, 3, "both titles and one place")
        try await leave()
        XCTAssertEqual(told, before, "nobody is told that anything was taken off")
        XCTAssertTrue(store.isInWatchlist(film) && store.isInWatchlist(show))
        XCTAssertEqual(store.entry(show)?.progress?.videoId, "tt2:1:2")
    }
    func testSigningOut() async throws { try await whenItLeaves { account.signOut(); try await settle() } }
    func testAnotherAccount() async throws { try await whenItLeaves { account.signOut(); try await signIn("b") } }
    func testAnotherAccountFromALinkedDevice() async throws { try await whenItLeaves { try await signIn("b") } }
    func testAnExpiredSignIn() async throws {
        try await whenItLeaves {
            isExpired = true
            await account.sync()
            XCTAssertFalse(account.isSignedIn)
        }
    }
    func testAnEmptiedCopyOfTheAccount() async throws {
        try await whenItLeaves {
            Storage.remove(ProfileSpace.current.file("stremio-library.json"))
            StremioAccount.useActiveProfile()
            await account.sync(); try await settle()
        }
    }

    // MARK: Gone from here without anyone taking it off

    func testALibraryThatIsLostOrDamaged() {
        let file = Storage.url(ProfileSpace.current.file("library.json"))
        restore([old(show, days: 7, at: "tt2:1:2"), old("tt14", days: 8)])
        let before = told
        XCTAssertEqual(before.count, 3)
        for damage in [{ try? FileManager.default.removeItem(at: file) }, { try? Data("{ no".utf8).write(to: file) }] {
            store.flush()
            damage()
            LibraryStore.useActiveProfile()
            XCTAssertEqual(told, before)
            XCTAssertEqual(store.watchlist.map(\.id).sorted(), ["tt14", show])
            XCTAssertEqual(store.entry(show)?.progress?.position, 600)
        }
    }

    func testAnotherFinishedSetting() {
        let percent = AppSettings.shared.finishedPercent
        defer { AppSettings.shared.finishedPercent = percent }
        restore([old(show, days: 7, at: "tt2:1:2")])
        let before = told
        XCTAssertEqual(before[place]?.v.isNull, false)
        AppSettings.shared.finishedPercent = 20
        XCTAssertTrue(store.continueWatching.isEmpty)
        XCTAssertEqual(told, before)
        AppSettings.shared.finishedPercent = percent
        XCTAssertEqual(told, before)
        // Watched up to there is another matter.
        store.adoptProgress(meta(show), WatchProgress(videoId: "tt2:1:2", position: 2380, duration: 2400, season: 1, episode: 2, updatedAt: Date()))
        XCTAssertEqual(told[place]?.v, .null)
    }

    /// Saved again a little later in the same fifteen seconds, which isn't told again, and only then the setting changes.
    func testAnotherFinishedSettingAfterThePlaceWasSavedAgain() {
        let percent = AppSettings.shared.finishedPercent
        defer { AppSettings.shared.finishedPercent = percent }
        restore([old(show, days: 7, at: "tt2:1:2")])
        let before = told
        store.adoptProgress(meta(show), WatchProgress(videoId: "tt2:1:2", position: 604, duration: 2400, season: 1, episode: 2, updatedAt: Date()))
        XCTAssertEqual(told[place], before[place])
        AppSettings.shared.finishedPercent = 20
        XCTAssertTrue(store.continueWatching.isEmpty)
        XCTAssertEqual(told[place], before[place], "nobody took it off")
    }
    /// Four films watched on since they were last told, and only then the setting goes below them (BUG 584).
    func testALowerSettingRightAfterWatching() {
        let percent = AppSettings.shared.finishedPercent
        defer { AppSettings.shared.finishedPercent = percent }
        let films = (1 ... 4).map { "tt90001\($0)" }
        func watch(_ id: String, to position: Double) {
            store.playbackProgress(media: MediaRef(metaId: id, type: "movie", videoId: id, name: "Film"), position: position, duration: 2400)
        }
        films.forEach { watch($0, to: 1700) }
        let before = told
        XCTAssertEqual(films.filter { before["watch|\($0)|\($0)"]?.v.isNull == false }.count, 4)
        films.forEach { watch($0, to: 1900) }
        AppSettings.shared.finishedPercent = 75
        XCTAssertTrue(store.continueWatching.isEmpty)
        XCTAssertEqual(told, before, "nobody took them off")
        AppSettings.shared.finishedPercent = percent
        XCTAssertEqual(store.continueWatching.count, 4)
        XCTAssertEqual(films.compactMap { told["watch|\($0)|\($0)"]?.v["position"]?.number }, [1900, 1900, 1900, 1900])
        // Past the mark that was there: that one was watched to its end.
        watch(films[0], to: 2300)
        AppSettings.shared.finishedPercent = 75
        XCTAssertEqual(told["watch|\(films[0])|\(films[0])"]?.v, .null)
        // As is what is watched past the new one.
        AppSettings.shared.finishedPercent = percent
        _ = told
        AppSettings.shared.finishedPercent = 80
        watch(films[1], to: 1950)
        XCTAssertEqual(told["watch|\(films[1])|\(films[1])"]?.v, .null)
    }
    /// Hidden by a lower setting, and then ended or taken off here: the others hear of that too (BUG 630).
    func testEndedOrTakenOffWhileHidden() {
        let percent = AppSettings.shared.finishedPercent
        defer { AppSettings.shared.finishedPercent = percent }
        let films = (1 ... 6).map { "tt90003\($0)" }
        func key(_ n: Int) -> String { "watch|\(films[n])|\(films[n])" }
        func media(_ n: Int) -> MediaRef { MediaRef(metaId: films[n], type: "movie", videoId: films[n], name: "Film") }
        films.indices.forEach { store.playbackProgress(media: media($0), position: 1900, duration: 2400) }
        let before = told
        XCTAssertEqual(films.indices.filter { before[key($0)]?.v.isNull == false }.count, 6)
        AppSettings.shared.finishedPercent = 75
        XCTAssertTrue(store.continueWatching.isEmpty)
        XCTAssertEqual(told, before, "nobody took them off")
        AppSettings.shared.finishedPercent = 76
        XCTAssertEqual(told, before, "hidden by the next setting too")

        store.playbackEnded(media: media(0), position: 2400, duration: 2400, finished: true)
        store.removeFromHistory(films[1])
        store.hideFromContinue(films[2])
        store.setWatched(true, meta: MetaItem(id: films[3], type: "movie", name: "Film"), videoIds: [films[3]])
        let after = told
        for n in 0 ... 3 {
            XCTAssertEqual(after[key(n)]?.v, .null, "film \(n)")
            XCTAssertGreaterThan(after[key(n)]?.at ?? 0, before[key(n)]?.at ?? .infinity, "film \(n)")
        }
        for n in 4 ... 5 { XCTAssertEqual(after[key(n)], before[key(n)], "film \(n) is only hidden") }
        XCTAssertEqual(told, after, "told once")

        AppSettings.shared.finishedPercent = percent
        XCTAssertEqual(Set(store.continueWatching.map(\.id)), [films[4], films[5]])
        XCTAssertEqual(told, after)
    }
    /// A place that came from another device and is hidden here from the start.
    func testArrivedHiddenAndTakenOff() {
        let percent = AppSettings.shared.finishedPercent, id = "tt900040", key = "watch|tt900040|tt900040"
        defer { AppSettings.shared.finishedPercent = percent }
        store.playbackProgress(media: MediaRef(metaId: id, type: "movie", videoId: id, name: "Film"), position: 1000, duration: 2400)
        guard var row = told[key]?.v.object else { return XCTFail("not told") }
        AppSettings.shared.finishedPercent = 75
        row["position"] = .number(1900)
        let (book, table, _) = LinkCenter.shared.openForCloud(), now = LinkSync.now + 1000
        LinkSync.merge(book, table, [key: LinkItem(at: now, v: .object(row))], from: "cloud", now: now)
        XCTAssertEqual(store.entry(id)?.progress?.position, 1900)
        XCTAssertTrue(store.continueWatching.isEmpty)
        XCTAssertEqual(told[key]?.v["position"]?.number, 1900, "only hidden")
        store.removeFromHistory(id)
        XCTAssertEqual(told[key]?.v, .null)
    }
    /// Known just below the new mark and saved just above it, in the same fifteen seconds.
    func testALowerSettingBetweenTwoSavesOfOneStep() {
        let percent = AppSettings.shared.finishedPercent, id = "tt900020", key = "watch|tt900020|tt900020"
        defer { AppSettings.shared.finishedPercent = percent }
        AppSettings.shared.finishedPercent = 98
        for position in [2206.0, 2209] {
            store.playbackProgress(media: MediaRef(metaId: id, type: "movie", videoId: id, name: "Film"), position: position, duration: 2400)
            XCTAssertEqual(told[key]?.v["position"]?.number, 2206)
        }
        AppSettings.shared.finishedPercent = 92
        XCTAssertTrue(store.continueWatching.isEmpty)
        XCTAssertEqual(told[key]?.v["position"]?.number, 2206)
    }
    /// The account still has the place. With the lower setting it isn't a watched episode, here or on any other device.
    func testAnotherFinishedSettingWithAnAccount() async throws {
        let percent = AppSettings.shared.finishedPercent
        defer { AppSettings.shared.finishedPercent = percent }
        try await signIn("a")
        let before = told
        AppSettings.shared.finishedPercent = 20
        await account.sync(); try await settle()
        XCTAssertFalse(store.isWatched(metaId: show, videoId: "tt2:1:2"))
        XCTAssertEqual(told, before)
        AppSettings.shared.finishedPercent = percent
        XCTAssertEqual(store.continueWatching.map(\.id), [show])
        XCTAssertEqual(((worlds["a"]?[show]?["state"] as? [String: Any])?["timeOffset"] as? NSNumber)?.doubleValue, 600_000)
    }
    func testWhichPlacesAreTheSame() {
        func at(_ position: Double, next: Bool = false) -> WatchProgress { WatchProgress(videoId: "tt2:1:2", position: position, duration: next ? 0 : 2400, updatedAt: Date(), upNext: next) }
        let known: LinkValue = .object(["position": .number(600), "duration": .number(2400)]), queued: LinkValue = .object(["position": .number(0), "next": .bool(true)])
        XCTAssertTrue(LinkSyncTable.isSamePlace(known, at(614.4)))
        XCTAssertFalse(LinkSyncTable.isSamePlace(known, at(615)))
        XCTAssertFalse(LinkSyncTable.isSamePlace(known, at(0, next: true)))
        XCTAssertTrue(LinkSyncTable.isSamePlace(queued, at(0, next: true)))
        XCTAssertFalse(LinkSyncTable.isSamePlace(queued, at(5)))
        XCTAssertFalse(LinkSyncTable.isSamePlace(.null, at(5)))
        XCTAssertFalse(LinkSyncTable.isSamePlace(nil, at(5)))
    }

    /// Watched to its end, with one look just before the finished mark and one just after it in the same fifteen seconds.
    func testAFilmWatchedToItsEndLeavesTheOtherDevices() async throws {
        for (id, below) in [("tt900001", 2206.0), ("tt900002", 2207.7)] {
            let key = "watch|\(id)|\(id)", media = MediaRef(metaId: id, type: "movie", videoId: id, name: "Film")
            store.playbackProgress(media: media, position: below, duration: 2400)
            XCTAssertEqual(told[key]?.v["position"]?.number, below.rounded())
            try await Task.sleep(for: .milliseconds(5))
            store.playbackProgress(media: media, position: 2209, duration: 2400)
            _ = told
            try await Task.sleep(for: .milliseconds(5))
            store.playbackEnded(media: media, position: 2398, duration: 2400, finished: true)
            XCTAssertEqual(told[key]?.v, .null, "seen at \(below)")
        }
    }

    // MARK: What linked devices send while a player is open

    /// Episode 5 stands paused here while another device goes on to episode 8. News of the title on screen waits for the player to close.
    private func whileItIsOpen(_ meanwhile: () -> Void) async throws -> WatchProgress? {
        func key(_ episode: Int) -> String { "watch|\(show)|\(show):1:\(episode)" }
        let media = MediaRef(metaId: show, type: "series", videoId: "\(show):1:5", name: "Test", season: 1, episode: 5)
        store.adoptProgress(meta(show), WatchProgress(videoId: media.videoId, position: 700, duration: 1500, season: 1, episode: 5, updatedAt: Date().addingTimeInterval(-1000)))
        let (book, table, _) = LinkCenter.shared.openForCloud()
        PlayerPresenter.shared.current = PlaybackRequest(url: URL(string: "https://video.invalid/a.mp4")!, title: "Test", media: media)
        defer { PlayerPresenter.shared.current = nil }
        let at = LinkSync.now - 300_000
        LinkSync.merge(book, table, [key(5): LinkItem(at: at, v: .null),
                                     key(8): LinkItem(at: at, v: .object(["type": .string("series"), "name": .string("Test"), "poster": .string(""), "position": .number(900), "duration": .number(1500)]))], now: LinkSync.now)
        XCTAssertEqual(store.entry(show)?.progress?.videoId, media.videoId, "it stays while it is on screen")
        meanwhile()
        PlayerPresenter.shared.current = nil
        store.playbackEnded(media: media, position: store.entry(show)?.progress?.position ?? 0, duration: 1500, finished: false)
        await LinkCenter.shared.playerClosed(after: .zero)
        // Looking again tells nobody anything else.
        let after = told
        XCTAssertEqual(told, after)
        XCTAssertTrue(LinkSyncTable.waitingForPlayer.isEmpty)
        return store.entry(show)?.progress
    }
    func testAPlaceThatCameWhileThePlayerWasOpen() async throws {
        let place = try await whileItIsOpen {}
        XCTAssertEqual(place?.videoId, "\(show):1:8")
        XCTAssertEqual(place?.position, 900)
        XCTAssertEqual(told["watch|\(show)|\(show):1:5"]?.v, .null)
        XCTAssertEqual(told["watch|\(show)|\(show):1:8"]?.v["position"]?.number, 900)
    }
    func testAPlaceWatchedOnHereStays() async throws {
        let place = try await whileItIsOpen {
            store.playbackProgress(media: MediaRef(metaId: show, type: "series", videoId: "\(show):1:5", name: "Test", season: 1, episode: 5), position: 760, duration: 1500)
        }
        XCTAssertEqual(place?.videoId, "\(show):1:5")
        XCTAssertEqual(place?.position, 760)
        XCTAssertEqual(told["watch|\(show)|\(show):1:5"]?.v["position"]?.number, 760)
    }

    // MARK: What linked devices take off

    func testARemovalFromALinkedDeviceGoesOnToStremio() async throws {
        try await signIn("a")
        let (book, table, _) = LinkCenter.shared.openForCloud(), now = LinkSync.now + 1000
        LinkSync.merge(book, table, ["watchlist|" + film: LinkItem(at: now, v: .null), place: LinkItem(at: now, v: .null)], now: now)
        try await settle(); try await Task.sleep(for: .seconds(0.5))
        XCTAssertEqual(worlds["a"]?[film]?["removed"] as? Bool, true)
        XCTAssertEqual(((worlds["a"]?[show]?["state"] as? [String: Any])?["timeOffset"] as? NSNumber)?.doubleValue, 0)
    }

    // MARK: What Stremio itself says was taken off (BUG 112)

    private func stremioRemoves(_ id: String, temp: Bool, ago: Double = 60) {
        worlds["a"]?[id]?["removed"] = true
        worlds["a"]?[id]?["temp"] = temp
        worlds["a"]?[id]?["_mtime"] = iso(ago)
    }

    func testARemovalInStremioGoesOnWithItsOwnTime() async throws {
        try await signIn("a")
        let before = told
        stremioRemoves(film, temp: false); stremioRemoves(show, temp: true)
        await account.sync(); try await settle()
        let after = told
        for id in [film, show] {
            XCTAssertFalse(store.isInWatchlist(id))
            XCTAssertEqual(after["watchlist|" + id]?.v, .null)
            XCTAssertEqual(after["watchlist|" + id]?.at ?? 0, (Date().timeIntervalSince1970 - 60) * 1000, accuracy: 20_000)
        }
        XCTAssertEqual(after[place], before[place], "says nothing about the place")
        XCTAssertEqual(store.entry(show)?.progress?.videoId, "tt2:1:2")
        // Closed and opened again.
        store.flush()
        LibraryStore.useActiveProfile()
        XCTAssertEqual(told, after)
        // Another device had it put on the list after that.
        let (book, table, _) = LinkCenter.shared.openForCloud(), value = try XCTUnwrap(before["watchlist|" + film])
        LinkSync.merge(book, table, ["watchlist|" + film: LinkItem(at: LinkSync.now - 30_000, v: value.v)], now: LinkSync.now)
        XCTAssertTrue(store.isInWatchlist(film))
        try await settle()
        XCTAssertEqual(told["watchlist|" + film]?.v, value.v)
    }

    func testWhatStremioNeverListedIsNoRemoval() async throws {
        store.toggleWatchlist(MetaItem(id: film, type: "movie", name: "Test"))
        let before = told
        XCTAssertEqual(before.count, 1)
        stremioRemoves(film, temp: false)
        try await signIn("a")
        XCTAssertTrue(store.isInWatchlist(film))
        stremioRemoves(film, temp: true, ago: 30)
        // Only watched there now, or missing from the answer.
        worlds["a"]?[show]?["temp"] = true
        worlds["a"]?[show]?["_mtime"] = iso(60)
        await account.sync(); try await settle()
        worlds["a"]?[show] = nil
        await account.sync(); try await settle()
        XCTAssertTrue(store.isInWatchlist(film) && store.isInWatchlist(show))
        XCTAssertEqual(told["watchlist|" + film], before["watchlist|" + film])
        XCTAssertEqual(told["watchlist|" + show]?.v.isNull, false)
    }

    func testTheDesktopsRepairOfAnimeIsNoRemoval() async throws {
        worlds["a"]?["tt3"] = item("tt3", "series", ["video_id": "tt3:1:1"])
        try await signIn("a")
        let before = told
        for (id, video) in [film: "kitsu:7:1", show: "anidb:7:1"] {
            stremioRemoves(id, temp: true)
            worlds["a"]?[id]?["state"] = ["video_id": video]
        }
        stremioRemoves("tt3", temp: true)
        await account.sync(); try await settle()
        XCTAssertTrue(store.isInWatchlist(film) && store.isInWatchlist(show))
        XCTAssertEqual(store.entry(show)?.progress?.videoId, "tt2:1:2")
        XCTAssertFalse(store.isInWatchlist("tt3"), "any other one is")
        XCTAssertEqual(told.filter { $0.key != "watchlist|tt3" }, before.filter { $0.key != "watchlist|tt3" })
    }

    func testARemovalWithoutATimeStaysHere() async throws {
        try await signIn("a")
        let before = told
        stremioRemoves(film, temp: false)
        worlds["a"]?[film]?["_mtime"] = nil
        await account.sync(); try await settle()
        XCTAssertFalse(store.isInWatchlist(film))
        XCTAssertEqual(told, before)
    }

    // MARK: What Trakt and Simkl are told (BUG 132, BUG 89)

    private var calls: [(host: String, path: String, body: [String: Any])] = []
    /// Both linked, with answers made up here. Notes what they are asked.
    private func linkTrackers() throws {
        calls = []
        TrackerHTTP.pretend = { url, body in
            XCTAssertTrue(Thread.isMainThread, "or two calls at once lose one of the notes")
            self.calls.append((url.host() ?? "", url.path(), body as? [String: Any] ?? [:]))
            return TrackerResponse(status: 200, json: [String: Any](), headers: [:])
        }
        SimklStore.shared.adoptShared(.object(["accessToken": .string("made-up"), "username": .string("test")]))
        TraktStore.shared.adoptShared(.object(["accessToken": .string("made-up"), "refreshToken": .string("made-up"), "username": .string("test"),
                                               "createdAt": .number(Date().timeIntervalSince1970), "expiresIn": .number(7_776_000)]))
        XCTAssertTrue(SimklStore.shared.isConnected && TraktStore.shared.isConnected)
    }
    private func watchTwo() async throws {
        store.setWatched(true, meta: seenFilm, videoIds: ["tt61"])
        store.setWatched(true, meta: meta("tt62"), videoIds: ["tt62:1:1", "tt62:1:2"])
        func sent() -> [String] { calls.filter { $0.path.hasSuffix("/sync/history") }.map { $0.host + " " + $0.body.keys.sorted().joined(separator: ",") }.sorted() }
        for _ in 0..<100 where sent().count < 4 { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertEqual(sent(), ["api.simkl.com movies", "api.simkl.com shows", "api.trakt.tv movies", "api.trakt.tv shows"])
        calls = []
    }
    private let seenFilm = MetaItem(id: "tt61", type: "movie", name: "Test")
    /// Trakt hears of both, Simkl only of the episodes.
    private func checkRemovals() {
        let removals = calls.filter { $0.path.hasSuffix("/sync/history/remove") }, simkl = removals.filter { $0.host == "api.simkl.com" }, trakt = removals.filter { $0.host == "api.trakt.tv" }
        XCTAssertEqual(trakt.filter { $0.body["movies"] != nil }.count, 1)
        XCTAssertEqual(trakt.filter { $0.body["shows"] != nil }.count, 1)
        XCTAssertEqual(simkl.count, 1)
        XCTAssertNotNil(simkl.first?.body["shows"])
        XCTAssertFalse(calls.contains { $0.host == "api.simkl.com" && $0.body["movies"] != nil }, "it would leave the person's library there")
        XCTAssertFalse(calls.contains { $0.path.hasSuffix("/sync/history") })
    }

    func testUntickingAFilmTellsSimklNothing() async throws {
        defer { TrackerHTTP.pretend = nil }
        try linkTrackers()
        try await watchTwo()
        let space = ProfileSpace.current, film = try XCTUnwrap(TrackerTarget(meta: seenFilm, videoId: "tt61"))
        // One that still waits to be sent as watched.
        TrackerOutbox.update(space) { $0.add(.simkl, film, at: Date()) }
        store.setWatched(false, meta: seenFilm, videoIds: ["tt61"])
        store.setWatched(false, meta: meta("tt62"), videoIds: ["tt62:1:1", "tt62:1:2"])
        try await Task.sleep(for: .seconds(1))
        TrackerHub.shared.sendWaiting()
        try await Task.sleep(for: .seconds(1))
        checkRemovals()
        XCTAssertTrue(TrackerOutbox.read(space).items.isEmpty)
        // An untick that waited since before the update.
        calls = []
        TrackerOutbox.update(space) { $0.add(.simkl, film, at: Date(), isUnwatched: true, account: "test") }
        TrackerHub.shared.sendWaiting()
        // Longer than the pause after each one: until then nothing else is sent.
        try await Task.sleep(for: .seconds(2))
        XCTAssertTrue(calls.isEmpty)
        XCTAssertTrue(TrackerOutbox.read(space).items.isEmpty)
        // And one that is unticked while it is being sent.
        TrackerOutbox.update(space) { $0.add(.simkl, film, at: Date()) }
        let answer = TrackerHTTP.pretend!
        TrackerHTTP.pretend = { url, body in
            if self.calls.isEmpty { self.store.setWatched(false, meta: self.seenFilm, videoIds: ["tt61"]) }
            return answer(url, body)
        }
        TrackerHub.shared.sendWaiting()
        try await Task.sleep(for: .seconds(1.5))
        let told = calls.filter { $0.host == "api.simkl.com" }
        XCTAssertEqual(told.map(\.path), ["/sync/history"])
    }

    func testWhatLeavesTheHistoryIsToldToTheTrackersButNoFilmToSimkl() async throws {
        defer { TrackerHTTP.pretend = nil }
        try linkTrackers()
        try await watchTwo()
        let space = ProfileSpace.current, film = try XCTUnwrap(TrackerTarget(meta: seenFilm, videoId: "tt61"))
        TrackerOutbox.update(space) { $0.add(.simkl, film, at: Date()) }
        store.removeFromHistory("tt61"); store.removeFromHistory("tt62")
        try await Task.sleep(for: .seconds(1))
        TrackerHub.shared.sendWaiting()
        try await Task.sleep(for: .seconds(1))
        checkRemovals()
        XCTAssertTrue(TrackerOutbox.read(space).items.isEmpty)
        XCTAssertTrue(store.history.isEmpty)
    }

    // MARK: Asked before Simkl loses a film (demo 117)

    func testAFilmLeavesSimklOnlyAfterAYes() async throws {
        let shown = SimklFilmQuestion.show
        defer { TrackerHTTP.pretend = nil; SimklFilmQuestion.show = shown }
        try linkTrackers()
        try await watchTwo()
        var asked: [String] = [], yes = false, hasIt = true
        SimklFilmQuestion.show = { title, _, button, then in asked.append(title); if button != nil, yes { then() } }
        let answer = TrackerHTTP.pretend!
        TrackerHTTP.pretend = { url, body in
            guard url.path().contains("/sync/all-items") else { return answer(url, body) }
            return TrackerResponse(status: 200, json: ["movies": hasIt ? [["movie": ["title": "Test", "ids": ["imdb": "tt61"]]]] : []] as [String: Any], headers: [:])
        }
        func removals() -> [String] { calls.filter { $0.path.hasSuffix("/remove") && $0.body["movies"] != nil }.map(\.host).sorted() }
        func isTicked() -> Bool { store.isWatched(metaId: "tt61", videoId: "tt61") }
        // Two seconds each: longer than the pause after a message, until then nothing else is sent.
        // No: nothing changes, here or there.
        SimklFilmQuestion.untick(seenFilm, ["tt61"])
        try await Task.sleep(for: .seconds(2))
        SimklFilmQuestion.removeFromHistory(try XCTUnwrap(store.entry("tt61")))
        try await Task.sleep(for: .seconds(2))
        XCTAssertEqual(asked, ["Unwatch this movie?", "Unwatch this movie?"])
        XCTAssertTrue(isTicked())
        XCTAssertEqual(removals(), [])
        // Not on Simkl: no question, and Simkl isn't told.
        hasIt = false
        SimklFilmQuestion.untick(seenFilm, ["tt61"])
        try await Task.sleep(for: .seconds(2))
        XCTAssertEqual(asked.count, 2)
        XCTAssertFalse(isTicked())
        XCTAssertEqual(removals(), ["api.trakt.tv"])
        // Yes: once each.
        store.setWatched(true, meta: seenFilm, videoIds: ["tt61"])
        try await Task.sleep(for: .seconds(2))
        calls = []; hasIt = true; yes = true
        SimklFilmQuestion.removeFromHistory(try XCTUnwrap(store.entry("tt61")))
        try await Task.sleep(for: .seconds(2))
        XCTAssertEqual(asked.count, 3)
        XCTAssertFalse(isTicked())
        XCTAssertEqual(removals(), ["api.simkl.com", "api.trakt.tv"])
        // A series is never asked about.
        SimklFilmQuestion.removeFromHistory(try XCTUnwrap(store.entry("tt62")))
        XCTAssertEqual(asked.count, 3)
        XCTAssertNil(store.entry("tt62"))
    }

    // MARK: Films that Stremio only marks as watched

    private func seen(_ id: String, at: String?, listed: Bool = true, mark: String = "flaggedWatched") -> [String: Any] {
        var state: [String: Any] = ["timeOffset": 0, "duration": 5_400_000, "video_id": id, mark: 1]
        state["lastWatched"] = at
        var record = item(id, "movie", removed: !listed, state)
        record["temp"] = !listed
        return record
    }
    private func isTicked(_ id: String) -> Bool { store.isWatched(metaId: id, videoId: id) }

    func testAFilmMarkedInStremioIsTickedWithItsOwnDate() async throws {
        let at = iso(5 * 86_400), day = try XCTUnwrap(DateParsing.parse(at))
        worlds["a"] = ["tt21": seen("tt21", at: at), "tt22": seen("tt22", at: at, listed: false, mark: "timesWatched"), "tt23": seen("tt23", at: nil),
                       "tt24": item("tt24", "movie", ["timeOffset": 0, "duration": 5_400_000, "lastWatched": at]),
                       "tt25": item("tt25", "movie", removed: true, ["timeOffset": 0, "flaggedWatched": 1, "lastWatched": at]),
                       "kitsu:26": seen("kitsu:26", at: at)]
        let before = try XCTUnwrap(JSONSerialization.data(withJSONObject: worlds["a"]!, options: .sortedKeys))
        try await signIn("a")
        for _ in 0 ..< 2 {
            XCTAssertTrue(isTicked("tt21") && isTicked("tt22") && isTicked("tt23"))
            XCTAssertFalse(isTicked("tt24") || isTicked("tt25") || isTicked("kitsu:26"))
            XCTAssertEqual(store.entry("tt21")?.lastWatched, day)
            XCTAssertEqual(store.entry("tt22")?.lastWatched, day)
            XCTAssertNil(store.entry("tt23")?.lastWatched, "no date is made up")
            XCTAssertFalse(store.isInWatchlist("tt22"))
            await account.sync(); try await settle()
        }
        XCTAssertFalse(account.hasWaiting)
        XCTAssertEqual(try JSONSerialization.data(withJSONObject: worlds["a"]!, options: .sortedKeys), before, "nothing is written because of it")
    }

    func testAnUntickedFilmStaysUnticked() async throws {
        // With a sync between devices, and without one.
        for joined in [false, true] {
            let id = joined ? "tt32" : "tt31"
            if joined { store.adoptTicks([:]) }
            worlds["a"] = [id: seen(id, at: iso(86_400), listed: joined)]
            try await signIn("a")
            await account.sync(); try await settle()
            XCTAssertTrue(isTicked(id))
            store.setWatched(false, meta: MetaItem(id: id, type: "movie", name: "Test"), videoIds: [id])
            try await settle(); try await Task.sleep(for: .seconds(0.5))
            XCTAssertEqual(((worlds["a"]?[id]?["state"] as? [String: Any])?["flaggedWatched"] as? NSNumber)?.intValue, 0)
            // The old mark is there again, in a record changed for another reason, with its date and without.
            for at in [iso(86_400), nil] {
                worlds["a"]?[id] = seen(id, at: at, listed: joined)
                worlds["a"]?[id]?["_mtime"] = iso(-1)
                await account.sync(); try await settle()
                XCTAssertFalse(isTicked(id), "joined \(joined), \(at ?? "no date")")
            }
            // Watched again after that.
            worlds["a"]?[id] = seen(id, at: iso(-120), listed: joined)
            await account.sync(); try await settle()
            XCTAssertTrue(isTicked(id), "joined \(joined)")
        }
    }

    func testAMissingAnswerTicksAndUnticksNothing() async throws {
        worlds["a"] = ["tt41": seen("tt41", at: iso(86_400)), "tt42": item("tt42", "movie")]
        try await signIn("a")
        XCTAssertTrue(isTicked("tt41")); XCTAssertFalse(isTicked("tt42"))
        let before = told
        for world in [[:], ["tt42": item("tt42", "movie")], ["tt41": ["_id": "tt41", "name": "Test", "type": "movie", "_mtime": iso(1)]]] as [[String: [String: Any]]] {
            worlds["a"] = world
            await account.sync(); try await settle()
            XCTAssertTrue(isTicked("tt41")); XCTAssertFalse(isTicked("tt42"))
            XCTAssertEqual(told, before)
        }
        worlds["a"] = ["tt42": seen("tt42", at: iso(60))]
        isExpired = true
        await account.sync(); try await settle()
        XCTAssertTrue(isTicked("tt41")); XCTAssertFalse(isTicked("tt42"))
    }

    func testAFilmIsTickedOnlyForTheProfileOfTheAccount() async throws {
        let other = ProfileStore.shared.add(Profile(id: "", name: "Test other")).id
        defer { ProfileStore.shared.delete(other) }
        worlds["a"] = ["tt51": seen("tt51", at: iso(86_400))]
        // The other profile is opened while the answer is on its way.
        account.adoptShared(.object(["authKey": .string("a"), "email": .string("a@example.com")]), syncs: false)
        let answer = StremioAccount.pretend, mine = account
        StremioAccount.pretend = { @MainActor path, body in
            try await Task.sleep(for: .seconds(0.4))
            return try await answer!(path, body)
        }
        let asked = Task { await mine.sync() }
        try await Task.sleep(for: .seconds(0.6))
        ProfileStore.shared.switchTo(other)
        await asked.value
        try await settle()
        XCTAssertFalse(isTicked("tt51")); XCTAssertNil(store.entry("tt51"))
        StremioAccount.pretend = answer
        ProfileStore.shared.switchTo(made)
        // An app that isn't signed has no Keychain to remember the sign-in.
        account.adoptShared(.object(["authKey": .string("a"), "email": .string("a@example.com")]), syncs: false)
        await account.sync(); try await settle()
        XCTAssertTrue(isTicked("tt51"))
        ProfileStore.shared.switchTo(other)
        try await settle()
        XCTAssertFalse(isTicked("tt51"))
        ProfileStore.shared.switchTo(made)
        try await settle()
    }

    // MARK: A backup (BUG 93)

    private func meta(_ id: String) -> MetaItem { MetaItem(id: id, type: "series", name: "Test") }
    private func old(_ id: String, days: Double, at video: String? = nil) -> LibraryEntry {
        var e = LibraryEntry(id: id, type: "series", name: "Test")
        let at = Date(timeIntervalSince1970: (Date().timeIntervalSince1970 - days * 86_400).rounded())
        e.inWatchlist = true; e.addedAt = at
        if let video {
            e.progress = WatchProgress(videoId: video, position: 600, duration: 2400, season: 1, episode: 2, updatedAt: at)
            e.positions[video] = e.progress; e.lastWatched = at
        }
        return e
    }
    private func restore(_ entries: [LibraryEntry]) { HarborBackup(library: entries).apply() }

    func testAnOldOrPartialBackupTakesNothingOff() {
        for id in ["tt11", "tt12"] { store.toggleWatchlist(meta(id)) }
        store.adoptProgress(meta("tt12"), WatchProgress(videoId: "tt12:1:3", position: 900, duration: 2400, season: 1, episode: 3, updatedAt: Date()))
        let before = told
        XCTAssertEqual(before.count, 3)
        restore([old("tt12", days: 7, at: "tt12:1:2"), old("tt13", days: 7)])
        XCTAssertEqual(told.filter { before[$0.key] != nil }, before)
        XCTAssertTrue(store.isInWatchlist("tt11") && store.isInWatchlist("tt12") && store.isInWatchlist("tt13"))
        XCTAssertEqual(store.entry("tt12")?.progress?.videoId, "tt12:1:3", "the newer place")
    }

    private func remote(_ values: [String: LinkItem]) {
        let (book, table, _) = LinkCenter.shared.openForCloud()
        LinkSync.merge(book, table, values, now: LinkSync.now)
    }
    private var yesterday: Double { LinkSync.now - 86_400_000 }

    /// That is what people restore for.
    func testWhatWasTakenOffSinceComesBackAsAnActOfNow() {
        let entry = old(show, days: 7), other = old("tt14", days: 8)
        store.merge(remote: [entry, other])
        remote(["watchlist|" + show: LinkItem(at: yesterday, v: .null), "watchlist|tt14": LinkItem(at: LinkSync.now, v: .null)])
        store.toggleWatchlist(meta("tt15"))
        // The order goes by the time to the millisecond, and a person needs longer than that to get from one to the other.
        Thread.sleep(forTimeInterval: 0.05)
        XCTAssertFalse(store.isInWatchlist(show) || store.isInWatchlist("tt14"))
        let before = LinkSync.now
        restore([entry, other])
        XCTAssertTrue(store.isInWatchlist(show) && store.isInWatchlist("tt14") && store.isInWatchlist("tt15"))
        for id in [show, "tt14"] {
            XCTAssertEqual(told["watchlist|" + id]?.v.isNull, false)
            XCTAssertGreaterThanOrEqual(told["watchlist|" + id]?.at ?? 0, before)
        }
        XCTAssertEqual(store.watchlist.map(\.id), [show, "tt14", "tt15"], "in the order they had")
        // Closed at this very moment: what is on disk is what the next start compares with.
        let kept = Storage.load([String: LibraryEntry].self, from: ProfileSpace.current.file("library.json"))
        XCTAssertEqual(kept?.values.filter(\.inWatchlist).count, 3)
        XCTAssertGreaterThanOrEqual((store.entry(show)?.addedAt.timeIntervalSince1970 ?? 0) * 1000, before - 1000, "also for a sync that starts later")
    }

    func testAnOldPlaceKeepsItsTime() {
        _ = told
        let entry = old(show, days: 7, at: "tt2:1:2")
        restore([entry])
        XCTAssertEqual(told[place]?.at, entry.addedAt.timeIntervalSince1970 * 1000)
        // Another device was further, which this phone hears of only now.
        remote([place: LinkItem(at: yesterday, v: .object(["type": .string("series"), "name": .string("Test"), "poster": .string(""), "position": .number(1200), "duration": .number(2400)]))])
        XCTAssertEqual(store.entry(show)?.progress?.position, 1200)
        restore([entry])
        XCTAssertEqual(store.entry(show)?.progress?.position, 1200)
        XCTAssertEqual(told[place]?.at ?? 0, yesterday, accuracy: 1000)
        // Finished or taken off since, on a title that is still here.
        remote([place: LinkItem(at: LinkSync.now, v: .null)])
        XCTAssertNil(store.entry(show)?.progress)
        restore([entry])
        XCTAssertNil(store.entry(show)?.progress)
        XCTAssertEqual(told[place]?.v, .null)
        XCTAssertTrue(store.isInWatchlist(show))
    }

    func testAWatchedMarkComesBackAndNothingInABackupTakesOneOff() {
        var entry = old(show, days: 7)
        entry.watched = ["tt2:1:1"]; entry.lastWatched = entry.addedAt
        store.setWatched(true, meta: meta(show), videoIds: ["tt2:1:1", "tt2:1:2"])
        store.setWatched(false, meta: meta(show), videoIds: ["tt2:1:1"])
        entry.inWatchlist = false
        store.toggleWatchlist(meta(show))
        restore([entry])
        XCTAssertEqual(store.entry(show)?.watched, ["tt2:1:1", "tt2:1:2"])
        XCTAssertTrue(store.isInWatchlist(show))
    }

    // MARK: What a backup only adds (BUG 110)

    private func addOn(_ name: String, _ key: String) -> Addon {
        Addon(transportUrl: "https://\(name).example/\(key)/manifest.json", manifest: AddonManifest(id: "test.\(name)", version: "1", name: name, types: ["movie"]))
    }
    func testAnOlderAddOnAddressStaysInTheBackup() {
        let addOns = AddonStore.shared, new = addOn("one", "new"), old = addOn("one", "old"), gone = addOn("two", "key")
        addOns.add(new)
        defer { for a in [new, old, gone] { addOns.remove(a) } }
        HarborBackup(addons: [old, gone]).apply()
        XCTAssertEqual(addOns.addons.filter { $0.manifest.id.hasPrefix("test.") }.map(\.transportUrl), [new.transportUrl, gone.transportUrl])
        // By hand it still takes the place of the other one.
        addOns.add(old)
        XCTAssertEqual(addOns.addons.filter { $0.manifest.id == "test.one" }.map(\.transportUrl), [old.transportUrl])
    }

    /// The Stremio account keeps every address it had. One removed here, or set up anew, doesn't come back from there.
    func testAReplacedAddOnDoesNotComeBackFromTheAccount() {
        let addOns = AddonStore.shared, new = addOn("one", "new"), old = addOn("one", "old"), gone = addOn("two", "key"), other = addOn("three", "key")
        defer { for a in [new, old, gone, other] { addOns.remove(a) }; addOns.forgetRemoved() }
        func held() -> [String] { addOns.addons.filter { $0.manifest.id.hasPrefix("test.") }.map(\.transportUrl) }
        for a in [old, gone, new] { addOns.add(a) }
        addOns.remove(gone)
        addOns.merge(accountAddons: [old, gone, other])
        XCTAssertEqual(held(), [new.transportUrl, other.transportUrl])
        // Back to the old address by hand: that one is wanted again, the new one isn't.
        addOns.add(old)
        addOns.merge(accountAddons: [old, new, gone, other])
        XCTAssertEqual(held(), [old.transportUrl, other.transportUrl])
    }

    // MARK: What a backup only adds: settings (BUG 144)

    func testABackupTakesNoFilterOrAddressAway() {
        let s = AppSettings.shared, was = SettingsSnapshot(s)
        defer { s.streamFilters = []; was.apply(to: s); s.tmdbKey = was.tmdbKey ?? ""; s.streamingServerURL = was.streamingServerURL ?? "" }
        let one = StreamCustomFilter(id: "one", name: "One"), two = StreamCustomFilter(id: "two", name: "Two")
        s.tmdbKey = "test-key"; s.streamingServerURL = "http://server.invalid:11470"; s.streamFilters = [one]
        var held = SettingsSnapshot(s)
        held.tmdbKey = ""; held.streamingServerURL = ""; held.streamFilters = []
        HarborBackup(settings: held).apply()
        XCTAssertEqual(s.tmdbKey, "test-key")
        XCTAssertEqual(s.streamingServerURL, "http://server.invalid:11470")
        XCTAssertEqual(s.streamFilters, [one])
        held.tmdbKey = "other-key"; held.streamFilters = [StreamCustomFilter(id: "one", name: "Older"), two]
        HarborBackup(settings: held).apply()
        XCTAssertEqual(s.tmdbKey, "other-key")
        XCTAssertEqual(s.streamFilters.map(\.name), ["One", "Two"], "the one here is not undone")
    }

    func testPlacesInOtherEpisodesComeBack() {
        func at(_ episode: Int, _ position: Double, _ ago: Double) -> WatchProgress {
            WatchProgress(videoId: "tt2:1:\(episode)", position: position, duration: 2400, season: 1, episode: episode, updatedAt: Date(timeIntervalSinceNow: -ago))
        }
        store.toggleWatchlist(meta(show))
        store.setWatched(true, meta: meta(show), videoIds: ["tt2:1:1"])
        store.adoptProgress(meta(show), at(3, 900, 0))
        let before = told
        var entry = old(show, days: 7, at: "tt2:1:2")
        for p in [at(1, 300, 700_000), at(3, 100, 700_000), at(4, 200, 700_000)] { entry.positions[p.videoId] = p }
        restore([entry])
        let places = store.entry(show)?.positions.mapValues(\.position)
        XCTAssertEqual(places, ["tt2:1:2": 600, "tt2:1:3": 900, "tt2:1:4": 200], "not of what was watched, nor over a newer one")
        XCTAssertEqual(store.entry(show)?.progress?.videoId, "tt2:1:3")
        XCTAssertEqual(told, before)
    }
}
