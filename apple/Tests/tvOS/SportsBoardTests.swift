import XCTest
@testable import Harbor

/// The scoreboard across midnight, with the scores and the clock given here.
@MainActor
final class SportsBoardTests: XCTestCase {
    private var before = SportsFavorites()
    private var board = SportsBoardStore()
    private var answers: [String: [SportsGame]] = [:]

    override func setUp() async throws {
        before = SportsFavoritesStore.shared.favorites
        let keys = ["NFL", "UFC"].compactMap { SportsLeagueCatalog.league(tag: $0)?.key }
        SportsFavoritesStore.shared.adopt { $0.leagues = keys; $0.personalized = true }
        setBoard()
    }
    private func setBoard() {
        board.calendar = { SportsOvernightTests.calendar("America/New_York") }
        board.ask = { [unowned self] leagues, dates, _ in
            let tags = Set(leagues.map(\.tag))
            var slice = SportsBoardSlice()
            slice.fetchedAt = board.clock()
            slice.games = (answers[dates] ?? []).filter { tags.contains($0.league) }
            return slice
        }
    }
    override func tearDown() async throws { SportsFavoritesStore.shared.adopt { $0 = before } }

    /// In New York, where the feed's days begin, so that the lists below are right wherever this runs.
    private func at(_ day: Int, _ hour: Int, _ minute: Int = 0) -> Date { SportsOvernightTests.date("America/New_York", 2026, 12, day, hour, minute) }
    private func here(_ day: Int, _ hour: Int, _ minute: Int = 0) -> Date {
        SportsDates.western().date(from: DateComponents(year: 2026, month: 12, day: day, hour: hour, minute: minute))!
    }
    private func game(_ id: String, _ state: SportsGameState, _ start: Date, league: String = "NFL") -> SportsGame {
        SportsGame(id: id, league: league, state: state, detail: "", home: SportsSide(id: "1", name: "Harbor Gulls", score: ""),
                   away: SportsSide(id: "2", name: "Pine Foxes", score: ""), start: start)
    }
    /// How the notice names a new date, on whatever day this runs.
    private func moved(to start: Date) -> String { "Postponed to " + SportsFormat.start(start).prefix { $0 != "·" }.trimmingCharacters(in: .whitespaces) }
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
        var picked = SportsPickedDay(now: here(21, 18))
        XCTAssertFalse(picked.move(now: here(21, 23, 59)))
        XCTAssertTrue(picked.move(now: here(22, 0, 1)))
        XCTAssertEqual(picked.day, here(22, 0))
    }

    func testAnotherDayStaysWhenTheDateChanges() {
        var picked = SportsPickedDay(now: here(21, 18))
        picked.day = here(19, 0)
        picked.move(now: here(22, 8))
        XCTAssertEqual(picked.day, here(19, 0))
        picked.day = here(22, 0)
        picked.move(now: here(23, 8))
        XCTAssertEqual(picked.day, here(23, 0))
    }

    /// The page's own line said "play TBD at 1:00 PM" (BUG 646).
    func testTheLineNamesNoUnknownOpponent() throws {
        let noon = try XCTUnwrap(Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: Date()))
        func line(_ other: String) -> String {
            var one = game("one", .pre, noon)
            one.away.name = other; one.timeSet = true
            let team = SportsTeam(id: one.home.id, leagueKey: one.leagueDef?.key ?? "", group: one.group, name: one.home.name, abbr: "", logo: "")
            return SportsBriefing.line(today: [one], upcoming: [], teams: [team], now: noon)
        }
        let hour = noon.formatted(date: .omitted, time: .shortened)
        for other in ["TBD", "Winner: QF1"] { XCTAssertEqual(line(other), "Harbor Gulls play at \(hour).") }
        XCTAssertEqual(line("Pine Foxes"), "Harbor Gulls play Pine Foxes at \(hour).")
    }

    // MARK: Called off

    /// One game as ESPN lists it, on the scoreboard and in a team's own schedule.
    private func listed(_ id: String, _ start: Date, _ name: String, filed: String, score: String = "") -> [String: Any] {
        func side(_ id: String, _ place: String) -> [String: Any] { ["id": id, "homeAway": place, "score": score, "team": ["id": id, "displayName": "Team " + id]] }
        return ["id": id, "date": ISO8601DateFormatter().string(from: start),
                "competitions": [["id": id, "date": ISO8601DateFormatter().string(from: start), "status": ["type": ["name": name, "state": filed, "shortDetail": "Word"]],
                                  "competitors": [side("9", "home"), side("2", "away")]] as [String: Any]]]
    }
    private let gulls = SportsTeam(id: "9", leagueKey: SportsLeagueCatalog.league(tag: "NFL")!.key, group: "football", name: "Team 9", abbr: "", logo: "")

    /// A postponed or canceled game was a team's next game or its last result (BUG 647).
    func testACalledOffGameIsNeitherNextNorLast() throws {
        let league = try XCTUnwrap(SportsLeagueCatalog.league(tag: "NFL"))
        for name in ["STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_ABANDONED"] {
            for filed in ["pre", "in", "post"] {
                let rows = [listed("won", at(15, 12), "STATUS_FINAL", filed: "post", score: "3"), listed("off", at(23, 12), name, filed: filed, score: "0"), listed("next", at(25, 12), "STATUS_SCHEDULED", filed: "pre")]
                let schedule = SportsTeamParser.schedule(SportsJSON(["events": rows]), league: league)
                for games in [schedule, SportsESPNParser.games(from: rows.map { SportsJSON($0) }, league: league)] {
                    let card = SportsTeamCard(team: gulls, color: "", altColor: "", standing: "", record: "", games: games)
                    XCTAssertEqual(games.map(\.state), [.post, .post, .pre], name + filed)
                    XCTAssertEqual([card.next(now: at(22, 12))?.id, card.last?.id], ["next", "won"], name + filed)
                    XCTAssertEqual(card.form.map(\.id), ["won"], name + filed)
                    XCTAssertNil(games.first { $0.id == "off" }?.result(for: gulls), name + filed)
                }
            }
        }
        // The other feed names it in several ways, now and then with a score.
        for status in ["Postponed", "Match Postponed", "CANC", "Canceled", "Match Cancelled", "ABD", "Match Abandoned"] {
            let row: [String: Any] = ["idEvent": "off", "strStatus": status, "dateEvent": "2026-12-23", "strTime": "12:00:00", "intHomeScore": "1", "intAwayScore": "0",
                                      "idHomeTeam": "9", "strHomeTeam": "Team 9", "idAwayTeam": "2", "strAwayTeam": "Team 2"]
            let game = try XCTUnwrap(SportsDBEvent(SportsJSON(row))?.game(league))
            XCTAssertEqual(game.state, .post, status)
            XCTAssertFalse(game.isPlayed, status)
            XCTAssertEqual(game.postponed, status.contains("Postponed"), status)
        }
    }

    /// It is told only when the team has nothing else near (BUG 647).
    func testACalledOffGameDoesNotLead() {
        let now = at(22, 12)
        var off = game("off", .post, now), today = game("today", .post, now), won = game("won", .post, at(21, 12))
        off.postponed = true; today.home.score = "2"; won.home.score = "2"
        let next = game("next", .pre, at(23, 12))
        let team = SportsTeam(id: "1", leagueKey: gulls.leagueKey, group: "football", name: "Harbor Gulls", abbr: "", logo: "")
        func lead(_ today: [SportsGame], _ upcoming: [SportsGame], _ yesterday: [SportsGame]) -> String? {
            SportsTaste(teams: [team], opened: [:]).lead(today: today, upcoming: upcoming, yesterday: yesterday, onlyMine: true, now: now)?.game.id
        }
        XCTAssertEqual(lead([off, today], [next], [won]), "today")
        XCTAssertEqual(lead([off], [next], [won]), "next")
        XCTAssertEqual(lead([off], [], [won]), "won")
        XCTAssertEqual(lead([off], [], []), "off")
        XCTAssertNil(lead([], [], [off]))
    }

    /// Reminders were called "TBD vs TBD", all alike (BUG 641).
    func testAReminderSaysWhichGameWhileTheTeamsAreOpen() {
        func title(_ home: String, _ away: String, round: String = "", note: String = "", ground: String = "", hour: Bool = true) -> String {
            var one = game("one", .pre, at(23, 13))
            one.home.name = home; one.away.name = away; one.timeSet = hour; one.note = note
            one.context = SportsEventContext(round: round, venue: ground)
            return one.reminderTitle
        }
        let day = Date.FormatStyle.dateTime.weekday().month().day()
        let league = SportsLeagueCatalog.league(tag: "NFL")!.name
        XCTAssertEqual(title("Harbor Gulls", "Pine Foxes", round: "Final"), "Harbor Gulls vs Pine Foxes")
        for open in ["TBD", "To be determined", "Winner: QF1", "Runner-up Group A", "NFC Champion", "Seed 1",
                     "Group A Winners", "Group C Second Place", "W49", "L 101", "2B", "3A/B/C/D", "Player TBD", "Fighter to be announced", "Winner Wild Card", "Winner Round 2", "NFC Wild Card Winner", "Wild Card 1", "East Champion",
                     "AL Wild Card", "NFC Wild Card", "National League Wild Card", "NFC Wildcard", "Wild Card", "Winner AL Wild Card", "W101/W102", "L101/102", "RU49", "1st A", "3rd A/B/C", "Winner A", "Winner of B/C", "Team 1", "Player 2",
                     "Qualifier", "Qualifier 1", "Lucky Loser", "Runner-up A", "2nd Place A", "W Match 49", "SF1", "QF1", "Finalist 1", "AFC #1 Seed"] {
            XCTAssertEqual(title("Harbor Gulls", open, note: "Game 1"), "Harbor Gulls vs TBD", open)
            XCTAssertEqual(title(open, open, note: "Game 1"), "\(league) · Game 1", open)
        }
        XCTAssertEqual(title("TBD", "TBD", round: "Final", ground: "Gull Park"), "\(league) · Final")
        XCTAssertEqual(title("TBD", "TBD", ground: "Gull Park"), "\(league) · \(at(23, 13).formatted(day.hour().minute())) · Gull Park")
        XCTAssertEqual(title("TBD", "TBD", hour: false), "\(league) · \(at(23, 13).formatted(day))")
        for name in ["Seed United", "Winners Circle", "Unknown Pleasures", "Wildcard", "Wildcard Gaming", "W7M Esports", "3DMAX", "Player One Esports", "Winner Roundhouse", "Group Winners Club", "G2",
                     "Wild Card Gaming", "Team Liquid", "Team 3D", "Team 100", "Player 2 Esports", "Winner Alpha", "1st Armored", "W101 Gaming", "RU49 Esports", "Rugby United", "AL Rayyan", "NFC Wildcats",
                     "A1", "Qualifier Esports", "Lucky Losers Club", "Finalist Gaming", "SF Giants", "SF100", "W Match Club", "Runner-up Athletics", "2nd Place Athletic", "AFC Bournemouth"] { XCTAssertEqual(title("Harbor Gulls", name), "Harbor Gulls vs \(name)") }
    }

    // MARK: A reminder that is set already (BUG 679)

    /// A reminder five minutes before its game, and what is said when the lists have `lists` by then.
    private func said(_ lists: [String: [SportsGame]], then more: (SportsAlerts, inout Date) async -> Void = { _, _ in }) async -> (told: [String], left: [SportsReminder]) {
        let kept = AppSettings.shared[.sportsReminders]
        AppSettings.shared[.sportsReminders] = []
        defer { AppSettings.shared[.sportsReminders] = kept }
        var told: [String] = [], now = at(22, 11, 55)
        let alerts = SportsAlerts()
        alerts.board = board
        alerts.tell = { told.append(String($0.message.prefix { $0 != "·" }).trimmingCharacters(in: .whitespaces)) }
        alerts.ask = { _, dates in SportsBoardSlice(games: lists[dates] ?? [], failedLeagues: lists.isEmpty ? ["x"] : []) }
        alerts.toggle(game("one", .pre, at(22, 12)))
        await alerts.look(now: now); alerts.remind(now: now)
        now = at(22, 12)
        await alerts.look(now: now); alerts.remind(now: now)
        await more(alerts, &now)
        return (told, alerts.reminders)
    }
    private func off(_ canceled: Bool) -> SportsGame {
        var one = game("one", .post, at(22, 12))
        one.canceled = canceled; one.postponed = !canceled
        return one
    }

    func testAReminderOfAGameThatIsOffStaysQuiet() async {
        let canceled = await said(["20261222": [off(true)]])
        XCTAssertEqual(canceled.told, [])
        XCTAssertEqual(canceled.left, [])
        let postponed = await said(["20261222": [off(false)]])
        XCTAssertEqual(postponed.told, ["Postponed"], "BUG 530: once, though nothing was said before")
        XCTAssertEqual(postponed.left.map(\.isOff), [true], "waits for a new date")
    }

    /// BUG 530: the notice names the teams, also when the reminder was set before they were known, and getting an hour is no move.
    func testAPostponedGameIsToldWithItsTeams() async {
        func news(_ first: SportsGame, _ steps: [SportsGame]) async -> (told: [String], left: [SportsReminder]) {
            let kept = AppSettings.shared[.sportsReminders]
            AppSettings.shared[.sportsReminders] = []
            defer { AppSettings.shared[.sportsReminders] = kept }
            var told: [String] = []
            let alerts = SportsAlerts()
            alerts.board = board
            alerts.tell = { told.append("\($0.title): \($0.message.prefix { $0 != "·" }.trimmingCharacters(in: .whitespaces))") }
            alerts.toggle(first)
            for (n, step) in steps.enumerated() {
                alerts.ask = { _, _ in SportsBoardSlice(games: [step]) }
                let now = at(22, 1 + n)
                await alerts.look(now: now); alerts.remind(now: now)
            }
            return (told, alerts.reminders)
        }
        let teams = "Harbor Gulls vs Pine Foxes"
        var open = game("one", .pre, at(22, 12))
        open.home.name = "TBD"; open.away.name = "TBD"
        let new = game("one", .pre, at(24, 12))
        let moved = await news(open, [new, new])
        XCTAssertEqual(moved.told, ["\(teams): \(self.moved(to: at(24, 12)))"])
        XCTAssertEqual(moved.left.map(\.start), [at(24, 12)], "the reminder moved too")
        let back = await news(open, [new, game("one", .pre, at(22, 12)), new])
        XCTAssertEqual(back.told, ["\(teams): \(self.moved(to: at(24, 12)))"], "an older list in between")
        let off = await news(game("one", .pre, at(22, 12)), [self.off(false), self.off(false), new])
        XCTAssertEqual(off.told, ["\(teams): Postponed"])
        XCTAssertEqual(off.left.map(\.start), [at(24, 12)])
        // A day without an hour begins at midnight here.
        var noHour = game("one", .pre, here(22, 0))
        noHour.timeSet = false
        let evening = await news(noHour, [game("one", .pre, at(22, 22))])
        XCTAssertEqual(evening.told, [], "the same day, only with its hour")
        XCTAssertEqual(evening.left.map(\.start), [at(22, 22)])
        XCTAssertNil(evening.left.first?.offFrom)
        // Eleven in the morning of the 23rd in New York, wherever this runs.
        let morning = SportsDates.parse("2026-12-23T16:00Z")!, next = await news(noHour, [game("one", .pre, morning)])
        XCTAssertEqual(next.told, ["\(teams): \(self.moved(to: morning))"], "the next morning is another day")
        XCTAssertEqual(next.left.map(\.offFrom), [here(22, 9)])
        // A quarter past ten in the evening of the 22nd in New York, already the 23rd in Berlin or Sydney.
        XCTAssertFalse(SportsReminder(noHour)!.isMoved(to: SportsReminder(game("one", .pre, SportsDates.parse("2026-12-23T03:15Z")!))!))
    }

    /// BUG 531: two reminders in one tournament.
    func testTwoRemindersInOneTournamentDiffer() {
        func match(_ id: String, _ home: String, _ away: String, _ round: String) -> SportsGame {
            var one = game(id, .pre, at(23, 13))
            one.home.name = home; one.away.name = away; one.context = SportsEventContext(name: "Gull Open", round: round)
            return one
        }
        XCTAssertEqual([match("a", "A. Gull", "B. Fox", "Semifinal"), match("b", "TBD", "TBD", "Final")].compactMap { SportsReminder($0)?.title }, ["A. Gull vs B. Fox", "Gull Open · Final"])
        let early = SportsReminder(match("b", "TBD", "TBD", "Final"))!
        XCTAssertEqual(early.following(match("b", "A. Gull", "C. Tern", "Final"))?.title, "A. Gull vs C. Tern", "named once they are known")
    }

    func testAReminderMovesWithItsGame() async {
        let later = await said(["20261222": [game("one", .pre, at(22, 15))]])
        XCTAssertEqual(later.told, [])
        XCTAssertEqual(later.left.map(\.start), [at(22, 15)])
        // Another day: gone from the old one, found in the month.
        let moved = await said(["202612": [game("one", .pre, at(24, 12))]]) { alerts, now in
            XCTAssertEqual(alerts.reminders.map(\.start), [self.at(24, 12)])
            now = self.at(24, 11, 55)
            alerts.remind(now: now)
        }
        XCTAssertEqual(moved.told, [self.moved(to: at(24, 12)), "Starts in 5 min"])
        // Postponed first, a new date a day later.
        let after = await said(["20261222": [off(false)]]) { alerts, now in
            alerts.ask = { _, dates in SportsBoardSlice(games: dates == "202612" ? [self.game("one", .pre, self.at(26, 12))] : [self.off(false)]) }
            await alerts.look(now: self.at(23, 12))
        }
        XCTAssertEqual(after.left.map(\.start), [at(26, 12)])
        XCTAssertEqual(after.left.map(\.isOff), [nil])
    }

    /// BUG 687: moved forward, and seen only once it was being played or over.
    func testAGameThatBeganEarlierIsNotSaidToStart() async {
        let over = await said(["20261222": [game("one", .post, at(22, 9))]])
        XCTAssertEqual(over.told, [])
        XCTAssertEqual(over.left, [])
        let on = await said(["20261222": [game("one", .live, at(22, 11))]])
        XCTAssertEqual(on.told, ["On since \(at(22, 11).formatted(date: .omitted, time: .shortened))"], "once")
        XCTAssertEqual(on.left, [])
        let long = await said(["20261222": [game("one", .live, at(22, 8))]])
        XCTAssertEqual(long.told, [], "too long ago to say")
        XCTAssertEqual(long.left, [])
        // Under way at its own time.
        let now = await said(["20261222": [game("one", .live, at(22, 12))]])
        XCTAssertEqual(now.told, ["Starts in 5 min", "Starting now"])
    }

    /// BUG 692: off or moved after "Starts in 5 min" was said.
    func testAGameThatIsOffAfterItsReminderIsStillTold() async {
        func after(_ lists: [String: [SportsGame]]) async -> (told: [String], left: [SportsReminder]) {
            let kept = AppSettings.shared[.sportsReminders]
            AppSettings.shared[.sportsReminders] = []
            defer { AppSettings.shared[.sportsReminders] = kept }
            var told: [String] = []
            let alerts = SportsAlerts()
            alerts.board = board
            alerts.tell = { told.append(String($0.message.prefix { $0 != "·" }).trimmingCharacters(in: .whitespaces)) }
            alerts.toggle(game("one", .pre, at(22, 12)))
            alerts.ask = { _, _ in SportsBoardSlice(games: [self.game("one", .pre, self.at(22, 12))]) }
            await alerts.look(now: at(22, 11, 55)); alerts.remind(now: at(22, 11, 55))
            alerts.ask = { _, dates in SportsBoardSlice(games: lists[dates] ?? []) }
            for minute in [57, 59] { await alerts.look(now: at(22, 11, minute)); alerts.remind(now: at(22, 11, minute)) }
            return (told, alerts.reminders)
        }
        let canceled = await after(["20261222": [off(true)]])
        XCTAssertEqual(canceled.told, ["Starts in 5 min", "Canceled"])
        XCTAssertEqual(canceled.left, [])
        let postponed = await after(["20261222": [off(false)]])
        XCTAssertEqual(postponed.told, ["Starts in 5 min", "Postponed"], "once")
        XCTAssertEqual(postponed.left.map(\.isOff), [true])
        let moved = await after(["202612": [game("one", .pre, at(24, 12))]])
        XCTAssertEqual(moved.told, ["Starts in 5 min", self.moved(to: at(24, 12))])
        XCTAssertEqual(moved.left.map(\.start), [at(24, 12)])
        let late = await after(["20261222": [game("one", .pre, at(22, 15))]])
        XCTAssertEqual(late.told, ["Starts in 5 min"], "later that day is only later")
        let over = await after(["20261222": [game("one", .post, at(22, 9))]])
        XCTAssertEqual(over.told, ["Starts in 5 min"])
    }

    /// BUG 693: told as postponed, or moved a little after "Starts in 5 min", and canceled then.
    func testACanceledGameIsToldAfterEarlierNews() async {
        func news(_ steps: [(at: Date, lists: [String: [SportsGame]])], notice: Bool = true) async -> [String] {
            let kept = AppSettings.shared[.sportsReminders]
            AppSettings.shared[.sportsReminders] = []
            defer { AppSettings.shared[.sportsReminders] = kept }
            var told: [String] = []
            let alerts = SportsAlerts()
            alerts.board = board
            alerts.tell = { told.append(String($0.message.prefix { $0 != "·" }).trimmingCharacters(in: .whitespaces)) }
            alerts.toggle(game("one", .pre, at(22, 12)))
            for step in (notice ? [(at(22, 11, 55), ["20261222": [game("one", .pre, at(22, 12))]])] : []) + steps {
                alerts.ask = { _, dates in SportsBoardSlice(games: step.1[dates] ?? []) }
                await alerts.look(now: step.0); alerts.remind(now: step.0)
            }
            XCTAssertEqual(alerts.reminders, [])
            return told
        }
        let postponed = ["20261222": [off(false)]], canceled = ["20261222": [off(true)]]
        let first = await news([(at(22, 11, 58), postponed), (at(22, 13), canceled), (at(22, 15), canceled)])
        XCTAssertEqual(first, ["Starts in 5 min", "Postponed", "Canceled"])
        var late = game("one", .post, at(22, 12, 30))
        late.canceled = true
        let moved = await news([(at(22, 11, 58), ["20261222": [game("one", .pre, at(22, 12, 30))]]), (at(22, 12, 14), ["20261222": [late]])])
        XCTAssertEqual(moved, ["Starts in 5 min", "Canceled"])
        // A new date was found, and then that is off too.
        var gone = game("one", .post, at(24, 12))
        gone.canceled = true
        let dated = await news([(at(22, 11, 58), postponed), (at(22, 13), ["20261222": [off(false)], "202612": [game("one", .pre, at(24, 12))]]), (at(24, 9), ["20261224": [gone]])])
        XCTAssertEqual(dated, ["Starts in 5 min", "Postponed", "Canceled"])
        let quiet = await news([(at(22, 11, 30), postponed), (at(22, 13), canceled)], notice: false)
        XCTAssertEqual(quiet, ["Postponed", "Canceled"], "BUG 530: a postponement is always said, and then the rest too")
    }

    /// BUG 693: the old day goes on showing the game as postponed after its new date is known, with the page open too.
    func testAnOldDayThatStaysPostponedIsToldOnce() async {
        func run(open: Bool, notice: Bool, both: Bool) async -> (told: [String], left: SportsReminder?) {
            let kept = AppSettings.shared[.sportsReminders]
            AppSettings.shared[.sportsReminders] = []
            defer { AppSettings.shared[.sportsReminders] = kept }
            var told: [String] = []
            board = SportsBoardStore(); setBoard()
            let alerts = SportsAlerts()
            alerts.board = board
            alerts.tell = { told.append(String($0.message.prefix { $0 != "·" }).trimmingCharacters(in: .whitespaces)) }
            alerts.ask = { [unowned self] _, dates in SportsBoardSlice(games: answers[dates] ?? []) }
            alerts.toggle(game("one", .pre, at(22, 12)))
            for minute in stride(from: notice ? 0 : 5, through: 360, by: 5) {
                let now = at(22, 11, 50).addingTimeInterval(Double(minute) * 60)
                answers = minute == 0 ? ["20261222": [game("one", .pre, at(22, 12))]] : ["20261222": [off(false)]]
                if both || minute > 5 { answers["202612"] = minute == 0 ? [] : [game("one", .pre, at(26, 12))] }
                if open { await look(now) }
                await alerts.look(now: now); alerts.remind(now: now)
            }
            // The new date is given up as well: that is news.
            var again = game("one", .post, at(26, 12))
            again.postponed = true
            answers = ["20261226": [again]]
            let left = alerts.reminders.first
            await alerts.look(now: at(26, 9)); alerts.remind(now: at(26, 9))
            XCTAssertEqual(alerts.reminders.map(\.isOff), [true])
            return (told, left)
        }
        for open in [true, false] {
            for both in [true, false] {
                let told = await run(open: open, notice: true, both: both)
                XCTAssertEqual(told.told, ["Starts in 10 min", both ? self.moved(to: at(26, 12)) : "Postponed", "Postponed"], "open \(open), both \(both)")
                XCTAssertEqual(told.left?.start, at(26, 12))
                XCTAssertNil(told.left?.isOff)
                let quiet = await run(open: open, notice: false, both: both)
                XCTAssertEqual(quiet.told, Array(told.told.dropFirst()), "the same without the first notice")
                XCTAssertEqual(quiet.left?.start, at(26, 12))
                XCTAssertNil(quiet.left?.isOff)
            }
        }
    }

    /// BUG 693: moved half an hour and postponed then, with a month that has the first start.
    func testAnOlderMonthDoesNotBringTheFirstStartBack() async {
        for notice in [true, false] {
            let kept = AppSettings.shared[.sportsReminders]
            AppSettings.shared[.sportsReminders] = []
            defer { AppSettings.shared[.sportsReminders] = kept }
            var told: [String] = []
            let alerts = SportsAlerts()
            alerts.board = board
            alerts.tell = { told.append(String($0.message.prefix { $0 != "·" }).trimmingCharacters(in: .whitespaces)) }
            let first = game("one", .pre, at(22, 12))
            var gone = game("one", .post, at(22, 12, 30))
            gone.postponed = true
            alerts.toggle(first)
            for (minute, day) in [(notice ? 50 : 40, first), (53, game("one", .pre, at(22, 12, 30))), (56, gone), (59, gone), (60, gone), (62, gone)] {
                alerts.ask = { _, dates in SportsBoardSlice(games: dates == "20261222" ? [day] : [first]) }
                let now = at(22, 11).addingTimeInterval(Double(minute) * 60)
                await alerts.look(now: now); alerts.remind(now: now)
            }
            await alerts.look(now: at(22, 12, 20)); alerts.remind(now: at(22, 12, 20))
            XCTAssertEqual(told, notice ? ["Starts in 10 min", "Postponed"] : ["Postponed"])
            XCTAssertEqual(alerts.reminders.map(\.isOff), [true])
        }
    }

    /// BUG 711: the new start is earlier than the one that was given up, and the lists have both.
    func testAnEarlierNewStartIsNotMissed() async {
        for open in [true, false] {
            for (first, both) in [(true, true), (true, false), (false, true), (false, false)] {
                let kept = AppSettings.shared[.sportsReminders]
                AppSettings.shared[.sportsReminders] = []
                defer { AppSettings.shared[.sportsReminders] = kept }
                var told: [String] = []
                board = SportsBoardStore(); setBoard()
                let alerts = SportsAlerts()
                alerts.board = board
                alerts.tell = { told.append(String($0.message.prefix { $0 != "·" }).trimmingCharacters(in: .whitespaces)) }
                alerts.ask = { [unowned self] _, dates in SportsBoardSlice(games: answers[dates] ?? []) }
                alerts.toggle(game("one", .pre, at(22, 20)))
                var old = game("one", .post, at(22, 20))
                old.postponed = true
                let new = game("one", .pre, at(22, 14))
                for minute in stride(from: first ? 0 : 70, through: 370, by: 2) {
                    let now = at(22, 8).addingTimeInterval(Double(minute) * 60)
                    answers = minute < 70 ? ["20261222": [old]] : ["20261222": both ? [old, new] : [old], "202612": [old, new]]
                    if open { await look(now) }
                    await alerts.look(now: now); alerts.remind(now: now)
                }
                XCTAssertEqual(told, (first ? ["Postponed"] : []) + ["Starts in 10 min", "Starting now"], "open \(open), postponed first \(first), both in one list \(both)")
                XCTAssertEqual(alerts.reminders, [])
            }
        }
    }

    /// BUG 711: the lists keep the start that was given up. A reminder set at the new one still comes, and nothing starts that is off there too.
    func testTheStartThatWasGivenUpDoesNotCount() async {
        for (open, turned) in [(true, true), (true, false), (false, true), (false, false)] {
            for (hour, end) in [(14, "on"), (20, "canceled"), (20, "postponed")] {
                let kept = AppSettings.shared[.sportsReminders]
                AppSettings.shared[.sportsReminders] = []
                defer { AppSettings.shared[.sportsReminders] = kept }
                var told: [String] = []
                board = SportsBoardStore(); setBoard()
                let alerts = SportsAlerts()
                alerts.board = board
                alerts.tell = { told.append(String($0.message.prefix { $0 != "·" }).trimmingCharacters(in: .whitespaces)) }
                alerts.ask = { [unowned self] _, dates in SportsBoardSlice(games: answers[dates] ?? []) }
                alerts.toggle(game("one", .pre, at(22, hour)))
                var old = game("one", .post, at(22, 20)), gone = game("one", .post, at(22, 14))
                old.postponed = true
                gone.canceled = end == "canceled"; gone.postponed = end == "postponed"
                for minute in stride(from: 0, through: 370, by: 2) {
                    let now = at(22, 8).addingTimeInterval(Double(minute) * 60)
                    let list = [old, end == "on" || minute < 200 ? game("one", .pre, at(22, 14)) : gone]
                    answers = ["20261222": turned ? list.reversed() : list]
                    if open { await look(now) }
                    await alerts.look(now: now); alerts.remind(now: now)
                }
                let what = "set at \(hour), \(end), open \(open), turned \(turned)"
                XCTAssertEqual(told, end == "on" ? ["Starts in 10 min", "Starting now"] : end == "postponed" ? ["Postponed"] : [], what)
                XCTAssertEqual(alerts.reminders.map(\.isOff), end == "postponed" ? [true] : [], what)
            }
        }
    }

    /// BUG 711: an earlier start that only an older answer has, or one without an hour, doesn't bring a postponed game back.
    func testAnOlderListDoesNotBringAPostponedGameBack() async {
        for open in [true, false] {
            // "start", "no hour" and "no hour, same list": what is left of it. "gone": only the earlier start is left, so it is the new one.
            for older in ["start", "no hour", "no hour, same list", "canceled", "gone"] {
                let kept = AppSettings.shared[.sportsReminders]
                AppSettings.shared[.sportsReminders] = []
                defer { AppSettings.shared[.sportsReminders] = kept }
                var told: [String] = []
                board = SportsBoardStore(); setBoard()
                let alerts = SportsAlerts()
                alerts.board = board
                alerts.tell = { told.append(String($0.message.prefix { $0 != "·" }).trimmingCharacters(in: .whitespaces)) }
                alerts.ask = { [unowned self] _, dates in SportsBoardSlice(games: answers[dates] ?? []) }
                let first = game("one", .pre, at(22, 12, 30))
                alerts.toggle(first)
                var off = game("one", .post, at(22, 12, 30))
                off.postponed = older != "canceled"; off.canceled = older == "canceled"
                var old = game("one", .pre, at(22, 12))
                if older.hasPrefix("no hour") { old = game("one", .pre, here(22, 0)); old.timeSet = false }
                for minute in stride(from: 0, through: 300, by: 2) {
                    let now = at(22, 8).addingTimeInterval(Double(minute) * 60)
                    answers = ["20261222": minute < 60 ? [first] : older == "no hour, same list" ? [off, old] : [off], "202612": [old]]
                    if older == "gone", minute >= 60 { answers = minute < 130 ? ["20261222": [off]] : ["20261222": [old], "202612": [old]] }
                    if open { await look(now) }
                    await alerts.look(now: now); alerts.remind(now: now)
                }
                let what = "\(older), open \(open)"
                XCTAssertEqual(told, (older == "canceled" ? [] : ["Postponed"]) + (older == "gone" ? ["Starts in 10 min", "Starting now"] : []), what)
                XCTAssertEqual(alerts.reminders.map(\.isOff), older == "gone" || older == "canceled" ? [] : [true], what)
            }
        }
        var moving = SportsReminder(game("one", .pre, at(22, 20)))!
        for turn in 1...40 { moving = moving.following(game("one", .pre, at(22, 20, turn % 2 * 30)))! }
        XCTAssertEqual(moving.before?.count, 2, "what is kept doesn't grow")
    }

    func testWithoutAnAnswerTheReminderStillComes() async {
        let offline = await said([:])
        XCTAssertEqual(offline.told, ["Starts in 5 min", "Starting now"])
        let on = await said(["20261222": [game("one", .pre, at(22, 12))]])
        XCTAssertEqual(on.told, ["Starts in 5 min", "Starting now"])
    }

    func testTheBoardIsFollowedTooButNotAnOldOne() async {
        // Offline for the look, but the page had it.
        answers = ["20261222": [off(true)]]
        await look(at(22, 11))
        let canceled = await said([:])
        XCTAssertEqual(canceled.told, [])
        XCTAssertEqual(canceled.left, [])
        // The page still has the old start, or the postponed game beside its new date.
        answers = ["20261222": [game("one", .pre, at(22, 12))]]
        board = SportsBoardStore(); setBoard()
        await look(at(22, 11))
        let moved = await said(["202612": [game("one", .pre, at(24, 12))]])
        XCTAssertEqual(moved.told, [self.moved(to: at(24, 12))])
        XCTAssertEqual(moved.left.map(\.start), [at(24, 12)])
        XCTAssertEqual(SportsReminder.listing("NFL:one", [off(false), game("one", .pre, at(24, 12))])?.start, at(24, 12))
        XCTAssertEqual(SportsReminder.listing("NFL:one", [game("one", .pre, at(22, 12)), off(false)])?.postponed, true)
    }
}
