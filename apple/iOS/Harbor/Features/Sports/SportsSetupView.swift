import SwiftUI

/// "What do you watch?" Only the sports and games picked here appear on the Sports page.
struct SportsSetupView: View {
    /// Called by "Done" on the first visit. As a page of its own, each tap counts at once and there is no button.
    var onDone: (() -> Void)?

    @State private var favorites = SportsFavoritesStore.shared
    @State private var esports = SportsEsportsStore.shared
    @State private var groups: Set<String> = []
    @State private var games: Set<SportsEsportsTitle> = []
    @State private var ready = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        ScrollView { list.padding(.top, 8).padding(.bottom, 24) }
            .safeAreaInset(edge: .bottom) { if let onDone { done(onDone) } }
            .harborBackground()
    }

    @ViewBuilder
    private func done(_ onDone: @escaping () -> Void) -> some View {
        if Studio.wins(.sports) { studioDone(onDone) } else { classicDone(onDone) }
    }

    /// A flat bar: the page stops above it, under a faint line.
    private func studioDone(_ onDone: @escaping () -> Void) -> some View {
        let empty = groups.isEmpty && games.isEmpty
        let show = Button("Show everything") { favorites.showEverything(); onDone() }.buttonStyle(.studio(.secondary, size: .large))
        let done = Button { apply(); onDone() } label: { Text("Done").frame(maxWidth: .infinity) }
            .buttonStyle(.studio(.primary, size: .large, fill: true)).disabled(empty).opacity(empty ? 0.4 : 1).animation(.studioBase, value: empty)
        return ViewThatFits(in: .horizontal) {
            // "Done" fills what is left. Without the priority each is offered half of the row, which cuts the longer words on a small phone.
            HStack(spacing: 10) { show.layoutPriority(1); done }
            VStack(spacing: 10) { done; show }
        }
        .padding(.horizontal, Spacing.page).padding(.vertical, 12)
        .harborPlainBackground()
        .overlay(alignment: .top) { SportsLine() }
    }

    private func classicDone(_ onDone: @escaping () -> Void) -> some View {
        let empty = groups.isEmpty && games.isEmpty
        return ButtonRow {
            Button("Show everything") { favorites.showEverything(); onDone() }.buttonStyle(GlassPillStyle())
            Button { apply(); onDone() } label: { Text("Done").frame(maxWidth: .infinity) }.buttonStyle(PrimaryPillStyle()).disabled(empty).opacity(empty ? 0.4 : 1)
        }
        .padding(.horizontal, Spacing.page).padding(.vertical, 10)
        .background { LinearGradient(colors: [.clear, Color.canvas], startPoint: .top, endPoint: .center).ignoresSafeArea() }
    }

    private var list: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 4) {
                Text("What do you watch?").font(Studio.wins(.sports) ? .studio(Studio.titleSize, .semibold) : .display(26, weight: .semibold)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                Text("Only what you pick shows up in Sports. You can change it any time.").font(Studio.wins(.sports) ? .studio(Studio.labelSize) : .growing(14.5)).foregroundStyle(Color.inkMuted).fixedSize(horizontal: false, vertical: true)
            }
            if Studio.wins(.sports) {
                studioGroup("Games") { gameTiles }
                studioGroup("Sports") { sportTiles }
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 136 : 104), spacing: 10)], spacing: 10) { gameTiles; sportTiles }
            }
        }
        .padding(.horizontal, Spacing.page)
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

    private var gameTiles: some View {
        ForEach(SportsEsportsTitle.allCases) { title in
            tile(Studio.wins(.sports) ? title.name : title == .lol ? "League" : title.shortName, "gamecontroller.fill", title.accent, on: games.contains(title)) { games.formSymmetricDifference([title]) }
        }
    }

    @ViewBuilder private var sportTiles: some View {
        ForEach(SportsLeagueCatalog.populatedGroups) { group in
            tile(group.name, group.symbol, Color.accent, on: groups.contains(group.key)) { groups.formSymmetricDifference([group.key]) }
        }
        ForEach(SportsCalendarSport.allCases) { sport in
            tile(sport.title, sport.symbol, Color.accent, on: groups.contains(sport.groupKey)) { groups.formSymmetricDifference([sport.groupKey]) }
        }
    }

    private func studioGroup<Tiles: View>(_ title: String, @ViewBuilder tiles: () -> Tiles) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.studio(Studio.labelSize, .semibold)).foregroundStyle(Color.inkMuted).accessibilityAddTraits(.isHeader)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 280 : 158), spacing: 8)], spacing: 8) { tiles() }
        }
    }

    private func tile(_ name: String, _ symbol: String, _ tint: Color, on: Bool, action: @escaping () -> Void) -> some View {
        Button { Haptics.select(); action(); if onDone == nil { apply() } } label: {
            if Studio.wins(.sports) { studioTile(name, on: on) } else { VStack(spacing: 8) {
                Image(systemName: symbol).font(.system(size: 24)).foregroundStyle(on ? tint : Color.inkSubtle).frame(height: 30)
                WholeWords(name, points: Font.displayPoints(13)) { .system(size: $0, weight: .semibold) }
                    .foregroundStyle(on ? Color.ink : Color.inkMuted).lineLimit(typeSize.isAccessibilitySize ? nil : 1).minimumScaleFactor(typeSize.isAccessibilitySize ? 1 : 0.75).multilineTextAlignment(.center)
            }
            .padding(.horizontal, 6).padding(.vertical, typeSize.isAccessibilitySize ? 12 : 0).frame(maxWidth: .infinity, minHeight: 88, maxHeight: typeSize.isAccessibilitySize ? .infinity : 88)
            .background(on ? Color.accentSoft : Color.surface, in: RoundedRectangle(cornerRadius: Radius.Classic.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radius.Classic.lg, style: .continuous).strokeBorder(on ? Color.accent : Color.edgeSoft, lineWidth: on ? 1.5 : 1)) }
        }
        .buttonStyle(.pressScale)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

extension SportsSetupView {
    /// A name, brighter and with a white check once chosen. The names say enough without a picture each.
    fileprivate func studioTile(_ name: String, on: Bool) -> some View {
        HStack(spacing: 8) {
            WholeWords(name, studio: Studio.labelSize, .medium).foregroundStyle(on ? Color.ink : Color.inkMuted).lineLimit(typeSize.isAccessibilitySize ? nil : 2).multilineTextAlignment(.leading)
            Spacer(minLength: 0)
            if on { Image(systemName: "checkmark").font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.ink) }
        }
        .padding(.horizontal, 14).padding(.vertical, 10).frame(maxWidth: .infinity, minHeight: 50, alignment: .leading)
        .background(on ? Color.elevated : Color.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .contentShape(Rectangle())
        .animation(.studioBase, value: on)
    }
}

struct SportsChooseView: View {
    var body: some View {
        SportsSetupView().navigationTitle("Sports you watch").navigationBarTitleDisplayMode(.inline)
    }
}
