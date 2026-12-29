import Foundation

/// The result of loading several leagues at once: what arrived, and which leagues did not answer.
struct SportsBoardSlice: Sendable {
    var games: [SportsGame] = []
    var failedLeagues: [String] = []
    var fetchedAt = Date()
}

/// Which days of the feed hold the games of one day here (BUG 922). ESPN files a game under the American day it starts on, the
/// schedule feeds under the viewer's. A day here shows what starts on it, whichever feed day that is.
enum SportsFeedDays {
    private static func american(_ calendar: Calendar) -> Calendar {
        var out = SportsDates.western(calendar)
        out.timeZone = TimeZone(identifier: "America/New_York") ?? out.timeZone
        return out
    }

    /// "20261222" of the viewer's day first, then the other feed days that it reaches into. In New York that is one.
    static func stamps(on day: Date, calendar: Calendar = .current) -> [String] {
        let own = SportsDates.stamp(day, calendar: calendar), there = american(calendar)
        guard let whole = calendar.dateInterval(of: .day, for: day) else { return [own] }
        let ends = [whole.start, whole.end.addingTimeInterval(-1)].map { SportsDates.stamp($0, calendar: there) }
        return [own] + Set(ends).subtracting([own]).sorted()
    }
    /// The feed days of what may be played right now.
    static func playing(_ now: Date, isScheduleOnly: Bool = false, calendar: Calendar = .current) -> [String] {
        let there = isScheduleOnly ? calendar : american(calendar)
        return Set([now, now.addingTimeInterval(-6 * 3600)].map { SportsDates.stamp($0, calendar: there) }).sorted()
    }
    static func months(_ from: Date, _ to: Date, calendar: Calendar = .current) -> [String] {
        Set([calendar, american(calendar)].flatMap { c in [from, to].map { SportsDates.monthStamp($0, calendar: c) } }).sorted()
    }
    static func years(_ from: Date, _ to: Date, calendar: Calendar = .current) -> [String] {
        Set([calendar, american(calendar)].flatMap { SportsDates.years(from, to, calendar: $0) }).sorted()
    }

    /// The leagues to ask for one of these days: the schedule feeds only know the viewer's.
    static func leagues(_ leagues: [SportsLeague], for stamp: String, on day: Date, calendar: Calendar = .current) -> [SportsLeague] {
        stamp == SportsDates.stamp(day, calendar: calendar) ? leagues : leagues.filter { !$0.isScheduleOnly }
    }

    /// Asks for every feed day of `day`. A league with a silent one counts as failed: games would be missing without a word.
    static func read(_ all: [SportsLeague], on day: Date, calendar: Calendar = .current, ask: ([SportsLeague], String) async -> SportsBoardSlice) async -> SportsBoardSlice {
        var filed: [String: SportsBoardSlice] = [:], failed = Set<String>()
        for stamp in stamps(on: day, calendar: calendar) {
            let asked = leagues(all, for: stamp, on: day, calendar: calendar)
            guard !asked.isEmpty else { continue }
            let slice = await ask(asked, stamp)
            filed[stamp] = slice
            failed.formUnion(slice.failedLeagues)
        }
        return SportsBoardSlice(games: games(filed, on: day, calendar: calendar), failedLeagues: failed.sorted())
    }

    private static func belongs(_ game: SportsGame, filed stamp: String, on day: Date, calendar: Calendar) -> Bool {
        let own = SportsDates.stamp(day, calendar: calendar)
        guard let start = game.start else { return stamp == own }
        // Tennis and fights come with their whole event. The others are filed under the day they start on, or under each day
        // of an event that goes on for several.
        guard game.group == "tennis" || game.group == "combat" || SportsDates.stamp(start, calendar: american(calendar)) == stamp else { return stamp == own }
        return SportsDates.stamp(start, calendar: calendar) == own
    }
    /// The games of `day` from the feed days `filed`, none from two of them. `live`: also what began before and is still played.
    static func games(_ filed: [String: SportsBoardSlice], on day: Date, live: Bool = false, calendar: Calendar = .current) -> [SportsGame] {
        let own = SportsDates.stamp(day, calendar: calendar)
        var seen = Set<String>(), found: [SportsGame] = []
        for stamp in filed.keys.sorted(by: { ($0 == own ? "" : $0) < ($1 == own ? "" : $1) }) {
            let games = (filed[stamp]?.games ?? []).filter { !seen.contains($0.uid) && (live && $0.isLive || belongs($0, filed: stamp, on: day, calendar: calendar)) }
            seen.formUnion(games.map(\.uid))
            found += games
        }
        return SportsESPNParser.sorted(found)
    }
}

