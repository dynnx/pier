import SwiftUI

// MARK: - Poster card

/// Poster with title fallback, rating chip, watched/progress state. Width drives everything.
struct PosterCard: View {
    @Environment(\.isClassicPage) private var isClassicPage
    private var studio: Bool { Studio.on && !isClassicPage }
    let meta: MetaItem
    var width: CGFloat = 118
    var showTitle: Bool = false
    private var isNamed: Bool { showTitle && !AppSettings.shared.hidePosterTitles }

    private var aspect: CGFloat { meta.isLandscapePoster ? 16.0 / 9.0 : (meta.isSquarePoster ? 1 : 2.0 / 3.0) }
    private var imageWidth: CGFloat { meta.isLandscapePoster ? width * 1.7 : width }

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            PosterImage(meta: meta)
                .frame(width: imageWidth, height: imageWidth / aspect)
            if isNamed, studio {
                StudioCardText(title: meta.name, detail: meta.studioLine).frame(width: imageWidth)
            } else if isNamed {
                VStack(alignment: .leading, spacing: 1) {
                    Text(meta.name)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Color.ink)
                        .lineLimit(1)
                    if let y = meta.year {
                        Text(y).font(.system(size: 12)).foregroundStyle(Color.inkSubtle).lineLimit(1)
                    }
                }
                .frame(width: imageWidth, alignment: .leading)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(meta.name + (meta.year.map { ", \($0)" } ?? ""))
        .accessibilityValue(LibraryStore.shared.spokenState(LibraryStore.shared.held(meta).id))
        .accessibilityAddTraits(.isButton)
    }
}

/// The artwork itself, flexible size (fills the frame it is given).
struct PosterImage: View {
    @Environment(\.isClassicPage) private var isClassicPage
    private var studio: Bool { Studio.on && !isClassicPage }
    let meta: MetaItem
    var radius: CGFloat? = nil
    /// Hide the watchlist bookmark where every poster would carry it (the Watchlist itself).
    var showBookmark: Bool = true
    /// Studio's Home leaves the score off unless someone asks for scores.
    var showRating: Bool = true
    /// The title stands beside the poster too, so it may be left off a picture that is missing.
    var isNamedBeside = false
    @Environment(\.showsScores) private var showsScores

    var body: some View {
        let settings = AppSettings.shared
        let radius = radius ?? (studio ? Radius.art : Radius.Classic.art)
        let entry = LibraryStore.shared.entry(LibraryStore.shared.held(meta).id)
        // With an RPDB key the poster comes with ratings drawn on; the normal poster is the fallback.
        let ratingPoster = RPDB.posterURL(for: meta)
        RemoteImage(url: ratingPoster ?? meta.posterURL, maxPoints: 260, fallback: ratingPoster == nil ? nil : meta.posterURL) {
            ZStack {
                LinearGradient(colors: studio ? [.elevated, .elevated] : [.elevated, .surface], startPoint: .top, endPoint: .bottom)
                WholeWords(meta.name, points: Font.displayPoints(14), hidesWhenTooLong: isNamedBeside) { .displayExactly($0) }
                    .foregroundStyle(Color.inkMuted)
                    .multilineTextAlignment(.center)
                    .lineLimit(4)
                    .padding(10)
            }
        }
        .filling()
        .clipped()
        .overlay(alignment: .topTrailing) {
            if showRating, showsScores, settings.showRatingsOnPosters, ratingPoster == nil, let r = meta.ratingValue {
                RatingChip(rating: r).padding(6)
            }
        }
        .overlay(alignment: .topLeading) {
            if showBookmark, entry?.inWatchlist == true {
                Image(systemName: "bookmark.fill")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(studio ? .white : Color.onAccent)
                    .padding(studio ? 6 : 5)
                    .background(studio ? Studio.onArt : Color.accent, in: Circle())
                    .padding(6)
            }
        }
        .overlay(alignment: .bottom) {
            if let p = entry?.progress, !p.upNext, p.fraction > 0.02 {
                ProgressBar(fraction: p.fraction).padding(.horizontal, 8).padding(.bottom, 8)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(studio ? .clear : Color.hairline, lineWidth: 1))
        .contentShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
    }
}

struct RatingChip: View {
    let rating: Double
    var body: some View {
        HStack(spacing: 2) {
            Image(systemName: "star.fill").font(.system(size: 8, weight: .bold))
            Text(String(format: "%.1f", rating)).font(.system(size: 10.5, weight: .bold)).monospacedDigit()
        }
        .foregroundStyle(Color.ink)
        .padding(.horizontal, 6).padding(.vertical, 3.5)
        .background(.black.opacity(0.62), in: Capsule())
        .onPicture()
        .accessibilityLabel("Rated \(String(format: "%.1f", rating))")
    }
}

struct ProgressBar: View {
    let fraction: Double
    var height: CGFloat = 3.5
    var track: Color = .white.opacity(0.28)
    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(track)
                Capsule().fill(Color.accent).frame(width: max(height, geo.size.width * fraction))
            }
        }
        .frame(height: height)
        .accessibilityHidden(true)
    }
}

