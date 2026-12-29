import SwiftUI

/// The two Home rows that setup fills: "Because you loved these" from the titles picked on the wall, and
/// "Watch and learn" (films in other languages) while Subling is on. Never on a kid's profile.
struct HomeSetupRails: View {
    @State private var picks: [MediaItem] = []

    var body: some View {
        if !AppSettings.shared.activeProfile.isKid {
            Group {
                if !picks.isEmpty {
                    HomeRail(section: HomeRailSection(id: "setup.loved", title: String(localized: "Because you loved these"), ranked: false), items: picks)
                }
                if AppSettings.shared[.sublingAvailable] { WatchAndLearnRow() }
            }
            .task(id: PierSetup.loved) { picks = await Self.recommendations(for: PierSetup.loved) }
        }
    }

    /// TMDB's picks for each loved title, taken in turn so no one title fills the row, each shown once, and never
    /// one of the loved titles themselves.
    static func recommendations(for loved: [String]) async -> [MediaItem] {
        guard !loved.isEmpty, AppSettings.shared[.tmdbKey].nilIfEmpty != nil else { return [] }
        var lists: [[MediaItem]] = []
        var left: Set<String> = Set(loved)
        for imdb in loved {
            let found = await IntegrationTMDB.find(imdb: imdb)
            let series = PierSetup.wallType(imdb) == "series"
            guard let id = series ? (found.tv ?? found.movie) : (found.movie ?? found.tv) else { continue }
            let kind: TMDBKind = series && found.tv != nil || found.movie == nil ? .tv : .movie
            left.insert("tmdb:\(id)")
            guard let page = try? await TMDBClient.shared.recommendations(kind: kind, id: id) else { continue }
            lists.append(page.items)
        }
        return PierSetup.merged(lists, id: \.id, leavingOut: left)
    }
}

/// Films made in another language, for learning it with Subling: a wide still with the language on it.
struct WatchAndLearnRow: View {
    @Environment(\.navigate) private var navigate

    private var films: [PierSetup.Film] {
        let own = AppSettings.shared[.sublingNative].prefix(2)
        return PierSetup.films(apartFrom: own.isEmpty ? "en" : String(own))
    }

    var body: some View {
        CardRow(title: String(localized: "Watch and learn"), items: films, id: \.id) { film in
            let item = MediaItem(id: film.imdb, type: film.type == "series" ? .series : .movie, title: film.title,
                                 poster: PierSetup.poster(film.imdb), backdrop: film.still, year: film.year)
            HomeArtCard(item: item, image: film.still, line: PierSetup.name(film.lang), showsLogo: false, label: PierSetup.name(film.lang),
                        spoken: "\(film.title), \(PierSetup.name(film.lang))") {
                navigate(.detail(item))
            } menu: { HomeTitleMenu(item: item) }
        }
    }
}
