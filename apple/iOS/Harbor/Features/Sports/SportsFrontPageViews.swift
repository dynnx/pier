import SwiftUI

/// Today in the order it happens: what is still to come, then what is over. A long part opens with a tap.
struct SportsTimelineView: View {
    let games: [SportsGame]
    @State private var opened: Set<String> = []
    private static let limit = 6

    var body: some View {
        let day = SportsDayTimeline(games)
        part("Later", day.later)
        part("Finished", day.earlier)
        part("Time not announced", day.anytime)
    }

    @ViewBuilder
    private func part(_ title: String, _ games: [SportsGame]) -> some View {
        if !games.isEmpty {
            // A night of fights is one row, so it counts as one.
            let rows = SportsFightCards.grouped(games)
            let shown = opened.contains(title) ? rows : SportsDayTimeline.short(rows, limit: Self.limit) { $0.contains(where: SportsFavoritesStore.shared.involvesFollowedTeam) }
            VStack(alignment: .leading, spacing: 8) {
                Text(title).font(Studio.wins(.sports) ? .studio(16, .semibold) : .display(18)).foregroundStyle(Color.ink)
                    .padding(.horizontal, Spacing.page).accessibilityAddTraits(.isHeader)
                SportsGameList(games: shown.flatMap { $0 }, showsLeague: true)
                if shown.count < rows.count {
                    Button("Show \(rows.count - shown.count) more") { withAnimation(.studioBase) { _ = opened.insert(title) } }
                        .buttonStyle(.studio(.quiet, size: .small)).padding(.horizontal, Spacing.page - 8)
                }
            }
        }
    }
}

// MARK: - The strip above the menu

/// Live scores on every page, in the bar above the menu. Off until asked for.
@MainActor
enum SportsStrip {
    /// The bar needs iOS 26.1.
    static var isAvailable: Bool { if #available(iOS 26.1, *) { true } else { false } }

    static var games: [SportsGame] {
        guard isAvailable, SportsSettings.shared.showsScoreStrip else { return [] }
        let favorites = SportsFavoritesStore.shared
        return SportsScoreStrip.games(favorites.wanted(SportsBoardStore.shared.today), follows: favorites.involvesFollowedTeam)
    }
}

struct SportsScoreStripBar: View {
    @Environment(AppRouter.self) private var router
    private var settings: SportsSettings { .shared }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(spacing: 0) {
                ForEach(SportsStrip.games) { game in
                    Button { open(game) } label: { cell(game) }
                        .buttonStyle(.plain)
                        .contextMenu {
                            SportsGameMenu(game: game)
                            Button("Turn off the score strip", systemImage: "eye.slash") { settings.showsScoreStrip = false }
                        }
                }
            }
            .padding(.horizontal, 8)
        }
        .mask { LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.04), .init(color: .black, location: 0.96), .init(color: .clear, location: 1)], startPoint: .leading, endPoint: .trailing) }
        .accessibilityElement(children: .contain).accessibilityLabel("Scores")
    }

    private func cell(_ game: SportsGame) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) { line(game, game.away); line(game, game.home) }
            Text(when(game)).font(.sports(11, weight: game.isLive ? .semibold : .regular)).monospacedDigit().lineLimit(2).multilineTextAlignment(.leading)
                .foregroundStyle(game.isLive ? Color.danger : Color.inkMuted).frame(maxWidth: 62, alignment: .leading)
        }
        .padding(.horizontal, 10).frame(minHeight: 44).contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(settings.shows(game) && game.state != .pre ? "\(game.away.name) \(game.away.score), \(game.home.name) \(game.home.score), \(when(game))" : "\(game.away.name), \(game.home.name), \(when(game))")
        .accessibilityAddTraits(.isButton)
    }

    private func line(_ game: SportsGame, _ side: SportsSide) -> some View {
        HStack(spacing: 5) {
            SportsLogo(url: side.logoURL, name: side.name, size: 15, portrait: side.isAthlete)
            Text(side.shortName).font(.sports(12, weight: .medium)).lineLimit(1).frame(maxWidth: 74, alignment: .leading).fixedSize(horizontal: true, vertical: false)
            Spacer(minLength: 4)
            if game.state != .pre { Text(settings.shows(game) ? SportsCricket.short(side.score) : "•").font(.sports(12, weight: .semibold)).monospacedDigit() }
        }
        .foregroundStyle(Color.ink)
    }

    /// Everything here is about today, so a start needs no day.
    private func when(_ game: SportsGame) -> String {
        if game.state == .pre, let start = game.start { return game.timeSet ? start.formatted(date: .omitted, time: .shortened) : "Time TBA" }
        return SportsFormat.status(game)
    }

    /// On top of the page in front where that page can hold it, or the way Sports opens.
    private func open(_ game: SportsGame) {
        switch router.tab {
        case .home, .discover, .manga: router.push(SportsRoute.game(game))
        default: router.open(SportsRoute.game(game), in: .sports)
        }
    }
}

/// Keeps the strip's scores fresh while it can be seen, and asks for nothing while it is off or covered.
struct SportsStripUpdates: ViewModifier {
    @Environment(AppRouter.self) private var router

    func body(content: Content) -> some View {
        let runs = SportsStrip.isAvailable && SportsSettings.shared.showsScoreStrip && PlayerPresenter.shared.current == nil && router.reading == nil && !OfflineMode.shared.isOn
        content.task(id: "\(runs)|\(SportsFavoritesStore.shared.leagueKeys)") { if runs { await SportsBoardStore.shared.autoRefresh() } }
    }
}

/// The schedule under the day's scores: the next games, day by day, in the same rows as the Schedule page, which is one tap away.
struct SportsNextDays: View {
    let days: [(day: Date, games: [SportsGame])]

    var body: some View {
        if !days.isEmpty {
            HeadingRow {
                Text("Schedule").font(.sportsHeading(21, weight: .medium)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
            } trailing: {
                NavigationLink(value: SportsRoute.schedule) { Text("Full schedule") }.buttonStyle(.studio(.quiet, size: .small))
            }
            .padding(.horizontal, Spacing.page).padding(.top, 8)
            ForEach(days, id: \.day) { day in
                VStack(alignment: .leading, spacing: 8) {
                    Text(Self.name(day.day)).font(.sports(15, weight: .semibold)).foregroundStyle(Color.inkMuted)
                        .padding(.horizontal, Spacing.page).accessibilityAddTraits(.isHeader)
                    SportsGameList(games: day.games, showsLeague: true)
                }
            }
        }
    }

    private static func name(_ day: Date) -> String {
        Calendar.current.isDateInTomorrow(day) ? "Tomorrow" : day.formatted(.dateTime.weekday(.wide).month(.wide).day())
    }
}
