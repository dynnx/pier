import UIKit

/// Connects the player to the library, the stream engine, subtitles, skip segments and the scrobblers.
/// Call `PlaybackCoordinator.install()` once at launch.
@MainActor
enum PlaybackCoordinator {
    /// Position last reported for each request, to tell a pause (same position again) from progress.
    private static var lastPosition: [UUID: Double] = [:]
    private static var started: Set<UUID> = []

    nonisolated static func install() {
        PlayerHooks.resumePosition = { request in await resumePosition(for: request) }
        PlayerHooks.reportProgress = { request, position, duration, finished in
            forThem { progress(request, position: position, duration: duration, finished: finished) }
        }
        PlayerHooks.savePlace = { request, position, duration in
            forThem {
                guard let item = counted(request) else { return }
                LibraryStore.shared.saveProgress(item: item, episode: request.episode, position: position, duration: duration, episodes: request.episodes)
            }
        }
        PlayerHooks.playbackStarted = { request in
            forThem { playbackStarted(request) }
        }
        PlayerHooks.playbackStopped = { request, position, duration in
            forThem { await playbackStopped(request, position: position, duration: duration) }
        }
        PlayerHooks.nextEpisode = { request in await nextEpisode(after: request) }
        PlayerHooks.requestForEpisode = { request, episode in await self.request(for: episode, from: request) }
        PlayerHooks.alternativeStreams = { request in await alternatives(for: request) }
        PlayerHooks.externalSubtitles = { request in await externalSubtitles(for: request) }
        PlayerHooks.skipSegments = { request, duration in
            if let id = request.youtubeID, duration > 0 {
                return await SponsorBlock.spans(videoID: id).map { SkipSegment(kind: .sponsor, start: $0.start, end: $0.end) }
            }
            guard request.kind == .video, request.item != nil, duration > 0 else { return [] }
            return await SkipSegmentService.segments(for: request, duration: duration)
        }
    }

    /// Runs a moment later, but not when another profile is open by then.
    nonisolated private static func forThem(_ work: @escaping @MainActor () async -> Void) {
        let profile = AppSettings.shared.activeProfileID
        Task { @MainActor in
            if AppSettings.shared.activeProfileID == profile { await work() }
        }
    }

    /// Live channels, music, trailers and loose URLs leave no trace in the library or on the trackers.
    private static func tracked(_ request: PlaybackRequest) -> MediaItem? {
        request.kind == .video ? request.item : nil
    }

    /// The same for what is kept: a channel somebody made leaves no trace either, unless they want it to count.
    private static func counted(_ request: PlaybackRequest) -> MediaItem? { request.own?.count == false ? nil : tracked(request) }

    /// Whether an episode of the playing show is watched, for ticks in the player's episode list.
    static func isEpisodeWatched(_ request: PlaybackRequest, _ episode: Episode) -> Bool {
        guard let item = request.item else { return false }
        return LibraryStore.shared.isWatched(item: item, episode: episode)
    }

    // MARK: Library and scrobbling

