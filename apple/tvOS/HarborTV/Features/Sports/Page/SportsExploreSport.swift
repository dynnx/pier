import SwiftUI

extension SportsRoutes {
    static func explore(_ group: SportsLeagueGroup) -> Route { Route(id: "sports-explore:\(group.key)") { SportsExploreSportView(group: group).environment(\.steadyRows, true) } }
}

/// A sport that isn't among the followed ones: its games of today and the next days, and one press to keep it.
struct SportsExploreSportView: View {
    let group: SportsLeagueGroup
    @State private var games: [SportsGame]?
    @State private var failed = false
    @State private var attempt = 0
    @State private var favorites = SportsFavoritesStore.shared
    @Environment(\.navigate) private var navigate

    var body: some View {
        let isFollowed = favorites.groups.contains(group.key)
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 40) {
                RoomTitle(title: SportsExploreTiles.name(group), subtitle: isFollowed ? "Its games are on your Sports page." : "Today and the next seven days.")
                Button(isFollowed ? "Remove from your sports" : "Add to your sports") {
                    favorites.choose(groups: isFollowed ? favorites.groups.subtracting([group.key]) : favorites.groups.union([group.key]))
                }
                .buttonStyle(.studio(isFollowed ? .secondary : .primary)).padding(.horizontal, Metrics.gutter)
                if let games {
                    let day = SportsDayTimeline(games.filter { $0.start.map { Calendar.current.isDateInToday($0) } ?? false }), live = games.filter(\.isLive)
                    let coming = SportsPage.coming(games, events: [], lead: nil, limit: 40).compactMap { if case .game(let game) = $0 { game } else { nil } }
                    if !live.isEmpty { SportsGameRail(title: "Live now", games: live) }
                    if !(day.later + day.anytime).isEmpty { SportsGameRail(title: "Later today", games: day.later + day.anytime) }
                    if !coming.isEmpty { SportsGameRail(title: "Coming up", games: coming) }
                    if !day.earlier.isEmpty { SportsGameRail(title: "Finished today", games: day.earlier) }
                    if live.isEmpty, day.later.isEmpty, day.anytime.isEmpty, coming.isEmpty, day.earlier.isEmpty {
                        StatusView(symbol: "calendar.badge.clock", title: failed ? "The games can't be loaded right now" : "No games this week",
                                   message: failed ? "The scores service did not answer." : "Nothing is scheduled today or in the next seven days.",
                                   actionTitle: failed ? "Try again" : nil) { self.games = nil; attempt += 1 }
                    }
                } else { LoadingView(caption: "Loading games…") }
            }
            .padding(.top, Metrics.pageTop(50)).padding(.bottom, 100)
        }
        .task(id: attempt) { await load() }
    }

    private func load() async {
        let all = SportsLeagueCatalog.leagues(in: group.key), known = Set(SportsLeagueCatalog.defaultLeagueKeys + SportsLeagueCatalogMore.starters), now = Date()
        // The leagues that following the sport would bring.
        let main = all.filter { known.contains($0.key) }, leagues = main.isEmpty ? all : main
        guard !leagues.isEmpty else { games = []; return }
        let end = Calendar.current.date(byAdding: .day, value: 7, to: now) ?? now
        var slice = await SportsESPNClient.shared.board(leagues, dates: SportsDates.stamp(now))
        for month in SportsFeedDays.months(now, end) { slice.games += await SportsESPNClient.shared.board(leagues, dates: month).games }
        guard !Task.isCancelled else { return }
        var seen = Set<String>()
        slice.games = slice.games.filter { game in game.isLive || (game.start.map { $0 >= Calendar.current.startOfDay(for: now) && $0 < end } ?? false) }.filter { seen.insert($0.uid).inserted }
        failed = slice.failedLeagues.count == leagues.count
        games = SportsESPNParser.sorted(SportsFightCards.collapsed(slice.games))
    }
}
