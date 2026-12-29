import SwiftUI

/// Tracker and media-server lists of the My Library room, and the long-press actions.
extension LibraryRoomModel {
    /// Not loaded yet, or the last try failed: the next visit asks again.
    private static func isWanted<T>(_ state: Loadable<T>) -> Bool {
        switch state { case .idle, .failed: true; default: false }
    }

    /// Asks for a list. One cut short by leaving, or one that failed, is no empty list: what was there stays, else it says so.
    static func answer<Row>(over before: Loadable<[Row]>, _ load: () async throws -> [Row]) async -> Loadable<[Row]> {
        do {
            let items = try await load()
            guard items.isEmpty, Task.isCancelled else { return .loaded(items) }
            return before.value == nil ? .idle : before
        } catch {
            return failed(over: before, error)
        }
    }

    /// Fills one of the lists. An answer that comes after the profile was switched belongs to somebody else.
    func renew<Row>(_ list: ReferenceWritableKeyPath<LibraryRoomModel, Loadable<[Row]>>, _ load: () async throws -> [Row]) async {
        if self[keyPath: list].value == nil { self[keyPath: list] = .loading }
        let began = resets, answer = await Self.answer(over: self[keyPath: list], load)
        if began == resets { self[keyPath: list] = answer }
    }

    /// What was there stays after a failed "Reload" (BUG 879).
    static func failed<Value>(over before: Loadable<Value>, _ error: Error) -> Loadable<Value> {
        if before.value != nil { return before }
        return Task.isCancelled ? .idle : .failed(error.plainMessage)
    }

    /// Loads what the open section needs. Lists already loaded are kept unless `force` is set.
    func load(_ section: LibraryRoomSection, force: Bool = false) async {
        switch section {
        case .continueWatching:
            let servers = MediaServerStore.shared
            guard servers.hasServers else { serverResume = []; return }
            serverResume = await servers.continueWatching(limit: 20)
        case .saved, .lists, .aniList, .myAnimeList, .letterboxd, .traktLists, .history, .watched:
            break
        case .traktWatchlist:
            guard force || Self.isWanted(traktWatchlist) else { return }
            await renew(\.traktWatchlist) { try await TraktService.shared.watchlist(limit: 200) }
        case .traktRecommended:
            guard force || Self.isWanted(traktRecommended) else { return }
            let trakt = TraktService.shared
            await renew(\.traktRecommended) {
                async let movies = trakt.recommendedMovies()
                async let shows = trakt.recommendedShows()
                return Self.interleave(try await movies, try await shows)
            }
        case .traktHistory:
            guard force || Self.isWanted(traktHistory) else { return }
            await renew(\.traktHistory) { try await Self.traktHistoryEntries() }
        case .simklWatchlist:
            guard force || Self.isWanted(simklWatchlist) else { return }
            await renew(\.simklWatchlist) { try await SimklService.shared.watchlist(limit: 200) }
        case .simklWatching:
            guard force || Self.isWanted(simklWatching) else { return }
            await renew(\.simklWatching) { try await SimklService.shared.watching(limit: 200) }
        case .server(let id):
            guard let connection = MediaServerStore.shared.connection(id: id) else { return }
            if !force, let state = shelves[id], !Self.isWanted(state) { return }
            await loadShelf(connection)
        }
    }

    private static func interleave(_ a: [MediaItem], _ b: [MediaItem]) -> [MediaItem] {
        var out: [MediaItem] = []
        for index in 0..<max(a.count, b.count) {
            if index < a.count { out.append(a[index]) }
            if index < b.count { out.append(b[index]) }
        }
        return out
    }

