import SwiftUI
import XCTest
@testable import Harbor

final class KidsSavedTests: XCTestCase {
    func testAChildSeesOnlyWhatTheirOwnProfileSaved() throws {
        var item = DownloadItem(id: "a", media: MediaRef(metaId: "tt1", type: "movie", videoId: "tt1", name: "Pier"), sourceURL: "https://example.com/a.mkv")
        XCTAssertFalse(item.isShown(to: "kim", isKid: true), "from before it was noted whose it is")
        item.profile = "default"
        XCTAssertFalse(item.isShown(to: "kim", isKid: true))
        XCTAssertTrue(item.isShown(to: "default", isKid: false))
        item.profile = "kim"
        XCTAssertTrue(item.isShown(to: "kim", isKid: true))
        XCTAssertTrue(item.isShown(to: "default", isKid: false))
        XCTAssertEqual(try JSONDecoder().decode(DownloadItem.self, from: JSONEncoder().encode(item)).profile, "kim")
    }
}

/// Through the store itself.
@MainActor final class KidsSavedStoreTests: DownloadStoreCase {
    private var film: MetaItem { MetaItem(id: "pier-test", type: "movie", name: "The Quiet Pier") }
    /// The child's profile is opened while the debrid service is still asked for the link.
    private func switchWhileAsking() {
        store.ask.link = { stream, _, _ in
            self.me = self.kim
            await Task.yield()
            return (URL(string: stream.url!)!, [:])
        }
    }

    func testAFilmBelongsToWhoAskedForItNotToWhoIsWatchingWhenItStarts() async throws {
        switchWhileAsking()
        let item = try await store.enqueue(meta: film, video: nil, stream: try stream("film"))
        XCTAssertEqual(item.profile, "grown-up")
        XCTAssertFalse(item.isShown(to: "kim", isKid: true))
    }

    func testAnEpisodeOfASeasonToo() async throws {
        switchWhileAsking()
        store.ask.streams = { _, v in try! self.answer(v) }
        store.enqueue(try (1...2).map(video), of: meta, resolution: .p1080)
        try await wait("the first one is started") { self.saved == [1] }
        XCTAssertEqual(store.items.first { $0.media.metaId == meta.id }?.profile, "grown-up")
        XCTAssertTrue(store.preparing.isEmpty, "the child has asked for nothing")
        me = .init(id: "grown-up", isKid: false)
        XCTAssertEqual(store.preparing, ["pier-test:1:2"], "the rest waits for the grown-up")
    }

    /// A child picks a season, and a grown-up's profile is opened before the first episode has its link (BUG 789).
    func testTheRestOfAChildsSeasonStaysTheChilds() async throws {
        me = kim
        store.ask.link = { stream, _, _ in
            self.me = .init(id: "grown-up", isKid: false)
            await Task.yield()
            return (URL(string: stream.url!)!, [:])
        }
        store.ask.streams = { _, v in XCTFail("nothing is looked for by the grown-up's rules"); return try! self.answer(v) }
        try await store.enqueue(meta: meta, video: try video(1), stream: try stream("one"), quality: nil, sizeHint: nil, subtitles: [],
                                others: try (2...3).map(video), resolution: .p1080)
        XCTAssertEqual(saved, [1])
        XCTAssertTrue(store.preparing.isEmpty, "the grown-up has asked for nothing")
        me = kim
        XCTAssertEqual(store.preparing, ["pier-test:1:2", "pier-test:1:3"], "the rest waits for the child")
    }

    /// The grown-up was only there for a moment, while the add-ons were asked: what they were shown isn't for the child.
    func testAListFromBetweenIsAskedForAgain() async throws {
        final class Visit {}
        var visit = Visit(), asked = 0
        me = kim
        store.ask.visit = { visit }
        store.ask.streams = { _, v in
            asked += 1
            if asked == 1 { visit = Visit() }   // the grown-up came, and the child is back
            return try! self.answer(v)
        }
        store.enqueue([try video(1)], of: meta, resolution: .p1080)
        try await wait("it is started") { self.saved == [1] }
        XCTAssertEqual(asked, 2)
    }

