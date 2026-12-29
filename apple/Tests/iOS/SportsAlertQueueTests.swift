import UserNotifications
import XCTest
@testable import Harbor

/// iOS's queue of alerts, held here.
final class HeldAlerts: AlertQueue {
    private(set) var held: [String: UNNotificationRequest] = [:]
    var ids: [String] { held.keys.sorted() }
    func requestAuthorization(options: UNAuthorizationOptions) async throws -> Bool { true }
    func pendingNotificationRequests() async -> [UNNotificationRequest] { Array(held.values) }
    func add(_ request: UNNotificationRequest) async throws { held[request.identifier] = request }
    func removePendingNotificationRequests(withIdentifiers identifiers: [String]) { identifiers.forEach { held[$0] = nil } }
}

/// Which kick-off alerts stay queued while the scoreboard fills.
@MainActor
final class SportsAlertQueueTests: XCTestCase {
    private let noon = Date(timeIntervalSince1970: 1_797_000_000)
    private func day(_ n: Double) -> Date { noon.addingTimeInterval(n * 86400) }
    private func waiting(_ uid: String, _ n: Double, _ teams: [String]? = ["NFL:9"]) -> SportsReminders.Waiting { .init(uid: uid, date: day(n), teams: teams) }

    private func left(_ alerts: [SportsReminders.Waiting], wanted: [(uid: String, start: Date)] = [], known: Set<String> = [], settled: Set<String> = [],
                      picked: Set<String> = [], following: Set<String>? = ["NFL:9"], limit: Int = 14) -> [String] {
        let keep = SportsReminders.kept(alerts, wanted: wanted, known: known, settled: settled, picked: picked, following: following, limit: limit)
        return alerts.map(\.uid).filter(keep.contains)
    }

    func testAnEmptyBoardTakesNothingBack() {
        XCTAssertEqual(left([waiting("NFL:1", 1), waiting("NFL:2", 6), waiting("NFL:3", 9, nil)]), ["NFL:1", "NFL:2", "NFL:3"])
    }

    func testTodayAloneLeavesTheComingDays() {
        XCTAssertEqual(left([waiting("NFL:1", 0.2), waiting("NFL:2", 6)], wanted: [("NFL:1", day(0.3))], known: ["NFL:1"]), ["NFL:1", "NFL:2"])
    }

    func testGamesThatAreOffGo() {
        XCTAssertEqual(left([waiting("NFL:1", 1), waiting("NBA:2", 1)], known: ["NFL:1"]), ["NBA:2"], "on the board and not wanted")
        XCTAssertEqual(left([waiting("NFL:1", 1), waiting("NBA:2", 1)], settled: ["NFL"]), ["NBA:2"], "its league answered without it")
    }

    func testUnfollowedTeamsGoQuiet() {
        XCTAssertEqual(left([waiting("NFL:1", 1), waiting("NBA:2", 1, ["NBA:4"])]), ["NFL:1"])
        XCTAssertEqual(left([waiting("NFL:1", 1), waiting("NFL:2", 1)], picked: ["NFL:2"], following: nil), ["NFL:2"], "alerts for teams switched off")
    }

    func testTheQueueStaysShort() {
        let alerts = (1...5).map { waiting("NFL:\($0)", Double($0)) }
        XCTAssertEqual(left(alerts, wanted: [("NFL:9", day(0.5))], known: ["NFL:9"], limit: 3), ["NFL:1", "NFL:2"])
    }

    // MARK: Postponed

    /// One event as ESPN lists it.
    private static func listed(_ id: String, _ start: Date, off: Bool = false, filed: String = "post", home: String = "Harbor Gulls", away: String = "Pine Foxes", round: String = "",
                               league: String = "NFL", hour: Bool = true, called: String = "Postponed") -> SportsGame {
        func side(_ id: String, _ name: String, _ place: String) -> [String: Any] {
            league == "ATP" ? ["id": id, "type": "athlete", "order": place == "home" ? 1 : 2, "athlete": ["id": id, "displayName": name]]
                : ["id": id, "homeAway": place, "team": ["id": id, "displayName": name]]
        }
        let status: [String: Any] = ["type": off ? ["name": "STATUS_" + called.uppercased(), "state": filed, "shortDetail": called]
            : ["name": "STATUS_SCHEDULED", "state": "pre", "shortDetail": "Scheduled"]]
        let match: [String: Any] = ["id": "c" + id, "date": ISO8601DateFormatter().string(from: start), "timeValid": hour, "status": status,
                                    "round": ["displayName": round], "competitors": [side("9", home, "home"), side("2", away, "away")]]
        let event: [String: Any] = ["id": id, "name": "Harbor Open", "competitions": [match]]
        return SportsESPNParser.games(from: [SportsJSON(event)], league: SportsLeagueCatalog.league(tag: league)!)[0]
    }
    private func words(_ alerts: HeldAlerts, now: Bool) -> [String] {
        alerts.held.values.filter { ($0.trigger == nil) == now }.map { now ? "\($0.content.title): \($0.content.body)" : $0.content.title }.sorted()
    }
    private func alertDay(_ alerts: HeldAlerts, _ uid: String) -> Date? {
        (alerts.held["harbor.sports." + uid]?.trigger as? UNCalendarNotificationTrigger)?.nextTriggerDate()
    }
    /// On the minute, `days` from now.
    private func start(_ days: Double) -> Date { Date(timeIntervalSince1970: ((Date().timeIntervalSince1970 + days * 86400) / 60).rounded() * 60) }
    private func news(_ start: Date?, _ teams: String = "Harbor Gulls vs Pine Foxes", _ league: String = "NFL") -> String {
        let day = start?.formatted(.dateTime.weekday().month().day().hour().minute())
        return "\(teams): \(day.map { "Postponed to \($0)" } ?? "Postponed · no new date yet") · \(league)"
    }
    /// With the bell tapped on these games.
    private func picking(_ games: [SportsGame], _ work: (HeldAlerts, SportsReminders) async -> Void) async {
        let alerts = HeldAlerts(), reminders = SportsReminders.shared
        reminders.queue = alerts
        for game in games { await reminders.toggle(game) }
        await work(alerts, reminders)
        for game in games where reminders.isSet(game) { await reminders.toggle(game) }
        reminders.queue = nil
    }

