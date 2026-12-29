import Foundation

// The front page of Sports without its looks: one big picture, the live tiles, what is left of today and what comes next.
// The same rules as the computers' sports-page.ts.

/// Something on the page: a game from the scores, or an event of the season calendars that have no scores.
enum SportsPageItem: Hashable, Identifiable, Sendable {
    case game(SportsGame), event(SportsSkatingEvent)

    var id: String { switch self { case .game(let g): g.uid; case .event(let e): e.id } }
    var start: Date { switch self { case .game(let g): g.start ?? .distantFuture; case .event(let e): e.startDate() } }
    /// Leagues take turns by this.
    fileprivate var kind: String { switch self { case .game(let g): g.league; case .event(let e): e.discipline.rawValue } }

    /// The event has the name, not the two sides.
    var isEvent: Bool {
        guard case .game(let g) = self else { return true }
        return g.isNamedEvent
    }
}

extension SportsGame {
    private static let eventGroups: Set<String> = ["combat", "boxing", "esports", "golf", "motorsport"]
    /// Shown by its own name: a race, a tournament, a night of fights.
    var isNamedEvent: Bool { context?.name.isEmpty == false && (away.name.isEmpty || isFieldEvent || Self.eventGroups.contains(group)) }
}

enum SportsPage {
    static let comingLimit = 18, liveLimit = 10

    /// One entry for each event: a night of fights is its main one.
    private static func whole(_ games: [SportsGame]) -> [SportsGame] {
        var seen = Set<String>()
        return SportsFightCards.collapsed(games).filter { seen.insert($0.uid).inserted }
    }

    /// The one on top: a followed team's live game, the biggest live one, a followed team's next within a day, an event under
    /// way, then whatever comes next in time. Nil only when there is nothing at all.
    static func lead(today: [SportsGame], upcoming: [SportsGame], events: [SportsSkatingEvent], follows: (SportsGame) -> Bool,
                     now: Date = Date(), calendar: Calendar = .current) -> SportsPageItem? {
        let live = whole(today.filter(\.isLive))
        if let mine = live.first(where: follows) { return .game(mine) }
        if !live.isEmpty {
            let hot = SportsHotEvents.rank(live, now: now).max { $0.score < $1.score }?.game
            return .game(hot.flatMap { h in live.first { $0.uid == h.uid } } ?? live[0])
        }
        let coming = whole((today + upcoming).filter { $0.state == .pre && !$0.postponed && !$0.canceled && ($0.start ?? .distantPast) > now }).sorted { $0.startMs < $1.startMs }
        if let mine = coming.first(where: { $0.start!.timeIntervalSince(now) < 86400 && follows($0) }) { return .game(mine) }
        if let on = events.first(where: { $0.state(at: now) == .live }) { return .event(on) }
        let next = events.filter { $0.state(at: now) == .upcoming }.min { $0.startDate(calendar) < $1.startDate(calendar) }
        if let game = coming.first { return next.map { $0.startDate(calendar) < game.start! ? .event($0) : .game(game) } ?? .game(game) }
        return next.map { .event($0) }
    }

    /// One tile for each live event, your teams first, without the one already on top.
    static func live(_ today: [SportsGame], follows: (SportsGame) -> Bool, lead: SportsPageItem?, limit: Int = liveLimit) -> [SportsGame] {
        let others = whole(today.filter(\.isLive)).filter { $0.uid != lead?.id }
        return Array((others.filter(follows) + others.filter { !follows($0) }).prefix(limit))
    }

    /// Varied enough that a daily league can't fill the row, and always in date order. Nothing of today: that has its own list.
    static func coming(_ upcoming: [SportsGame], events: [SportsSkatingEvent], lead: SportsPageItem?, limit: Int = comingLimit,
                       now: Date = Date(), calendar: Calendar = .current) -> [SportsPageItem] {
        let games = whole(upcoming.filter { $0.state == .pre && !$0.postponed && !$0.canceled && $0.start.map { $0 > now && !calendar.isDate($0, inSameDayAs: now) } ?? false })
        let next = events.filter { $0.state(at: now) == .upcoming }
        let all = (games.map(SportsPageItem.game) + next.map(SportsPageItem.event)).filter { $0.id != lead?.id }.enumerated()
            .sorted { $0.element.start == $1.element.start ? $0.offset < $1.offset : $0.element.start < $1.element.start }.map(\.element)
        var order: [String] = [], lists: [String: [SportsPageItem]] = [:]
        for item in all {
            if lists[item.kind] == nil { order.append(item.kind) }
            lists[item.kind, default: []].append(item)
        }
        var chosen = Set<String>(), round = 0
        while chosen.count < min(limit, all.count) {
            for kind in order where chosen.count < limit { if let list = lists[kind], round < list.count { chosen.insert(list[round].id) } }
            round += 1
        }
        return all.filter { chosen.contains($0.id) }
    }

