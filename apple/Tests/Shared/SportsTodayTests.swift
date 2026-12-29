import XCTest
@testable import Harbor

/// What stands around the big picture of Sports, with made-up games and drivers.
final class SportsTodayTests: XCTestCase {
    private var calendar: Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = .current; return c }
    private func at(_ day: Int, _ hour: Int, _ minute: Int = 0, month: Int = 12) -> Date { calendar.date(from: DateComponents(year: 2026, month: month, day: day, hour: hour, minute: minute))! }
    private static let last = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Kew"]
    private let table = last.enumerated().map { index, name in
        SportsStandingsRow(teamID: "", name: index == 0 ? "Anna Kim One" : "Ben \(name)", shortName: "", abbr: "", logo: "", rank: index + 1, note: "Tide",
                           cells: [SportsStandingsCell(name: "racePoints", label: "", abbr: "", value: nil, display: String(300 - index * 10))])
    }
    private let order = ["Kim One"] + last[1 ..< 10].map { "Ben \($0)" }
    private func game(_ id: String, _ state: SportsGameState, _ start: Date, league: String = "F1", home: String = "1", field: [String] = []) -> SportsGame {
        SportsGame(id: id, league: league, state: state, detail: "", home: SportsSide(id: home, name: "Team \(home)"), away: SportsSide(id: "2", name: "Team 2"),
                   field: field.map { SportsSide(name: $0) }, start: start, context: SportsEventContext(id: id, name: "Prix \(id)"))
    }

    func testOneDriverUnderTwoSpellings() {
        XCTAssertTrue(SportsToday.samePerson("Kim One", "Anna Kim One"))
        XCTAssertTrue(SportsToday.samePerson("Nico Hülkenberg", "Nico Hulkenberg"))
        XCTAssertFalse(SportsToday.samePerson("Mick One", "Ralf One"))
        XCTAssertFalse(SportsToday.samePerson("One", "Ben One"))
        XCTAssertFalse(SportsToday.samePerson("", ""))
    }

    func testARaceUnderWayAddsItsPointsToTheRightDrivers() {
        XCTAssertTrue(SportsToday.canCount(table, order: order))
        let rows = SportsToday.titleRace(table, order: [order[1], order[0]] + order.dropFirst(2))
        XCTAssertEqual(rows.prefix(2).map(\.name), ["Anna Kim One", "Ben Two"])
        XCTAssertEqual(rows.prefix(2).map(\.points), [318, 315]); XCTAssertEqual(rows.prefix(2).map(\.gain), [18, 25])
        XCTAssertEqual(SportsToday.titleRace(table)[0].gain, 0)
    }

    func testTheTableIsLeftAloneWhenADriverIsNotInIt() {
        XCTAssertFalse(SportsToday.canCount(table, order: ["Zed Unknown"] + order.dropFirst()))
        XCTAssertFalse(SportsToday.canCount(table, order: Array(order.prefix(5))))
        XCTAssertFalse(SportsToday.canCount([], order: order))
    }

    func testOnlyARaceCountsLapsAndOnlyWhileItRuns() throws {
        let league = try XCTUnwrap(SportsLeagueCatalog.league(tag: "F1"))
        func lap(_ kind: String, _ state: String) throws -> Int? {
            let text = #"{"id": "1", "name": "Prix", "competitions": [{"id": "2", "date": "2026-12-06T13:00Z", "type": {"abbreviation": "\#(kind)"}, "status": {"period": 34, "type": {"state": "\#(state)"}}, "competitors": []}]}"#
            return SportsESPNParser.games(from: [try SportsJSON(data: Data(text.utf8))], league: league).first?.lap
        }
        XCTAssertEqual(try lap("Race", "in"), 34)
        XCTAssertNil(try lap("Qual", "in")); XCTAssertNil(try lap("Race", "post")); XCTAssertNil(try lap("Race", "pre"))
    }

    private func season(_ year: Int, _ races: [SportsRace], table rows: [SportsStandingsRow]? = nil) -> SportsRacingSeason {
        SportsRacingSeason(year: year, table: rows.map { SportsStandingsTable(leagueTag: "F1", leagueName: "", sport: "racing", season: String(year), columns: [], groups: [SportsStandingsGroup(id: "Drivers", name: "Drivers", rows: $0)]) }, races: races)
    }
    private func race(_ id: String, _ start: Date, winner: String = "") -> SportsRace { SportsRace(id: id, round: Int(id), name: id, place: "", start: start, winner: winner) }

    func testALiveRaceIsCountedOnceAndNeverTwice() {
        var live = game("r", .live, at(6, 13), field: order); live.lap = 20
        let now = at(6, 14)
        let before = season(2026, [race("1", at(1, 13, month: 11), winner: "Anna Kim One"), race("2", at(6, 13))], table: table)
        XCTAssertTrue(SportsTitleRace.shown(season: before, table: before, live: live, now: now).isCounting)
        let after = season(2026, [race("1", at(1, 13, month: 11), winner: "Anna Kim One"), race("2", at(6, 13), winner: "Anna Kim One")], table: table)
        let shown = SportsTitleRace.shown(season: after, table: after, live: live, now: now)
        XCTAssertFalse(shown.isCounting); XCTAssertEqual(shown.rows[0].points, 300); XCTAssertTrue(shown.isFresh, "it would give the result away")
        live.lap = nil
        XCTAssertFalse(SportsTitleRace.shown(season: before, table: before, live: live, now: now).isCounting, "qualifying")
        XCTAssertNotEqual(shown.stage, SportsTitleRace.shown(season: before, table: before, live: nil, now: now).stage, "a yes to one race is none to the next")
    }

    func testANewSeasonShowsLastYearsTableWithoutCounting() {
        var live = game("r", .live, at(6, 13), field: order); live.lap = 1
        let new = season(2027, [race("1", at(6, 13))]), old = season(2026, [race("24", at(1, 13), winner: "Anna Kim One")], table: table)
        let shown = SportsTitleRace.shown(season: new, table: old, live: live, now: at(6, 14))
        XCTAssertEqual(shown.year, "2026"); XCTAssertFalse(shown.isCounting); XCTAssertFalse(shown.isFresh); XCTAssertTrue(shown.isOver)
        XCTAssertEqual(SportsTitleRace.shown(season: nil, table: nil, live: live, now: at(6, 14)), .init())
    }

    func testALongEventKnowsItsDay() throws {
        let event = try XCTUnwrap(SportsSkating.snowEvents.first { $0.city == "Bormio" })
        XCTAssertEqual(SportsToday.day(of: event, now: event.startDate().addingTimeInterval(3600)).day, 1)
        let last = SportsToday.day(of: event, now: event.endDate().addingTimeInterval(-3600))
        XCTAssertEqual(last.day, last.days); XCTAssertEqual(last.days, 2)
        XCTAssertEqual(SportsToday.day(of: event, now: event.endDate().addingTimeInterval(9_000_000)).day, last.days)
    }

    func testTimeLeft() {
        let now = at(6, 8)
        XCTAssertEqual(SportsToday.until(at(6, 8, 12), now: now), "in 12 min")
        XCTAssertEqual(SportsToday.until(at(6, 9, 48), now: now), "in 1 hr 48 min")
        XCTAssertEqual(SportsToday.until(at(6, 10), now: now), "in 2 hr")
        XCTAssertEqual(SportsToday.until(at(7, 10), now: now), "tomorrow")
        XCTAssertEqual(SportsToday.until(at(7, 0, 30), now: at(6, 23, 50)), "in 40 min")
        XCTAssertEqual(SportsToday.until(at(6, 22), now: now), "later today")
        XCTAssertEqual(SportsToday.away(days: 35), "in 5 weeks")
    }

    func testAlsoOnNowHasYoursFirstAndNotTheOneOnTop() throws {
        let now = at(28, 12), event = try XCTUnwrap(SportsSkating.snowEvents.first { $0.city == "Bormio" })
        let top = game("top", .live, now), other = game("o", .live, now), mine = game("m", .live, now, home: "mine")
        func match(_ id: String, _ state: SportsEsportsMatch.State) -> SportsEsportsMatch { SportsEsportsMatch(matchID: id, title: .valorant, state: state, start: now, eventID: "", eventName: "", teams: [], sourceURL: "") }
        let list = SportsToday.also([top, other, mine, game("p", .pre, now)], events: [event], matches: [match("a", .live), match("b", .upcoming), match("my", .live)], lead: .game(top),
                                    follows: { $0.home.id == "mine" }, followsMatch: { $0.matchID == "my" }, now: now)
        XCTAssertEqual(list.map(\.id), ["F1:m", "valorant:my", "F1:o", event.id, "valorant:a"])
    }

    func testWhatWasMissedIsRecentAndNeverCalledOff() {
        let now = at(6, 12)
        var off = game("off", .post, at(6, 2)); off.canceled = true
        let list = [game("old", .post, at(3, 2)), off, game("a", .post, at(5, 9)), game("b", .post, at(6, 9)), game("mine", .post, at(4, 14), home: "mine"), game("on", .live, at(6, 11)), game("b", .post, at(6, 9))]
        XCTAssertEqual(SportsToday.missed(list, follows: { $0.home.id == "mine" }, now: now).map(\.id), ["mine", "b", "a"])
        XCTAssertEqual(SportsToday.result(game("r", .post, now, field: ["A", "B", "C", "D"])), "1 A\n2 B\n3 C")
        XCTAssertNil(SportsToday.result(game("r", .post, now)))
        var fight = game("f", .post, now, league: "UFC"); fight.home.winner = true
        XCTAssertEqual(SportsToday.result(fight), "Team 1 won")
        var match = game("m", .post, now, league: "NHL"); match.away.score = "3"; match.home.score = "1"
        XCTAssertEqual(SportsToday.result(match), "3 – 1")
    }

    func testBesideTheBigPicture() throws {
        let live = game("r", .live, at(6, 13), field: order), rows = SportsToday.titleRace(table)
        func aside(_ item: SportsPageItem, shows: Bool = true, hides: Bool = false, upcoming: [SportsGame] = []) -> SportsToday.Aside? {
            SportsToday.aside(item, shows: shows, race: rows, year: "2026", hidesTable: hides, today: [], upcoming: upcoming, now: at(6, 14), limit: 5)
        }
        let running = try XCTUnwrap(aside(.game(live)))
        XCTAssertEqual(running.lines.map(\.place), [1, 2, 3, 4, 5]); XCTAssertEqual(running.lines[0].note, "Tide")
        XCTAssertEqual(aside(.game(live), shows: false)?.lines.map(\.name), ["Order hidden"])
        let next = game("n", .pre, at(9, 13))
        XCTAssertEqual(aside(.game(next))?.title, "2026 standings")
        XCTAssertNil(aside(.game(next), hides: true), "a race may not have been watched yet")
        XCTAssertEqual(aside(.game(next), hides: true, upcoming: [next, game("later", .pre, at(12, 13)), game("nhl", .pre, at(10, 1), league: "NHL")])?.lines.map(\.name), ["Prix later"])
        let bormio = try XCTUnwrap(SportsSkating.snowEvents.first { $0.city == "Bormio" })
        let programme = try XCTUnwrap(aside(.event(bormio)))
        XCTAssertFalse(programme.lines.isEmpty)
        XCTAssertFalse((programme.lines + programme.more).contains { $0.name == "Bormio" && !$0.note.isEmpty })
    }

    /// He follows motorsport, esports and winter sports: no basketball or football team is offered.
    func testOnlyTeamsOfFollowedLeaguesAreOffered() throws {
        let f1 = try XCTUnwrap(SportsLeagueCatalog.league(tag: "F1")), nhl = try XCTUnwrap(SportsLeagueCatalog.league(tag: "NHL"))
        let all = ["NBA", "NHL", "EPL"]
        func offers(_ followed: [SportsLeague]) -> [String] { SportsToday.offers(all, league: { SportsLeagueCatalog.league(tag: $0)?.key }, followed: followed) }
        XCTAssertEqual(offers([f1]), []); XCTAssertEqual(offers([f1, nhl]), ["NHL"]); XCTAssertEqual(offers([]), [])
    }
}
