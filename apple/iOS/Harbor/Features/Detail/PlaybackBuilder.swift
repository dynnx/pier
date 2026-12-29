import Foundation

/// Pushes the stream picker for a title (or one episode of it).
struct StreamRoute: Hashable {
    var meta: MetaItem
    var video: Video?
    /// Start the best stream automatically when the setting allows it.
    var autoPlay: Bool = false
}

enum StreamResolveError: LocalizedError {
    case needsStreamingServer
    case onlyDebrid
    /// Either of the two for a child, who can't open Settings (BUG 664).
    case askAGrownUp
    case external(URL)
    case unplayable

    static let needsTorrents = "These sources are torrents. Turn on “Play torrents” in Settings, or link a debrid service."

    var errorDescription: String? {
        switch self {
        case .needsStreamingServer:
            "This is a torrent. Turn on “Play torrents” in Settings, link a debrid service, or pick another stream."
        case .onlyDebrid:
            "“Never play without debrid” is on. Link a debrid service in Settings, or turn it off to play torrents without one."
        case .askAGrownUp: "This one can't be played here. Pick another stream or ask a grown-up."
        case .external: "This stream opens outside Pier."
        case .unplayable: "This stream has no playable address."
        }
    }
}

/// Turns ranked streams into `PlaybackRequest`s, including next-episode chaining.
@MainActor
enum PlaybackBuilder {
    static func isAnime(_ meta: MetaItem) -> Bool {
        meta.type == "anime" || ["kitsu:", "mal:", "anilist:", "anidb:"].contains { meta.id.hasPrefix($0) }
            || (meta.genres ?? []).contains { $0.caseInsensitiveCompare("Anime") == .orderedSame }
    }

    /// The (type, id) pair addons are asked about.
    static func streamTarget(meta: MetaItem, video: Video?) -> (type: String, id: String) {
        if let video { return (meta.type, video.id) }
        if let d = meta.defaultVideoId { return (meta.type, d) }
        if meta.isMovie || meta.videos?.isEmpty != false { return (meta.type, meta.id) }
        return (meta.type, meta.videos?.first?.id ?? meta.id)
    }

    static func context(meta: MetaItem, video: Video?) -> StreamContext {
        var c = StreamContext(kind: meta.isSeries ? "series" : "movie")
        c.title = meta.name
        c.year = meta.yearInt
        c.season = video?.season
        c.episode = video?.episode
        c.isAnime = isAnime(meta)
        if c.isAnime {
            // Releases use the English or romaji name, usually without the season wording.
            let names = [meta.name] + (meta.aliases ?? [])
            var seen = Set([meta.name])
            c.alternateTitles = (names + names.map(AnimeText.withoutSeason)).filter { $0.count > 3 && seen.insert($0).inserted }
        }
        c.releaseDate = video?.released ?? meta.released
        c.originalLanguage = OriginalLanguage.found(meta.id)
        if c.isAnime { c.voice = MainVoice.wanted(heard: LibraryStore.shared.entry(meta.id)?.preferredVoice, main: AppSettings.shared.animeMainVoice) }
        c.runtimeMinutes = meta.runtime.flatMap { Int($0.filter(\.isNumber)) }
        return c
    }

    static func mediaRef(meta: MetaItem, video: Video?) -> MediaRef {
        MediaRef(metaId: meta.id, type: meta.type, videoId: video?.id ?? streamTarget(meta: meta, video: nil).id,
                 name: meta.name, poster: meta.poster, background: meta.background ?? meta.heroBackgroundURL?.absoluteString,
                 season: video?.season, episode: video?.episode, episodeTitle: video?.title,
                 imdbId: meta.imdb, isAnime: isAnime(meta))
    }

    static func rank(_ streams: [AddonStream], meta: MetaItem, video: Video?) async -> RankedStreams {
        var ctx = context(meta: meta, video: video)
        let youTubeID = YouTubeVideo.id(inAddonID: streamTarget(meta: meta, video: video).id) ?? YouTubeVideo.id(inAddonID: meta.id)
        ctx.isExactVideo = youTubeID != nil
        let prefs = StreamPreferences.from(AppSettings.shared)
        StreamEngine.torrentsPlayable = canPlayTorrents
        let streams = YouTubeVideo.tidy(streams, videoID: youTubeID)
        return await Task.detached(priority: .userInitiated) { [ctx] in
            StreamEngine.rank(streams, context: ctx, preferences: prefs)
        }.value
    }

