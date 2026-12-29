import SwiftUI

// Home's top in the Studio look: what is featured. What you are in the middle of has its own row right under it.

extension StudioHeroItem {
    /// What the person is in the middle of.
    @MainActor
    static func resume(_ item: ContinueItem) -> StudioHeroItem? {
        switch item {
        case .library(let e):
            guard let p = e.progress else { return nil }
            let place = p.season.flatMap { s in p.episode.map { "Season \(s), Episode \($0)" } }
            return StudioHeroItem(id: item.id, eyebrow: p.upNext ? "Up next" : "Continue watching", eyebrowDetail: place, title: e.name,
                                  logo: e.meta.heroLogoURL, backdrop: BannerArt.wide(e.meta), poster: e.poster.flatMap(URL.init(string:)), line: p.episodeTitle == e.name ? nil : p.shownEpisodeTitle,
                                  fraction: p.upNext ? nil : p.fraction, meta: e.meta, videoId: p.videoId)
        case .anilist(let e):
            return StudioHeroItem(id: item.id, eyebrow: "Up next", eyebrowDetail: "AniList", title: e.title,
                                  backdrop: BannerArt.wide(e.meta), poster: e.cover.flatMap(URL.init(string:)), line: e.nextLabel, meta: e.meta, videoId: e.nextVideoId)
        }
    }

    /// A title from a catalog.
    static func featured(_ meta: MetaItem, eyebrow: String = "Featured", detail: String? = nil) -> StudioHeroItem {
        let line = ([meta.year, MediaTypes.singular(meta.type)].compactMap { $0 } + (meta.genres ?? []).prefix(2)).joined(separator: ", ")
        return StudioHeroItem(id: "f:" + meta.id, eyebrow: eyebrow, eyebrowDetail: detail, title: meta.name, logo: meta.heroLogoURL,
                              backdrop: BannerArt.wide(meta), poster: meta.posterURL, line: line, meta: meta)
    }
}

