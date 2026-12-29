import SwiftUI
import XCTest
@testable import Harbor

/// The radio's page on the TV, with made-up stations. Nothing plays: no address here can be reached.
@MainActor
final class RadioPagesTVTests: XCTestCase {
    private var kept = StationBook()
    override func setUp() async throws { kept = RadioShelf.book; RadioShelf.book = StationBook() }
    override func tearDown() async throws { RadioShelf.player.stop(); RadioShelf.book = kept }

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
    private func start(_ n: Int) async {
        Task { await RadioShelf.player.play(station(n)) }
        for _ in 0..<100 where RadioShelf.player.station == nil { try? await Task.sleep(for: .milliseconds(10)) }
        XCTAssertNotNil(RadioShelf.player.station)
    }

    func testAFilmAndAnotherPersonStopIt() async {
        await start(1)
        RadioShelf.makeWay()
        XCTAssertNil(RadioShelf.player.station)
        await start(2)
        NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
        for _ in 0..<100 where RadioShelf.player.station != nil { try? await Task.sleep(for: .milliseconds(10)) }
        XCTAssertNil(RadioShelf.player.station)
    }

    func testThePagesAreDrawn() async throws {
        let model = RadioModel(directory: directory, isChild: { false })
        model.reload(); await model.settled()
        XCTAssertEqual(model.stations.count, 10)
        try await draw("radio-tv-empty", NavigationStack { RadioView(model: model) })
        for n in 1...3 { RadioShelf.toggleFavorite(station(n)) }
        XCTAssertEqual(RadioShelf.favorites.count, 3)
        await start(2)
        try await draw("radio-tv", NavigationStack { RadioView(model: model) })
    }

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
}