extension MetaItem {
    /// "2026, Show": the grey line under a Studio poster.
    var studioKind: String { MediaTypes.singular(type) }
    var studioLine: String { [year, MediaTypes.singular(type)].compactMap { $0 }.joined(separator: ", ") }
    /// The score to write under a poster: none when scores are off, or already drawn on the poster itself.
    @MainActor var studioScore: String? {
        guard AppSettings.shared.showRatingsOnPosters, RPDB.posterURL(for: self) == nil else { return nil }
        return ratingValue.map { String(format: "%.1f", $0) }
    }
    /// "2024 · ★ 7.4", for a grid that holds one kind of title and so needn't name it.
    @MainActor var studioScoreLine: String {
        let parts = [year, studioScore.map { "★ " + $0 }].compactMap { $0 }
        return parts.isEmpty ? studioKind : parts.joined(separator: " · ")
    }
}

// MARK: - Rails

struct SectionHeader<Destination: Hashable>: View {
    @Environment(\.isClassicPage) private var isClassicPage
    private var studio: Bool { Studio.on && !isClassicPage }
    let title: String
    var subtitle: String? = nil
    var destination: Destination?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if studio {
            StudioSectionTitle(title: title, caption: subtitle) {
                if let destination {
                    NavigationLink(value: destination) { StudioSeeAll() }.buttonStyle(StudioDimStyle()).accessibilityLabel("See all \(title)")
                }
            }
        } else { classic }
    }

    private var classic: some View {
        let large = typeSize.isAccessibilitySize
        return HeadingRow(gap: 12) {
            VStack(alignment: .leading, spacing: 2) {
                if large {
                    WholeWords(title, points: Font.displayPoints(21)) { .displayExactly($0, weight: .medium) }.foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true)
                    if let subtitle {
                        WholeWords(subtitle, points: Font.displayPoints(13)) { .system(size: $0) }.foregroundStyle(Color.inkSubtle).fixedSize(horizontal: false, vertical: true)
                    }
                } else {
                    Text(title)
                        .font(.display(21, weight: .medium))
                        .foregroundStyle(Color.ink)
                        .lineLimit(1).minimumScaleFactor(0.75)
                    if let subtitle {
                        Text(subtitle).font(.system(size: 13)).foregroundStyle(Color.inkSubtle).lineLimit(1)
                    }
                }
            }
        } trailing: {
            if let destination {
                NavigationLink(value: destination) {
                    HStack(spacing: 3) {
                        Text("See all")
                        Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold))
                    }
                    .font(large ? .growing(14, .medium) : .system(size: 14, weight: .medium))
                    .foregroundStyle(Color.inkMuted)
                    .frame(minHeight: large ? 16 : 44)   // under the heading the row adds the rest
                    .contentShape(Rectangle())
                }
                .accessibilityLabel("See all \(title)")
            }
        }
        .padding(.horizontal, Spacing.page)
        .accessibilityAddTraits(.isHeader)
    }
}