/// A game whose league has stopped answering (BUG 924).
enum SportsSilence {
    /// A league that is quiet for less than this may answer again any moment.
    static let patience: TimeInterval = 3600
    private static let days = 24.0
    /// Test matches and the first-class leagues go on for four or five days, the other cricket is over in one.
    static let longCricket: Set<String> = ["ASHES", "WTC", "COUNTY", "SHEFFIELD", "RANJI"]

    /// Hours after its start in which a game can still be on, with extra time, stoppages for weather and a late start.
    static func hours(_ game: SportsGame) -> Double {
        switch game.group {
        case "soccer", "rugby", "aussie", "handball", "netball", "fieldhockey", "lacrosse", "volleyball", "basketball": 6
        case "football", "hockey": 8
        case "cricket": longCricket.contains(game.leagueDef?.key ?? "") ? 6 * days : 14
        case "motorsport", "snooker": 4 * days
        case "cycling": 24 * days
        case let group where SportsLeagueCatalog.fieldGroups.contains(group) || group == "winter": 6 * days
        default: 12
        }
    }
    /// Whether its sport's longest time is over. `base` is its start when the feed has none.
    private static func isPastLongest(_ game: SportsGame, at now: Date, base: Date?) -> Bool {
        // Only the day is known: it may begin at its end.
        guard let start = game.start.map({ game.timeSet ? $0 : $0.addingTimeInterval(days * 3600) }) ?? base else { return false }
        return now.timeIntervalSince(start) > hours(game) * 3600
    }
    /// A live game that can't be on any more, and nobody has said a word about it for an hour. `heard`: when its league last did.
    static func isOver(_ game: SportsGame, at now: Date, heard: Date) -> Bool {
        game.isLive && now.timeIntervalSince(heard) >= patience && isPastLongest(game, at: now, base: heard)
    }
    /// Listed as not begun long after its start: nothing to look forward to.
    static func hasPassed(_ game: SportsGame, at now: Date = Date()) -> Bool { game.state == .pre && isPastLongest(game, at: now, base: nil) }
    /// Still to come, and nobody would doubt it.
    static func isAhead(_ game: SportsGame, at now: Date = Date()) -> Bool { game.state == .pre && !hasPassed(game, at: now) }
    /// Where a day's finished games go: those, and the ones nothing more is known of.
    static func isBehind(_ game: SportsGame, at now: Date = Date()) -> Bool { game.state == .post || hasPassed(game, at: now) }
    static func rank(_ game: SportsGame, at now: Date = Date()) -> Int { isBehind(game, at: now) ? SportsGameState.post.sortRank : game.state.sortRank }
    /// A sorted day with the games nothing is known of among the finished ones, the last one first.
    static func ordered(_ games: [SportsGame], at now: Date) -> [SportsGame] {
        guard games.contains(where: { hasPassed($0, at: now) }) else { return games }
        let behind = games.filter { isBehind($0, at: now) }.enumerated().sorted { $0.element.startMs == $1.element.startMs ? $0.offset < $1.offset : $0.element.startMs > $1.element.startMs }
        return games.filter { !isBehind($0, at: now) } + behind.map(\.element)
    }
    /// How such a game is shown: who plays and when it began. How it stands or ended isn't known.
    static func quiet(_ game: SportsGame) -> SportsGame {
        func bare(_ side: SportsSide) -> SportsSide {
            var side = side
            side.score = ""; side.winner = false; side.periods = []; side.currentPoint = nil; side.serving = nil
            return side
        }
        var game = game
        game.state = .pre
        game.detail = ""; game.moment = nil; game.clips = []
        game.home = bare(game.home); game.away = bare(game.away); game.field = game.field.map(bare)
        return game
    }
    /// "No answer from NFL, NBA, MLB and 2 more". Nil when all answered.
    static func text(_ keys: [String]) -> String? {
        let names = keys.compactMap { SportsLeagueCatalog.league(key: $0)?.name }
        guard !names.isEmpty else { return nil }
        return "No answer from \(names.prefix(3).joined(separator: ", "))\(names.count > 3 ? " and \(names.count - 3) more" : "")"
    }
}

