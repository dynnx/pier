import Foundation
import Observation

/// The Sports room's scoreboard for the active profile's followed leagues: today (refreshed on upstream's live cadence),
/// yesterday's results and the coming fixtures. Holds only what the feeds returned.
@MainActor
@Observable
final class SportsBoardStore {
    static let shared = SportsBoardStore()

    /// Upstream refreshes the live board every 60 s, the upcoming board every 15 min and an open live match every 30 s.
    static let liveInterval: Duration = .seconds(60)
    static let idleInterval: Duration = .seconds(300)
    static let upcomingInterval: TimeInterval = 15 * 60
    static let matchInterval: Duration = .seconds(30)
    static let esportsInterval: Duration = .seconds(90)
    private static let upcomingDays = 14

    private(set) var today: [SportsGame] = []
    private(set) var yesterday: [SportsGame] = []
    private(set) var upcoming: [SportsGame] = []
    /// Coming games that are off for now. Only their reminders need to know.
    @ObservationIgnored private(set) var postponed: [SportsGame] = []
    private(set) var isLoading = false
    /// True once today's board has answered at least once for the current league list.
    private(set) var hasLoaded = false
    /// Set when no league answered at all.
    private(set) var failure: String?
    /// Leagues whose feed did not answer on the last refresh.
    private(set) var failedLeagues: [String] = []
    private(set) var updatedAt: Date?
    /// When yesterday and the coming days were last read.
    private(set) var sidesAt: Date?
    /// Leagues that answered for all of those days.
    @ObservationIgnored private var sidesFull: Set<String> = []

    private(set) var esports: [SportsEsportsTitle: SportsEsportsFeed] = [:]
    private(set) var esportsFailed: Set<SportsEsportsTitle> = []
    private(set) var esportsLoaded = false
    /// When the esports feeds last answered.
    private(set) var esportsAt: Date?

    @ObservationIgnored private var loadedKeys: [String] = []
    @ObservationIgnored private var loadedDay = ""
    @ObservationIgnored private var sideLoadedAt: Date?
    /// What the feed days of today answered, and what was asked for yesterday's sake alone.
    @ObservationIgnored private var filed: [String: SportsBoardSlice] = [:]
    @ObservationIgnored private var sides: [String: SportsBoardSlice] = [:]
    /// Whether all of yesterday was read, not only the leagues still playing.
    @ObservationIgnored private var hasSides = false
    /// Leagues that didn't answer for yesterday, by key.
    @ObservationIgnored private var sidesSilent: Set<String> = []
    /// When each game was last in an answer, by uid.
    @ObservationIgnored private var heard: [String: Date] = [:]
    @ObservationIgnored private var generation = 0

    /// Where the scores come from and what time it is. The tests give their own.
    @ObservationIgnored var ask: ([SportsLeague], String, Bool) async -> SportsBoardSlice = { await SportsESPNClient.shared.board($0, dates: $1, force: $2) }
    @ObservationIgnored var askEsports: @Sendable (SportsEsportsTitle) async throws -> SportsEsportsFeed = { try await SportsEsportsClient.feed($0) }
    @ObservationIgnored var clock: () -> Date = { Date() }
    @ObservationIgnored var calendar: () -> Calendar = { .current }

    private func reset() {
        generation += 1
        today = []; yesterday = []; upcoming = []; postponed = []; filed = [:]; sides = [:]; hasSides = false; sidesSilent = []; heard = [:]
        hasLoaded = false; failure = nil; failedLeagues = []; updatedAt = nil
        sidesAt = nil; sidesFull = []
        loadedKeys = []; loadedDay = ""; sideLoadedAt = nil
    }

    // MARK: Derived

    var live: [SportsGame] { today.filter(\.isLive) }
    var liveCount: Int { today.reduce(0) { $0 + ($1.isLive ? 1 : 0) } }
    var all: [SportsGame] { today + upcoming + yesterday }
    /// The same for the reminders, with an older start of a postponed game left out.
    var reminded: [SportsGame] { SportsReminderStarts.joined([today, upcoming + postponed, yesterday]) }
    /// Tags of the leagues whose whole calendar is on the board: a game of theirs that is missing isn't played.
    var settled: Set<String> { Set(sidesFull.subtracting(failedLeagues).compactMap { SportsLeagueCatalog.league(key: $0)?.tag }) }

