import SwiftUI
import XCTest
@testable import Harbor

/// The radio's page, bar and player on the iPhone, with made-up stations. Nothing plays: no address here can be reached.
@MainActor
final class RadioPagesTests: XCTestCase {
    private var kept = StationBook(), theme: ThemePreset!
    override func setUp() async throws { kept = RadioStore.shared.book; theme = ThemeStore.shared.preset; RadioStore.shared.set(StationBook()) }
    override func tearDown() async throws { RadioStore.player.stop(); RadioStore.shared.set(kept); ThemeStore.shared.select(theme) }

    nonisolated private func id(_ n: Int) -> String { String(format: "00000000-0000-4000-8000-%012d", n) }
    private let names = ["Harbor Jazz", "Radio Kestrel 104.7 with a very long name that never seems to end", "Night Ferry", "Anchor News", "Tide FM", "Old Pier Classics", "Sail Away", "Lamp Room", "Deck Eight", "Gull"]
    private var directory: StationDirectory {
        let names = names, id = id
        return StationDirectory(defaults: UserDefaults(suiteName: "radio-pages-\(UUID())")!, now: { Date() }) { url, _ in
            if url.path == "/json/servers" { return Data(#"[{"name":"de1.api.radio-browser.info"}]"#.utf8) }
            if url.path.contains("countries") || url.path.contains("languages") { return Data(#"[{"name":"Germany","iso_3166_1":"DE","iso_639":"de","stationcount":900},{"name":"Japan","iso_3166_1":"JP","iso_639":"ja","stationcount":300}]"#.utf8) }
            let rows: [[String: Any]] = names.enumerated().map { n, name in
                ["stationuuid": id(n + 1), "name": name, "url_resolved": "https://stream.example/\(n)", "url": "https://stream.example/\(n)", "favicon": "", "tags": "jazz,smooth", "countrycode": "DE",
                 "country": "Germany", "language": "german", "codec": "MP3", "bitrate": 128, "lastcheckok": 1, "votes": 10, "clickcount": 50 - n]
            }
            return try JSONSerialization.data(withJSONObject: rows)
        }
    }
    private func station(_ n: Int) -> Station { Station(id: id(n), name: names[n - 1], url: "https://stream.example/\(n)", country: "DE", tags: ["jazz"]) }

    func testFavoritesAreKeptAndAnotherPersonStopsIt() async {
        let store = RadioStore.shared
        store.toggleFavorite(station(1))
        XCTAssertEqual(RadioStore().favorites.map(\.name), ["Harbor Jazz"], "still there after a restart")
        Task { await RadioStore.player.play(station(2)) }
        for _ in 0..<100 where RadioStore.player.station == nil { try? await Task.sleep(for: .milliseconds(10)) }
        XCTAssertNotNil(RadioStore.player.station)
        RadioStore.useActiveProfile()
        XCTAssertNil(RadioStore.player.station)
        XCTAssertEqual(RadioStore.shared.favorites.map(\.name), ["Harbor Jazz"])
        store.toggleFavorite(station(1))
    }

    /// A grown-up's own profile becomes a child's while the radio plays.
    func testItStopsForTheChildTheOpenProfileBecame() async throws {
        let people = ProfileStore.shared, before = people.active
        defer { people.update(before) }
        Task { await RadioStore.player.play(station(2)) }
        for _ in 0..<100 where RadioStore.player.station == nil { try? await Task.sleep(for: .milliseconds(10)) }
        XCTAssertNotNil(RadioStore.player.station)
        var renamed = before; renamed.name = "Made-up name"
        people.update(renamed)
        XCTAssertNotNil(RadioStore.player.station, "a new name stops nothing")
        var child = before; child.kid = KidSettings()
        people.update(child)
        XCTAssertTrue(KidsGate.isActive)
        XCTAssertNil(RadioStore.player.station)
    }

    func testThePagesAreDrawnInEveryLook() async throws {
        for n in 1...3 { RadioStore.shared.toggleFavorite(station(n)) }
        let model = RadioModel(directory: directory, isChild: { false })
        model.reload(); await model.settled(); await model.loadChoices()
        XCTAssertEqual(model.stations.count, 10); XCTAssertFalse(model.countries.isEmpty)
        for look in ThemePreset.allCases where look == .studio || look == theme || look == ThemePreset.allCases.last {
            ThemeStore.shared.select(look)
            for (size, width, height) in [("small", 375.0, 667.0), ("large", 440.0, 956.0)] {
                try await draw("radio-\(look)-\(size)", NavigationStack { RadioView(model: model).harborBackground() }, width, height)
            }
        }
        try await draw("radio-ipad", NavigationStack { RadioView(model: model).harborBackground() }, 1024, 768)
        try await draw("radio-countries", NavigationStack { RadioChoicePage(choice: .country, model: model) }, 393, 852)
        Task { await RadioStore.player.play(station(2)) }
        for _ in 0..<100 where RadioStore.player.station == nil { try? await Task.sleep(for: .milliseconds(10)) }
        try await draw("radio-bar", VStack { Spacer(); RadioBar() }.harborBackground(), 393, 200)
        try await draw("radio-player-small", RadioPlayerView(), 375, 667)
        try await draw("radio-player-sideways", RadioPlayerView(), 852, 393)
        let broken = RadioModel(directory: StationDirectory(defaults: UserDefaults(suiteName: "radio-pages-\(UUID())")!) { _, _ in throw URLError(.notConnectedToInternet) }, isChild: { false })
        broken.reload(); await broken.settled()
        XCTAssertNotNil(broken.error)
        try await draw("radio-offline", NavigationStack { RadioView(model: broken).background(Color.canvas) }, 393, 852)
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
