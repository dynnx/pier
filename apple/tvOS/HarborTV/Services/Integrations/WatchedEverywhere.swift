import Foundation

/// A film or an episode marked by hand: in Pier's library, on Trakt and on the viewer's own servers, wherever it was marked.
@MainActor
enum WatchedEverywhere {
    /// What tells Trakt and the servers; the tests put their own here.
    static var tell: (_ item: MediaItem, _ episode: Episode?, _ watched: Bool) -> Void = send

    /// Where an anime episode sits on IMDb, nil when that isn't known; the tests put their own here.
    static var find: (_ item: MediaItem, _ episode: Episode) async throws -> AnimeEpisodeInfo? = place
    /// The place that knows it didn't answer, so whether it is known is still open.
    struct NotReached: Error {}

    /// From a menu. A whole show stays in Pier: rewriting its history elsewhere isn't something to do silently.
    /// `place` is what an anime page already knows about the episode.
    static func mark(_ item: MediaItem, _ episode: Episode?, _ watched: Bool, place: AnimeEpisodeInfo? = nil) {
        LibraryStore.shared.markWatched(item: item, episode: episode, watched: watched)
        guard item.isAnimeID, let episode else {
            if episode != nil || !item.type.isEpisodic { tell(item, episode, watched) }
            return
        }
        let before = animeMarks, who = TraktPerson.now, at = Date()
        animeMarks = Task {
            await before?.value
            let found: (MediaItem, Episode)?, isAnswered: Bool
            do { (found, isAnswered) = (try await onIMDb(item, episode, place: place), true) } catch { (found, isAnswered) = (nil, false) }
            guard let (entry, there) = found else {
                guard who == .now else { return }
                // Looked up again later, for Trakt. A tick made just before this untick may only have got in line now.
                if watched {
                    TrackerSender.shared.finished(item, episode, for: .trakt, byHand: true, at: at) { isAnswered ? .unknown : .unreached }
                } else {
                    TrackerSender.shared.unwatched(item, episode)
                }
                return
            }
            let show = MediaServerStore.shared.hasServers ? await name(entry) : entry
            // Another person's Trakt never gets it.
            guard AppSettings.shared.activeProfileID == who.profile else { return }
            // The library only took the entry's own number off the waiting list.
            if !watched { TrackerSender.shared.unwatched(show, there) }
            tell(show, there, watched)
        }
    }

    /// The last anime mark on its way; the next one waits for it, so a tick and an untick arrive in order.
    private(set) static var animeMarks: Task<Void, Never>?

    /// The same, looked up when `place` doesn't say it. Throws when the lookup wasn't answered.
    static func onIMDb(_ item: MediaItem, _ episode: Episode, place: AnimeEpisodeInfo? = nil) async throws -> (MediaItem, Episode)? {
        var known = place.flatMap { onIMDb(item, $0) }
        if known == nil { known = try await find(item, episode).flatMap { onIMDb(item, $0) } }
        if let known { TrackerSender.shared.isSame(item, episode, known.0, known.1) }
        return known
    }

    /// Every anime entry counts from episode 1, so a second season would tick the first one elsewhere. This is the show and
    /// the episode as Trakt and the servers number them, or nil when that isn't known: then nobody is told, and a tick waits.
    static func onIMDb(_ item: MediaItem, _ place: AnimeEpisodeInfo) -> (MediaItem, Episode)? {
        guard let imdb = place.imdbID ?? item.imdbID, IntegrationIdentity.isIMDb(imdb),
              let season = place.imdbSeason, let number = place.imdbEpisode else { return nil }
        return (MediaItem(id: imdb, type: .series, title: item.title),
                Episode(id: "\(imdb):\(season):\(number)", title: "", season: season, number: number))
    }

    private static func place(_ item: MediaItem, _ episode: Episode) async throws -> AnimeEpisodeInfo? {
        guard let kitsu = await AnimeService.kitsuID(for: item) else {
            guard AnimeKitsuAddon.isAbsent(item.id), await AnimeIDMapper.shared.hasAnswer(item.id) else { throw NotReached() }
            return nil
        }
        guard let addon = await AnimeKitsuAddon.meta("kitsu:\(kitsu)") else {
            guard AnimeKitsuAddon.isAbsent("kitsu:\(kitsu)") else { throw NotReached() }
            return nil
        }
        let all = AnimeEpisodeBuilder.finish(AnimeEpisodeBuilder.build(addon: addon, kitsu: []), kitsuID: kitsu)
        guard let id = all.episodes.first(where: { $0.id == episode.id })?.id
                ?? all.episodes.first(where: { $0.season == episode.season && $0.number == episode.number })?.id else { return nil }
        var info = all.info[id]
        if info?.imdbID == nil { info?.imdbID = addon.imdbID }
        return info
    }

    /// What to look for on the viewer's own servers. Nil when an anime episode's place in its show isn't known (BUG 606).
    /// Throws when that couldn't be looked up.
    static func onServers(_ item: MediaItem, _ episode: Episode?) async throws -> (MediaItem, Episode?)? {
        guard item.isAnimeID, let episode else { return (item, episode) }
        guard let (show, there) = try await onIMDb(item, episode) else { return nil }
        return (await name(show), there)
    }

    /// The entry's other names and its year, for when nothing better tells which show it is; the tests put their own here.
    static var otherNames: (_ item: MediaItem) async -> (names: [String], year: Int?) = { item in
        guard let id = item.kitsuID ?? (item.id.hasPrefix("kitsu:") ? Int(item.id.dropFirst(6)) : nil),
              let anime = await KitsuClient.anime(id) else { return ([], nil) }
        return ([anime.title] + anime.altTitles, anime.year)
    }

    /// What a show is called; the tests put their own here.
    static var name: (_ show: MediaItem) async -> MediaItem = named

    /// Plex finds a show by its name, and an anime entry's name is often that of one season.
    private static func named(_ show: MediaItem) async -> MediaItem {
        guard let meta = await IntegrationCinemeta.meta(type: "series", imdb: show.id), let name = meta["name"]?.string?.nilIfEmpty else { return show }
        return MediaItem(id: show.id, type: show.type, title: name, year: meta["releaseInfo"]?.string.flatMap { Int($0.prefix(4)) })
    }

    /// The last mark on its way to the viewer's servers; the next one waits for it.
    private static var serverMarks: Task<Void, Never>?

    static func send(_ item: MediaItem, _ episode: Episode?, _ watched: Bool) {
        if TraktService.shared.isConnected {
            if watched {
                let at = Date()
                TrackerSender.shared.finished(item, episode, for: .trakt, byHand: true, at: at) {
                    await TraktService.shared.record(item, episode: episode, at: at)
                }
            } else {
                TrackerSender.shared.remove(item, episode, from: .trakt) {
                    await TraktService.shared.removeFromHistory(item, episodes: episode.map { [$0] } ?? [])
                }
            }
        }
        guard MediaServerStore.shared.hasServers else { return }
        let before = serverMarks
        serverMarks = Task {
            await before?.value
            await MediaServerStore.shared.setWatched(item, episode: episode, watched: watched)
        }
    }
}
