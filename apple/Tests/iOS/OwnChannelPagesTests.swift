import SwiftUI
import XCTest
@testable import Harbor

/// Own TV channels on the iPhone: making one, keeping it, and how its pages look. Made-up titles, no network.
@MainActor
final class OwnChannelPagesTests: XCTestCase {
    private var theme: ThemePreset!
    private var kept = OwnChannelBook()
    override func setUp() async throws {
        theme = ThemeStore.shared.preset; ThemeStore.shared.select(.studio)
        kept = OwnChannelStore.shared.book; OwnChannelStore.shared.set(OwnChannelBook())
    }
    override func tearDown() async throws { ThemeStore.shared.select(theme); OwnChannelStore.shared.set(kept) }

    private let film = MetaItem(id: "tt99012701", type: "movie", name: "The Lighthouse Keeper"), show = MetaItem(id: "tt99012702", type: "series", name: "Dockside")
    private let ghost = MetaItem(id: "tt99012703", type: "series", name: "Never Aired")
    /// What the add-ons would say.
    private func told(_ title: MetaItem) -> MetaItem? {
        var meta = title
        switch title.id {
        case film.id: meta.runtime = "1h 40min"
        case show.id:
            meta.runtime = "50 min"
            meta.videos = (1...3).map { Video(id: "\(show.id):1:\($0)", season: 1, episode: $0, released: "2020-01-0\($0)") }
                + [Video(id: "\(show.id):2:1", season: 2, episode: 1, released: "2020-02-01"), Video(id: "\(show.id):2:2", season: 2, episode: 2, released: "2099-02-01"),
                   Video(id: "\(show.id):0:1", season: 0, episode: 1, released: "2020-01-01")]
        default: return nil
        }
        return meta
    }
    private func draft(_ titles: [MetaItem]) -> OwnChannelDraft { var draft = OwnChannelDraft(nil); draft.name = " Harbor nights "; draft.chosen = titles; return draft }

    func testAChannelIsMadeFromFilmsAndShows() async throws {
        var steps: [Int] = []
        let made = try await draft([film, show, ghost, film]).channel(was: nil, now: { 1_798_335_000_000 }, look: { self.told($0) }) { steps.append($0) }
        XCTAssertEqual(made.left, ["Never Aired"])
        XCTAssertEqual(made.channel.name, "Harbor nights"); XCTAssertFalse(made.channel.count)
        let items = try XCTUnwrap(made.channel.lineups.first?.items)
        XCTAssertEqual(items.map(\.i), [film.id, show.id]); XCTAssertEqual(items.map(\.m), [100, 50])
        XCTAssertEqual(items[1].e, [[1, 3], [2, 1]], "no specials, nothing that isn't out")
        XCTAssertEqual(steps, [0, 1, 2, 3]); XCTAssertNil(made.channel.seen)
        XCTAssertNotNil(made.channel.slot(at: 1_798_335_000_000))
        // Everything another device reads of it is what was made here.
        XCTAssertEqual(OwnChannel(try XCTUnwrap(LinkValue(made.channel))), made.channel)
    }

    func testNothingFoundSavesNothing() async {
        do { _ = try await draft([ghost]).channel(was: nil, look: { _ in nil }); XCTFail("made of nothing") } catch { XCTAssertTrue(error is OwnChannelDraft.Problem) }
        XCTAssertTrue(OwnChannelStore.shared.book.channels.isEmpty)
    }

    func testAnEditKeepsWhatRunsAndAsksOnlyForWhatIsNew() async throws {
        let was = try await draft([film]).channel(was: nil, now: { 1_798_335_000_000 }, look: { self.told($0) }).channel
        var draft = OwnChannelDraft(was), asked: [String] = []
        XCTAssertEqual(draft.titles.map(\.id), [film.id])
        draft.chosen.append(show); draft.counts = true
        let new = try await draft.channel(was: was, now: { 1_798_336_000_000 }, look: { asked.append($0.id); return self.told($0) }).channel
        XCTAssertEqual(asked, [show.id]); XCTAssertEqual(new.id, was.id); XCTAssertEqual(new.seed, was.seed); XCTAssertTrue(new.count)
        XCTAssertEqual(new.slot(at: 1_798_336_000_000), was.slot(at: 1_798_336_000_000), "what is on goes on")
        XCTAssertGreaterThan(new.at, was.at)
    }