    /// The same for esports, as their matches' ids begin: the games that answered in full. Riot's need their season too;
    /// for the others an empty answer says nothing.
    var esportsSettled: Set<String> {
        Set(esports.values.filter { feed in
            !feed.partial && !esportsFailed.contains(feed.title) && (feed.title.isRiot ? SportsEsportsStore.shared.seasonsFull.contains(feed.title) : !feed.matches.isEmpty)
        }.map(\.title.rawValue))
    }

    func game(uid: String) -> SportsGame? { all.first { $0.uid == uid } }

    // MARK: Loading

    /// Loads today's board, then yesterday's results and the upcoming fixtures. Cheap to call again: each part
    /// refetches only when its cadence has elapsed, the league list changed, or `force` is set.
    func refresh(force: Bool = false) async {
        let leagues = SportsFavoritesStore.shared.leagues
        let keys = leagues.map(\.key)
        let calendar = calendar(), now = clock(), day = SportsDates.stamp(now, calendar: calendar), days = SportsFeedDays.stamps(on: now, calendar: calendar)
        // Opened again after a while: what can't be on any more doesn't look live until the answer is here.
        quieten(now, calendar)
        if keys != loadedKeys || day != loadedDay {
            if keys != loadedKeys { reset() }
            if day != loadedDay {
                turn(to: now, calendar)
            }
            loadedKeys = keys
            loadedDay = day
            sideLoadedAt = nil
        }
        guard !leagues.isEmpty else {
            today = []; yesterday = []; upcoming = []
            hasLoaded = true; failure = nil; failedLeagues = []
            return
        }
        let token = generation
        isLoading = true
        defer { if token == generation { isLoading = false } }

        var new: [String: SportsBoardSlice] = [:], silent = Set<String>(), answered = false
        for stamp in days {
            let asked = SportsFeedDays.leagues(leagues, for: stamp, on: now, calendar: calendar)
            guard !asked.isEmpty else { continue }
            let slice = await ask(asked, stamp, force)
            guard token == generation, !Task.isCancelled else { return }
            new[stamp] = slice
            hear(slice)
            silent.formUnion(slice.failedLeagues)
            guard slice.failedLeagues.count < asked.count else { continue }
            answered = true
            // The first time, what is there already doesn't wait for the rest.
            if !hasLoaded { filed = new; show(now); hasLoaded = true }
        }
        if !answered {
            // Nothing answered: keep what is on screen and say so, rather than blanking or guessing.
            failure = "The scores service did not answer."
        } else {
            failure = nil
            filed = new.reduce(into: [:]) { $0[$1.key] = Self.kept($1.value, over: filed[$1.key]) }
            let open = Set(openSides(now).map(\.league))
            // A league that was silent about yesterday is asked again too, so it isn't named for longer than it is.
            let again = leagues.filter { open.contains($0.tag) || sidesSilent.contains($0.key) }
            if !again.isEmpty { _ = await readSides(again, now, token: token, force: force) }
            guard token == generation, !Task.isCancelled else { return }
            show(now)
            updatedAt = filed.values.map(\.fetchedAt).min()
        }
        failedLeagues = leagues.map(\.key).filter(silent.union(sidesSilent).contains)
        hasLoaded = true

        if force || sideLoadedAt.map({ clock().timeIntervalSince($0) > Self.upcomingInterval }) ?? true {
            await loadSides(leagues, token: token, force: force)
        }
    }

    private static func before(_ now: Date, _ calendar: Calendar) -> Date? { calendar.date(byAdding: .day, value: -1, to: calendar.startOfDay(for: now)) }

