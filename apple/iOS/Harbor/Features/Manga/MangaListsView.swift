import SwiftUI

struct MangaListsRoute: Hashable {
    var side: ReadingSide = .manga
    var part: MangaOwnShelf.Part?
}

/// Every list of the reader's own as a full page: what is being read, planned, finished, paused, dropped, liked and saved.
struct MangaListsView: View {
    let side: ReadingSide
    @State private var part: MangaOwnShelf.Part
    @State private var query = ""
    @State private var editing: AniListEntry?
    @State private var connecting = false
    private let store = MangaStore.shared
    private let lists = AniListLibrary.shared

    init(route: MangaListsRoute) {
        side = route.side
        _part = State(initialValue: route.part ?? .reading)
    }

    /// AniList knows no comics, so that side has only the lists kept on this device.
    private var parts: [MangaOwnShelf.Part] { MangaOwnShelf.Part.allCases.filter { side == .manga || $0.status == nil || $0 == .reading } }

    private struct Item: Identifiable {
        let id: String, title: String
        let link: Link
        enum Link { case entry(AniListEntry), title(MangaSummary, caption: String?, fraction: Double?) }
    }

    private var items: [Item] {
        let fits = Comics.shared.sorter(side)
        let all: [Item] = switch part {
        case .reading:
            ReadingItem.merge(store.progress.filter { fits($0.summary) }, side == .manga && lists.isActive ? lists.entries(.manga, .current) : []).map { item in
                switch item {
                case .local(let e, _): Self.item(e.summary, e.chapterLabel, e.fraction)
                case .anilist(let e): Self.item(e)
                }
            }
        case .favourites: store.favorites.map(\.summary).filter(fits).map { Self.item($0, store.server($0.serverId)?.name) }
        case .saved: MangaDownloads.shared.titles.filter { fits($0.manga) }.map { Self.item($0.manga, MangaOwnShelf.chapters($0.chapters.count)) }
        default: part.status.map { lists.isActive ? lists.entries(.manga, $0).map(Self.item) : [] } ?? []
        }
        let text = query.trimmingCharacters(in: .whitespaces)
        return text.isEmpty ? all : all.filter { $0.title.localizedCaseInsensitiveContains(text) }
    }

    private static func item(_ e: AniListEntry) -> Item { Item(id: "a:\(e.id)", title: e.title, link: .entry(e)) }
    private static func item(_ m: MangaSummary, _ caption: String?, _ fraction: Double? = nil) -> Item {
        Item(id: "l:" + m.id, title: m.title, link: .title(m, caption: caption, fraction: fraction))
    }

    var body: some View {
        let items = items
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                MangaOwnShelfSwitch(parts: parts, selection: $part)
                if items.isEmpty {
                    empty.frame(maxWidth: .infinity, minHeight: 360)
                } else {
                    Text(items.count == 1 ? "1 title" : "\(items.count) titles").font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle)
                        .padding(.horizontal, Spacing.page).padding(.bottom, -8)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 104, maximum: 150), spacing: Spacing.rail, alignment: .top)], alignment: .leading, spacing: 18) {
                        ForEach(items) { card($0) }
                    }
                    .padding(.horizontal, Spacing.page)
                }
            }
            .padding(.vertical, 12)
        }
        .harborBackground()
        .navigationTitle(side == .manga ? "Your manga" : "Your comics").navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, prompt: "Search this list")
        .refreshable { if lists.isActive { await lists.refresh() } }
        .task { await lists.refreshIfStale() }
        .sheet(item: $editing) { AniListEditor(entry: $0) }
        .navigationDestination(isPresented: $connecting) { TrackersSettingsView() }
    }

    @ViewBuilder
    private func card(_ item: Item) -> some View {
        switch item.link {
        case .entry(let e):
            AniListLink(entry: e) { AniListCard(entry: e, width: nil, caption: part == .reading || part == .rereading || part == .paused || part == .dropped ? e.progressText : MangaOwnShelf.length(e)) }
                .contextMenu { AniListMenu(entry: e) { editing = e } }
        case .title(let m, let caption, let fraction):
            NavigationLink(value: m) { MangaCard(manga: m, caption: caption, fraction: fraction, showsFavorite: part != .favourites) }.buttonStyle(.pressScale)
        }
    }

    @ViewBuilder
    private var empty: some View {
        if !query.trimmingCharacters(in: .whitespaces).isEmpty {
            EmptyStateView(symbol: "magnifyingglass", title: "No match", message: "Nothing in this list has that name.")
        } else if part.status != nil, part != .reading, !lists.isActive {
            EmptyStateView(symbol: "list.bullet", title: "This list comes from AniList",
                           message: "Connect your account to see it here.", actionTitle: "Connect AniList") { connecting = true }
        } else if part.status != nil, lists.isSyncing, lists.lastSync == nil {
            ProgressView()
        } else if part.status != nil, part != .reading, let failure = lists.failure {
            EmptyStateView(symbol: "wifi.exclamationmark", title: "Couldn't load", message: failure, actionTitle: "Try again") { Task { await lists.refresh() } }
        } else {
            EmptyStateView(symbol: "books.vertical", title: "Nothing here yet", message: part.emptyMessage)
        }
    }
}