    /// Favourites are only on the computer: changing the name here must not empty the channel or forget where it comes from.
    func testAChannelMadeFromFavouritesKeepsItsTitles() async throws {
        var was = try await draft([film, show]).channel(was: nil, look: { self.told($0) }).channel
        was.source = .init(kind: "favorites"); was.seen = "2-abc"
        var draft = OwnChannelDraft(was)
        XCTAssertTrue(draft.isForeign)
        draft.name = "Loved"
        let new = try await draft.channel(was: was, look: { _ in XCTFail("all are known"); return nil }).channel
        XCTAssertEqual(new.lineups.last?.items.map(\.i), [film.id, show.id]); XCTAssertEqual(new.source.kind, "favorites"); XCTAssertEqual(new.seen, "2-abc"); XCTAssertEqual(new.name, "Loved")
    }

    func testItIsKeptAndTwelveIsTheMost() async throws {
        let store = OwnChannelStore.shared, one = try await draft([film]).channel(was: nil, look: { self.told($0) }).channel
        XCTAssertTrue(store.save(one))
        XCTAssertEqual(OwnChannelStore().book, store.book, "still there after a restart")
        for _ in 1..<OwnChannel.maxChannels { var more = one; more.id = OwnChannel.newID(); XCTAssertTrue(store.save(more)) }
        var more = one; more.id = OwnChannel.newID()
        XCTAssertFalse(store.save(more)); XCTAssertTrue(store.save(one), "one that is there can still be changed")
        store.delete(one.id)
        XCTAssertNil(OwnChannelStore().book.channel(one.id)); XCTAssertNotNil(store.book.gone[one.id])
    }

    func testTheEpisodeOfASeasonThatDoesNotCountFromOne() {
        var meta = show
        meta.videos = [12, 13, 14].map { (n: Int) in Video(id: "x:\(n)", season: 2, episode: n) }
        XCTAssertEqual(OwnChannelPlayer.video(meta, season: 2, episode: 13).id, "x:13")
        XCTAssertEqual(OwnChannelPlayer.video(meta, season: 2, episode: 2).id, "x:13")
        XCTAssertEqual(OwnChannelPlayer.video(meta, season: 3, episode: 1).id, "\(show.id):3:1")
    }

    func testThePagesAreDrawn() async throws {
        let store = OwnChannelStore.shared
        for (n, name) in ["Harbor nights", "Sunday films with a very long name", "Shows"].enumerated() {
            var draft = draft(n == 1 ? [film] : n == 2 ? [show] : [film, show]); draft.name = name
            let made = try await draft.channel(was: nil, now: { OwnChannelStore.now - 1_500_000 }, look: { self.told($0) }).channel
            store.save(made)
        }
        let now = Date(), channel = try XCTUnwrap(store.channels.first), tuner = OwnTuner()
        for (size, width, height) in [("small", 375.0, 667.0), ("large", 440.0, 956.0)] {
            try await draw("own-strip-\(size)", VStack { OwnChannelStrip(now: now, tuner: tuner, open: { _ in }); Spacer() }.background(Color.canvas), width, 200)
            try await draw("own-all-\(size)", NavigationStack { OwnChannelsView() }, width, height)
            try await draw("own-page-\(size)", NavigationStack { OwnChannelPage(channel: channel, now: now, tune: { _ in }).background(Color.canvas) }, width, height)
            try await draw("own-editor-\(size)", OwnChannelEditor(channel: channel), width, height)
        }
        try await draw("own-empty", LiveTVEmptyState(add: { _ in }, now: now, tuner: tuner, open: { _ in }, make: {}).background(Color.canvas), 393, 852)
    }

    private func draw(_ name: String, _ view: some View, _ width: CGFloat, _ height: CGFloat) async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: width, height: height)
        window.overrideUserInterfaceStyle = .dark
        window.rootViewController = UIHostingController(rootView: view)
        window.isHidden = false
        defer { window.isHidden = true; window.rootViewController = nil }
        try await Task.sleep(for: .seconds(1))
        let picture = UIGraphicsImageRenderer(size: window.bounds.size).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        if let folder = ProcessInfo.processInfo.environment["PIER_PICTURES"] { try picture.pngData()?.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png")) }
    }
}
