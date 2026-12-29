@testable import Harbor
import XCTest

/// What comes after a finished episode, with and without a connection.
@MainActor
final class NextEpisodeTests: XCTestCase {
    private let show = "test-show-" + UUID().uuidString
    private var store: LibraryStore { .shared }
    private func video(_ n: Int) -> String { "\(show):1:\(n)" }
    private func media(_ n: Int) -> MediaRef { MediaRef(metaId: show, type: "series", videoId: video(n), name: "Test show", season: 1, episode: n) }
    private var list: MetaItem {
        var meta = MetaItem(id: show, type: "series", name: "Test show")
        meta.videos = (1...3).map { Video(id: video($0), title: "Part \($0)", season: 1, episode: $0, released: "2020-01-0\($0)T00:00:00.000Z") }
        return meta
    }

    override func tearDown() async throws {
        store.removeFromHistory(show)
        store.flush()
    }

    func testAnEpisodeFinishedOfflineMovesOnOnceTheListIsThere() async {
        store.playbackEnded(media: media(1), position: 1500, duration: 1500, finished: true)
        await store.findNext(show, lookUp: { _, _ in nil }, downloaded: { _, _ in nil })
        XCTAssertNil(store.entry(show)?.progress)
        await store.findNext(show, lookUp: { _, _ in self.list }, downloaded: { _, _ in nil })
        XCTAssertEqual(store.entry(show)?.progress?.videoId, video(2))
        XCTAssertEqual(store.entry(show)?.progress?.upNext, true)
    }

    func testTheNextDownloadStandsInUntilThen() async {
        store.playbackEnded(media: media(1), position: 1500, duration: 1500, finished: true)
        let third = WatchProgress(videoId: video(3), position: 0, duration: 0, season: 1, episode: 3, updatedAt: Date(), upNext: true)
        await store.findNext(show, lookUp: { _, _ in nil }, downloaded: { _, _ in third })
        XCTAssertEqual(store.entry(show)?.progress?.videoId, video(3))
        await store.findNext(show, lookUp: { _, _ in self.list }, downloaded: { _, _ in nil })
        XCTAssertEqual(store.entry(show)?.progress?.videoId, video(2))
    }

    func testSomethingStartedMeanwhileStays() async {
        store.playbackEnded(media: media(1), position: 1500, duration: 1500, finished: true)
        store.playbackProgress(media: media(3), position: 100, duration: 1500)
        await store.findNext(show, lookUp: { _, _ in self.list }, downloaded: { _, _ in nil })
        XCTAssertEqual(store.entry(show)?.progress?.videoId, video(3))
        XCTAssertEqual(store.entry(show)?.progress?.position, 100)
    }

    func testTheNextDownloadIsTheNearestFinishedOne() {
        func item(_ n: Int, _ state: DownloadItem.State = .completed) -> DownloadItem {
            var item = DownloadItem(id: video(n), media: media(n), sourceURL: "")
            item.state = state
            return item
        }
        let items = [item(4), item(3), item(1), item(2, .downloading)]
        XCTAssertEqual(DownloadStore.next(in: items, of: show, after: video(1))?.videoId, video(3))
        XCTAssertNil(DownloadStore.next(in: items, of: show, after: video(4)))
        XCTAssertNil(DownloadStore.next(in: items, of: "another", after: video(1)))
    }

    /// The first push clears the place; the second has to name the next episode, or the show leaves Stremio's row.
    func testTheAccountIsToldWhatIsNext() throws {
        var entry = LibraryEntry(id: show, type: "series", name: "Test show")
        let cleared = StremioChange(entry, .ended([video(1)]), at: Date()).put(into: nil, held: nil).item
        XCTAssertEqual((cleared["state"] as? [String: Any])?["timeOffset"] as? Int, 0)
        entry.progress = WatchProgress(videoId: video(2), position: 0, duration: 0, updatedAt: Date(), upNext: true)
        let state = try XCTUnwrap(StremioChange(entry, .played, at: Date()).put(into: cleared, held: cleared).item["state"] as? [String: Any])
        XCTAssertEqual(state["timeOffset"] as? Int, 1)
        XCTAssertEqual(state["video_id"] as? String, video(2))
    }

