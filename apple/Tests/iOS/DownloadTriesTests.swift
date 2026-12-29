import XCTest
@testable import Harbor

/// The app's own store with made-up answers. Whatever a test saved is taken off again.
@MainActor class DownloadStoreCase: XCTestCase {
    let store = DownloadStore.shared
    let meta = MetaItem(id: "pier-test", type: "series", name: "The Quiet Pier")
    var me = DownloadStore.Person(id: "grown-up", isKid: false)
    let kim = DownloadStore.Person(id: "kim", isKid: true)
    private var before: Set<String> = []

    override func setUp() async throws {
        before = Set(store.items.map(\.id))
        store.ask.person = { self.me }
        store.ask.canFetch = { true }
        store.ask.link = { stream, _, _ in (URL(string: stream.url!)!, [:]) }
        store.ask.subtitles = { _ in [] }
        store.ask.file = { _ in nil }
        store.ask.languages = { ["en"] }
        store.ask.pause = { _ in await Task.yield() }
    }
    override func tearDown() async throws {
        for person in [kim, DownloadStore.Person(id: "grown-up", isKid: false)] {
            me = person
            store.stopPreparing()
        }
        for item in store.items where !before.contains(item.id) { store.delete(item.id) }
        store.ask = .init()
    }

    func video(_ n: Int) throws -> Video {
        try JSONDecoder().decode(Video.self, from: Data(#"{"id":"pier-test:1:\#(n)","season":1,"episode":\#(n)}"#.utf8))
    }
    /// Nothing listens there.
    func stream(_ name: String) throws -> AddonStream {
        try JSONDecoder().decode(AddonStream.self, from: Data(#"{"name":"1080p","url":"http://127.0.0.1:9/\#(name).mkv"}"#.utf8))
    }
    func answer(_ video: Video) throws -> RankedStreams {
        let one = ScoredStream(parsed: StreamEngine.parse(try stream("e\(video.episode ?? 0)")), score: 1, reasons: [], tier: StreamTier.allCases[0])
        var all = RankedStreams(primary: one, all: [one], byTier: [], rejected: [])
        all.asked = 1
        return all
    }
    var silence: RankedStreams { var none = RankedStreams.empty; (none.asked, none.failed) = (1, 1); return none }
    var saved: [Int] { store.items.filter { $0.media.metaId == meta.id }.compactMap(\.media.episode).sorted() }
    /// An episode with its file on the phone, saved by whoever is watching now.
    @discardableResult func landed(_ n: Int, of show: MetaItem? = nil) async throws -> DownloadItem {
        let item = try await store.enqueue(meta: show ?? meta, video: try video(n), stream: try stream("e\(n)"))
        try Data("film".utf8).write(to: DownloadStore.directory.appendingPathComponent(item.fileName))
        store.finished(item.id, task: -1, fileName: item.fileName, size: 4)
        return try XCTUnwrap(store.items.first { $0.id == item.id })
    }
    func wait(_ what: String, until isTrue: @escaping @MainActor () -> Bool) async throws {
        let end = Date().addingTimeInterval(5)
        while !isTrue() {
            guard Date() < end else { XCTFail(what); return }
            try await Task.sleep(for: .milliseconds(10))
        }
    }
}

/// Through the store itself, from picking a season to the downloads that were started.
@MainActor final class SeasonDownloadTests: DownloadStoreCase {
    func testOneFailedAnswerDoesNotStopTheSeason() async throws {
        var asked: [Int] = []
        store.ask.streams = { _, v in
            asked.append(v.episode!)
            return v.episode == 2 && asked.filter { $0 == 2 }.count == 1 ? self.silence : try! self.answer(v)
        }
        store.enqueue(try (1...5).map(video), of: meta, resolution: .p1080)
        try await wait("every episode is saved") { self.saved.count == 5 && self.store.preparing.isEmpty }
        XCTAssertEqual(asked, [1, 2, 3, 4, 5, 2])
        XCTAssertNil(store.planProblem)
    }

    func testAnEpisodeTheOnlyAddonFailsOnIsGivenUpAndNamed() async throws {
        var pauses: [Double] = []
        store.ask.pause = { pauses.append($0); await Task.yield() }
        store.ask.streams = { _, v in v.episode == 2 ? self.silence : try! self.answer(v) }
        store.enqueue(try (1...5).map(video), of: meta, resolution: .p1080)
        try await wait("the search ends") { self.store.preparing.isEmpty }
        XCTAssertEqual(saved, [1, 3, 4, 5])
        XCTAssertEqual(pauses.filter { $0 >= 60 }, [60, 300])
        try await wait("and says which one is missing") { self.store.planProblem?.hasPrefix("Nothing to download was found for") == true }
    }

    func testAddonsThatDoNotAnswerAreAskedAgainLater() async throws {
        var asked = 0, isDown = true, goesOn: CheckedContinuation<Void, Never>?
        store.ask.streams = { _, v in asked += 1; return isDown ? self.silence : try! self.answer(v) }
        store.ask.pause = { time in if time >= 60 { await withCheckedContinuation { goesOn = $0 } } }
        store.enqueue(try (1...5).map(video), of: meta, resolution: .p1080)
        try await wait("it rests") { goesOn != nil }
        XCTAssertEqual(asked, 3)
        XCTAssertEqual(store.preparing.count, 5)
        XCTAssertTrue(store.planProblem?.contains("aren't answering") == true)
        isDown = false
        goesOn?.resume()
        try await wait("it goes on by itself") { self.saved.count == 5 && self.store.preparing.isEmpty }
        XCTAssertNil(store.planProblem)
    }

    func testAMissingLanguageIsLookedForAlthoughAnotherOneIsSaved() async throws {
        func track(_ lang: String) -> SubtitleTrack { SubtitleTrack(id: lang, url: "http://127.0.0.1:9/\(lang).srt", lang: lang) }
        store.ask.file = { _ in Data("1\n00:00:01,000 --> 00:00:02,000\nHello\n".utf8) }
        store.ask.languages = { ["es"] }
        let id = try await store.enqueue(meta: meta, video: try video(1), stream: try stream("e1"), subtitles: [track("spa")]).id
        store.pause(id)
        func files() -> [String: String] { store.items.first { $0.id == id }?.subtitleFiles ?? [:] }
        try await wait("the first one is saved") { files().count == 1 }
        store.ask.languages = { ["en", "es"] }
        store.ask.subtitles = { _ in [track("eng")] }
        await store.saveMissingExtras()
        XCTAssertEqual(Set(files().keys), ["http://127.0.0.1:9/spa.srt", "http://127.0.0.1:9/eng.srt"])
        XCTAssertEqual(Set(files().values).count, 2, "each has its own file")
    }
}

final class DownloadTriesTests: XCTestCase {
    func testASeasonOnlySkipsAnEpisodeTheAddonsAnsweredAbout() {
        XCTAssertFalse(DownloadTries.asksAgain(asked: 3, failed: 0, tries: 1))
        XCTAssertFalse(DownloadTries.asksAgain(asked: 0, failed: 0, tries: 1), "no add-on has it")
        XCTAssertTrue(DownloadTries.asksAgain(asked: 1, failed: 1, tries: 1), "one failed answer is no reason to stop")
        XCTAssertTrue(DownloadTries.asksAgain(asked: 3, failed: 1, tries: 1))
        XCTAssertFalse(DownloadTries.asksAgain(asked: 3, failed: 1, tries: 3))
        XCTAssertFalse(DownloadTries.asksAgain(asked: 1, failed: 1, tries: 10), "an add-on that is down for good")
    }

    func testALookThatWasBrokenOffIsNoTry() {
        XCTAssertFalse(DownloadTries.counts(asked: 2, failed: 0, isCancelled: true))
        XCTAssertFalse(DownloadTries.counts(asked: 2, failed: 2, isCancelled: false))
        XCTAssertTrue(DownloadTries.counts(asked: 2, failed: 1, isCancelled: false))
        XCTAssertTrue(DownloadTries.counts(asked: 0, failed: 0, isCancelled: false))
    }

    private func item() -> DownloadItem {
        DownloadItem(id: "a", media: MediaRef(metaId: "tt1", type: "series", videoId: "tt1:1:1", name: "Pier"), sourceURL: "https://example.com/a.mkv")
    }
    private func track(_ n: Int, _ lang: String) -> SubtitleTrack { SubtitleTrack(id: "\(n)", url: "https://example.com/\(lang)\(n).srt", lang: lang) }

    func testSubtitlesThatWereNotThereAreLookedForAgain() {
        let now = Date(timeIntervalSince1970: 1_797_854_400)
        var a = item()
        XCTAssertTrue(DownloadTries.wantsSubtitles(a, languages: ["en"], now: now))
        a.subtitleFiles = [:]
        XCTAssertTrue(DownloadTries.wantsSubtitles(a, languages: ["en"], now: now), "an older Pier noted that there were none")
        a.subtitleTries = 1
        a.subtitlesAskedAt = now
        XCTAssertFalse(DownloadTries.wantsSubtitles(a, languages: ["en"], now: now.addingTimeInterval(1800)))
        XCTAssertTrue(DownloadTries.wantsSubtitles(a, languages: ["en"], now: now.addingTimeInterval(3600)))
        a.subtitleTries = 9
        XCTAssertFalse(DownloadTries.wantsSubtitles(a, languages: ["en"], now: now.addingTimeInterval(1e9)), "not for ever")
        a.subtitleFiles = ["https://example.com/eng1.srt": "a-sub0.srt"]
        a.subtitles = [track(1, "eng")]
        a.subtitleTries = nil
        XCTAssertFalse(DownloadTries.wantsSubtitles(a, languages: ["en"], now: now))
        XCTAssertTrue(DownloadTries.wantsSubtitles(a, languages: ["", "fr-CA", "en"], now: now), "only in another language")
    }

    func testALongListKeepsTheLanguagesThatAreWanted() {
        let tracks = (0..<80).map { track($0, "spa") } + (0..<5).map { track($0, "eng") }
        let kept = DownloadTries.remembered(tracks, languages: ["en-US", "", "en"])
        XCTAssertEqual(kept.count, 60)
        XCTAssertEqual(kept.prefix(4).map(\.lang), ["eng", "eng", "eng", "spa"])
        XCTAssertEqual(DownloadTries.worthKeeping(kept, languages: ["en"]).count, 3)
        XCTAssertTrue(DownloadTries.worthKeeping(kept, languages: ["fr"]).isEmpty)
    }
}
