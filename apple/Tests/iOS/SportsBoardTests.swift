import XCTest
@testable import Harbor

/// The scoreboard across midnight, with the scores and the clock given here.
@MainActor
final class SportsBoardTests: XCTestCase {
    private var before = SportsFavorites()
    private let board = SportsBoardStore()
    private var answers: [String: [SportsGame]] = [:]

    override func setUp() async throws {
        before = SportsFavoritesStore.shared.favorites
        let keys = ["NFL", "UFC"].compactMap { SportsLeagueCatalog.league(tag: $0)?.key }
        SportsFavoritesStore.shared.adopt { $0.leagues = keys; $0.personalized = true }
        board.ask = { [unowned self] leagues, dates, _ in
            let tags = Set(leagues.map(\.tag))
            var slice = SportsBoardSlice()
            slice.games = (answers[dates] ?? []).filter { tags.contains($0.league) }
            return slice
        }
    }
    override func tearDown() async throws { SportsFavoritesStore.shared.adopt { $0 = before } }

    private func at(_ day: Int, _ hour: Int, _ minute: Int = 0) -> Date {
        SportsDates.western().date(from: DateComponents(year: 2026, month: 12, day: day, hour: hour, minute: minute))!
    }
    private func game(_ id: String, _ state: SportsGameState, _ start: Date, league: String = "NFL") -> SportsGame {
        SportsGame(id: id, league: league, state: state, detail: "", home: SportsSide(id: "1", name: "Harbor Gulls", score: ""),
                   away: SportsSide(id: "2", name: "Pine Foxes", score: ""), start: start)
    }
    private func look(_ now: Date) async { board.clock = { now }; await board.refresh() }

    func testAGameUnderWayStaysOverMidnightUntilItIsOver() async {
        answers = ["20261221": [game("late", .live, at(21, 22, 30))], "20261222": [game("noon", .pre, at(22, 12))]]
        await look(at(21, 23, 50))
        XCTAssertEqual(board.today.map(\.id), ["late"])
        await look(at(22, 0, 5))
        XCTAssertEqual(board.today.map(\.id), ["late", "noon"])
        answers["20261221"] = [game("late", .post, at(21, 22, 30))]
        await look(at(22, 0, 40))
        XCTAssertEqual(board.today.map(\.id), ["noon"])
        XCTAssertEqual(board.yesterday.map(\.id), ["late"])
    }

    func testAFightFiledUnderYesterdayIsOnTodaysBoard() async {
        answers = ["20261221": [game("main", .pre, at(22, 4), league: "UFC"), game("next", .pre, at(23, 4), league: "UFC")]]
        await look(at(22, 1))
        XCTAssertEqual(board.today.map(\.id), ["main"])
        answers["20261221"] = [game("main", .post, at(22, 4), league: "UFC")]
        await look(at(22, 5))
        XCTAssertEqual(board.today.map(\.id), ["main"], "it began today")
        XCTAssertEqual(board.yesterday.map(\.id), [])
    }

    // MARK: The viewer's own day (BUG 922)

    /// The feed files by the American day. Whatever the hour, the board has the viewer's day, each game once.
    func testTheBoardHasTheViewersDayInEveryZone() async {
        typealias T = SportsOvernightTests
        for zone in T.zones {
            let calendar = T.calendar(zone)
            for (year, month, day) in T.days {
                let midnight = T.date(zone, year, month, day), board = SportsBoardStore()
                var games: [SportsGame] = [], asked: [String] = []
                board.calendar = { calendar }
                board.ask = { leagues, dates, _ in
                    asked.append(dates)
                    let tags = Set(leagues.map(\.tag))
                    return SportsBoardSlice(games: games.filter { tags.contains($0.league) && T.american($0.start!).hasPrefix(dates) })
                }
                for hour in [0, 7, 14, 22] {
                    let now = midnight.addingTimeInterval(Double(hour) * 3600 + 1200), what = "\(zone) \(year)-\(month)-\(day) \(hour)"
                    games = T.games(around: midnight, now: now)
                    board.clock = { now }
                    asked = []
                    await board.refresh()
                    let early = calendar.date(byAdding: .day, value: -1, to: midnight)!, tomorrow = calendar.date(byAdding: .day, value: 1, to: midnight)!
                    XCTAssertEqual(Set(board.today.map(\.id)), Set(games.filter { calendar.isDate($0.start!, inSameDayAs: now) || $0.isLive }.map(\.id)), "today, " + what)
                    XCTAssertEqual(Set(board.yesterday.map(\.id)), Set(games.filter { calendar.isDate($0.start!, inSameDayAs: early) && $0.state == .post }.map(\.id)), "yesterday, " + what)
                    XCTAssertEqual(Set(board.upcoming.map(\.id)), Set(games.filter { $0.start! >= tomorrow }.map(\.id)), "upcoming, " + what)
                    XCTAssertEqual(board.all.count, Set(board.all.map(\.uid)).count, "each once, " + what)
                    if zone == "America/New_York" {
                        XCTAssertEqual(Set(asked.filter { $0.count == 8 }), [T.american(now), T.american(early)], "no other day is asked, " + what)
                        if hour == 0 { XCTAssertEqual(asked.filter { $0.count == 8 }.count, 2, "each once, " + what) }
                    }
                }
            }
        }
    }

