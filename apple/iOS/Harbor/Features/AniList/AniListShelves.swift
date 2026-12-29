import SwiftUI

/// One card of Home's Continue Watching: something started in Harbor, or the next episode from AniList.
enum ContinueItem: Identifiable {
    case library(LibraryEntry)
    case anilist(AniListEntry)

    var id: String {
        switch self {
        case .library(let e): "l:" + e.id
        case .anilist(let e): "a:\(e.id)"
        }
    }
    var date: Date {
        switch self {
        case .library(let e): e.progress?.updatedAt ?? .distantPast
        case .anilist(let e): e.updatedAt ?? .distantPast
        }
    }

    /// The same show under both: the card that is further along wins, so a title never appears twice.
    /// `finished` says whether an episode was already watched in Harbor (AniList may not have heard yet).
    @MainActor
    static func merge(_ library: [LibraryEntry], _ anilist: [AniListEntry], finished: (AniListEntry) -> Bool = { _ in false }) -> [ContinueItem] {
        var local = library
        var out: [ContinueItem] = []
        for a in anilist where !finished(a) {
            let ids = ["kitsu:\(a.kitsuId ?? -1)", "anilist:\(a.id)", "mal:\(a.malId ?? -1)"]
            if let i = local.firstIndex(where: { ids.contains($0.id) }) {
                guard a.nextNumber > (local[i].progress?.episode ?? 0), local[i].type != "movie" else { continue }
                local.remove(at: i)
            } else if local.contains(where: { !AddonStore.isAnimeId($0.id) && AnimeText.franchiseKey($0.name) == AnimeText.franchiseKey(a.title) }) {
                // Started from a TV catalog, whose season numbers AniList doesn't use: keep the one with a real position.
                continue
            }
            out.append(.anilist(a))
        }
        return (local.map(ContinueItem.library) + out).sorted { $0.date > $1.date }
    }

    @MainActor
    static func current() -> [ContinueItem] {
        let library = LibraryStore.shared, lists = AniListLibrary.shared
        let anilist = lists.isActive && AniListStore.shared.showOnHome && !ParentalStore.shared.hidesAnime ? lists.continueWatching : []
        return merge(library.continueWatching, anilist) { a in
            a.nextVideoId.map { library.isWatched(metaId: a.meta.id, videoId: $0) } ?? library.isWatched(metaId: a.meta.id, videoId: a.meta.id)
        }
    }
}

extension AniListEntry {
    var nextLabel: String {
        if kind == .anime, format == "MOVIE" { return "Movie" }
        var s = "\(kind == .anime ? "Episode" : "Chapter") \(storyNumber)"
        if let behind, behind > 1 { s += "\(Studio.wins(.homeRows) ? ", " : " · ")\(behind) to watch" }
        return s
    }
    /// "in 3 days", "in 5 hr."
    var airsText: String? {
        nextAirsAt.map { $0.formatted(.relative(presentation: .numeric, unitsStyle: .wide)) }
    }
}

struct AniListContinueCard: View {
    let entry: AniListEntry

    var studio: HomeArtCard {
        HomeArtCard(meta: entry.meta, picture: (entry.banner ?? entry.cover).flatMap(URL.init(string:)), line: HomeWords.line(entry.nextLabel, "Up next"), title: entry.title)
    }

    var body: some View {
        if Studio.wins(.homeRows) {
            studio
                .accessibilityElement(children: .ignore)
                .accessibilityLabel([entry.title, entry.nextLabel, "Up next", "AniList"].compactMap { $0 }.joined(separator: ", "))
                .accessibilityAddTraits(.isButton)
        } else { classic }
    }

    private var classic: some View {
        ContinueCardFrame(title: entry.title, subtitle: entry.nextLabel, status: "Up next",
                          backdrop: (entry.banner ?? entry.cover).flatMap(URL.init(string:)), fraction: nil, source: "AniList")
    }
}

/// Menu shared by every AniList card.
struct AniListMenu: View {
    let entry: AniListEntry
    var onEdit: () -> Void

    var body: some View {
        if entry.isReady, entry.status != nil {
            Button {
                Task { if await AniListLibrary.shared.advance(entry) != nil { Haptics.success() } else { Haptics.warn() } }
            } label: {
                Label("Mark \(entry.unit) \(entry.nextNumber) \(entry.kind == .anime ? "watched" : "read")", systemImage: "checkmark.circle")
            }
        }
        Button(action: onEdit) { Label(entry.status == nil ? "Add to AniList" : "Edit on AniList", systemImage: "slider.horizontal.3") }
        Link(destination: entry.siteURL) { Label("Open AniList page", systemImage: "arrow.up.right.square") }
    }
}