extension SectionHeader where Destination == Never {
    init(title: String, subtitle: String? = nil) {
        self.title = title; self.subtitle = subtitle; self.destination = nil
    }
}

/// Horizontal rail of posters. Tapping navigates with `NavigationLink(value: MetaItem)`.
struct PosterRail<Destination: Hashable>: View {
    @Environment(\.isClassicPage) private var isClassicPage
    private var studio: Bool { Studio.on && !isClassicPage }
    let title: String
    let metas: [MetaItem]
    var destination: Destination?
    var cardWidth: CGFloat = 118
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: studio ? Studio.headerGap : 10) {
            SectionHeader(title: title, destination: destination)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: Spacing.rail) {
                    ForEach(metas) { meta in
                        NavigationLink(value: meta) { PosterCard(meta: meta, width: studio && typeSize.isAccessibilitySize ? max(cardWidth, Studio.largePoster) : cardWidth, showTitle: true) }
                            .buttonStyle(.pressScale)
                            .metaContextMenu(meta)
                    }
                }
                .environment(\.studioCardRoom, .titleAndDetail)
                .padding(.horizontal, Spacing.page)
                .scrollTargetLayout()
            }
            .scrollTargetBehavior(.viewAligned)
            .scrollClipDisabled()
        }
    }
}

extension PosterRail where Destination == Never {
    init(title: String, metas: [MetaItem], cardWidth: CGFloat = 118) {
        self.title = title; self.metas = metas; self.destination = nil; self.cardWidth = cardWidth
    }
}

/// "Top 10" rail with big outlined rank numerals behind each poster.
struct RankRail: View {
    @Environment(\.isClassicPage) private var isClassicPage
    private var studio: Bool { Studio.on && !isClassicPage }
    let title: String
    let metas: [MetaItem]

    var body: some View {
        VStack(alignment: .leading, spacing: studio ? Studio.headerGap : 10) {
            SectionHeader(title: title)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .bottom, spacing: 4) {
                    ForEach(Array(metas.prefix(10).enumerated()), id: \.element.id) { index, meta in
                        NavigationLink(value: meta) {
                            HStack(alignment: .bottom, spacing: -8) {
                                Text("\(index + 1)")
                                    .font(.rank(92))
                                    .foregroundStyle(
                                        LinearGradient(colors: studio ? [Color.ink.opacity(0.26), Color.ink.opacity(0.26)] : [Color.ink.opacity(0.9), Color.ink.opacity(0.25)],
                                                       startPoint: .top, endPoint: .bottom))
                                    .frame(minWidth: index == 9 ? 84 : 54, alignment: .trailing)
                                    .offset(y: 14)
                                    .accessibilityHidden(true)
                                PosterCard(meta: meta, width: 112)
                            }
                        }
                        .buttonStyle(.pressScale)
                        .metaContextMenu(meta)
                        .accessibilityLabel("Number \(index + 1), \(meta.name)")
                    }
                }
                .padding(.horizontal, Spacing.page)
            }
            .scrollClipDisabled()
        }
    }
}

// MARK: - Context menu shared by every poster

struct MetaContextMenu: ViewModifier {
    let meta: MetaItem
    func body(content: Content) -> some View {
        let library = LibraryStore.shared, own = library.held(meta).id
        content.contextMenu {
            Button {
                library.toggleWatchlist(meta)
                Haptics.success()
            } label: {
                Label(library.isInWatchlist(own) ? "Remove from Watchlist" : "Add to Watchlist",
                      systemImage: library.isInWatchlist(own) ? "bookmark.slash" : "bookmark")
            }
            if meta.isMovie {
                let watched = library.isWatched(metaId: own, videoId: own)
                Button {
                    if watched { SimklFilmQuestion.untick(meta, [meta.id]) } else { library.setWatched(true, meta: meta, videoIds: [meta.id]) }
                } label: {
                    Label(watched ? "Mark as Unwatched" : "Mark as Watched", systemImage: watched ? "eye.slash" : "eye")
                }
            }
            if let imdb = meta.imdb, let url = URL(string: "https://www.imdb.com/title/\(imdb)/") {
                ShareLink(item: url) { Label("Share", systemImage: "square.and.arrow.up") }
            }
        }
    }
}