    /// One feed day is silent for a while, whichever it is: what it gave before stays, and its league is named.
    func testASilentFeedDayKeepsItsGames() async {
        typealias T = SportsOvernightTests
        for zone in T.zones {
            let calendar = T.calendar(zone), midnight = T.date(zone, 2026, 12, 22), now = midnight.addingTimeInterval(20 * 3600)
            let games = T.games(around: midnight, now: now)
            for quiet in SportsFeedDays.stamps(on: midnight, calendar: calendar) {
                var silent: Set<String> = []
                let board = SportsBoardStore(), what = "\(zone), \(quiet) silent"
                board.calendar = { calendar }; board.clock = { now }
                board.ask = { leagues, dates, _ in
                    if silent.contains(dates) { return SportsBoardSlice(failedLeagues: leagues.map(\.key)) }
                    let tags = Set(leagues.map(\.tag))
                    return SportsBoardSlice(games: games.filter { tags.contains($0.league) && T.american($0.start!).hasPrefix(dates) })
                }
                await board.refresh()
                let all = board.today.map(\.id)
                XCTAssertEqual(all.count, 24, zone)
                silent = [quiet]
                for _ in 1...3 { await board.refresh() }
                XCTAssertEqual(board.today.map(\.id), all, what)
                XCTAssertTrue(board.failure != nil || !board.failedLeagues.isEmpty, what)
                silent = []
                await board.refresh()
                XCTAssertEqual(board.today.map(\.id), all, what)
                XCTAssertEqual(board.failedLeagues, [], what)
            }
        }
    }

    /// A game is on at midnight, and any of the feed days is silent then. It stays until it is over.
    func testAGamePlayedAtMidnightStaysWhenAFeedDayIsSilent() async {
        typealias T = SportsOvernightTests
        for zone in T.zones {
            let calendar = T.calendar(zone), midnight = T.date(zone, 2026, 12, 22), start = midnight.addingTimeInterval(-90 * 60)
            for quiet in ["20261220", "20261221", "20261222", "20261223"] {
                var state = SportsGameState.live, silent: Set<String> = [], now = midnight.addingTimeInterval(-300)
                let board = SportsBoardStore(), what = "\(zone), \(quiet) silent"
                board.calendar = { calendar }; board.clock = { now }
                board.ask = { leagues, dates, _ in
                    if silent.contains(dates) { return SportsBoardSlice(failedLeagues: leagues.map(\.key)) }
                    return SportsBoardSlice(games: leagues.contains { $0.tag == "NFL" } && T.american(start).hasPrefix(dates) ? [T.game("late", state, start)] : [])
                }
                await board.refresh()
                silent = [quiet]
                for minute in [1, 2, 20] {
                    now = midnight.addingTimeInterval(Double(minute) * 60)
                    await board.refresh()
                    XCTAssertEqual(board.today.map(\.id), ["late"], "\(what), minute \(minute)")
                }
                silent = []; state = .post
                now = midnight.addingTimeInterval(40 * 60)
                await board.refresh()
                XCTAssertEqual(board.today.map(\.id), [], what)
                XCTAssertEqual(board.yesterday.map(\.id), ["late"], what)
            }
        }
    }

    // MARK: A league that stays silent (BUG 924)