    /// A new day begins. What was read stays until its feed day answers again, so a game played at midnight isn't gone when that is silent.
    private func turn(to now: Date, _ calendar: Calendar) {
        let old = filed, today = SportsFeedDays.stamps(on: now, calendar: calendar)
        let yesterday = Self.before(now, calendar).map { SportsFeedDays.stamps(on: $0, calendar: calendar) } ?? []
        filed = [:]; sides = [:]; hasSides = false; sidesSilent = []
        for (stamp, slice) in old {
            // The schedule feeds are asked for the viewer's own day only: theirs is yesterday's from now on.
            func isAsked(_ game: SportsGame) -> Bool { today.first == stamp || today.contains(stamp) && game.leagueDef?.isScheduleOnly != true }
            if today.contains(stamp) { filed[stamp] = SportsBoardSlice(games: slice.games.filter(isAsked), fetchedAt: slice.fetchedAt) }
            if yesterday.contains(stamp) { sides[stamp] = SportsBoardSlice(games: slice.games.filter { !isAsked($0) }, fetchedAt: slice.fetchedAt) }
        }
    }

    private func hear(_ slice: SportsBoardSlice) {
        // An answer from later than now would keep its games live for good.
        let at = min(slice.fetchedAt, clock())
        for game in slice.games { heard[game.uid] = at }
    }
    private func isOver(_ game: SportsGame, _ now: Date) -> Bool { SportsSilence.isOver(game, at: now, heard: heard[game.uid] ?? now) }

    /// Nothing says how a game ended whose league went silent: it goes back to its own day, without a score, until that answers.
    private func quieten(_ now: Date, _ calendar: Calendar) {
        func isOn(_ day: Date, _ game: SportsGame) -> Bool { game.start.map { calendar.isDate($0, inSameDayAs: day) } ?? true }
        // The second: it was sent back already, and a new day has begun since.
        let over = today.filter { isOver($0, now) || SportsSilence.hasPassed($0, at: now) && !isOn(now, $0) }.map(SportsSilence.quiet)
        guard !over.isEmpty else { return }
        let uids = Set(over.map(\.uid)), here = over.filter { isOn(now, $0) }
        today = SportsSilence.ordered(SportsESPNParser.sorted(today.filter { !uids.contains($0.uid) } + here), at: now)
        guard let previous = Self.before(now, calendar) else { return }
        yesterday = SportsSilence.ordered(SportsESPNParser.sorted(yesterday.filter { !uids.contains($0.uid) } + over.filter { !isOn(now, $0) && isOn(previous, $0) }), at: now)
    }

    /// A league that didn't answer keeps what the same feed day gave before, and with it the older time.
    private static func kept(_ new: SportsBoardSlice, over old: SportsBoardSlice?) -> SportsBoardSlice {
        let silent = Set(new.failedLeagues.compactMap { SportsLeagueCatalog.league(key: $0)?.tag })
        guard let old, case let games = old.games.filter({ silent.contains($0.league) }), !games.isEmpty else { return new }
        return SportsBoardSlice(games: new.games + games, failedLeagues: new.failedLeagues, fetchedAt: min(new.fetchedAt, old.fetchedAt))
    }

    /// Puts the games that were read on their days. Yesterday stays as it is until all of it was read.
    private func show(_ now: Date) {
        let calendar = calendar()
        var read = filed.merging(sides) { SportsBoardSlice(games: $0.games + $1.games, failedLeagues: $0.failedLeagues, fetchedAt: $0.fetchedAt) }
        var over = Set<String>()
        for (stamp, slice) in read {
            let quiet = slice.games.filter { isOver($0, now) }.map(\.uid)
            guard !quiet.isEmpty else { continue }
            over.formUnion(quiet)
            read[stamp]?.games = slice.games.map { quiet.contains($0.uid) ? SportsSilence.quiet($0) : $0 }
        }
        today = SportsSilence.ordered(SportsFeedDays.games(read, on: now, live: true, calendar: calendar), at: now)
        guard hasSides, let previous = Self.before(now, calendar) else { return }
        let shown = Set(today.map(\.uid))
        yesterday = SportsSilence.ordered(SportsFeedDays.games(read, on: previous, calendar: calendar).filter { ($0.state == .post || over.contains($0.uid)) && !shown.contains($0.uid) }, at: now)
    }

    /// What is on today's board and only in yesterday's feed, and not over: asked for as often as today.
    private func openSides(_ now: Date) -> [SportsGame] {
        SportsFeedDays.games(sides, on: now, live: true, calendar: calendar()).filter { $0.state != .post }
    }