extension View {
    func metaContextMenu(_ meta: MetaItem) -> some View { modifier(MetaContextMenu(meta: meta)) }
}

// MARK: - Small pieces

/// Selectable capsule chip used for filters.
struct Chip: View {
    @Environment(\.isClassicPage) private var isClassicPage
    private var studio: Bool { Studio.on && !isClassicPage }
    let title: String
    var systemImage: String? = nil
    var isSelected: Bool
    var action: () -> Void

    var body: some View {
        Button {
            Haptics.select()
            action()
        } label: {
            HStack(spacing: 6) {
                if let systemImage { Image(systemName: systemImage).font(.system(size: 13, weight: .semibold)) }
                Text(title).font(.studio(studio ? 14 : 14.5, studio ? .medium : .semibold)).lineLimit(1)
            }
            .foregroundStyle(isSelected ? Color.canvasBase : Color.ink)
            .padding(.horizontal, studio ? 14 : 15)
            .frame(minHeight: studio ? 34 : 36)
            .background(isSelected ? AnyShapeStyle(Color.ink) : AnyShapeStyle(Color.elevated), in: Capsule())
            .overlay(Capsule().strokeBorder(isSelected || studio ? Color.clear : Color.edgeSoft, lineWidth: 1))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressScale)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

/// Tiny uppercase tag such as "4K" or "HDR".
struct Badge: View {
    @Environment(\.isClassicPage) private var isClassicPage
    private var studio: Bool { Studio.on && !isClassicPage }
    let text: String
    var tint: Color = .inkMuted
    var filled: Bool = false
    var body: some View {
        Text(text)
            .font(.system(size: studio ? 11 : 10.5, weight: studio ? .medium : .bold))
            .tracking(studio ? 0 : 0.3)
            .foregroundStyle(filled ? Color.onAccent : tint)
            .padding(.horizontal, 6).padding(.vertical, 3)
            .background(filled ? AnyShapeStyle(tint) : AnyShapeStyle(tint.opacity(0.14)),
                        in: RoundedRectangle(cornerRadius: 5, style: .continuous))
    }
}

/// One line at the usual sizes. At the accessibility sizes as many as the words need.
struct OneLine: ViewModifier {
    @Environment(\.dynamicTypeSize) private var typeSize
    func body(content: Content) -> some View { content.lineLimit(typeSize.isAccessibilitySize ? nil : 1) }
}

/// Full-page empty / error state with an optional action.
struct EmptyStateView: View {
    @Environment(\.isClassicPage) private var isClassicPage
    private var studio: Bool { Studio.on && !isClassicPage }
    var symbol: String
    var title: String
    var message: String
    var actionTitle: String? = nil
    var action: (() -> Void)? = nil

    var body: some View {
        if studio {
            if symbol.contains("exclamationmark") {
                StudioError(title: title, message: message, actionTitle: actionTitle ?? "Try again", retry: action)
            } else {
                StudioEmpty(title: title, message: message, actionTitle: actionTitle, action: action)
            }
        } else { classic }
    }

    private var classic: some View {
        VStack(spacing: 14) {
            Image(systemName: symbol)
                .font(.system(size: 34, weight: .regular))
                .foregroundStyle(Color.accent)
                .frame(width: 76, height: 76)
                .background(Color.accentSoft, in: Circle())
                .accessibilityHidden(true)
            Text(title)
                .font(.display(22, weight: .medium))
                .foregroundStyle(Color.ink)
                .multilineTextAlignment(.center)
            Text(message)
                .font(.growing(15))
                .foregroundStyle(Color.inkMuted)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            if let actionTitle, let action {
                Button(actionTitle, action: action)
                    .buttonStyle(PrimaryPillStyle())
                    .padding(.top, 6)
            }
        }
        .padding(.horizontal, 36)
        .frame(maxWidth: 460)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// Shimmering placeholder block.
struct Skeleton: View {
    var radius: CGFloat? = nil
    @Environment(\.isClassicPage) private var isClassicPage
    @State private var phase: CGFloat = -1
    @ReducedMotion private var reduceMotion

    var body: some View {
        let radius = radius ?? (isClassicPage ? Radius.Classic.art : Radius.art)
        RoundedRectangle(cornerRadius: radius, style: .continuous)
            .fill(Color.surface)
            .overlay {
                if !reduceMotion {
                    GeometryReader { geo in
                        LinearGradient(colors: [.clear, Color.ink.opacity(0.07), .clear], startPoint: .leading, endPoint: .trailing)
                            .frame(width: geo.size.width * 0.6)
                            .offset(x: phase * geo.size.width * 1.4)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
                }
            }
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.linear(duration: 1.3).repeatForever(autoreverses: false)) { phase = 1 }
            }
            .accessibilityHidden(true)
    }
}

struct RailSkeleton: View {
    @Environment(\.isClassicPage) private var isClassicPage
    private var studio: Bool { Studio.on && !isClassicPage }
    var body: some View {
        VStack(alignment: .leading, spacing: studio ? Studio.headerGap : 10) {
            Skeleton(radius: 6).frame(width: 150, height: 20).padding(.horizontal, Spacing.page)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.rail) {
                    ForEach(0..<5, id: \.self) { _ in
                        VStack(alignment: .leading, spacing: 8) {
                            Skeleton().frame(width: 118, height: 177)
                            if studio {
                                Skeleton(radius: 4).frame(width: 84, height: 11)
                                Skeleton(radius: 4).frame(width: 52, height: 10)
                            }
                        }
                    }
                }
                .padding(.horizontal, Spacing.page)
            }
            .scrollDisabled(true)
        }
    }
}

// MARK: - Paged poster grid ("See all", Discover results)

/// Route for a full catalog grid.
struct CatalogRoute: Hashable {
    var ref: CatalogRef
    var genre: String? = nil
    var title: String? = nil
}

/// Adaptive poster grid with infinite scroll. `loader(skip)` returns the next page (empty = end).
struct MetaGrid<Middle: View>: View {
    @Environment(\.isClassicPage) private var isClassicPage
    private var studio: Bool { Studio.on && !isClassicPage }
    let reloadKey: String
    let loader: (Int) async throws -> [MetaItem]
    /// Something across the whole width after the first two rows of posters.
    let middle: Middle?

