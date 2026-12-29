import SwiftUI

/// The reader's own titles in one shelf, with a switch between what is being read, planned, finished, liked and saved.
/// Only lists with something in them are offered, and the last one chosen comes back.
struct MangaOwnShelf: View {
    enum Part: String, CaseIterable {
        case reading, rereading, planned, finished, paused, dropped, favourites, saved

        /// What the shelf offers; the rest are on the full page.
        static let onShelf: [Part] = [.reading, .planned, .finished, .favourites, .saved]

        var title: String {
            switch self {
            case .reading: "Reading"
            case .rereading: "Rereading"
            case .planned: "Plan to read"
            case .finished: "Finished"
            case .paused: "Paused"
            case .dropped: "Dropped"
            case .favourites: "Favorites"
            case .saved: "Saved"
            }
        }
        /// For a switch that is short of room.
        var shortTitle: String { self == .planned ? "Planned" : title }
        /// The shelf's name when it is the only one.
        var fullTitle: String {
            switch self {
            case .reading: "Continue reading"
            case .saved: "On this device"
            default: title
            }
        }
        /// The AniList list behind it, for the ones that aren't kept on this device.
        var status: AniListStatus? {
            switch self {
            case .reading: .current
            case .rereading: .repeating
            case .planned: .planning
            case .finished: .completed
            case .paused: .paused
            case .dropped: .dropped
            case .favourites, .saved: nil
            }
        }
        var emptyMessage: String {
            switch self {
            case .reading: "Titles you open in the reader are listed here."
            case .favourites: "Tap the heart on a title to keep it here."
            case .saved: "Chapters you download are listed here."
            default: "Titles you mark as \(status?.title(.manga).lowercased() ?? title.lowercased()) on AniList are listed here."
            }
        }
    }

    /// Whose titles: a server that holds both is on both sides.
    let side: ReadingSide
    @AppStorage("manga.ownShelf") private var chosen = Part.reading
    private let store = MangaStore.shared
    private let lists = AniListLibrary.shared

    private var parts: [Part] { Part.onShelf.filter(hasTitles) }

    var body: some View {
        let parts = parts
        if let shown = parts.contains(chosen) ? chosen : parts.first {
            VStack(alignment: .leading, spacing: Studio.on ? Studio.headerGap : 12) {
                SectionHeader(title: parts.count > 1 ? (side == .manga ? "Your manga" : "Your comics") : shown.fullTitle,
                              destination: MangaListsRoute(side: side, part: shown))
                if parts.count > 1 {
                    MangaOwnShelfSwitch(parts: parts, selection: Binding(get: { shown }, set: { chosen = $0 }))
                }
                shelf(shown)
                    .id(shown) // each list starts from its first title
                    .transition(.opacity)
            }
        }
    }

    private func hasTitles(_ part: Part) -> Bool {
        let fits = Comics.shared.sorter(side)
        return switch part {
        case .reading: !ReadingItem.current(side).isEmpty
        case .favourites: store.favorites.contains { fits($0.summary) }
        case .saved: MangaDownloads.shared.titles.contains { fits($0.manga) }
        default: side == .manga && lists.isActive && part.status.map { !lists.entries(.manga, $0).isEmpty } ?? false
        }
    }

    @ViewBuilder
    private func shelf(_ part: Part) -> some View {
        switch part {
        case .reading: ContinueReadingRail(showsTitle: false, side: side)
        case .favourites:
            rail(store.favorites.map(\.summary).filter(Comics.shared.sorter(side)), showsFavorite: !Studio.on) { store.server($0.serverId)?.name }
        case .saved:
            let fits = Comics.shared.sorter(side)
            let saved = MangaDownloads.shared.titles.filter { fits($0.manga) }
            let counts = Dictionary(saved.map { ($0.manga.id, $0.chapters.count) }, uniquingKeysWith: max)
            rail(saved.map(\.manga)) { counts[$0.id].map(Self.chapters) }
        default: if let status = part.status { AniListRail(entries: lists.entries(.manga, status), caption: Self.length) }
        }
    }

    private func rail(_ items: [MangaSummary], showsFavorite: Bool = true, caption: @escaping (MangaSummary) -> String?) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(alignment: .top, spacing: Spacing.rail) {
                ForEach(items) { m in
                    NavigationLink(value: m) { MangaCard(manga: m, width: 118, caption: caption(m), showsFavorite: showsFavorite) }.buttonStyle(.pressScale)
                }
            }
            .environment(\.studioCardRoom, .titleAndDetail)
            .padding(.horizontal, Spacing.page)
        }
        .scrollClipDisabled()
    }

    static func chapters(_ n: Int) -> String { n == 1 ? "1 chapter" : "\(n) chapters" }

    /// How long it is, or that it is still coming out.
    static func length(_ e: AniListEntry) -> String? {
        if let n = e.total, n > 0 { return chapters(n) }
        return switch e.mediaStatus {
        case "RELEASING": "Ongoing"
        case "HIATUS": "On hiatus"
        case "NOT_YET_RELEASED": "Not out yet"
        case "CANCELLED": "Cancelled"
        default: e.year.map(String.init)
        }
    }
}

/// The switch over the whole width: with shorter names where the full ones don't fit, and scrolling where those don't either.
/// The classic look has its chips.
struct MangaOwnShelfSwitch: View {
    let parts: [MangaOwnShelf.Part]
    @Binding var selection: MangaOwnShelf.Part

    private func segments(_ name: (MangaOwnShelf.Part) -> String) -> some View {
        StudioSegments(options: parts.map { ($0, name($0)) }, selection: $selection, fill: true, keepsNames: true)
    }

    var body: some View {
        Group {
            if Studio.on {
                ViewThatFits(in: .horizontal) {
                    segments(\.title).padding(.horizontal, Spacing.page)
                    segments(\.shortTitle).padding(.horizontal, Spacing.page)
                    scrolling { segments(\.title) }
                }
            } else {
                scrolling {
                    HStack(spacing: 8) {
                        ForEach(parts, id: \.self) { part in
                            Chip(title: part.title, isSelected: part == selection) { withAnimation(.harbor()) { selection = part } }
                        }
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Which list")
    }

    private func scrolling(@ViewBuilder _ content: () -> some View) -> some View {
        let content = content()
        return ScrollViewReader { reader in
            ScrollView(.horizontal, showsIndicators: false) { content.padding(.horizontal, Spacing.page) }
                .scrollClipDisabled()
                .onAppear { reader.scrollTo(selection, anchor: .center) }
                .onChange(of: selection) { withAnimation(.harbor()) { reader.scrollTo(selection, anchor: .center) } }
        }
    }
}
