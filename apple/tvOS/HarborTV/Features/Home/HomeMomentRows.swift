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
    private var last: [Bool: Task<[MediaItem], Error>] = [:]

    /// Where the titles come from; the tests put their own here.
    static var titlesFor: (HomeMood, Int) async throws -> [MediaItem] = listed
    static var isAllSeen: (MediaItem) async throws -> Bool = isSeen
    static var goesWith: (HomeFinished, MediaItem?) async throws -> [MediaItem] = after

    func title(_ row: String) -> String { titles[row] ?? HomeMomentRow.usualTitle(row) }

    static func specs(_ ids: [String]) -> [HomeRowSpec] {
        guard !ParentalGate.isActive else { return [] }
        return ids.map { id in
            HomeRowSpec(id: id, title: HomeMomentRow.usualTitle(id), kind: .titles, noDedup: true, minimumCount: HomeMomentRow.fewest(id)) { try await shared.load(id) }
        }
    }

    /// Throws when nothing answered, so what is on the screen stays.
    func load(_ row: String) async throws -> [MediaItem] {
        let isFinished = row == HomeMomentRow.finished, before = last[isFinished]
        let task = Task { _ = await before?.result; return try await fetch(row) }
        last[isFinished] = task
        return try await task.value
    }

    private func fetch(_ row: String) async throws -> [MediaItem] {
        let profile = AppSettings.shared.activeProfile.id
        let (title, items) = row == HomeMomentRow.finished ? try await finished(profile) : try await mood(row)
        // Another profile must not see what the one before finished.
        guard profile == AppSettings.shared.activeProfile.id, !ParentalGate.isActive, items.count >= HomeMomentRow.fewest(row) else { return [] }
        titles[row] = title
        return items
    }

    /// The rows that need other titles than they show.
    func outdated() -> [String] {
        guard !ParentalGate.isActive else { return [] }
        var rows = visit.came() ? [HomeMomentRow.mood, HomeMomentRow.moreMood] : []
        if finishedFrom != Self.mark() { rows.append(HomeMomentRow.finished) }
        return rows
    }

    // MARK: The time of day

    private func mood(_ row: String) async throws -> (String, [MediaItem]) {
        let moment = visit.moment, mood = moment.mood(row)
        let found = try await Self.titlesFor(mood, mood.page(moment.day))
        var own = Self.keysOfOpen()
        for e in LibraryStore.shared.history where e.item.type == .movie && e.isWatched { own.formUnion(Self.keys(e.item)) }
        let isMain = row == HomeMomentRow.mood
        let left = Self.left(found, own: isMain ? own : own.union(main))
        if isMain { main = Set(left.map(\.id)) }
        return (mood.title, left)
    }

    private static func listed(_ mood: HomeMood, _ page: Int) async throws -> [MediaItem] {
        var found: [MediaItem] = [], failure: Error?
        if MetadataService.hasTMDB {
            var query = TMDBDiscoverQuery()
            query.extra = mood.tmdbQuery
            query.page = page
            do {
                found = try await TMDBClient.shared.discover(mood.isFilm ? .movie : .tv, query).items
                if found.isEmpty, query.page > 1 { query.page = 1; found = try await TMDBClient.shared.discover(mood.isFilm ? .movie : .tv, query).items }
            } catch { failure = error }
        }
        if found.isEmpty {
            for genre in mood.genres {
                do { found += try await CinemetaClient.top(mood.isFilm ? .movie : .series, genre: genre) } catch { failure = error }
            }
            if found.isEmpty, let failure { throw failure }
            found = found.filter { mood.fits(minutes: $0.runtimeMinutes) && mood.fits(genres: $0.genres) }
        }
        return found
    }

    // MARK: What was finished

    private static func isFilm(_ item: MediaItem) -> Bool { item.type == .movie || item.isAnimeMovie }
    private static func keys(_ item: MediaItem) -> [String] {
        [item.id, HomeFinished.key(isFilm(item) ? .film : .show, item.title)] + (item.imdbID.map { [$0] } ?? [])
    }
    private static func keysOfOpen() -> Set<String> {
        Set(WatchingItem.current(LibraryStore.shared.continueWatching).flatMap { one -> [String] in
            switch one {
            case .library(let entry): keys(entry.item)
            case .listed(let entry): entry.catalogIDs + keys(entry.mediaItem)
            }
        })
    }
    private static func left(_ items: [MediaItem], own: Set<String>) -> [MediaItem] {
        HomeFinished.left(ParentalGate.visible(items), own: own,
                          as: { .init(id: $0.id, name: $0.title, isFilm: isFilm($0), otherIDs: $0.imdbID.map { [$0] } ?? []) }) {
            LibraryStore.shared.isWatched(item: $0, episode: nil)
        }
    }

    private static func isTitle(_ item: MediaItem) -> Bool { item.isAnimeID || item.id.wholeMatch(of: #/tt\d+|tmdb:.+/#) != nil }

    /// Films and shows from the library, and manga whose end is known here, with what each of them is.
    private static func things() -> [(thing: HomeFinished, item: MediaItem?)] {
        let history = LibraryStore.shared.history.filter { isTitle($0.item) && !(ParentalGate.hidesAnime && ($0.item.isAnimeID || $0.item.type == .anime)) }
        var all = history.filter { !isFilm($0.item) || $0.isWatched }.map {
            HomeFinished(kind: isFilm($0.item) ? .film : .show, id: $0.item.id, name: $0.item.title, at: $0.lastWatched, isAnime: $0.item.isAnimeID)
        }
        if ParentalGate.allows(room: .manga), ParentalGate.allows(room: .anime) {
            all += ReadingCard.finished().map { HomeFinished(kind: .manga, id: "\($0.anilistID)", name: $0.place.title, at: $0.place.updatedAt, isAnime: true) }
        }
        let items = Dictionary(history.map { ($0.item.id, $0.item) }) { a, _ in a }
        return HomeFinished.things(all, open: keysOfOpen()).map { ($0, $0.kind == .manga ? nil : items[$0.id]) }
    }

    private static func mark() -> String {
        "\(AppSettings.shared.activeProfile.id)|" + things().map { "\($0.thing.kind.rawValue)|\($0.thing.id)" }.joined(separator: "\n")
    }

    private func finished(_ profile: String) async throws -> (String, [MediaItem]) {
        let things = Self.things()
        finishedFrom = Self.mark()
        var failure: Error?
        for (thing, item) in things {
            let next: [MediaItem]
            do {
                if thing.kind == .show {
                    guard let item, try await Self.isAllSeen(item) else { continue }
                }
                next = try await Self.goesWith(thing, item)
            } catch { failure = error; continue }
            guard profile == AppSettings.shared.activeProfile.id else { break }
            let library = LibraryStore.shared
            let own = Self.keysOfOpen().union((library.history.map(\.item) + library.watchlist).flatMap(Self.keys))
            let left = Self.left(next, own: own)
            if left.count >= HomeMomentRow.fewest(HomeMomentRow.finished) { return ("Because you finished \(thing.name)", left) }
        }
        // Not heard is not the same as nothing: what is on the screen stays, and it is asked again.
        if let failure { throw failure }
        return ("", [])
    }

    /// Every episode was seen and none is on its way. Unknown counts as not finished.
    private static func isSeen(_ item: MediaItem) async throws -> Bool {
        var episodes: [Episode] = []
        if item.isAnimeID {
            guard let kitsu = await AnimeService.kitsuID(for: item), let addon = await AnimeKitsuAddon.meta("kitsu:\(kitsu)") else { return false }
            episodes = AnimeEpisodeBuilder.finish(AnimeEpisodeBuilder.build(addon: addon, kitsu: []), kitsuID: kitsu).episodes
        } else if let imdb = item.imdbID ?? (item.id.hasPrefix("tt") ? item.id : nil) {
            episodes = try await CinemetaClient.meta(.series, imdbID: imdb)?.episodes ?? []
        } else {
            episodes = try await MetadataService.detail(for: item).episodes
        }
        let numbered = episodes.filter { $0.season > 0 }, all = numbered.isEmpty ? episodes : numbered
        guard all.allSatisfy(\.isReleased) else { return false }
        return !all.isEmpty && all.allSatisfy { LibraryStore.shared.isWatched(item: item, episode: $0) }
    }

    /// What goes with it: the next parts of the same story first, then what is like it.
    private static func after(_ thing: HomeFinished, _ item: MediaItem?) async throws -> [MediaItem] {
        guard let item else {
            guard let id = Int(thing.id), let anime = try await AniListAPI.extras(id).adaptation?.mediaItem else { return [] }
            return [anime] + (await AnimeTopPicks.recommendations(from: [anime]))
        }
        if item.isAnimeID {
            guard let kitsu = await AnimeService.kitsuID(for: item) else { return [] }
            async let order = AnimeAniList.watchOrder(kitsu: kitsu)
            async let alike = AnimeTopPicks.recommendations(from: [item])
            return await WatchOrder.next(order.steps).map(\.item) + alike
        }
        let detail = try await MetadataService.detail(for: item)
        var parts: [MediaItem] = []
        if thing.kind == .film, let all = detail.collection?.parts {
            let name = HomeFinished.key(thing.name)
            if let here = all.firstIndex(where: { ($0.tmdbID != nil && $0.tmdbID == detail.item.tmdbID) || HomeFinished.key($0.title) == name }) {
                parts = all[(here + 1)...].filter { $0.releaseDate.map { $0 <= Date() } ?? false }
            }
        }
        let alike = detail.recommendations + detail.similar
        if !alike.isEmpty { return parts + alike }
        guard let genre = detail.item.genres.first else { return parts }
        return parts + (((try? await CinemetaClient.top(thing.kind == .film ? .movie : .series, genre: genre)) ?? []))
    }
}