    /// A board in `zone` whose silent leagues are those in `silent`; "all" is everything.
    private final class Feed { var games: [SportsGame] = []; var silent: Set<String> = []; var now = Date() }
    private func board(_ zone: String, _ feed: Feed) -> SportsBoardStore {
        let board = SportsBoardStore(), calendar = SportsOvernightTests.calendar(zone)
        board.calendar = { calendar }
        board.clock = { feed.now }
        board.ask = { leagues, dates, _ in
            let quiet = leagues.filter { feed.silent.contains($0.tag) || feed.silent.contains("all") }, tags = Set(leagues.map(\.tag)).subtracting(quiet.map(\.tag))
            return SportsBoardSlice(games: feed.games.filter { tags.contains($0.league) && SportsOvernightTests.american($0.start!).hasPrefix(dates) }, failedLeagues: quiet.map(\.key), fetchedAt: feed.now)
        }
        return board
    }

    func testASilentLeaguesGameDoesNotLookLiveForever() async throws {
        typealias T = SportsOvernightTests
        let nfl = try XCTUnwrap(SportsLeagueCatalog.league(tag: "NFL"))
        for zone in T.zones {
            for silent in ["NFL", "all"] {
                let noon = T.date(zone, 2026, 12, 22, 13), feed = Feed(), board = board(zone, feed), what = "\(zone), \(silent) silent"
                feed.games = [T.game("mine", .live, noon), T.game("done", .post, noon.addingTimeInterval(-4 * 3600)), T.game("fight", .pre, noon.addingTimeInterval(9 * 3600), league: "UFC")]
                feed.games[0].home.score = "7"; feed.games[0].away.score = "3"
                feed.now = noon.addingTimeInterval(3600)
                await board.refresh()
                feed.silent = [silent]
                for hour in [2.0, 4, 7] {
                    feed.now = noon.addingTimeInterval(hour * 3600)
                    await board.refresh()
                    XCTAssertEqual(board.live.map(\.id), ["mine"], "\(what), hour \(hour)")
                }
                feed.now = noon.addingTimeInterval(10 * 3600)
                await board.refresh()
                XCTAssertEqual(board.live, [], what)
                let mine = board.today.filter { $0.id == "mine" }
                XCTAssertEqual(mine.map(\.state), [.pre], "it stays on its day, " + what)
                XCTAssertEqual(mine.map(\.home.score), [""], "no result is made up, " + what)
                XCTAssertEqual(mine.map(\.start), [noon], what)
                XCTAssertTrue(board.today.contains { $0.id == "done" }, "a known result stays, " + what)
                XCTAssertTrue(board.failedLeagues.contains(nfl.key), what)
                feed.silent = []; feed.games[0].state = .post
                feed.now += 60
                await board.refresh()
                XCTAssertEqual(board.today.first { $0.id == "mine" }?.state, .post, what)
                XCTAssertEqual(board.failedLeagues, [], what)
            }
        }
    }

    /// A long game whose league goes on answering, then its last answer 59 and 61 minutes ago.
    func testALongGameIsLiveUntilAnHourAfterItsLastAnswer() async {
        typealias T = SportsOvernightTests
        for zone in T.zones {
            for silent in ["NFL", "all"] {
                let start = T.date(zone, 2026, 12, 22, 8), feed = Feed(), board = board(zone, feed), what = "\(zone), \(silent) silent"
                feed.games = [T.game("long", .live, start)]
                for hour in [1.0, 7, 9, 12] {
                    feed.now = start.addingTimeInterval(hour * 3600)
                    await board.refresh()
                    XCTAssertEqual(board.live.map(\.id), ["long"], "\(what), hour \(hour)")
                }
                feed.silent = [silent]
                for (minutes, live) in [(5.0, ["long"]), (59, ["long"]), (61, [])] {
                    feed.now = start.addingTimeInterval(12 * 3600 + minutes * 60)
                    await board.refresh()
                    XCTAssertEqual(board.live.map(\.id), live, "\(what), \(minutes) minutes")
                    XCTAssertEqual(board.today.map(\.id), ["long"], "\(what), \(minutes) minutes")
                }
                // It was still on after all.
                feed.silent = []
                feed.now += 60
                await board.refresh()
                XCTAssertEqual(board.live.map(\.id), ["long"], what)
            }
        }
    }

