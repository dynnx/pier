import XCTest

/// A title's own page, opened by a child (BUG 581).
@MainActor
final class KidsTitleTests: XCTestCase {
    private func film(_ id: String) -> MetaItem { MetaItem(id: id, type: "movie", name: id) }
    override func setUp() async throws {
        ProfileStore.shared.generation += 1
        ProfileStore.shared.active = Profile(kid: KidSettings(age: 7)); ProfileStore.shared.hasGrownUpPin = true
        for (id, rating) in [301: "PG", 302: "NR", 303: "R"] {
            TMDB.answers["/movie/\(id)/release_dates"] = ["results": [["iso_3166_1": "US", "release_dates": [["certification": rating]]]]]
        }
        TMDB.answers["/find/tt302"] = ["movie_results": [["id": 302]]]
    }
    override func tearDown() async throws {
        TMDB.answers = [:]; TMDB.asked = {}; TMDB.key = "key"; ProfileStore.shared.active = Profile(); ProfileStore.shared.hasGrownUpPin = false
    }

    func testAPageOpensForAKnownRatingThatFits() async {
        for (id, expected) in ["tmdb:301": KidsGate.Answer.fits, "tmdb:movie:301": .fits, "tmdb:302": .asks, "tt302": .asks, "tmdb:303": .tooOld, "kitsu:1": .asks, "tmdb:399": .failed] {
            let answer = await KidsGate.answer(for: film(id))
            XCTAssertEqual(answer, expected, id)
        }
        TMDB.answers["/movie/399/release_dates"] = TMDB.answers["/movie/301/release_dates"]
        var answer = await KidsGate.answer(for: film("tmdb:399"))
        XCTAssertEqual(answer, .fits, "a failure isn't kept")
        ProfileStore.shared.hasGrownUpPin = false
        answer = await KidsGate.answer(for: film("tmdb:302"))
        XCTAssertEqual(answer, .asks, "shut without a PIN too")
        let show = MetaItem(id: "tmdb:304", type: "series", name: "304")
        TMDB.answers["/tv/304/content_ratings"] = ["results": [[String: Any]]()]; TMDB.answers["/tv/304"] = ["genres": [["id": 10762]]]
        answer = await KidsGate.answer(for: show)
        XCTAssertEqual(answer, .asks, "in the rows by its genre, but its page asks")
        TMDB.key = ""
        answer = await KidsGate.answer(for: film("tmdb:301"))
        XCTAssertEqual(answer, .asks, "nothing can be known")
        ProfileStore.shared.active = Profile()
        answer = await KidsGate.answer(for: film("tmdb:303"))
        XCTAssertEqual(answer, .fits, "a grown-up")
    }

    /// The PIN decides about a title nobody knows, not about one that is known to be too old.
    func testEachReasonHasItsOwnWords() {
        XCTAssertEqual(KidsGate.why(.asks, hasPin: true), "Pier doesn't know this title's age rating. Ask a grown-up to enter the parent PIN.")
        XCTAssertEqual(KidsGate.why(.asks, hasPin: false), "Pier doesn't know this title's age rating. Ask a grown-up to switch profiles.")
        for hasPin in [true, false] {
            XCTAssertEqual(KidsGate.why(.tooOld, hasPin: hasPin), "This one is for older viewers. Ask a grown-up to switch profiles.")
        }
    }

    /// Their own lists leave out what is known to be too old, and keep what can't be known or looked up.
    func testTheirOwnListsLeaveOutWhatIsTooOld() async {
        let list = ["tmdb:301", "tmdb:302", "tmdb:303", "tmdb:399"].map(film)
        var shown = await KidsGate.shown(list)
        XCTAssertEqual(shown, ["tmdb:301", "tmdb:302", "tmdb:399"])
        TMDB.key = ""
        shown = await KidsGate.shown(list)
        XCTAssertEqual(shown.count, 4, "without a key nothing is known")
        TMDB.key = "key"; ProfileStore.shared.active = Profile()
        shown = await KidsGate.shown(list)
        XCTAssertEqual(shown.count, 4, "a grown-up")
    }

