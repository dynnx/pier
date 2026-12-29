import XCTest
@testable import Harbor

/// Which episodes are marked as filler, with a made-up show.
final class EpisodeFillerTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_798_300_000)
    private func own(_ numbers: ClosedRange<Int>, season: Int? = 1, day: (Int) -> String? = { String(format: "2020-01-%02d", $0) }) -> [EpisodeFiller.Own] {
        numbers.map { .init(id: "\(season ?? 9):\($0)", season: season, number: $0, day: day($0)) }
    }
    private func book(_ last: Int, _ rows: [EpisodeFiller.Row]) -> EpisodeFiller.Book { .init(rows: rows, last: last, until: .distantFuture) }
    private let two = [EpisodeFiller.Row(number: 3, day: "2020-01-04T00:00:00+00:00", filler: true), .init(number: 5, day: "", recap: true)]

    func testTheSameListMarksItsEpisodes() {
        XCTAssertEqual(EpisodeFiller.marks(own(1...12), in: book(12, two), now: now), ["1:3": .filler, "1:5": .recap])
        XCTAssertEqual(EpisodeFiller.marks(own(1...12) { _ in nil }, in: book(13, two), now: now).count, 2, "no days known")
    }

    func testAnotherListMarksNothing() {
        XCTAssertTrue(EpisodeFiller.marks(own(1...12), in: book(24, two), now: now).isEmpty, "another length")
        XCTAssertTrue(EpisodeFiller.marks(own(1...12), in: book(0, []), now: now).isEmpty, "no list")
        XCTAssertNil(EpisodeFiller.marks(own(1...12) { String(format: "2021-06-%02d", $0) }, in: book(12, two), now: now)["1:3"], "another day")
        XCTAssertEqual(EpisodeFiller.marks(own(1...12) { _ in "2021-06-01" }, in: book(12, two), now: now).count, 2, "one day for all is no day")
        var marked = own(1...12); marked[7].isMarked = true
        XCTAssertTrue(EpisodeFiller.marks(marked, in: book(12, two), now: now).isEmpty, "the source marks its own")
    }

    func testSpecialsSeasonsAndEpisodesToCome() {
        let specials = own(1...3, season: 0)
        XCTAssertEqual(EpisodeFiller.marks(own(1...12) + specials, in: book(12, two), now: now).keys.sorted(), ["1:3", "1:5"])
        XCTAssertTrue(EpisodeFiller.marks(own(1...12) + own(1...12, season: 2), in: book(12, two), now: now).isEmpty, "one number, two episodes")
        let running = own(1...24) { $0 <= 12 ? String(format: "2020-01-%02d", $0) : "2030-01-01" }
        XCTAssertEqual(EpisodeFiller.marks(running, in: book(12, two), now: now).count, 2)
    }

    func testTheListIsReadPageByPageAndNotKeptWhenItBreaksOff() async throws {
        struct Off: Error {}
        let whole = try await EpisodeFiller.ask(now: now) { page in ([.init(number: page * 100, day: "2020-01-01", filler: page == 2)], page < 3) }
        XCTAssertEqual(whole.last, 300); XCTAssertEqual(whole.rows.map(\.number), [200])
        XCTAssertEqual(whole.until, now.addingTimeInterval(28 * 86_400))
        let runs = try await EpisodeFiller.ask(now: now) { _ in ([.init(number: 4, day: "2026-12-20")], false) }
        XCTAssertEqual(runs.until, now.addingTimeInterval(7 * 86_400))
        let id = Int.random(in: 900_000_000...999_000_000)
        let broken = await EpisodeFiller.book(id) { page in if page == 2 { throw Off() }; return ([.init(number: 1, filler: true)], true) }
        XCTAssertNil(broken)
        let later = await EpisodeFiller.book(id) { _ in ([.init(number: 1, filler: true)], false) }
        XCTAssertEqual(later?.rows.count, 1)
        let kept = await EpisodeFiller.book(id) { _ in throw Off() }
        XCTAssertEqual(kept?.last, 1)
    }
}
