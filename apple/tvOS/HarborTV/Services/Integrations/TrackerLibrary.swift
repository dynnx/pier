import Foundation
import Observation
import UIKit

extension SettingKey where Value == Bool {
    /// Bring the watchlist, history and places of Trakt / Simkl into the library.
    static let traktImportEnabled = SettingKey("trakt.importLibrary", default: true)
    static let simklImportEnabled = SettingKey("simkl.importLibrary", default: true)
}

/// Reads what Trakt and Simkl know about the active profile and lets `LibraryStore` show it with the library.
/// It is only shown: nothing read here is written to Stremio, to the other tracker, to AniList or MyAnimeList, or to a linked phone.
@MainActor
@Observable
final class TrackerLibrary {
    static let shared = TrackerLibrary()

    struct Kept: Codable {
        var trakt: [TrackedTitle] = []
        var traktStamp: String?
        /// The person's own Trakt lists and the ones they like.
        var lists: [TraktList]?
        var simkl: [TrackedTitle] = []
        var simklStamp: String?
        /// Read whole once since titles that are gone at Simkl go here too.
        var simklIsWhole: Bool?
        /// Catalog id → the anime entries of the library that are the same show.
        var aliases: [String: [String]] = [:]
        /// Anime entries whose catalog ids were looked up.
        var looked: Set<String> = []
        var account = ""
    }

    private(set) var isSyncing = false
    private(set) var lastSync: Date?
    private(set) var traktProblem: String?
    private(set) var simklProblem: String?
    /// Nil until Trakt was asked.
    private(set) var traktLists: [TraktList]?

    @ObservationIgnored private var kept = Kept()
    @ObservationIgnored private var file = ""
    /// Goes up with every change of person, also when the first one comes back.
    @ObservationIgnored private var turn = 0
    /// What asks the trackers; the tests put their own here.
    @ObservationIgnored var askTrakt: (inout Kept) async throws -> Void = { try await TrackerLibrary.trakt(&$0) }
    @ObservationIgnored var askSimkl: (inout Kept) async throws -> Void = { try await TrackerLibrary.simkl(&$0) }
    @ObservationIgnored private var lastEpisodeFetch: [String: Date] = [:]
    @ObservationIgnored private var observers: [NSObjectProtocol] = []

    /// Not private for the tests.
    init() {}