    func testAnOlderWaitingListIsNotWorkedThroughForAChild() throws {
        let old = try JSONDecoder().decode(DownloadStore.Planned.self, from: Data(#"{"meta":{"id":"tt1","type":"series","name":"Pier"},"video":{"id":"tt1:1:1"},"resolution":3}"#.utf8))
        XCTAssertNil(old.profile)
        XCTAssertFalse(old.isFor(kim))
        XCTAssertTrue(old.isFor(me))
    }

    func testAChildCanSaveWhatAGrownUpSaved() async throws {
        let first = try await store.enqueue(meta: film, video: nil, stream: try stream("film"))
        store.pause(first.id)
        me = kim
        XCTAssertNil(store.known(metaId: film.id, videoId: first.media.videoId), "it doesn't say Downloaded")
        let same = try await store.enqueue(meta: film, video: nil, stream: try stream("film"))
        XCTAssertEqual(same.id, first.id, "one file for both")
        XCTAssertTrue(same.isShown(to: "kim", isKid: true))
        XCTAssertFalse(same.isShown(to: "tom", isKid: true))
        XCTAssertNotNil(store.known(metaId: film.id, videoId: first.media.videoId))
        store.drop(first.id)
        XCTAssertNil(store.known(metaId: film.id, videoId: first.media.videoId))
        me = .init(id: "grown-up", isKid: false)
        XCTAssertNotNil(store.known(metaId: film.id, videoId: first.media.videoId), "the grown-up keeps it")
    }

    /// A grown-up's PIN for a download is on the file, not in the list that a backup takes along, and goes with it (BUG 712).
    func testAPinForADownloadGoesWithItsFile() async throws {
        me = kim
        let first = try await landed(1), file = try XCTUnwrap(store.fileURL(for: first))
        SavedYes.add("kim", to: file)
        XCTAssertEqual(SavedYes.profiles(of: file), ["kim"])
        XCTAssertFalse(String(decoding: try JSONEncoder().encode(first), as: UTF8.self).contains("opened"))
        store.delete(first.id)
        let again = try await landed(1)
        XCTAssertEqual(SavedYes.profiles(of: try XCTUnwrap(store.fileURL(for: again))), [])
    }

    // MARK: The next episode

    private func next(after item: DownloadItem) async throws -> DownloadItem? {
        let request: PlaybackRequest?
        // The test shows have no list to ask for, so "couldn't load it" and "isn't downloaded" both mean that no file follows.
        do { request = try await store.playbackRequest(for: item).nextEpisode?() } catch is NextEpisodeProblem { request = nil }
        return store.items.first { $0.media.videoId == request?.media?.videoId }
    }

    func testAChildGoesOnWithAShowSomebodyElseSaved() async throws {
        let first = try await landed(1)
        try await landed(2)
        try await landed(3)
        me = kim
        let second = try await next(after: first)
        XCTAssertEqual(second?.media.episode, 2)
        // One of them on the child's own list doesn't end it there.
        _ = try await store.enqueue(meta: meta, video: try video(2), stream: try stream("e2"))
        let third = try await next(after: try XCTUnwrap(second))
        XCTAssertEqual(third?.media.episode, 3)
        let end = try await next(after: try XCTUnwrap(third))
        XCTAssertNil(end)
        store.ask.canFetch = { false }
        let offline = try await next(after: first)
        XCTAssertEqual(offline?.media.episode, 2, "the connection went while it played")
    }

    func testTheNextEpisodeIsNeverAnotherShowOrOneTheChildDoesNotHaveOffline() async throws {
        let other = MetaItem(id: "pier-test-other", type: "series", name: "Not for children")
        try await landed(3, of: other)
        try await landed(2)
        me = kim
        let own = try await landed(1)
        store.ask.canFetch = { false }
        let offline = try await next(after: own)
        XCTAssertNil(offline, "without a connection only the child's own list")
        store.ask.canFetch = { true }
        let second = try await next(after: own)
        XCTAssertEqual(second?.media.episode, 2)
        let after = try await next(after: try XCTUnwrap(second))
        XCTAssertNil(after, "the other show's third episode stays away")
    }

    // MARK: Another file for one that stopped

    func testAnotherFileStaysOnTheChildrensLists() async throws {
        let tom = DownloadStore.Person(id: "tom", isKid: true), adult = me
        me = kim
        let old = try await store.enqueue(meta: film, video: nil, stream: try stream("film"))
        store.pause(old.id)
        me = tom
        _ = try await store.enqueue(meta: film, video: nil, stream: try stream("film"))
        store.fail(old.id, "The link expired.")
        me = adult
        let new = try await store.enqueue(meta: film, video: nil, stream: try stream("other"))
        XCTAssertNotEqual(new.id, old.id)
        XCTAssertEqual(new.profile, "kim")
        XCTAssertEqual(new.sharedWith, ["tom"])
        XCTAssertEqual(store.items.count { $0.media.metaId == film.id }, 1)
    }

    func testAChildWhoPicksAnotherFileDoesNotTakeItAway() async throws {
        let old = try await store.enqueue(meta: film, video: nil, stream: try stream("film"))
        store.fail(old.id, "The link expired.")
        me = kim
        let new = try await store.enqueue(meta: film, video: nil, stream: try stream("other"))
        XCTAssertEqual(new.profile, "grown-up")
        XCTAssertTrue(new.isShown(to: "kim", isKid: true))
        store.drop(new.id)
        XCTAssertNotNil(store.items.first { $0.id == new.id }, "the grown-up keeps it")
    }

    // MARK: Two waiting lists

    func testAChildsWaitingListIsTheirOwn() async throws {
        let adult = me
        var isOnline = false, asked: [Int] = []
        store.ask.canFetch = { isOnline }
        store.ask.streams = { _, v in asked.append(v.episode!); return try! self.answer(v) }
        store.enqueue(try (1...3).map(video), of: meta, resolution: .p1080)
        me = kim
        XCTAssertTrue(store.preparing.isEmpty, "nothing is looked for here")
        store.enqueue(try (1...2).map(video), of: meta, resolution: .p1080)
        XCTAssertEqual(store.preparing, ["pier-test:1:1", "pier-test:1:2"], "the child's own request counts")
        store.stopPreparing()
        XCTAssertTrue(store.preparing.isEmpty)
        me = adult
        XCTAssertEqual(store.preparing.count, 3, "the grown-up's list is still there")

        me = kim
        store.enqueue([try video(1)], of: meta, resolution: .p1080)
        try await Task.sleep(for: .milliseconds(50))
        isOnline = true
        store.workThroughPlan()
        try await wait("the child's one is saved") { self.saved == [1] && self.store.preparing.isEmpty }
        let childs = try XCTUnwrap(store.known(metaId: meta.id, videoId: "pier-test:1:1"))
        XCTAssertEqual(childs.profile, "kim")
        store.finished(childs.id, task: -1, fileName: childs.fileName, size: 4)
        me = adult
        try await Task.sleep(for: .milliseconds(50))
        store.workThroughPlan()
        try await wait("then the grown-up's") { self.saved == [1, 2, 3] && self.store.preparing.isEmpty }
        XCTAssertEqual(asked, [1, 2, 3], "the first one was there already")
        XCTAssertNil(store.planProblem)
    }

    func testAnAnswerForTheGrownUpIsNotUsedForTheChildWhoWantsTheSame() async throws {
        let adult = me
        store.ask.canFetch = { false }
        me = kim
        store.enqueue([try video(1)], of: meta, resolution: .p1080)
        me = adult
        store.enqueue([try video(1)], of: meta, resolution: .p1080)
        try await Task.sleep(for: .milliseconds(50))
        store.ask.canFetch = { true }
        var asked = 0
        store.ask.streams = { _, v in asked += 1; self.me = self.kim; return try! self.answer(v) }
        store.workThroughPlan()
        try await wait("the child's one is saved") { self.saved == [1] && self.store.preparing.isEmpty }
        XCTAssertEqual(asked, 2)
        XCTAssertEqual(store.items.first { $0.media.metaId == meta.id }?.profile, "kim")
        me = adult
        XCTAssertEqual(store.preparing.count, 1)
    }

    // MARK: New episodes by themselves

    func testNewEpisodesSomebodyElseSavedAreShared() async throws {
        let first = try await landed(1)
        XCTAssertNotNil(store.known(toAutomatic: first.media.videoId, of: meta.id))
        XCTAssertFalse(store.shareSaved(metaId: meta.id, videoId: first.media.videoId))
        me = kim
        XCTAssertNil(store.known(toAutomatic: first.media.videoId, of: meta.id), "so it is due")
        XCTAssertTrue(store.shareSaved(metaId: meta.id, videoId: first.media.videoId))
        XCTAssertEqual(store.known(toAutomatic: first.media.videoId, of: meta.id)?.id, first.id)
        XCTAssertFalse(store.shareSaved(metaId: meta.id, videoId: "pier-test:1:2"))
        me = .init(id: "grown-up", isKid: false)
        let second = try await store.enqueue(meta: meta, video: try video(2), stream: try stream("e2"))
        store.fail(second.id, "The link expired.")
        me = kim
        XCTAssertNotNil(store.known(toAutomatic: second.media.videoId, of: meta.id), "one that stopped is still seen")
    }
}

/// A child's started titles on the kids page (BUG 609), measured on the page itself.
@MainActor final class KidsStartedRowTests: XCTestCase {
    private var store: ProfileStore { .shared }
    private var before = "", key = "", kid = "", root: UIViewController?
    private var window: UIWindow { UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow ?? ($0 as? UIWindowScene)?.windows.first }.first! }

    override func setUp() async throws {
        try XCTSkipIf(store.hasGrownUpPin, "someone set one on this device")
        (before, key, root) = (store.activeID, AppSettings.shared.tmdbKey, window.rootViewController)
        AppSettings.shared.tmdbKey = "k"
        kid = store.add(Profile(id: "", name: "Kim", kid: KidSettings())).id
        store.switchTo(kid, parent: true); store.isPicking = false
        AppSettings.shared.tmdbKey = "k"
        TMDB.pretend = { path in
            guard path.hasSuffix("release_dates"), let n = Int(path.split(separator: "/").dropFirst().first ?? "") else { return ["results": [[String: Any]]()] }
            return ["results": [["iso_3166_1": "US", "release_dates": [["certification": [8101: "G", 8102: "R", 8103: "R"][n] ?? ""]]]]]
        }
    }
    override func tearDown() async throws {
        guard !before.isEmpty else { return }
        window.rootViewController = root; TMDB.pretend = nil
        store.switchTo(before, parent: true); store.delete(kid); store.isPicking = false
        AppSettings.shared.tmdbKey = key; before = ""
    }
    private func start(_ n: Int) {
        var e = LibraryEntry(id: "tmdb:\(n)", type: "movie", name: "Made up \(n)")
        e.progress = WatchProgress(videoId: e.id, position: 600, duration: 6000, updatedAt: Date()); e.lastWatched = Date()
        LibraryStore.shared.restore([e])
    }
    /// How high the page is, and how wide the widest row on it.
    private func size(_ page: some View) async -> (height: CGFloat, width: CGFloat) {
        window.rootViewController = UIHostingController(rootView: NavigationStack { page }.environment(AppRouter()))
        try? await Task.sleep(for: .seconds(3))
        func scrolls(_ v: UIView) -> [UIScrollView] { ((v as? UIScrollView).map { [$0] } ?? []) + v.subviews.flatMap(scrolls) }
        let all = scrolls(window).map(\.contentSize)
        return (all.filter { $0.width <= window.bounds.width + 1 }.map(\.height).max() ?? 0, all.map(\.width).max() ?? 0)
    }

    /// What the page of a world has to say: a failure with "Try again", or that it is empty (BUG 942).
    func testAWorldThatDidNotLoadIsNotAnEmptyOne() async throws {
        let answers = TMDB.pretend, pages = GridPages<MetaItem>()
        for id in ["frozen", "pokemon", "lego"] {
            let world = try XCTUnwrap(KidsCatalog.franchises.first { $0.id == id })
            let loader: GridPages<MetaItem>.Loader = { $0 == 0 ? try await KidsCatalog.items(of: world) : [] }
            TMDB.pretend = { _ in throw URLError(.notConnectedToInternet) }
            await pages.reload(id, loader)
            XCTAssertNotNil(pages.error, id)
            // Try again.
            TMDB.pretend = answers
            await pages.reload(id, loader)
            XCTAssertNil(pages.error, id); XCTAssertEqual(pages.loadedKey, id); XCTAssertEqual(pages.items.count, 0, id)
        }
    }

    func testStartedTitlesShowAndThoseTooOldStayOut() async {
        let empty = await size(KidsView())
        start(8102)
        XCTAssertEqual(ContinueItem.current().count, 1)
        let hidden = await size(KidsView())
        XCTAssertEqual(hidden.height, empty.height, accuracy: 1, "only one that is too old: no row and no gap")
        start(8101)
        let one = await size(KidsView())
        XCTAssertGreaterThan(one.height, empty.height + 80, "the row is there")
        start(8103)
        XCTAssertEqual(ContinueItem.current().count, 3)
        let still = await size(KidsView())
        XCTAssertEqual(still.height, one.height, accuracy: 1)
        XCTAssertEqual(still.width, one.width, accuracy: 1, "the others aren't in it")
    }
}

/// Without a stream add-on (BUG 648).
@MainActor final class ChildSourceNoteTests: XCTestCase {
    func testOnlyAChildIsSentToAGrownUp() throws {
        let store = ProfileStore.shared, before = store.activeID
        let kid = store.add(Profile(id: "", name: "Kim", kid: KidSettings())), mum = store.add(Profile(id: "", name: "Mum"))
        defer {
            store.switchTo(before, parent: true)
            for p in [kid, mum] { store.delete(p.id) }
        }
        store.switchTo(mum.id, parent: true)
        XCTAssertNil(KidsGate.sourceNote, "the button to the add-ons")
        store.switchTo(kid.id, parent: true)
        XCTAssertEqual(KidsGate.sourceNote, "Ask a grown-up to add a source.")
    }

