import XCTest

/// A world that didn't load said it was empty (BUG 942). It says so now, and only an empty one is empty.
@MainActor
final class KidsWorldTests: XCTestCase {
    private struct Broken: Error {}

    override func setUp() async throws { ProfileStore.shared.active = Profile(kid: KidSettings(age: 7)) }
    override func tearDown() async throws {
        TMDB.answers = [:]; TMDB.parts = []; TMDB.partsFail = false; HTTP.list = { _ in [] }; ProfileStore.shared.active = Profile()
    }

    /// The names of what a world shows, or nothing when it says that it didn't load.
    private func world(_ id: String) async -> [String]? {
        try? await KidsCatalog.items(of: KidsCatalog.franchises.first { $0.id == id }!).map(\.name)
    }
    private func film(_ id: Int, rated rating: String?) -> MetaItem {
        if let rating { TMDB.answers["/movie/\(id)/release_dates"] = ["results": [["iso_3166_1": "US", "release_dates": [["certification": rating]]]]] }
        return MetaItem(id: "tmdb:\(id)", type: "movie", name: "\(id)", released: "2001-01-01")
    }
    private let nothing = ["results": [[String: Any]]()]
    private let lego = ["results": [["id": 3, "name": "lego"] as [String: Any]]]

    func testNoConnection() async {
        for id in ["shrek", "pokemon", "lego"] {
            do {
                let items = try await KidsCatalog.items(of: KidsCatalog.franchises.first { $0.id == id }!)
                XCTFail("\(id) answers with \(items.count) titles")
            } catch { XCTAssertEqual((error as? URLError)?.code, .timedOut, id) }
        }
    }
    func testAnEmptyWorldIsNoFailure() async {
        TMDB.answers = ["/search/collection": nothing, "/search/movie": nothing, "/search/tv": nothing, "/search/keyword": nothing]
        for id in ["shrek", "pokemon", "lego"] { let names = await world(id); XCTAssertEqual(names, [], id) }
        TMDB.answers["/search/keyword"] = lego
        let names = await world("lego")
        XCTAssertEqual(names, [], "neither films nor shows")
    }
    /// All of it is known, and none of it is for a child.
    func testAWorldForOlderOnesIsNoFailure() async {
        TMDB.answers = ["/search/collection": ["results": [["id": 9]]]]
        TMDB.parts = [film(7201, rated: "R")]
        let names = await world("shrek")
        XCTAssertEqual(names, [])
    }
    func testACollectionThatDoesNotCome() async {
        TMDB.answers = ["/search/collection": ["results": [["id": 9]]]]
        TMDB.partsFail = true
        let names = await world("shrek")
        XCTAssertNil(names)
    }
    func testOnePartThatFailedIsLeftOut() async {
        TMDB.answers = ["/search/tv": ["results": [["id": 7211, "media_type": "tv"]]], "/tv/7211/content_ratings": ["results": [["iso_3166_1": "US", "rating": "TV-Y"]]]]
        var names = await world("pokemon")
        XCTAssertEqual(names, ["7211"], "the shows came, the films didn't")
        TMDB.answers["/search/tv"] = nothing
        names = await world("pokemon")
        XCTAssertNil(names, "no shows, and nobody knows about the films")
    }
    func testAKeywordWithoutItsFilms() async {
        TMDB.answers = ["/search/keyword": lego, "/tv/7221/content_ratings": ["results": [["iso_3166_1": "US", "rating": "TV-Y"]]]]
        var shows: [[String: Any]] = [["id": 7221, "name": "7221", "poster_path": "/p", "first_air_date": "2001-01-01"]]
        HTTP.list = { if $0.path.hasSuffix("/movie") { throw Broken() }; return shows }
        var names = await world("lego")
        XCTAssertEqual(names, ["7221"])
        shows = []
        names = await world("lego")
        XCTAssertNil(names)
    }
    /// The titles came, but not one rating. Nothing may be shown then, and that isn't an empty world either.
    func testNoRatingCouldBeLookedUp() async {
        TMDB.answers = ["/search/collection": ["results": [["id": 9]]], "/search/keyword": lego]
        TMDB.parts = [film(7231, rated: nil), film(7232, rated: nil)]
        HTTP.list = { $0.path.hasSuffix("/movie") ? [["id": 7233, "title": "7233", "poster_path": "/p", "release_date": "2001-01-01"]] : [] }
        for id in ["shrek", "lego"] { let names = await world(id); XCTAssertNil(names, id) }
        TMDB.parts.append(film(7234, rated: "G"))
        let names = await world("shrek")
        XCTAssertEqual(names, ["7234"], "what isn't known stays out")
    }
    func testAWorldThatWasLeftIsNoFailure() async {
        for id in ["shrek", "pokemon", "lego"] {
            let load = Task { try await KidsCatalog.items(of: KidsCatalog.franchises.first { $0.id == id }!) }
            load.cancel()
            do { _ = try await load.value; XCTFail(id) } catch { XCTAssert(error is CancellationError, "\(id): \(error)") }
        }
    }
}