    struct Summary: Equatable {
        var live = 0, later = 0, finished = 0
        /// Whole days until the next event after today.
        var nextDays: Int?
    }

    static func summary(today: [SportsGame], upcoming: [SportsGame], events: [SportsSkatingEvent], now: Date = Date(), calendar: Calendar = .current) -> Summary {
        let day = SportsDayTimeline(whole(today), now: now), midnight = calendar.startOfDay(for: now)
        let starts = upcoming.filter { $0.state == .pre && !$0.postponed && !$0.canceled }.compactMap(\.start) + events.filter { $0.state(at: now) == .upcoming }.map { $0.startDate(calendar) }
        let days = starts.compactMap { calendar.dateComponents([.day], from: midnight, to: calendar.startOfDay(for: $0)).day }.filter { $0 >= 1 }
        return Summary(live: whole(today.filter(\.isLive)).count, later: day.later.count + day.anytime.count, finished: day.earlier.count, nextDays: days.min())
    }

    /// "5 live now · 6 more today", or "Nothing on today".
    static func first(_ s: Summary) -> String {
        let parts = [s.live > 0 ? "\(s.live) live now" : nil, s.later > 0 ? "\(s.later) \(s.live > 0 ? "more today" : "later today")" : nil].compactMap { $0 }
        if !parts.isEmpty { return parts.joined(separator: " · ") }
        return s.finished > 0 ? "\(s.finished) finished today" : "Nothing on today"
    }
    /// "Your next event is in 3 days", only when today has nothing left.
    static func second(_ s: Summary) -> String? {
        guard s.live == 0, s.later == 0, let days = s.nextDays else { return nil }
        return days == 1 ? "Your next event is tomorrow" : "Your next event is in \(days) days"
    }

    /// What the big place on top shows. There is always something: the page is never an empty one.
    enum Top: Equatable { case item(SportsPageItem), loading, offline, empty }
    static func top(lead: SportsPageItem?, hasLoaded: Bool, hasFailed: Bool) -> Top {
        if case .game = lead { return .item(lead!) }
        // An event of the calendars waits for the scores, so that it isn't replaced a moment later.
        if !hasLoaded, !hasFailed { return .loading }
        if let lead { return .item(lead) }
        return hasFailed ? .offline : .empty
    }

    /// The next game of a followed team.
    static func nextForYou(today: [SportsGame], upcoming: [SportsGame], follows: (SportsGame) -> Bool, now: Date = Date()) -> SportsGame? {
        (today + upcoming).filter { $0.state == .pre && !$0.postponed && !$0.canceled && ($0.start ?? .distantPast) > now && follows($0) }.min { $0.startMs < $1.startMs }
    }

    /// "Lakers", "Maple Leafs": in the American leagues the last word names the team. Anywhere else the whole name does.
    static func nickname(_ side: SportsSide, league: String) -> String {
        guard ["NBA", "WNBA", "NFL", "NHL", "MLB"].contains(league), !side.isAthlete else { return side.name }
        let words = side.name.split(separator: " ")
        guard words.count > 1 else { return side.name }
        let two = words.suffix(2).joined(separator: " ")
        return ["Red Wings", "Maple Leafs", "Blue Jackets", "Golden Knights", "Trail Blazers", "Red Sox", "White Sox", "Blue Jays"].contains(two) ? two : String(words.last!)
    }

