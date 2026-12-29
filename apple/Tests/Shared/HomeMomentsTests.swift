import XCTest
@testable import Harbor

/// The Home rows for the time of day and for what was finished. The rules are the computer's.
final class HomeMomentsTests: XCTestCase {
    private var calendar: Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "America/Chicago")!; return c }
    /// 2026-12-21 is a Monday.
    private func at(_ day: Int, _ hour: Int, _ minute: Int = 0) -> Date { calendar.date(from: DateComponents(year: 2026, month: 12, day: day, hour: hour, minute: minute))! }
    private func key(_ date: Date) -> String { let m = HomeMoment(date, calendar: calendar); return (m.isWeekend ? "weekend " : "") + m.time.rawValue }

    func testTheClock() {
        XCTAssertEqual(key(at(21, 4, 59)), "weekend late", "Sunday night going on")
        XCTAssertEqual([5, 11, 17, 22].map { key(at(21, $0)) }, ["morning", "afternoon", "evening", "late"])
        XCTAssertEqual(key(at(22, 1)), "late")
        XCTAssertEqual(key(at(25, 16, 59)), "afternoon")
        XCTAssertEqual(key(at(25, 17)), "weekend evening"); XCTAssertEqual(key(at(26, 0, 30)), "weekend late")
        XCTAssertEqual(key(at(27, 9)), "weekend morning"); XCTAssertEqual(key(at(28, 9)), "morning")
        XCTAssertEqual([HomeMoment(at(22, 1), calendar: calendar).day, HomeMoment(at(21, 23), calendar: calendar).day], [20_261_221, 20_261_221], "written as on the computers")
    }

    func testEveryMomentHasTwoRows() {
        for time in [HomeMoment.Time.morning, .afternoon, .evening, .late] {
            for weekend in [false, true] {
                let moods = HomeMoment(time: time, isWeekend: weekend, day: 1).moods
                XCTAssertEqual(Set(moods.map(\.id)).count, 2)
                if time == .late { XCTAssertTrue(moods.contains { ($0.longest ?? 999) <= 30 }) }
                if time == .afternoon { XCTAssertEqual(moods[0].id, "family") }
                for mood in moods { XCTAssertEqual(mood.tmdbQuery["with_genres"]?.split(separator: "|").count, mood.genres.count, "\(mood.id): a kind TMDB doesn't know") }
            }
        }
    }

    func testALengthNobodyKnowsIsNotShort() {
        func fits(_ words: String?) -> Bool { HomeMood.bed.fits(minutes: HomeMood.minutes(words)) }
        XCTAssertTrue(fits("28 min")); XCTAssertFalse(fits("31 min")); XCTAssertFalse(fits("1h 28min")); XCTAssertFalse(fits(nil)); XCTAssertFalse(fits("soon"))
        XCTAssertTrue(HomeMood.family.fits(minutes: nil))
        XCTAssertEqual(HomeMood.bed.tmdbQuery["with_runtime.gte"], "5")
        XCTAssertFalse(HomeMood.family.fits(genres: ["Family", "Horror"])); XCTAssertFalse(HomeMood.family.fits(genres: ["Animation"])); XCTAssertTrue(HomeMood.family.fits(genres: ["Family"]))
    }

    func testTheRowsStayWhileSomebodyLooks() {
        let zone = Calendar.current
        func at(_ hour: Int, _ minute: Int = 0) -> Date { zone.date(from: DateComponents(year: 2026, month: 12, day: 21, hour: hour, minute: minute))! }
        var visit = HomeVisit(at(16, 50))
        XCTAssertFalse(visit.came(at(18)), "never left")
        visit.left(at(18)); XCTAssertFalse(visit.came(at(18, 5)), "a short look at a title")
        XCTAssertEqual(visit.moment.time, .afternoon)
        visit.left(at(18, 5)); visit.left(at(18, 20))
        XCTAssertTrue(visit.came(at(18, 21)), "away since five past")
        XCTAssertEqual(visit.moment.time, .evening)
        visit.left(at(18, 30)); XCTAssertFalse(visit.came(at(19)), "still the same evening")
    }

    private let now = Date(timeIntervalSince1970: 1_798_335_000)
    private func thing(_ id: String, _ days: Double, _ kind: HomeFinished.Kind = .film, name: String? = nil) -> HomeFinished {
        HomeFinished(kind: kind, id: id, name: name ?? "Title \(id)", at: now.addingTimeInterval(-days * 86_400))
    }
    private func ids(_ all: [HomeFinished], open: Set<String> = []) -> [String] { HomeFinished.things(all, open: open, now: now).map(\.id) }

    func testTheNewestFirstAndEachOnce() {
        XCTAssertEqual(ids([thing("a", 5), thing("b", 2), thing("c", 3, .manga)]), ["b", "c", "a"])
        XCTAssertEqual(ids([thing("a", 5), thing("a", 1), thing("tmdb:1", 2, name: "TITLE  a!")]), ["a"])
        XCTAssertEqual(ids([thing("a", 5), thing("ahead", -4000)]), ["a", "ahead"], "a wrong clock does not pin a title")
        XCTAssertEqual(ids([thing("a", 1), thing("b", 2), thing("c", 3)], open: ["a", HomeFinished.key(.film, "title B")]), ["c"])
        XCTAssertEqual(ids((0..<30).map { thing("s\($0)", Double($0), .show) } + [thing("film", 40)]).count, 9)
    }
    func testAShowIsFinishedWhenAllOfItWasSeen() {
        XCTAssertFalse(HomeFinished.hasAll([], seen: { _ in true })); XCTAssertTrue(HomeFinished.hasAll(["1", "2"], seen: { _ in true })); XCTAssertFalse(HomeFinished.hasAll(["1", "2"]) { $0 == "1" })
    }
    func testWhatIsLeftToWatch() {
        let titles = ["tt1|One", "tt2|Twice", "tt3|twice!", "tt4|Four", "tmdb:6|Mine", "tt7|"]
        func left(_ own: Set<String>) -> [String] {
            HomeFinished.left(titles, own: own, as: { let p = $0.split(separator: "|", omittingEmptySubsequences: false).map(String.init); return .init(id: p[0], name: p[1], isFilm: true) },
                              leaveOut: { $0.hasPrefix("tt1") }).map { String($0.prefix { $0 != "|" }) }
        }
        XCTAssertEqual(left(["tt4", HomeFinished.key(.film, "Mine")]), ["tt2", "tt7"])
    }
}
