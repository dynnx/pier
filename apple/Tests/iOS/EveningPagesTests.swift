import SwiftUI
import XCTest
@testable import Harbor

/// "On now" in Live TV and "Catch me up", with made-up channels and a made-up show, drawn at the sizes of a small and a large iPhone.
/// With PIER_PICTURES set, the pictures are kept in that folder.
@MainActor
final class EveningPagesTests: XCTestCase {
    private var theme: ThemePreset!
    /// A new one each time: what is taken out of the history is not taken in again.
    private var show = "tt99012601"
    private static var shows = 99_012_601
    override func setUp() async throws { theme = ThemeStore.shared.preset; ThemeStore.shared.select(.studio) }
    override func tearDown() async throws { ThemeStore.shared.select(theme); AppSettings.shared.recapOffers = true; LibraryStore.shared.removeFromHistory(show) }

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

    // MARK: On now

    static func page(_ now: Date) async -> OnNow.Page {
        let names: [(String, String, String, String?)] = [
            ("Harbor One FHD", "Movies", "The Lighthouse Keeper", "Movie"), ("Bay Sports 1", "Sports", "Harbor Grand Prix, live", "Sports"), ("City News", "News", "Evening News", "News"),
            ("Little Boats", "Kids", "The Brave Little Tug", "Children"), ("Dockside Drama", "Series", "A Very Long Programme Name That Does Not Fit On One Line Anywhere", "Series"),
            ("Wild Coast", "Documentary", "Seals of the North", "Documentary"), ("Tide Music", "Music", "Night Songs", nil), ("Kanal Eins", "General", "Abendschau", nil), ("Cinema Two", "Movies", "Fog", "Movie")]
        let channels = names.enumerated().map { OnNow.Channel(id: "\($0)", name: $1.0, group: $1.1, guideID: nil) }
        return OnNow.page(await OnNow.gather(OnNow.index(channels), mine: [channels[1]], at: now) { channel in
            guard let at = Int(channel.id) else { return [] }
            let start = now.addingTimeInterval(-60 * Double(5 + at * 4))
            return [OnNow.Programme(title: names[at].2, category: names[at].3, icon: nil, start: start, end: start.addingTimeInterval(4200)),
                    OnNow.Programme(title: "Next on \(names[at].0)", category: names[at].3, icon: nil, start: start.addingTimeInterval(4200), end: start.addingTimeInterval(7800))]
        }, at: now, isChild: false, before: [])
    }

    func testOnNowShowsProgrammes() async throws {
        let now = Date(), page = await Self.page(now)
        XCTAssertFalse(page.isEmpty); XCTAssertNotNil(page.top.first?.current)
        for (name, width, height) in [("small", 375.0, 1400.0), ("large", 440.0, 1400.0), ("side", 874.0, 402.0)] {
            try await draw("onnow-\(name)", ScrollView { OnNowPageView(page: page, now: now, logo: { _ in nil }, play: { _, _ in }, details: { _, _ in }) }.background(Color.canvas)
                .environment(\.verticalSizeClass, name == "side" ? .compact : .regular), width, height)
        }
    }