    /// `pages`: from a page that asks for the list again itself. It uses `gridKey(reloadKey)`.
    init(reloadKey: String, pages: GridPages<MetaItem>? = nil, loader: @escaping (Int) async throws -> [MetaItem], @ViewBuilder middle: () -> Middle) {
        self.init(reloadKey, pages, loader, middle())
    }
    fileprivate init(_ reloadKey: String, _ pages: GridPages<MetaItem>?, _ loader: @escaping (Int) async throws -> [MetaItem], _ middle: Middle?) {
        self.reloadKey = gridKey(reloadKey); self.loader = loader; self.middle = middle
        _pages = State(initialValue: pages ?? GridPages())
    }

    @State private var pages: GridPages<MetaItem>
    @State private var perRow = 3

    private var items: [MetaItem] { pages.items }
    private let columns = [GridItem(.adaptive(minimum: 104, maximum: 170), spacing: 12, alignment: .top)]
    private var lead: Int { perRow * 2 }

    var body: some View {
        content
            // As many as the adaptive columns fit, so the first part always ends with a full row.
            .onGeometryChange(for: Int.self) { max(1, Int(($0.size.width - Spacing.page * 2 + 12) / 116)) } action: { perRow = $0 }
            .task(id: reloadKey) { await pages.start(reloadKey, loader) }
    }

