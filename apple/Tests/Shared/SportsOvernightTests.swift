import XCTest
@testable import Harbor

/// Which feed days are read for a day here, and which of their games stand on it (BUG 922).
final class SportsOvernightTests: XCTestCase {
    static let zones = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/New_York", "Europe/London", "Asia/Tokyo"]
    static func calendar(_ zone: String) -> Calendar {
        var out = Calendar(identifier: .gregorian)
        out.timeZone = TimeZone(identifier: zone)!
        return out
    }
    static func date(_ zone: String, _ year: Int, _ month: Int, _ day: Int, _ hour: Int = 0, _ minute: Int = 0) -> Date {
        calendar(zone).date(from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute))!
    }
    static func game(_ id: String, _ state: SportsGameState, _ start: Date?, league: String = "NFL") -> SportsGame {
        SportsGame(id: id, league: league, state: state, detail: "", home: SportsSide(id: "1", name: "Harbor Gulls", score: ""),
                   away: SportsSide(id: "2", name: "Pine Foxes", score: ""), start: start)
    }
    /// An ordinary day, New Year's Eve, and the nights the clocks change in America and in Europe.
    static let days = [(2026, 12, 22), (2026, 12, 31), (2026, 3, 8), (2026, 11, 1), (2026, 3, 29), (2026, 10, 25)]
    /// One game every hour, from the evening two days before to the morning three days after.
    static func games(around day: Date, now: Date? = nil) -> [SportsGame] {
        (-30...80).map { hour in
            let start = day.addingTimeInterval(Double(hour) * 3600 + 900), now = now ?? .distantPast
            return game("\(hour)", start > now ? .pre : start.addingTimeInterval(3 * 3600) > now ? .live : .post, start)
        }
    }
    static func american(_ date: Date) -> String { SportsDates.stamp(date, calendar: calendar("America/New_York")) }

    func testADayHereHasEveryGameThatStartsOnIt() {
        for zone in Self.zones {
            let calendar = Self.calendar(zone)
            for (year, month, day) in Self.days {
                let midnight = Self.date(zone, year, month, day), games = Self.games(around: midnight), what = "\(zone) \(year)-\(month)-\(day)"
                let stamps = SportsFeedDays.stamps(on: midnight, calendar: calendar)
                let filed = Dictionary(uniqueKeysWithValues: stamps.map { stamp in (stamp, SportsBoardSlice(games: games.filter { Self.american($0.start!) == stamp })) })
                let there = games.filter { calendar.isDate($0.start!, inSameDayAs: midnight) }
                XCTAssertEqual(SportsFeedDays.games(filed, on: midnight, calendar: calendar).map(\.id), there.map(\.id), what)
                XCTAssertEqual(stamps.first, SportsDates.stamp(midnight, calendar: calendar), what)
                XCTAssertEqual(stamps.count, zone == "America/New_York" ? 1 : 2, what)
            }
        }
    }

    /// Half a day would look like the whole one.
    func testAPageWithASilentFeedDaySaysSo() async throws {
        let league = try XCTUnwrap(SportsLeagueCatalog.league(tag: "NFL"))
        for zone in Self.zones {
            let calendar = Self.calendar(zone), midnight = Self.date(zone, 2026, 12, 22), games = Self.games(around: midnight)
            for silent in [nil] + SportsFeedDays.stamps(on: midnight, calendar: calendar).map(Optional.some) {
                let slice = await SportsFeedDays.read([league], on: midnight, calendar: calendar) { asked, stamp in
                    stamp == silent ? SportsBoardSlice(failedLeagues: asked.map(\.key)) : SportsBoardSlice(games: games.filter { Self.american($0.start!) == stamp })
                }
                XCTAssertEqual(slice.failedLeagues, silent == nil ? [] : [league.key], "\(zone) \(silent ?? "all answer")")
                if silent == nil { XCTAssertEqual(slice.games.count, 24, zone) }
            }
        }
    }

    /// A list may have what isn't its own day: a tournament or a card comes whole, a race weekend stands under each of its days.
    func testAWholeEventIsSortedByItsStarts() {
        let tokyo = Self.calendar("Asia/Tokyo"), noon = Self.date("Asia/Tokyo", 2026, 12, 22, 12)
        func on(_ filed: [String: [SportsGame]], live: Bool = false) -> [String] {
            SportsFeedDays.games(filed.mapValues { SportsBoardSlice(games: $0) }, on: noon, live: live, calendar: tokyo).map(\.id)
        }
        let card = [Self.game("before", .post, Self.date("Asia/Tokyo", 2026, 12, 21, 23), league: "UFC"), Self.game("main", .post, Self.date("Asia/Tokyo", 2026, 12, 22, 11), league: "UFC"),
                    Self.game("next", .pre, Self.date("Asia/Tokyo", 2026, 12, 23, 1), league: "UFC")]
        XCTAssertEqual(on(["20261221": card, "20261222": card]), ["main"])
        let weekend = Self.game("weekend", .pre, Self.date("Asia/Tokyo", 2026, 12, 20, 12))
        XCTAssertEqual(on(["20261221": [weekend], "20261222": [weekend]]), ["weekend"])
        XCTAssertEqual(on(["20261221": [weekend]]), [], "stands on the day it is filed under")
        XCTAssertEqual(on(["20261221": [Self.game("unknown", .pre, nil)], "20261222": [Self.game("open", .pre, nil)]]), ["open"])
        XCTAssertEqual(on(["20261221": [Self.game("late", .live, Self.date("Asia/Tokyo", 2026, 12, 21, 23))]], live: true), ["late"])
    }

    /// BUG 924: how long a game may look live without an answer.
    func testAGameWithoutAnswersIsOverAfterItsSportsLongest() {
        let start = Self.date("America/New_York", 2026, 12, 22, 13)
        func isOver(_ tag: String, _ hours: Double, _ state: SportsGameState = .live, start given: Date?? = nil, timeSet: Bool = true) -> Bool {
            var one = Self.game("one", state, given ?? start, league: tag)
            one.timeSet = timeSet
            XCTAssertNotNil(one.leagueDef, tag)
            return SportsSilence.isOver(one, at: start.addingTimeInterval(hours * 3600), heard: start.addingTimeInterval(3600))
        }
        // Overtime and an hour or two of rain, then the next morning.
        for (tag, still) in [("EPL", 4.0), ("NBA", 4), ("NFL", 6), ("MLB", 10), ("UFC", 9), ("ATP", 9), ("IPL", 10)] {
            XCTAssertFalse(isOver(tag, still), tag)
            XCTAssertTrue(isOver(tag, 20), tag)
        }
        // Days long.
        for (tag, days) in [("PGA", 4.0), ("F1", 3), ("ASHES", 5), ("WTC", 5), ("CCH", 4)] {
            XCTAssertFalse(isOver(tag, days * 24), tag)
            XCTAssertTrue(isOver(tag, 30 * 24), tag)
        }
        XCTAssertFalse(isOver("NFL", 40, .post), "a result stays")
        XCTAssertFalse(isOver("NFL", 40, .pre))
        XCTAssertFalse(isOver("NFL", 5, start: .some(nil)))
        XCTAssertTrue(isOver("NFL", 40, start: .some(nil)), "from its last answer")
        XCTAssertFalse(isOver("NFL", 20, timeSet: false), "it may have begun in the evening")
    }

    /// A key that isn't in the catalog would leave its matches with a single day.
    func testEveryLongCricketLeagueGoesOnForDays() throws {
        let start = Self.date("America/New_York", 2026, 12, 21, 10)
        for name in ["The Ashes", "County Championship", "Sheffield Shield", "Ranji Trophy"] {
            XCTAssertTrue(SportsSilence.longCricket.contains(SportsLeagueCatalog.leagues.first { $0.group == "cricket" && $0.name == name }?.key ?? "none"), name)
        }
        for key in SportsSilence.longCricket.sorted() {
            let league = try XCTUnwrap(SportsLeagueCatalog.league(key: key), key)
            XCTAssertEqual(league.group, "cricket", key)
            let match = Self.game("match", .live, start, league: league.tag)
            XCTAssertFalse(SportsSilence.isOver(match, at: start.addingTimeInterval(4 * 86400), heard: start), key)
            XCTAssertTrue(SportsSilence.isOver(match, at: start.addingTimeInterval(7 * 86400), heard: start), key)
        }
    }

    /// The other half of the rule: an hour without a word.
    func testAGameIsNotOverWhileItsLeagueAnswers() {
        let now = Self.date("America/New_York", 2026, 12, 22, 23)
        for tag in ["NFL", "EPL", "MLB"] {
            let one = Self.game("one", .live, now.addingTimeInterval(-20 * 3600), league: tag)
            for (minutes, over) in [(0.0, false), (59, false), (61, true)] {
                XCTAssertEqual(SportsSilence.isOver(one, at: now, heard: now.addingTimeInterval(-minutes * 60)), over, "\(tag), \(minutes) minutes")
            }
        }
    }

    func testAQuietGameKeepsOnlyWhoPlaysAndWhen() {
        let now = Self.date("America/New_York", 2026, 12, 22, 23)
        var one = Self.game("one", .live, now.addingTimeInterval(-10 * 3600))
        one.detail = "Q3 4:12"; one.moment = "2nd & 5"; one.home.score = "21"; one.home.winner = true; one.field = [one.home]
        let quiet = SportsSilence.quiet(one)
        XCTAssertEqual([quiet.home.score, quiet.field[0].score, quiet.detail, quiet.moment ?? ""], ["", "", "", ""])
        XCTAssertFalse(quiet.isLive || quiet.isPlayed || quiet.home.winner)
        XCTAssertEqual([quiet.uid, quiet.home.name, quiet.away.name], [one.uid, one.home.name, one.away.name])
        XCTAssertEqual(quiet.start, one.start)
        XCTAssertTrue(SportsSilence.hasPassed(quiet, at: now))
        XCTAssertFalse(SportsSilence.hasPassed(Self.game("late", .pre, now.addingTimeInterval(-2 * 3600)), at: now), "a late start")
    }

    /// The top of the page: a quiet game is not what is coming, nor yesterday's result.
    func testAQuietGameIsNotOnTop() {
        let now = Self.date("America/New_York", 2026, 12, 22, 23)
        let quiet = SportsSilence.quiet(Self.game("quiet", .live, now.addingTimeInterval(-10 * 3600))), next = Self.game("next", .pre, now.addingTimeInterval(1800))
        guard let league = quiet.leagueDef else { return XCTFail("no league") }
        let taste = SportsTaste(teams: [SportsTeam(id: "1", leagueKey: league.key, group: league.group, name: "Harbor Gulls", abbr: "", logo: "")], opened: [:])
        XCTAssertEqual(taste.lead(today: [quiet, next], upcoming: [], yesterday: [], now: now)?.game.id, "next")
        XCTAssertNil(taste.lead(today: [], upcoming: [], yesterday: [quiet], now: now))
    }

    /// It has begun, so it is not "later", and nobody knows that it is over: no score and no mark.
    func testAQuietGameStandsWithTheFinishedOnes() {
        let now = Date()
        func at(_ hours: Double, _ id: String, _ state: SportsGameState) -> SportsGame { Self.game(id, state, now.addingTimeInterval(hours * 3600)) }
        let quiet = SportsSilence.quiet(at(-10, "quiet", .live)), late = at(-1, "late", .pre), next = at(1, "next", .pre)
        let day = SportsDayTimeline([quiet, late, next, at(-12, "first", .post), at(-9, "last", .post)])
        XCTAssertEqual(day.later.map(\.id), ["late", "next"])
        XCTAssertEqual(day.earlier.map(\.id), ["last", "quiet", "first"])
        let noon = Self.date("America/New_York", 2026, 12, 22, 12), calendar = Self.calendar("America/New_York")
        let old = SportsSilence.quiet(Self.game("quiet", .live, noon.addingTimeInterval(-11 * 3600))), coming = Self.game("next", .pre, noon.addingTimeInterval(3600))
        XCTAssertEqual(SportsScoreStrip.games([old, coming], follows: { _ in true }, now: noon, calendar: calendar).map(\.id), ["next", "quiet"])
    }

    func testTheSilentLeaguesAreNamed() throws {
        let keys = try ["NFL", "NBA", "MLB", "UFC"].map { try XCTUnwrap(SportsLeagueCatalog.league(tag: $0)) }
        XCTAssertNil(SportsSilence.text([]))
        XCTAssertEqual(SportsSilence.text([keys[0].key]), "No answer from \(keys[0].name)")
        XCTAssertEqual(SportsSilence.text(keys.map(\.key)), "No answer from \(keys[0].name), \(keys[1].name), \(keys[2].name) and 1 more")
    }

    func testTheScheduleFeedsAreAskedForTheViewersDayOnly() throws {
        let tokyo = Self.calendar("Asia/Tokyo"), day = Self.date("Asia/Tokyo", 2026, 12, 22, 12)
        let plain = try XCTUnwrap(SportsLeagueCatalog.league(tag: "NFL")), all = SportsLeagueCatalog.leagues, other = try XCTUnwrap(all.first { $0.isScheduleOnly })
        XCTAssertEqual(SportsFeedDays.stamps(on: day, calendar: tokyo), ["20261222", "20261221"])
        XCTAssertEqual(SportsFeedDays.leagues([plain, other], for: "20261222", on: day, calendar: tokyo).map(\.key), [plain.key, other.key])
        XCTAssertEqual(SportsFeedDays.leagues([plain, other], for: "20261221", on: day, calendar: tokyo).map(\.key), [plain.key])
    }

    /// New Year comes to Tokyo first and to Honolulu last; the feed turns the page in New York.
    func testTheMonthsAndYearsReachOverNewYear() {
        func ask(_ zone: String, _ day: Int, _ hour: Int) -> [[String]] {
            let at = Self.date(zone, 2026, 12, day, hour)
            return [SportsFeedDays.months(at, at, calendar: Self.calendar(zone)), SportsFeedDays.years(at, at, calendar: Self.calendar(zone))]
        }
        XCTAssertEqual(ask("Pacific/Honolulu", 31, 22), [["202612", "202701"], ["2026", "2027"]])
        XCTAssertEqual(ask("Asia/Tokyo", 32, 8), [["202612", "202701"], ["2026", "2027"]])
        XCTAssertEqual(ask("America/New_York", 31, 22), [["202612"], ["2026"]])
    }

    /// What is played right now stands under the American day it began on.
    func testWhatIsPlayedNow() {
        let noon = Self.date("Asia/Tokyo", 2026, 12, 22, 12), night = Self.date("America/New_York", 2026, 12, 22, 1)
        XCTAssertEqual(SportsFeedDays.playing(noon, calendar: Self.calendar("Asia/Tokyo")), ["20261221"])
        XCTAssertEqual(SportsFeedDays.playing(noon, isScheduleOnly: true, calendar: Self.calendar("Asia/Tokyo")), ["20261222"])
        XCTAssertEqual(SportsFeedDays.playing(night, calendar: Self.calendar("America/New_York")), ["20261221", "20261222"])
    }
}
