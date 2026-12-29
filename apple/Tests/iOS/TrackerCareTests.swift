import XCTest
@testable import Harbor

/// Linked accounts, with answers made up here: whose account is told what, and what is asked of it.
@MainActor
final class TrackerCareTests: XCTestCase {
    private typealias Body = [String: Any]
    private var asked: [(path: String, variables: Body)] = []
    private var aniList: AniListStore { AniListStore.shared }

    override func setUp() async throws { asked = [] }
    override func tearDown() async throws {
        // Trakt is told about signing out, a moment later. Not the real one.
        TrackerHTTP.pretend = { _, _ in TrackerResponse(status: 404, json: [:] as Body, headers: [:]) }
        aniList.signOut(); MALStore.shared.signOut(); SimklStore.shared.signOut(); TraktStore.shared.signOut()
        MangaTracking.shared.forgetPending()
        TrackerOutbox.update(.current) { $0 = TrackerOutbox() }
        try? await Task.sleep(for: .milliseconds(30))
        TrackerHTTP.pretend = nil
    }

    private func answer(_ how: @escaping @MainActor (URL, Body) -> (Int, Any)) {
        TrackerHTTP.pretend = { url, sent in
            let variables = (sent as? Body)?["variables"] as? Body ?? [:]
            self.asked.append((url.path + (url.query.map { "?" + $0 } ?? ""), variables))
            let (status, value) = how(url, variables)
            return TrackerResponse(status: status, json: value, headers: [:])
        }
    }
    private func signInToAniList(_ name: String, _ id: Int) {
        aniList.adoptShared(.object(["accessToken": .string("test-" + name), "userId": .number(Double(id)), "userName": .string(name),
                                     "expiresAt": .number((Date().timeIntervalSince1970 + 9e5) * 1000)]))
    }
    private func wait(_ done: () -> Bool) async { for _ in 0..<600 where !done() { try? await Task.sleep(for: .milliseconds(5)) } }

    // MARK: Chapters

    /// As the app does it.
    private func watch(as profile: String?) {
        UserDefaults.standard.set(profile, forKey: ProfileSpace.activeKey)
        MALStore.useActiveProfile(); AniListStore.useActiveProfile(); AniListLibrary.useActiveProfile(); MangaTracking.useActiveProfile()
    }

    func testChaptersDoNotLandOnAnotherPersonsList() async throws {
        let before = UserDefaults.standard.string(forKey: ProfileSpace.activeKey)
        defer { aniList.signOut(); watch(as: before) }
        signInToAniList("first", 11)
        let manga = MangaSummary(id: "test:care-" + UUID().uuidString, title: "Test series") // Never looked up before.
        let chapter = MangaChapter(id: "c12", chapter: "12", pages: 20, language: "en")
        var isSwitched = false
        answer { _, variables in
            // The name is being looked up when somebody else takes the phone.
            if variables["q"] != nil, !isSwitched {
                isSwitched = true
                self.watch(as: "test-second")
                self.signInToAniList("second", 22)
            }
            if variables["q"] != nil {
                return (200, ["data": ["Page": ["media": [["id": 501, "title": ["romaji": "Test series"]]]]]])
            }
            return (200, ["data": ["Media": ["id": 501], "SaveMediaListEntry": ["id": 1, "status": "CURRENT", "progress": 12]]])
        }
        MangaTracking.shared.finished(chapter, of: manga)
        await wait { isSwitched }
        XCTAssertTrue(isSwitched)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertFalse(asked.contains { $0.variables["progress"] != nil }, "written to the second person's list")
    }

    // MARK: Taken out of the history

    private func episodes(_ show: String, _ range: Range<Int>) -> [TrackerTarget] {
        let meta = MetaItem(id: show, type: "series", name: "Test show")
        return range.compactMap { TrackerTarget(meta: meta, videoId: "\(show):\($0 / 100 + 1):\($0 % 100 + 1)") }
    }

    func testALongShowIsTakenOffCompletely() async {
        let targets = episodes("tt9900001", 0..<1000), sender = TrackerSender()
        XCTAssertEqual(targets.count, 1000)
        var sent: [Int] = []
        await sender.tell(.trakt, false, targets, at: Date(), in: .current, account: "me", isAccount: { true }) { sent.append($0.count) }.value
        XCTAssertEqual(sent, [1000])
        XCTAssertTrue(TrackerOutbox.read(.current).items.isEmpty)
    }

