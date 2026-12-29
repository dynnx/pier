import Foundation

/// Fills the Home rows for the time of day and for what was finished. A child never gets them.
@MainActor
final class HomeMoments {
    static let shared = HomeMoments()
    var visit = HomeVisit()
    /// What the rows say now.
    private var titles: [String: String] = [:]
    /// What the row of finished things was made from.
    private var finishedFrom = ""
    /// The titles of the main mood row, which the other one leaves out.
    private var main = Set<String>()
    /// The last load of the moods and of what was finished: the next one starts after it, so an older answer never comes last and
    /// the second mood knows what the first one shows.
    private var last: [Bool: Task<[MetaItem], Never>] = [:]

    /// Where the titles come from; the tests put their own here.
    static var titlesFor: (HomeMood, Int) async -> [MetaItem] = listed
    static var isAllSeen: (HomeFinished, LibraryStore) async -> Bool = isSeen
    static var goesWith: (HomeFinished) async -> [MetaItem] = after

    static var isWanted: Bool { !ProfileStore.shared.active.isKid && !KidsGate.isActive }
    func title(_ row: String) -> String { titles[row] ?? HomeMomentRow.usualTitle(row) }

    func load(_ row: String) async -> [MetaItem] {
        let isFinished = row == HomeMomentRow.finished, before = last[isFinished]
        let task = Task { _ = await before?.value; return await fetch(row) }
        last[isFinished] = task
        return await task.value
    }

    private func fetch(_ row: String) async -> [MetaItem] {
        guard Self.isWanted else { return [] }
        let library = LibraryStore.shared
        let (title, metas) = row == HomeMomentRow.finished ? await finished(library) : await mood(row, library)
        // Another profile must not see what the one before finished.
        guard library === LibraryStore.shared, Self.isWanted, metas.count >= HomeMomentRow.fewest(row) else { return [] }
        titles[row] = title
        return metas
    }

    /// The rows that need other titles than they show.
    func outdated() -> [String] {
        guard Self.isWanted else { return [] }
        var rows = visit.came() ? [HomeMomentRow.mood, HomeMomentRow.moreMood] : []
        if finishedFrom != Self.mark(LibraryStore.shared) { rows.append(HomeMomentRow.finished) }
        return rows
    }

    // MARK: The time of day

    private func mood(_ row: String, _ library: LibraryStore) async -> (String, [MetaItem]) {
        let moment = visit.moment, mood = moment.mood(row)
        let found = await Self.titlesFor(mood, mood.page(moment.day))
        var own = Self.keys(open: ContinueItem.current())
        for e in library.history where e.type == "movie" && !e.watched.isEmpty { own.formUnion([e.id, HomeFinished.key(.film, e.name)]) }
        let isMain = row == HomeMomentRow.mood
        let left = Self.left(found, own: isMain ? own : own.union(main), library)
        if isMain { main = Set(left.map(\.id)) }
        return (mood.title, left)
    }

    private static func listed(_ mood: HomeMood, _ page: Int) async -> [MetaItem] {
        var found: [MetaItem] = []
        if AppSettings.shared.hasTMDB {
            let source = TMDBSource(path: mood.isFilm ? "/discover/movie" : "/discover/tv", query: mood.tmdbQuery, type: mood.isFilm ? "movie" : "tv")
            found = await HomeTMDB.list(source.paged(page))
            if found.isEmpty, page > 1 { found = await HomeTMDB.list(source.paged(1)) }
        }
        if found.isEmpty {
            for genre in mood.genres { found += (try? await AddonStore.shared.cinemetaCatalog(type: mood.isFilm ? "movie" : "series", genre: genre)) ?? [] }
            found = found.filter { mood.fits(minutes: HomeMood.minutes($0.runtime)) && mood.fits(genres: $0.genres ?? []) }
        }
        return found
    }

    // MARK: What was finished

    private static func keys(open: [ContinueItem]) -> Set<String> {
        Set(open.flatMap { item -> [String] in
            switch item {
            case .library(let e): [e.id, HomeFinished.key(e.type == "movie" ? .film : .show, e.name)]
            case .anilist(let a): ["anilist:\(a.id)", a.meta.id, HomeFinished.key(a.meta.isMovie ? .film : .show, a.title)]
            }
        })
    }

    private static func left(_ metas: [MetaItem], own: Set<String>, _ library: LibraryStore) -> [MetaItem] {
        let hidesAnime = ParentalStore.shared.hidesAnime
        return HomeFinished.left(metas, own: own, as: { .init(id: $0.id, name: $0.name, isFilm: $0.isMovie, otherIDs: $0.imdb.map { [$0] } ?? []) }) {
            library.isWatched(metaId: $0.id, videoId: $0.id) || (hidesAnime && ($0.isAnimeRecord || AddonStore.isAnimeId($0.id)))
        }
    }