    /// The lists of the pages keep the board's order: after what is still to come, among the finished games.
    func testAQuietGameComesAfterWhatIsStillToCome() async {
        typealias T = SportsOvernightTests
        for zone in T.zones {
            let start = T.date(zone, 2026, 12, 22, 8), feed = Feed(), board = board(zone, feed)
            feed.games = [T.game("mine", .live, start), T.game("fight", .pre, start.addingTimeInterval(14 * 3600), league: "UFC"),
                          T.game("early", .post, start.addingTimeInterval(-3600), league: "UFC"), T.game("bout", .post, start.addingTimeInterval(3600), league: "UFC")]
            feed.now = start.addingTimeInterval(3600)
            await board.refresh()
            feed.silent = ["NFL"]
            feed.now = start.addingTimeInterval(10 * 3600)
            await board.refresh()
            XCTAssertEqual(board.today.map(\.id), ["fight", "bout", "mine", "early"], zone)
            XCTAssertEqual(board.today.map(\.state), [.pre, .post, .pre, .post], zone)
        }
    }

    func testOpenedAgainDaysLaterNothingOldIsLive() async throws {
        typealias T = SportsOvernightTests
        let nfl = try XCTUnwrap(SportsLeagueCatalog.league(tag: "NFL"))
        for zone in T.zones {
            for silent in ["NFL", "all"] {
                for hours in [12.0, 23, 27, 35, 47, 60] {
                    let start = T.date(zone, 2026, 12, 20, 21), feed = Feed(), board = board(zone, feed), what = "\(zone), \(silent) silent, \(hours) hours"
                    feed.games = [T.game("old", .live, start)]
                    feed.now = start.addingTimeInterval(5400)
                    await board.refresh()
                    XCTAssertEqual(board.live.map(\.id), ["old"], what)
                    feed.silent = [silent]
                    feed.now = start.addingTimeInterval(hours * 3600)
                    let ask = board.ask
                    var first: [String]?
                    board.ask = { [unowned board] leagues, dates, force in
                        if first == nil { first = await board.live.map(\.id) }
                        return await ask(leagues, dates, force)
                    }
                    for _ in 1...2 { await board.refresh() }
                    XCTAssertEqual(first, [], "while it waits for the answer, " + what)
                    let isYesterday = SportsOvernightTests.calendar(zone).isDate(start.addingTimeInterval(86400), inSameDayAs: feed.now)
                    XCTAssertFalse(board.today.contains { $0.id == "old" }, what)
                    XCTAssertEqual(board.yesterday.filter { $0.id == "old" }.map(\.state), isYesterday ? [.pre] : [], "on its own day, " + what)
                    XCTAssertTrue(board.failedLeagues.contains(nfl.key), what)
                }
            }
        }
    }

    /// The rule is for silent leagues only, and an event of several days isn't cut off.
    func testWhatAnswersOrGoesOnForDaysStaysLive() async {
        typealias T = SportsOvernightTests
        let keys = ["NFL", "UFC", "PGA", "ASHES"].compactMap { SportsLeagueCatalog.league(tag: $0)?.key }
        SportsFavoritesStore.shared.adopt { $0.leagues = keys }
        for zone in T.zones {
            let start = T.date(zone, 2026, 12, 21, 21), feed = Feed(), board = board(zone, feed)
            feed.games = [T.game("long", .live, start), T.game("cup", .live, start, league: "PGA"), T.game("test", .live, start, league: "ASHES")]
            feed.now = start.addingTimeInterval(3600)
            await board.refresh()
            feed.silent = ["PGA", "ASHES"]
            for hour in [6.0, 14, 20] {
                feed.now = start.addingTimeInterval(hour * 3600)
                await board.refresh()
                XCTAssertEqual(Set(board.live.map(\.id)), ["long", "cup", "test"], "\(zone), hour \(hour)")
            }
        }
    }

    // MARK: The day the page shows

    func testAPageLeftOpenMovesOnToTheNewDay() {
        var picked = SportsPickedDay(now: at(21, 18))
        XCTAssertFalse(picked.move(now: at(21, 23, 59)))
        XCTAssertTrue(picked.move(now: at(22, 0, 1)))
        XCTAssertEqual(picked.day, at(22, 0))
    }

    func testAnotherDayStaysWhenTheDateChanges() {
        var picked = SportsPickedDay(now: at(21, 18))
        picked.day = at(19, 0)
        picked.move(now: at(22, 8))
        XCTAssertEqual(picked.day, at(19, 0))
        picked.day = at(22, 0)
        picked.move(now: at(23, 8))
        XCTAssertEqual(picked.day, at(23, 0))
    }
}
