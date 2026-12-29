import SwiftUI

/// The games of followed teams, for the calendar the films and episodes are in.
@MainActor
enum CalendarGames {
    /// A followed team has games here; a child's profile has no sports.
    static var isAvailable: Bool { !ProfileStore.shared.active.isKid && !SportsFavoritesStore.shared.teams.isEmpty }
    static var key: String { isAvailable ? SportsFavoritesStore.shared.teams.map(\.uid).sorted().joined(separator: ",") : "" }

    /// What the teams play between two days, and whether any schedule answered.
    static func load(from: Date, until: Date) async -> (games: [CalendarModel.Episode], answered: Bool) {
        guard isAvailable else { return ([], true) }
        let teams = Array(SportsFavoritesStore.shared.teams.prefix(24))
        var found: [SportsGame] = [], answered = false
        for start in stride(from: 0, to: teams.count, by: 6) {
            await withTaskGroup(of: [SportsGame]?.self) { group in
                for team in teams[start..<min(start + 6, teams.count)] {
                    guard let league = SportsLeagueCatalog.league(key: team.leagueKey) else { continue }
                    group.addTask { try? await SportsESPNClient.shared.schedule(teamID: team.id, league: league) }
                }
                for await games in group { if let games { found += games; answered = true } }
            }
        }
        return (entries(found, from: from, until: until), answered)
    }

    /// One entry a game, also when both teams are followed.
    static func entries(_ games: [SportsGame], from: Date, until: Date) -> [CalendarModel.Episode] {
        var seen = Set<String>()
        return games.compactMap { game in
            guard let start = game.start, start >= from, start < until, seen.insert(game.uid).inserted else { return nil }
            return CalendarModel.Episode(id: "game|\(game.uid)", show: MetaItem(id: "game:\(game.uid)", type: "game", name: game.title),
                                         tag: nil, title: game.leagueDef?.name ?? game.league, date: start, media: .games, game: game)
        }
    }

    /// "Final, 24 - 17", or only "Final" while scores are hidden. Nil before the start.
    static func result(_ game: SportsGame, showsScore: Bool) -> String? {
        for word in ["Postponed", "Canceled", "Cancelled", "Suspended"] where game.detail.localizedCaseInsensitiveContains(word) { return word }
        if game.postponed || game.canceled, !game.detail.isEmpty { return game.detail }
        guard game.state != .pre else { return nil }
        let word = game.isLive ? "Live" : "Final"
        guard showsScore, !game.isFieldEvent, !game.home.score.isEmpty, !game.away.score.isEmpty else { return word }
        return "\(word), \(game.home.score) - \(game.away.score)"
    }
}

/// A game between the episodes, in either look.
struct CalendarGameRow: View {
    let game: SportsGame

    private var time: String? { game.timeSet ? game.start?.formatted(date: .omitted, time: .shortened) : nil }
    private var result: String? { CalendarGames.result(game, showsScore: SportsSettings.shared.shows(game)) }

    var body: some View {
        NavigationLink(value: SportsRoute.game(game)) {
            Group {
                if Studio.library {
                    StudioRow(title: game.title, detail: game.leagueDef?.name ?? game.league) { logos(44) } trailing: {
                        VStack(alignment: .trailing, spacing: 3) {
                            if let time { Text(time).foregroundStyle(game.state == .pre ? Color.ink : Color.inkSubtle) }
                            if let result { Text(result).foregroundStyle(game.isLive ? Color.danger : Color.inkSubtle) }
                        }
                        .font(.studio(12)).monospacedDigit().fixedSize()
                    }
                } else {
                    HStack(spacing: 14) {
                        logos(50)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(game.title).font(.body.weight(.medium)).foregroundStyle(Color.ink).lineLimit(2)
                            Text(game.leagueDef?.name ?? game.league).font(.subheadline).foregroundStyle(Color.inkMuted).lineLimit(1)
                            Text([time, result].compactMap { $0 }.joined(separator: "  ")).font(.footnote).monospacedDigit().foregroundStyle(Color.inkSubtle)
                        }
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(.vertical, 9).contentShape(Rectangle())
                }
            }
            .padding(.horizontal, Spacing.page)
        }
        .buttonStyle(PressScaleStyle(scale: 0.985))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([game.title, game.leagueDef?.name, time, result].compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(.isButton)
    }

    private func logos(_ width: CGFloat) -> some View {
        HStack(spacing: 2) {
            SportsLogo(url: URL(string: game.home.logo), name: game.home.name, size: (width - 2) / 2)
            if !game.away.name.isEmpty { SportsLogo(url: URL(string: game.away.logo), name: game.away.name, size: (width - 2) / 2) }
        }
        .frame(width: width, height: 44)
    }
}
