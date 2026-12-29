import Foundation
import Observation

// What stands around the big picture of the Sports page: what else is on, who is where, and what was missed.
// The same rules as the computers' today-page.ts. Everything is made from the sports somebody follows, and nothing else.

/// One line under "Also on now".
enum SportsOnNow: Hashable, Identifiable, Sendable {
    case item(SportsPageItem), match(SportsEsportsMatch)
    var id: String { switch self { case .item(let item): item.id; case .match(let match): match.id } }
}

enum SportsToday {
    // MARK: Words

    /// "in 12 min", "in 1 hr 47 min", "tomorrow", "in 3 days", "in 5 weeks".
    static func until(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        let left = max(0, date.timeIntervalSince(now)), minutes = Int(left / 60)
        if minutes < 60 { return "in \(max(1, minutes)) min" }
        if minutes < 600, calendar.isDate(date, inSameDayAs: now) {
            return minutes % 60 == 0 ? "in \(minutes / 60) hr" : "in \(minutes / 60) hr \(minutes % 60) min"
        }
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date)).day ?? 0
        return away(days: days)
    }

    static func away(days: Int) -> String {
        days <= 0 ? "later today" : days == 1 ? "tomorrow" : days < 21 ? "in \(days) days" : "in \(Int((Double(days) / 7).rounded())) weeks"
    }

    /// Which day of a long event it is: 2 of 3. Never outside its own dates.
    static func day(of event: SportsSkatingEvent, now: Date = Date(), calendar: Calendar = .current) -> (day: Int, days: Int) {
        let first = event.startDate(calendar)
        func count(_ to: Date) -> Int { calendar.dateComponents([.day], from: first, to: calendar.startOfDay(for: to)).day ?? 0 }
        let days = max(1, count(event.endDate(calendar)))
        return (min(days, max(1, count(now) + 1)), days)
    }

    // MARK: People

    private static func words(_ name: String) -> [String] {
        name.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en_US_POSIX"))
            .replacingOccurrences(of: "[.'’-]", with: " ", options: .regularExpression).split(whereSeparator: \.isWhitespace).map(String.init)
    }

    /// One feed writes a driver with two first names, another with one.
    static func samePerson(_ a: String, _ b: String) -> Bool {
        let both = [words(a), words(b)].sorted { $0.count < $1.count }
        guard let last = both[0].last, last == both[1].last else { return false }
        return both[0].count == 1 ? both[1].count == 1 : both[0].allSatisfy(both[1].contains)
    }

    // MARK: The title race

    struct TitleRow: Hashable, Identifiable, Sendable {
        var name: String, team: String
        var points: Double
        /// What the running order would add if the race ended now.
        var gain: Double
        var place: Int
        /// Places won or lost against the table as published.
        var move: Int
        var id: String { name }
    }
    private static let racePoints: [Double] = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]

    static func titleRace(_ table: [SportsStandingsRow], order: [String]? = nil) -> [TitleRow] {
        let names = (order ?? []).prefix(racePoints.count)
        let rows = table.enumerated().map { index, row in
            let gain = names.firstIndex { samePerson($0, row.name) }.map { racePoints[$0] } ?? 0
            return (before: index, row: row, gain: gain, points: (Double(row.display("racePoints")) ?? 0) + gain)
        }
        return rows.sorted { $0.points == $1.points ? $0.before < $1.before : $0.points > $1.points }.enumerated().map { place, one in
            TitleRow(name: one.row.name, team: one.row.note, points: one.points, gain: one.gain, place: place + 1, move: one.before - place)
        }
    }

    /// Points can only be counted when everyone in them is found in the table exactly once.
    static func canCount(_ table: [SportsStandingsRow], order: [String]) -> Bool {
        guard order.count >= racePoints.count else { return false }
        return order.prefix(racePoints.count).allSatisfy { name in table.filter { samePerson(name, $0.name) }.count == 1 }
    }

    // MARK: Lists

    /// The one on top is under way, not only the next.
    static func isOn(_ lead: SportsPageItem?, now: Date = Date()) -> Bool {
        switch lead { case .game(let game): game.isLive; case .event(let event): event.state(at: now) == .live; case nil: false }
    }

    /// Everything else that is on: followed teams first, then the other games, the matches and the events under way.
    static func also(_ today: [SportsGame], events: [SportsSkatingEvent], matches: [SportsEsportsMatch], lead: SportsPageItem?, follows: (SportsGame) -> Bool,
                     followsMatch: (SportsEsportsMatch) -> Bool, now: Date = Date()) -> [SportsOnNow] {
        let games = SportsPage.live(today, follows: follows, lead: lead, limit: .max)
        let mine = matches.filter { $0.state == .live && followsMatch($0) }, others = matches.filter { $0.state == .live && !followsMatch($0) }
        let on = events.filter { $0.state(at: now) == .live && $0.id != lead?.id }
        return games.filter(follows).map { .item(.game($0)) } + mine.map { .match($0) } + games.filter { !follows($0) }.map { .item(.game($0)) }
            + on.map { .item(.event($0)) } + others.map { .match($0) }
    }

    /// Finished within two days, yours first, then the latest. Only their names are shown until somebody asks.
    static func missed(_ games: [SportsGame], follows: (SportsGame) -> Bool, now: Date = Date(), limit: Int = 6) -> [SportsGame] {
        var seen = Set<String>()
        let over = SportsFightCards.collapsed(games.filter { $0.isPlayed && $0.start.map { now.timeIntervalSince($0) < 2 * 86400 && $0 <= now } ?? false })
            .filter { seen.insert($0.uid).inserted }.sorted { $0.startMs > $1.startMs }
        return Array((over.filter(follows) + over.filter { !follows($0) }).prefix(limit))
    }

    /// The first three, the score, or who won. Nil when the source names none of them.
    static func result(_ game: SportsGame) -> String? {
        if game.isFieldEvent { return game.field.isEmpty ? nil : game.field.prefix(3).enumerated().map { "\($0.offset + 1) \($0.element.name)" }.joined(separator: "\n") }
        let sides = [game.away, game.home]
        if game.group != "combat", sides.allSatisfy({ !$0.score.isEmpty }) { return sides.map { SportsCricket.short($0.score) }.joined(separator: " – ") }
        return sides.first { $0.winner }.map { "\($0.name) won" }
    }

    // MARK: Beside the big picture

    struct Line: Hashable, Identifiable, Sendable { var place: Int?; var name: String; var note = ""; var id: String { "\(place ?? 0)|\(name)|\(note)" } }
    struct Aside: Hashable, Sendable {
        var title: String
        var lines: [Line]
        var second: String?
        var more: [Line] = []
    }

    /// What belongs to the event on top: the running order, the table before a race, the programme, or what its league plays next.
    static func aside(_ lead: SportsPageItem, shows: Bool, race: [TitleRow] = [], year: String = "", hidesTable: Bool = false, today: [SportsGame], upcoming: [SportsGame],
                      now: Date = Date(), limit: Int = 10, calendar: Calendar = .current) -> Aside? {
        switch lead {
        case .event(let event):
            let races = (event.detail ?? "").components(separatedBy: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.map { Line(name: $0.prefix(1).uppercased() + $0.dropFirst()) }
            let season = SportsSkating.events(event.discipline.sport)
                .filter { $0.discipline == event.discipline && $0.junior == event.junior && $0.id != event.id && $0.startDate(calendar) > event.startDate(calendar) }
                .sorted { $0.startDate(calendar) < $1.startDate(calendar) }.map { Line(name: $0.city, note: $0.dates) }
            let later = Array(season.prefix(max(2, limit - races.count)))
            if races.isEmpty { return later.isEmpty ? nil : Aside(title: "Later this season", lines: later) }
            return Aside(title: "On the programme", lines: races, second: later.isEmpty ? nil : "Later this season", more: later)
        case .game(let game):
            if game.isLive, !game.field.isEmpty {
                guard shows else { return Aside(title: "Running order", lines: [Line(name: "Order hidden")]) }
                return Aside(title: game.group == "golf" ? "Leaderboard" : "Running order", lines: game.field.prefix(limit).enumerated().map { index, side in
                    Line(place: index + 1, name: side.name, note: game.league == "F1" ? race.first { samePerson($0.name, side.name) }?.team ?? "" : "")
                })
            }
            if !game.isLive, game.league == "F1", !race.isEmpty, !hidesTable {
                return Aside(title: "\(year) standings", lines: race.prefix(limit).map { Line(place: $0.place, name: $0.name, note: points($0.points)) })
            }
            var seen: Set<String> = [game.uid]
            let next = SportsFightCards.collapsed((today + upcoming).filter { $0.league == game.league && $0.state == .pre && !$0.postponed && !$0.canceled && ($0.start ?? .distantPast) > now && !isSameNight($0, game) })
                .filter { seen.insert($0.uid).inserted }.sorted { $0.startMs < $1.startMs }.prefix(min(limit, 6))
            guard !next.isEmpty else { return nil }
            return Aside(title: "Also coming up", lines: next.map { Line(name: $0.isNamedEvent ? $0.context?.name ?? $0.title : "\(SportsPage.nickname($0.away, league: $0.league)) at \(SportsPage.nickname($0.home, league: $0.league))", note: when($0, now, calendar)) })
        }
    }
    private static func isSameNight(_ a: SportsGame, _ b: SportsGame) -> Bool { SportsFightCards.isBout(a) && SportsFightCards.isBout(b) && a.context?.id == b.context?.id }
    private static func when(_ game: SportsGame, _ now: Date, _ calendar: Calendar) -> String {
        guard let start = game.start else { return "" }
        return calendar.isDate(start, inSameDayAs: now) && game.timeSet ? start.formatted(date: .omitted, time: .shortened) : start.formatted(.dateTime.month(.abbreviated).day())
    }
    static func points(_ value: Double) -> String { value.formatted(.number.precision(.fractionLength(0 ... 1)).grouping(.never)) }

    /// Only teams of the leagues somebody follows are offered.
    static func offers<Offer>(_ all: [Offer], league: (Offer) -> String?, followed: [SportsLeague]) -> [Offer] {
        let keys = Set(followed.map(\.key))
        return all.filter { league($0).map(keys.contains) ?? false }
    }
}