    /// Fetches from every addon and ranks; used for next-episode chaining where no UI is watching.
    static func loadRanked(meta: MetaItem, video: Video?) async -> RankedStreams {
        let meta = await TMDB.withIMDb(meta)
        let target = streamTarget(meta: meta, video: video)
        var all: [AddonStream] = embeddedStreams(meta: meta, video: video), asked = 0, failed = 0
        async let original = findOriginalLanguage(of: meta)
        for await batch in AddonStore.shared.streams(type: target.type, id: target.id, meta: meta, video: video) {
            all += batch.streams
            asked += 1
            if batch.error != nil { failed += 1 }
        }
        _ = await original
        var ranked = await rank(all, meta: meta, video: video)
        (ranked.asked, ranked.failed) = (asked, failed)
        return ranked
    }

    /// What a title was made in decides where a source stands that doesn't say its language. True when it is news.
    @discardableResult
    static func findOriginalLanguage(of meta: MetaItem) async -> Bool {
        guard !isAnime(meta), !AppSettings.shared.preferredLanguages.isEmpty, OriginalLanguage.found(meta.id) == nil else { return false }
        return await OriginalLanguage.find(meta.id, imdb: meta.imdb, isSeries: meta.isSeries, tmdbKey: TMDB.key) != nil
    }

    /// Streams some addons embed directly in the meta's videos.
    static func embeddedStreams(meta: MetaItem, video: Video?) -> [AddonStream] {
        let list = video?.streams ?? (meta.videos?.count == 1 ? meta.videos?.first?.streams : nil) ?? []
        return list.enumerated().map { i, s in
            var s = s
            if s.addonName.isEmpty { s.addonName = "Included"; s.addonId = "embedded" }
            s.addonReturnIdx = i
            return s
        }
    }

    static func canPlay(_ stream: AddonStream) -> Bool {
        stream.url != nil || stream.ytId != nil || (stream.infoHash != nil && canPlayTorrents)
    }

    private static var canPlayTorrents: Bool {
        DebridStore.shared.hasLinked || canGoWithoutDebrid
    }

    /// Why a torrent can't be played.
    static var noWayForTorrents: StreamResolveError {
        KidsGate.isActive ? .askAGrownUp : TorrentEngine.onlyDebrid ? .onlyDebrid : .needsStreamingServer
    }
    /// A streaming server or the device itself may play torrents. The switch is for both (BUG 783).
    static var canGoWithoutDebrid: Bool {
        !TorrentEngine.onlyDebrid && TorrentEngine.isOn && (AppSettings.shared.streamingServerBase != nil || TorrentEngine.shared.canPlay)
    }

    /// Worth a tap. Torrents count on mobile data, too: the answer then says that they wait for Wi-Fi.
    static func canTry(_ stream: AddonStream) -> Bool {
        canPlay(stream) || (stream.infoHash != nil && TorrentEngine.isOn)
    }

    enum TorrentWay { case debrid, server, own }

    /// Who plays a torrent. With a debrid service linked it is only ever debrid: a server at home and the device itself
    /// both show other people the home's address, so that takes a yes for this one video.
    nonisolated static func way(debrid: Bool, server: Bool, own: Bool, withoutDebrid: Bool, onlyDebrid: Bool, isChild: Bool = false) -> TorrentWay? {
        // That yes is a grown-up's (BUG 747).
        if debrid, !withoutDebrid || onlyDebrid || isChild { return .debrid }
        if onlyDebrid { return nil }
        return server ? .server : own ? .own : nil
    }

    // MARK: Resolving

    private struct CreateResponse: Decodable { let guessedFileIdx: Int? }