    func testAPostponedGameIsToldOnceAndItsAlertMoves() async {
        let old = start(1), new = start(5)
        await picking([Self.listed("p1", old)]) { alerts, reminders in
            XCTAssertNotNil(alertDay(alerts, "NFL:p1"))
            await reminders.sync([Self.listed("p1", old, off: true)])
            XCTAssertEqual(words(alerts, now: true), [news(nil)])
            XCTAssertNil(alertDay(alerts, "NFL:p1"), "nothing starts then")
            await reminders.sync([Self.listed("p1", old, off: true)])
            await reminders.sync([])
            await reminders.sync([Self.listed("p1", new)])
            XCTAssertEqual(words(alerts, now: true), [news(nil)], "once")
            XCTAssertEqual(alertDay(alerts, "NFL:p1"), new - 600, "the alert moves along")
            await reminders.sync([Self.listed("p1", old, off: true)])
            XCTAssertEqual(alertDay(alerts, "NFL:p1"), new - 600, "an older list changes nothing")
            await reminders.sync([Self.listed("p1", new, off: true)])
            XCTAssertEqual(words(alerts, now: true).count, 2, "off again is news again")
        }
    }

    /// BUG 679: whatever the feed files it under, a canceled game's alert goes.
    func testACanceledGameTakesItsAlertAlong() async {
        for (index, filed) in ["pre", "in", "post"].enumerated() {
            let id = "x\(index)", old = start(1)
            await picking([Self.listed(id, old)]) { alerts, reminders in
                XCTAssertNotNil(alertDay(alerts, "NFL:" + id))
                await reminders.sync([])
                XCTAssertNotNil(alertDay(alerts, "NFL:" + id), "no answer")
                await reminders.sync([Self.listed(id, old, off: true, filed: filed, called: "Canceled")])
                XCTAssertNil(alertDay(alerts, "NFL:" + id), filed)
            }
        }
    }

    /// BUG 687: moved forward, and seen only once it was being played or over.
    func testAGameThatBeganEarlierTakesItsAlertAlong() async {
        for state in [SportsGameState.live, .post] {
            let id = "e\(state)", old = start(0.5)
            await picking([Self.listed(id, old)]) { alerts, reminders in
                XCTAssertNotNil(alertDay(alerts, "NFL:" + id))
                var early = Self.listed(id, start(-0.1))
                early.state = state
                await reminders.sync([early])
                XCTAssertNil(alertDay(alerts, "NFL:" + id), id)
                XCTAssertEqual(words(alerts, now: true), [], id)
            }
        }
    }

    /// BUG 692: off or moved after its alert has come, with the Sports page closed.
    func testAGameThatIsOffAfterItsAlertIsStillTold() async {
        let board = SportsBoardStore.shared, ask = board.ask, old = start(0.2), new = start(3)
        // Five minutes before the start; the alert came at ten.
        let now = old - 300
        func listed(_ id: String, _ start: Date? = nil, _ called: String? = nil) -> SportsGame { Self.listed(id, start ?? old, off: called != nil, home: "Team " + id, called: called ?? "") }
        await picking(["q1", "q2", "q3", "q4"].map { listed($0) } + [listed("q5", start(2)), listed("q6")]) { alerts, reminders in
            alerts.removePendingNotificationRequests(withIdentifiers: (1...4).map { "harbor.sports.NFL:q\($0)" })
            XCTAssertTrue(reminders.hasSoon)
            board.ask = { _, _, _ in SportsBoardSlice(failedLeagues: ["x"]) }
            await reminders.look(now: now)
            XCTAssertEqual(words(alerts, now: true), [], "no answer")
            var asked = 0
            let day = [listed("q1", nil, "Canceled"), listed("q2", nil, "Postponed"), listed("q4"), listed("other", nil, "Canceled")]
            board.ask = { _, dates, _ in asked += 1; return SportsBoardSlice(games: dates.count == 8 ? day : [listed("q3", new)], fetchedAt: Date()) }
            await reminders.look(now: now + 60)
            XCTAssertEqual(asked, 0, "a minute later is too soon")
            await reminders.look(now: now + 121)
            let told = ["Team q1 vs Pine Foxes: Canceled · NFL", news(nil, "Team q2 vs Pine Foxes"), news(new, "Team q3 vs Pine Foxes")]
            XCTAssertEqual(words(alerts, now: true), told)
            XCTAssertEqual(alertDay(alerts, "NFL:q3"), new - 600)
            XCTAssertNotNil(alertDay(alerts, "NFL:q5"), "the others stay")
            await reminders.look(now: now + 242)
            await reminders.sync(day)
            XCTAssertEqual(words(alerts, now: true), told, "once")
            await reminders.sync([listed("q6", nil, "Canceled")])
            XCTAssertNil(alertDay(alerts, "NFL:q6"))
            XCTAssertEqual(words(alerts, now: true), told, "nothing was said about it yet")
        }
        board.ask = ask
    }