    /// The last 200 plays on Trakt (upstream's history page size), one card per play, with artwork looked up once per title.
    private nonisolated static func traktHistoryEntries() async throws -> [LibraryRoomEntry] {
        let rows = try await TraktService.shared.history(limit: 200)
        var seen = Set<String>()
        var skeletons: [MediaItem] = []
        for row in rows {
            if let item = row.title.mediaItem, seen.insert(item.id).inserted { skeletons.append(item) }
        }
        let hydrated = await IntegrationHydrator.hydrate(skeletons, requirePoster: false)
        var byID: [String: MediaItem] = [:]
        for (skeleton, item) in zip(skeletons, hydrated) { byID[skeleton.id] = item }
        return rows.compactMap { row in
            guard let skeleton = row.title.mediaItem, let item = byID[skeleton.id] else { return nil }
            return LibraryRoomEntry(id: "trakt-history:\(row.id)", item: item, origin: .traktHistory,
                                    subtitle: LibraryRoomEntry.episodeCode(season: row.season, episode: row.episode),
                                    isWatched: true, watchedAt: row.watchedAt, season: row.season, episode: row.episode)
        }
    }

    private func loadShelf(_ connection: MediaServerConnection) async {
        if shelves[connection.id]?.value == nil { shelves[connection.id] = .loading }
        let servers = MediaServerStore.shared, began = resets
        do {
            async let recentRows = try? servers.recentlyAdded(on: connection, limit: 30)
            async let resumeRows = connection.includeContinueWatching
                ? MediaServerStore.continueWatching(on: connection) : nil
            let libraries = try await servers.libraries(of: connection)
            let shelf = LibraryServerShelf(libraries: libraries, recent: await recentRows ?? [], resume: await resumeRows ?? [])
            if began == resets { shelves[connection.id] = .loaded(shelf) }
        } catch {
            guard began == resets else { return }
            shelves[connection.id] = Self.failed(over: shelves[connection.id] ?? .idle, error)
        }
    }

    /// Searches one server for the text in the room's search field.
    func searchServer(_ connectionID: String) async {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, let connection = MediaServerStore.shared.connection(id: connectionID) else { serverSearch = .idle; return }
        serverSearch = .loading
        do {
            let found = try await MediaServerStore.search(text, on: connection, limit: 60)
            if !Task.isCancelled { serverSearch = .loaded(found) }
        } catch {
            if !Task.isCancelled { serverSearch = .failed(error.plainMessage) }
        }
    }

    // MARK: Long-press actions

    func setWatched(_ entry: LibraryRoomEntry, _ watched: Bool) {
        WatchedEverywhere.mark(entry.item, nil, watched)
    }

    func removeFromLibrary(_ entry: LibraryRoomEntry) { LibraryStore.shared.remove(entry.item) }
    func addToLibrary(_ entry: LibraryRoomEntry) { LibraryStore.shared.add(entry.item) }
    func dismissFromContinueWatching(_ entry: LibraryRoomEntry) { LibraryStore.shared.dismissFromContinueWatching(item: entry.item) }
    func clearHistory(_ entry: LibraryRoomEntry) { LibraryStore.shared.clearHistory(for: entry.item) }

    func removeFromTraktWatchlist(_ entry: LibraryRoomEntry) {
        if let items = traktWatchlist.value { traktWatchlist = .loaded(items.filter { $0.id != entry.item.id }) }
        let item = entry.item
        Task { [weak self] in
            if await TraktService.shared.removeFromWatchlist(item) == false { await self?.load(.traktWatchlist, force: true) }
        }
    }

    /// Trakt removes plays per title or per episode, so every card of the same episode goes with it.
    func removeFromTraktHistory(_ entry: LibraryRoomEntry) {
        if let entries = traktHistory.value {
            traktHistory = .loaded(entries.filter { !($0.item.id == entry.item.id && $0.season == entry.season && $0.episode == entry.episode) })
        }
        let item = entry.item
        var episodes: [Episode] = []
        if let season = entry.season, let number = entry.episode {
            episodes = [Episode(id: "\(item.id):\(season):\(number)", title: "", season: season, number: number)]
        }
        Task { [weak self, episodes] in
            if await TraktService.shared.removeFromHistory(item, episodes: episodes) == false { await self?.load(.traktHistory, force: true) }
        }
    }