    func testTheAccountIsReadAgainAfterTenMinutes() {
        let now = Date()
        XCTAssertTrue(StremioAccount.isStale(nil, now: now))
        XCTAssertFalse(StremioAccount.isStale(now.addingTimeInterval(-500), now: now))
        XCTAssertTrue(StremioAccount.isStale(now.addingTimeInterval(-700), now: now))
        XCTAssertTrue(StremioAccount.isStale(now.addingTimeInterval(3600), now: now), "the clock was set back")
    }
}

/// Next while watching downloads (d141), and a next episode that can't be loaded (d140).
@MainActor
final class NextInPlayerTests: XCTestCase {
    private func download(_ n: Int, season: Int = 1, _ state: DownloadItem.State = .completed) -> DownloadItem {
        var item = DownloadItem(id: "\(season)-\(n)", media: MediaRef(metaId: "show", type: "series", videoId: "show:\(season):\(n)", name: "Show", season: season, episode: n),
                                sourceURL: "https://example.com/\(n).mkv")
        item.state = state
        return item
    }
    private func show(_ episodes: [(Int, Int)]) -> MetaItem {
        var meta = MetaItem(id: "show", type: "series", name: "Show")
        meta.videos = episodes.map { Video(id: "show:\($0.0):\($0.1)", title: "Part \($0.1)", season: $0.0, episode: $0.1, released: "2020-01-01T00:00:00.000Z") }
        return meta
    }
    private func after(_ n: Int, _ items: [DownloadItem], _ list: MetaItem?, online: Bool, season: Int = 1) -> String {
        switch DownloadRules.next(after: download(n, season: season), in: items, list: list, isOnline: online) {
        case .saved(let item): "saved \(item.id)"
        case .stream(_, let video): "stream \(video.id)"
        case .last: "last"
        case .problem(let problem): problem.localizedDescription
        }
    }

    func testWithOneTwoAndFiveSaved() {
        let items = [download(1), download(2), download(5), download(3, .downloading)], list = show((1...6).map { (1, $0) })
        XCTAssertEqual(after(1, items, list, online: true), "saved 1-2")
        XCTAssertEqual(after(2, items, list, online: true), "stream show:1:3")
        XCTAssertEqual(after(2, items, list, online: false), "Episode 3 isn't downloaded.")
        XCTAssertEqual(after(2, items, nil, online: false), "Episode 3 isn't downloaded.")
        XCTAssertEqual(after(2, items, nil, online: true), "Couldn't load the next episode. Try again.")
        XCTAssertEqual(after(5, items, nil, online: false), "The next episode isn't downloaded.")
        XCTAssertEqual(after(6, items, list, online: true), "last")
        XCTAssertEqual(after(6, items, list, online: false), "last")
    }
    func testIntoTheNextSeason() {
        let items = [download(2), download(1, season: 2), download(3, season: 3)], list = show([(1, 1), (1, 2), (2, 1), (2, 2), (3, 1)])
        XCTAssertEqual(after(2, items, list, online: true), "saved 2-1")
        XCTAssertEqual(after(2, items, nil, online: false), "saved 2-1")
        XCTAssertEqual(after(1, items, nil, online: false, season: 2), "The next episode isn't downloaded.")
    }

