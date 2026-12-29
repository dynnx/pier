import Foundation

/// The games on the strip of scores above the menu: the same choice and order as score-strip.ts.
enum SportsScoreStrip {
    private static let limit = 24

    /// Followed teams playing, other live games, then what followed teams still have or had today.
    static func games(_ games: [SportsGame], follows: (SportsGame) -> Bool, now: Date = Date(), calendar: Calendar = .current) -> [SportsGame] {
        var seen = Set<String>()
        let ranked: [(game: SportsGame, rank: Int)] = games.compactMap { game in
            // Cards, races and tournaments have no two scores to show.
            guard !game.isFieldEvent, !game.away.name.isEmpty, !game.home.name.isEmpty, seen.insert(game.uid).inserted else { return nil }
            let mine = follows(game)
            if game.isLive { return (game, mine ? 0 : 1) }
            guard mine, let start = game.start, calendar.isDate(start, inSameDayAs: now) else { return nil }
            return (game, SportsSilence.isBehind(game, at: now) ? 3 : 2)
        }
        return ranked.sorted { $0.rank == $1.rank ? $0.game.startMs < $1.game.startMs : $0.rank < $1.rank }.prefix(limit).map(\.game)
    }
}

/// A day's games in the order they happen, without the live ones, which have a row of their own.
struct SportsDayTimeline {
    /// Not started, the next one first.
    var later: [SportsGame] = []
    /// Over, the last one first.
    var earlier: [SportsGame] = []
    /// No time published yet.
    var anytime: [SportsGame] = []

    init(_ games: [SportsGame], now: Date = Date()) {
        var seen = Set<String>()
        for game in games where !game.isLive && seen.insert(game.uid).inserted {
            if SportsSilence.isBehind(game, at: now) { earlier.append(game) } else if game.start == nil || !game.timeSet { anytime.append(game) } else { later.append(game) }
        }
        later = Self.ordered(later) { $0 < $1 }
        earlier = Self.ordered(earlier) { $0 > $1 }
    }

    /// Games with the same start keep the feed's order.
    private static func ordered(_ games: [SportsGame], _ before: (Double, Double) -> Bool) -> [SportsGame] {
        games.enumerated().sorted { $0.element.startMs == $1.element.startMs ? $0.offset < $1.offset : before($0.element.startMs, $1.element.startMs) }.map(\.element)
    }

    /// The first rows of a long list, plus any followed team's game further down. Two rows are never hidden on their own.
    static func short<Row>(_ rows: [Row], limit: Int, keeps: (Row) -> Bool) -> [Row] {
        guard rows.count > limit + 2 else { return rows }
        return rows.enumerated().filter { $0.offset < limit || keeps($0.element) }.map(\.element)
    }
}