    /// Each step of the age: a child's lists, search, a link or a title's page, and playing (which asks `answer` too) say the same.
    func testEveryWayInGoesByTheSameLimit() async {
        let rated = [311: "G", 312: "PG", 313: "PG-13", 314: "R"]
        for (id, rating) in rated { TMDB.answers["/movie/\(id)/release_dates"] = ["results": [["iso_3166_1": "US", "release_dates": [["certification": rating]]]]] }
        TMDB.answers["/search/multi"] = ["results": rated.keys.map { ["id": $0, "genre_ids": [10751], "media_type": "movie"] as [String: Any] }]
        for age in KidsGate.ages {
            ProfileStore.shared.active = Profile(kid: KidSettings(age: age))
            let fits = Set((age < 7 ? [311] : [311, 312]).map { "tmdb:\($0)" })
            let shown = await KidsGate.shown(rated.keys.map { film("tmdb:\($0)") })
            XCTAssertEqual(shown, fits, "lists, \(age)+")
            let found = await KidsGate.search("a").map(\.id)
            XCTAssertEqual(Set(found), fits, "search, \(age)+")
            for id in rated.keys {
                let answer = await KidsGate.answer(for: film("tmdb:\(id)"))
                XCTAssertEqual(answer, fits.contains("tmdb:\(id)") ? .fits : .tooOld, "\(id), \(age)+")
            }
        }
    }

    /// Without a connection the rating of a saved film is the one that was known, held to today's age.
    func testASavedFilmGoesByTheSameLimitWithoutAConnection() async {
        let fits = film("tmdb:301"), unknown = film("tmdb:302")
        await KidsGate.noteRatings(ofSaved: [fits, unknown])
        defer { ProfileSpace.current.defaults.removeObject(forKey: "kids.saved.ratings") }
        TMDB.answers = [:]
        XCTAssertFalse(KidsGate.isTooOld(saved: fits)); XCTAssertFalse(KidsGate.isTooOld(saved: unknown))
        ProfileStore.shared.active = Profile(kid: KidSettings(age: 5))
        XCTAssertTrue(KidsGate.isTooOld(saved: fits), "PG, and the age was lowered"); XCTAssertFalse(KidsGate.isTooOld(saved: unknown))
        ProfileStore.shared.active = Profile()
        XCTAssertFalse(KidsGate.isTooOld(saved: fits), "a grown-up")
    }

    /// The age on the kids page is a grown-up's choice, whether one has a PIN or not.
    func testAChildCannotRaiseTheirOwnAge() {
        for hasPin in [true, false] {
            ProfileStore.shared.hasGrownUpPin = hasPin
            ProfileStore.shared.active = Profile(kid: KidSettings(age: 5))
            XCTAssertEqual(KidsGate.agesToPick, [3, 5])
            KidsGate.setAge(12)
            XCTAssertEqual(KidsGate.age, 5)
            XCTAssertEqual([nil, 3, 5, 12].map { KidsGate.shownAge(picked: $0) }, [5, 3, 5, 5], "a filter up to their own age")
            KidsGate.setAge(3)
            XCTAssertEqual(ProfileStore.shared.active.kid?.age, 5, "and it isn't saved")
        }
        ProfileStore.shared.active = Profile()
        XCTAssertEqual(KidsGate.agesToPick, KidsGate.ages, "a grown-up looks at any of them")
    }

    func testTheSettingsWarnOnlyWhenNothingCanBeOpened() {
        XCTAssertEqual(KidsGate.settingsNote(hasPin: false, hasKey: false), "Without a parent PIN or a TMDB key, movies and shows can't be opened in this profile.")
        for (pin, key) in [(true, false), (false, true), (true, true)] { XCTAssertNil(KidsGate.settingsNote(hasPin: pin, hasKey: key)) }
    }