    private static func isTitle(_ id: String) -> Bool { id.wholeMatch(of: #/tt\d+|tmdb:.+/#) != nil || AddonStore.isAnimeId(id) }

    /// Films and shows from the library, and manga whose end is known here.
    private static func things(_ library: LibraryStore) -> [HomeFinished] {
        let hidesAnime = ParentalStore.shared.hidesAnime
        var all = library.history.compactMap { e -> HomeFinished? in
            guard isTitle(e.id), !(hidesAnime && (e.isAnime || AddonStore.isAnimeId(e.id))) else { return nil }
            let isFilm = e.type == "movie"
            guard !isFilm || library.isWatched(metaId: e.id, videoId: e.id) else { return nil }
            return HomeFinished(kind: isFilm ? .film : .show, id: e.id, name: e.name, at: e.lastWatched, isAnime: e.isAnime || AddonStore.isAnimeId(e.id))
        }
        if !hidesAnime {
            all += ReadingCopies.finished(MangaStore.shared.progress).map { HomeFinished(kind: .manga, id: "\($0.anilistId)", name: $0.place.title, at: Date(timeIntervalSince1970: $0.place.updatedAt / 1000), isAnime: true) }
        }
        return HomeFinished.things(all, open: keys(open: ContinueItem.current()))
    }

    private static func mark(_ library: LibraryStore) -> String { "\(library.space.id)|" + things(library).map { "\($0.kind.rawValue)|\($0.id)" }.joined(separator: "\n") }

    private func finished(_ library: LibraryStore) async -> (String, [MetaItem]) {
        let things = Self.things(library)
        finishedFrom = Self.mark(library)
        for thing in things {
            if thing.kind == .show, await !Self.isAllSeen(thing, library) { continue }
            let next = await Self.goesWith(thing)
            guard library === LibraryStore.shared else { break }
            var own = Self.keys(open: ContinueItem.current())
            for e in library.entries.values { own.formUnion([e.id, HomeFinished.key(e.type == "movie" ? .film : .show, e.name)]) }
            let left = Self.left(next, own: own, library)
            if left.count >= HomeMomentRow.fewest(HomeMomentRow.finished) { return (String(localized: "Because you finished \(thing.name)"), left) }
        }
        return ("", [])
    }

    /// Every episode was seen and none is on its way. Unknown counts as not finished.
    private static func isSeen(_ thing: HomeFinished, _ library: LibraryStore) async -> Bool {
        guard let meta = await AddonStore.shared.meta(type: "series", id: thing.id), let videos = meta.videos else { return false }
        let ordered = meta.orderedEpisodes, all = ordered.isEmpty ? videos : ordered
        guard all.allSatisfy({ meta.isOut($0) }) else { return false }
        return HomeFinished.hasAll(all.map(\.id)) { library.isWatched(metaId: thing.id, videoId: $0) }
    }

    /// What goes with it: the next parts of the same story first, then what is like it.
    private static func after(_ thing: HomeFinished) async -> [MetaItem] {
        let lists = AniListStore.shared
        switch thing.kind {
        case .manga:
            guard let id = Int(thing.id), let anime = (try? await lists.extras(id))?.adaptation else { return [] }
            return [anime.meta] + (await lists.recommendedAnime(from: [anime.id])).map(\.meta)
        case .film, .show:
            let seed = MetaItem(id: thing.id, type: thing.kind == .film ? "movie" : "series", name: thing.name)
            if AddonStore.isAnimeId(thing.id) {
                guard let id = await lists.animeId(for: seed) else { return [] }
                async let order = lists.watchOrder(of: id, openId: thing.id)
                async let alike = lists.recommendedAnime(from: [id])
                return await WatchOrder.next(order.steps).map(\.meta) + alike.map(\.meta)
            }
            guard let details = await TMDB.details(for: seed) else { return await sameGenre(seed) }
            var parts: [MetaItem] = []
            if thing.kind == .film, let id = details.collection?.id {
                let all = await TMDB.collection(id: id)?.parts ?? [], name = HomeFinished.key(thing.name)
                if let here = all.firstIndex(where: { $0.id == "tmdb:\(details.tmdbId)" || HomeFinished.key($0.name) == name }) {
                    parts = all[(here + 1)...].filter { $0.released.flatMap(DateParsing.parse).map { $0 <= Date() } ?? false }
                }
            }
            return parts + (details.recommendations.isEmpty ? await sameGenre(seed) : details.recommendations)
        }
    }

    private static func sameGenre(_ seed: MetaItem) async -> [MetaItem] {
        guard let genre = await AddonStore.shared.meta(type: seed.type, id: seed.id)?.genres?.first else { return [] }
        return ((try? await AddonStore.shared.cinemetaCatalog(type: seed.type, genre: genre)) ?? []).filter { $0.id != seed.id }
    }
}