/// Formula 1's table for the front page, with a race under way counted in.
@MainActor
@Observable
final class SportsTitleRace {
    static let shared = SportsTitleRace()
    private(set) var season: SportsRacingSeason?
    /// The table shown can be last year's, until the new season has one.
    private(set) var table: SportsRacingSeason?
    @ObservationIgnored private var at: Date?

    func load(now: Date = Date()) async {
        if let at, now.timeIntervalSince(at) < (table == nil ? 60 : 900) { return }
        at = now
        guard let season = await SportsRacing.season("F1") else { return }
        self.season = season
        if season.table != nil { table = season }
        else if let last = await SportsRacing.season("F1", year: season.year - 1), last.table != nil { table = last }
    }

    struct Shown: Equatable { var rows: [SportsToday.TitleRow] = [], isCounting = false, year = "", isFresh = false, isOver = false
        /// Changes with every race, so a yes to seeing the table is for the race it was given for.
        var stage = ""
    }
    func shown(live: SportsGame?, now: Date = Date()) -> Shown { Self.shown(season: season, table: table, live: live, now: now) }

    nonisolated static func shown(season: SportsRacingSeason?, table: SportsRacingSeason?, live: SportsGame?, now: Date, calendar: Calendar = .current) -> Shown {
        guard let table, let drivers = table.table?.groups.first(where: { $0.name == "Drivers" })?.rows, !drivers.isEmpty else { return Shown() }
        let isThisYear = season?.year == table.year, races = isThisYear ? table.races : []
        let names = live?.lap == nil ? [] : live?.field.map(\.name) ?? []
        // The table already has this race once it has a winner.
        let isNew = live?.start.map { start in races.contains { $0.winner.isEmpty && $0.start.map { calendar.isDate($0, inSameDayAs: start) } ?? false } } ?? false
        let counts = isNew && SportsToday.canCount(drivers, order: names)
        let last = races.filter { !$0.winner.isEmpty }.compactMap(\.start).max()
        // A race of the last days may not have been watched yet. Not knowing counts as fresh.
        let fresh = isThisYear && last.map { now.timeIntervalSince($0) < 3 * 86400 } ?? isThisYear
        return Shown(rows: SportsToday.titleRace(drivers, order: counts ? names : nil), isCounting: counts, year: String(table.year), isFresh: fresh,
                     isOver: !isThisYear || (!races.isEmpty && races.allSatisfy { !$0.winner.isEmpty }),
                     stage: "\(table.year) \(races.filter { !$0.winner.isEmpty }.count) \(counts)")
    }
}