    /// After the PIN it stays open, also under the other id it goes by once it was opened, and nothing else does.
    /// Another person, or the same child coming back, starts afresh, and nothing of it is saved for the next start.
    func testAGrownUpOpensOneTitleForNow() async {
        let saved = { NSDictionary(dictionary: ProfileSpace.current.defaults.dictionaryRepresentation()) }
        let before = saved()
        await KidsGate.approve(film("tmdb:302"))
        for (id, expected) in ["tmdb:302": KidsGate.Answer.fits, "tt302": .fits, "tmdb:303": .tooOld] {
            let answer = await KidsGate.answer(for: film(id))
            XCTAssertEqual(answer, expected, id)
        }
        XCTAssertEqual(saved(), before, "nothing is saved")
        ProfileStore.shared.generation += 1; ProfileSpace.current = ProfileSpace(id: "test-other-child")
        defer { ProfileSpace.current = ProfileSpace(id: "test-parent") }
        var answer = await KidsGate.answer(for: film("tmdb:302"))
        XCTAssertEqual(answer, .asks, "another child")
        ProfileStore.shared.generation += 1; ProfileSpace.current = ProfileSpace(id: "test-parent")
        answer = await KidsGate.answer(for: film("tmdb:302"))
        XCTAssertEqual(answer, .asks, "the same child, back again")
    }

    /// The PIN is for one viewing: closed means asked again, also by its other id. Another source, a restart of the same video and one
    /// that broke down are none (BUG 710).
    func testAPinIsForOneViewing() async throws {
        let player = PlayerPresenter.shared, film = film("tmdb:302")
        defer { player.current = nil; player.lastFailed = false }
        func settle() async { for _ in 0..<20 { await Task.yield() }; try? await Task.sleep(for: .milliseconds(30)) }
        func look(_ id: String = "tmdb:302") async -> KidsGate.Answer { await settle(); return await KidsGate.answer(for: self.film(id)) }
        func request(_ source: String) -> PlaybackRequest {
            PlaybackRequest(url: URL(string: "https://example.com/\(source).mp4")!, title: "Film", media: MediaRef(metaId: "tmdb:302", type: "movie", videoId: "tmdb:302", name: "Film"))
        }
        await KidsGate.approve(film)
        var answer = await look()
        XCTAssertEqual(answer, .fits, "nothing was watched yet")
        player.current = request("one")
        answer = await look()
        XCTAssertEqual(answer, .fits)
        player.current = request("two")
        answer = await look()
        XCTAssertEqual(answer, .fits, "another source")
        player.lastFailed = true; player.current = nil
        answer = await look()
        XCTAssertEqual(answer, .fits, "it broke down, so another source may be picked")
        player.lastFailed = false; player.current = request("three")
        await settle()
        let ended = KidsViewing.shared.ended
        player.current = nil
        for id in ["tmdb:302", "tt302"] {
            answer = await look(id)
            XCTAssertEqual(answer, .asks, "closed, " + id)
        }
        XCTAssertEqual(KidsViewing.shared.ended, ended + 1, "the open page hears of it")
        await KidsGate.approve(film)
        answer = await look()
        XCTAssertEqual(answer, .fits, "a new PIN, a new viewing")
        let found = await KidsGate.look(at: film)
        XCTAssertTrue(found.byPin)
    }

    /// Another title in the same open player ends it, the show's next episode doesn't (BUG 710).
    func testAPinIsNotForAnotherTitleInTheOpenPlayer() async {
        let player = PlayerPresenter.shared
        defer { player.current = nil; player.lastFailed = false }
        func settle() async { for _ in 0..<20 { await Task.yield() }; try? await Task.sleep(for: .milliseconds(30)) }
        func play(_ id: String, _ type: String = "movie", episode: Int? = nil) async {
            player.current = PlaybackRequest(url: URL(string: "https://example.com/\(id)\(episode ?? 0).mp4")!, title: id,
                                             media: MediaRef(metaId: id, type: type, videoId: "\(id):1:\(episode ?? 0)", name: id, season: episode.map { _ in 1 }, episode: episode))
            await settle()
        }
        let show = MetaItem(id: "tmdb:306", type: "series", name: "Show"), one = film("tmdb:307"), two = film("tmdb:308")
        for m in [show, one, two] { await KidsGate.approve(m) }
        await play("tmdb:306", "series", episode: 1)
        await play("tmdb:306", "series", episode: 2)
        XCTAssertTrue(KidsGate.isOpened(show), "the next episode")
        XCTAssertTrue(KidsGate.isOpened(one), "not used yet")
        await play("tmdb:307")
        XCTAssertFalse(KidsGate.isOpened(show), "a film plays now")
        XCTAssertTrue(KidsGate.isOpened(one), "it was opened itself")
        XCTAssertFalse(KidsGate.isOpened(two))
        await KidsGate.approve(two)
        player.lastFailed = true; player.current = nil
        await settle()
        XCTAssertTrue(KidsGate.isOpened(one), "it broke down")
        player.lastFailed = false
        await play("tmdb:309")
        XCTAssertFalse(KidsGate.isOpened(one), "something else instead")
        await KidsGate.approve(one)
        player.current = PlaybackRequest(url: URL(string: "https://example.com/live.ts")!, title: "Channel", isLive: true)
        await settle()
        XCTAssertFalse(KidsGate.isOpened(one), "a channel")
    }

