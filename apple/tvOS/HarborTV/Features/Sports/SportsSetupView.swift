import SwiftUI

/// "What do you watch?" Only the sports and games picked here appear on the Sports page.
struct SportsSetupView: View {
    /// Called by "Done" on the first visit. As a page of its own, each press counts at once and there is no button.
    var onDone: (() -> Void)?

    @State private var favorites = SportsFavoritesStore.shared
    @State private var esports = SportsEsportsStore.shared
    @State private var groups: Set<String> = []
    @State private var games: Set<SportsEsportsTitle> = []
    @State private var ready = false
    @Environment(\.theme) private var theme

    private var columns: [GridItem] { Array(repeating: GridItem(.fixed(Self.tileWidth), spacing: 28), count: StudioMenu.columns) }
    private static var tileWidth: CGFloat { Studio.on ? 248 : 262 }

    var body: some View {
        LazyVStack(alignment: .leading, spacing: 30) {
            RoomTitle(title: "What do you watch?", subtitle: "Only what you pick shows up in Sports. You can change it any time.")
            LazyVGrid(columns: columns, alignment: .leading, spacing: 28) {
                ForEach(SportsEsportsTitle.allCases) { title in
                    tile(title.name, "gamecontroller.fill", title.accent, on: games.contains(title)) { games.formSymmetricDifference([title]) }
                }
                ForEach(SportsLeagueCatalog.populatedGroups) { group in
                    tile(group.name, group.symbol, theme.accent, on: groups.contains(group.key)) { groups.formSymmetricDifference([group.key]) }
                }
            }
            .padding(.horizontal, Metrics.gutter).focusSection()
            if let onDone {
                HStack(spacing: 20) {
                    Button("Done") { apply(); onDone() }.buttonStyle(HarborButtonStyle(.primary)).disabled(groups.isEmpty && games.isEmpty)
                    Button("Show me everything") { favorites.showEverything(); onDone() }.buttonStyle(HarborButtonStyle(.ghost))
                }
                .padding(.horizontal, Metrics.gutter).focusSection()
            }
        }
        .onAppear {
            guard !ready else { return }
            ready = true
            // On the first visit only what they already follow is ticked.
            groups = favorites.needsSetup && !favorites.favorites.personalized ? Set(favorites.teams.map(\.group)) : favorites.groups
            games = favorites.needsSetup ? Set(esports.teams.map(\.title)) : Set(SportsBoardStore.shared.esportsTitles)
        }
    }

    private func apply() {
        favorites.choose(groups: groups)
        esports.setTitles(SportsEsportsTitle.allCases.filter(games.contains))
    }

    private func tile(_ name: String, _ symbol: String, _ tint: Color, on: Bool, action: @escaping () -> Void) -> some View {
        Button { action(); if onDone == nil { apply() } } label: {
            if Studio.on { studioTile(name, on: on) } else { VStack(spacing: 14) {
                Image(systemName: symbol).font(.system(size: 50)).foregroundStyle(on ? tint : theme.inkSubtle).frame(height: 60)
                Text(name).font(.harborCaption).fontWeight(.semibold).foregroundStyle(on ? theme.ink : theme.inkMuted).lineLimit(1).minimumScaleFactor(0.7)
            }
            .padding(.horizontal, 12).frame(width: Self.tileWidth, height: 160).background(on ? theme.accentSoft : theme.surface)
            .overlay(alignment: .topTrailing) { if on { Image(systemName: "checkmark.circle.fill").font(.system(size: 26)).foregroundStyle(theme.sportsMark).padding(12) } } }
        }
        .buttonStyle(CardButtonStyle())
        .accessibilityLabel("\(name), \(on ? "shown" : "not shown")")
    }

    /// The name alone says enough; a check marks what is chosen.
    private func studioTile(_ name: String, on: Bool) -> some View {
        HStack(spacing: 12) {
            Text(name).font(.harborCaption).fontWeight(.semibold).foregroundStyle(on ? theme.ink : theme.inkMuted).lineLimit(2).minimumScaleFactor(0.8).multilineTextAlignment(.leading)
            Spacer(minLength: 0)
            if on { Image(systemName: "checkmark").font(.system(size: 24, weight: .semibold)).foregroundStyle(theme.ink) }
        }
        .padding(.horizontal, 22).frame(width: Self.tileWidth, height: 92).background(on ? theme.raised : theme.surface)
    }
}