    /// BUG 693: told as postponed, or moved a little after its alert, and canceled then.
    func testACanceledGameIsToldAfterEarlierNews() async {
        let board = SportsBoardStore.shared, ask = board.ask
        let old = start(0.2), now = old - 300, late = old + 1800, new = start(3)
        func listed(_ id: String, _ start: Date? = nil, _ called: String? = nil) -> SportsGame { Self.listed(id, start ?? old, off: called != nil, home: "Team " + id, called: called ?? "") }
        func canceled(_ id: String) -> String { "Team \(id) vs Pine Foxes: Canceled · NFL" }
        await picking(["r1", "r2", "r3", "r4"].map { listed($0) }) { alerts, reminders in
            @MainActor func look(_ at: Date, _ games: [SportsGame], month: [SportsGame] = []) async {
                board.ask = { _, dates, _ in SportsBoardSlice(games: dates.count == 8 ? games : month, fetchedAt: Date()) }
                await reminders.look(now: at)
            }
            await look(now, [listed("r1", nil, "Postponed"), listed("r2", late), listed("r3", nil, "Postponed"), listed("r4", nil, "Postponed")])
            var told = ["r1", "r3", "r4"].map { news(nil, "Team \($0) vs Pine Foxes") }
            XCTAssertEqual(words(alerts, now: true), told)
            await reminders.sync([listed("r3", new)])
            XCTAssertEqual(alertDay(alerts, "NFL:r2"), late - 600)
            // An hour after the first look, with the old start gone by.
            await look(now + 1000, [listed("r2", late, "Canceled")])
            XCTAssertEqual(words(alerts, now: true), (told + [canceled("r2")]).sorted())
            XCTAssertNil(alertDay(alerts, "NFL:r2"))
            await look(now + 3601, [listed("r1", nil, "Canceled"), listed("r4", nil, "Postponed")], month: [listed("r4", new)])
            XCTAssertEqual(alertDay(alerts, "NFL:r4"), new - 600, "its new date is found")
            await reminders.sync([listed("r3", new, "Canceled")])
            told = (told + ["r1", "r2", "r3"].map(canceled)).sorted()
            XCTAssertEqual(words(alerts, now: true), told)
            await look(now + 9000, [listed("r1", nil, "Canceled")])
            await reminders.sync([listed("r1", nil, "Postponed"), listed("r2", late, "Canceled"), listed("r3", new, "Canceled")])
            XCTAssertEqual(words(alerts, now: true), told, "once")
        }
        board.ask = ask
        var starts = SportsReminderStarts()
        starts.set("a", 9e9); starts.hear("a")
        XCTAssertTrue(starts.isCanceledNews("a", from: nil))
        XCTAssertEqual(SportsReminderStarts(starts.saved), starts, "kept as it was")
        XCTAssertEqual(SportsReminderStarts(["a": [9e9, 9e9]]).wasHeard("a"), true, "as older versions saved it")
    }

    /// BUG 711: the new start is earlier than the one that was given up, or a little later, and the lists have both.
    func testANewStartOnTheSameDayIsFound() async {
        let board = SportsBoardStore.shared, ask = board.ask
        let old = start(0.3), now = Date()
        // Each case has a game of its own: when one was looked up is remembered.
        var id = "e0", count = 0
        func next() { count += 1; id = "e\(count)" }
        func listed(_ start: Date, _ called: String? = nil) -> SportsGame { Self.listed(id, start, off: called != nil, called: called ?? "") }
        for new in [old - 3600, old + 3600] {
            for (first, both) in [(true, true), (true, false), (false, true), (false, false)] {
                next()
                let off = listed(old, "Postponed")
                await picking([listed(old)]) { alerts, reminders in
                    let what = "new \(new < old ? "sooner" : "later"), postponed first \(first), both in one list \(both)"
                    @MainActor func look(_ at: Date, _ games: [SportsGame], month: [SportsGame] = []) async {
                        board.ask = { _, dates, _ in SportsBoardSlice(games: dates.count == 8 ? games : month, fetchedAt: Date()) }
                        await reminders.look(now: at)
                    }
                    if first { await look(now, [off]) }
                    let told = words(alerts, now: true)
                    XCTAssertEqual(told.count, first ? 1 : 0, what)
                    await look(now + 3601, both ? [off, listed(new)] : [off], month: [off, listed(new)])
                    XCTAssertEqual(alertDay(alerts, "NFL:" + id), new - 600, what)
                    // The same lists again, and one with only the old start, change nothing.
                    await reminders.sync([listed(new), off])
                    await reminders.sync([off])
                    XCTAssertEqual(alertDay(alerts, "NFL:" + id), new - 600, what)
                    XCTAssertEqual(words(alerts, now: true), told, what)
                }
            }
        }
        // Moved an hour, and postponed then: the first start is an old one.
        next()
        await picking([listed(old)]) { alerts, reminders in
            await reminders.sync([listed(old + 3600)])
            await reminders.sync([listed(old), listed(old + 3600, "Postponed")])
            XCTAssertNil(alertDay(alerts, "NFL:" + id))
            XCTAssertEqual(words(alerts, now: true).count, 1)
        }
        board.ask = ask
        var starts = SportsReminderStarts()
        starts.set("a", 9e9); starts.set("a", 9e9 + 60)
        XCTAssertEqual(SportsReminderStarts(starts.saved), starts, "kept as it was")
    }