/// ESPN's public site API: scoreboards, event summaries, standings, team directories and team schedules.
/// Responses are cached in memory only (never served stale from disk), so a score on screen is one the feed just sent.
actor SportsESPNClient {
    static let shared = SportsESPNClient()

    #if DEBUG
    /// Made-up scores for a test run: HARBOR_SPORTS_URL=http://localhost:8956
    static let siteBase = ProcessInfo.processInfo.environment["HARBOR_SPORTS_URL"] ?? "https://site.api.espn.com/apis/site/v2/sports"
    #else
    static let siteBase = "https://site.api.espn.com/apis/site/v2/sports"
    #endif
    static let standingsBase = "https://site.web.api.espn.com/apis/v2/sports"
    static let athletesBase = "https://sports.core.api.espn.com/v2/sports/mma/leagues/ufc/athletes"

    /// Upstream cadences (ms there, seconds here).
    static let liveTTL: TimeInterval = 10
    static let datedTTL: TimeInterval = 120
    static let calendarTTL: TimeInterval = 15 * 60
    static let standingsTTL: TimeInterval = 300
    static let scheduleTTL: TimeInterval = 180
    static let teamsTTL: TimeInterval = 24 * 3600
    private static let concurrency = 8
    private static let cacheCap = 700

    private struct Entry<Value> {
        var at: Date
        var value: Value
    }

    private var boards: [String: Entry<[SportsGame]>] = [:]
    private var boardOrder: [String] = []
    private var boardTasks: [String: Task<[SportsGame], Error>] = [:]
    private var standings: [String: Entry<SportsStandingsTable?>] = [:]
    private var teams: [String: Entry<[SportsTeam]>] = [:]
    private var schedules: [String: Entry<[SportsGame]>] = [:]

    // MARK: Transport

    func json(_ url: String, timeout: TimeInterval = 10) async throws -> SportsJSON {
        try SportsJSON(data: try await HTTP.data(url, timeout: timeout))
    }

    // MARK: Scoreboards

    /// One league's scoreboard. `dates` is "YYYYMMDD" for a day, "YYYYMM" for a month or "YYYY" for a season calendar.
    func scoreboard(_ league: SportsLeague, dates: String, force: Bool = false) async throws -> [SportsGame] {
        let key = "\(league.key)@\(dates)"
        let ttl = dates.count != 8 ? Self.calendarTTL : (SportsFeedDays.stamps(on: Date()).contains(dates) ? Self.liveTTL : Self.datedTTL)
        if !force, let hit = boards[key], Date().timeIntervalSince(hit.at) < ttl { return hit.value }
        if let running = boardTasks[key] { return try await running.value }

        let url = "\(Self.siteBase)/\(league.path)/scoreboard?dates=\(dates)&limit=\(dates.count == 8 ? 200 : 1000)"
        let task = Task<[SportsGame], Error> {
            if league.isScheduleOnly { return try await SportsScheduleFeeds.shared.games(league, dates: dates) }
            let data = try await self.json(url)
            guard data["events"].isArray else { throw HTTP.Failure.decoding("scoreboard \(league.key)") }
            return SportsESPNParser.games(from: data["events"].array, league: league)
        }
        boardTasks[key] = task
        defer { boardTasks[key] = nil }
        let games = try await task.value
        remember(key, games)
        return games
    }

    private func remember(_ key: String, _ games: [SportsGame]) {
        if boards[key] == nil { boardOrder.append(key) }
        boards[key] = Entry(at: Date(), value: games)
        while boardOrder.count > Self.cacheCap { boards[boardOrder.removeFirst()] = nil }
    }

    /// Several leagues for the same dates, at most eight requests in flight. A league that fails is reported, not guessed.
    func board(_ leagues: [SportsLeague], dates: String, force: Bool = false) async -> SportsBoardSlice {
        var slice = SportsBoardSlice()
        await withTaskGroup(of: (String, [SportsGame]?).self) { group in
            var pending = leagues.makeIterator()
            var running = 0
            func add(_ league: SportsLeague) {
                group.addTask { (league.key, try? await self.scoreboard(league, dates: dates, force: force)) }
            }
            while running < Self.concurrency, let league = pending.next() { add(league); running += 1 }
            for await (key, games) in group {
                if let games { slice.games.append(contentsOf: games) } else { slice.failedLeagues.append(key) }
                if let league = pending.next() { add(league) }
            }
        }
        slice.games = SportsESPNParser.sorted(slice.games)
        slice.fetchedAt = Date()
        return slice
    }

    /// Every game that starts on `day` here.
    func games(_ leagues: [SportsLeague], on day: Date, force: Bool = false) async -> SportsBoardSlice {
        await SportsFeedDays.read(leagues, on: day) { await self.board($0, dates: $1, force: force) }
    }

    // MARK: Match detail

    /// Everything the feed publishes about one game. Nil when the event has no summary.
    func summary(for game: SportsGame) async throws -> SportsMatchDetail? {
        guard let def = game.leagueDef, !def.isScheduleOnly else { return nil }
        if def.group == "combat" { return try await combatSummary(def, game: game) }
        if def.group == "tennis", game.id.contains("|") { return try await tennisSummary(def, game: game) }
        let data = try await json("\(Self.siteBase)/\(def.path)/summary?event=\(game.id)")
        return SportsSummaryParser.teamSummary(data, league: def, eventID: game.id)
    }

    private func combatSummary(_ def: SportsLeague, game: SportsGame) async throws -> SportsMatchDetail? {
        let year = SportsDates.year(game.start ?? Date())
        let data = try await json("\(Self.siteBase)/\(def.path)/scoreboard?dates=\(year)&limit=1000")
        guard let found = SportsSummaryParser.combatDetail(scoreboard: data, league: def, id: game.id) else { return nil }
        var detail = found.detail
        async let home = fighter(found.homeID)
        async let away = fighter(found.awayID)
        detail.homeProfile = await home
        detail.awayProfile = await away
        return detail
    }

    private func fighter(_ id: String) async -> SportsFighterProfile? {
        guard !id.isEmpty, let data = try? await json("\(Self.athletesBase)/\(id)", timeout: 8) else { return nil }
        return SportsSummaryParser.fighterProfile(data, id: id)
    }

    private func tennisSummary(_ def: SportsLeague, game: SportsGame) async throws -> SportsMatchDetail? {
        let anchor = game.start ?? Date()
        var lastError: Error?
        // A scoreboard lists the whole tournament; the feed refuses date ranges, so the month is the fallback.
        for query in [SportsDates.stamp(anchor), SportsDates.monthStamp(anchor)] {
            do {
                let data = try await json("\(Self.siteBase)/\(def.path)/scoreboard?dates=\(query)")
                if let detail = SportsSummaryParser.tennisDetail(scoreboard: data, league: def, id: game.id) { return detail }
            } catch {
                lastError = error
            }
        }
        if let lastError { throw lastError }
        return nil
    }

    // MARK: Standings

    func standings(leagueTag: String, season: Int? = nil) async throws -> SportsStandingsTable? {
        guard let def = SportsLeagueCatalog.league(tag: leagueTag), !def.isScheduleOnly else { return nil }
        let key = season.map { "\(leagueTag)@\($0)" } ?? leagueTag
        if let hit = standings[key], Date().timeIntervalSince(hit.at) < Self.standingsTTL { return hit.value }
        let query = season.map { "?season=\($0)" } ?? ""
        let data = try await json("\(Self.standingsBase)/\(def.path)/standings\(query)")
        let table = SportsStandingsParser.table(data, league: def)
        standings[key] = Entry(at: Date(), value: table)
        return table
    }

    // MARK: Teams

    /// A league's team directory, from /teams and, failing that, the current standings.
    func teams(in league: SportsLeague) async throws -> [SportsTeam] {
        if let hit = teams[league.key], Date().timeIntervalSince(hit.at) < Self.teamsTTL { return hit.value }
        if league.isScheduleOnly { return try await scheduleOnlyTeams(league) }
        let cacheFile = "sports-teams-\(league.key)"
        if let saved: [SportsTeam] = DiskCache.data.load([SportsTeam].self, cacheFile, maxAge: Self.teamsTTL), !saved.isEmpty {
            teams[league.key] = Entry(at: Date(), value: saved)
            return saved
        }
        // /teams defaults to 50 and truncates college leagues. Cricket does not expose /teams.
        let urls = league.group == "cricket"
            ? ["\(Self.standingsBase)/\(league.path)/standings", "\(Self.siteBase)/\(league.path)/scoreboard?limit=1000"]
            : ["\(Self.siteBase)/\(league.path)/teams?limit=1000", "\(Self.standingsBase)/\(league.path)/standings"]
        var lastError: Error?
        var answered = false
        for url in urls {
            do {
                let found = SportsTeamParser.teams(try await json(url), league: league)
                answered = true
                if !found.isEmpty {
                    teams[league.key] = Entry(at: Date(), value: found)
                    DiskCache.data.save(cacheFile, found)
                    return found
                }
            } catch {
                lastError = error
            }
        }
        if !answered, let lastError { throw lastError }
        return []
    }

    /// Everyone in the rounds that are loaded; these feeds have no directory of their own.
    private func scheduleOnlyTeams(_ league: SportsLeague) async throws -> [SportsTeam] {
        var seen = Set<String>()
        return try await SportsScheduleFeeds.shared.games(league, dates: "").flatMap { game in
            [game.home, game.away].compactMap { side in
                side.id.isEmpty || side.name.isEmpty || !seen.insert(side.id).inserted ? nil
                    : SportsTeam(id: side.id, leagueKey: league.key, group: league.group, name: side.name, abbr: side.abbr, logo: side.logo)
            }
        }
        .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    /// A team's season: past results and coming fixtures.
    func schedule(teamID: String, league: SportsLeague) async throws -> [SportsGame] {
        if league.isScheduleOnly {
            return SportsESPNParser.sorted(try await SportsScheduleFeeds.shared.games(league, dates: "").filter { $0.home.id == teamID || $0.away.id == teamID })
        }
        let key = "\(league.key):\(teamID)"
        if let hit = schedules[key], Date().timeIntervalSince(hit.at) < Self.scheduleTTL { return hit.value }
        let url = "\(Self.siteBase)/\(league.path)/teams/\(teamID)/schedule"
        var games = SportsTeamParser.schedule(try await json(url), league: league)
        // Soccer lists only results there; the coming matches are a separate answer.
        if league.group == "soccer", let next = try? await json("\(url)?fixture=true") {
            let known = Set(games.map(\.id))
            games += SportsTeamParser.schedule(next, league: league).filter { !known.contains($0.id) }
        }
        if games.isEmpty {
            let year = SportsDates.year(Date())
            games = SportsTeamParser.schedule(try await json("\(url)?season=\(year)"), league: league)
        }
        games = SportsESPNParser.sorted(games)
        schedules[key] = Entry(at: Date(), value: games)
        return games
    }
}