    /// Reads the feed days that only yesterday reaches into. A league that isn't asked or doesn't answer keeps its games.
    /// Returns the leagues that didn't answer.
    private func readSides(_ leagues: [SportsLeague], _ now: Date, token: Int, force: Bool) async -> Set<String>? {
        let calendar = calendar()
        guard let previous = Self.before(now, calendar) else { return nil }
        let known = SportsFeedDays.stamps(on: now, calendar: calendar), days = SportsFeedDays.stamps(on: previous, calendar: calendar)
        var read = sides, silent = Set<String>()
        for stamp in days {
            // One that today reaches into was asked already, but not the schedule feeds.
            let asked = SportsFeedDays.leagues(leagues, for: stamp, on: previous, calendar: calendar).filter { $0.isScheduleOnly || !known.contains(stamp) }
            guard !asked.isEmpty else { continue }
            let slice = await ask(asked, stamp, force)
            guard token == generation, !Task.isCancelled else { return nil }
            silent.formUnion(slice.failedLeagues)
            hear(slice)
            let old = read[stamp], spoke = Set(asked.filter { !slice.failedLeagues.contains($0.key) }.map(\.tag))
            let kept = (old?.games ?? []).filter { !spoke.contains($0.league) }
            read[stamp] = SportsBoardSlice(games: slice.games + kept, failedLeagues: slice.failedLeagues, fetchedAt: kept.isEmpty ? slice.fetchedAt : min(slice.fetchedAt, old?.fetchedAt ?? slice.fetchedAt))
        }
        sides = read
        sidesSilent = sidesSilent.subtracting(leagues.map(\.key)).union(silent)
        return silent
    }

    private func loadSides(_ leagues: [SportsLeague], token: Int, force: Bool) async {
        let calendar = calendar()
        let now = clock()
        let startOfToday = calendar.startOfDay(for: now)
        guard let tomorrow = calendar.date(byAdding: .day, value: 1, to: startOfToday),
              let horizon = calendar.date(byAdding: .day, value: Self.upcomingDays, to: tomorrow) else { return }

        guard let missing = await readSides(leagues, now, token: token, force: force) else { return }
        failedLeagues = SportsFavoritesStore.shared.leagues.map(\.key).filter(Set(failedLeagues).union(missing).contains)
        var silent = missing
        let gotResults = missing.count < leagues.count
        if gotResults {
            hasSides = true
            // Without today's answer the board stays as it is.
            if failure == nil { show(now) }
        }

        // Sparse calendars (fight cards, race weekends, tournaments) are read a year at a time; everything else by month.
        let months = SportsFeedDays.months(tomorrow, horizon, calendar: calendar)
        var found: [SportsGame] = []
        var answered = false
        let calendarLeagues = leagues.filter { SportsLeagueCatalog.calendarGroups.contains($0.group) }
        let monthlyLeagues = leagues.filter { !SportsLeagueCatalog.calendarGroups.contains($0.group) }
        var batches: [(leagues: [SportsLeague], dates: String)] = months.map { (monthlyLeagues, $0) }
        batches += SportsFeedDays.years(tomorrow, horizon, calendar: calendar).map { (calendarLeagues, $0) }
        for batch in batches where !batch.leagues.isEmpty {
            let slice = await ask(batch.leagues, batch.dates, force)
            guard token == generation, !Task.isCancelled else { return }
            if slice.failedLeagues.count < batch.leagues.count { answered = true }
            silent.formUnion(slice.failedLeagues)
            found.append(contentsOf: slice.games)
        }
        if answered {
            postponed = found.filter { $0.postponed && $0.start.map { $0 >= tomorrow } ?? true }
            var seen = Set(today.map(\.uid))
            upcoming = SportsESPNParser.sorted(found.filter { game in
                guard game.state == .pre, let start = game.start, start >= tomorrow, start < horizon else { return false }
                return seen.insert(game.uid).inserted
            })
        }
        // With no answer (no connection), it is asked again in two minutes instead of after the usual wait.
        let complete = gotResults && (answered || leagues.isEmpty)
        sideLoadedAt = complete ? clock() : clock().addingTimeInterval(120 - Self.upcomingInterval)
        sidesFull = Set(leagues.map(\.key)).subtracting(silent)
        sidesAt = clock()
    }