/// Poster with title and one line under it, for both kinds of list entry.
struct AniListCard: View {
    let entry: AniListEntry
    var width: CGFloat? = 118
    var caption: String?

    var body: some View {
        MangaCard(manga: MangaSummary(id: "anilist-\(entry.id)", title: entry.title, cover: entry.cover), width: width,
                  caption: caption, fraction: entry.status == nil ? nil : entry.fraction)
    }
}

/// Opens a manga list entry: `MangaEntryView` finds it in a source.
struct AniListMangaRoute: Hashable {
    var entry: AniListEntry
    /// Where to go on, for who comes from the anime.
    var chapter: Int?
}

/// Horizontal shelf of AniList titles.
struct AniListRail: View {
    /// Nil where something above the shelf already names it.
    var title: String? = nil
    var subtitle: String? = nil
    let entries: [AniListEntry]
    var caption: (AniListEntry) -> String? = { _ in nil }
    @State private var editing: AniListEntry?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Studio.wins(.homeRows) ? Studio.headerGap : 10) {
            if let title { SectionHeader(title: title, subtitle: subtitle) }
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: Spacing.rail) {
                    ForEach(entries) { e in
                        AniListLink(entry: e) { AniListCard(entry: e, width: Studio.wins(.homeRows) && typeSize.isAccessibilitySize ? Studio.largePoster : 118, caption: caption(e)) }
                            .contextMenu { AniListMenu(entry: e) { editing = e } }
                    }
                }
                .environment(\.studioCardRoom, .titleAndDetail)
                .padding(.horizontal, Spacing.page)
            }
            .scrollClipDisabled()
        }
        .sheet(item: $editing) { AniListEditor(entry: $0) }
    }
}

struct AniListLink<Label: View>: View {
    let entry: AniListEntry
    @ViewBuilder var label: Label

    var body: some View {
        Group {
            if entry.kind == .anime {
                NavigationLink(value: entry.meta) { label }
            } else {
                NavigationLink(value: AniListMangaRoute(entry: entry)) { label }
            }
        }
        .buttonStyle(.pressScale)
    }
}

/// The Anime room's shelves from the user's lists.
struct AniListAnimeShelves: View {
    private let lists = AniListLibrary.shared

    var body: some View {
        if lists.isActive, AniListStore.shared.showOnHome {
            let next = lists.continueWatching
            if !next.isEmpty { ContinueWatchingRail(items: next.prefix(20).map(ContinueItem.anilist)) }
            let soon = lists.upcoming
            if !soon.isEmpty {
                AniListRail(title: "Airing next", subtitle: "From your AniList", entries: Array(soon.prefix(20))) { e in
                    [e.nextEpisode.map { "Ep \($0)" }, e.airsText].compactMap { $0 }.joined(separator: " ")
                }
            }
            let plan = lists.entries(.anime, .planning).filter { $0.mediaStatus != "NOT_YET_RELEASED" }
            if !plan.isEmpty { AniListRail(title: "Plan to watch", entries: Array(plan.prefix(30))) }
        }
    }
}

// MARK: - Continue reading

/// One card of Continue Reading: a chapter open in Harbor, or the next one from AniList.
enum ReadingItem: Identifiable {
    /// The place to read on at, and those of the other copies the card stands for, also when they are hidden.
    case local(MangaProgressEntry, also: [MangaProgressEntry])
    case anilist(AniListEntry)

    var id: String {
        switch self {
        case .local(let e, _): "l:" + e.id
        case .anilist(let e): "a:\(e.id)"
        }
    }

    @MainActor
    static func merge(_ local: [MangaProgressEntry], _ anilist: [AniListEntry]) -> [ReadingItem] {
        func chapter(_ p: MangaProgressEntry) -> Double { ReadingCopies.number(p) ?? 0 }
        var cards = ReadingCopies.cards(local)
        var out: [(Date, ReadingItem)] = []
        for a in anilist {
            if let i = cards.firstIndex(where: { $0.anilistId == a.id }) ?? cards.firstIndex(where: { $0.anilistId == nil && ReadingCopies.isComic($0.places[0]) != true && a.matches(title: $0.places[0].title) }) {
                // Read further elsewhere: AniList's place is the useful one. Unless another copy on the card is as far.
                guard Double(a.progress) > chapter(cards[i].places[0]) else { continue }
                if let further = cards[i].places.firstIndex(where: { chapter($0) >= Double(a.progress) }) {
                    cards[i].places.insert(cards[i].places.remove(at: further), at: 0)
                    continue
                }
                cards.remove(at: i)
            }
            out.append((a.updatedAt ?? .distantPast, .anilist(a)))
        }
        out += cards.map { (Date(timeIntervalSince1970: $0.places[0].updatedAt / 1000), .local($0.places[0], also: $0.places.dropFirst() + $0.hidden)) }
        return out.sorted { $0.0 > $1.0 }.map(\.1)
    }