    /// BUG 734: a reminder set at the new start, while the lists still have the one that was given up.
    func testAReminderSetAtTheNewStartStays() async {
        let board = SportsBoardStore.shared, ask = board.ask
        let new = start(0.3), now = Date()
        var count = 0
        for old in [new + 3600, new - 3600] {
            for (turned, page) in [(false, false), (false, true), (true, false), (true, true)] {
                count += 1
                let id = "n\(count)", on = Self.listed(id, new), off = Self.listed(id, old, off: true)
                await picking([on]) { alerts, reminders in
                    let what = "old one \(old < new ? "sooner" : "later"), new one first \(turned), page \(page)"
                    // The same lists twice, then one with only the old start.
                    for (turn, list) in [turned ? [on, off] : [off, on], turned ? [on, off] : [off, on], [off]].enumerated() {
                        board.ask = { _, _, _ in SportsBoardSlice(games: list, fetchedAt: Date()) }
                        if page { await reminders.sync(list) } else { await reminders.look(now: now + Double(turn) * 901) }
                        XCTAssertEqual(alertDay(alerts, "NFL:" + id), new - 600, what)
                        XCTAssertEqual(words(alerts, now: true), [], what)
                    }
                    await reminders.sync([Self.listed(id, new, off: true), off])
                    XCTAssertNil(alertDay(alerts, "NFL:" + id), what)
                    XCTAssertEqual(words(alerts, now: true).count, 1, "off at the new start is news: " + what)
                }
            }
        }
        board.ask = ask
    }

    /// BUG 739: the new start is canceled while the lists still have the old one as postponed: no alert is left for it.
    func testACanceledNewStartTakesItsAlertAlong() async {
        let board = SportsBoardStore.shared, ask = board.ask
        let now = Date()
        var count = 0
        // Sooner, later, and on another day; the reminder set at the old start or at the new one.
        for (old, new) in [(0.3, 0.2), (0.3, 0.4), (0.2, 0.9)] {
            for (turned, page, atNew) in [(false, false, false), (true, false, false), (false, true, false), (true, true, false), (false, false, true), (true, true, true)] {
                count += 1
                let id = "k\(count)", on = Self.listed(id, start(new)), old = Self.listed(id, start(old), off: true)
                let gone = Self.listed(id, start(new), off: true, called: "Canceled")
                await picking([atNew ? on : Self.listed(id, old.start!)]) { alerts, reminders in
                    let what = "\(old.start!) to \(on.start!), turned \(turned), page \(page), set at the new one \(atNew)"
                    @MainActor func see(_ turn: Double, _ game: SportsGame) async {
                        let list = turned ? [game, old] : [old, game]
                        board.ask = { _, _, _ in SportsBoardSlice(games: list, fetchedAt: Date()) }
                        if page { await reminders.sync(list) } else { await reminders.look(now: now + turn * 901) }
                    }
                    await see(0, on)
                    XCTAssertEqual(alertDay(alerts, "NFL:" + id), on.start! - 600, what)
                    for turn in 1...2 {
                        await see(Double(turn), gone)
                        XCTAssertNil(alertDay(alerts, "NFL:" + id), what)
                        XCTAssertEqual(words(alerts, now: true).filter { $0.contains("Canceled") }.count, 1, what)
                    }
                }
            }
        }
        board.ask = ask
    }

    /// BUG 742: the new start is canceled as well, while an older answer for the coming games still has it as on.
    func testAnOlderListDoesNotKeepACanceledGamesAlert() async {
        for (count, new) in [0.2, 0.4, 0.9, 3].enumerated() {
            for turned in [false, true] {
                let id = "s\(count)\(turned)", old = Self.listed(id, start(0.3), off: true)
                let on = Self.listed(id, start(new)), gone = Self.listed(id, start(new), off: true, called: "Canceled")
                await picking([on]) { alerts, reminders in
                    func day(_ game: SportsGame) -> [SportsGame] { turned ? [game, old] : [old, game] }
                    let what = "new start in \(new) days, turned \(turned)"
                    await reminders.sync(SportsReminderStarts.joined([day(on), [on]]))
                    XCTAssertEqual(alertDay(alerts, "NFL:" + id), on.start! - 600, what)
                    for _ in 0..<2 {
                        await reminders.sync(SportsReminderStarts.joined([day(gone), [on]]))
                        XCTAssertNil(alertDay(alerts, "NFL:" + id), what)
                        XCTAssertEqual(words(alerts, now: true).filter { $0.contains("Canceled") }.count, 1, what)
                    }
                    // Played after all, later than both.
                    let later = Self.listed(id, start(5))
                    await reminders.sync(SportsReminderStarts.joined([day(gone), [later]]))
                    XCTAssertEqual(alertDay(alerts, "NFL:" + id), later.start! - 600, what)
                }
            }
        }
    }

    /// BUG 711: an earlier start that only an older answer has, or one without an hour, doesn't bring a postponed game back.
    func testAnOlderListDoesNotBringAPostponedGameBack() async {
        let board = SportsBoardStore.shared, ask = board.ask
        let day = start(0.3), now = Date()
        for (count, older) in ["start", "no hour", "no hour, same list", "gone"].enumerated() {
            let id = "o\(count)", first = Self.listed(id, day), off = Self.listed(id, day, off: true)
            var old = Self.listed(id, day - 1800)
            if older.hasPrefix("no hour") { old = Self.listed(id, Calendar.current.startOfDay(for: day)); old.timeSet = false }
            await picking([first]) { alerts, reminders in
                @MainActor func look(_ at: Date, _ games: [SportsGame], month: [SportsGame]) async {
                    board.ask = { _, dates, _ in SportsBoardSlice(games: dates.count == 8 ? games : month, fetchedAt: Date()) }
                    await reminders.look(now: at)
                }
                for turn in 0..<3 { await look(now + Double(turn) * 3601, older == "no hour, same list" ? [off, old] : [off], month: older == "gone" ? [] : [old]) }
                XCTAssertNil(alertDay(alerts, "NFL:" + id), older)
                XCTAssertEqual(words(alerts, now: true).count, 1, older)
                guard older == "gone" else { return }
                await look(now + 4 * 3601, [old], month: [old])
                XCTAssertEqual(alertDay(alerts, "NFL:" + id), day - 1800 - 600, "only the earlier start is left: it is the new one")
            }
        }
        board.ask = ask
        var starts = SportsReminderStarts()
        for turn in 0..<40 { starts.set("a", 9e9 + Double(turn % 2)) }
        XCTAssertEqual(starts.saved["a"]?.count, 6, "what is kept doesn't grow")
    }