    /// Called once at launch.
    func install() {
        load()
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: .harborProfileChanged, object: nil, queue: .main) { _ in
            Task { @MainActor in self.load(); await self.syncIfStale(0) }
        })
        observers.append(center.addObserver(forName: .harborTrackersChanged, object: nil, queue: .main) { _ in
            // Also when somebody else signed in, or nobody is any more.
            Task { @MainActor in if self.account != self.kept.account { await self.syncIfStale(0) } }
        })
        observers.append(center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in await self.syncIfStale() }
        })
        LibraryStore.shared.mergeTrackers = { [weak self] library, id in self?.apply(to: &library, only: id) }
        Task { await syncIfStale(0) }
    }

    /// Syncs unless that happened in the last `interval` seconds. Cheap when nothing changed: the trackers are asked for a date first.
    func syncIfStale(_ interval: TimeInterval = 600) async {
        if let lastSync, Date().timeIntervalSince(lastSync) < interval { return }
        await sync()
    }

    private var usesTrakt: Bool { TraktAPI.session != nil && AppSettings.shared[.traktImportEnabled] }
    private var usesSimkl: Bool { SimklAPI.session != nil && AppSettings.shared[.simklImportEnabled] }
    private var account: String { [TraktAPI.session?.username ?? (TraktAPI.session == nil ? "" : "?"), SimklAPI.session?.username ?? (SimklAPI.session == nil ? "" : "?")].joined(separator: "|") }

    /// Not private for the tests.
    func load() {
        turn += 1
        file = AppSettings.shared.profileFile("tracker-library.json")
        kept = DiskCache.data.load(Kept.self, file) ?? Kept()
        traktLists = kept.lists
        lastSync = nil
        (traktProblem, simklProblem) = (nil, nil)
    }

    /// `everything`: reads it all again, even when the trackers say that nothing changed.
    func sync(everything: Bool = false) async {
        guard !isSyncing else { return }
        isSyncing = true
        defer { isSyncing = false }
        var everything = everything
        // Somebody else was picked meanwhile, whose own turn was refused while this ran (BUG 243).
        while await !syncOnce(everything) { everything = false }
    }

    /// False when what came was for somebody who isn't watching any more, or for an account that was changed meanwhile.
    private func syncOnce(_ everything: Bool) async -> Bool {
        let turn = turn
        if account != kept.account {
            let (old, new) = (kept.account.components(separatedBy: "|"), account.components(separatedBy: "|"))
            if old.first != new.first { kept.trakt = []; kept.traktStamp = nil; kept.lists = nil }
            if old.last != new.last { kept.simkl = []; kept.simklStamp = nil }
            kept.account = account
        }
        guard TraktAPI.session != nil || usesSimkl else {
            DiskCache.data.save(file, kept)
            traktLists = kept.lists
            LibraryStore.shared.applyTrackers()
            await findNextEpisodes()
            return turn == self.turn && kept.account == account
        }
        var now = kept
        if everything { now.traktStamp = nil; now.simklStamp = nil }
        (traktProblem, simklProblem) = (nil, nil)
        if TraktAPI.session != nil {
            do { try await askTrakt(&now) } catch { traktProblem = TraktAPI.session == nil ? "Trakt signed this Apple TV out. Connect again." : error.plainMessage }
        }
        if usesSimkl {
            do { try await askSimkl(&now) } catch { simklProblem = SimklAPI.session == nil ? "Simkl signed this Apple TV out. Connect again." : error.plainMessage }
        }
        if usesTrakt { await Self.findAliases(&now, in: LibraryStore.shared.items) }
        // Someone else may be watching now.
        guard turn == self.turn else { return false }
        guard now.account == account else { return false }
        let listsChanged = now.lists != traktLists
        kept = now
        traktLists = now.lists
        if listsChanged { NotificationCenter.default.post(name: .harborSourcesChanged, object: nil) }
        DiskCache.data.save(file, kept)
        LibraryStore.shared.applyTrackers()
        if traktProblem == nil, simklProblem == nil { lastSync = Date() }
        await findNextEpisodes()
        return turn == self.turn && kept.account == account
    }

    /// `only`: the record to look at; nil for all of them.
    private func apply(to library: inout StremioLibraryMirror, only id: String?) {
        // While profiles change, the library or this may still be the old one's.
        let settings = AppSettings.shared
        guard file == settings.profileFile("tracker-library.json"), LibraryStore.shared.file == settings.profileFile("stremio-library.json") else { return }
        func wanted(_ titles: [TrackedTitle]) -> [TrackedTitle] {
            guard let id else { return titles }
            return titles.filter { $0.ids.contains(id) || $0.ids.contains { kept.aliases[$0]?.contains(id) == true } }
        }
        var aliases = kept.aliases
        for title in kept.simkl where !title.animeIDs.isEmpty && !title.isMovie {
            for other in title.ids where !title.animeIDs.contains(other) { aliases[other, default: []] += title.animeIDs }
        }
        if usesTrakt { _ = TrackerMerge.apply(wanted(kept.trakt), aliases: aliases, to: &library) }
        if usesSimkl { _ = TrackerMerge.apply(wanted(kept.simkl), aliases: aliases, to: &library) }
    }

    // MARK: Trakt

    /// Every page of a list. Trakt answers the whole list at once where it doesn't page.
    nonisolated static func pages(_ path: String, limit: Int = 250) async throws -> [JSONValue] {
        var out: [JSONValue] = []
        for page in 1...40 {
            let answer = try await TraktAPI.response("\(path)\(path.contains("?") ? "&" : "?")page=\(page)&limit=\(limit)")
            let rows = answer.json.array ?? []
            out += rows
            if rows.isEmpty || page >= Int(answer.headers["x-pagination-page-count"] ?? "") ?? 1 { break }
        }
        return out
    }

    private nonisolated static func trakt(_ kept: inout Kept) async throws {
        let stamp = try await TraktAPI.json("/sync/last_activities")["all"]?.string
        if let stamp, stamp == kept.traktStamp { return }
        async let watchlist = pages("/sync/watchlist/movies,shows?sort_by=added&sort_how=desc")
        async let movies = pages("/sync/watched/movies")
        async let shows = pages("/sync/watched/shows")
        async let playback = pages("/sync/playback")
        kept.trakt = TrackedTitle.trakt(watchlist: try await watchlist, movies: try await movies, shows: try await shows, playback: try await playback)
        // Lists that can't be read don't hold up the rest.
        if let lists = try? await TraktService.shared.lists() { kept.lists = lists }
        kept.traktStamp = stamp
    }

    // MARK: Simkl

    private nonisolated static func simkl(_ kept: inout Kept) async throws {
        try await simkl(&kept) { try await SimklAPI.shared.request($0) }
    }
    nonisolated static func simkl(_ kept: inout Kept, ask: (String) async throws -> JSONValue) async throws {
        let activities = try await ask("/sync/activities"), stamp = activities["all"]?.string
        // Simkl's "changed since" doesn't name what was taken off, only when that last happened. Then the whole list is read, as
        // it is for "Sync now" (BUG 244).
        let known = StremioDate.parse(kept.simklStamp)
        let removed = ["movies", "tv_shows", "shows", "anime"].compactMap { StremioDate.parse(activities[$0]?["removed_from_list"]?.string) }.max()
        let since = kept.simklIsWhole == true && known != nil && removed.map({ $0 <= known! }) != false ? kept.simklStamp : nil
        if let stamp, stamp == since { return }
        var path = "/sync/all-items/?extended=full&episode_watched_at=yes"
        if let since { path += "&date_from=" + (since.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? since) }
        let data = try await ask(path)
        let playback = (try? await ask("/sync/playback?hide_watched=true&limit=40"))?.array ?? []
        var all = TrackedTitle.Gathering((since == nil ? [] : kept.simkl).map { var title = $0; title.pause = nil; return title })
        for title in TrackedTitle.simkl(data) { all.replace(title) }
        for title in TrackedTitle.simkl(.null, playback: playback) { all.add(title) }
        // A pause that is gone leaves a title that says nothing.
        kept.simkl = all.titles.filter { $0.listedAt != nil || $0.isSeen || !$0.episodes.isEmpty || $0.pause != nil }
        kept.simklStamp = stamp
        kept.simklIsWhole = true
    }

    // MARK: The same show twice

    /// Trakt knows an anime as one show; here it may be kept by season, under ids Trakt doesn't have. Finds out which shows those are.
    private nonisolated static func findAliases(_ kept: inout Kept, in items: [StremioLibraryItem]) async {
        let unknown = items.filter { $0.isAnimeID && !kept.looked.contains($0.id) }.prefix(60).map(\.id)
        guard !unknown.isEmpty else { return }
        let found = await IntegrationHTTP.mapLimit(Array(unknown), limit: 4) { id -> (String, AniZipIDs?, Bool) in
            let parts = id.split(separator: ":")
            guard parts.count == 2, let number = Int(parts[1]) else { return (id, nil, true) }
            let client = AniZipClient.shared
            let answer: AniZipMapping?
            switch parts[0] {
            case "kitsu": answer = await client.byKitsu(number)
            case "mal": answer = await client.byMAL(number)
            case "anilist": answer = await client.byAniList(number)
            default: answer = await client.byAniDB(number)
            }
            return (id, answer?.mappings, answer != nil)
        }
        for (id, ids, settled) in found {
            if settled { kept.looked.insert(id) }
            for catalog in [ids?.imdb, ids?.tmdb.map { "tmdb:\($0)" }].compactMap({ $0 }) where kept.aliases[catalog]?.contains(id) != true { kept.aliases[catalog, default: []].append(id) }
        }
    }

    // MARK: Up next

    /// Where an episode list comes from; the tests put their own here.
    @ObservationIgnored var episodes: (MediaItem) async -> [Episode] = { await HomeResume.episodes(of: $0) }

    /// Fetches the episode lists of shows watched elsewhere, so Continue Watching can offer the next one. Once a day also those
    /// that were watched to the end, for a new season.
    func findNextEpisodes() async {
        let store = LibraryStore.shared, profile = file, ask = episodes
        func due(_ shows: [StremioLibraryItem], after hours: Double) -> [StremioLibraryItem] {
            shows.filter { Date().timeIntervalSince(lastEpisodeFetch[$0.id] ?? .distantPast) > hours * 3600 }
        }
        let shows = (due(TrackerMerge.needsEpisodes(store.shown, within: LibraryStore.upNextWindow), after: 6)
            + due(TrackerMerge.mayGoOn(store.shown, within: LibraryStore.upNextWindow), after: 24)).prefix(30)
        guard !shows.isEmpty else { return }
        for show in shows { lastEpisodeFetch[show.id] = Date() }
        let found = await IntegrationHTTP.mapLimit(shows.map(\.mediaItem), limit: 4) { item -> (MediaItem, [Episode]) in (item, await ask(item)) }
        guard profile == file else { return }
        for (item, episodes) in found where !episodes.isEmpty { store.registerEpisodes(for: item, episodes: episodes) }
    }
}