    /// Takes a card off: the place shown, on every device, and AniList's word on the title. The other copies it stands for are only
    /// hidden on this phone, or the next one would come up in its place: a computer may have marked one of them finished without
    /// saying so, and would lose the mark with the place. Read chapters stay ticked.
    @MainActor
    static func takeOff(_ e: MangaProgressEntry, also: [MangaProgressEntry]) {
        let store = MangaStore.shared, tracking = MangaTracking.shared
        let shown = tracking.series(e.id)
        store.removeProgress(e.id)
        store.takeOffRow(also.filter { tracking.series($0.id) != shown })
        let lists = AniListLibrary.shared
        // AniList's card goes by the name they share only if nobody has matched any of them: a matched one may not be on the list.
        let named = also.isEmpty || ([e] + also).contains { tracking.anilistId($0.id) != nil } ? nil : ReadingCopies.written(e.title)
        if let a = ([e] + also).lazy.compactMap({ tracking.entry(for: $0.id) }).first ?? lists.manga.first(where: { ReadingCopies.written($0.title) == named }) { lists.hide(a) }
    }

    @MainActor
    static func current(_ side: ReadingSide? = nil) -> [ReadingItem] {
        let lists = AniListLibrary.shared, progress = MangaStore.shared.progress
        let mine = side.map { s in let fits = Comics.shared.sorter(s); return progress.filter { fits($0.summary) } } ?? progress
        return merge(mine, side != .comics && lists.isActive && AniListStore.shared.showOnHome ? lists.continueReading : [])
    }
}

struct ContinueReadingRail: View {
    /// Off where something above the shelf already names it.
    var showsTitle = true
    /// Only manga or only comics; both without it.
    var side: ReadingSide?
    @Environment(AppRouter.self) private var router
    @Environment(\.homeRowName) private var rowName
    @Environment(\.posterWidth) private var posterWidth
    @State private var editing: AniListEntry?

    var body: some View {
        let items = Array(ReadingItem.current(side).prefix(MangaStore.continueLimit))
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: Studio.wins(.homeRows) ? Studio.headerGap : 10) {
                if showsTitle {
                    SectionHeader(title: rowName ?? HomeRailsStore.shared.title(.reading))
                }
                ScrollView(.horizontal, showsIndicators: false) {
                    Group {
                        // A lazy row can measure as nothing while Home is still filling up, and then stays empty.
                        // There are never many of these, so they are all laid out.
                        HStack(alignment: .top, spacing: Spacing.rail) { cards(items) }
                    }
                    .padding(.horizontal, Spacing.page)
                }
                .scrollClipDisabled()
            }
            .sheet(item: $editing) { AniListEditor(entry: $0) }
        }
    }

    private func cards(_ items: [ReadingItem]) -> some View {
        ForEach(items) { item in
            switch item {
            case .local(let e, let also): local(e, also: also)
            case .anilist(let e):
                AniListLink(entry: e) { AniListCard(entry: e, width: posterWidth, caption: "Chapter \(e.nextNumber)") }
                    .contextMenu {
                        AniListMenu(entry: e) { editing = e }
                        Button(role: .destructive) { AniListLibrary.shared.hide(e) } label: {
                            Label("Remove from Continue Reading", systemImage: "xmark")
                        }
                    }
            }
        }
    }

    private func caption(_ e: MangaProgressEntry) -> String {
        let pages = max(e.totalPages, e.page)
        if Studio.wins(.homeRows) { return e.completed == true ? "\(e.chapterLabel), read" : "\(e.chapterLabel), page \(e.page) of \(pages)" }
        return e.completed == true ? "\(e.chapterLabel) · read" : "\(e.chapterLabel) · p. \(e.page)/\(pages)"
    }

    private func local(_ e: MangaProgressEntry, also: [MangaProgressEntry]) -> some View {
        let card = MangaCard(manga: e.summary, width: posterWidth,
                             caption: caption(e),
                             fraction: e.fraction)
        return Group {
            if TVMangaLink.needsSource(e.id) {
                NavigationLink(value: e.summary) { card }
            } else {
                Button {
                    Haptics.tap()
                    router.reading = MangaReaderRequest(manga: e.summary, chapterId: nil)
                } label: { card }
            }
        }
        .buttonStyle(.pressScale)
        .contextMenu {
            NavigationLink(value: e.summary) { Label("Open title", systemImage: "book") }
            Button(role: .destructive) { ReadingItem.takeOff(e, also: also) } label: { Label("Remove from Continue Reading", systemImage: "xmark") }
        }
    }
}