    func testANewDayIsToldWithItsTime() async {
        let old = start(1), new = start(3)
        await picking([Self.listed("p2", old), Self.listed("p3", old)]) { alerts, reminders in
            await reminders.sync([Self.listed("p2", new), Self.listed("p3", old + 3 * 3600)])
            XCTAssertEqual(words(alerts, now: true), [news(new)], "three hours later is only later")
            XCTAssertEqual(alertDay(alerts, "NFL:p2"), new - 600)
            XCTAssertEqual(alertDay(alerts, "NFL:p3"), old + 3 * 3600 - 600)
            await reminders.sync([Self.listed("p2", new)])
            XCTAssertEqual(words(alerts, now: true).count, 1, "once")
        }
    }

    /// The alert came the day before; the new start is less than a day away.
    func testAnAlertThatHasComeComesAgainForTheNewDay() async {
        let old = start(0.2), new = start(0.9), game = Self.listed("p4", old)
        await picking([]) { alerts, reminders in
            await reminders.set(Self.listed("p4", start(1.5)), lead: .day)
            await reminders.sync([game])
            alerts.removePendingNotificationRequests(withIdentifiers: alerts.ids)
            await reminders.sync([Self.listed("p4", new)])
            XCTAssertEqual(words(alerts, now: true), [news(new)])
            XCTAssertNotNil(alertDay(alerts, "NFL:p4"))
            await reminders.toggle(game)
        }
    }

