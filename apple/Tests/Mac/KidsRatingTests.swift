import XCTest

/// "Movies rated G", as the page says. What has no rating isn't for children (BUG 581).
@MainActor
final class KidsRatingTests: XCTestCase {
    override func setUp() async throws {
        // 1 is rated G, 2 PG, 3 not at all, 4 can't be looked up, 5 "NR" and 6 PG-13.
        TMDB.answers = ["/search/collection": ["results": [["id": 9]]]]
        for (id, rating) in [1: "G", 2: "PG", 5: "NR", 6: "PG-13"] {
            TMDB.answers["/movie/\(id)/release_dates"] = ["results": [["iso_3166_1": "US", "release_dates": [["certification": ""], ["certification": rating]]]]]
        }
        TMDB.answers["/movie/3/release_dates"] = ["results": [[String: Any]]()]
        // Of the shows 7 has no rating and is one for families, 9 has none and isn't, 8 can't be looked up.
        for id in [7, 9] { TMDB.answers["/tv/\(id)/content_ratings"] = ["results": [[String: Any]]()] }
        TMDB.answers["/tv/7"] = ["genres": [["id": 16], ["id": 10751]]]; TMDB.answers["/tv/9"] = ["genres": [["id": 16], ["id": 35]]]
        TMDB.parts = (1...6).map { MetaItem(id: "tmdb:\($0)", type: "movie", name: "\($0)", released: "2001-01-01") }
        TMDB.answers["/search/multi"] = ["results": (1...9).map { ["id": $0, "genre_ids": $0 == 9 ? [16, 35] : [10751], "media_type": $0 > 6 ? "tv" : "movie"] as [String: Any] }]
    }
    override func tearDown() async throws { TMDB.answers = [:]; HTTP.list = { _ in [] }; TMDB.key = "key"; ProfileStore.shared.hasGrownUpPin = false; ProfileStore.shared.active = Profile() }

    private func world(age: Int) async -> [String] {
        ProfileStore.shared.active = Profile(kid: KidSettings(age: age))
        return ((try? await KidsCatalog.items(of: KidsCatalog.franchises.first { $0.id == "shrek" }!)) ?? []).map(\.name)
    }
    private func search(age: Int) async -> [String] {
        ProfileStore.shared.active = Profile(kid: KidSettings(age: age))
        return await KidsGate.search("a").map(\.name)
    }

    func testAWorldForUnderSevens() async {
        for age in [3, 5] { let names = await world(age: age); XCTAssertEqual(names, ["1"]) }
    }
    /// Only Pokemon has something here: its shows.
    func testOnlyWorldsWithSomethingInThemAreShown() async {
        let answers = TMDB.answers
        func worlds(age: Int) async -> [String] {
            ProfileStore.shared.active = Profile(kid: KidSettings(age: age))
            var shown: [String] = []
            await KidsCatalog.worlds { shown = $0.map(\.id) }
            return shown
        }
        TMDB.answers = [:]
        var shown = await worlds(age: 5)
        XCTAssertEqual(shown, [], "no connection")
        TMDB.answers = answers
        TMDB.answers["/search/tv"] = ["results": [["id": 7, "media_type": "tv"]]]
        TMDB.parts = [MetaItem(id: "tmdb:2", type: "movie", name: "2", released: "2001-01-01")]
        shown = await worlds(age: 5)
        XCTAssertEqual(shown, ["pokemon"])
        // LEGO's failed then, so it is looked into again (BUG 942).
        TMDB.answers["/search/keyword"] = ["results": [["id": 3, "name": "lego"]]]
        TMDB.answers["/tv/120/content_ratings"] = ["results": [["iso_3166_1": "US", "rating": "TV-Y"]]]
        HTTP.list = { $0.path.hasSuffix("/tv") ? [["id": 120, "name": "120", "poster_path": "/p", "first_air_date": "2001-01-01"]] : [] }
        shown = await worlds(age: 5)
        XCTAssertEqual(shown, ["pokemon", "lego"])
        shown = await worlds(age: 7)
        XCTAssertEqual(shown, KidsCatalog.franchises.map(\.id))
    }

    func testAWorldFromSeven() async {
        let names = await world(age: 7)
        XCTAssertEqual(names, ["1", "2"])
    }
    func testSearchForUnderSevens() async {
        let names = await search(age: 5)
        XCTAssertEqual(names, ["1", "7"])
    }
    func testSearchFromSeven() async {
        let names = await search(age: 7)
        XCTAssertEqual(names, ["1", "2", "7"])
    }