    /// A torrent nothing here can play names Settings, which are locked for a child (BUG 664).
    func testOnlyAChildGetsNoButtonToSettings() throws {
        let store = ProfileStore.shared, before = store.activeID, d = UserDefaults.standard
        let kept = [TorrentEngine.onKey, TorrentEngine.neverWithoutDebridKey, TorrentEngine.yesKey].map { ($0, d.object(forKey: $0)) }
        let kid = store.add(Profile(id: "", name: "Kim", kid: KidSettings())), mum = store.add(Profile(id: "", name: "Mum"))
        defer {
            store.switchTo(before, parent: true)
            for p in [kid, mum] { store.delete(p.id) }
            for (key, value) in kept { d.set(value, forKey: key) }
        }
        TorrentEngine.reset()
        TorrentEngine.turn(on: false)
        store.switchTo(mum.id, parent: true)
        // What the picker gets when torrents are off (BUG 783).
        XCTAssertTrue(StreamPickerView.offersSettings(for: PlaybackBuilder.noWayForTorrents))
        XCTAssertFalse(StreamPickerView.offersSettings(for: URLError(.notConnectedToInternet)))
        XCTAssertFalse(StreamPickerView.offersSettings(for: StreamResolveError.unplayable))
        XCTAssertFalse(PlaybackBuilder.noWayForTorrents.localizedDescription.contains("grown-up"))
        store.switchTo(kid.id, parent: true)
        XCTAssertFalse(StreamPickerView.offersSettings(for: PlaybackBuilder.noWayForTorrents))
        XCTAssertFalse(StreamPickerView.offersSettings(for: StreamResolveError.needsStreamingServer))
        XCTAssertEqual(PlaybackBuilder.noWayForTorrents.localizedDescription, "This one can't be played here. Pick another stream or ask a grown-up.")
    }
}

/// Audio and subtitle tracks: a child reads the language and the kind, never what the file or an addon wrote (BUG 804).
@MainActor final class ChildTrackNameTests: XCTestCase {
    private let site = "[made-up-site.example] GROUP"
    private func track(_ id: Int64, _ type: String, _ lang: String?, _ title: String?, channels: Int64? = nil, forced: Bool = false) throws -> PlayerTrack {
        var node: [String: Any] = ["id": id, "type": type, "forced": forced, "codec": "subrip"]
        node["lang"] = lang; node["title"] = title; node["demux-channel-count"] = channels
        return try XCTUnwrap(PlayerTrack(node: node))
    }
    private func check(_ words: [String], file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(Set(words).count, words.count, "each can be told from the others", file: file, line: line)
        for text in words { for part in ["made-up", "group", "example"] { XCTAssertFalse(text.lowercased().contains(part), text, file: file, line: line) } }
    }

