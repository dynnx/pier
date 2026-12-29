import XCTest
@testable import Harbor

/// The same cases as the computer's `read-on.test.ts`.
final class ReadOnTests: XCTestCase {
    private func after(_ end: String?, start: String? = nil, latest: Int? = nil, over: Bool = false, _ season: Int, only: Bool = false) -> Int? {
        ReadOn.chapter(.init(animeStart: start, animeEnd: end, latest: latest, isComplete: over), after: season, isOnly: only)
    }
    func testTheChapterComesFromTheSeasonsOwnWords() {
        let start = "Vol 1, Chap 1 (S1) / Vol 7, Chap 61 (S2)", end = "Vol 7, Chap 60 (S1) / Vol 9, Chap 80 (S2)"
        XCTAssertEqual(after(end, start: start, 1), 61); XCTAssertEqual(after(end, start: start, 2), 81); XCTAssertNil(after(end, start: start, 3)); XCTAssertNil(after(nil, 1, only: true))
        XCTAssertEqual(after("Chap 54 Page 4 (S1) / Chap 97 (S2)", 1), 54)
        XCTAssertEqual(after("Vol 12, Chap 99", start: "Vol 1, Chap 1", 1, only: true), 100); XCTAssertNil(after("Vol 12, Chap 99", start: "Vol 1, Chap 1", 1))
    }
    func testAnythingUnclearNamesNoChapter() {
        for end in ["Vol 18, Chap 71 (S3P1) / Vol 22, Chap 90 (S3P2)", "Vol 8, Chap 33 (S1 + OVA 1)", "Vol 12, Chap 107 (Abridged after Chap 59/EP25 with a changed ending, Skips Chap 108)", "Chap 60 (S1) / Chap 64 (S1)",
                    "Chap 60-62 (S1)", "Chap 60 (S1) / something new", "Vol 5 (S1)", "Chap 60 (Movie 1)", "~Chap 60 (S1)", "", "Chap 60.5 (S1)", "Vol 3, Chap 5 (S1)", "Chap 99999999999999999999 (S1)"] {
            for season in [1, 3] { XCTAssertNil(after(end, season, only: true), end) }
        }
        XCTAssertNil(after("Chap 60 (S1) / Chap 90 (S2)", start: "Chap 1 (S1) / Chap 70 (S2)", 1)); XCTAssertNil(after("Chap 90 (S1) / Chap 60 (S2)", 2)); XCTAssertNil(after("Chap 50 (S2)", start: "Chap 1 (S1) / Chap 61 (S2)", 2))
        XCTAssertNil(after("Vol 11, Chap 44", latest: 44, over: true, 1, only: true)); XCTAssertNil(after("Vol 11, Chap 44", over: true, 1, only: true)); XCTAssertEqual(after("Vol 11, Chap 44", latest: 45, over: true, 1, only: true), 45)
    }
    private func seasons(_ names: [String], films: Set<Int> = []) -> [Int?] {
        let steps = names.enumerated().map { WatchStep(id: "kitsu:\($0.offset)", name: $0.element, kind: films.contains($0.offset) ? .film : .season) }
        return steps.map { ReadOn.season(of: $0, in: steps) }
    }
    func testTheSeasonComesFromTheName() {
        XCTAssertEqual(seasons(["Lamps", "Lamps Season 2", "Lamps 3rd Season"]), [1, 2, 3]); XCTAssertEqual(seasons(["Lamps", "Lamps II", "Lamps 3"]), [1, 2, 3]); XCTAssertEqual(seasons(["Mob 100", "Mob 100 II"]), [1, 2])
        XCTAssertEqual(seasons(["Lamps", "Lamps Season 2", "Lamps Season 2 Part 2", "Lamps: Lantern District Arc", "Lamps Final Season", "Lamps the Movie"], films: [5]), [1, nil, nil, nil, nil, nil])
        XCTAssertEqual(seasons(["Lamps", "Lamps Part 2"]), [nil, nil]); XCTAssertEqual(seasons(["Lamps Season 2", "Lamps 2"]), [nil, nil])
    }
    func testOnlyTheOneMangaWithThatNameIsTaken() throws {
        func hits(_ all: [(Int, String, String)]) throws -> Data { try JSONSerialization.data(withJSONObject: ["results": all.map { ["hit_title": $0.1, "record": ["series_id": $0.0, "title": $0.1, "type": $0.2]] as [String: Any] }]) }
        XCTAssertEqual(ReadOn.match(try hits([(1, "Lamps!", "Manga"), (2, "Lamps", "Novel"), (3, "Lamps and Oil", "Manga")]), title: "lamps"), 1)
        XCTAssertNil(ReadOn.match(try hits([(1, "Lamps", "Manga"), (2, "Lamps", "Manhwa")]), title: "Lamps")); XCTAssertNil(ReadOn.match(Data("x".utf8), title: "Lamps")); XCTAssertNil(ReadOn.match(try hits([]), title: "!"))
        let series = try JSONSerialization.data(withJSONObject: ["title": "Ranpu", "type": "Manga", "associated": [["title": "Lamps"]], "anime": ["start": "Chap 1", "end": "Chap 9"], "latest_chapter": 30, "completed": false] as [String: Any])
        XCTAssertEqual(ReadOn.info(series, title: "Lamps"), .init(animeStart: "Chap 1", animeEnd: "Chap 9", latest: 30)); XCTAssertNil(ReadOn.info(series, title: "Candles"))
    }
    func testNothingIsAskedBeforeTheSeasonWasWatchedToItsEnd() async {
        var step = WatchStep(id: "kitsu:1", name: "Lamps", kind: .season, episodes: 12, isHere: true, isOver: true)
        let early = await ReadOn.chapter(after: AnimeOrder(steps: [step], isSure: true), seen: 11, manga: ""); XCTAssertNil(early)
        step.isOver = false
        let airing = await ReadOn.chapter(after: AnimeOrder(steps: [step], isSure: true), seen: 12, manga: ""); XCTAssertNil(airing)
    }
}