    /// The month and the days for the big date: "January" over "8–10".
    static func days(_ item: SportsPageItem, calendar: Calendar = .current, locale: Locale = .current) -> (month: String, days: String) {
        let from = item.start
        var to: Date?
        if case .event(let e) = item, e.start != e.end { to = calendar.date(byAdding: .day, value: -1, to: e.endDate(calendar)) }
        let f = DateFormatter()
        f.calendar = calendar; f.timeZone = calendar.timeZone; f.locale = locale
        f.setLocalizedDateFormatFromTemplate("LLLL")
        let a = f.string(from: from), b = to.map { f.string(from: $0) } ?? a
        let first = calendar.component(.day, from: from)
        return (a == b ? a : "\(a) – \(b)", to.map { "\(first)–\(calendar.component(.day, from: $0))" } ?? "\(first)")
    }

    /// The first three of a race or leaderboard. Empty while the order is hidden or not published.
    static func leaders(_ game: SportsGame, shows: Bool) -> [String] { shows ? game.field.prefix(3).map(\.name) : [] }

    /// Letters small enough that a long score such as "245/6" stays inside its tile.
    static func scoreSize(_ text: String, _ large: Double, _ middle: Double, _ small: Double) -> Double { text.count > 5 ? small : text.count > 3 ? middle : large }
}

/// The bundled picture of a sport, by file name.
enum SportsPhoto {
    private static let sports: Set<String> = ["athletics", "aussie", "badminton", "baseball", "basketball", "boxing", "combat", "cricket", "cycling", "darts", "esports", "fieldhockey", "football", "golf",
                                              "handball", "hockey", "lacrosse", "netball", "pickleball", "rugby", "snooker", "soccer", "softball", "tabletennis", "tennis", "volleyball", "winter"]
    private static let racing: [String: String] = ["NASCAR": "stockcar", "NXS": "stockcar", "NCTS": "stockcar", "ARCA": "stockcar", "INDY": "indycar", "INDYCAR": "indycar", "MXGP": "motocross", "SMX": "motocross",
                                                   "WRC": "rally", "WORLDRX": "rally", "DAKAR": "desert", "NHRA": "drag", "WEC": "endurance", "IMSA": "endurance", "DTM": "endurance", "SUPERGT": "endurance"]
    private static let bikes: Set<String> = ["MOTOGP", "MOTO2", "MOTO3", "WORLDSBK", "WORLDSSP"]

    static func of(group: String, league: String = "") -> String {
        guard group == "motorsport" else { return sports.contains(group) ? group : "soccer" }
        let tag = league.uppercased()
        return bikes.contains(tag) ? "motorcycle" : "racing-\(racing[tag] ?? "formula")"
    }

    /// The hall, and its boards apart so that each host country has its color.
    struct Rink: Equatable { var hall: String, boards: String, hex: String, isFlipped: Bool }
    private static let boards: [String: String] = [
        "AT": "d5202f", "BA": "1f5fc4", "BG": "129a63", "CA": "d4212c", "CH": "d62433", "CN": "d8281f", "CZ": "2660b8", "DE": "e0ab12", "EE": "1d7fd0",
        "ES": "d99a16", "FI": "2468c9", "FR": "2b50c0", "GB": "c41f3c", "GE": "d0283a", "HU": "23935a", "IT": "12995a", "JP": "cf2340", "KR": "2f62c4",
        "KZ": "0f9fae", "LV": "a02840", "NL": "f5821f", "NO": "c8283a", "PL": "d3244f", "SE": "1c6fbe", "SK": "2f63bd", "TR": "cf2230", "US": "2f55c8",
    ]

    /// An event's place in its own season, so that neighbors never look the same.
    private static func turn(_ event: SportsSkatingEvent) -> Int { SportsSkating.events(event.discipline.sport).filter { $0.discipline == event.discipline }.firstIndex { $0.id == event.id } ?? 0 }

    static func rink(_ event: SportsSkatingEvent) -> Rink? {
        let name: String
        switch event.discipline { case .figure: name = "ice-figure"; case .speed: name = "ice-speed"; case .shortTrack: name = "ice-short"; default: return nil }
        return Rink(hall: name, boards: "\(name)-boards", hex: boards[event.country.uppercased()] ?? "2f6fb8", isFlipped: turn(event) % 2 == 1)
    }

    static func snow(_ event: SportsSkatingEvent) -> String {
        let turns = event.discipline == .alpine ? ["snow-gates", "snow-dusk", "snow-night", "winter", "snow-night", "winter", "snow-gates", "snow-dusk"] : ["snow-dusk", "winter"]
        return turns[turn(event) % turns.count]
    }
}