    /// The same examples in both apps (ChildTrackNameTests on the iPhone, ChildChangeTVTests on the Apple TV).
    private static let untagged: [(lang: String?, title: String?, shown: String)] = [
        (nil, "Japanese - 5.1", "Japanese"), (nil, "English", "English"), (nil, "[made-up-site.example] FRENCH", "French"), (nil, "[Hindi] Dubbed", "Hindi"),
        ("und", "Commentary_Spanish", "Spanish"), ("made-up-site.example", "German SDH", "German"), (nil, "Brazilian Portuguese (640 kbps)", "Portuguese"),
        (nil, "English for the hard of hearing", "English"), (nil, "English (Forced)", "English"), (nil, "Deutsch", "German"), (nil, "日本語 5.1", "Japanese"),
        (nil, "Filipino", "Filipino"), ("eng", "Japanese", "English"),
        // The name of the film or of the release, and more than one language, say nothing for sure (BUG 810).
        (nil, "The.Italian.Job.2003.1080p.BluRay", "Unknown"), (nil, "The English Patient", "Unknown"), (nil, "Finnish Line", "Unknown"),
        (nil, "[made-up-site.example] The Italian Job", "Unknown"), (nil, "English 1080p", "Unknown"), (nil, "French GROUP", "Unknown"),
        (nil, "Italian 2003", "Unknown"), (nil, "The English", "Unknown"), (nil, "Dubbed: Hindi, English", "Unknown"), (nil, "[english-subs.example] 5.1", "Unknown"),
        (nil, "Polished", "Unknown"), (nil, "[made-up-site.example] GROUP", "Unknown"), (nil, nil, "Unknown"),
    ]
    func testALanguageOnlyTheTitleNames() throws {
        for (n, example) in Self.untagged.enumerated() {
            for kind in ["audio", "sub"] {
                XCTAssertEqual(PlayerTrack.rows([try track(1, kind, example.lang, example.title)], forChild: true).first?.title, example.shown, "\(kind) \(n)")
            }
            let found = SubtitleTrack(id: "a", url: "https://made-up-site.example/a.srt", lang: example.lang ?? "und", label: example.title)
            XCTAssertEqual(SubtitleTrack.rows([found], name: "", forChild: true).first?.title, example.shown, "add-on \(n)")
        }
        let onTheTV = ["[made-up-site.example] English · Forced · SRT", "The Italian Job · Stereo · Dolby Digital+", "Italian · The.Italian.Job.2003 · 5.1 · AAC"]
        XCTAssertEqual(ChildTrackNames.remote(onTheTV.map { TVRemoteTrack(id: $0, label: $0, selected: false) }).map(\.label), ["English · Forced", "Unknown · Stereo", "Italian · 5.1"])
    }

    func testTheTracksInTheFile() throws {
        let audio = try [track(1, "audio", "eng", site, channels: 6), track(2, "audio", "eng", "Commentary by " + site, channels: 2),
                         track(3, "audio", nil, site), track(4, "audio", "made-up-site.example", site)]
        let sound = PlayerTrack.rows(audio, forChild: true)
        XCTAssertEqual(sound.map(\.title), ["English", "English 2", "Unknown", "Unknown 2"])
        XCTAssertEqual(sound.map(\.detail), ["5.1", "Commentary · Stereo", "", ""])
        check(sound.map { $0.title + $0.detail })
        let subtitles = try [track(1, "sub", "eng", site, forced: true), track(2, "sub", "eng", "English SDH " + site), track(3, "sub", "fre", "Forced " + site)]
        let text = PlayerTrack.rows(subtitles, forChild: true)
        XCTAssertEqual(text.map(\.title), ["English", "English 2", "French"])
        XCTAssertEqual(text.map(\.detail), ["Forced", "For the hard of hearing", "Forced"])
        check(text.map { $0.title + $0.detail })
        XCTAssertEqual(PlayerTrack.rows(audio, forChild: false).first?.title, site, "a grown-up sees all of it")
        XCTAssertEqual(PlayerTrack.rows(subtitles, forChild: false).first?.detail, "English · SRT · Forced")
    }

    func testTheSubtitlesOfAddons() {
        let found = [SubtitleTrack(id: "a", url: "https://made-up-site.example/a.srt", lang: "eng", label: site),
                     SubtitleTrack(id: "b", url: "https://made-up-site.example/b.srt", lang: "English", label: site + " SDH"),
                     SubtitleTrack(id: "c", url: "https://made-up-site.example/c.srt", lang: "eng")]
        let child = SubtitleTrack.rows(found, name: "English", forChild: true)
        XCTAssertEqual(child.map(\.title), ["English", "English 2", "English 3"])
        XCTAssertEqual(child.map { $0.detail ?? "" }, ["", "For the hard of hearing", ""])
        let adult = SubtitleTrack.rows(found, name: "English", forChild: false)
        XCTAssertEqual(adult.map(\.title), [site, site + " SDH", "English 3"])
        XCTAssertEqual(adult.first?.detail, "made-up-site.example")
    }

    /// A child's phone as the remote of a grown-up's Apple TV.
    func testTheTracksOfTheTV() {
        let labels = ["English · \(site) · 5.1 · AAC", "English · Commentary \(site) · Stereo", site, "Spanish (Latin America) · \(site) · Forced", "English 2 · Forced"]
        let shown = ChildTrackNames.remote(labels.enumerated().map { TVRemoteTrack(id: "\($0)", label: $1, selected: $0 == 1) })
        XCTAssertEqual(shown.map(\.label), ["English · 5.1", "English 2 · Commentary · Stereo", "Unknown", "Spanish · Forced", "English 3 · Forced"])
        XCTAssertEqual(shown.map(\.id), ["0", "1", "2", "3", "4"])
        XCTAssertEqual(shown.first(where: \.selected)?.id, "1")
        check(shown.map(\.label))
    }
}

/// Sources exist, but nothing starts (BUG 747).
@MainActor final class ChildNothingStartsTests: XCTestCase {
    private let line = "This can't be played right now. Ask a grown-up."

    /// Whatever debrid said, a child reads one sentence and is never offered the way that shows the home's address.
    func testTheDebridCardOfAChild() {
        for kind in [DebridStop.Kind.offline, .noInternet, .signIn, .missing, .failed] {
            let stop = DebridStop(kind: kind, detail: "Real-Debrid: The key was refused.", canGoWithout: true)
            for isBack in [false, true] {
                let child = stop.card(isChild: true, isBack: isBack, hasPlace: true)
                XCTAssertEqual(child.title + ". " + child.text, "This can't be played right now. Ask a grown-up.")
                XCTAssertEqual(child.ways, kind == .missing ? [.close] : [.again, .close])
            }
            let adult = stop.card(isChild: false, isBack: false, hasPlace: false)
            XCTAssertEqual(adult.title, stop.title); XCTAssertEqual(adult.text, stop.text(inVideo: false))
            XCTAssertEqual(adult.ways, kind == .missing ? [.other, .without] : [.again, .other, .without])
        }
        let back = DebridStop(kind: .offline, canGoWithout: true).card(isChild: false, isBack: true, hasPlace: true, hasOthers: false)
        XCTAssertEqual(back.title, "Debrid is back"); XCTAssertEqual(back.text, "Your place is saved."); XCTAssertEqual(back.ways, [.again])
    }

    func testAChildNeverGoesAroundDebrid() {
        for (server, own) in [(true, true), (true, false), (false, true)] {
            XCTAssertEqual(PlaybackBuilder.way(debrid: true, server: server, own: own, withoutDebrid: true, onlyDebrid: false, isChild: true), .debrid)
            XCTAssertNotEqual(PlaybackBuilder.way(debrid: true, server: server, own: own, withoutDebrid: true, onlyDebrid: false), .debrid, "a grown-up's yes")
            XCTAssertEqual(PlaybackBuilder.way(debrid: false, server: server, own: own, withoutDebrid: false, onlyDebrid: false, isChild: true), server ? .server : .own, "what the settings allow stays")
        }
    }