    // MARK: Rows

    /// Made-up films 101 to 107 and shows 111 to 115, with the rating TMDB has for each. 115 isn't made for children.
    private let films = [101: "NR", 102: "G", 103: "PG", 104: "PG-13", 105: "R", 106: "", 107: "Unrated"]
    private let shows = [111: "TV-Y", 112: "NR", 113: "TV-PG", 114: "TV-MA", 115: ""]
    /// TMDB: "NR" comes before G in its order. `keeps`: whether it holds itself to the limits it is asked for.
    private func pretendTMDB(keeps: Bool) {
        TMDB.answers["/search/keyword"] = ["results": [["id": 3, "name": "lego"]]]
        for (id, rating) in films { TMDB.answers["/movie/\(id)/release_dates"] = ["results": [["iso_3166_1": "US", "release_dates": [["certification": rating]]]]] }
        for (id, rating) in shows {
            TMDB.answers["/tv/\(id)/content_ratings"] = ["results": [["iso_3166_1": "US", "rating": rating]]]
            TMDB.answers["/tv/\(id)"] = ["genres": [["id": id == 115 ? 18 : 10762]]]
        }
        let films = films, shows = shows, order = ["NR", "G", "PG", "PG-13", "R", "NC-17"]
        HTTP.list = { url in
            func asked(_ name: String) -> Int? { url.queryItems?.first { $0.name == name }?.value.flatMap(order.firstIndex) }
            let isMovie = url.path.hasSuffix("/movie")
            return (isMovie ? films : shows).sorted { $0.key < $1.key }.filter { _, rating in
                guard keeps, isMovie else { return true }
                guard let place = order.firstIndex(of: rating) else { return false }
                return place >= asked("certification.gte") ?? 0 && place <= asked("certification.lte") ?? 9
            }.map { ["id": $0.key, "title": "\($0.key)", "poster_path": "/p", "backdrop_path": "/b", "release_date": "2001-01-01"] }
        }
    }
    private func rows(age: Int) async -> Set<String> {
        ProfileStore.shared.active = Profile(kid: KidSettings(age: age))
        var out = Set<String>()
        for rail in KidsCatalog.rails(age: age) { out.formUnion(await HomeTMDB.list(rail.source).map(\.name)) }
        out.formUnion(await KidsCatalog.hero(age: age).map(\.name))
        out.formUnion(((try? await KidsCatalog.items(of: KidsCatalog.franchises.first { $0.id == "lego" }!)) ?? []).map(\.name))
        return out
    }
    func testNoRowHoldsAFilmWithoutARating() async {
        pretendTMDB(keeps: true)
        let films = await rows(age: 7).filter { $0 < "110" }
        XCTAssertEqual(films, ["102", "103"])
        let small = await rows(age: 5).filter { $0 < "110" }
        XCTAssertEqual(small, ["102"])
    }
    /// TMDB takes no limit for shows, and may read the one for films in its own way.
    func testRowsDoNotLeanOnTMDB() async {
        pretendTMDB(keeps: false)
        var names = await rows(age: 7)
        XCTAssertEqual(names, ["102", "103", "111", "112", "113"])
        names = await rows(age: 5)
        XCTAssertEqual(names, ["102", "111", "112"])
    }
    func testTheLimitHasALowerEnd() {
        for age in KidsGate.ages { XCTAssertEqual(KidsGate.source("movie", age: age).query["certification.gte"], "G") }
    }
    /// A festival's "NR" says nothing, and of two ratings the stricter one counts.
    func testAFilmWithSeveralRatings() async {
        pretendTMDB(keeps: false)
        for (id, ratings) in [101: ["NR", "PG"], 102: ["PG", "PG-13"]] {
            TMDB.answers["/movie/\(id + 100)/release_dates"] = ["results": [["iso_3166_1": "US", "release_dates": ratings.map { ["certification": $0] }]]]
        }
        let kept = await KidsGate.allowed([201, 202].map { MetaItem(id: "tmdb:\($0)", type: "movie", name: "\($0)") }, age: 7, key: "key")
        XCTAssertEqual(kept.map(\.name), ["201"])
    }
}
