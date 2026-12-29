import Foundation
import XCTest
@testable import Harbor

/// The cases of the computer's `watch-order.test.ts` and `anime-story.test.ts`, and what only the phone and the TV do.
final class WatchOrderTests: XCTestCase {
    private func part(_ n: Int, _ date: String = "", _ change: (inout WatchStep) -> Void = { _ in }) -> WatchStep {
        var step = WatchStep(id: "kitsu:\(n)", name: "Part \(n)", kind: .season, year: Int(date.prefix(4)), date: date, episodes: 12)
        change(&step)
        return step
    }
    private func order(_ steps: [WatchStep], hides: Bool = true) -> [String] { WatchOrder.byRelease(steps, hidesAdult: hides).map { String($0.id.dropFirst(6)) } }

    func testByReleaseThenWhatIsAnnounced() {
        let list = [part(5) { $0.isUpcoming = true }, part(3, "2021-10-01"), part(4, "2031-01-01") { $0.isUpcoming = true }, part(1, "2019-04-01"), part(6), part(2, "2020-12-25") { $0.kind = .film }]
        XCTAssertEqual(order(list), ["1", "2", "3", "6", "4", "5"])
        XCTAssertEqual(order([part(1, "2020-05-01"), part(2, "2020"), part(1, "2020-05-01")]), ["2", "1"])
        XCTAssertEqual(order([part(1, "2019-01-01")]), [])
        XCTAssertEqual(order([]), [])
    }
    func testAdultPartsStayOutExceptTheOpenOne() {
        let list = [part(1, "2019-01-01"), part(2, "2020-01-01") { $0.isAdult = true }, part(3, "2021-01-01") { $0.isAdult = true; $0.isHere = true }]
        XCTAssertEqual(order(list), ["1", "3"]); XCTAssertEqual(order(list, hides: false).count, 3)
    }

    private func day(_ year: Int, _ month: Int? = nil) -> WatchOrder.Day { .init(year: year, month: month) }
    func testStoryOrderOnlyWhereItIsSure() {
        XCTAssertEqual(WatchOrder.story(links: [(9, 1), (1, 2)], days: [1: day(2020), 9: day(2021), 2: day(2023)]), [9, 1, 2])
        XCTAssertNil(WatchOrder.story(links: [(1, 2), (2, 3)], days: [1: day(2019), 2: day(2020), 3: day(2021)]), "the same")
        XCTAssertNil(WatchOrder.story(links: [(2, 1), (3, 1)], days: [1: day(2019), 2: day(2020), 3: day(2021)]), "two could be first")
        XCTAssertNil(WatchOrder.story(links: [(2, 1), (1, 2)], days: [1: day(2019), 2: day(2020)]), "a circle")
        XCTAssertNil(WatchOrder.story(links: [(1, 1)], days: [:])); XCTAssertNil(WatchOrder.story(links: [], days: [:]))
        XCTAssertNil(WatchOrder.story(links: [(2, 1), (4, 3)], days: [1: day(2019), 2: day(2020), 3: day(2018), 4: day(2021)]), "two stories")
        XCTAssertNil(WatchOrder.story(links: [(2, 1)], days: [1: day(2020), 2: day(2020, 6)]), "a year alone proves nothing")
        XCTAssertEqual(WatchOrder.story(links: [(2, 1), (2, 1)], days: [1: day(2020, 1), 2: day(2020, 6)]), [2, 1])
    }
    func testWhatHasNoPlaceInTheStoryIsSaid() throws {
        let steps = WatchOrder.byRelease([part(1, "2020-01-01"), part(9, "2021-01-01"), part(7, "2022-01-01"), part(2, "2023-01-01")], hidesAdult: true)
        let told = try XCTUnwrap(WatchOrder.inStory(steps, ["kitsu:9", "kitsu:1", "kitsu:404", "kitsu:2"]))
        XCTAssertEqual(told.story.map(\.id), ["kitsu:9", "kitsu:1", "kitsu:2"]); XCTAssertEqual(told.apart.map(\.id), ["kitsu:7"])
        XCTAssertNil(WatchOrder.inStory(steps, nil)); XCTAssertNil(WatchOrder.inStory(steps, ["kitsu:1", "kitsu:404"]))
    }

    func testTheSecondNumberOfATickIsNoSecondEpisode() {
        let later = WatchOrder.byRelease([part(1, "2001-01-01"), part(2, "2002-01-01") { $0.episodes = 13 }], hidesAdult: true)[1]
        XCTAssertEqual(later.before, [12])
        XCTAssertEqual(WatchOrder.seen([1, 13], of: later), 1)
        XCTAssertEqual(WatchOrder.seen(Set((1...12).flatMap { [$0, $0 + 12] }), of: later), 12)
        XCTAssertEqual(WatchOrder.seen(Set((1...13).flatMap { [$0, $0 + 12] }), of: later), 13)
        XCTAssertEqual(WatchOrder.seen(Set(1...13), of: later), 13)
        XCTAssertEqual(WatchOrder.seen([], of: later), 0)
        XCTAssertEqual(WatchOrder.numbers(["kitsu:9:1", "kitsu:9:1", "tt12:2:3", "tt12:0:4", "kitsu:9", "x"]), [1, 3])
    }
    func testTheLineUnderACard() {
        XCTAssertEqual(part(1, "2019-01-01").facts, "12 episodes · 2019")
        XCTAssertEqual(part(1, "2019-01-01") { $0.kind = .extra; $0.format = "TV_SHORT" }.facts, "TV SHORT · 2019")
        XCTAssertEqual(part(1) { $0.kind = .film; $0.isUpcoming = true }.facts, "Movie · Not out yet")
        XCTAssertEqual(part(1) { $0.episodes = nil }.facts, "")
        XCTAssertEqual(WatchOrder.kind(format: "ONA"), .extra); XCTAssertEqual(WatchOrder.kind(format: "TV"), .season); XCTAssertEqual(WatchOrder.kind(format: "TV", isFilm: true), .film)
    }