    func testAChildReadsNoReason() throws {
        let store = ProfileStore.shared, before = store.activeID
        let kid = store.add(Profile(id: "", name: "Kim", kid: KidSettings())), mum = store.add(Profile(id: "", name: "Mum"))
        defer {
            store.switchTo(before, parent: true)
            for p in [kid, mum] { store.delete(p.id) }
        }
        let refused = HTTPError.status(403)
        store.switchTo(mum.id, parent: true)
        XCTAssertEqual(StreamPickerView.problemWords("The best source didn't open."), "The best source didn't open.")
        XCTAssertEqual(StreamPickerView.alertWords(for: refused), refused.plainWords)
        XCTAssertTrue(PlayerErrorView.words(for: "404") == ("Can't play this", "404"))
        XCTAssertEqual(NothingStarts.words(for: MediaServerError.missingToken), MediaServerError.missingToken.plainWords)
        XCTAssertEqual(NothingStarts.title(over: "404", usual: "Can't play this"), "Can't play this")
        store.switchTo(kid.id, parent: true)
        XCTAssertEqual(StreamPickerView.problemWords("Real-Debrid: The key was refused."), line)
        XCTAssertNil(StreamPickerView.problemWords(nil), "the empty list says so itself")
        XCTAssertEqual(StreamPickerView.alertWords(for: refused), "Ask a grown-up.")
        XCTAssertEqual(StreamPickerView.alertWords(for: StreamResolveError.askAGrownUp), StreamResolveError.askAGrownUp.localizedDescription)
        // A copy on a home server.
        let server = NothingStarts.words(for: MediaServerError.missingToken)
        XCTAssertEqual(NothingStarts.title(over: server, usual: "Can't play this") + ". " + server, line)
        XCTAssertEqual(NothingStarts.words(for: MediaServerError.notForChildren), MediaServerError.notForChildren.plainWords, "no fault, so it stays")
        let shown = PlayerErrorView.words(for: "404")
        XCTAssertEqual(shown.title + ". " + shown.message, line)
    }
}

/// Why a download failed is a grown-up's (BUG 751).
@MainActor final class ChildDownloadTroubleTests: XCTestCase {
    func testAChildReadsOneSentenceAboutAFailedDownload() {
        let store = ProfileStore.shared, before = store.activeID
        let kid = store.add(Profile(id: "", name: "Kim", kid: KidSettings())), mum = store.add(Profile(id: "", name: "Mum"))
        defer {
            store.switchTo(before, parent: true)
            for p in [kid, mum] { store.delete(p.id) }
        }
        let kept = "Real-Debrid: The key was refused.", said = "This can't be downloaded right now. Ask a grown-up."
        let faults: [Error] = [DownloadError.notDownloadable, DownloadError.noSpace(needed: 2, free: 1), HTTPError.status(403), StreamResolveError.onlyDebrid]
        store.switchTo(kid.id, parent: true)
        XCTAssertEqual(DownloadTrouble.words(kept), said)
        for fault in faults { XCTAssertEqual(DownloadTrouble.words(for: fault), said) }
        XCTAssertEqual(DownloadTrouble.words(for: DownloadError.alreadyThere), DownloadError.alreadyThere.localizedDescription)
        store.switchTo(mum.id, parent: true)
        XCTAssertEqual(DownloadTrouble.words(kept), kept, "a grown-up still reads the reason")
        for fault in faults { XCTAssertEqual(DownloadTrouble.words(for: fault), fault.plainWords) }
    }
}

/// Off forgets the yes to torrents, whoever gave it (BUG 752).
@MainActor final class TorrentYesForgottenTests: XCTestCase {
    func testTheSwitchAndTheResetForgetTheYes() {
        let d = UserDefaults.standard
        let kept = [TorrentEngine.onKey, TorrentEngine.cacheKey, TorrentEngine.wifiOnlyKey, TorrentEngine.neverWithoutDebridKey, TorrentEngine.yesKey].map { ($0, d.object(forKey: $0)) }
        defer { for (key, value) in kept { d.set(value, forKey: key) } }
        TorrentEngine.isAllowed = true
        TorrentEngine.turn(on: true)
        XCTAssertTrue(TorrentEngine.isAllowed && TorrentEngine.isOn)
        TorrentEngine.turn(on: false)
        XCTAssertFalse(TorrentEngine.isAllowed || TorrentEngine.isOn)
        TorrentEngine.turn(on: true)
        XCTAssertFalse(TorrentEngine.isAllowed, "on again asks again")
        TorrentEngine.isAllowed = true
        TorrentEngine.reset()
        XCTAssertFalse(TorrentEngine.isAllowed)
    }

    /// 1.6.0, 1060103 and 1060104 all kept the yes like this, and nobody knows whether a child gave it (BUG 770).
    func testAYesOfAnOlderVersionIsAskedOnceMore() {
        let d = UserDefaults.standard, store = ProfileStore.shared, before = store.activeID
        let kept = [TorrentEngine.onKey, TorrentEngine.noticeKey, TorrentEngine.yesKey].map { ($0, d.object(forKey: $0)) }
        let kid = store.add(Profile(id: "", name: "Kim", kid: KidSettings())), mum = store.add(Profile(id: "", name: "Mum"))
        defer {
            store.switchTo(before, parent: true)
            for p in [kid, mum] { store.delete(p.id) }
            for (key, value) in kept { d.set(value, forKey: key) }
        }
        d.removeObject(forKey: TorrentEngine.yesKey)
        d.set(true, forKey: TorrentEngine.noticeKey)
        store.switchTo(kid.id, parent: true)
        XCTAssertEqual(TorrentEngine.missingYes(), .needsGrownUp)
        store.switchTo(mum.id, parent: true)
        XCTAssertEqual(TorrentEngine.missingYes(), .needsConsent)
        TorrentEngine.agree()
        XCTAssertNil(TorrentEngine.missingYes())
        TorrentEngine.turn(on: false)
        TorrentEngine.turn(on: true)
        XCTAssertEqual(TorrentEngine.missingYes(), .needsConsent)
        XCTAssertTrue(d.bool(forKey: TorrentEngine.noticeKey), "the older version finds its own yes after going back")
    }

    /// Torrents off without the switch of this version (BUG 770).
    func testAStartWithTorrentsOffForgetsTheYes() {
        let d = UserDefaults.standard
        let kept = [TorrentEngine.onKey, TorrentEngine.yesKey].map { ($0, d.object(forKey: $0)) }
        defer { for (key, value) in kept { d.set(value, forKey: key) } }
        TorrentEngine.isAllowed = true
        d.removeObject(forKey: TorrentEngine.onKey)
        TorrentEngine.forgetYesIfOff()
        XCTAssertTrue(TorrentEngine.isAllowed, "never set, or not readable yet, is not off")
        d.set(true, forKey: TorrentEngine.onKey)
        TorrentEngine.forgetYesIfOff()
        XCTAssertTrue(TorrentEngine.isAllowed)
        d.set(false, forKey: TorrentEngine.onKey)
        TorrentEngine.forgetYesIfOff()
        XCTAssertFalse(TorrentEngine.isAllowed)
        TorrentEngine.turn(on: true)
        XCTAssertFalse(TorrentEngine.isAllowed, "on again asks again")
    }
}

/// Only a grown-up answers "Play this torrent?" (BUG 747).
@MainActor final class ChildTorrentYesTests: XCTestCase {
    func testAChildsYesIsNeverKeptAndNeverAskedFor() {
        let store = ProfileStore.shared, before = store.activeID, allowed = TorrentEngine.isAllowed
        let kid = store.add(Profile(id: "", name: "Kim", kid: KidSettings())), mum = store.add(Profile(id: "", name: "Mum"))
        defer {
            store.switchTo(before, parent: true)
            for p in [kid, mum] { store.delete(p.id) }
            TorrentEngine.isAllowed = allowed
        }
        TorrentEngine.isAllowed = false
        store.switchTo(kid.id, parent: true)
        TorrentEngine.agree()
        XCTAssertFalse(TorrentEngine.isAllowed)
        XCTAssertEqual(TorrentEngine.missingYes(), .needsGrownUp)
        XCTAssertEqual(TorrentEngine.Problem.needsGrownUp.localizedDescription, "This can't be played right now. Ask a grown-up.")
        XCTAssertEqual(StreamRow.cannotPlay, "Ask a grown-up.")
        store.switchTo(mum.id, parent: true)
        XCTAssertEqual(TorrentEngine.missingYes(), .needsConsent)
        XCTAssertNil(TorrentEngine.missingYes(agreed: true))
        XCTAssertEqual(StreamRow.cannotPlay, "Torrents are off")
        TorrentEngine.agree()
        XCTAssertTrue(TorrentEngine.isAllowed)
        store.switchTo(kid.id, parent: true)
        XCTAssertNil(TorrentEngine.missingYes(), "a grown-up's yes counts for the child too")
    }