    /// A download without a known rating asks too, by what the phone itself knows. A PIN counts for that file and that profile (BUG 712).
    func testADownloadWithoutAKnownRatingAsks() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString), before = ProfileSpace.current
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let kim = ProfileSpace(id: "kim-\(UUID().uuidString)"), tom = ProfileSpace(id: "tom-\(UUID().uuidString)")
        ProfileSpace.current = kim
        defer {
            ProfileSpace.current = before
            for child in [kim, tom] { child.defaults.removePersistentDomain(forName: child.suite) }
            try? FileManager.default.removeItem(at: folder)
        }
        func media(_ n: Int) -> MediaRef { MediaRef(metaId: "tmdb:\(n)", type: "movie", videoId: "tmdb:\(n)", name: "\(n)") }
        func look(_ n: Int, _ file: URL) -> KidsGate.Answer { KidsGate.look(atSaved: media(n), file: file) }
        let file = folder.appendingPathComponent("a.mkv"), other = folder.appendingPathComponent("b.mkv"), film = Data("film".utf8)
        for url in [file, other] { try film.write(to: url) }
        // What was kept for each while there was a connection.
        for n in [301, 302, 303] { await KidsGate.noteRating(ofSaved: media(n).title) }
        TMDB.answers = [:]; TMDB.key = ""
        XCTAssertEqual(look(301, file), .fits)
        XCTAssertEqual(look(302, file), .asks, "looked up, and nobody knows")
        XCTAssertEqual(look(399, file), .asks, "never looked up, as before the update")
        XCTAssertEqual(look(303, file), .tooOld)
        SavedYes.add(kim.id, to: file)
        XCTAssertEqual(look(302, file), .fits, "a PIN for this download")
        XCTAssertEqual(look(302, other), .asks, "another file")
        XCTAssertEqual(look(303, file), .tooOld, "no PIN opens that one")
        ProfileSpace.current = tom
        XCTAssertEqual(look(302, file), .asks, "another child")
        SavedYes.add(tom.id, to: file)
        XCTAssertEqual(SavedYes.profiles(of: file), [kim.id, tom.id])
        ProfileSpace.current = kim
        try FileManager.default.moveItem(at: file, to: folder.appendingPathComponent("moved.mkv"))
        XCTAssertEqual(look(302, folder.appendingPathComponent("moved.mkv")), .fits, "the same file")
        try film.write(to: file)
        XCTAssertEqual(look(302, file), .asks, "downloaded again")
        SavedYes.add(kim.id, to: file)
        _ = Data("broken".utf8).withUnsafeBytes { setxattr(file.path, "io.github.dynnx.harbor.opened-for", $0.baseAddress, 6, 0, 0) }
        XCTAssertEqual(look(302, file), .asks, "unreadable")
        XCTAssertEqual(try Data(contentsOf: file), film)
        ProfileStore.shared.active = Profile()
        XCTAssertEqual(look(302, file), .fits, "a grown-up")
    }

    /// The PIN was right, but somebody else was chosen before the rating came.
    func testAPinGivenJustBeforeAChangeOpensNothing() async {
        let film = film("tmdb:305")
        TMDB.answers["/movie/305/release_dates"] = TMDB.answers["/movie/302/release_dates"]
        TMDB.asked = { ProfileStore.shared.generation += 1 }
        await KidsGate.approve(film)
        TMDB.asked = {}
        let answer = await KidsGate.answer(for: film)
        XCTAssertEqual(answer, .asks)
    }
}