    func testTheGuideKeepsPicturesOnlyForToday() throws {
        let now = Date(timeIntervalSince1970: 1_798_335_000), form = DateFormatter()
        form.locale = Locale(identifier: "en_US_POSIX"); form.timeZone = TimeZone(secondsFromGMT: 0); form.dateFormat = "yyyyMMddHHmmss Z"
        func at(_ hours: Double) -> String { form.string(from: now.addingTimeInterval(hours * 3600)) }
        func programme(_ from: Double, _ to: Double, _ inside: String) -> String { "<programme start=\"\(at(from))\" stop=\"\(at(to))\" channel=\"a\"><title>T\(Int(from))</title>\(inside)</programme>" }
        let text = "<?xml version=\"1.0\"?><tv><channel id=\"a\"><display-name>A</display-name><icon src=\"https://x.test/logo.png\"/></channel>"
            + programme(-1, 1, "<icon src=\"https://x.test/a.jpg\"/><icon src=\"https://x.test/b.jpg\"/>") + programme(1, 2, "") + programme(2, 3, "<icon src=\"file:///etc/x\"/>") + programme(30, 31, "<icon src=\"https://x.test/far.jpg\"/>") + "</tv>"
        let guide = try XMLTVParser.parse(data: Data(text.utf8), now: now)
        let list = try XCTUnwrap(guide.programmes.values.first).sorted { $0.start < $1.start }
        XCTAssertEqual(list.map(\.icon), ["https://x.test/a.jpg", nil, nil, nil])
        XCTAssertEqual(try JSONDecoder().decode(EPGProgramme.self, from: JSONEncoder().encode(list[0])).icon, "https://x.test/a.jpg")
        // A guide kept by the version before has no pictures and still opens.
        var old = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(list[0])) as? [String: Any]); old["i"] = nil
        XCTAssertEqual(try JSONDecoder().decode(EPGProgramme.self, from: JSONSerialization.data(withJSONObject: old)).title, "T-1")
    }

    // MARK: Catch me up

    private var videos: [Video] {
        (1...10).map { Video(id: "\(show):1:\($0)", title: $0 == 3 ? "Episode 3" : "The \($0). Night", season: 1, episode: $0, thumbnail: "https://x.test/\($0).jpg",
                             overview: "Mara finds letter \($0) under the pier. She does not tell her brother. The ferry leaves without them.") }
    }
    private func watched(_ count: Int, daysAgo: Double) {
        LibraryStore.shared.removeFromHistory(show)
        Self.shows += 1; show = "tt\(Self.shows)"
        var entry = LibraryEntry(id: show, type: "series", name: "The Night Pier")
        let at = Date(timeIntervalSinceNow: -daysAgo * 86_400)
        for number in 1...count { entry.finish("\(show):1:\(number)", at: at.addingTimeInterval(Double(number - count) * 3600)) }
        entry.lastWatched = at
        LibraryStore.shared.merge(remote: [entry])
    }
    private func offer(going: Int?, isPlaying: Bool) async -> RecapOffer? {
        await RecapOffer.of(metaId: show, videos: videos, going: going.map { "\(show):1:\($0)" }, isPlaying: isPlaying)
    }

    func testTheOfferComesFromTheLibraryAfterALongBreak() async throws {
        watched(6, daysAgo: 40)
        let page = await offer(going: 7, isPlaying: false), player = await offer(going: 7, isPlaying: true)
        XCTAssertEqual(page?.recap.upTo.label, "S1 E6"); XCTAssertEqual(player?.recap.upTo.label, "S1 E6")
        let again = await offer(going: 4, isPlaying: true)
        XCTAssertEqual(again?.recap.upTo.label, "S1 E3", "nothing of the one that plays")
        AppSettings.shared.recapOffers = false
        let off = await offer(going: 7, isPlaying: false)
        XCTAssertNil(off)
        AppSettings.shared.recapOffers = true
        watched(6, daysAgo: 25)
        let soon = await offer(going: 7, isPlaying: true), line = await offer(going: 7, isPlaying: false)
        XCTAssertNil(soon); XCTAssertNotNil(line)
        watched(6, daysAgo: 3)
        let fresh = await offer(going: 7, isPlaying: false)
        XCTAssertNil(fresh)
    }

    /// Ticked today by hand: that is not a long break.
    func testATickOfTodayEndsTheBreak() async {
        watched(5, daysAgo: 60)
        LibraryStore.shared.setWatched(true, meta: MetaItem(id: show, type: "series", name: "The Night Pier"), videoIds: ["\(show):1:6"])
        let offer = await offer(going: 7, isPlaying: false)
        XCTAssertNil(offer)
    }

    func testTheRecapIsDrawn() async throws {
        watched(6, daysAgo: 120)
        let found = await offer(going: 7, isPlaying: false)
        let offer = try XCTUnwrap(found)
        try await draw("recap-small", RecapSheet(name: "The Night Pier", recap: offer.recap, goOn: {}), 375, 667)
        try await draw("recap-large", RecapSheet(name: "The Night Pier", recap: offer.recap), 440, 956)
        try await draw("recap-card", ZStack(alignment: .bottomTrailing) { Color.gray; RecapCard(offer: offer, open: {}, dismiss: {}).padding(20) }, 375, 300)
        var meta = MetaItem(id: show, type: "series", name: "The Night Pier"); meta.videos = videos
        try await draw("recap-line", RecapLine(meta: meta, going: videos[6]).padding(20).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top).background(Color.canvas), 375, 200)
    }

    // MARK: Watch order

    private func part(_ id: Int, _ name: String, _ kind: WatchStep.Kind, _ year: Int, _ episodes: Int?) -> WatchStep {
        WatchStep(id: "kitsu:9901280\(id)", name: name, kind: kind, format: kind == .extra ? "OVA" : "", year: year, date: "\(year)-04-01", episodes: episodes, isHere: id == 3)
    }
    func testTheWatchOrderIsDrawnWithWhatWasSeen() async throws {
        let library = LibraryStore.shared
        let steps = WatchOrder.byRelease([part(1, "The Lamp Lighters", .season, 2015, 3), part(2, "The Lamp Lighters: A Very Long Winter by the Old Harbor", .extra, 2016, 2), part(3, "The Lamp Lighters Season 2", .season, 2018, 24), part(4, "The Lamp Lighters the Movie: Before the First Light", .film, 2020, 1)], hidesAdult: true)
        defer { for step in steps { library.removeFromHistory(step.id) } }
        library.setWatched(true, meta: steps[0].meta, videoIds: (1...3).map { "\(steps[0].id):\($0)" })
        library.setWatched(true, meta: steps[2].meta, videoIds: (1...5).map { "\(steps[2].id):\($0)" })
        XCTAssertTrue(steps[0].seen().isAll); XCTAssertEqual(steps[2].seen().count, 5); XCTAssertFalse(steps[2].seen().isAll); XCTAssertEqual(steps[1].seen().count, 0)
        for (name, width) in [("small", 375.0), ("large", 440.0)] {
            try await draw("order-\(name)", NavigationStack { ScrollView { WatchOrderRow(title: "Watch order", steps: steps, story: ["kitsu:99012804", "kitsu:99012801", "kitsu:99012803"]).padding(.top, 20) }.background(Color.canvas) }, width, 420)
        }
    }
}