    /// Only the day was known, and then the hour: nothing was postponed.
    func testAPublishedHourIsNoPostponement() async {
        let noon = Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: start(3))!
        await picking([Self.listed("p5", noon, hour: false)]) { alerts, reminders in
            await reminders.sync([Self.listed("p5", noon + 11 * 3600)])
            XCTAssertEqual(words(alerts, now: true), [])
        }
    }

    /// Nobody asked about it, or it was called off for good.
    func testOtherGamesStaySilent() async {
        let cancelled = SportsGame(id: "p6", league: "NFL", state: .post, detail: "Canceled", home: SportsSide(id: "9", name: "Harbor Gulls"),
                                   away: SportsSide(id: "2", name: "Pine Foxes"), start: start(1))
        await picking([Self.listed("p6", start(1))]) { alerts, reminders in
            await reminders.sync([cancelled, Self.listed("p7", start(1), off: true)])
            XCTAssertEqual(words(alerts, now: true), [])
        }
    }

    /// The board keeps only games to come, and one that is off isn't among them: it says so apart.
    func testAGameLaterThisWeekThatIsOffIsHeardOf() async {
        let board = SportsBoardStore.shared, favorites = SportsFavoritesStore.shared, before = favorites.favorites, ask = board.ask
        let league = SportsLeagueCatalog.league(tag: "NFL")!, game = Self.listed("p8", start(3)), off = Self.listed("p8", start(3), off: true)
        favorites.adopt { $0.teams = []; $0.leagues = [league.key]; $0.personalized = true }
        await picking([game]) { alerts, reminders in
            board.ask = { _, dates, _ in SportsBoardSlice(games: dates.count == 6 ? [off] : [], fetchedAt: Date()) }
            await board.refresh(force: true)
            XCTAssertEqual(board.all.map(\.uid), [], "nothing of it on the page")
            await reminders.sync(board.all)
            XCTAssertEqual(words(alerts, now: true), [news(nil)])
            XCTAssertNil(alertDay(alerts, "NFL:p8"))
        }
        // The next test starts with an empty board, which has heard of no league.
        favorites.adopt { $0.leagues = [] }
        await board.refresh(force: true)
        board.ask = ask
        favorites.adopt { $0 = before }
    }

    // MARK: Names

    private func club(_ id: String, _ teams: [String], stage: String, in days: Double = 1) -> SportsEsportsMatch {
        SportsEsportsMatch(matchID: id, title: .lol, state: .upcoming, start: start(days), eventID: "1", eventName: "Harbor Cup", stage: stage,
                           teams: teams.enumerated().map { SportsEsportsTeam(id: "\($0.offset)", name: $0.element) }, sourceURL: "")
    }

    /// Two of one tournament, before and after it is known who plays.
    func testTwoRemindersInOneTournamentReadDifferently() async {
        let semi = Self.listed("n1", start(2), home: "Winner QF1", away: "Winner QF2", round: "Semifinal", league: "ATP")
        let final = Self.listed("n2", start(4), home: "TBA", away: "Unknown", round: "Final", league: "ATP")
        await picking([semi, final]) { alerts, reminders in
            XCTAssertEqual(words(alerts, now: false), ["Harbor Open · Final", "Harbor Open · Semifinal"])
            await reminders.sync([Self.listed("n1", start(2), home: "Ada Gull", away: "Bo Fox", round: "Semifinal", league: "ATP"), final])
            XCTAssertEqual(words(alerts, now: false), ["Ada Gull vs Bo Fox", "Harbor Open · Final"], "the name follows")
        }
    }

    func testWhoPlaysOrTheRound() async {
        let alerts = HeldAlerts(), reminders = SportsReminders.shared
        reminders.queue = alerts
        let matches = [club("a", ["TBD", "TBD"], stage: "Semifinals"), club("b", ["TBD", "TBD"], stage: "Finals"),
                       club("c", ["Harbor Gulls", "TBD"], stage: ""), club("d", ["Harbor Gulls", "Pine Foxes"], stage: "Week 1")]
        for match in matches { await reminders.toggle(match) }
        XCTAssertEqual(words(alerts, now: false), ["Harbor Cup · Finals", "Harbor Cup · Semifinals", "Harbor Gulls vs Pine Foxes", "Harbor Gulls vs TBD"])
        for match in matches { await reminders.toggle(match) }
        let game = Self.listed("n3", start(1), away: "TBD")
        await reminders.toggle(game)
        XCTAssertEqual(words(alerts, now: false), ["Harbor Gulls vs TBD"])
        await reminders.toggle(game)
        reminders.queue = nil
    }

    /// BUG 605: real names that begin like a side that isn't known, and play-off games nobody has reached yet.
    func testRealNamesStayAndOpenPlayOffGamesDiffer() {
        for name in ["Unknown Pleasures", "Winners Circle", "Winner Esports", "Loser's Club", "TBD Gaming", "Byers Green", "Winner-Gaming", "100 Winners", "To Be Champions", "Group Seven", "Unknown 9", "Second Group United", "Champion Motors", "National Champions", "Winners Pool Club", "Seed United",
                     "Wildcard", "Wildcard Gaming", "W7M Esports", "3DMAX", "Player One Esports", "Winner Roundhouse", "Group Winners Club", "G2",
                     "Wild Card Gaming", "Team Liquid", "Team 3D", "Team 100", "Player 2 Esports", "Winner Alpha", "1st Armored", "W101 Gaming", "RU49 Esports", "Rugby United", "AL Rayyan", "NFC Wildcats",
                     "A1", "Qualifier Esports", "Lucky Losers Club", "Finalist Gaming", "SF Giants", "SF100", "W Match Club", "Runner-up Athletics", "2nd Place Athletic", "AFC Bournemouth"] {
            XCTAssertEqual(SportsReminderName.of(Self.listed("k", start(1), away: name)), "Harbor Gulls vs \(name)")
        }
        for name in ["TBD", "TBA", "Unknown", "unknown team", "Winner QF1", "Winner of Match 3", "Loser Semifinal", "TBD/TBD", " ", "To be determined", "TO BE ANNOUNCED", "To be decided 2", "Winner: QF1", "Loser: Match A",
                     "Winner (A/B)", "Winner - Upper Side", "Quarterfinal 1 Winner", "Group A Winner", "Group B 2nd Place",
                     "Third Place Group A/B/C/D", "Runner-up Group A", "Runner-up", "2nd Group B", "1st Place Pool C", "Quarterfinal Winner 1", "NFC Champion", "Eastern Conference Champion", "Winners QF1", "TBD.",
                     "Winners of Semifinal 2", "Seed 1", "#4 Seed", "No. 2 seed",
                     "Group A Winners", "Group C Second Place", "W49", "L 101", "2B", "3A/B/C/D", "Player TBD", "Fighter to be announced", "Winner Wild Card", "Winner Round 2", "NFC Wild Card Winner", "Wild Card 1", "East Champion",
                     "AL Wild Card", "NFC Wild Card", "National League Wild Card", "NFC Wildcard", "Wild Card", "Winner AL Wild Card", "W101/W102", "L101/102", "RU49", "1st A", "3rd A/B/C", "Winner A", "Winner of B/C", "Team 1", "Player 2",
                     "Qualifier", "Qualifier 1", "Lucky Loser", "Runner-up A", "2nd Place A", "W Match 49", "SF1", "QF1", "Finalist 1", "AFC #1 Seed"] {
            XCTAssertFalse(SportsReminderName.isKnown(name), name)
        }
        func open(_ days: Double, hour: Bool = true, note: String = "") -> String {
            SportsReminderName.of(SportsGame(id: "o", league: "MLB", state: .pre, detail: "", home: SportsSide(name: "TBD"), away: SportsSide(name: "TBD"),
                                             start: start(days), timeSet: hour, note: note))
        }
        XCTAssertEqual(open(1, note: "ALCS - Game 1"), "MLB · ALCS - Game 1")
        XCTAssertEqual(SportsReminderName.of(SportsGame(id: "o", league: "MLB", state: .pre, detail: "", home: SportsSide(name: "Harbor Gulls"), away: SportsSide(name: "TBD"),
                                                        start: start(1), context: SportsEventContext(venue: "Gull Park"), note: "ALCS - Game 1")), "Harbor Gulls vs TBD")
        XCTAssertEqual(open(1), "MLB · " + start(1).formatted(.dateTime.weekday().month().day().hour().minute()))
        XCTAssertEqual(open(2, hour: false), "MLB · " + start(2).formatted(.dateTime.weekday().month().day()))
        XCTAssertEqual(SportsReminderName.of(club("e", ["TBD", "TBD"], stage: "", in: 3)), "Harbor Cup · " + start(3).formatted(.dateTime.weekday().month().day().hour().minute()))
        let grounds = ["Gull Park", "Fox Field", ""].map { ground in
            SportsReminderName.of(SportsGame(id: ground, league: "MLB", state: .pre, detail: "", home: SportsSide(name: "To be determined"), away: SportsSide(name: "Winner: QF1"),
                                             start: start(1), context: SportsEventContext(venue: ground)))
        }
        XCTAssertEqual(grounds, [open(1) + " · Gull Park", open(1) + " · Fox Field", open(1)], "the same minute")
        let side: (String, String) -> [String: Any] = { ["id": $0, "homeAway": $1, "team": ["id": $0, "displayName": "TBD"]] }
        let event: [String: Any] = ["id": "7", "competitions": [["id": "7", "date": "2026-10-09T23:00Z", "notes": [["headline": "ALCS - Game 1"]],
                                                                 "competitors": [side("1", "home"), side("2", "away")]] as [String: Any]]]
        XCTAssertEqual(SportsESPNParser.games(from: [SportsJSON(event)], league: SportsLeagueCatalog.league(tag: "MLB")!).map(SportsReminderName.of), ["MLB · ALCS - Game 1"])
    }

    /// BUG 646: the page's own line said "play TBD at 1:00 PM".
    func testTheLineNamesNoUnknownOpponent() throws {
        let noon = try XCTUnwrap(Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: Date()))
        let next = try XCTUnwrap(Calendar.current.date(byAdding: .day, value: 1, to: noon))
        func line(_ other: String, _ start: Date, live: Bool = false) -> String {
            var game = Self.listed("l", start, away: other)
            if live { game.state = .live }
            let team = SportsTeam(id: game.home.id, leagueKey: game.leagueDef?.key ?? "", group: game.group, name: game.home.name, abbr: "", logo: "")
            return SportsBriefing.line(today: start == noon ? [game] : [], upcoming: start == noon ? [] : [game], teams: [team], now: noon)
        }
        let hour = noon.formatted(date: .omitted, time: .shortened)
        for other in ["TBD", "To be determined", "Winner: QF1"] {
            XCTAssertEqual(line(other, noon), "Harbor Gulls play at \(hour).")
            XCTAssertEqual(line(other, next), "Harbor Gulls play tomorrow.")
        }
        XCTAssertEqual(line("Pine Foxes", noon), "Harbor Gulls play Pine Foxes at \(hour).")
        XCTAssertEqual(line("Pine Foxes", next), "Harbor Gulls play Pine Foxes tomorrow.")
        XCTAssertEqual(line("Pine Foxes", noon, live: true), "Harbor Gulls are playing Pine Foxes right now. 1 game is live.")
    }

    /// BUG 647: what is off today is told only when the team has nothing else near.
    func testACalledOffGameDoesNotLead() {
        let off = Self.listed("off", start(0), off: true), next = Self.listed("next", start(1))
        var won = Self.listed("won", start(-1))
        won.state = .post
        let team = SportsTeam(id: "9", leagueKey: SportsLeagueCatalog.league(tag: "NFL")!.key, group: "football", name: "Harbor Gulls", abbr: "", logo: "")
        func lead(_ today: [SportsGame], _ upcoming: [SportsGame], _ yesterday: [SportsGame]) -> String? {
            SportsTaste(teams: [team], opened: [:]).lead(today: today, upcoming: upcoming, yesterday: yesterday, onlyMine: true)?.game.id
        }
        XCTAssertEqual(lead([off], [next], [won]), "next")
        XCTAssertEqual(lead([off], [], [won]), "won")
        XCTAssertEqual(lead([off], [], []), "off")
        XCTAssertNil(lead([], [], [off]))
        var today = won
        today.id = "today"
        XCTAssertEqual(lead([off, today], [next], []), "today")
    }

    /// BUG 647: some lists file a postponed game under those still to come.
    func testAPostponedGameIsNotStillToCome() throws {
        for filed in ["pre", "in", "post"] {
            let game = Self.listed("o", start(2), off: true, filed: filed)
            XCTAssertEqual(game.state, .post, filed)
            XCTAssertTrue(game.postponed)
        }
        XCTAssertEqual(Self.listed("o", start(2)).state, .pre)

        // A team's own schedule is read apart from the scoreboard.
        for (off, filed) in ["STATUS_POSTPONED", "STATUS_CANCELED"].flatMap({ off in ["pre", "post"].map { (off, $0) } }) {
            func row(_ id: String, _ days: Double, _ name: String, _ state: String, _ score: String) -> [String: Any] {
                func side(_ id: String, _ place: String, _ score: String) -> [String: Any] { ["id": id, "homeAway": place, "score": ["displayValue": score], "team": ["id": id, "displayName": "Team " + id]] }
                return ["id": id, "date": ISO8601DateFormatter().string(from: start(days)),
                        "competitions": [["id": id, "status": ["type": ["name": name, "state": state]], "competitors": [side("9", "home", score), side("2", "away", "0")]] as [String: Any]]]
            }
            let feed: [String: Any] = ["events": [row("won", -7, "STATUS_FINAL", "post", "3"), row("off", 2, off, filed, "0"), row("next", 4, "STATUS_SCHEDULED", "pre", "")]]
            let games = SportsTeamParser.schedule(SportsJSON(feed), league: SportsLeagueCatalog.league(tag: "NFL")!)
            let team = SportsTeam(id: "9", leagueKey: "", group: "football", name: "Team 9", abbr: "", logo: "")
            let card = SportsTeamCard(team: team, color: "", altColor: "", standing: "", record: "", games: games)
            XCTAssertEqual(games.map(\.postponed), [false, off == "STATUS_POSTPONED", false])
            XCTAssertEqual(card.next()?.id, "next", filed)
            XCTAssertEqual(card.last?.id, "won", filed)
            XCTAssertEqual(card.form.map(\.id), ["won"], filed)
            XCTAssertNil(games[1].result(for: team))
        }

        // The other feed names it in several ways, now and then with a score.
        for status in ["Postponed", "Match Postponed", "CANC", "Canceled", "Cancelled", "Match Cancelled", "ABD", "Match Abandoned"] {
            func game(_ id: String, _ days: Double, _ status: String, _ score: String) throws -> SportsGame {
                let when = ISO8601DateFormatter().string(from: start(days))
                let row: [String: Any] = ["idEvent": id, "strStatus": status, "dateEvent": String(when.prefix(10)), "strTime": "12:00:00", "intHomeScore": score, "intAwayScore": score.isEmpty ? "" : "0",
                                          "idHomeTeam": "9", "strHomeTeam": "Team 9", "idAwayTeam": "2", "strAwayTeam": "Team 2"]
                return try XCTUnwrap(SportsDBEvent(SportsJSON(row))?.game(SportsLeagueCatalog.league(tag: "NFL")!))
            }
            let games = [try game("won", -7, "FT", "3"), try game("off", 2, status, "0"), try game("next", 4, "NS", "")]
            let team = SportsTeam(id: "9", leagueKey: "", group: "football", name: "Team 9", abbr: "", logo: "")
            let card = SportsTeamCard(team: team, color: "", altColor: "", standing: "", record: "", games: games)
            XCTAssertEqual([card.next()?.id, card.last?.id], ["next", "won"], status)
            XCTAssertEqual(card.form.map(\.id), ["won"], status)
        }
    }

    // MARK: The queue itself

    /// Setting the alerts for real, with the board and the choices as the viewer left them.
    func testAlertsWaitForTheBoardAndGoWithTheTeam() async {
        let alerts = HeldAlerts(), reminders = SportsReminders.shared, favorites = SportsFavoritesStore.shared, before = favorites.favorites
        reminders.queue = alerts
        let team = SportsTeam(id: "9", leagueKey: SportsLeagueCatalog.league(tag: "NFL")!.key, group: "football", name: "Harbor Gulls", abbr: "HGU", logo: "")
        let game = SportsGame(id: "1", league: "NFL", state: .pre, detail: "", home: SportsSide(id: "9", name: "Harbor Gulls", score: ""),
                              away: SportsSide(id: "2", name: "Pine Foxes", score: ""), start: Date() + 86400)
        favorites.adopt { $0.teams = [team]; $0.leagues = [team.leagueKey]; $0.personalized = true }
        await reminders.setFollowsTeams(true)
        await reminders.sync([game])
        XCTAssertEqual(alerts.ids, ["harbor.sports.NFL:1"])
        await reminders.sync([])
        XCTAssertEqual(alerts.ids, ["harbor.sports.NFL:1"], "an empty board takes nothing back")
        favorites.adopt { $0.teams = [] }
        await reminders.sync([])
        XCTAssertEqual(alerts.ids, [], "unfollowed")
        favorites.adopt { $0.teams = [team] }
        await reminders.sync([game])
        await reminders.setFollowsTeams(false)
        XCTAssertEqual(alerts.ids, [], "alerts for teams switched off")
        favorites.adopt { $0 = before }
        reminders.queue = nil
    }

    /// A bell tapped on a game of a followed league, with the board filled by its own code.
    func testAPickedGameThatIsCalledOffGoesQuiet() async {
        let alerts = HeldAlerts(), reminders = SportsReminders.shared, favorites = SportsFavoritesStore.shared, before = favorites.favorites
        let board = SportsBoardStore.shared, ask = board.ask
        reminders.queue = alerts
        let league = SportsLeagueCatalog.league(tag: "NFL")!
        func game(_ id: String, _ days: Double, _ state: SportsGameState = .pre) -> SportsGame {
            SportsGame(id: id, league: "NFL", state: state, detail: "", home: SportsSide(id: "9", name: "Harbor Gulls", score: ""),
                       away: SportsSide(id: "2", name: "Pine Foxes", score: ""), start: Date() + days * 86400)
        }
        func answer(_ games: [SportsGame], failed: [String] = []) async {
            board.ask = { _, _, _ in SportsBoardSlice(games: games, failedLeagues: failed, fetchedAt: Date()) }
            await board.refresh(force: true)
            await reminders.sync(board.all)
        }
        favorites.adopt { $0.teams = []; $0.leagues = [league.key]; $0.personalized = true }
        let near = game("1", 3), far = game("2", 20), other = game("3", 4)
        await answer([near, other])
        await reminders.toggle(near)
        await reminders.toggle(far)
        await answer([other], failed: [league.key])
        XCTAssertEqual(alerts.ids, ["harbor.sports.NFL:1", "harbor.sports.NFL:2"], "no answer")
        await answer([other])
        XCTAssertEqual(alerts.ids, ["harbor.sports.NFL:2"], "gone from the list; the other is further off than the board looks")
        await answer([near, other])
        XCTAssertEqual(alerts.ids, ["harbor.sports.NFL:1", "harbor.sports.NFL:2"], "on again")
        await reminders.sync([game("1", 3, .post)])
        XCTAssertEqual(alerts.ids, ["harbor.sports.NFL:2"], "the feed files called off games under over")
        await reminders.toggle(near)
        await reminders.toggle(far)
        favorites.adopt { $0 = before }
        // An empty board again.
        board.ask = { leagues, _, _ in SportsBoardSlice(failedLeagues: leagues.map(\.key)) }
        await board.refresh(force: true)
        board.ask = ask
        reminders.queue = nil
    }
}