    func testWhatWaitsForAConnectionIsNotCutShort() {
        var box = TrackerOutbox()
        let now = Date()
        for t in episodes("tt9900001", 0..<600) { box.add(.trakt, t, at: now, isUnwatched: true) }
        for t in episodes("tt9900002", 0..<500) { box.add(.trakt, t, at: now) }
        for t in episodes("tt9900002", 0..<10) { box.add(.simkl, t, at: now) }
        XCTAssertEqual(box.items.filter { $0.isUnwatched == true }.count, 600)
        XCTAssertEqual(box.items.filter { $0.service == .trakt && $0.isUnwatched != true }.count, 400, "watched ones have an end")
        XCTAssertEqual(box.items.filter { $0.service == .simkl }.count, 10, "one service doesn't push out the other's")
        // And after three months none of it.
        box.add(.trakt, episodes("tt9900003", 0..<1)[0], at: now.addingTimeInterval(91 * 86_400))
        XCTAssertEqual(box.items.count, 1)
    }

    // MARK: Progress on AniList

    /// The list as AniList has it, further than what this phone last saw.
    private func aniListHas(_ progress: Int, _ status: String = "CURRENT") {
        var row: Body = ["id": 7, "status": status, "progress": progress, "score": 0]
        answer { _, v in
            if v["mediaId"] != nil {
                for key in ["status", "progress"] { if let new = v[key] { row[key] = new } }
                if let score = v["scoreRaw"] as? Int { row["score"] = Double(score) / 10 }
                return (200, ["data": ["SaveMediaListEntry": row]])
            }
            return (200, ["data": ["Media": ["id": 601, "title": ["romaji": "Test anime"], "episodes": 24, "mediaListEntry": row]]])
        }
    }
    private func seen(_ progress: Int) -> AniListEntry {
        var e = AniListStore.entry(["id": 601, "title": ["romaji": "Test anime"], "episodes": 24], .anime)!
        (e.entryId, e.status, e.progress) = (7, .current, progress)
        return e
    }
    private var writes: [Body] { asked.map(\.variables).filter { $0["mediaId"] != nil } }

    func testOneMoreEpisodeNeverGoesBack() async {
        signInToAniList("me", 11)
        aniListHas(9)
        let after = await AniListLibrary.shared.advance(seen(5))
        XCTAssertEqual(after?.progress, 9)
        XCTAssertTrue(writes.isEmpty)
        // Where this phone is right, it goes on by one.
        let next = await AniListLibrary.shared.advance(seen(9))
        XCTAssertEqual(next?.progress, 10)
        XCTAssertEqual(writes.last?["progress"] as? Int, 10)
    }

    func testTheEditorOnlySendsWhatWasChanged() async {
        signInToAniList("me", 11)
        aniListHas(9)
        let scored = await AniListLibrary.shared.change(seen(5), status: .current, progress: 5, score: 8)
        XCTAssertEqual(scored?.progress, 9)
        XCTAssertEqual(scored?.score, 8)
        XCTAssertNil(writes.last?["progress"])
        XCTAssertNil(writes.last?["status"])
        // Set back by hand is what the person wants.
        let back = await AniListLibrary.shared.change(seen(5), status: .current, progress: 3, score: 0)
        XCTAssertEqual(back?.progress, 3)
        let count = writes.count
        let same = await AniListLibrary.shared.change(seen(5), status: .current, progress: 5, score: 0)
        XCTAssertNotNil(same)
        XCTAssertEqual(writes.count, count)
    }

    // MARK: Somebody else takes the phone (BUG 598)

    /// Signed in again, as a build that isn't signed has no Keychain; then the kept lists are read.
    private func turn(to id: String, _ n: Int) {
        ProfileStore.shared.switchTo(id)
        signInToAniList("person\(n)", 11 * n)
        MALStore.shared.adoptShared(.object(["accessToken": .string("test-mal-\(n)"), "refreshToken": .string("test-refresh-\(n)"),
                                             "userName": .string("person\(n)"), "expiresAt": .number((Date().timeIntervalSince1970 + 9e5) * 1000)]))
        AniListLibrary.useActiveProfile()
    }
    /// Two real profiles, each with an own account. The first one is watching.
    private func twoPeople(_ run: (_ first: String, _ second: String) async throws -> Void) async rethrows {
        let before = ProfileStore.shared.activeID, ids = ["Test first", "Test second"].map { ProfileStore.shared.add(Profile(id: "", name: $0)).id }
        TrackerHTTP.pretend = { _, _ in TrackerResponse(status: 404, json: [:] as Body, headers: [:]) }
        turn(to: ids[1], 2)
        turn(to: ids[0], 1)
        defer {
            for id in ids { ProfileStore.shared.switchTo(id); aniList.signOut(); MALStore.shared.signOut() }
            ProfileStore.shared.switchTo(before)
            for id in ids { ProfileStore.shared.delete(id) }
        }
        // The lists are asked for after signing in.
        try? await Task.sleep(for: .milliseconds(100))
        asked = []
        try await run(ids[0], ids[1])
    }

