import CryptoKit
import XCTest
@testable import Harbor

/// An add-on marked 18+ that a grown-up's Home had asked answers only when a child is watching (BUG 971).
@MainActor
final class ChildLateAnswerTests: XCTestCase {
    private actor Gate {
        var shut = true, asked = 0
        func open() { shut = false }
        func pass() async { asked += 1; while shut { try? await Task.sleep(for: .milliseconds(10)) } }
    }
    private var settings: AppSettings { .shared }

    private func run(_ what: String, _ change: (_ grownUp: String, _ child: String) -> Void) async throws {
        let gate = Gate()
        let server = try await LocalServer { request in
            if request.path.hasSuffix("/manifest.json") {
                return (200, """
                {"id":"made.up.marked","name":"Made-up marked","version":"1.0.0","types":["movie"],"resources":["catalog"],
                 "behaviorHints":{"adult":true},"catalogs":[{"type":"movie","id":"top","name":"Top"}]}
                """)
            }
            await gate.pass()
            return (200, "{\"metas\":[\((0..<12).map { "{\"id\":\"tt99100\($0)\",\"type\":\"movie\",\"name\":\"Marked \($0)\"}" }.joined(separator: ","))]}")
        }
        let before = settings.activeProfileID
        let grownUp = settings.addProfile(name: "Made-up grown-up").id, child = settings.addProfile(name: "Made-up child", isKid: true).id
        defer { settings.switchProfile(to: before); [grownUp, child].forEach(settings.deleteProfile); server.stop() }
        settings.switchProfile(to: grownUp)
        settings[.showAdult] = true
        try await AddonStore.shared.install(manifestURL: "\(server.root)/marked/manifest.json")
        let home = HomeModel(catalog: { _ in HomeRowCatalog.addonSpecs(dedupAgainst: nil) })
        home.start()
        func marked() -> Bool { home.specs.contains { $0.subtitle == "Made-up marked" } || home.sections.contains { ($0.items ?? []).contains { $0.title.hasPrefix("Marked") } } || home.hero.contains { $0.title.hasPrefix("Marked") } }
        for _ in 0..<200 where await gate.asked == 0 { try await Task.sleep(for: .milliseconds(20)) }
        let asked = await gate.asked
        XCTAssertGreaterThan(asked, 0, "the control: it was asked, \(what)")
        XCTAssertTrue(marked(), "the control: its row waits, \(what)")
        change(grownUp, child)
        await gate.open()
        for _ in 0..<100 where marked() { try await Task.sleep(for: .milliseconds(5)) }
        for _ in 0..<100 {
            XCTAssertFalse(marked(), what)
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertTrue(ParentalGate.isActive)
    }
    func testAChildIsPicked() async throws { try await run("picked") { _, child in settings.switchProfile(to: child) } }
    func testTheOpenProfileIsMadeAChilds() async throws {
        try await run("made a child's") { _, _ in
            var held = settings.activeProfile
            held.isKid = true
            settings.updateProfile(held)
        }
    }

    // MARK: Names that came by other ways

    private func people(_ body: (_ grownUp: String, _ child: String) async throws -> Void) async throws {
        let before = settings.activeProfileID
        let grownUp = settings.addProfile(name: "Made-up grown-up").id, child = settings.addProfile(name: "Made-up child", isKid: true).id
        defer { RemoteOpener.shared.cancel(); settings.switchProfile(to: before); [grownUp, child].forEach(settings.deleteProfile) }
        settings.switchProfile(to: grownUp)
        try await body(grownUp, child)
    }
    private func said() -> String { "\(RemoteOverlay.shared.opening?.title ?? "") \(RemoteOverlay.shared.opening?.poster?.absoluteString ?? "") \(RemoteOverlay.shared.notice ?? "")" }
    private func send() {
        RemoteOpener.shared.open(type: .movie, id: "tt99900001", title: "Marked film", poster: "https://image.tmdb.org/marked.jpg", videoID: nil, position: nil)
    }

    /// A phone in a grown-up's profile sends a title to the TV while a child is watching there.
    func testATitleAPhoneSends() async throws {
        try await people { _, child in
            send()
            XCTAssertTrue(said().contains("Marked film"), "the control: a grown-up reads what is being looked for")
            RemoteOpener.shared.cancel()
            settings.switchProfile(to: child)
            send()
            XCTAssertNotNil(RemoteOverlay.shared.opening)
            for _ in 0..<1500 where RemoteOverlay.shared.opening != nil {
                XCTAssertFalse(said().lowercased().contains("marked"), said())
                try await Task.sleep(for: .milliseconds(20))
            }
            XCTAssertNil(RemoteOverlay.shared.opening)
            XCTAssertNotNil(RemoteOverlay.shared.notice, "it says that it can't be played")
            XCTAssertFalse(said().lowercased().contains("marked"), said())
        }
    }
    /// An ordinary one that suits a child still goes on to be played there.
    func testATitleThatSuitsAChild() async throws {
        let address = "\(CinemetaClient.base)/meta/movie/tt99900002.json"
        let key = SHA256.hash(data: Data(address.utf8)).map { String(format: "%02x", $0) }.joined()
        DiskCache.http.write(key, Data(#"{"meta":{"id":"tt99900002","type":"movie","name":"Kind film","genres":["Family"]}}"#.utf8))
        defer { DiskCache.http.remove(key) }
        try await people { _, child in
            settings.switchProfile(to: child)
            RemoteOpener.shared.open(type: .movie, id: "tt99900002", title: "Kind film", poster: nil, videoID: nil, position: nil)
            for _ in 0..<1500 where RemoteOverlay.shared.opening != nil { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertEqual(RemoteOverlay.shared.notice, "No source for \u{201C}Kind film\u{201D} could be started automatically.", "let through, and there is no add-on here to play it")
        }
    }
    /// It was sent for a grown-up, and a child is picked while it is looked for or right after it wasn't found.
    func testAChildIsPickedWhileATitleIsLookedFor() async throws {
        try await people { grownUp, child in
            send()
            settings.switchProfile(to: child)
            XCTAssertFalse(said().contains("Marked"), said())
            settings.switchProfile(to: grownUp)
            send()
            for _ in 0..<1500 where RemoteOverlay.shared.opening != nil { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertTrue(said().contains("Marked film"), "the control: a grown-up reads why not")
            settings.switchProfile(to: child)
            XCTAssertFalse(said().contains("Marked"), said())
        }
    }
    /// A row added by hand whose folder only holds a list of an add-on marked 18+, or of one that isn't there.
    func testAFolderOfAMarkedAddon() async throws {
        let server = try await LocalServer { request in
            let adult = request.path.hasPrefix("/marked/")
            return (200, """
            {"id":"made.up.\(adult ? "marked" : "plain")","name":"Made-up","version":"1.0.0","types":["movie"],"resources":["catalog"],
             "behaviorHints":{"adult":\(adult)},"catalogs":[{"type":"movie","id":"top","name":"Top"}]}
            """)
        }
        defer { server.stop() }
        func folder(_ name: String, _ addons: [String]) -> String {
            "{\"id\":\"\(name)\",\"title\":\"\(name)\",\"tileShape\":\"POSTER\",\"catalogSources\":[" + addons.map { "{\"addonId\":\"made.up.\($0)\",\"type\":\"movie\",\"catalogId\":\"top\"}" }.joined(separator: ",") + "]}"
        }
        let row = try XCTUnwrap(HomeSources.parse("{\"id\":\"mine\",\"title\":\"Mine\",\"folders\":[\(folder("a", ["marked"])),\(folder("b", ["plain"])),\(folder("c", ["marked", "plain"])),\(folder("d", ["gone"]))]}").first)
        try await people { grownUp, _ in
            settings[.showAdult] = true
            for name in ["marked", "plain"] { try await AddonStore.shared.install(manifestURL: "\(server.root)/\(name)/manifest.json") }
            XCTAssertEqual(row.shownFolders.map(\.id), ["a", "b", "c", "d"], "a grown-up sees all")
            var held = settings.activeProfile
            held.isKid = true
            settings.updateProfile(held)
            XCTAssertEqual(row.shownFolders.map(\.id), ["b", "c"])
            XCTAssertEqual(row.folders[3].feeds[0].name, "Titles")
        }
    }
    /// What Home kept for its next start under a grown-up isn't shown once the profile is a child's, though the rows have the same names.
    func testWhatHomeKept() async throws {
        try await people { _, _ in
            func spec(_ answers: Bool) -> HomeRowSpec {
                HomeRowSpec(id: "made-up-row", title: "Made-up", kind: .titles) {
                    if answers { return (0..<12).map { MediaItem(id: "tt99200\($0)", type: .movie, title: "Marked \($0)") } }
                    try await Task.sleep(for: .seconds(60)); return []
                }
            }
            @MainActor func marked(_ home: HomeModel) -> Bool { home.sections.contains { ($0.items ?? []).contains { $0.title.hasPrefix("Marked") } } || home.hero.contains { $0.title.hasPrefix("Marked") } }
            let home = HomeModel(catalog: { _ in [spec(true)] })
            home.start()
            for _ in 0..<200 where !marked(home) { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertTrue(marked(home))
            try await Task.sleep(for: .seconds(3))
            let again = HomeModel(catalog: { _ in [spec(false)] })
            again.start()
            XCTAssertTrue(marked(again), "the control: it was kept")
            var held = settings.activeProfile
            held.isKid = true
            settings.updateProfile(held)
            let child = HomeModel(catalog: { _ in [spec(false)] })
            child.start()
            XCTAssertFalse(marked(child))
        }
    }
}