    static func resumePosition(for request: PlaybackRequest) async -> Double? {
        guard let item = counted(request) else { return nil }
        if let saved = LibraryStore.shared.progress(for: item, episodeID: request.episode?.id), saved.position > 0 {
            // Something is saved here: honor it, including "practically finished, start again".
            return LibraryStore.shared.resumePosition(for: item, episodeID: request.episode?.id, minutes: request.episode?.runtimeMinutes)
        }
        let onTrakt = TraktService.shared.isConnected, onSimkl = SimklService.shared.isConnected
        guard onTrakt || onSimkl else { return nil }
        // Trakt or Simkl may know a position from another device; do not hold the picture for a slow answer.
        return await withTaskGroup(of: Double?.self) { group in
            group.addTask {
                if onTrakt, let place = await TraktService.shared.resumePosition(for: request) { return place }
                guard onSimkl, let fraction = await SimklService.shared.resumeFraction(item: item, episode: request.episode) else { return nil }
                let minutes = request.episode == nil ? item.runtimeMinutes : request.episode?.runtimeMinutes
                return fraction * (minutes.map { Double($0) * 60 } ?? (request.episode == nil ? TrackerMerge.movieSeconds : TrackerMerge.episodeSeconds))
            }
            group.addTask { try? await Task.sleep(for: .milliseconds(1500)); return nil }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
    }

    private static func progress(_ request: PlaybackRequest, position: Double, duration: Double, finished: Bool) {
        guard let item = counted(request) else { return }
        LibraryStore.shared.saveProgress(item: item, episode: request.episode, position: position, duration: duration,
                                         episodes: request.episodes)
        if !finished { tellIfUnsaved(item) }
        let stationary = lastPosition[request.id].map { abs($0 - position) < 0.5 } ?? false
        lastPosition[request.id] = position
        if stationary && !finished {
            IntegrationPlayback.paused(request, position: position, duration: duration)
        } else {
            IntegrationPlayback.progress(request, position: position, duration: duration, finished: finished)
        }
    }

    /// "Storage is full" for the title that plays, once.
    private static func tellIfUnsaved(_ item: MediaItem) {
        let library = LibraryStore.shared
        // Nothing of it waits to be saved in the first seconds, and nobody sees a notice while Pier isn't in front.
        guard library.isUnsaved, UIApplication.shared.applicationState == .active,
              let notice = UnsavedPlace.takeNotice(item.id, isFull: LibraryFile.isFull, again: { library.saveNow(); return LibraryFile.isFull }) else { return }
        InAppBanners.shared.show(InAppBanner(id: NoticeLog.unsaved, symbol: "exclamationmark.triangle.fill", title: item.title, message: notice))
    }

    private static func playbackStarted(_ request: PlaybackRequest) {
        guard let item = counted(request), started.insert(request.id).inserted else { return }
        if !request.episodes.isEmpty { LibraryStore.shared.registerEpisodes(for: item, episodes: request.episodes) }
        // Started without its page: the filler marks come while it plays, long before the next episode is looked for.
        if SkipFiller.isOn || TogetherStore.shared.isInRoom, item.isAnimeID, request.episode != nil { Task { _ = try? await AnimeService.detail(for: item) } }
        // Scrobbling starts with the first progress report, which carries the duration the trackers need.
        if let stream = PlayStreamCache.shared.stream(for: request) { PlaySourceMemory.remember(stream, for: item) }
    }

    private static func playbackStopped(_ request: PlaybackRequest, position: Double, duration: Double) async {
        lastPosition[request.id] = nil
        started.remove(request.id)
        guard let item = counted(request) else { return }
        IntegrationPlayback.stopped(request, position: position, duration: duration)
        guard duration > 0 else { return }
        LibraryStore.shared.saveProgress(item: item, episode: request.episode, position: position, duration: duration,
                                         isFinal: true, episodes: request.episodes)
        await LibraryStore.shared.flush()
    }

    // MARK: Episodes

    static func nextEpisode(after request: PlaybackRequest) async -> PlaybackRequest? {
        PlayerHooks.lack = nil
        if let own = request.own {
            guard case .plays(let next) = await OwnChannelPlayback.next(after: own) else { return nil }
            return next
        }
        guard let item = tracked(request), let current = request.episode else { return nil }
        var episodes = request.episodes
        if episodes.isEmpty { episodes = await PlayEngine.episodes(for: item) }
        guard let next = PlayEngine.nextEpisode(after: current, in: episodes) else { return nil }
        return await self.request(for: next, item: item, episodes: episodes, from: request)
    }

    static func request(for episode: Episode, from request: PlaybackRequest) async -> PlaybackRequest? {
        PlayerHooks.lack = nil
        guard let item = tracked(request) else { return nil }
        var episodes = request.episodes
        if episodes.isEmpty { episodes = await PlayEngine.episodes(for: item) }
        return await self.request(for: episode, item: item, episodes: episodes, from: request)
    }

    /// Another episode of the show that is playing, from the same kind of source: the same server when a media
    /// server is playing, else the same release line (`bingeGroup`) or remembered source through the addons.
    private static func request(for episode: Episode, item: MediaItem, episodes: [Episode],
                                from request: PlaybackRequest) async -> PlaybackRequest? {
        let fromServer = MediaServerStore.shared.isServerPlayback(request)
        if let stream = PlayStreamCache.shared.stream(for: request) { PlaySourceMemory.remember(stream, for: item) }
        return await PlayEngine.autoRequest(item: item, episode: episode, episodes: episodes, continuing: continuedGroup(request),
                                            preferServer: fromServer)
    }

    /// The release line to stay on, unless the viewer turned source continuity off.
    private static func continuedGroup(_ request: PlaybackRequest) -> String? {
        AppSettings.shared[.playKeepSource] ? request.bingeGroup : nil
    }

    // MARK: Streams

    static func alternatives(for request: PlaybackRequest) async -> [StreamChoice] {
        guard let item = tracked(request) else { return [] }
        var choices: [StreamChoice] = []
        if MediaServerStore.shared.hasServers {
            choices = await MediaServerStore.shared.streamChoices(for: request)
        }
        guard !item.id.hasPrefix(MediaServerEntry.idPrefix) else { return choices }

        let episode = request.episode
        let episodes = request.episodes
        let memory = PlaySourceMemory.continuing(item)
        let group = continuedGroup(request)
        let feed = PlayStreamCache.shared.feed(for: item, episode: episode)
        let collection = await feed.waitUntilSettled(timeout: 20) { collection in
            PlayEngine.autoCandidates(in: collection, continuing: group, memory: memory)
        }
        let current = PlayStreamCache.shared.stream(for: request)
        let ranks = PlayEngine.autoCandidates(in: collection, continuing: group, memory: memory)
        var ranked = ranks + PlayEngine.autoCandidates(in: collection, continuing: group, memory: memory, excluding: Set(ranks.map(\.id)), anyVoice: true)
        if let current, !ranked.contains(where: { $0.id == current.id }) { ranked.insert(current, at: 0) }
        choices += ranked.map { stream in
            StreamChoice(id: stream.id, title: stream.titleLine, detail: stream.shownDetail, isCurrent: stream.id == current?.id, resolve: {
                try await PlayEngine.resolve(stream, item: item, episode: episode, episodes: episodes)
            }, resolveWithoutDebrid: {
                try await PlayEngine.resolve(stream, item: item, episode: episode, episodes: episodes, withoutDebrid: true)
            }, isTorrent: stream.isTorrent, voice: stream.facts.voice)
        }
        return choices
    }

    static func externalSubtitles(for request: PlaybackRequest) async -> [SubtitleOffer] {
        guard request.kind == .video, request.item != nil else { return [] }
        var hints = PlayStreamCache.shared.stream(for: request).map { SubtitleStreamHints(stream: $0.offer) } ?? SubtitleStreamHints()
        if let filename = StreamResolver.filename(for: request) { hints.filename = filename }
        return await SubtitleService.subtitles(for: request, addons: AddonStore.shared.enabledAddons, hints: hints)
    }
}