    func testSendingTheLibraryStopsWhenSomebodyElseIsWatching() async throws {
        for list in [TrackerHub.AnimeList.aniList, .myAnimeList] {
            try await twoPeople { _, second in
                let scheme = list == .aniList ? "anilist" : "mal"
                for n in 1...5 {
                    LibraryStore.shared.setWatched(true, meta: MetaItem(id: "\(scheme):\(700 + n)", type: "series", name: "Test \(n)"), videoIds: ["\(scheme):\(700 + n):3"])
                }
                XCTAssertEqual(LibraryStore.shared.entries.count, 5)
                try await Task.sleep(for: .milliseconds(100))
                var shows: [Int] = [], isSwitched = false
                answer { url, v in
                    guard let id = v["id"] as? Int ?? v["mediaId"] as? Int ?? url.pathComponents.compactMap(Int.init).first else { return (404, [:] as Body) }
                    if !shows.contains(id) { shows.append(id) }
                    // While the second title is asked about.
                    if shows.count == 2, !isSwitched { isSwitched = true; self.turn(to: second, 2) }
                    if list == .myAnimeList { return (200, ["num_episodes": 12, "my_list_status": ["status": "watching", "num_episodes_watched": 3]] as Body) }
                    return (200, ["data": ["Media": ["id": id, "episodes": 12, "mediaListEntry": ["id": 1, "progress": 3, "status": "CURRENT"]]]])
                }
                _ = await TrackerHub.shared.sendAnime(to: list)
                XCTAssertEqual(ProfileStore.shared.activeID, second)
                XCTAssertEqual(shows.count, 2, "the rest went to the second person's \(scheme) list")
            }
        }
    }

    func testOneMoreEpisodeStaysWithWhoWatchedIt() async throws {
        try await twoPeople { first, second in
            aniListHas(5)
            // Kept with the first person.
            AniListLibrary.shared.put(seen(5))
            let base = TrackerHTTP.pretend!
            var isSwitched = false
            TrackerHTTP.pretend = { url, sent in
                let out = base(url, sent)
                if !isSwitched { isSwitched = true; self.turn(to: second, 2) }
                return out
            }
            let next = await AniListLibrary.shared.advance(seen(5))
            XCTAssertEqual(next?.progress, 6)
            XCTAssertNil(AniListLibrary.shared.entry(601, .anime), "in the second person's list")
            turn(to: first, 1)
            XCTAssertEqual(AniListLibrary.shared.entry(601, .anime)?.progress, 6)
        }
    }

    /// Somebody else watches and the first person is back before AniList answers: the title is gone from the list that is open now.
    func testARemovalReachesTheListOpenedAgain() async throws {
        for isBack in [true, false] {
            try await twoPeople { first, second in
                AniListLibrary.shared.put(seen(5))
                let old = AniListLibrary.shared
                var isSwitched = false
                answer { _, _ in
                    if !isSwitched {
                        isSwitched = true
                        self.turn(to: second, 2)
                        AniListLibrary.shared.put(self.seen(3))
                        if isBack { self.turn(to: first, 1) }
                    }
                    return (200, ["data": ["DeleteMediaListEntry": ["deleted": true]]])
                }
                let isRemoved = await old.remove(seen(5))
                XCTAssertTrue(isRemoved)
                if isBack { XCTAssertFalse(AniListLibrary.shared === old) }
                turn(to: second, 2)
                XCTAssertEqual(AniListLibrary.shared.entry(601, .anime)?.progress, 3, "the second person's own")
                turn(to: first, 1)
                XCTAssertNil(AniListLibrary.shared.entry(601, .anime))
            }
        }
    }
    func testARemovalLeavesTheOpenList() async throws {
        try await twoPeople { first, second in
            AniListLibrary.shared.put(seen(5))
            let old = AniListLibrary.shared
            var isSwitched = false
            answer { _, _ in
                if !isSwitched { isSwitched = true; self.turn(to: second, 2); self.turn(to: first, 1) }
                return (200, ["data": ["DeleteMediaListEntry": ["deleted": true]]])
            }
            let isRemoved = await old.remove(seen(5))
            XCTAssertTrue(isRemoved)
            XCTAssertFalse(AniListLibrary.shared === old)
            XCTAssertNil(AniListLibrary.shared.entry(601, .anime), "still shown")
        }
    }

