import SwiftUI
import XCTest
@testable import Harbor

/// "Catch me up" on the TV, with a made-up show. With PIER_PICTURES set, the pictures are kept in that folder.
@MainActor
final class EveningPagesTVTests: XCTestCase {
    private func draw(_ name: String, _ view: some View) async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 1920, height: 1080)
        window.rootViewController = UIHostingController(rootView: view)
        window.isHidden = false
        defer { window.isHidden = true; window.rootViewController = nil }
        try await Task.sleep(for: .seconds(1.5))
        let picture = UIGraphicsImageRenderer(size: window.bounds.size).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        if let folder = ProcessInfo.processInfo.environment["PIER_PICTURES"] { try picture.pngData()?.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png")) }
    }

    func testTheRecapIsDrawnAndATickHasATime() async throws {
        let rows = (1...10).map { Recap.Episode(season: 1, episode: $0, name: "The \($0). Night", overview: "Mara finds letter \($0) under the pier. She does not tell her brother. The ferry leaves without them, and the light goes out.",
                                                still: "https://x.test/\($0).jpg", isWatched: $0 <= 6) }
        let found = await RecapOffer.make(rows, last: Date(timeIntervalSinceNow: -120 * 86_400), away: Recap.pageBreak, going: 6)
        let offer = try XCTUnwrap(found)
        XCTAssertEqual(offer.note, "Up to S1 E6 · \(Recap.ago(offer.last))")
        try await draw("recap-tv", ZStack { Color.black; RecapSheet(title: "The Night Pier", recap: offer.recap) })
        var ticks = LibraryTicks()
        _ = ticks.take([:])
        ticks.note(["tt99012601:1:3"], on: true, now: 1_798_335_000_000)
        XCTAssertEqual(ticks.tickedAt("tt99012601:1:3"), Date(timeIntervalSince1970: 1_798_335_000))
        XCTAssertNil(ticks.tickedAt("tt99012601:1:4"))
    }

    // MARK: Watch order

    func testTheWatchOrderIsDrawnWithWhereYouAre() async throws {
        func part(_ id: Int, _ name: String, _ kind: WatchStep.Kind, _ year: Int, _ episodes: Int?) -> WatchStep {
            WatchStep(id: "kitsu:9901280\(id)", name: name, kind: kind, format: kind == .extra ? "OVA" : "", year: year, date: "\(year)-04-01", episodes: episodes, isHere: id == 3)
        }
        let steps = WatchOrder.byRelease([part(1, "The Lamp Lighters", .season, 2015, 12), part(2, "The Lamp Lighters: A Very Long Winter by the Old Harbor", .extra, 2016, 2), part(3, "The Lamp Lighters Season 2", .season, 2018, 24), part(4, "The Lamp Lighters the Movie: Before the First Light", .film, 2020, 1)], hidesAdult: true)
        try await draw("order-tv", ZStack(alignment: .top) { Color.black; WatchOrderRow(steps: steps, story: ["kitsu:99012804", "kitsu:99012801", "kitsu:99012803"]).padding(.top, 60) })
        XCTAssertEqual(steps[0].seen.count, 0); XCTAssertEqual(steps[3].item.type, .anime); XCTAssertTrue(AnimeFormatRegistry.isMovie(steps[3].id))
    }

    // MARK: Own TV channels

    private func channel(_ id: String, _ name: String, _ items: [OwnChannel.Item]) -> OwnChannel {
        let at = OwnChannelShelf.now - 1_500_000
        return OwnChannel(id: id, name: name, seed: 7, count: false, source: .init(kind: "titles"), seen: nil, lineups: [.init(since: at, order: "order", items: items, from: nil, made: at)], at: at)
    }
    private let film = OwnChannel.Item(i: "tt99012701", t: "movie", n: "The Lighthouse Keeper", m: 100), show = OwnChannel.Item(i: "tt99012702", t: "series", n: "Dockside", m: 50, e: [[1, 3], [2, 1]])

    func testOwnChannelsAreKeptDrawnAndDeleted() async throws {
        let kept = OwnChannelShelf.book
        defer { OwnChannelShelf.book = kept }
        OwnChannelShelf.book = OwnChannelBook()
        var book = OwnChannelBook()
        book.channels = [channel("ca", "Harbor nights", [film, show]), channel("cb", "Sunday films with a long name", [film]), channel("cc", "Shows", [show])]
        OwnChannelShelf.book = book
        XCTAssertEqual(OwnChannelShelf.channels.map(\.id), ["ca", "cb", "cc"])
        try await draw("own-row-tv", ZStack(alignment: .top) { Color.black; OwnChannelRow().padding(.top, 80) })
        try await draw("own-page-tv", ZStack { Color.black; OwnChannelView(id: "ca") })
        OwnChannelShelf.delete("cb")
        XCTAssertEqual(OwnChannelShelf.channels.map(\.id), ["ca", "cc"]); XCTAssertNotNil(OwnChannelShelf.book.gone["cb"])
    }

    func testTheRightEpisodeIsFound() {
        let all = [Episode(id: "a", title: "", season: 1, number: 1), Episode(id: "b", title: "", season: 2, number: 12), Episode(id: "c", title: "", season: 2, number: 13)]
        XCTAssertEqual(OwnChannelPlayback.episode(all, season: 2, number: 13)?.id, "c")
        XCTAssertEqual(OwnChannelPlayback.episode(all, season: 2, number: 1)?.id, "b")
        XCTAssertNil(OwnChannelPlayback.episode(all, season: 3, number: 1))
    }
}