    /// A streaming server fetches torrents too: at home or elsewhere, nobody's goes there unasked, and off means off (BUG 783).
    func testAStreamingServerWaitsForAGrownUpsYes() async throws {
        let d = UserDefaults.standard, store = ProfileStore.shared, before = store.activeID
        try XCTSkipIf(DebridStore.shared.hasLinked)
        let kept = [TorrentEngine.onKey, TorrentEngine.neverWithoutDebridKey, TorrentEngine.yesKey].map { ($0, d.object(forKey: $0)) }
        let kid = store.add(Profile(id: "", name: "Kim", kid: KidSettings())), mum = store.add(Profile(id: "", name: "Mum"))
        var servers: [(String, String)] = []
        defer {
            for (id, server) in servers { store.switchTo(id, parent: true); AppSettings.shared.streamingServerURL = server }
            store.switchTo(before, parent: true)
            for p in [kid, mum] { store.delete(p.id) }
            for (key, value) in kept { d.set(value, forKey: key) }
        }
        let hash = String(repeating: "a", count: 40), torrent = AddonStream(infoHash: hash)
        /// The address it plays from, or what stopped it. Nothing answers at these addresses.
        func played(withoutDebrid: Bool = false) async -> String {
            do { return try await PlaybackBuilder.resolve(torrent, withoutDebrid: withoutDebrid).url.absoluteString } catch { return error.localizedDescription }
        }
        let ask = TorrentEngine.Problem.needsConsent.localizedDescription, child = TorrentEngine.Problem.needsGrownUp.localizedDescription
        TorrentEngine.reset()
        for address in ["http://127.0.0.1:1", "https://server.invalid"] {
            for p in [kid, mum] {
                store.switchTo(p.id, parent: true)
                servers.append((p.id, AppSettings.shared.streamingServerURL))
                AppSettings.shared.streamingServerURL = address
                TorrentEngine.turn(on: false)
                var said = await played()
                XCTAssertEqual(said, PlaybackBuilder.noWayForTorrents.localizedDescription, "off is off for the server too")
                XCTAssertFalse(PlaybackBuilder.canGoWithoutDebrid); XCTAssertFalse(PlaybackBuilder.canPlay(torrent))
                TorrentEngine.turn(on: true)
                XCTAssertTrue(PlaybackBuilder.canGoWithoutDebrid)
                said = await played()
                XCTAssertEqual(said, p.id == kid.id ? child : ask)
                if p.id == kid.id {
                    said = await played(withoutDebrid: true)
                    XCTAssertEqual(said, child, "a child's own press is no yes")
                }
                // One yes of a grown-up, for the child too.
                TorrentEngine.isAllowed = true
                said = await played()
                XCTAssertEqual(said, "\(address)/\(hash)/0")
                TorrentEngine.turn(on: false)
            }
        }
        // A child without an address of its own takes the one of the first profile.
        store.switchTo(ProfileSpace.firstID, parent: true)
        servers.append((ProfileSpace.firstID, AppSettings.shared.streamingServerURL))
        AppSettings.shared.streamingServerURL = "http://127.0.0.1:1"
        let heir = store.add(Profile(id: "", name: "Bo", kid: KidSettings()))
        defer { store.switchTo(before, parent: true); store.delete(heir.id) }
        store.switchTo(heir.id, parent: true)
        XCTAssertEqual(AppSettings.shared.streamingServerBase, "http://127.0.0.1:1")
        TorrentEngine.turn(on: true)
        var said = await played()
        XCTAssertEqual(said, child)
        TorrentEngine.turn(on: false)
        said = await played()
        XCTAssertEqual(said, PlaybackBuilder.noWayForTorrents.localizedDescription)
        // With debrid it plays there, without a question.
        XCTAssertEqual(PlaybackBuilder.way(debrid: true, server: true, own: true, withoutDebrid: false, onlyDebrid: false), .debrid)
    }
}

/// What the rules left out is a grown-up's to look at (BUG 726).
@MainActor final class ChildHiddenSourcesTests: XCTestCase {
    func testAChildIsNotShownWhatWasHidden() throws {
        let store = ProfileStore.shared, before = store.activeID
        let kid = store.add(Profile(id: "", name: "Kim", kid: KidSettings())), mum = store.add(Profile(id: "", name: "Mum"))
        defer {
            store.switchTo(before, parent: true)
            for p in [kid, mum] { store.delete(p.id) }
        }
        func stream(_ name: String) -> AddonStream { AddonStream(name: "Addon", title: name, url: "https://example.com/\(name)") }
        func ranked(_ names: [String]) -> RankedStreams {
            StreamEngine.rank(names.map(stream), context: StreamContext(kind: "movie", title: "Made-up Harbour", year: 2010), preferences: StreamPreferences())
        }
        let right = "Made-up.Harbour.2010.1080p.BluRay.x264-GRP.mkv", recording = "Made-up.Harbour.2010.HDCAM.x264-GRP.mkv"
        let some = ranked([right, recording]), all = ranked([recording]), none = ranked([])
        XCTAssertEqual(some.all.count, 1); XCTAssertEqual(some.rejected.count, 1)
        XCTAssertTrue(all.all.isEmpty); XCTAssertEqual(all.rejected.count, 1)
        store.switchTo(mum.id, parent: true)
        XCTAssertTrue(StreamPickerView.listsHidden(some)); XCTAssertTrue(StreamPickerView.listsHidden(all))
        XCTAssertFalse(StreamPickerView.childFindsNothing(all), "a grown-up reads why, as before")
        store.switchTo(kid.id, parent: true)
        XCTAssertFalse(StreamPickerView.listsHidden(some)); XCTAssertFalse(StreamPickerView.listsHidden(all))
        XCTAssertTrue(StreamPickerView.childFindsNothing(all))
        XCTAssertFalse(StreamPickerView.childFindsNothing(some)); XCTAssertFalse(StreamPickerView.childFindsNothing(none))

        XCTAssertFalse(StreamPickerView.filterHidesAll(all)); XCTAssertFalse(StreamPickerView.filterHidesAll(some))

        // A saved filter that matches nothing: a grown-up still gets everything, a child nothing.
        XCTAssertTrue(StreamPreferences.from(.shared).isForChild)
        for isChild in [false, true] {
            var filtered = StreamPreferences()
            filtered.customFilter = StreamCustomFilter(name: "Sharp", resolution: ["4K"])
            filtered.isForChild = isChild
            let found = StreamEngine.rank([stream(right)], context: StreamContext(kind: "movie", title: "Made-up Harbour", year: 2010), preferences: filtered)
            XCTAssertEqual(found.all.isEmpty, isChild); XCTAssertEqual(found.rejected.map(\.reason), isChild ? ["custom-filter"] : [])
            XCTAssertEqual(StreamPickerView.childFindsNothing(found), isChild)
            XCTAssertEqual(StreamPickerView.filterHidesAll(found), isChild, "only the filter can be turned off")
        }
    }
}

/// A grown-up's own source filter never becomes a child's, and can be turned off for the child who has one (BUG 726).
@MainActor final class ChildFilterTests: XCTestCase {
    private let sharp = StreamCustomFilter(id: "sharp", name: "Sharp", resolution: ["4K"])
    private func filter(of id: String) -> String { ProfileSpace(id: id).defaults.string(forKey: "activeStreamFilter") ?? "" }