    // MARK: AniList

    private struct Offline: Error {}
    private func media(_ id: Int, _ year: Int, _ links: [(String, Int, Int)] = []) -> [String: Any] {
        func fields(_ id: Int, _ year: Int) -> [String: Any] { ["id": id, "type": "ANIME", "format": "TV", "episodes": 12, "title": ["romaji": "Part \(id)"], "startDate": ["year": year, "month": NSNull()], "isAdult": false] }
        var out = fields(id, year)
        out["relations"] = ["edges": links.map { ["relationType": $0.0, "node": fields($0.1, $0.2)] as [String: Any] }]
        return out
    }
    private func answer(_ all: [[String: Any]], _ ids: [Int]) throws -> Data {
        try JSONSerialization.data(withJSONObject: ["Page": ["media": Array(all.filter { ids.contains($0["id"] as! Int) }.reversed())]])
    }
    func testThePartsAreFoundAGenerationAtATime() async throws {
        let all = [media(1, 2020, [("PREQUEL", 9, 2021), ("SEQUEL", 2, 2023), ("CHARACTER", 50, 2000)]), media(2, 2023, [("PREQUEL", 1, 2020), ("SIDE_STORY", 7, 2022)]), media(9, 2021, [("SEQUEL", 1, 2020)]), media(7, 2022, [("PARENT", 2, 2023)])]
        var asked: [[Int]] = []
        let found = try await AnimeParts.find(from: 1) { asked.append($0); return try self.answer(all, $0) }
        XCTAssertEqual(asked, [[1], [9, 2], [7]]); XCTAssertEqual(found.parts.map(\.id), [1, 9, 2, 7]); XCTAssertEqual(found.story, [9, 1, 2])
        let step = found.parts[0].step(id: "kitsu:5", isHere: true)
        XCTAssertEqual(step.date, "2020-01-01"); XCTAssertEqual(step.facts, "12 episodes · 2020")
        XCTAssertTrue(found.isWhole)
        XCTAssertEqual(try JSONDecoder().decode(AnimeParts.self, from: JSONEncoder().encode(found)).story, [9, 1, 2])
        let row = found.order(root: 1, openId: "kitsu:100", hidesAdult: true, kitsu: [2: 200, 7: 700])
        XCTAssertEqual(row.steps.map(\.id), ["kitsu:100", "anilist:9", "kitsu:700", "kitsu:200"]); XCTAssertEqual(row.steps.map(\.isHere), [true, false, false, false])
        XCTAssertEqual(WatchOrder.inStory(row.steps, row.story)?.apart.map(\.id), ["kitsu:700"])
        XCTAssertTrue(row.isSure); XCTAssertEqual(found.order(root: 1, openId: "a", hidesAdult: true, kitsu: [:]).steps.count, 4)
        let twice = try await AnimeParts.find(from: 1) { try self.answer([self.media(1, 2020, [("ALTERNATIVE", 50, 2009)])], $0) }
        XCTAssertEqual(twice.parts.count, 1); XCTAssertTrue(twice.isWhole); XCTAssertFalse(twice.order(root: 1, openId: "kitsu:1", hidesAdult: true, kitsu: [:]).isSure)
        XCTAssertEqual(twice.order(root: 1, openId: "kitsu:1", hidesAdult: true, kitsu: [:]).steps.map(\.id), ["kitsu:1"])
        // One part that isn't answered: the list stands, the story isn't told.
        let short = try await AnimeParts.find(from: 1) { try self.answer(all.filter { $0["id"] as! Int != 7 }, $0) }
        XCTAssertEqual(short.parts.count, 4); XCTAssertNil(short.story); XCTAssertFalse(short.isWhole)
        let cut = try await AnimeParts.find(from: 1) { ids in if ids == [7] { throw Offline() }; return try self.answer(all, ids) }
        XCTAssertEqual(cut.parts.count, 4); XCTAssertNil(cut.story)
        do { _ = try await AnimeParts.find(from: 1) { _ in throw Offline() }; XCTFail() } catch {}
        let nothing = try await AnimeParts.find(from: 1) { _ in Data("nonsense".utf8) }
        XCTAssertTrue(nothing.parts.isEmpty)
    }
    func testAVeryLongSeriesEndsAndTellsNoStory() async throws {
        let found = try await AnimeParts.find(from: 1) { ids in try self.answer(ids.map { self.media($0, 2000 + $0, [("SEQUEL", $0 + 1, 2001 + $0)]) }, ids) }
        XCTAssertEqual(found.parts.count, 7); XCTAssertNil(found.story)
    }
}