/// Pictures sharp enough for the banner across the whole phone.
enum BannerArt {
    /// A wide picture, never the poster pretending to be one: that is far too small here and turned soft (BUG 993).
    static func wide(_ meta: MetaItem) -> URL? {
        if let own = meta.background, own != meta.poster, !isStrip(own), let url = URL(string: own) { return large(url) }
        return meta.imdb.flatMap { URL(string: "https://images.metahub.space/background/large/\($0)/img") }
    }
    /// AniList's banners are 400 points high at most: far less than this place.
    private static func isStrip(_ url: String) -> Bool { url.contains("anilist") && url.contains("/banner/") }
    /// The same picture in the size for a banner.
    static func large(_ url: URL) -> URL? {
        URL(string: url.absoluteString.replacingOccurrences(of: #"(images\.metahub\.space/background/)(small|medium)/"#, with: "$1large/", options: .regularExpression))
    }
    /// Titles saved from a list often have no wide picture of their own: the one their page shows.
    @MainActor static func find(_ meta: MetaItem) async -> URL? {
        let own = meta.background.flatMap { isStrip($0) ? URL(string: $0) : nil }
        return await AddonStore.shared.meta(type: meta.type, id: meta.id).flatMap(wide) ?? own
    }
}

extension LibraryEntry {
    /// Wide artwork for this title.
    var backdropURL: URL? {
        if let b = background, let u = URL(string: b) { return u }
        if id.hasPrefix("tt") { return URL(string: "https://images.metahub.space/background/medium/\(id)/img") }
        return poster.flatMap(URL.init(string:))
    }
}

extension LibraryEntry {
    /// A still of the episode being watched, when the title has an IMDb number.
    var episodeStillURL: URL? {
        guard id.hasPrefix("tt"), let s = progress?.season, let e = progress?.episode else { return nil }
        return URL(string: "https://episodes.metahub.space/\(id)/\(s)/\(e)/w780.jpg")
    }
}

extension WatchProgress {
    /// "S02E03"
    var studioTag: String? { season.flatMap { s in episode.map { String(format: "S%02dE%02d", s, $0) } } }
    /// "24 min left", "1 hr 5 min left"
    var studioLeft: String? {
        guard !upNext, duration > 0 else { return nil }
        let mins = max(Int((remaining / 60).rounded()), 1)
        return mins >= 60 ? "\(mins / 60) hr \(mins % 60) min left" : "\(mins) min left"
    }
}

struct StudioHomeHero: View {
    let featured: [MetaItem]
    let filter: HomeFilter
    let topInset: CGFloat
    /// Whether what is being watched comes first. Only for a Home made of tiles, which may have no Continue watching row.
    var resumes: Bool? = nil
    var height: CGFloat = 388

    /// A little lower on a smaller iPhone, so the first row under it ends above the tab bar.
    static func height(on screen: CGFloat) -> CGFloat { min(388, max(318, (screen * 0.415).rounded())) }

    var body: some View {
        let resume = resumes == true
            ? ContinueItem.current().prefix(3).compactMap(StudioHeroItem.resume).filter { $0.backdrop != nil || $0.poster != nil } : []
        // The first cards of the row right under the banner aren't shown twice.
        let below = resumes == nil && filter == .all && AppSettings.shared.showContinueWatching ? ContinueItem.current().prefix(3).map(\.meta.id) : []
        let seen = Set(resume.map(\.meta.id) + below)
        let fresh = featured.filter { !seen.contains($0.id) }
        let items = resume + (fresh.isEmpty && resume.isEmpty ? featured : fresh).prefix(resume.isEmpty ? 6 : 4).map { StudioHeroItem.featured($0) }
        StudioHero(items: items, topInset: topInset, compactHeight: height) {
            EmptyView()
        } actions: { item in
            StudioHomeActions(item: item)
        }
    }
}

struct StudioHomeFilters: View {
    @Binding var filter: HomeFilter
    let filters: [HomeFilter]

    var body: some View {
        StudioSegments(options: filters.map { ($0, $0.title) }, selection: $filter)
            .padding(.horizontal, Spacing.page)
    }
}

private struct StudioHomeActions: View {
    let item: StudioHeroItem
    @Environment(AppRouter.self) private var router

    var body: some View {
        let library = LibraryStore.shared, own = library.held(item.meta).id
        let isResume = item.id.hasPrefix("l:") || item.id.hasPrefix("a:")
        HStack(spacing: 2) {
            StudioSplitButton(title: item.fraction == nil ? "Play" : "Resume", height: 36) {
                // On the stack's own path: a page opened by a flag is made anew, and would play again, when it pushes another.
                router.homePath.append(ResumeRoute(meta: item.meta, videoId: item.videoId))
            } menu: {
                NavigationLink(value: ResumeRoute(meta: item.meta, videoId: item.videoId)) { Label(item.fraction == nil ? "Play" : "Resume", systemImage: "play") }
                NavigationLink(value: item.meta) { Label("Details", systemImage: "info.circle") }
                Button { library.toggleWatchlist(item.meta); Haptics.success() } label: {
                    Label(library.isInWatchlist(own) ? "Remove from Watchlist" : "Add to Watchlist",
                          systemImage: library.isInWatchlist(own) ? "bookmark.slash" : "bookmark")
                }
                if isResume, item.id.hasPrefix("l:") {
                    Button(role: .destructive) { withAnimation(.studioBase) { library.hideFromContinue(item.meta.id) } } label: {
                        Label("Remove from Continue watching", systemImage: "xmark.circle")
                    }
                }
            }
            .padding(.trailing, 6)
            StudioIconButton(symbol: library.isInWatchlist(own) ? "checkmark" : "plus",
                             label: library.isInWatchlist(own) ? "Remove from Watchlist" : "Add to Watchlist", size: 36) {
                library.toggleWatchlist(item.meta); Haptics.success()
            }
            NavigationLink(value: item.meta) { StudioIcon(symbol: "info.circle", size: 36) }
                .buttonStyle(.pressScale).accessibilityLabel("Details")
        }
    }
}

/// The hero loading: the pills stay, the words are blocks.
struct StudioHeroSkeleton: View {
    var height: CGFloat = 388

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Spacer()
            Skeleton(radius: 4).frame(width: 130, height: 12)
            Skeleton(radius: 6).frame(width: 220, height: 34)
            Skeleton(radius: 4).frame(width: 170, height: 12)
            HStack(spacing: 10) {
                Skeleton(radius: 18).frame(width: 122, height: 36)
                Skeleton(radius: 18).frame(width: 36, height: 36)
            }
            .padding(.top, 4)
        }
        .padding(.horizontal, Spacing.page)
        .frame(height: height)
    }
}