    // MARK: Simkl

    private func signInToSimkl(_ name: String) {
        SimklStore.shared.adoptShared(.object(["accessToken": .string("test-simkl-" + name), "username": .string(name)]))
    }

    func testAnotherSimklAccountIsReadFromTheStart() async {
        answer { url, _ in url.path == "/sync/activities" ? (200, ["all": "2026-12-20T10:00:00Z"]) : (200, [:] as Body) }
        func lists() -> [String] { asked.map(\.path).filter { $0.contains("all-items") } }
        signInToSimkl("first")
        await SimklStore.shared.sync()
        XCTAssertEqual(lists().count, 1)
        await SimklStore.shared.sync()
        XCTAssertEqual(lists().count, 1, "nothing new there")
        // Signed in by the sync from another device, without signing out here.
        signInToSimkl("second")
        await SimklStore.shared.syncIfStale()
        XCTAssertEqual(lists().count, 2)
        XCTAssertFalse(lists().last?.contains("date_from") ?? true)
        await SimklStore.shared.sync()
        XCTAssertEqual(lists().count, 2)
    }

    // MARK: Trakt's shelves

    private func signInToTrakt() {
        TraktStore.shared.adoptShared(.object(["accessToken": .string("test-trakt"), "refreshToken": .string("test-again"), "username": .string("me"),
                                               "createdAt": .number(Date().timeIntervalSince1970), "expiresIn": .number(9e5)]))
    }

    /// The page shows an error for what throws, and "nothing here" for an empty list.
    func testTraktThatCannotBeReachedIsNotAnEmptyShelf() async throws {
        signInToTrakt()
        answer { _, _ in (404, [:] as Body) }
        do { _ = try await TraktStore.shared.askUpNext(); XCTFail("looked empty") } catch {}
        if TraktStore.shared.recommendations.isEmpty {
            do { _ = try await TraktStore.shared.askRecommendations(); XCTFail("looked empty") } catch {}
        }
        let show: Body = ["show": ["title": "Test show", "ids": ["trakt": 5, "imdb": "tt9900004"]], "last_watched_at": "2026-12-20T10:00:00.000Z"]
        answer { url, _ in url.path.hasSuffix("/progress/watched") ? (404, [:] as Body) : (200, url.path.contains("hidden") ? [] : [show]) }
        do { _ = try await TraktStore.shared.askUpNext(); XCTFail("looked empty") } catch {}
        // Really nothing left.
        answer { url, _ in url.path.hasSuffix("/progress/watched") ? (200, ["aired": 3, "completed": 3] as Body) : (200, url.path.contains("hidden") ? [] : [show]) }
        let none = try await TraktStore.shared.askUpNext()
        XCTAssertTrue(none.isEmpty)
        answer { url, _ in url.path.hasSuffix("/progress/watched") ? (200, ["aired": 3, "completed": 2, "next_episode": ["season": 1, "number": 3]] as Body)
            : (200, url.path.contains("hidden") ? [] : [show]) }
        let next = try await TraktStore.shared.askUpNext()
        XCTAssertEqual(next.map(\.episode), [3])
    }

    // MARK: A long MyAnimeList shelf

    func testAShelfHasEverythingOnIt() async throws {
        MALStore.shared.adoptShared(.object(["accessToken": .string("test-mal"), "refreshToken": .string("test-again"), "userName": .string("me"),
                                             "expiresAt": .number((Date().timeIntervalSince1970 + 9e5) * 1000)]))
        answer { url, _ in
            let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            func number(_ name: String) -> Int { query.first { $0.name == name }?.value.flatMap(Int.init) ?? 0 }
            let from = number("offset"), to = min(2300, from + number("limit"))
            let data = (from..<max(from, to)).map { ["node": ["id": $0 + 1, "title": "Test \($0)"] as Body] as Body }
            return (200, ["data": data, "paging": to < 2300 ? ["next": "https://api.myanimelist.net/more"] : [:]] as Body)
        }
        let shelf = try await MALStore.shared.list("completed")
        XCTAssertEqual(shelf.count, 2300)
        XCTAssertEqual(Set(shelf.map(\.id)).count, 2300)
    }
}
