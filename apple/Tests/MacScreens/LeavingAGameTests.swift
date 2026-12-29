import XCTest

/// A game's page that is left while its add-on is still looking for the stream.
@MainActor
final class LeavingAGameTests: XCTestCase {
    private let game = SportsGame()

    /// The page's own Watch, with a source of an add-on that answers after `AddonClient.wait`.
    private func watch() async throws -> GamePage {
        PlayerPresenter.shared.played = []
        let found = await SportsAddonSources.sources(for: game)
        let page = GamePage()
        page.play(try XCTUnwrap(found.first))
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(page.starting, found.first?.id)
        return page
    }

    func testNothingStartsAfterThePageWasLeft() async throws {
        let page = try await watch()
        page.leave()
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(PlayerPresenter.shared.played, [])
        XCTAssertNil(page.playError)
        XCTAssertNil(page.starting)
    }

    func testItStartsForSomebodyWhoStays() async throws {
        let page = try await watch()
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(PlayerPresenter.shared.played, ["Arsenal vs Chelsea"])
        XCTAssertNil(page.starting)
    }

    func testAFailureIsStillSaidToSomebodyWhoStays() async throws {
        AddonClient.works = false
        defer { AddonClient.works = true }
        let page = try await watch()
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertNotNil(page.playError)
        XCTAssertNil(page.starting)
    }
}

// MARK: What SportsAddonSources.swift and the page ask of the rest of Pier

struct Hints { var adult: Bool?, configurationRequired: Bool?, requestHeaders: [String: String]? }
struct CatalogExtraDef { var name: String, isRequired: Bool, options: [String]? }
struct CatalogDef { var id: String, type: String, name: String?; var extra: [CatalogExtraDef] = []; func supports(_ name: String) -> Bool { false } }
struct Manifest { var id = "sports", name = "Sports"; var behaviorHints: Hints?; var catalogs = [CatalogDef(id: "live", type: "tv", name: nil)] }
struct Addon { var transportUrl = "https://addon.invalid"; var manifest = Manifest() }
struct MetaItem { var id: String, name: String, released: String?, logo: String?, poster: String? }
struct AddonStream { var name: String?, url: String?, behaviorHints: Hints? }

@MainActor final class AddonStore { static let shared = AddonStore(); let active = [Addon()] }

enum AddonClient {
    nonisolated(unsafe) static var works = true
    static func catalog(_ addon: Addon, type: String, id: String, extra: [(String, String)]) async throws -> [MetaItem] {
        [MetaItem(id: "g", name: "Arsenal vs Chelsea", released: nil, logo: nil, poster: nil)]
    }
    /// Slow, and one that had its answer just as the page was left: it says nothing about being called off.
    static func streams(_ addon: Addon, type: String, id: String) async throws -> [AddonStream] {
        await withCheckedContinuation { done in DispatchQueue.global().asyncAfter(deadline: .now() + 0.25) { done.resume() } }
        return [AddonStream(name: "HD", url: works ? "https://stream.invalid/a.m3u8" : nil, behaviorHints: nil)]
    }
}

struct SportsPattern {
    let text: String
    init(_ text: String, caseInsensitive: Bool) { self.text = text }
    func test(_ s: String) -> Bool { s.range(of: text, options: [.regularExpression, .caseInsensitive]) != nil }
}
struct SportsGame {
    struct Side { var name: String, abbr: String }
    struct Context { var name: String? }
    var home = Side(name: "Arsenal", abbr: "ARS"), away = Side(name: "Chelsea", abbr: "CHE")
    var context: Context?, start: Date?, group = "", broadcasts: [String] = [], title = "Arsenal vs Chelsea"
}
struct SportsEventEvidence {
    struct Result { var conflict = false, both = false, numberMatch = false }
    let game: SportsGame
    func check(_ title: String) -> Result { Result(both: title.contains(game.home.name) && title.contains(game.away.name)) }
    static func normalize(_ s: String) -> String { s.lowercased() }
}
enum SportsChannelMatcher { static func normalize(_ s: String) -> String { s.lowercased() } }
enum DateParsing { static func parse(_ s: String) -> Date? { nil } }
enum SportsWatchError: LocalizedError { case nothingPlayable(String) }
struct SportsWatchSource {
    enum Kind { case addon }
    var id: String, title: String, detail: String, kind: Kind, logo: URL?, isExact: Bool
    var play: @MainActor () async throws -> Void
}
struct PlaybackRequest { var url: URL, headers: [String: String], title: String, subtitle: String?, isLive: Bool }
@MainActor final class PlayerPresenter {
    static let shared = PlayerPresenter()
    var played: [String] = []
    func play(_ request: PlaybackRequest) { played.append(request.title) }
}
extension Error { var plainWords: String { "It didn't work." } }