    /// The whole way: three small files saved from this Mac, then Next.
    func testNextAfterADownloadIsNeverALaterOne() async throws {
        let films = try await LoopbackFilms(), id = "test-next-" + UUID().uuidString, store = DownloadStore.shared
        defer { films.stop(); store.items.filter { $0.media.metaId == id }.forEach { store.delete($0.id) } }
        let meta = MetaItem(id: id, type: "series", name: "Show")
        for n in [1, 2, 5] {
            try await store.enqueue(meta: meta, video: Video(id: "\(id):1:\(n)", title: "Part \(n)", season: 1, episode: n), stream: AddonStream(name: "Test", url: films.url("quick\(n).mkv")))
        }
        func saved() -> [DownloadItem] { store.items.filter { $0.media.metaId == id && $0.state == .completed } }
        for _ in 0..<300 where saved().count < 3 { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertEqual(saved().count, 3)
        func next(_ n: Int) async -> Int? {
            guard let item = saved().first(where: { $0.media.episode == n }) else { return nil }
            return try? await store.nextRequest(after: item.id)?.media?.episode
        }
        let one = await next(1), two = await next(2)
        XCTAssertEqual(one, 2)
        XCTAssertNotEqual(two, 5, "3 and 4 come first")
    }

    private func player(_ next: @escaping () async throws -> PlaybackRequest?) async throws -> PlayerViewModel {
        var request = PlaybackRequest(url: URL(string: "about:blank")!, title: "Show")
        request.nextEpisode = next
        let player = PlayerViewModel(request: request)
        player.playNext()
        for _ in 0..<100 where player.isLoadingNext { try await Task.sleep(for: .milliseconds(20)) }
        return player
    }
    func testANextEpisodeThatDoesNotLoadCanBeAskedForAgain() async throws {
        let player = try await player { throw NextEpisodeProblem.notFound }
        XCTAssertEqual(player.toast, "Couldn't load the next episode. Try again.")
        XCTAssertTrue(player.hasNext)
        XCTAssertNil(player.upNext)
        XCTAssertFalse(player.isLoadingNext)
    }
    /// The provider lists the episode, but without an address.
    func testAnEpisodeWithoutAnAddressIsNotTheEnd() async throws {
        let series = LiveVodSeries(id: "vod:series:test:show", playlistID: "test", title: "Show")
        let episodes = [LiveVodEpisode(id: "one", season: 1, episode: 1, title: "One", url: "https://example.com/1.mkv"), LiveVodEpisode(id: "two", season: 1, episode: 2, title: "Two", url: "")]
        let request = try XCTUnwrap(LiveVodStore.shared.request(for: episodes[0], in: series, episodes: episodes))
        let player = try await player(try XCTUnwrap(request.nextEpisode))
        XCTAssertNotEqual(player.toast, "That was the last episode")
        XCTAssertTrue(player.hasNext)
    }
    func testAfterTheLastOneNextGoesAway() async throws {
        let player = try await player { nil }
        XCTAssertEqual(player.toast, "That was the last episode")
        XCTAssertFalse(player.hasNext)
    }
}

/// Very tall pages (d143).
@MainActor
final class TallMangaPageTests: XCTestCase {
    private func page(_ width: Int, _ height: Int) throws -> URL {
        let c = try XCTUnwrap(CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        for y in stride(from: 0, to: height, by: 100) {
            c.setFillColor(red: CGFloat(y) / CGFloat(height), green: 0.5, blue: 0.2, alpha: 1); c.fill(CGRect(x: 0, y: y, width: width, height: 100))
        }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("page-\(UUID().uuidString).jpg")
        try XCTUnwrap(UIImage(cgImage: XCTUnwrap(c.makeImage())).jpegData(compressionQuality: 0.6)).write(to: url)
        return url
    }
    func testATallPageKeepsItsWidth() async throws {
        let url = try page(1000, 24_000)
        defer { try? FileManager.default.removeItem(at: url) }
        let image = await MangaImageLoader.shared.image(url, widthPx: 1170)
        XCTAssertEqual(image?.cgImage?.width, 1000)
        XCTAssertEqual(image?.cgImage?.height, 24_000)
    }
    func testOnlyAPageThatIsTooMuchGetsSmaller() {
        XCTAssertEqual(MangaImageLoader.longestEdge(width: 2000, height: 3000, widthPx: 1000), 1500)
        XCTAssertEqual(MangaImageLoader.longestEdge(width: 800, height: 30_000, widthPx: 1170), 30_000)
        let edge = MangaImageLoader.longestEdge(width: 1000, height: 60_000, widthPx: 1170)
        XCTAssertEqual(Double(edge) * Double(edge) / 60, 24_000_000, accuracy: 50_000)
    }
    func testPiecesCoverTheWholePage() throws {
        let c = try XCTUnwrap(CGContext(data: nil, width: 10, height: 9000, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        let pieces = MangaPagePieces(UIImage(cgImage: try XCTUnwrap(c.makeImage()))).pieces
        XCTAssertEqual(pieces.map { $0.image.cgImage?.height }, [4098, 4098, 808])
        for (a, b) in zip(pieces, pieces.dropFirst()) { XCTAssertGreaterThan(a.top + a.height, b.top) }
        XCTAssertEqual((pieces.last?.top ?? 0) + (pieces.last?.height ?? 0), 1, accuracy: 0.0001)
    }
}
