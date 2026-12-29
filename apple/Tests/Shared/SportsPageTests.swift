import XCTest
@testable import Harbor

/// What the front page of Sports puts where, with made-up games.
final class SportsPageTests: XCTestCase {
    private var calendar: Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "UTC")!; return c }
    private func at(_ day: Int, _ hour: Int, month: Int = 11, year: Int = 2026) -> Date { calendar.date(from: DateComponents(year: year, month: month, day: day, hour: hour))! }
    private func side(_ id: String, _ colors: String...) -> SportsSide { SportsSide(id: id, name: "Team \(id)", color: colors.first ?? "", altColor: colors.count > 1 ? colors[1] : "") }
    private func game(_ id: String, _ state: SportsGameState, _ start: Date, league: String = "NBA", home: String = "1") -> SportsGame {
        SportsGame(id: id, league: league, state: state, detail: "", home: side(home), away: side("2"), start: start)
    }
    private func mine(_ game: SportsGame) -> Bool { game.home.id == "mine" }
    private func lead(_ today: [SportsGame], _ upcoming: [SportsGame] = [], events: [SportsSkatingEvent] = [], now: Date) -> String? {
        SportsPage.lead(today: today, upcoming: upcoming, events: events, follows: mine, now: now, calendar: calendar)?.id
    }

    // MARK: The big picture

    func testYourTeamsLiveGameIsOnTopThenAnyLiveOne() {
        let now = at(3, 20), a = game("a", .live, at(3, 19)), b = game("b", .live, at(3, 19), home: "mine"), c = game("c", .pre, at(3, 21), home: "mine")
        XCTAssertEqual(lead([a, c, b], now: now), "NBA:b")
        XCTAssertEqual(lead([c, a], now: now), "NBA:a")
        XCTAssertEqual(lead([c, game("d", .pre, at(3, 20).addingTimeInterval(60))], now: now), "NBA:c", "yours within a day, before what is next")
    }

    func testALiveGameOlderThanADayIsStillOnTop() {
        XCTAssertEqual(lead([game("test", .live, at(1, 9), league: "ASHES")], now: at(3, 9)), "ASHES:test")
    }

    func testWithoutGamesTheSeasonCalendarStandsIn() throws {
        let event = try XCTUnwrap(SportsSkating.snowEvents.first { $0.city == "Killington" })
        XCTAssertEqual(lead([], [game("g", .pre, at(30, 20))], events: [event], now: event.startDate().addingTimeInterval(3600)), event.id, "it is on")
        XCTAssertEqual(lead([], [game("g", .pre, at(5, 20))], events: [event], now: at(3, 9)), "NBA:g", "the game is sooner")
        XCTAssertEqual(lead([], events: [event], now: at(3, 9)), event.id)
    }

    func testOnlyNothingAtAllLeavesThePageWithoutAPicture() {
        XCTAssertNil(lead([game("done", .post, at(3, 1))], now: at(3, 20)))
        var off = game("off", .pre, at(3, 22)); off.postponed = true
        XCTAssertNil(lead([off], now: at(3, 20)))
    }

    // MARK: Live now and Coming up

    func testLiveTilesHaveYoursFirstAndNotTheOneOnTop() {
        var games = (0 ..< 14).map { game("\($0)", .live, at(3, 19)) }
        games.append(game("my", .live, at(3, 19), home: "mine"))
        let tiles = SportsPage.live(games + games, follows: mine, lead: .game(games[0]))
        XCTAssertEqual(tiles.count, SportsPage.liveLimit)
        XCTAssertEqual(tiles.first?.id, "my")
        XCTAssertFalse(tiles.contains { $0.id == "0" })
        XCTAssertEqual(Set(tiles.map(\.uid)).count, tiles.count)
    }

    func testADailyLeagueCannotFillComingUpAndTheDatesStayInOrder() {
        var games: [SportsGame] = []
        for i in 0 ..< 60 { games.append(game("n\(i)", .pre, at(4 + i / 10, 12 + i % 10))) }
        games.append(game("cup", .pre, at(20, 12), league: "NFL"))
        let events = SportsSkating.snowEvents.filter { $0.city == "Killington" }
        let coming = SportsPage.coming(games.reversed(), events: events, lead: nil, now: at(3, 9), calendar: calendar)
        XCTAssertEqual(coming.count, SportsPage.comingLimit)
        XCTAssertTrue(coming.contains { $0.id == "NFL:cup" }); XCTAssertTrue(coming.contains { $0.id == events[0].id })
        XCTAssertEqual(coming.map(\.start), coming.map(\.start).sorted())
    }

    func testComingUpLeavesOutTodayTheOneOnTopAndWhatIsOff() {
        var off = game("off", .pre, at(5, 12)); off.canceled = true
        let top = game("top", .pre, at(4, 12))
        let coming = SportsPage.coming([game("now", .pre, at(3, 22)), top, off, game("ok", .pre, at(6, 12))], events: [], lead: .game(top), now: at(3, 9), calendar: calendar)
        XCTAssertEqual(coming.map(\.id), ["NBA:ok"])
    }

    // MARK: Words

    func testTheDayInOneLine() {
        let now = at(3, 20)
        func line(_ today: [SportsGame], _ next: [SportsGame] = []) -> [String?] {
            let s = SportsPage.summary(today: today, upcoming: next, events: [], now: now, calendar: calendar)
            return [SportsPage.first(s), SportsPage.second(s)]
        }
        XCTAssertEqual(line([game("a", .live, at(3, 19)), game("b", .pre, at(3, 22))]), ["1 live now · 1 more today", nil])
        XCTAssertEqual(line([game("b", .pre, at(3, 22))]), ["1 later today", nil])
        XCTAssertEqual(line([game("c", .post, at(3, 2))], [game("d", .pre, at(4, 1))]), ["1 finished today", "Your next event is tomorrow"])
        XCTAssertEqual(line([], [game("d", .pre, at(6, 23))]), ["Nothing on today", "Your next event is in 3 days"])
        XCTAssertEqual(line([]), ["Nothing on today", nil])
    }

    func testTheBigDate() throws {
        let english = Locale(identifier: "en_US")
        XCTAssertEqual(SportsPage.days(.game(game("a", .pre, at(9, 12))), calendar: calendar, locale: english).days, "9")
        let long = try XCTUnwrap(SportsSkating.snowEvents.first { $0.city == "Bormio" })
        let days = SportsPage.days(.event(long), locale: english)
        XCTAssertEqual(days.month, "December"); XCTAssertEqual(days.days, "28–29")
    }

    func testAHiddenOrderSaysNothing() {
        var race = game("r", .live, at(3, 19), league: "F1")
        race.field = ["One", "Two", "Three", "Four"].map { SportsSide(name: $0) }
        XCTAssertEqual(SportsPage.leaders(race, shows: true), ["One", "Two", "Three"])
        XCTAssertEqual(SportsPage.leaders(race, shows: false), [])
    }

    // MARK: Colors and pictures

    func testTextOnATeamsColorCanBeRead() {
        for hex in ["e20520", "ffd100", "00a651", "0033a0", "f5821f", "7ac143", "552583"] {
            let paint = SportsTeamPaint(hex)
            XCTAssertGreaterThanOrEqual(SportsTeamPaint.contrast(hex, paint.hasWhiteText ? "ffffff" : "000000"), 4.5, hex)
            XCTAssertGreaterThanOrEqual(SportsTeamPaint.contrast(paint.photoTone, "ffffff"), 4.45, hex)
        }
    }

    func testTwoTeamsNeverShareAColor() throws {
        let pair = try XCTUnwrap(SportsTeamPaint.pair(home: side("1", "e20520"), away: side("2", "d8102a", "ffd100")))
        XCTAssertEqual(pair.home.hex, "e20520"); XCTAssertEqual(pair.away.hex, "ffd100")
        XCTAssertTrue(try XCTUnwrap(SportsTeamPaint.pair(home: side("1", "e20520"), away: side("2", "d8102a"))).away.isNeutral)
        XCTAssertTrue(try XCTUnwrap(SportsTeamPaint.pair(home: side("1", "000000", "ffffff"), away: side("2", "0033a0"))).home.isNeutral)
        XCTAssertNil(SportsTeamPaint.pair(home: side("1", "111111"), away: side("2", "nonsense")))
    }

    func testEveryPictureNamedIsInTheApp() throws {
        var names = Set(SportsLeagueCatalog.populatedGroups.map { SportsPhoto.of(group: $0.key) } + ["", "chess"].map { SportsPhoto.of(group: $0) })
        for tag in ["NASCAR", "INDY", "MXGP", "MOTOGP", "WRC", "DAKAR", "NHRA", "WEC", "F1"] { names.insert(SportsPhoto.of(group: "motorsport", league: tag)) }
        for event in SportsSkating.events + SportsSkating.snowEvents {
            if let rink = SportsPhoto.rink(event) { names.formUnion([rink.hall, rink.boards]) } else { names.insert(SportsPhoto.snow(event)) }
        }
        #if os(iOS)
        for name in names { XCTAssertNotNil(PierPictures.url("sports/\(name)"), name) }
        #endif
        for sport in SportsCalendarSport.allCases where sport == .snow {
            let slopes = SportsSkating.events(sport).filter { $0.discipline == .alpine }.map(SportsPhoto.snow)
            XCTAssertFalse(zip(slopes, slopes.dropFirst()).contains { $0 == $1 }, "neighbors look the same")
        }
    }

    func testThePageIsNeverEmpty() {
        let event = SportsPageItem.event(SportsSkating.events(.ice)[0])
        let game = SportsPageItem.game(SportsGame(id: "1", league: "NBA", state: .live, detail: "", home: SportsSide(name: "A"), away: SportsSide(name: "B")))
        XCTAssertEqual(SportsPage.top(lead: nil, hasLoaded: false, hasFailed: false), .loading)
        XCTAssertEqual(SportsPage.top(lead: event, hasLoaded: false, hasFailed: false), .loading, "a game may still come")
        XCTAssertEqual(SportsPage.top(lead: event, hasLoaded: true, hasFailed: false), .item(event))
        XCTAssertEqual(SportsPage.top(lead: event, hasLoaded: false, hasFailed: true), .item(event), "the calendars need no internet")
        XCTAssertEqual(SportsPage.top(lead: nil, hasLoaded: false, hasFailed: true), .offline)
        XCTAssertEqual(SportsPage.top(lead: nil, hasLoaded: true, hasFailed: false), .empty)
        XCTAssertEqual(SportsPage.top(lead: game, hasLoaded: false, hasFailed: true), .item(game))
    }

    func testNicknames() {
        func name(_ n: String, _ l: String) -> String { SportsPage.nickname(SportsSide(name: n), league: l) }
        XCTAssertEqual(name("Los Angeles Lakers", "NBA"), "Lakers")
        XCTAssertEqual(name("Toronto Maple Leafs", "NHL"), "Maple Leafs")
        XCTAssertEqual(name("Manchester United", "EPL"), "Manchester United")
        XCTAssertEqual(name("Nets", "NBA"), "Nets")
    }

    func testNextForYouIsTheFirstOneStillToCome() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        func game(_ id: String, _ hours: Double, off: Bool = false) -> SportsGame {
            SportsGame(id: id, league: "NBA", state: .pre, detail: "", home: SportsSide(name: "A"), away: SportsSide(name: "B"), start: now.addingTimeInterval(hours * 3600), postponed: off)
        }
        let all = [game("late", 50), game("off", 1, off: true), game("past", -1), game("other", 2), game("next", 9)]
        XCTAssertEqual(SportsPage.nextForYou(today: [], upcoming: all, follows: { $0.id != "other" }, now: now)?.id, "next")
        XCTAssertNil(SportsPage.nextForYou(today: all, upcoming: [], follows: { _ in false }, now: now))
    }
}