    func testAGrownUpsFilterStaysTheirs() {
        let store = ProfileStore.shared, before = store.activeID
        let mum = store.add(Profile(id: "", name: "Mum"))
        store.switchTo(mum.id, parent: true)
        var made = [mum.id]
        defer {
            store.switchTo(before, parent: true)
            made.forEach { store.delete($0) }
        }
        AppSettings.shared.streamFilters = [sharp]; AppSettings.shared.activeStreamFilter = sharp.id
        AppSettings.shared.maxSizeGB = 7
        let dad = store.add(Profile(id: "", name: "Dad")), kim = store.add(Profile(id: "", name: "Kim", kid: KidSettings()))
        made += [dad.id, kim.id]
        XCTAssertEqual(filter(of: dad.id), sharp.id, "a grown-up starts with it, as before")
        XCTAssertEqual(filter(of: kim.id), "")
        XCTAssertNil(ProfileSpace(id: kim.id).defaults.object(forKey: "streamFilters"))
        XCTAssertEqual(ProfileSpace(id: kim.id).defaults.double(forKey: "maxSizeGB"), 7, "the other wishes stay")

        // One who isn't watching becomes a child, then the one who is, and is a grown-up again.
        for id in [dad.id, mum.id] {
            guard var turned = store.profiles.first(where: { $0.id == id }) else { return XCTFail() }
            turned.kid = KidSettings(); store.update(turned)
            XCTAssertEqual(filter(of: id), "")
            turned.kid = nil; store.update(turned)
            XCTAssertEqual(filter(of: id), "", "it doesn't come back")
        }
        XCTAssertEqual(AppSettings.shared.activeStreamFilter, "")
        XCTAssertEqual(AppSettings.shared.maxSizeGB, 7)

        // Made a child's on another device.
        ProfileSpace(id: dad.id).defaults.set(sharp.id, forKey: "activeStreamFilter")
        guard let there = store.profiles.first(where: { $0.id == dad.id }) else { return XCTFail() }
        store.arrived(there, age: 7, account: nil)
        XCTAssertEqual(store.profiles.first { $0.id == dad.id }?.isKid, true)
        XCTAssertEqual(filter(of: dad.id), "")
    }

    func testItIsTurnedOffForThisChildOnly() {
        let store = ProfileStore.shared, before = store.activeID
        let kim = store.add(Profile(id: "", name: "Kim", kid: KidSettings())), lee = store.add(Profile(id: "", name: "Lee", kid: KidSettings()))
        let mum = store.add(Profile(id: "", name: "Mum"))
        defer {
            store.switchTo(before, parent: true)
            for p in [kim, lee, mum] { store.delete(p.id) }
        }
        // What an earlier version copied.
        for p in [kim, lee, mum] {
            store.switchTo(p.id, parent: true)
            AppSettings.shared.streamFilters = [sharp]; AppSettings.shared.activeStreamFilter = sharp.id
        }
        store.turnOffChildsFilter()
        XCTAssertEqual(filter(of: mum.id), sharp.id, "nobody turns it off for a grown-up here")
        store.switchTo(kim.id, parent: true)
        XCTAssertNotNil(StreamPreferences.from(.shared).customFilter)
        let kid = store.kid
        store.turnOffChildsFilter()
        XCTAssertNil(StreamPreferences.from(.shared).customFilter)
        XCTAssertEqual(store.kid, kid); XCTAssertTrue(StreamPreferences.from(.shared).isForChild)
        XCTAssertEqual(filter(of: kim.id), ""); XCTAssertEqual(filter(of: lee.id), sharp.id)
        // No sync writes a child's settings.
        XCTAssertNil(PhoneCloudHome.shared.openChoices())
    }
}

/// Whose backup it is (BUG 631).
@MainActor final class BackupOwnerTests: XCTestCase {
    func testAnotherPersonsBackupIsAskedAbout() throws {
        let store = ProfileStore.shared, before = store.activeID
        let ben = store.add(Profile(id: "", name: "Ben")), anna = store.add(Profile(id: "", name: "Anna"))
        defer {
            store.switchTo(before, parent: true)
            for p in [ben, anna] { store.delete(p.id) }
        }
        store.switchTo(ben.id, parent: true)
        LibraryStore.shared.toggleWatchlist(MetaItem(id: "tt631", type: "movie", name: "Made up"))
        let file = try HarborBackup.current().encoded(), bens = try HarborBackup.decode(file)
        XCTAssertTrue(bens.isOwn)
        XCTAssertEqual(bens.question, "Import this backup?")

        store.switchTo(anna.id, parent: true)
        XCTAssertFalse(bens.isOwn)
        XCTAssertEqual(try HarborBackup.decode(file).question, "This backup is from Ben. Add it to Anna?")
        XCTAssertFalse(LibraryStore.shared.isInWatchlist("tt631"), "nothing before the answer")
        // As an older Pier writes it, and from a profile that nobody named.
        for name in [nil, "", "Me"] as [String?] {
            var older = bens
            older.profile = name
            let read = try HarborBackup.decode(older.encoded())
            XCTAssertFalse(read.isOwn)
            XCTAssertEqual(read.question, "This backup doesn't say whose it is. Add it to Anna?")
        }
        bens.apply()
        XCTAssertTrue(LibraryStore.shared.isInWatchlist("tt631"))
    }

    /// Settings, where it is asked, stay behind a grown-up's PIN.
    func testAChildCannotAnswer() throws {
        let store = ProfileStore.shared, before = store.activeID
        try XCTSkipIf(store.hasGrownUpPin, "someone set one on this device")
        var kept: [String: String] = [:]
        store.pins = .init(get: { kept[$0] }, isOutOfReach: { _ in false }, set: { kept[$1] = $0; return true }, parental: { nil })
        let mum = store.add(Profile(id: "", name: "Mum")), kid = store.add(Profile(id: "", name: "Kid", kid: KidSettings()))
        defer {
            store.setPin(nil, for: mum.id); store.switchTo(before, parent: true)
            for p in [mum, kid] { store.delete(p.id) }
            store.pins = .init(); store.noteLocks()
        }
        store.setPin("2468", for: mum.id)
        store.switchTo(kid.id, parent: true)
        XCTAssertEqual(KidsGate.door, .pin)
    }
}

/// What a child reads when the add-ons have nothing or don't answer, and on mobile data (BUG 757).
@MainActor final class ChildAddonWordsTests: DownloadStoreCase {
    private let play = "This can't be played right now. Ask a grown-up.", save = "This can't be downloaded right now. Ask a grown-up."

    private var kid = "", mum = "", watching = ""