    private var content: some View {
        VStack(spacing: 0) {
            if items.isEmpty && pages.isLoading {
                skeletons(middle == nil ? 12 : lead)
                if let middle { middle; skeletons(lead) }
            } else if items.isEmpty, let error = pages.error {
                EmptyStateView(symbol: "wifi.exclamationmark", title: "Couldn't load this catalog", message: error,
                               actionTitle: "Try again") { Task { await pages.reload(reloadKey, loader) } }
                    .frame(minHeight: 360)
            } else if items.isEmpty && pages.loadedKey != nil {
                EmptyStateView(symbol: "square.stack", title: "Nothing here", message: "This catalog didn't return any titles for the current filters.")
                    .frame(minHeight: 360)
            } else {
                if let middle {
                    posters(items.prefix(lead))
                    middle
                    if items.count > lead { posters(items.dropFirst(lead)) }
                } else {
                    posters(items[...])
                }
                if pages.isLoading { ProgressView().tint(.inkMuted).padding(.vertical, 20).frame(maxWidth: .infinity) }
            }
            // Still there when the catalog has nothing to show.
            if items.isEmpty, !pages.isLoading, pages.loadedKey != nil, let middle { middle }
        }
        .frame(maxWidth: .infinity)
    }

    private func skeletons(_ count: Int) -> some View {
        LazyVGrid(columns: columns, spacing: studio ? 22 : 16) {
            ForEach(0..<count, id: \.self) { _ in Skeleton().aspectRatio(2.0 / 3.0, contentMode: .fit) }
        }
        .padding(.horizontal, Spacing.page)
    }

    private func posters(_ metas: ArraySlice<MetaItem>) -> some View {
        LazyVGrid(columns: columns, spacing: studio ? 22 : 16) {
            ForEach(metas) { meta in
                NavigationLink(value: meta) { poster(meta) }
                    .buttonStyle(.pressScale)
                    .metaContextMenu(meta)
                    .onAppear { if meta.id == items.last?.id { Task { await pages.more(loader) } } }
            }
        }
        .padding(.horizontal, Spacing.page)
    }

    @ViewBuilder private func poster(_ meta: MetaItem) -> some View {
        if studio {
            VStack(alignment: .leading, spacing: 8) {
                // The score is in the line under it, so nothing covers the picture.
                PosterImage(meta: meta, showRating: false).aspectRatio(2.0 / 3.0, contentMode: .fit)
                if !AppSettings.shared.hidePosterTitles { StudioCardText(title: meta.name, detail: meta.studioScoreLine, titleLines: 2) }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel([meta.name, meta.year, meta.studioScore.map { "Rated " + $0 }].compactMap { $0 }.joined(separator: ", "))
            .accessibilityValue(LibraryStore.shared.spokenState(LibraryStore.shared.held(meta).id))
            .accessibilityAddTraits(.isButton)
        } else {
            VStack(alignment: .leading, spacing: 6) {
                PosterImage(meta: meta).aspectRatio(2.0 / 3.0, contentMode: .fit)
                if !AppSettings.shared.hidePosterTitles {
                    Text(meta.name)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(Color.inkMuted)
                        .lineLimit(1)
                }
            }
        }
    }
}

/// Full-screen grid for one catalog, with a genre menu when the catalog offers genres.
struct CatalogGridView: View {
    let route: CatalogRoute
    @State private var genre: String?

    init(route: CatalogRoute) {
        self.route = route
        _genre = State(initialValue: route.genre)
    }

    var body: some View {
        let ref = route.ref
        ScrollView {
            MetaGrid(reloadKey: ref.id + (genre ?? "")) { skip in
                try await AddonStore.shared.catalog(ref, genre: genre, skip: skip)
            }
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .harborBackground()
        .navigationTitle(route.title ?? ref.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if !ref.catalog.genreOptions.isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Picker("Genre", selection: $genre) {
                            if !ref.catalog.requiresGenre { Text("All genres").tag(String?.none) }
                            ForEach(ref.catalog.genreOptions, id: \.self) { g in Text(g).tag(String?.some(g)) }
                        }
                    } label: {
                        Label(genre ?? "Genre", systemImage: "line.3.horizontal.decrease")
                    }
                }
            }
        }
    }
}

extension MetaGrid where Middle == EmptyView {
    init(reloadKey: String, pages: GridPages<MetaItem>? = nil, loader: @escaping (Int) async throws -> [MetaItem]) {
        self.init(reloadKey, pages, loader, nil)
    }
}
