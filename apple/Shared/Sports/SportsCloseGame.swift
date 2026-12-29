import Foundation

/// Whether a running game is tied or nearly so with little left to play. The same rule as close-game.ts; both run
/// tools/parity/examples/close-game.json.
enum SportsCloseGame {
    /// How near the score has to be, and how few minutes may be left, where the clock counts down.
    private static let timed: [String: (periods: Int, minutes: Double, margin: Double)] = [
        "football": (4, 5, 8), "basketball": (4, 3, 5), "hockey": (3, 5, 1),
    ]
    /// Sports whose clock counts up, by match minute.
    private static let countingUp: [String: (from: Int, margin: Double)] = ["soccer": (80, 1), "rugby": (70, 7)]

    private static func find(_ pattern: String, _ text: String) -> [String]? {
        guard let rule = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive),
              let match = rule.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
        return (0..<match.numberOfRanges).map { Range(match.range(at: $0), in: text).map { String(text[$0]) } ?? "" }
    }

    /// "7:28 - 4th" as the period and the minutes left; "End of 4th" has none left.
    private static func clock(_ detail: String) -> (period: Int, left: Double, ended: Bool)? {
        guard let period = find(#"\b(\d)(?:st|nd|rd|th)\b"#, detail).flatMap({ Int($0[1]) }) else { return nil }
        let ended = find(#"\bend\b"#, detail) != nil
        if let clock = find(#"\b(\d{1,2}):(\d{2})\b"#, detail) { return (period, (Double(clock[1]) ?? 0) + (Double(clock[2]) ?? 0) / 60, ended) }
        // Basketball drops the minutes in the last one: "42.1 - 4th".
        if let seconds = find(#"^\s*(\d{1,2})\.\d"#, detail) { return (period, (Double(seconds[1]) ?? 0) / 60, ended) }
        return ended ? (period, 0, true) : nil
    }

    /// Reads the real score, also while scores are hidden.
    static func isClose(_ game: SportsGame) -> Bool { isClose(live: game.isLive, detail: game.detail, home: game.home.score, away: game.away.score, league: game.league, group: game.group) }

    static func isClose(live: Bool, detail: String, home: String, away: String, league: String, group: String) -> Bool {
        guard live, let a = Double(home.trimmingCharacters(in: .whitespaces)), let b = Double(away.trimmingCharacters(in: .whitespaces)) else { return false }
        let gap = abs(a - b)
        if let rule = timed[group] {
            guard gap <= rule.margin else { return false }
            if find(#"\b\d?OT\b|overtime|shootout|\bSO\b"#, detail) != nil { return true }
            // Men's college basketball plays two halves.
            guard let clock = clock(detail), clock.period >= (["NCAA", "NCAAB"].contains(league) ? 2 : rule.periods) else { return false }
            return clock.ended ? gap == 0 : clock.left <= rule.minutes
        }
        if let rule = countingUp[group] {
            guard gap <= rule.margin else { return false }
            if find(#"\bET\b|extra time|pens|penalties"#, detail) != nil { return true }
            return find(#"^\s*(\d{1,3})(?:'|\b)"#, detail).flatMap { Int($0[1]) }.map { $0 >= rule.from } ?? false
        }
        if group == "baseball" || group == "softball" {
            guard gap <= 1, let inning = find(#"\b(?:top|bot|bottom|mid|middle|end)\b\D*(\d{1,2})"#, detail).flatMap({ Int($0[1]) }) else { return false }
            return inning >= (group == "softball" ? 6 : 8)
        }
        return false
    }

    /// What an alert says. While scores are hidden it names the teams and nothing else.
    static func words(_ game: SportsGame, hidden: Bool) -> (title: String, body: String) {
        guard !hidden else { return ("Close game", "\(game.away.name) · \(game.home.name)") }
        return (game.away.score == game.home.score ? "Tied late" : "Close game",
                "\(game.away.name) \(game.away.score) · \(game.home.name) \(game.home.score) · \(game.detail)")
    }

    /// Close games that have not been announced yet. `told` is when each was, by `SportsGame.uid`.
    static func due(_ games: [SportsGame], told: [String: Double], follows: (SportsGame) -> Bool) -> [SportsGame] {
        var seen = Set(told.keys)
        return games.filter { !seen.contains($0.uid) && isClose($0) && follows($0) && seen.insert($0.uid).inserted }
    }
}