    /// Keeps the board fresh until the calling task is cancelled (the room runs this while it is on screen).
    func autoRefresh() async {
        while !Task.isCancelled {
            await refresh()
            // Upstream's 60 s cadence applies while something is live or about to start; an idle board waits longer.
            let soon = Date().addingTimeInterval(15 * 60)
            let active = (today + upcoming).contains { $0.isLive || ($0.state == .pre && ($0.start.map { $0 <= soon } ?? false)) }
            // A schedule that was still on its way is picked up shortly after.
            let late = !failedLeagues.isEmpty ? await SportsScheduleFeeds.shared.isBusy : false
            if late { sideLoadedAt = nil }
            try? await Task.sleep(for: late ? .seconds(12) : active ? Self.liveInterval : Self.idleInterval)
        }
    }

    // MARK: Esports

    var esportsTitles: [SportsEsportsTitle] {
        let enabled = SportsSettings.shared.esportsTitles
        return SportsEsportsTitle.allCases.filter { enabled.contains($0.rawValue) }
    }

    var esportsMatches: [SportsEsportsMatch] {
        SportsEsportsClient.current(esportsTitles.flatMap { esports[$0]?.matches ?? [] })
    }

    func refreshEsports() async {
        let titles = esportsTitles, ask = askEsports
        await withTaskGroup(of: (SportsEsportsTitle, SportsEsportsFeed?).self) { group in
            for title in titles { group.addTask { (title, try? await ask(title)) } }
            for await (title, feed) in group {
                if let feed {
                    esports[title] = feed
                    esportsFailed.remove(title)
                } else {
                    // A feed that stops answering cannot vouch for "live" any more.
                    if var previous = esports[title] {
                        previous.matches.removeAll { $0.state == .live }
                        esports[title] = previous
                    }
                    esportsFailed.insert(title)
                }
            }
        }
        esportsLoaded = true
        esportsAt = Date()
    }

    func autoRefreshEsports() async {
        while !Task.isCancelled {
            await refreshEsports()
            try? await Task.sleep(for: Self.esportsInterval)
        }
    }
}

/// The day a page shows. Today moves on with the calendar, also while the page stays open; another day stays.
/// The Sports page's day of scores: which part of the menu is still there, and the schedule that follows it.
enum SportsScoresDay {
    /// "Live" goes with the last live game, a sport with the last league or calendar of it.
    static func still(_ group: String?, live: Int, sports: Set<String>) -> String? {
        group.flatMap { ($0 == liveKey ? live > 0 : sports.contains($0)) ? $0 : nil }
    }
    static let liveKey = "live"

    /// The next games after `day`, by day, `limit` in all; the last day may be cut short.
    static func next(_ games: [SportsGame], after day: Date, group: String?, limit: Int = 12, now: Date = Date(), calendar: Calendar = .current) -> [(day: Date, games: [SportsGame])] {
        guard let from = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: day)) else { return [] }
        let coming = games.filter { game in
            guard game.state == .pre, !game.postponed, !game.canceled, let start = game.start else { return false }
            return start >= from && start > now && (group == nil || group == liveKey || game.group == group)
        }.sorted { $0.startMs < $1.startMs }.prefix(limit)
        return Dictionary(grouping: coming) { calendar.startOfDay(for: $0.start ?? from) }.sorted { $0.key < $1.key }.map { ($0.key, $0.value) }
    }
}

struct SportsPickedDay: Equatable {
    var day: Date
    private(set) var today: Date

    init(now: Date = Date(), calendar: Calendar = .current) {
        today = calendar.startOfDay(for: now)
        day = today
    }

    /// True when it is another day than before.
    @discardableResult
    mutating func move(now: Date = Date(), calendar: Calendar = .current) -> Bool {
        let new = calendar.startOfDay(for: now)
        guard new != today else { return false }
        if day == today { day = new }
        today = new
        return true
    }
}