    override func setUp() async throws {
        try await super.setUp()
        let profiles = ProfileStore.shared
        watching = profiles.activeID
        kid = profiles.add(Profile(id: "", name: "Kim", kid: KidSettings())).id
        mum = profiles.add(Profile(id: "", name: "Mum")).id
    }
    override func tearDown() async throws {
        ProfileStore.shared.switchTo(watching, parent: true)
        for id in [kid, mum] { ProfileStore.shared.delete(id) }
        try await super.tearDown()
    }

    func testAnEmptyListNamesNoAddons() {
        ProfileStore.shared.switchTo(mum, parent: true)
        XCTAssertEqual(StreamPickerView.emptyWords(.empty).title, "No streams found")
        XCTAssertTrue(StreamPickerView.emptyWords(.empty).message.hasPrefix("None of your add-ons returned"))
        XCTAssertEqual(DownloadSheet.nothingToSave(.empty), "None of your add-ons has a stream for this.")
        XCTAssertEqual(DownloadSheet.mobileDataNote, "You're on mobile data, so this waits for Wi-Fi. You can change that in Settings, under Data & downloads.")
        ProfileStore.shared.switchTo(kid, parent: true)
        let words = StreamPickerView.emptyWords(.empty)
        XCTAssertEqual(words.title + ". " + words.message, play)
        XCTAssertEqual(DownloadSheet.nothingToSave(.empty), save)
        XCTAssertEqual(DownloadSheet.mobileDataNote, "You're on mobile data, so this waits for Wi-Fi. Ask a grown-up.")
    }

    func testTheLoadingLineCountsNoAddons() {
        ProfileStore.shared.switchTo(mum, parent: true)
        XCTAssertEqual(StreamPickerView.loadingLine(answered: 0, of: 0), "Checking add-ons…")
        XCTAssertEqual(StreamPickerView.loadingLine(answered: 3, of: 5), "3 of 5 add-ons answered")
        ProfileStore.shared.switchTo(kid, parent: true)
        for total in [0, 5] { XCTAssertEqual(StreamPickerView.loadingLine(answered: 0, of: total), "Opening…") }
        XCTAssertEqual(StreamPickerView.loadingLine(answered: 1, of: 5, listed: true), "Looking for more…")
        XCTAssertEqual(DownloadSheet.stillLooking, "Looking for files…")
        ProfileStore.shared.switchTo(mum, parent: true)
        XCTAssertEqual(StreamPickerView.loadingLine(answered: 1, of: 5, listed: true), "1 of 5 add-ons answered")
        XCTAssertEqual(DownloadSheet.stillLooking, "Still asking other add-ons…")
    }

    func testASourceNamesNoAddonOrService() {
        var offer = AddonStream(name: "[RD+] Made-up", title: "Harbour 1080p\n👤 12 💾 2 GB", infoHash: String(repeating: "a", count: 40))
        offer.addonName = "Made-up Finder"
        let found = ScoredStream(parsed: StreamEngine.parse(offer), score: 1, reasons: [], tier: .p1080)
        ProfileStore.shared.switchTo(mum, parent: true)
        XCTAssertEqual(StreamRow.detail(found), found.detailLine)
        XCTAssertTrue(found.detailLine.hasPrefix("Made-up Finder · ") && found.detailLine.contains("12 seeders") && found.detailLine.contains("RD+"), found.detailLine)
        XCTAssertEqual(StreamPickerView.groupName(found), "Made-up Finder")
        XCTAssertEqual(StreamRow.fileName(offer), "Harbour 1080p")
        ProfileStore.shared.switchTo(kid, parent: true)
        for word in ["Made-up", "RD", "seeder"] { XCTAssertFalse(StreamRow.detail(found).contains(word), StreamRow.detail(found)) }
        XCTAssertTrue(StreamRow.detail(found).contains("GB"), "how big it is stays")
        XCTAssertEqual(StreamPickerView.groupName(found), "")
        XCTAssertNil(StreamRow.fileName(offer))
        offer.behaviorHints = StreamBehaviorHints()
        offer.behaviorHints?.filename = "Harbour.1080p.mkv"
        XCTAssertNil(StreamRow.fileName(offer))
    }

    /// File names carry sites and groups. A child reads quality, kind and size, a grown-up the file too (BUG 801).
    func testAChildReadsNoFileName() {
        let name = "[made-up-site.example] Harbour.1963.1080p.BluRay.x264-GROUP.mkv"
        var offer = AddonStream(name: "Made-up", title: name + "\n💾 2 GB", url: "http://127.0.0.1:9/" + "made-up-site.mkv")
        offer.addonName = "Made-up Finder"
        offer.behaviorHints = StreamBehaviorHints()
        offer.behaviorHints?.filename = name
        let found = ScoredStream(parsed: StreamEngine.parse(offer), score: 1, reasons: [], tier: .p1080)
        let row = StreamRow(stream: found, isBest: true, isResolving: false) {}
        ProfileStore.shared.switchTo(mum, parent: true)
        XCTAssertEqual(StreamRow.fileName(offer), name, "a grown-up sees all of it")
        ProfileStore.shared.switchTo(kid, parent: true)
        XCTAssertNil(StreamRow.fileName(offer))
        // The rows, the player's source list and the download sheet are made of these; a download keeps the headline.
        let words = [StreamRow.detail(found), found.detailLine(forChild: true), found.headline, row.spoken] + found.badges
        for text in words {
            for part in ["made-up", "group", "harbour", ".mkv"] { XCTAssertFalse(text.lowercased().contains(part), text) }
        }
        XCTAssertTrue(row.spoken.contains("1080p") && row.spoken.contains("GB"), row.spoken)
    }

    func testAFilmFromAHomeServerNamesNoServer() {
        let home = MediaServerConnection(id: "s", provider: .plex, name: "Living Room", origin: "http://127.0.0.1:9", userId: "1", userName: "Made-up")
        ProfileStore.shared.switchTo(mum, parent: true)
        XCTAssertEqual(MediaServerStore.filmLine(year: 2010, from: home), "2010 · Plex · Living Room")
        ProfileStore.shared.switchTo(kid, parent: true)
        XCTAssertEqual(MediaServerStore.filmLine(year: 2010, from: home), "2010")
        XCTAssertNil(MediaServerStore.filmLine(year: nil, from: home))
    }

    func testASeasonWhoseAddonsDoNotAnswer() async throws {
        var isDown = true, goesOn: CheckedContinuation<Void, Never>?
        store.ask.streams = { _, v in isDown ? self.silence : try! self.answer(v) }
        store.ask.pause = { time in if time >= 60 { await withCheckedContinuation { goesOn?.resume(); goesOn = $0 } } }
        ProfileStore.shared.switchTo(mum, parent: true)
        store.enqueue(try (1...5).map(video), of: meta, resolution: .p1080)
        try await wait("it rests") { goesOn != nil }
        // The app around the test asks again by itself once it has started or a profile was opened, and says nothing meanwhile.
        try await wait("a grown-up reads why") { self.store.planProblem?.contains("aren't answering") == true }
        store.workThroughPlan()
        XCTAssertNil(store.planProblem, "it is asking again")
        try await wait("a grown-up reads it again") { self.store.planProblem?.contains("aren't answering") == true }
        ProfileStore.shared.switchTo(kid, parent: true)
        try await wait("a child reads its own words") {
            XCTAssertFalse(self.store.planProblem?.contains("add-ons") == true)
            return self.store.planProblem == self.save
        }
        isDown = false
        goesOn?.resume()
        goesOn = nil
        try await wait("it goes on by itself") { self.store.preparing.isEmpty }
    }
}