    /// `withoutDebrid`: somebody chose to play this one around the linked services. Throws a `DebridStop` when those don't play it.
    static func resolve(_ stream: AddonStream, video: Video? = nil,
                        withoutDebrid: Bool = false, keys: DebridStore? = nil) async throws -> (url: URL, headers: [String: String]) {
        let debrid = keys ?? .shared
        let headers = stream.behaviorHints?.requestHeaders ?? [:]
        let hasDebrid = debrid.hasLinked
        // An addon's "download it on debrid" link only plays a notice, so the linked services are asked themselves.
        let onlyNotice = stream.infoHash != nil && hasDebrid && StreamEngine.hasUncachedMarker(stream)
        if let s = stream.url, !onlyNotice {
            if let u = URL(string: s) ?? s.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed).flatMap(URL.init(string:)) {
                if hasDebrid, !StreamEngine.parse(stream).cachedSlugs.isEmpty { debrid.remember(u) }
                return (u, headers)
            }
            throw StreamResolveError.unplayable
        }
        if let hash = stream.infoHash?.lowercased() {
            let base = AppSettings.shared.streamingServerBase
            let way = way(debrid: hasDebrid, server: base != nil && TorrentEngine.isOn, own: TorrentEngine.isOn,
                          withoutDebrid: withoutDebrid, onlyDebrid: TorrentEngine.onlyDebrid, isChild: KidsGate.isActive)
            if way == .debrid {
                let hint = DebridFileHint(fileIdx: stream.fileIdx, fileName: stream.behaviorHints?.filename,
                                          season: video?.season, episode: video?.episode)
                let link = try await debrid.resolve(hash: hash, hint: hint,
                                                    preferring: StreamEngine.parse(stream).cachedSlugs)
                return (link.url, [:])
            }
            if way == .own {
                return (try await TorrentEngine.shared.open(stream, hash: hash, video: video, agreed: withoutDebrid && !KidsGate.isActive), [:])
            }
            guard way == .server, let base else {
                throw noWayForTorrents
            }
            // The same question as on the device: others see who fetches it there too.
            if let missing = TorrentEngine.missingYes(agreed: withoutDebrid && !KidsGate.isActive) { throw missing }
            let trackers = (stream.sources ?? []).filter { $0.hasPrefix("tracker:") }
            var idx = stream.fileIdx
            if let createURL = URL(string: "\(base)/\(hash)/create") {
                let body: [String: Any] = [
                    "torrent": ["infoHash": hash],
                    "peerSearch": ["sources": ["dht:\(hash)"] + trackers, "min": 40, "max": 200],
                    "guessFileIdx": [:] as [String: Any],
                ]
                if let r = try? await HTTP.postJSON(CreateResponse.self, createURL, body: body), idx == nil {
                    idx = r.guessedFileIdx
                }
            }
            var s = "\(base)/\(hash)/\(idx ?? 0)"
            if !trackers.isEmpty {
                s += "?" + trackers.map { "tr=" + $0.stremioPathEncoded }.joined(separator: "&")
            }
            guard let u = URL(string: s) else { throw StreamResolveError.unplayable }
            return (u, [:])
        }
        if let page = stream.ytId.flatMap(YouTubeVideo.page) { return (page, [:]) }
        if let e = stream.externalUrl, let u = URL(string: e) { throw StreamResolveError.external(u) }
        throw StreamResolveError.unplayable
    }

    // MARK: Requests

    /// `automatic` marks a pick the app made itself (auto-select, next episode): if it fails to
    /// resolve, the next few ranked sources are tried before giving up.
    static func request(meta: MetaItem, video: Video?, pick first: ScoredStream, ranked: RankedStreams,
                        subtitles: [SubtitleTrack], automatic: Bool = false, withoutDebrid: Bool = false,
                        startOver: Bool = false, from search: StreamPickerModel? = nil) async throws -> PlaybackRequest {
        var pick = first
        var resolvedPick: (url: URL, headers: [String: String])?
        var stop: DebridStop?
        do {
            resolvedPick = try await resolve(pick.stream, video: video, withoutDebrid: withoutDebrid)
        } catch let failure {
            if failure is CancellationError { throw failure }
            if case StreamResolveError.external = failure { throw failure }
            stop = automatic ? failure as? DebridStop : nil
            let goesOn = automatic && AppSettings.shared.tryNextSourceOnFail
            let others = ranked.all.filter {
                goesOn && $0.id != first.id && canPlay($0.stream) && ranked.wish.keepsVoice($0.parsed.voice) && !(stop?.isDown == true && $0.stream.isBareTorrent)
            }.prefix(4)
            for candidate in others {
                if let r = try? await resolve(candidate.stream, video: video) {
                    pick = candidate
                    resolvedPick = r
                    break
                }
            }
            if resolvedPick != nil { stop = nil } else if stop == nil { throw failure }
        }
        // Nobody is watching the list here, so the player itself says that debrid didn't play it.
        if stop != nil { resolvedPick = URL(string: "about:blank").map { ($0, [:]) } }
        guard let resolved = resolvedPick else { throw StreamResolveError.unplayable }
        let media = mediaRef(meta: meta, video: video)
        let resume = AppSettings.shared.resumePlayback && !startOver
            ? LibraryStore.shared.resumePoint(metaId: meta.id, videoId: media.videoId)?.position : nil

        var subs = pick.stream.subtitles ?? []
        let known = Set(subs.map(\.url))
        subs += subtitles.filter { !known.contains($0.url) }

        let current = pick.id
        func alternates(_ ranked: RankedStreams) -> [PlaybackSource] {
            let playable = ranked.all.filter { canPlay($0.stream) }
            // What plays is always among them, and so are other voices to change to by hand.
            let more = playable.dropFirst(40), others = Set(more.filter { !ranked.wish.keepsVoice($0.parsed.voice) }.prefix(10).map(\.id))
            return (playable.prefix(40) + more.filter { $0.id == current || others.contains($0.id) }).map { s in
                PlaybackSource(id: s.id, title: s.headline, detail: s.detailLine(forChild: KidsGate.isActive), isCurrent: s.id == current, isTorrent: s.stream.isBareTorrent, voice: s.parsed.voice) { withoutDebrid in
                    try await resolve(s.stream, video: video, withoutDebrid: withoutDebrid)
                }
            }
        }

        var req = PlaybackRequest(url: resolved.url, headers: resolved.headers, title: meta.name)
        if let video {
            req.subtitle = [video.episodeTag, video.title].compactMap { $0 }.joined(separator: " — ").nilIfEmpty
        } else {
            req.subtitle = meta.year
        }
        req.artwork = meta.heroBackgroundURL ?? meta.posterURL
        req.resumeAt = resume
        // A special can really be a clip of two minutes, whatever the show's usual length is.
        let told = video?.season == 0 ? nil : DownloadChoice.toldMinutes(meta).map { $0 * 60 }
        req.expectedLength = [told, LibraryStore.shared.resumePoint(metaId: meta.id, videoId: media.videoId)?.duration].compactMap { $0 }.max()
        req.media = media
        req.externalSubtitles = subs
        req.debridStop = stop
        req.sources = alternates(ranked)
        if let search, !search.hasAllAnswers {
            req.laterSources = { (alternates(search.ranked), search.hasAllAnswers || !search.isLoading) }
        }
        if let video, meta.video(after: video.id, skipping: !TogetherStore.shared.isGuest) != nil {
            let previous = pick.stream
            AnimeFiller.learnWhilePlaying(meta)
            // Looked at again when it is asked for: the filler marks can come while this one plays.
            req.nextEpisodeId = { meta.video(after: video.id, skipping: !TogetherStore.shared.isGuest)?.id }
            req.nextEpisode = {
                guard let next = meta.video(after: video.id, skipping: !TogetherStore.shared.isGuest) else { return nil }
                guard let found = try await self.request(meta: meta, episode: next, previous: previous) else { throw NextEpisodeProblem.notFound }
                return found
            }
        }
        if let video, let all = meta.videos, all.count > 1 {
            let previous = pick.stream
            let art = [meta.heroBackgroundURL, meta.posterURL].compactMap { $0 }
            req.episodes = all.filter { $0.episode != nil }.map { episode in
                PlaybackEpisode(id: episode.id, season: episode.season ?? 1,
                                title: [episode.episode.map { "\($0)." }, episode.title ?? "Episode"].compactMap { $0 }.joined(separator: " "),
                                detail: episode.released.map { String($0.prefix(10)) }, isCurrent: episode.id == video.id,
                                video: episode, art: art) {
                    try await self.request(meta: meta, episode: episode, previous: previous)
                }
            }
        }
        return req
    }

    /// Finds and prepares the stream for one episode, close to what was playing before.
    static func request(meta: MetaItem, episode next: Video, previous: AddonStream?) async throws -> PlaybackRequest? {
        let model = StreamPickerModel(meta: meta, video: next)
        Task { await model.load() }
        let favorite = previous.map { StreamPickerModel.Favorite(group: $0.behaviorHints?.bingeGroup, addon: $0.addonId) } ?? favorite(of: meta.id)
        guard let pick = await model.autoPick(favorite: AppSettings.shared.keepSameSource ? favorite : nil) else {
            if let lack = model.voiceLack { throw NextEpisodeProblem.otherVoice(lack) }
            return nil
        }
        await model.waitForSubtitles()
        return try? await request(meta: meta, video: next, pick: pick, ranked: model.ranked, subtitles: model.subtitles, automatic: true, from: model)
    }

    /// The release a show was last watched in, else another one of the same addon.
    static func same(as favorite: StreamPickerModel.Favorite?, in playable: [ScoredStream]) -> ScoredStream? {
        guard let favorite else { return nil }
        return playable.first { favorite.group != nil && $0.stream.behaviorHints?.bingeGroup == favorite.group }
            ?? playable.first { $0.stream.addonId == favorite.addon && $0.isCached }
            ?? playable.first { $0.stream.addonId == favorite.addon }
    }

    /// The source the user picked for a show, while "Keep the same source" is on.
    static func favorite(of metaId: String) -> StreamPickerModel.Favorite? {
        guard AppSettings.shared.keepSameSource, let entry = LibraryStore.shared.entry(metaId), let addon = entry.preferredAddonId else { return nil }
        return StreamPickerModel.Favorite(group: entry.preferredBingeGroup, addon: addon)
    }
}

extension AddonStream {
    /// No address of its own, so only debrid, a streaming server or the device itself can play it.
    var isBareTorrent: Bool { url == nil && infoHash != nil }
}