    /// A film is asked about right away. A show first needs Simkl's word that nothing of it was watched.
    func askToRemoveFromSimkl(_ item: MediaItem) async {
        guard simklBusy == nil else { return }
        simklFocus = item.id    // Its menu was just used.
        guard item.type.isEpisodic else { return say(.question, about: item) }
        simklBusy = item.id
        defer { simklBusy = nil }
        let answer = await inTime(item) { try await SimklService.removable(item, ask: $0) }
        if answer == .yes { say(.question, about: item) } else { tell(answer, about: item) }
    }

    /// The question was answered with Remove. The row goes once Simkl has done it.
    func removeFromSimkl(_ item: MediaItem) async {
        guard simklBusy == nil else { return }
        simklBusy = item.id
        defer { simklBusy = nil }
        let answer = await inTime(item) { try await SimklService.removeFromWatchlist(item, ask: $0) }
        if answer == .yes { dropSimklRow(item) } else { tell(answer, about: item) }
        // It was said not to have worked, but Simkl may have done it all the same: only its list can tell.
        if simklGaveUp, (try? await SimklService.removable(item, ask: askSimkl(Date(timeIntervalSinceNow: simklPatience)))) == .notListed { dropSimklRow(item) }
    }

    /// What Simkl said, or nil when there is nothing to do with it: it failed, or came after the person was told that it took too long.
    private func inTime(_ item: MediaItem, _ work: @escaping (SimklService.Ask) async throws -> SimklService.Removable) async -> SimklService.Removable? {
        simklGaveUp = false
        let ask = askSimkl(Date(timeIntervalSinceNow: simklPatience)), patience = simklPatience
        let job = Task { try await work(ask) }
        let clock = Task {
            try await Task.sleep(for: .seconds(patience))
            simklGaveUp = true
            job.cancel()
            say(.problem(PlainError.network(.timedOut)), about: item)
        }
        let result = await job.result
        clock.cancel()
        guard !simklGaveUp else { return nil }
        switch result {
        case .success(let answer): return answer
        case .failure(let error):
            // Cancelled: another profile or account since.
            if !(error is CancellationError) { say(.problem(error.plainMessage), about: item) }
            return nil
        }
    }

    private func tell(_ answer: SimklService.Removable?, about item: MediaItem) {
        switch answer {
        case .hasWatchedEpisodes: say(.hasWatchedEpisodes, about: item)
        case .notListed: dropSimklRow(item)     // Taken off elsewhere meanwhile.
        case .yes, nil: break
        }
    }

    private func dropSimklRow(_ item: MediaItem) {
        guard let items = simklWatchlist.value else { return }
        if simklFocus == item.id {
            let shown = entries(for: .simklWatchlist).map(\.item.id)
            if let at = shown.firstIndex(of: item.id) { simklNext = shown.dropFirst(at + 1).first ?? shown.prefix(at).last }
            simklFocus = nil
        }
        simklWatchlist = .loaded(items.filter { $0.id != item.id })
    }

    private func say(_ kind: SimklRemoval.Kind, about item: MediaItem) {
        simklRemoval = SimklRemoval(item: item, kind: kind)
        showsSimklRemoval = true
    }
}

struct SimklRemoval: Equatable {
    enum Kind: Equatable { case question, hasWatchedEpisodes, problem(String) }
    var item: MediaItem
    var kind: Kind

    var title: String { kind == .question ? "Remove from Simkl?" : item.title }
    var message: String {
        switch kind {
        case .question:
            // Simkl can't take a title off a list alone. A show only goes when nothing of it was watched.
            return item.type.isEpisodic ? "Simkl also deletes this show's rating." : "Simkl also deletes this film's watch history and rating."
        case .hasWatchedEpisodes: return "This show has watched episodes on Simkl, so Pier can't remove it from the list. You can remove it on Simkl."
        case .problem(let words): return words
        }
    }
}
