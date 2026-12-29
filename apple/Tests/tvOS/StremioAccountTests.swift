import XCTest
@testable import Harbor

/// Watched marks over the real store with made-up Stremio accounts, one per key, whose answers can get lost.
@MainActor
final class StremioAccountTests: XCTestCase {
    /// What the made-up Stremio has: account key → title → record.
    private var world: [String: [String: StremioLibraryItem]] = [:]
    /// Account key → its add-ons' addresses. An account that isn't in it doesn't answer.
    private var shelf: [String: [String]] = [:]
    private var log: [(method: String, key: String, ids: [String])] = []
    private var readDelay = 0.0, metaDelay = 0.0, writeDelay = 0.0
    private var isOffline = false, isGap = false, isAnswerLost = false
    private var made: [String] = [], home = ""
    private var id = ""
    private var library: LibraryStore { .shared }
    private var settings: AppSettings { .shared }

    private func item(_ id: String) -> MediaItem { MediaItem(id: id, type: .series, title: "Made-up Show") }
    private var show: MediaItem { item(id) }
    private func video(_ n: Int, _ of: String? = nil) -> String { "\(of ?? id):1:\(n)" }
    private func episodes(_ of: String? = nil) -> [Episode] { (1...6).map { Episode(id: video($0, of), title: "", season: 1, number: $0) } }
    private func refs(_ of: String? = nil) -> [StremioVideoRef] { episodes(of).map { StremioVideoRef($0) } }
    private func date(_ hoursAgo: Double) -> String { StremioDate.string(Date().addingTimeInterval(-hoursAgo * 3600)) }
    private func record(_ ticked: [Int], at n: Int = 1, offset: Int64 = 0, hoursAgo: Double = 24, saved: Bool = false) -> StremioLibraryItem {
        var out = StremioLibraryItem(id: id, type: "series", name: "Made-up Show", removed: !saved, temp: !saved, now: date(hoursAgo))
        (out.state.lastWatched, out.state.videoID, out.state.timeOffset, out.state.duration) = (out.mtime, video(n), offset, 3_000_000)
        out.state.watched = StremioWatchedBitfield.encode(Set(ticked.map { video($0) }), videos: refs())
        return out
    }
    private func ticks(_ record: StremioLibraryItem?) -> [Int]? {
        guard let record else { return nil }
        let all = StremioWatchedBitfield.decode(record.state.watched, videos: refs(record.id))
        return (1...6).filter { all.contains(video($0, record.id)) }
    }
    private func there(_ key: String) -> [Int]? { ticks(world[key]?[id]) }
    private func tick(_ n: Int, _ on: Bool = true) {
        library.registerEpisodes(for: show, episodes: episodes())
        library.markWatched(item: show, episode: episodes()[n - 1], watched: on)
    }
    private func play(_ n: Int, _ seconds: Double, isFinal: Bool = true) {
        library.saveProgress(item: show, episode: episodes()[n - 1], position: seconds, duration: 3000, isFinal: isFinal, episodes: episodes())
    }
    private func json(_ record: StremioLibraryItem) throws -> JSONValue { try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(record)) }
    private func pause(_ seconds: Double) async { try? await Task.sleep(for: .milliseconds(Int(seconds * 1000))) }

    /// BUG 529: the storage is full while something plays.
    func testAFullStorageIsToldOnceForEachTitle() {
        let text = "Storage is full, so your place isn't being saved.", one = UUID().uuidString, two = UUID().uuidString
        var tries = 0
        func notice(_ id: String, isFull: Bool, still: Bool = true) -> String? { UnsavedPlace.takeNotice(id, isFull: isFull) { tries += 1; return still } }
        XCTAssertNil(notice(one, isFull: false))
        XCTAssertEqual(tries, 0, "nothing extra is saved while there is room")
        XCTAssertNil(notice(one, isFull: true, still: false), "there is room again")
        XCTAssertEqual(notice(one, isFull: true), text)
        XCTAssertNil(notice(one, isFull: true), "once")
        XCTAssertEqual(tries, 2)
        XCTAssertEqual(notice(two, isFull: true), text, "another title is told too")
        XCTAssertTrue(DiskCache.isFull(CocoaError(.fileWriteOutOfSpace)))
        XCTAssertTrue(DiskCache.isFull(NSError(domain: "x", code: 1, userInfo: [NSUnderlyingErrorKey: POSIXError(.ENOSPC)])))
        XCTAssertFalse(DiskCache.isFull(CocoaError(.fileNoSuchFile)))
        let last = LibraryFile.last
        LibraryFile.write(last) { XCTFail("an older one isn't written"); return false }
        XCTAssertFalse(LibraryFile.isFull)
        play(1, 600, isFinal: false)
        XCTAssertTrue(library.isUnsaved)
        library.saveNow()
        XCTAssertFalse(LibraryFile.isFull, "saved as before")
    }

    override func setUp() async throws {
        continueAfterFailure = true
        id = "tt9996\(Int.random(in: 1000...9999))"
        home = settings.activeProfileID
        StremioAPI.standIn = { [unowned self] method, body in
            let key = body["authKey"]?.string ?? ""
            let ids = body["ids"]?.array?.compactMap(\.string) ?? body["changes"]?.array?.compactMap { $0["_id"]?.string } ?? []
            log.append((method, key, ids))
            if isOffline { throw URLError(.notConnectedToInternet) }
            switch method {
            case "datastoreMeta":
                if metaDelay > 0 { try await Task.sleep(for: .milliseconds(Int(metaDelay * 1000))) }
                return .object(["result": .array((world[key] ?? [:]).values.map { .array([.string($0.id), .string($0.mtime)]) })])
            case "datastoreGet":
                let rows = try (world[key] ?? [:]).values.filter { ids.contains($0.id) }.map(json)
                if readDelay > 0 { try await Task.sleep(for: .milliseconds(Int(readDelay * 1000))) }
                return .object(["result": .array(isGap ? [] : rows)])
            case "datastorePut":
                if writeDelay > 0 { try await Task.sleep(for: .milliseconds(Int(writeDelay * 1000))) }
                for row in body["changes"]?.array ?? [] {
                    let record = try JSONDecoder().decode(StremioLibraryItem.self, from: JSONEncoder().encode(row))
                    world[key, default: [:]][record.id] = record
                }
                if isAnswerLost { throw URLError(.timedOut) }
                return .object(["result": .object(["success": .bool(true)])])
            case "addonCollectionGet":
                guard let there = shelf[key] else { throw URLError(.notConnectedToInternet) }
                return .object(["result": .object(["addons": .array(there.map(row))])])
            case "addonCollectionSet":
                guard shelf[key] != nil else { throw URLError(.notConnectedToInternet) }
                shelf[key] = body["addons"]?.array?.compactMap { $0["transportUrl"]?.string }
                return .object(["result": .object(["success": .bool(true)])])
            default: throw URLError(.notConnectedToInternet)
            }
        }
    }
    override func tearDown() async throws {
        (readDelay, metaDelay, writeDelay) = (0, 0, 0)
        settings.switchProfile(to: home)
        await pause(0.2)
        for profile in made {
            settings.deleteProfile(id: profile)
            DiskCache.data.remove(profile + "-stremio-library.json")
        }
        await pause(0.2)
        StremioAPI.standIn = nil
    }

    private func row(_ url: String) -> JSONValue {
        let manifest: JSONValue = .object(["id": .string("made.up." + CloudAddons.id(url)), "name": .string("Made-up"), "version": .string("1.0.0"),
                                           "resources": .array([.string("stream")]), "types": .array([.string("movie")])])
        return StremioCollectionAddon(transportUrl: url, rawManifest: manifest).raw
    }

    /// A profile of its own, signed in to the account `key`.
    private func profile(_ key: String?) -> String {
        let made = settings.addProfile(name: "Made-up \(self.made.count)").id
        self.made.append(made)
        if let key { settings.set(.stremioSession, session(key), of: made) }
        return made
    }
    private func session(_ key: String) -> StremioSession { StremioSession(authKey: key, user: StremioUser(id: "user-" + key, email: key == "both" ? "both@example.com" : "someone@example.com")) }
    private func open(_ profile: String, waits: Bool = true) async {
        settings.switchProfile(to: profile)
        await opened(profile, waits)
    }
    private func opened(_ profile: String, _ waits: Bool) async {
        for _ in 0..<100 where !library.file.hasPrefix(profile) { await pause(0.02) }
        XCTAssertTrue(library.file.hasPrefix(profile))
        guard waits else { return }
        for _ in 0..<600 where library.isPulling || library.lastPull == .distantPast { await library.refresh(force: true); await pause(0.02) }
        XCTAssertNotEqual(library.lastPull, .distantPast)
    }
    /// The app is closed at once and started again: only what is on the disk is left.
    private func restart(waits: Bool = true) async {
        let profile = settings.activeProfileID
        library.saveTask?.cancel(); library.saveTask = nil
        library.file = ""
        NotificationCenter.default.post(name: .stremioSessionChanged, object: nil)
        await opened(profile, waits)
    }
    private func settle(_ rounds: Int = 12) async {
        for _ in 0..<rounds where !library.mirror.dirty.isEmpty || library.isPushing { await library.flush(); await pause(0.05) }
    }

    /// Up next as an older iPhone writes it over a record that was finished here: still marked as finished. It is that episode, not
    /// the one after it, and nobody watched it (BUG 955).
    func testUpNextFromAnOlderPhoneIsNotFinishedAlready() async throws {
        await open(profile("walks"))
        library.registerEpisodes(for: show, episodes: (1...6).map { Episode(id: video($0), title: "", season: 1, number: $0, released: Date(timeIntervalSince1970: 1_577_836_800)) })
        func here() -> Int? { library.own.continueWatching.first { $0.item.id == id }?.episode }
        func ask() async { await library.flush(); await library.refresh(force: true); await settle() }
        play(2, 2990); await ask()
        XCTAssertEqual(here(), 3)
        var raw = try XCTUnwrap(json(XCTUnwrap(world["walks"]?[id])).object), state = try XCTUnwrap(raw["state"]?.object)
        XCTAssertEqual(state["flaggedWatched"], .number(1), "finished here")
        (state["video_id"], state["timeOffset"], state["duration"]) = (.string(video(3)), .number(1), .number(0))
        let later = StremioDate.string(Date().addingTimeInterval(1))
        (state["lastWatched"], raw["_mtime"]) = (.string(later), .string(later))
        raw["state"] = .object(state)
        // The answer as it comes, with the mark still in it.
        let told = JSONValue.object(raw), usual = StremioAPI.standIn
        world["walks"]?[id]?.mtime = later
        var isTold = true
        StremioAPI.standIn = { method, body in
            if method == "datastorePut" { isTold = false }
            if method == "datastoreGet", isTold { return .object(["result": .array([told])]) }
            return try await usual!(method, body)
        }
        for _ in 0..<2 { await ask(); XCTAssertEqual(here(), 3) }
        XCTAssertFalse(library.isWatched(item: show, episode: episodes()[2]), "nobody watched 3")
        library.saveNow(); await restart(); await ask()
        XCTAssertEqual(here(), 3)
        XCTAssertTrue(library.isWatched(item: show, episode: episodes()[1]), "2 stays watched")
    }

    // MARK: A sign-in that came by sync (BUG 241)

    func testASignInThatCameBySyncKeepsTheLibrary() async throws {
        await open(profile(nil), waits: false)
        let account = StremioAccount.shared, anime = MediaItem(id: "kitsu:9\(Int.random(in: 1000...9999))", type: .anime, title: "Made-up Anime")
        let film = MediaItem(id: "tt9993\(Int.random(in: 1000...9999))", type: .movie, title: "Made-up Film")
        func hasFilm() -> Bool { library.own.watchlist.contains { $0.id == film.id } }
        func isSaved() -> Bool { library.own.watchlist.contains { $0.id == anime.id } }
        account.adoptShared(.object(["authKey": .string("shared-1"), "email": .string("Someone@example.com")]))
        await opened(settings.activeProfileID, true)
        library.add(anime)
        XCTAssertTrue(isSaved())

        // The account answers with its id; then Pier is closed and opened again.
        await account.refreshUser { _ in StremioUser(id: "user-shared", email: "someone@example.com") }
        XCTAssertEqual(account.user?.id, "user-shared")
        library.saveNow()
        await restart()
        XCTAssertTrue(isSaved(), "the same account")
        XCTAssertNil(library.mirror.isAnother)
        XCTAssertEqual(library.mirror.account, "user-shared")

        // Another device signed in again: a new key for the same account.
        account.adoptShared(.object(["authKey": .string("shared-2"), "email": .string("someone@example.com")]))
        await pause(0.2)
        await opened(settings.activeProfileID, true)
        XCTAssertEqual(account.authKey, "shared-2")
        XCTAssertTrue(isSaved(), "a new key for it")

        // Somebody else's: nothing is mixed.
        library.add(film)
        account.adoptShared(.object(["authKey": .string("shared-3"), "email": .string("other@example.com")]))
        await pause(0.2)
        XCTAssertTrue(isSaved(), "not known yet whose it is"); XCTAssertTrue(library.isUnsure)
        XCTAssertTrue(hasFilm())
        await account.refreshUser { _ in StremioUser(id: "user-other", email: "other@example.com") }
        await opened(settings.activeProfileID, true)
        XCTAssertFalse(hasFilm(), "another account"); XCTAssertTrue(isSaved(), "no account can hold it, so it stays (BUG 590)")
        XCTAssertEqual(library.mirror.isAnother, true)
    }

    /// The sign-in says too little: no email, or a new one. The library waits for the account's word, also when Pier is closed meanwhile.
    func testASignInThatSaysTooLittleKeepsTheLibrary() async throws {
        let account = StremioAccount.shared
        for (n, email) in [nil, "new@example.com"].enumerated() {
            await open(profile("first-\(n)"))
            let anime = MediaItem(id: "kitsu:8\(Int.random(in: 1000...9999))", type: .anime, title: "Made-up Anime")
            func isSaved() -> Bool { library.own.watchlist.contains { $0.id == anime.id } }
            library.add(anime)
            tick(1)
            await library.flush()
            let key = "second-\(n)"
            world[key] = world["first-\(n)"]
            account.adoptShared(.object(email.map { ["authKey": .string(key), "email": .string($0)] } ?? ["authKey": .string(key)]))
            await pause(0.2)
            XCTAssertTrue(library.isUnsure); XCTAssertTrue(isSaved())
            tick(2)
            await library.flush()
            await library.refresh(force: true)
            await restart(waits: false)
            await pause(0.2)
            XCTAssertTrue(library.isUnsure); XCTAssertTrue(isSaved(), "closed before the account answered")
            XCTAssertFalse(log.contains { $0.key == key && $0.method.hasPrefix("datastore") }, "nothing goes to an account that may be another")
            await account.refreshUser { _ in StremioUser(id: "user-first-\(n)", email: email ?? "") }
            XCTAssertFalse(library.isUnsure)
            await opened(settings.activeProfileID, true)
            await library.flush()
            XCTAssertTrue(isSaved()); XCTAssertNil(library.mirror.isAnother); XCTAssertEqual(library.mirror.account, "user-first-\(n)")
            XCTAssertEqual(there(key), [1, 2], "what was done meanwhile gets there")
        }
    }

    /// The email that came along is an old one. Once the account has said its id, that is what the library goes by.
    func testALibraryFiledUnderAnOldEmailStays() async throws {
        await open(profile(nil), waits: false)
        let account = StremioAccount.shared, anime = MediaItem(id: "kitsu:7\(Int.random(in: 1000...9999))", type: .anime, title: "Made-up Anime")
        account.adoptShared(.object(["authKey": .string("old-1"), "email": .string("old@example.com")]))
        await pause(0.2)
        await opened(settings.activeProfileID, true)
        library.add(anime)
        await account.refreshUser { _ in StremioUser(id: "user-old", email: "new@example.com") }
        await restart()
        XCTAssertTrue(library.own.watchlist.contains { $0.id == anime.id }); XCTAssertNil(library.mirror.isAnother)
        XCTAssertEqual(library.mirror.account, "user-old")
    }

    /// Without an email on a profile that had no account: what is here joins the account's, as after an ordinary sign-in.
    func testAFirstSignInWithoutAnEmailKeepsWhatIsHere() async throws {
        await open(profile(nil), waits: false)
        tick(1)
        StremioAccount.shared.adoptShared(.object(["authKey": .string("first")]))
        await pause(0.2)
        XCTAssertTrue(library.isUnsure)
        await StremioAccount.shared.refreshUser { _ in StremioUser(id: "user-first", email: "") }
        await opened(settings.activeProfileID, true)
        await library.flush()
        XCTAssertEqual(library.mirror.account, "user-first"); XCTAssertEqual(there("first"), [1])
    }

    // MARK: A key Stremio doesn't take any more

    private func turnDown() async { await StremioAccount.shared.refreshUser { _ in throw StremioAPI.Failure(message: "Session does not exist") } }

    func testARejectedKeyOnlyStopsTheLink() async throws {
        await open(profile("dead"))
        let account = StremioAccount.shared, anime = MediaItem(id: "kitsu:6\(Int.random(in: 1000...9999))", type: .anime, title: "Made-up Anime")
        func has(_ id: String) -> Bool { library.own.watchlist.contains { $0.id == id } }
        library.add(anime); library.add(show)
        tick(1)
        await library.flush()
        let before = AppSettings.shared[.installedAddons]
        await turnDown()
        await pause(0.2)
        XCTAssertTrue(account.isRejected); XCTAssertFalse(account.isSignedIn); XCTAssertNil(account.sharedSession)
        XCTAssertTrue(has(anime.id)); XCTAssertTrue(has(id)); XCTAssertEqual(AppSettings.shared[.installedAddons], before)

        // Nothing goes there, also after a restart, and the same dead key from another device changes nothing.
        log = []
        tick(2)
        await library.flush()
        await restart(waits: false)
        account.adoptShared(.object(["authKey": .string("dead"), "email": .string("someone@example.com")]))
        await library.refresh(force: true)
        await pause(0.2)
        XCTAssertTrue(account.isRejected); XCTAssertTrue(has(anime.id)); XCTAssertTrue(has(id))
        XCTAssertFalse(log.contains { $0.method.hasPrefix("datastore") || $0.method == "getUser" })
        XCTAssertEqual(library.mirror.unsent, 1, "the question before a sign-out says so")

        // Signed in again with the same account: it goes on.
        world["alive"] = world["dead"]
        settings[.stremioSession] = StremioSession(authKey: "alive", user: StremioUser(id: "user-dead", email: "someone@example.com"))
        NotificationCenter.default.post(name: .stremioSessionChanged, object: nil)
        await pause(0.2)
        await opened(settings.activeProfileID, true)
        await library.flush()
        XCTAssertTrue(has(anime.id)); XCTAssertTrue(has(id)); XCTAssertNil(library.mirror.isAnother)
        XCTAssertEqual(library.mirror.unsent, 0)
        XCTAssertEqual(there("alive"), [1, 2])
    }

    /// Stremio says so while the library is read: the same as when it says so by itself. No connection is no answer.
    func testARejectionWhileTheLibraryIsRead() async throws {
        await open(profile("dead"))
        library.add(show)
        await library.flush()
        let normal = StremioAPI.standIn
        StremioAPI.standIn = { _, _ in throw StremioAPI.Failure(message: "Session does not exist") }
        await library.refresh(force: true)
        await pause(0.3)
        StremioAPI.standIn = normal
        XCTAssertTrue(StremioAccount.shared.isRejected); XCTAssertTrue(library.isInLibrary(show))
    }

    /// The person's own sign-out, also after a rejection, and another account: the account's titles go, what Stremio can't hold stays.
    func testWhatIsOnlyHereStaysAfterASignOutAndForAnotherAccount() async throws {
        for (n, step) in ["out", "rejected and out", "another"].enumerated() {
            await open(profile("mine-\(n)"))
            let anime = MediaItem(id: "kitsu:5\(Int.random(in: 1000...9999))", type: .anime, title: "Made-up Anime")
            library.add(anime); library.add(show)
            library.saveProgress(item: anime, episode: nil, position: 300, duration: 1400, isFinal: true)
            await library.flush()
            if step == "another" {
                settings[.stremioSession] = session("theirs")
                NotificationCenter.default.post(name: .stremioSessionChanged, object: nil)
            } else {
                if step != "out" { await turnDown(); await pause(0.2) }
                StremioAccount.shared.signOut()
            }
            await pause(0.2)
            XCTAssertFalse(StremioAccount.shared.isRejected)
            for time in ["at once", "after a restart"] {
                XCTAssertFalse(library.isInLibrary(show), "\(step), \(time)"); XCTAssertTrue(library.isInLibrary(anime), "\(step), \(time)")
                XCTAssertEqual(library.resumePosition(for: anime, episodeID: nil), 300, "\(step), \(time)")
                await restart(waits: false)
                await pause(0.2)
            }
            await library.flush()
            XCTAssertTrue((world["theirs"] ?? [:]).isEmpty, "nothing of it is sent to the other account")
        }
    }

    // MARK: Two people here with one account (BUG 572)

    /// What comes from the other devices of one stays with that person. What they do here themselves goes to the account.
    func testWhatComesFromOneOfTwoStaysWithThem() async throws {
        let film = MediaItem(id: "tt9995\(Int.random(in: 1000...9999))", type: .movie, title: "Made-up Film"), new = "tt9994\(Int.random(in: 1000...9999))"
        let lender = profile("both"), guest = profile("both")
        await open(lender)
        library.add(film); library.add(show); play(1, 600)
        await settle()
        await open(guest)
        XCTAssertTrue(StremioAccount.shared.isShared); XCTAssertTrue(library.isInLibrary(film))
        let table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).filter { ["watch|", "watchlist|"].contains($0.key) }), book = LinkBook()
        func come(_ key: String, _ value: LinkValue) {
            let now = LinkSync.now + 5
            LinkSync.look(book, table, now: now)
            LinkSync.merge(book, table, LinkSync.items(.object([key: .object(["at": .number(now), "v": value, "h": .number(1)])]), now: now), now: now)
        }
        log = []
        let before = world["both"]
        come("watchlist|" + film.id, .null)
        come("watch|\(id)|\(video(1))", .null)
        come("watchlist|" + new, .object(["type": .string("movie"), "name": .string("Made-up"), "poster": .string("")]))
        func check(_ time: String) {
            XCTAssertFalse(library.isInLibrary(film), time); XCTAssertTrue(library.own.watchlist.contains { $0.id == new }, time)
            XCTAssertFalse(library.own.continueWatching.contains { $0.item.id == id }, time)
        }
        check("at once")
        await settle(); await library.refresh(force: true); check("asked again")
        library.saveNow(); await restart(); await settle(); check("after a restart")
        XCTAssertFalse(log.contains { $0.method == "datastorePut" }); XCTAssertEqual(world["both"], before)

        // Done here by hand: the place goes there, the list still doesn't.
        library.saveProgress(item: MediaItem(id: new, type: .movie, title: "Made-up"), episode: nil, position: 700, duration: 3000, isFinal: true)
        await settle()
        XCTAssertEqual(world["both"]?[new]?.state.timeOffset, 700_000); XCTAssertEqual(world["both"]?[new]?.isBookmarked, false)
        XCTAssertTrue(library.own.watchlist.contains { $0.id == new })
        library.add(MediaItem(id: new, type: .movie, title: "Made-up"))
        await settle()
        XCTAssertEqual(world["both"]?[new]?.isBookmarked, true)

        // The other one still has everything.
        await open(lender)
        XCTAssertTrue(library.isInLibrary(film)); XCTAssertTrue(library.own.continueWatching.contains { $0.item.id == id })

        // Alone with the account everything is told, as before.
        StremioAccount.shared.signOut()
        await open(guest)
        XCTAssertFalse(StremioAccount.shared.isShared)
        library.remove(show); library.add(show)
        await settle()
        // The first look after that tells it, as new; what is taken off elsewhere comes later.
        LinkSync.look(book, table, now: LinkSync.now)
        come("watchlist|" + id, .null)
        await settle()
        XCTAssertEqual(world["both"]?[id]?.isBookmarked, false)
    }

    /// Two use one account: what one takes off there stays on the other's own devices (BUG 777). Alone with it, or taken off here
    /// by hand, everything is told as before.
    func testWhatOneOfTwoTakesOffStaysOnTheOthersDevices() async throws {
        let film = MediaItem(id: "tt9995\(Int.random(in: 1000...9999))", type: .movie, title: "Made-up Film")
        let own = MediaItem(id: "tt9994\(Int.random(in: 1000...9999))", type: .movie, title: "Own Film"), key = "watchlist|" + film.id
        let table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).filter { $0.key == "watchlist|" })
        func look(_ book: LinkBook) -> [String: LinkItem] { LinkSync.look(book, table, now: LinkSync.now); return book.items }
        /// Taken off in Stremio, on another device of whoever did it.
        func takenOffThere() async {
            await pause(0.03)
            world["both"]?[film.id]?.removed = true; world["both"]?[film.id]?.mtime = StremioDate.string()
            await pause(0.03); await library.refresh(force: true)
            XCTAssertFalse(library.own.watchlist.contains { $0.id == film.id }, "off this screen, as the account says")
        }
        let lender = profile("both"), guest = profile("both")
        await open(guest)
        library.add(film); library.add(own)
        await settle(); await library.refresh(force: true)
        let book = LinkBook()
        XCTAssertTrue(StremioAccount.shared.isShared)
        XCTAssertEqual(look(book)[key]?.v.isNull, false)
        await takenOffThere()
        XCTAssertEqual(look(book)[key]?.v.isNull, false, "nobody hears that it was taken off")
        library.saveNow(); await restart()
        XCTAssertEqual(look(book)[key]?.v.isNull, false, "nor after a restart")
        // A device with 1.6.0 (no word about who did it) still has the title, and newer: it counts as this person's own from then on.
        let now = LinkSync.now + 5, row = LinkValue.object(["type": .string("movie"), "name": .string("Made-up Film"), "poster": .string("")])
        LinkSync.merge(book, table, LinkSync.items(.object([key: .object(["at": .number(now), "v": row])]), now: now), now: now)
        await settle(); await library.refresh(force: true)
        XCTAssertTrue(library.own.watchlist.contains { $0.id == film.id }, "back here, whatever the account says")
        XCTAssertEqual(look(book)[key]?.v.isNull, false); XCTAssertEqual(world["both"]?[film.id]?.isBookmarked, false, "the account isn't changed for it")
        await pause(0.03); library.remove(own)
        XCTAssertEqual(look(book)["watchlist|" + own.id]?.v.isNull, true, "by hand it is told")
        await settle()

        // The library as 1.6.0 left it, and the title taken off before the first start of this version, or after it.
        for time in ["before", "after"] {
            library.add(film); await settle(); await library.refresh(force: true)
            let old = LinkBook()
            XCTAssertEqual(look(old)[key]?.v.isNull, false, time)
            try await asLeftBy160()
            if time == "after" { await restart(); XCTAssertEqual(look(old)[key]?.v.isNull, false, time) }
            let told = old.items[key]
            await pause(0.03); world["both"]?[film.id]?.removed = true; world["both"]?[film.id]?.mtime = StremioDate.string(); await pause(0.03)
            if time == "before" { await restart() } else { await library.refresh(force: true) }
            XCTAssertFalse(library.own.watchlist.contains { $0.id == film.id }, time)
            XCTAssertEqual(look(old)[key], told, "neither its value nor its time changes, \(time)")
        }

        // Alone with the account.
        await open(lender); StremioAccount.shared.signOut(); await open(guest)
        XCTAssertFalse(StremioAccount.shared.isShared)
        library.add(film); await settle(); await library.refresh(force: true)
        let alone = LinkBook()
        XCTAssertEqual(look(alone)[key]?.v.isNull, false)
        await takenOffThere()
        XCTAssertEqual(look(alone)[key]?.v.isNull, true)
    }

    /// What only the shared account has is shown, but never told as this person's own, nor as taken off (BUG 777).
    func testWhatOnlyTheSharedAccountHasIsNotTold() async throws {
        func film(_ name: String) -> MediaItem { MediaItem(id: "tt999\(Int.random(in: 10000...99999))", type: .movie, title: name) }
        let mine = film("Mine"), theirs = film("Theirs"), later = film("Later"), both = film("Both"), earlier = film("Earlier")
        func key(_ item: MediaItem) -> String { "watchlist|" + item.id }
        func isTold(_ item: MediaItem) -> Bool? { look()[key(item)].map { !$0.v.isNull } }
        func look() -> [String: LinkItem] {
            let items = RemoteSync.shared.openForCloud().book.items
            RemoteSync.shared.closeForCloud()
            return items
        }
        func saved(_ item: MediaItem) -> StremioLibraryItem {
            StremioLibraryItem(id: item.id, type: "movie", name: item.title, removed: false, temp: false, now: StremioDate.string())
        }
        func isHere(_ item: MediaItem) -> Bool { library.own.watchlist.contains { $0.id == item.id } }

        // Alone with the account: everything is told, as always (BUG 112).
        let guest = profile("both")
        world["both"] = [earlier.id: saved(earlier)]
        await open(guest)
        XCTAssertFalse(StremioAccount.shared.isShared); XCTAssertEqual(isTold(earlier), true)

        // Somebody else here signs in to it too. What was here before has no note.
        let lender = profile("both")
        XCTAssertTrue(StremioAccount.shared.isShared)
        library.add(mine); await settle()
        for item in [theirs, later, both] { world["both"]?[item.id] = saved(item) }
        await library.refresh(force: true)
        for time in ["at once", "after a restart"] {
            for item in [mine, theirs, later, both, earlier] { XCTAssertTrue(isHere(item), "\(item.title) is on the screen, \(time)") }
            XCTAssertEqual(isTold(mine), true, time); XCTAssertEqual(isTold(earlier), true, time)
            for item in [theirs, later, both] { XCTAssertNil(isTold(item), "\(item.title), \(time)") }
            library.saveNow(); await restart()
        }
        // Taken off by the other one: nobody hears of it either.
        world["both"]?[later.id]?.removed = true; world["both"]?[later.id]?.mtime = StremioDate.string()
        await library.refresh(force: true)
        XCTAssertFalse(isHere(later)); XCTAssertNil(isTold(later))

        // Taken off and saved again here: it is this person's own from then on.
        library.remove(both); library.add(both); await settle()
        XCTAssertEqual(isTold(both), true)

        // The cache is emptied, or damaged: all of it comes back from the account alone, and what the sync knows stays as it was.
        let before = look()
        for loss in ["missing", "damaged"] {
            library.saveNow()
            for _ in 0..<100 where library.isUnsaved { await pause(0.02) }
            let file = DiskCache.data.directory.appendingPathComponent(library.file)
            XCTAssertTrue(FileManager.default.fileExists(atPath: file.path))
            if loss == "missing" { try FileManager.default.removeItem(at: file) } else { try Data("{\"items\":".utf8).write(to: file) }
            await restart()
            for item in [mine, both, earlier] { XCTAssertTrue(isHere(item), loss); XCTAssertEqual(look()[key(item)]?.v, before[key(item)]?.v, "\(item.title), \(loss)") }
            XCTAssertNil(isTold(theirs), loss)
        }

        // One person's account again: as always, and nothing goes out as taken off.
        settings.deleteProfile(id: lender)
        XCTAssertFalse(StremioAccount.shared.isShared)
        for item in [mine, both, earlier, theirs] { XCTAssertEqual(isTold(item), true, item.title) }
    }

    /// The same for Continue Watching: where the other one is in a film or a show is shown, and this person's own place stays in
    /// the sync as they left it (BUG 777).
    func testAPlaceOnlyTheSharedAccountHasIsNotTold() async throws {
        let film = "tt9993\(Int.random(in: 1000...9999))"
        func book() -> [String: LinkItem] {
            let items = RemoteSync.shared.openForCloud().book.items
            RemoteSync.shared.closeForCloud()
            return items
        }
        func shown(_ of: String) -> String? { library.own.continueWatching.first { $0.item.id == of }.map { $0.episodeID ?? of } }
        /// Watched by the other one, on a device of theirs.
        func watched(_ of: String, _ video: String, _ hoursAgo: Double) {
            var record = world["both"]?[of] ?? StremioLibraryItem(id: of, type: of == id ? "series" : "movie", name: "Made-up", removed: true, temp: true, now: StremioDate.string())
            record.state.videoID = video; record.state.timeOffset = 900_000; record.state.duration = 2_400_000
            record.state.flaggedWatched = 0; record.state.lastWatched = date(hoursAgo); record.mtime = StremioDate.string()
            world["both", default: [:]][of] = record
        }
        let lender = profile("both"), guest = profile("both")
        await open(guest)
        XCTAssertTrue(StremioAccount.shared.isShared)
        library.registerEpisodes(for: show, episodes: episodes())
        play(1, 600); await settle()
        let mine = "watch|\(id)|\(video(1))", theirs = "watch|\(id)|\(video(3))", other = "watch|\(film)|\(film)"
        let told = book()[mine]
        XCTAssertEqual(told?.v.isNull, false)

        await pause(1.1); watched(id, video(3), 0); watched(film, film, 2)
        await library.refresh(force: true)
        for time in ["at once", "after a restart"] {
            XCTAssertEqual(shown(id), video(3), time); XCTAssertEqual(shown(film), film, time)
            XCTAssertNil(book()[theirs], time); XCTAssertNil(book()[other], time)
            XCTAssertEqual(book()[mine], told, "neither its value nor its time changes, \(time)")
            library.saveNow(); await restart()
        }
        // Watched on here: this person's own.
        await pause(1.1); play(4, 700); await settle()
        XCTAssertEqual(book()["watch|\(id)|\(video(4))"]?.v.isNull, false)
        XCTAssertNil(book()[other])
        // Taken off here by hand: told.
        library.dismissFromContinueWatching(item: show); await settle()
        XCTAssertEqual(book()["watch|\(id)|\(video(4))"]?.v.isNull, true)

        // One person's account again: as always.
        settings.deleteProfile(id: lender)
        XCTAssertEqual(book()[other]?.v.isNull, false)
    }

    /// What only the other one ticked is shown, but never told as this person's own, nor as unticked (BUG 786).
    func testTicksOnlyTheSharedAccountHasAreNotTold() async throws {
        let film = MediaItem(id: "tt9994\(Int.random(in: 1000...9999))", type: .movie, title: "Film"), old = MediaItem(id: "tt9995\(Int.random(in: 1000...9999))", type: .movie, title: "Old")
        func there(_ item: MediaItem, _ hoursAgo: Double) {
            var record = StremioLibraryItem(id: item.id, type: "movie", name: item.title, removed: true, temp: true, now: date(hoursAgo))
            (record.state.flaggedWatched, record.state.timesWatched, record.state.lastWatched, record.state.videoID) = (1, 1, date(hoursAgo), item.id)
            world["both", default: [:]][item.id] = record
        }
        /// One round of the sync: what it is told, nil for what it isn't.
        func told() -> [String: Bool] {
            let shelf = library.openTicks() ?? [:]
            library.closeTicks(shelf)
            return shelf.reduce(into: [:]) { out, row in for (n, time) in row.value { if let video = WatchedTicks.video(row.key, n) { out[video] = time > 0 } } }
        }
        func isShown(_ n: Int) -> Bool { library.isWatched(item: show, episode: episodes()[n - 1]) }

        // Alone with the account: everything is told, as always (BUG 112). The other one comes later, and that has no note.
        let guest = profile("both")
        world["both"] = [id: record([1], hoursAgo: 40)]; there(old, 40)
        await open(guest)
        // A new library tells nothing before the first sync has looked at it.
        library.isLost = false
        library.registerEpisodes(for: show, episodes: episodes())
        let lender = profile("both")
        XCTAssertTrue(StremioAccount.shared.isShared)
        XCTAssertEqual(told(), [video(1): true, old.id: true])

        // The other one watches on. Here episode 2 is ticked and 5 unticked by hand.
        library.markWatched(item: show, episode: episodes()[1], watched: true); library.markWatched(item: show, episode: episodes()[4], watched: false); await settle()
        world["both"]?[id] = record([1, 2, 3, 4], at: 4, hoursAgo: 0); there(film, 1)
        await library.refresh(force: true)
        for time in ["at once", "after a restart"] {
            for n in 1...4 { XCTAssertTrue(isShown(n), "\(n), \(time)") }
            XCTAssertTrue(library.isWatched(item: film, episode: nil), time)
            XCTAssertEqual(told(), [video(1): true, video(2): true, video(5): false, old.id: true], time)
            library.saveNow(); await restart()
        }
        // Unticked by the other one: nobody hears of it. Ticked here too, or on another device of this person: theirs.
        world["both"]?[id] = record([1, 2, 3], at: 3, hoursAgo: 0)
        await library.refresh(force: true)
        XCTAssertNil(told()[video(4)])
        library.markWatched(item: film, episode: nil, watched: true)
        library.closeTicks(["seen|\(id)|1": ["3": Date().timeIntervalSince1970]])
        XCTAssertEqual(told(), [video(1): true, video(2): true, video(3): true, video(5): false, old.id: true, film.id: true])
        await settle()

        // One person's account again: as always, and nothing goes out as unticked.
        await pause(1.1); world["both"]?[id] = record([1, 2, 3, 6], at: 6, hoursAgo: 0)
        await library.refresh(force: true)
        XCTAssertNil(told()[video(6)])
        settings.deleteProfile(id: lender)
        XCTAssertEqual(told(), [video(1): true, video(2): true, video(3): true, video(5): false, video(6): true, old.id: true, film.id: true])
    }

    /// The marks came before anybody knew the show's episodes (BUG 786).
    func testTicksOfTheSharedAccountAreNotToldWhenTheEpisodesComeLater() async throws {
        _ = profile("both"); let guest = profile("both")
        world["both"] = [id: record([1, 2], at: 2)]
        await open(guest)
        XCTAssertTrue(StremioAccount.shared.isShared)
        library.isLost = false
        library.saveNow(); await restart()
        library.registerEpisodes(for: show, episodes: episodes())
        XCTAssertTrue(library.isWatched(item: show, episode: episodes()[1]))
        XCTAssertEqual(library.openTicks(), [:])
        library.markWatched(item: show, episode: episodes()[1], watched: true)
        XCTAssertEqual(library.openTicks()?["seen|\(id)|1"].map { Array($0.keys) }, ["2"])
        await settle()
    }

    /// The other one is further in the same show: this person's own place is kept beside it, also when it moves on another device of
    /// theirs, and shows again when the account is theirs alone (BUG 786).
    func testOnesOwnPlaceIsKeptBesideTheOtherOnes() async throws {
        func book(_ change: (LinkBook, LinkTable) -> Void = { _, _ in }) -> [String: LinkItem] {
            let open = RemoteSync.shared.openForCloud()
            change(open.book, open.table)
            RemoteSync.shared.closeForCloud()
            return open.book.items.filter { $0.key.hasPrefix("watch|\(id)|") && !$0.value.v.isNull }
        }
        func shown() -> ContinueWatchingEntry? { library.own.continueWatching.first { $0.item.id == id } }
        func key(_ n: Int) -> String { "watch|\(id)|\(video(n))" }
        func watchedThere(_ n: Int) {
            var record = world["both"]?[id] ?? self.record([])
            (record.state.videoID, record.state.timeOffset, record.state.duration) = (video(n), 900_000, 2_400_000)
            (record.state.flaggedWatched, record.state.lastWatched, record.mtime) = (0, date(0), StremioDate.string())
            world["both", default: [:]][id] = record
        }
        let lender = profile("both"), guest = profile("both")
        await open(guest)
        library.registerEpisodes(for: show, episodes: episodes())
        play(1, 600); await settle()
        await pause(1.1); watchedThere(3)
        // The other one is there before the sync heard of this person's place.
        await library.refresh(force: true)
        for time in ["at once", "after a restart"] {
            XCTAssertEqual(shown()?.episodeID, video(3), time)
            let told = book()
            XCTAssertEqual(Array(told.keys), [key(1)], time)
            XCTAssertEqual(told[key(1)]?.v["position"]?.number, 600, time)
            library.saveNow(); await restart()
        }
        // On the phone they went on, before the other one did here.
        let at = (library.mirror.items[id]?.state.lastWatchedDate?.timeIntervalSince1970 ?? 0) * 1000 - 200
        let moved = book { book, table in
            var row = book.items[key(1)]?.v.object ?? [:]
            row["position"] = .number(1200)
            LinkSync.merge(book, table, [key(1): LinkItem(at: at, v: .null), key(2): LinkItem(at: at, v: .object(row))], now: LinkSync.now)
        }
        XCTAssertEqual(Array(moved.keys), [key(2)])
        XCTAssertEqual(shown()?.episodeID, video(3)); XCTAssertEqual(Array(book().keys), [key(2)])

        // One person's account again: their place is back, the other one's isn't told, and the account keeps what it has.
        settings.deleteProfile(id: lender)
        XCTAssertEqual(Array(book().keys), [key(2)])
        for _ in 0..<2 {
            await library.refresh(force: true); await settle()
            XCTAssertEqual(shown()?.episodeID, video(2)); XCTAssertEqual(shown()?.position, 1200)
            XCTAssertEqual(world["both"]?[id]?.state.videoID, video(3))
            library.saveNow(); await restart()
        }
        library.add(show); await settle()
        XCTAssertEqual(shown()?.episodeID, video(2), "also after something else about the title was sent")
        await pause(1.1); play(2, 1500); await settle()
        XCTAssertEqual(world["both"]?[id]?.state.videoID, video(2))
    }

    /// BUG 884: this person took the series off by hand on another device, at an episode neither of the two is at here. Their own place
    /// goes with it, and the series leaves this person's list. The account keeps where the other one is.
    func testASeriesTakenOffByHandLeavesTheOtherOnesPlace() async throws {
        _ = profile("both"); let me = profile("both")
        func key(_ n: Int) -> String { "watch|\(id)|\(video(n))" }
        await open(me)
        library.registerEpisodes(for: show, episodes: episodes())
        play(1, 600); await settle()
        await pause(1.1)
        var record = world["both"]?[id] ?? self.record([])
        (record.state.videoID, record.state.timeOffset, record.state.duration) = (video(3), 900_000, 2_400_000)
        (record.state.flaggedWatched, record.state.lastWatched, record.mtime) = (0, date(0), StremioDate.string())
        world["both", default: [:]][id] = record
        await library.refresh(force: true)
        XCTAssertTrue(library.lentPlaces.contains(id)); XCTAssertNotNil(library.mirror.ownPlaces?[id])
        var open = RemoteSync.shared.openForCloud()
        XCTAssertEqual(open.book.items[key(1)]?.v.isNull, false)
        LinkSync.merge(open.book, open.table, [key(2): LinkItem(at: LinkSync.now, v: .null, byHand: true)], now: LinkSync.now + 1)
        RemoteSync.shared.closeForCloud(); await settle()
        open = RemoteSync.shared.openForCloud(); RemoteSync.shared.closeForCloud()
        XCTAssertEqual(open.book.items[key(1)]?.v.isNull, true); XCTAssertNil(library.mirror.ownPlaces?[id])
        XCTAssertNil(open.book.items[key(3)], "nobody hears of the other one's")
        await library.refresh(force: true); await settle()
        XCTAssertNil(library.own.continueWatching.first { $0.item.id == id }, "this person took it off")
        XCTAssertEqual(world["both"]?[id]?.state.videoID, video(3)); XCTAssertEqual(world["both"]?[id]?.state.timeOffset, 900_000)
    }

    /// The series is taken off on another device of this person, also at the other one's own episode. Then episodes, or the whole title,
    /// are set to watched or not watched here, or its history is cleared: the place in the account is the other one's and stays. What
    /// this person watches after that does go there, and ends there (BUG 884).
    func testMarkedAfterItWasTakenOffElsewhere() async {
        let both = [profile("both"), profile("both")]
        let all: [(off: Int, name: String, act: () -> Void)] = [
            (1, "watched 1", { self.tick(1) }), (1, "not watched 1", { self.tick(1, false) }), (3, "watched 1", { self.tick(1) }),
            (3, "not watched 1", { self.tick(1, false) }), (1, "watched 3", { self.tick(3) }), (3, "watched 3", { self.tick(3) }),
            (1, "not watched 3", { self.tick(3, false) }), (1, "watched 5", { self.tick(5) }),
            (1, "all watched", { self.library.markWatched(item: self.show, episode: nil, watched: true) }),
            (1, "nothing watched", { self.library.markWatched(item: self.show, episode: nil, watched: false) }),
            (1, "history cleared", { self.library.clearHistory(for: self.show) }),
        ]
        for (n, (off, act, run)) in all.enumerated() {
            id = "tt98840\(n)"
            let name = "off \(off), then \(act)"
            await open(both[1])
            library.registerEpisodes(for: show, episodes: episodes())
            var theirs = record([], at: 3, offset: 900_000, hoursAgo: 1.0 / 60); theirs.state.watched = nil
            world["both", default: [:]][id] = theirs
            await library.refresh(force: true); await settle()
            come(off, .null)
            await settle(); await library.refresh(force: true); await settle()
            XCTAssertNil(library.own.continueWatching.first { $0.item.id == id }, name)
            func stays(_ when: String) {
                let now = world["both"]?[id]?.state
                XCTAssertEqual(now?.videoID, video(3), name + when); XCTAssertEqual(now?.timeOffset, 900_000, name + when)
                XCTAssertEqual(now?.lastWatched, theirs.state.lastWatched, name + when); XCTAssertEqual(now?.flaggedWatched, 0, name + when)
            }
            run()
            await pause(1.6); await settle(); await library.refresh(force: true); await settle()
            stays("")
            library.toggle(show); library.toggle(show)
            await pause(1.6); await settle()
            stays(", listed")
            library.saveNow(); await open(both[0]); await library.refresh(force: true); await settle()
            XCTAssertEqual(library.own.continueWatching.first { $0.item.id == id }?.episodeID, video(3), name)
            library.saveNow(); await open(both[1])
            play(6, 300); await pause(1.6); await settle()
            XCTAssertEqual(world["both"]?[id]?.state.videoID, video(6), name); XCTAssertEqual(world["both"]?[id]?.state.timeOffset, 300_000, name)
            library.dismissFromContinueWatching(item: show); await pause(1.6); await settle()
            XCTAssertEqual(world["both"]?[id]?.state.timeOffset, 0, name + ", their own place is over")
        }
    }
    /// The same for a film: set to watched, the account hears that and keeps the place.
    func testAFilmMarkedAfterItWasTakenOffElsewhere() async {
        let both = [profile("both"), profile("both")]
        for on in [true, false] {
            id = on ? "tt988501" : "tt988502"
            let name = "watched \(on)", film = MediaItem(id: id, type: .movie, title: "Made-up Film")
            await open(both[1])
            var theirs = StremioLibraryItem(id: id, type: "movie", name: "Made-up Film", removed: true, temp: true, now: date(1.0 / 60))
            (theirs.state.lastWatched, theirs.state.videoID, theirs.state.timeOffset, theirs.state.duration) = (theirs.mtime, id, 900_000, 6_000_000)
            if !on { theirs.state.timesWatched = 1 }
            world["both", default: [:]][id] = theirs
            await library.refresh(force: true); await settle()
            come(id, .null)
            await settle(); await library.refresh(force: true); await settle()
            XCTAssertNil(library.own.continueWatching.first { $0.item.id == id }, name)
            library.markWatched(item: film, episode: nil, watched: on)
            await pause(1.6); await settle(); await library.refresh(force: true); await settle()
            let now = world["both"]?[id]?.state
            XCTAssertEqual(now?.timeOffset, 900_000, name); XCTAssertEqual(now?.lastWatched, theirs.state.lastWatched, name)
            XCTAssertEqual(now?.timesWatched, on ? 1 : 0, name); XCTAssertEqual(now?.flaggedWatched, 0, name)
            XCTAssertEqual(library.isWatched(item: film, episode: nil), on, name)
            XCTAssertNil(library.own.continueWatching.first { $0.item.id == id }, name)
            library.saveNow(); await open(both[0]); await library.refresh(force: true); await settle()
            XCTAssertNotNil(library.own.continueWatching.first { $0.item.id == id }, name)
            library.saveNow()
        }
    }
    /// This person is at 1 on another device, later than the other one at 3. What is set to watched or not watched here is about 1.
    func testMarkedAtOnesOwnPlaceFromElsewhere() async {
        let me = [profile("both"), profile("both")][1]
        for on in [true, false] {
            id = on ? "tt988601" : "tt988602"
            await open(me)
            library.registerEpisodes(for: show, episodes: episodes())
            var theirs = record([], at: 3, offset: 900_000, hoursAgo: 1.0 / 60); theirs.state.watched = nil
            world["both", default: [:]][id] = theirs
            await library.refresh(force: true); await settle()
            come(1, .object(["type": .string("series"), "name": .string("Test"), "poster": .string(""), "position": .number(600), "duration": .number(2400)]))
            await settle(); await library.refresh(force: true); await settle()
            XCTAssertEqual(library.own.continueWatching.first { $0.item.id == id }?.episodeID, video(1))
            tick(1, on)
            await pause(1.6); await settle()
            XCTAssertEqual(world["both"]?[id]?.state.videoID, video(3), "watched \(on)"); XCTAssertEqual(world["both"]?[id]?.state.timeOffset, 900_000, "watched \(on)")
        }
    }
    /// From another device of this person, about an episode of `id`.
    private func come(_ n: Int, _ value: LinkValue) { come(video(n), value) }
    private func come(_ video: String, _ value: LinkValue) {
        let open = RemoteSync.shared.openForCloud()
        LinkSync.merge(open.book, open.table, ["watch|\(id)|\(video)": LinkItem(at: LinkSync.now, v: value, byHand: true)], now: LinkSync.now + 1)
        RemoteSync.shared.closeForCloud()
    }

    /// The removal is here before the account says where the other one is: they watched before it, so the series doesn't come up here (BUG 884).
    func testTakenOffElsewhereBeforeTheAccountWasRead() async {
        _ = profile("both"); await open(profile("both"))
        library.registerEpisodes(for: show, episodes: episodes())
        let open = RemoteSync.shared.openForCloud()
        LinkSync.merge(open.book, open.table, ["watch|\(id)|\(video(1))": LinkItem(at: LinkSync.now - 60_000, v: .null, byHand: true)], now: LinkSync.now)
        RemoteSync.shared.closeForCloud(); await settle()
        var record = record([], at: 3, offset: 900_000, hoursAgo: 1); record.state.watched = nil
        world["both", default: [:]][id] = record
        for _ in 1...2 {
            await library.refresh(force: true); await settle()
            XCTAssertNil(library.own.continueWatching.first { $0.item.id == id })
        }
        XCTAssertEqual(world["both"]?[id], record)
    }

    /// Taken off elsewhere before the other one watched on: that is later, so it stays in this person's list too (BUG 625, 884).
    func testTheOtherOneWatchedOnAfterItWasTakenOffElsewhere() async {
        _ = profile("both"); await open(profile("both"))
        library.registerEpisodes(for: show, episodes: episodes())
        var record = record([], at: 3, offset: 900_000, hoursAgo: 0); record.state.watched = nil
        world["both", default: [:]][id] = record
        await library.refresh(force: true)
        let open = RemoteSync.shared.openForCloud()
        LinkSync.merge(open.book, open.table, ["watch|\(id)|\(video(1))": LinkItem(at: LinkSync.now - 60_000, v: .null, byHand: true)], now: LinkSync.now)
        RemoteSync.shared.closeForCloud(); await settle()
        await library.refresh(force: true); await settle()
        XCTAssertEqual(library.own.continueWatching.first { $0.item.id == id }?.episodeID, video(3))
        XCTAssertEqual(world["both"]?[id], record)
    }

    /// The same when that device was at the other one's episode itself, took its place off along with the series, and tells both.
    func testASeriesTakenOffAlongElsewhereLeavesTheOtherOnesPlace() async throws {
        _ = profile("both"); let me = profile("both")
        func key(_ n: Int) -> String { "watch|\(id)|\(video(n))" }
        await open(me)
        library.registerEpisodes(for: show, episodes: episodes())
        play(1, 600); await settle()
        await pause(1.1)
        var record = world["both"]?[id] ?? self.record([])
        (record.state.videoID, record.state.timeOffset, record.state.duration) = (video(3), 900_000, 2_400_000)
        (record.state.flaggedWatched, record.state.lastWatched, record.mtime) = (0, date(0), StremioDate.string())
        world["both", default: [:]][id] = record
        await library.refresh(force: true)
        XCTAssertTrue(library.lentPlaces.contains(id)); XCTAssertNotNil(library.mirror.ownPlaces?[id])
        var open = RemoteSync.shared.openForCloud()
        XCTAssertEqual(open.book.items[key(1)]?.v.isNull, false)
        let at = LinkSync.now
        LinkSync.merge(open.book, open.table, [key(2): LinkItem(at: at, v: .null, byHand: true), key(3): LinkItem(at: at - 1, v: .null, byHand: true)], now: at + 1)
        RemoteSync.shared.closeForCloud(); await settle()
        open = RemoteSync.shared.openForCloud(); RemoteSync.shared.closeForCloud()
        XCTAssertEqual(open.book.items[key(1)]?.v.isNull, true); XCTAssertNil(library.mirror.ownPlaces?[id])
        await library.refresh(force: true); await settle()
        XCTAssertNil(library.own.continueWatching.first { $0.item.id == id }, "this person took it off")
        XCTAssertEqual(world["both"]?[id]?.state.videoID, video(3)); XCTAssertEqual(world["both"]?[id]?.state.timeOffset, 900_000)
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
        let theirProfile = profile("both"), me = profile("both")
        func play(_ id: String, _ n: Int, _ position: Double) {
            library.saveProgress(item: item(id), episode: episodes(id)[n - 1], position: position, duration: 2400, isFinal: true, episodes: episodes(id))
        }
        func shown(_ id: String) -> ContinueWatchingEntry? { library.own.continueWatching.first { $0.item.id == id } }
        func at(_ id: String) -> Int? { shown(id)?.episodeID.flatMap { Int($0.split(separator: ":").last ?? "") } }
        func person(_ profile: String) async { library.saveNow(); await open(profile); await library.refresh(force: true); await settle() }
        func puts() -> [String] { log.filter { $0.method == "datastorePut" }.flatMap(\.ids) }
        await open(me)
        for restarts in [false, true] {
            var cases: [Case] = []
            for theirs in [2, 4, 5] { for marks in 0...3 { for order in orders {
                cases.append(Case(id: "tt98\(restarts ? 1 : 0)\(100 + cases.count)", theirs: theirs, marks: marks, order: order, name: "theirs \(theirs), marks \(marks), \(order), restarts \(restarts)"))
            } } }
            XCTAssertEqual(cases.count, 60)
            // This person at 2 here, then the other one further, or at the same.
            for c in cases { library.registerEpisodes(for: item(c.id), episodes: episodes(c.id)); play(c.id, 2, 600) }
            await settle(60)
            for c in cases { XCTAssertEqual(world["both"]?[c.id]?.state.timeOffset, 600_000, "what is done here is sent, \(c.name)") }
            await pause(1.1)
            for c in cases {
                var one = world["both"]?[c.id] ?? StremioLibraryItem(id: c.id, type: "series", name: "Made-up Show", removed: true, temp: true, now: date(0))
                (one.state.videoID, one.state.timeOffset, one.state.duration) = (video(c.theirs, c.id), 900_000, 2_400_000)
                (one.state.flaggedWatched, one.state.lastWatched, one.mtime) = (0, date(0), StremioDate.string())
                world["both", default: [:]][c.id] = one
            }
            await person(theirProfile); await person(me)
            for c in cases { XCTAssertEqual(at(c.id), c.theirs, c.name); XCTAssertTrue(library.lentPlaces.contains(c.id), c.name) }
            await pause(0.05)
            let all = Dictionary(uniqueKeysWithValues: cases.map { ($0.id, removals($0.id)) }), account = world["both"]
            for c in cases { XCTAssertEqual(all[c.id]?.values.filter { $0.v.isNull && $0.byHand }.count, 2, c.name) }
            log = []

            func check(_ step: String) async {
                await pause(1.7); await settle(60)
                XCTAssertEqual(puts(), [], "\(step), the account is left alone")
                XCTAssertTrue(world["both"] == account, "\(step), the account has what it had")
                await person(theirProfile)
                for c in cases {
                    XCTAssertEqual(at(c.id), c.theirs, "\(step), the other one's list, \(c.name)")
                    XCTAssertEqual(shown(c.id)?.position, 900, "\(step), the other one's list, \(c.name)")
                }
                let told = RemoteSync.shared.openForCloud().book.items; RemoteSync.shared.closeForCloud()
                XCTAssertEqual(told.filter { item in item.value.v.isNull && cases.contains { item.key.hasPrefix("watch|\($0.id)|") } }.count, 0, "\(step), nor do their devices hear of it")
                await person(me)
                XCTAssertEqual(puts(), [], step)
                for c in cases { let n = at(c.id); XCTAssertTrue(n == nil || n == c.theirs, "\(step), \(c.name)") }
            }
            func arrive(_ items: [String: LinkItem]) {
                let open = RemoteSync.shared.openForCloud()
                LinkSync.merge(open.book, open.table, items, now: LinkSync.now)
                RemoteSync.shared.closeForCloud()
            }
            for step in 0...1 {
                for c in cases where step < c.order.count {
                    let now = all[c.id]!.filter { c.order[step].contains($0.key) }
                    arrive(wire(c.id, now) { c.marks == 0 || (c.marks == 2 && $0 == 2) || (c.marks == 3 && $0 == 4) })
                }
                if restarts || step == 1 { await check("step \(step + 1)") }
                if restarts { library.saveNow(); await restart() }
            }
            // Then the rest, as it was told.
            for c in cases { arrive(wire(c.id, all[c.id]!) { _ in true }) }
            await check("everything"); library.saveNow(); await restart(); await check("after a restart")
            for c in cases {
                XCTAssertNil(at(c.id), "this person took the series off, whichever episode the other one is at, \(c.name)")
            }
            // A device of the other one's own, that only has the account.
            await person(profile("both"))
            for c in cases { XCTAssertEqual(at(c.id), c.theirs, "their own device, \(c.name)") }
            // They watch on, and both see it.
            await person(theirProfile)
            for c in cases { library.registerEpisodes(for: item(c.id), episodes: episodes(c.id)); play(c.id, 6, 700) }
            await settle(60); await person(me)
            for c in cases { XCTAssertEqual(at(c.id), 6, "watched on, \(c.name)"); XCTAssertEqual(world["both"]?[c.id]?.state.timeOffset, 700_000, c.name) }
        }
    }

    /// The library was lost, and the sync knows that this person took the title and its place off. What the shared account has
    /// is then the other one's: it isn't taken off, cleared or sent, however old it is (BUG 860).
    func testAfterALossNothingOfTheOtherOneIsTakenOff() async throws {
        let other = profile("both"), me = profile("both"), title = "watchlist|" + id, place = "watch|\(id)|\(video(3))"
        world["both"] = [id: record([1], at: 3, offset: 900_000, hoursAgo: 24, saved: true)]
        await open(me); await settle()
        XCTAssertNotEqual(other, me); XCTAssertTrue(StremioAccount.shared.isShared)
        XCTAssertTrue(library.lent.contains(id)); XCTAssertTrue(library.lentPlaces.contains(id))
        let table = LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).filter { ["watch|", "watchlist|"].contains($0.key) })
        let book = LinkBook(), at = LinkSync.now - 20 * 3_600_000
        LinkSync.look(book, table, now: LinkSync.now)
        for key in [title, place] { book.items[key] = LinkItem(at: at, v: .null) }
        library.isLost = true; log = []
        LinkSyncTable.handBackLibrary(book); LinkSync.look(book, table, now: LinkSync.now)
        await settle()
        XCTAssertFalse(library.isLost)
        XCTAssertEqual(library.mirror.items[id]?.isBookmarked, true); XCTAssertEqual(library.mirror.items[id]?.state.timeOffset, 900_000)
        XCTAssertEqual(world["both"]?[id]?.isBookmarked, true); XCTAssertFalse(log.contains { $0.method == "datastorePut" })
        XCTAssertEqual(book.items[title], LinkItem(at: at, v: .null), "nor told as wanted by this person")
    }

    /// The same for add-ons: what only the shared account has works here, and nobody is told (BUG 777).
    func testAnAddonOnlyTheSharedAccountHasIsNotTold() async throws {
        let store = AddonStore.shared
        func address(_ name: String) -> String { "https://\(name)-\(Int.random(in: 1000...9999)).example.com/manifest.json" }
        let mine = address("mine"), theirs = address("theirs"), later = address("later"), switched = address("switched"), known = address("known")
        func key(_ url: String) -> String { CloudAddons.family + CloudAddons.id(url) }
        func isTold(_ url: String) -> Bool { store.syncValues[key(url)] != nil }
        func sync() async {
            // The one that a sign-in or a switch started answers first.
            await pause(0.1); await store.sync()
        }

        // Alone with the account: everything is told, as always (BUG 112).
        shelf["both"] = [AddonStore.cinemetaURL, mine]
        let guest = profile("both")
        await open(guest); await sync()
        XCTAssertTrue(store.isInstalled(manifestURL: mine)); XCTAssertTrue(isTold(mine))
        // As 1.6.0 kept it: no note about where it is from.
        XCTAssertNil(settings[.installedAddons].first { $0.url == mine }?.lent)

        // Somebody else here signs in to it too and adds more.
        let lender = profile("both")
        XCTAssertTrue(StremioAccount.shared.isShared)
        shelf["both"]? += [theirs, later, switched, known]
        await sync()
        for url in [mine, theirs, later, switched, known] { XCTAssertTrue(store.isInstalled(manifestURL: url), url) }
        XCTAssertTrue(isTold(mine))
        for url in [theirs, later, switched, known] { XCTAssertFalse(isTold(url), url) }
        // Kept over a restart, which reads what is saved.
        settings.switchProfile(to: lender); await open(guest); await sync()
        XCTAssertTrue(isTold(mine)); XCTAssertFalse(isTold(theirs))

        // The other one takes one off, and one that was here before: this person's stays in the sync.
        shelf["both"]?.removeAll { $0 == later || $0 == mine }
        await sync()
        XCTAssertFalse(store.isInstalled(manifestURL: later)); XCTAssertFalse(isTold(later))
        XCTAssertTrue(isTold(mine), "never told as taken off")

        // It comes from this person's own devices, or they switch it here: theirs from then on.
        store.applySynced([key(known): .object(["url": .string(known), "n": .number(1)])])
        XCTAssertTrue(isTold(known)); XCTAssertFalse(isTold(theirs))
        if let addon = store.addons.first(where: { $0.transportUrl == switched }) {
            store.setEnabled(addon, false)
            XCTAssertEqual(store.syncValues[key(switched)]?["off"]?.bool, true)
        } else { XCTFail("it is shown") }

        // An empty answer says nothing.
        let before = store.syncValues
        shelf["both"] = []; await sync()
        XCTAssertEqual(store.syncValues, before); XCTAssertTrue(store.isInstalled(manifestURL: theirs))

        // One person's account again: told as always, and nothing is missing.
        settings.deleteProfile(id: lender)
        XCTAssertFalse(StremioAccount.shared.isShared)
        XCTAssertTrue(isTold(theirs))
        for key in before.keys { XCTAssertNotNil(store.syncValues[key]) }
    }

    /// The saved library with only what 1.6.0 wrote; the app is closed then.
    private func asLeftBy160() async throws {
        library.saveNow()
        for _ in 0..<100 where library.isUnsaved { await pause(0.02) }
        let url = DiskCache.data.directory.appendingPathComponent(library.file)
        let all = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let known = ["items", "dirty", "resume", "videos", "watched", "pendingWatched", "pendingUnwatched", "dismissed", "account", "adoptLocal", "declined", "unticked"]
        XCTAssertNotNil(all["items"]); XCTAssertNotNil(all["listed"], "this version keeps more")
        library.saveTask?.cancel(); library.saveTask = nil
        try JSONSerialization.data(withJSONObject: all.filter { known.contains($0.key) }).write(to: url)
    }

    // MARK: Ticked again

    /// Found at random: set to not watched, the account gets it but its answer doesn't come back, then ticked again.
    func testR1TickedAgainAfterTheAnswerWasLost() async {
        for way in ["lost", "lost, watched to the end", "lost, app closed", "profile changed", "lost, tried again first", "lost, then all", "ticked during the write",
                    "ticked during the write, lost", "profile changed, watched to the end"] {
            id = "tt9996\(Int.random(in: 1000...9999))"
            let x = "x" + way, y = "y" + way
            world[x] = [id: record([1, 3, 4])]; world[y] = [:]
            let a = profile(x), b = profile(y); await open(a)
            tick(3, false)
            if way.hasPrefix("profile changed") {
                writeDelay = 0.4
                let write = Task { await library.flush() }
                await pause(0.2); await open(b); await write.value; writeDelay = 0
                await open(a)
            } else if way.hasPrefix("ticked during") {
                (writeDelay, isAnswerLost) = (0.4, way.hasSuffix("lost"))
                let write = Task { await library.flush() }
                await pause(0.2); tick(3); await write.value; (writeDelay, isAnswerLost) = (0, false)
            } else {
                isAnswerLost = true; await library.flush(); isAnswerLost = false
                if way.hasSuffix("closed") { await restart() }
                if way.hasSuffix("first") { await library.flush() }
            }
            XCTAssertEqual(there(x), [1, 4])
            if way.hasSuffix("end") { play(3, 2900) } else if way.hasSuffix("all") { library.markWatched(item: show, episode: nil, watched: true) } else { tick(3) }
            let meant = way.hasSuffix("all") ? [1, 2, 3, 4, 5, 6] : [1, 3, 4]
            XCTAssertEqual(ticks(library.mirror.items[id]), meant)
            await settle()
            XCTAssertEqual(there(x), meant, way)
            XCTAssertEqual(ticks(library.mirror.items[id]), meant, way)
            XCTAssertNil(library.mirror.ticked?[id], way)

            // Nothing is left of it: set to not watched elsewhere counts afterwards.
            if var record = world[x]?[id] {
                record.state.watched = StremioWatchedBitfield.encode([video(1)], videos: refs()); record.mtime = StremioDate.string(Date().addingTimeInterval(1))
                world[x]?[id] = record
            }
            tick(2); await settle()
            XCTAssertEqual(there(x), [1, 2], way)
        }
    }
    /// The untick arrived, its answer didn't, and another device ticks again once this one has seen it gone.
    func testTickedElsewhereAfterTheUntickArrived() async {
        world["x"] = [id: record([1, 3, 4])]
        await open(profile("x"))
        tick(3, false)
        isAnswerLost = true; await library.flush(); await library.flush(); isAnswerLost = false
        XCTAssertEqual(there("x"), [1, 4])
        var other = world["x"]?[id] ?? record([])
        other.state.watched = StremioWatchedBitfield.encode([video(1), video(3), video(4)], videos: refs())
        world["x"]?[id] = other
        await settle()
        XCTAssertEqual(there("x"), [1, 3, 4])
        // And one that never arrived still goes out.
        tick(4, false)
        isOffline = true; await library.flush(); isOffline = false
        await settle()
        XCTAssertEqual(there("x"), [1, 3])
    }

    // MARK: The latest act counts

    private func elsewhere(_ ticked: [Int]) {
        guard var record = world["x"]?[id] else { return XCTFail("not in the account") }
        record.state.watched = StremioWatchedBitfield.encode(Set(ticked.map { video($0) }), videos: refs())
        record.mtime = StremioDate.string(Date().addingTimeInterval(1))
        world["x"]?[id] = record
    }
    /// Another device took 3 off, this one still shows it as watched, and it is watched again here.
    func testWatchedAgainHereBeforeTheOtherDevicesUntickWasSeen() async {
        await open(profile("x"))
        for way in ["tick", "played", "all"] {
            id = "tt9996\(Int.random(in: 1000...9999))"
            world["x"]?[id] = nil; world["x", default: [:]][id] = record([1, 3, 4])
            await library.refresh(force: true)
            library.registerEpisodes(for: show, episodes: episodes())
            elsewhere([1, 4])
            switch way {
            case "tick": tick(3)
            case "played": play(3, 2900)
            default: library.markWatched(item: show, episode: nil, watched: true)
            }
            await settle()
            let meant = way == "all" ? [1, 2, 3, 4, 5, 6] : [1, 3, 4]
            XCTAssertEqual(there("x"), meant, way); XCTAssertEqual(ticks(library.mirror.items[id]), meant, way)
            // The other way round: set to not watched here, though it isn't ticked here and is there.
            elsewhere([1, 2, 3, 4]); library.mirror.watched[id] = [video(1), video(3), video(4)]
            tick(2, false); await settle()
            XCTAssertEqual(there("x"), [1, 3, 4], way)
        }
    }
    func testAWholeShowTakenOffThenTickedAfterALostAnswer() async {
        await open(profile("x"))
        for all in [false, true] {
            id = "tt9996\(Int.random(in: 1000...9999))"
            world["x", default: [:]][id] = record([1, 3, 4])
            await library.refresh(force: true)
            library.registerEpisodes(for: show, episodes: episodes())
            library.markWatched(item: show, episode: nil, watched: false)
            isAnswerLost = true; await library.flush(); isAnswerLost = false
            XCTAssertEqual(there("x"), [])
            if all { library.markWatched(item: show, episode: nil, watched: true) } else { tick(3) }
            await settle()
            XCTAssertEqual(there("x"), all ? [1, 2, 3, 4, 5, 6] : [3])
        }
    }
    /// An act that waits for the episode list ends with a later one on the same episode.
    func testAnActThatWaitsForTheEpisodeListEndsWithALaterOne() async {
        world["x"] = [id: record([1, 3, 4])]
        await open(profile("x"))
        library.registerEpisodes(for: show, episodes: episodes())
        func waiting(_ on: Set<String>, _ off: Set<String>) { (library.mirror.pendingWatched[id], library.mirror.pendingUnwatched[id]) = (on, off) }
        waiting([], [video(3)]); tick(3)
        library.registerEpisodes(for: show, episodes: episodes()); await settle()
        XCTAssertEqual(there("x"), [1, 3, 4])
        waiting([video(3)], [])
        library.markWatched(item: show, episode: episodes()[2], watched: false)
        library.registerEpisodes(for: show, episodes: episodes()); await settle()
        XCTAssertEqual(there("x"), [1, 4])
        waiting([], [video(3)])
        library.markWatched(item: show, episode: nil, watched: true)
        library.registerEpisodes(for: show, episodes: episodes()); await settle()
        XCTAssertEqual(there("x"), [1, 2, 3, 4, 5, 6])
        waiting([video(3)], [])
        library.markWatched(item: show, episode: nil, watched: false)
        library.registerEpisodes(for: show, episodes: episodes()); await settle()
        XCTAssertEqual(there("x"), [])
    }
    /// 1.5.0 only kept when something was set to not watched. Such an untick still waits when the first act after the update comes.
    func testAnUntickThatWaitedSinceAnOlderVersionIsNotForgotten() async throws {
        world["x"] = [id: record([1, 3, 4])]
        await open(profile("x"))
        library.registerEpisodes(for: show, episodes: episodes())
        library.mirror.items[id] = record([1, 4], hoursAgo: 1)
        library.mirror.watched[id] = [video(1), video(4)]
        library.mirror.dirty[id] = [.state, .watched]
        // 4 was taken off long before the account's record, and ticked elsewhere since.
        library.mirror.unticked = [video(3): Date().timeIntervalSince1970 * 1000 - 3_600_000, video(4): Date().timeIntervalSince1970 * 1000 - 90 * 3_600_000]
        (library.mirror.off, library.mirror.agreed, library.mirror.ticked) = (nil, nil, nil)
        tick(5)
        await settle()
        XCTAssertEqual(there("x"), [1, 4, 5])
        XCTAssertNil(library.mirror.off?[id])
    }

    // MARK: At random

    /// Two profiles with their own accounts, one or two shows. The Apple TV marks 1, 3 and 5, another device 2, 4 and 6 straight in the
    /// account. Reads fail or lack titles, answers get lost, the app is closed, the profile changes. Each account ends as it was meant.
    func testZAtRandom() async {
        var faults = 0
        for round in 0..<400 {
            var steps: [String] = []
            let keys = ["r\(round)a", "r\(round)b"], shows = [0, 1].map { "tt9994\(round)\($0)" }
            var meant: [String: [String: Set<Int>]] = [:]
            log = []; made = []
            for key in keys {
                world[key] = [:]
                for show in shows where Bool.random() {
                    id = show
                    let start = (1...6).filter { _ in Bool.random() }
                    world[key]?[show] = record(start)
                    meant[key, default: [:]][show] = Set(start)
                    steps.append("\(key) has \(show) \(start)")
                }
            }
            let people = keys.map { profile($0) }
            var at = 0
            await open(people[0])
            for _ in 0..<Int.random(in: 6...18) {
                id = shows.randomElement()!
                let key = keys[at]
                switch Int.random(in: 0..<12) {
                case 0...3:
                    let n = [1, 3, 5].randomElement()!, on = Bool.random()
                    // Set to not watched before this device ever heard of it says nothing.
                    if !on, library.mirror.items[id] == nil { continue }
                    tick(n, on)
                    if on { meant[key, default: [:]][id, default: []].insert(n) } else { meant[key]?[id]?.remove(n) }
                    steps.append("tv \(at) \(id.suffix(1)):\(n) \(on)")
                case 4, 5:
                    let n = [2, 4, 6].randomElement()!, on = Bool.random(), whose = keys.randomElement()!
                    guard var record = world[whose]?[id] else { continue }
                    var set = StremioWatchedBitfield.decode(record.state.watched, videos: refs())
                    if on { set.insert(video(n)); meant[whose]?[id]?.insert(n) } else { set.remove(video(n)); meant[whose]?[id]?.remove(n) }
                    record.state.watched = StremioWatchedBitfield.encode(set, videos: refs())
                    record.mtime = StremioDate.string(Date().addingTimeInterval(Double.random(in: -300...300))); record.state.lastWatched = record.mtime
                    world[whose]?[id] = record
                    steps.append("other \(whose) \(id.suffix(1)):\(n) \(on)")
                case 6: steps.append("send"); await library.flush()
                case 7: steps.append("offline"); isOffline = true; await library.flush(); isOffline = false
                case 8: steps.append("answer lost"); isAnswerLost = true; await library.flush(); isAnswerLost = false
                case 9:
                    guard library.mirror.onAccount?.isSuperset(of: Set(library.mirror.dirty.keys).intersection(world[key]?.keys.map { $0 } ?? [])) ?? false else { continue }
                    steps.append("gap"); isGap = true; await library.flush(); isGap = false
                case 10: steps.append("closed"); library.saveNow(); await restart()
                default:
                    at = 1 - at; steps.append("profile \(at)")
                    let slow = Bool.random()
                    if slow { (readDelay, writeDelay) = (0.03, 0.03) }
                    let write = Task { if slow { await library.flush() } }
                    if slow { await pause(Double.random(in: 0...0.08)) }
                    await open(people[at]); await write.value; (readDelay, writeDelay) = (0, 0)
                }
            }
            for person in [at, 1 - at, at] { await open(people[person]); await settle(); XCTAssertEqual(library.mirror.dirty, [:]) }
            for key in keys { for show in shows {
                id = show
                let is_ = Set(there(key) ?? []), should = meant[key]?[show] ?? []
                if is_ != should { faults += 1; XCTFail("round \(round) \(key) \(show): \(is_.sorted()) instead of \(should.sorted())\n" + steps.joined(separator: "; ")) }
            } }
            settings.switchProfile(to: home); await pause(0.05)
            for person in people { settings.deleteProfile(id: person); DiskCache.data.remove(person + "-stremio-library.json") }
            if faults > 5 { break }
        }
    }
}
