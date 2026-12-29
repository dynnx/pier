import SwiftUI

/// The two Home rows that setup fills: "Because you loved these" from the titles picked on the wall, and
/// "Watch and learn" (films in other languages) while Subling is on. Never on a kid's profile.
struct HomeSetupRails: View {
    @State private var picks: [MetaItem] = []

    var body: some View {
        if !ProfileStore.shared.active.isKid {
            Group {
                if !picks.isEmpty { PosterRail(title: String(localized: "Because you loved these"), metas: picks) }
                if AppSettings.shared.sublingEnabled { WatchAndLearnRail() }
            }
            .task(id: PierSetup.loved) { picks = await Self.recommendations(for: PierSetup.loved) }
        }
    }

    /// TMDB's picks for each loved title, taken in turn so no one title fills the row, each shown once, and never
    /// one of the loved titles themselves.
    @MainActor
    static func recommendations(for loved: [String]) async -> [MetaItem] {
        let key = TMDB.key
        guard !key.isEmpty, !loved.isEmpty else { return [] }
        var lists: [[MetaItem]] = []
        var lovedIDs: Set<String> = []
        for imdb in loved {
            let series = PierSetup.wallType(imdb) == "series"
            guard let id = await TMDB.tmdbId(imdb: imdb, series: series, key: key) else { continue }
            lovedIDs.insert("tmdb:\(id)")
            let json = try? await TMDB.get("/\(series ? "tv" : "movie")/\(id)/recommendations", key: key)
            let results = (json?["results"] as? [[String: Any]]) ?? []
            lists.append(TMDB.allowed(results).compactMap { TMDB.item(from: $0, fallbackType: series ? "tv" : "movie") })
        }
        return PierSetup.merged(lists, id: \.id, leavingOut: lovedIDs)
    }
}

/// Films made in another language, for learning it with Subling: a wide still with the language on it.
struct WatchAndLearnRail: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    private var isLarge: Bool { typeSize.isAccessibilitySize }
    private var films: [PierSetup.Film] {
        let own = String(AppSettings.shared.subtitleLanguage.prefix(2))
        return PierSetup.films(apartFrom: own.isEmpty ? "en" : own)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Studio.wins(.homeRows) ? Studio.headerGap : 10) {
            SectionHeader(title: String(localized: "Watch and learn"))
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: Studio.wins(.homeRows) ? Studio.homeGap : Spacing.rail) {
                    ForEach(films) { film in
                        let meta = MetaItem(id: film.imdb, type: film.type, name: film.title, background: film.still?.absoluteString)
                        NavigationLink(value: meta) {
                            VStack(alignment: .leading, spacing: 8) {
                                SetupStill(film: film, points: 300)
                                    .frame(width: 270, height: 152)
                                    .overlay(alignment: .topLeading) {
                                        Text(PierSetup.name(film.lang))
                                            .font(.studio(11, .semibold)).foregroundStyle(.white)
                                            .padding(.horizontal, 7).padding(.vertical, 4)
                                            .background(.black.opacity(0.6), in: RoundedRectangle(cornerRadius: 5, style: .continuous))
                                            .padding(8)
                                    }
                                    .clipShape(RoundedRectangle(cornerRadius: Studio.wins(.homeRows) ? 10 : Radius.Classic.md, style: .continuous))
                                StudioRoom(most: [.init(size: 14, weight: .medium, count: 2)]) {
                                    Text(film.title).font(.studio(14, .medium)).foregroundStyle(Color.ink).lineLimit(isLarge ? 2 : 1).multilineTextAlignment(.leading)
                                }
                                    .frame(width: 270, alignment: .leading)
                            }
                        }
                        .buttonStyle(.pressScale)
                        .accessibilityLabel(Text("\(film.title), in \(PierSetup.name(film.lang))"))
                    }
                }
                .padding(.horizontal, Spacing.page)
                .scrollTargetLayout()
            }
            .scrollTargetBehavior(.viewAligned)
            .scrollClipDisabled()
        }
    }
}
