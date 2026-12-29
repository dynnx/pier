import Foundation

/// Fans playback and library changes out to every linked tracker.
///
/// The library store calls in from the two places it already records state (progress reports and
/// watched / watchlist changes), so the player needs to know nothing about trackers. Every call
/// returns at once; network work runs in the background and failures never reach playback.
@MainActor
final class TrackerHub {
    static let shared = TrackerHub()

    private struct Active {
        var target: TrackerTarget
        /// Whose accounts heard that it plays. They hear the rest of it too, whoever is watching by then.
        var who: Who
        /// True while the trackers believe this title is playing.
        var playing: Bool
        var percent: Double
    }

    /// The player reports every 5 seconds while playing and goes quiet when paused, so a gap
    /// this long is treated as a pause.
    private static let pauseAfter: Duration = .seconds(13)
    /// Clips shorter than this (trailers, stubs) aren't worth a scrobble.
    private static let minimumDuration: Double = 150

    private var active: Active?
    private var watchdog: Task<Void, Never>?
    private var lastFinished: (key: String, space: ProfileSpace, at: Date)?

    private var trakt: TraktStore { .shared }
    private var simkl: SimklStore { .shared }
    private var anilist: AniListStore { .shared }
    private var mal: MALStore { .shared }

    private init() {}

    /// Any tracker signed in.
    var hasLinked: Bool { trakt.isConnected || simkl.isConnected || anilist.isConnected || mal.isConnected }
    var linkedNames: [String] {
        var out: [String] = []
        if trakt.isConnected { out.append("Trakt") }
        if simkl.isConnected { out.append("Simkl") }
        if anilist.isConnected { out.append("AniList") }
        if mal.isConnected { out.append("MyAnimeList") }
        return out
    }

    private var scrobbles: Bool {
        (trakt.isConnected && trakt.scrobbleEnabled) || (simkl.isConnected && simkl.scrobbleEnabled)
    }

    /// Called once shortly after launch: refreshes what the trackers know.
    func appLaunched() {
        sendWaiting()
        Task { await trakt.syncIfStale() }
        Task { await simkl.syncIfStale() }
        Task { await AniListLibrary.shared.refreshIfStale() }
    }

    private static func percent(_ position: Double, _ duration: Double) -> Double {
        duration > 0 ? min(max(position / duration * 100, 0), 100) : 0
    }

    // MARK: Playback

    func playbackStarted(media: MediaRef, position: Double, duration: Double) {
        guard scrobbles, duration >= Self.minimumDuration, let target = TrackerTarget(media: media) else { return }
        let pct = Self.percent(position, duration)
        if let old = active, old.target.key != target.key || !isTheirs(old), old.playing {
            send(.pause, old.target, old.percent, to: old.who)
        }
        let who = Who(self)
        active = Active(target: target, who: who, playing: true, percent: pct)
        send(.start, target, pct, to: who)
        armWatchdog()
    }

    /// Progress while playing. Starts (or resumes) the scrobble when needed; otherwise only keeps the session alive.
    func playbackProgress(media: MediaRef, position: Double, duration: Double) {
        guard scrobbles, duration >= Self.minimumDuration, let target = TrackerTarget(media: media) else { return }
        guard var current = active, current.target.key == target.key, current.playing, isTheirs(current) else {
            playbackStarted(media: media, position: position, duration: duration)
            return
        }
        current.percent = Self.percent(position, duration)
        active = current
        armWatchdog()
    }

    func playbackPaused(media: MediaRef, position: Double, duration: Double) {
        guard var current = active, current.playing, let target = TrackerTarget(media: media),
              current.target.key == target.key else { return }
        watchdog?.cancel()
        current.playing = false
        current.percent = Self.percent(position, duration)
        active = current
        send(.pause, target, current.percent, to: current.who)
    }

    /// The player closed or moved on. `finished` means the title counts as watched.
    func playbackStopped(media: MediaRef, position: Double, duration: Double, finished: Bool = false) {
        watchdog?.cancel()
        guard let target = TrackerTarget(media: media) else { active = nil; return }
        let told = active.flatMap { $0.target.key == target.key ? $0.who : nil }
        if told != nil { active = nil }
        let pct = Self.percent(position, duration)

        if finished {
            // Advancing to the next episode and closing the player can both report the same finish.
            if let last = lastFinished, last.key == target.key, last.space == .current, Date().timeIntervalSince(last.at) < 120 { return }
            lastFinished = (target.key, .current, Date())
            finish(target)
        } else if let told, pct >= 1 {
            send(.pause, target, pct, to: told)
        }
    }

    private func armWatchdog() {
        watchdog?.cancel()
        watchdog = Task { [weak self] in
            try? await Task.sleep(for: Self.pauseAfter)
            guard !Task.isCancelled, let self, var current = self.active, current.playing else { return }
            current.playing = false
            self.active = current
            self.send(.pause, current.target, current.percent, to: current.who)
        }
    }

    private enum Action { case start, pause }

    /// Still for whoever is watching now.
    private func isTheirs(_ playing: Active) -> Bool { playing.who.trakt === trakt && playing.who.simkl === simkl }

    /// `who` is settled before this is on its way: a moment later somebody else may be watching (BUG 988).
    private func send(_ action: Action, _ target: TrackerTarget, _ percent: Double, to who: Who) {
        let trakt = who.trakt, simkl = who.simkl
        if trakt.isConnected, trakt.scrobbleEnabled, trakt.canTrack(target) {
            Task { _ = await trakt.scrobble(action == .start ? .start : .pause, target: target, progress: percent) }
        }
        if simkl.isConnected, simkl.scrobbleEnabled, simkl.canTrack(target) {
            Task { await simkl.scrobble(action == .start ? .start : .pause, target: target, progress: percent) }
        }
    }

    /// A finished title: stop the scrobble (which writes history) and fall back to a direct history
    /// write if the stop didn't land, then move anime list progress forward.
    private func finish(_ target: TrackerTarget) {
        // Whoever watched it, even if someone else picks up the phone before it is sent.
        let at = Date(), space = ProfileSpace.current, trakt = trakt, simkl = simkl
        sender.note([target.key], watched: true, in: space, at: at)
        TrackerOutbox.update(space) { $0.removeUnwatched([target.key]) }
        if trakt.isConnected, trakt.scrobbleEnabled, trakt.canTrack(target) {
            tell(.trakt, true, [target], at: at, space: space) { targets in
                if await trakt.scrobble(.stop, target: target, progress: 100) == .failed { _ = try await trakt.sendWatched(true, targets: targets, at: at) }
            }
        }
        if simkl.isConnected, simkl.scrobbleEnabled, simkl.canTrack(target) {
            tell(.simkl, true, [target], at: at, space: space) { targets in
                if await !simkl.scrobble(.stop, target: target, progress: 100) { _ = try await simkl.sendWatched(true, targets: targets, at: at) }
            }
        }
        advanceAnime([target], at: at, space: space)
    }

    // MARK: Without a connection

    /// Tells the service of whoever is watching now.
    private func tell(_ service: TrackerOutbox.Service, _ watched: Bool, _ targets: [TrackerTarget], at: Date, space: ProfileSpace,
                      send: @escaping @MainActor ([TrackerTarget]) async throws -> Void) {
        let who = Who(self)
        let account = who.name(service)
        sender.tell(service, watched, targets, at: at, in: space, account: account, isAccount: {
            who.isOn(service) && (account == nil || who.name(service) == account)
        }, send: send)
    }

    /// The accounts of one person, also once somebody else is watching.
    @MainActor private struct Who {
        let trakt: TraktStore, simkl: SimklStore, anilist: AniListStore, mal: MALStore
        init(_ hub: TrackerHub) { trakt = hub.trakt; simkl = hub.simkl; anilist = hub.anilist; mal = hub.mal }

        func isOn(_ service: TrackerOutbox.Service) -> Bool {
            switch service {
            case .trakt: trakt.isConnected
            case .simkl: simkl.isConnected
            case .aniList: anilist.isConnected && anilist.syncEnabled
            case .myAnimeList: mal.isConnected && mal.syncEnabled
            }
        }
        func name(_ service: TrackerOutbox.Service) -> String? {
            switch service {
            case .trakt: trakt.username?.lowercased()
            case .simkl: simkl.username?.lowercased()
            case .aniList: anilist.username?.lowercased()
            case .myAnimeList: mal.username?.lowercased()
            }
        }
        func send(_ service: TrackerOutbox.Service, _ on: Bool, _ target: TrackerTarget, at: Date) async throws {
            switch service {
            case .trakt: _ = try await trakt.sendWatched(on, targets: [target], at: at)
            case .simkl: _ = try await simkl.sendWatched(on, targets: [target], at: at)
            // These lists only ever go up.
            case .aniList: if on, try await !anilist.sendWatched(target: target, episode: target.listEpisode) { throw TrackerError.rejected("") }
            case .myAnimeList: if on, try await !mal.sendWatched(target: target, episode: target.listEpisode) { throw TrackerError.rejected("") }
            }
        }
    }

    /// Sends what was done without a connection, oldest first.
    func sendWaiting() {
        let space = ProfileSpace.current, who = Who(self)
        guard !TrackerOutbox.read(space).isEmpty else { return }
        TrackerOutbox.update(space) { box in for service in TrackerOutbox.Service.allCases { box.keepOnly(service, of: who.name(service)) } }
        Task { await who.trakt.sendWatchlist() }
        Task {
            await sender.send(space, canSend: { item in
                who.isOn(item.service) && (item.account == nil || item.account == who.name(item.service))
            }, watched: { item in
                try await who.send(item.service, item.isUnwatched != true, item.target, at: item.at)
            }, unwatched: { item in
                try? await who.send(item.service, false, item.target, at: Date())
            })
        }
    }
    private let sender = TrackerSender()

    enum AnimeList { case aniList, myAnimeList }

    /// Sends the furthest episode watched of every anime in the library to one list. Progress there never goes down.
    func sendAnime(to list: AnimeList) async -> (sent: Int, failed: Int) {
        // One person's titles, for that person's account. Once somebody else is watching, or it is another account, it stops.
        let space = ProfileSpace.current, who = Who(self), service = list == .aniList ? TrackerOutbox.Service.aniList : .myAnimeList
        let account = who.name(service)
        guard who.isOn(service) else { return (0, 0) }
        var sent = 0, failed = 0
        for entry in LibraryStore.shared.entries.values.sorted(by: { ($0.lastWatched ?? .distantPast) > ($1.lastWatched ?? .distantPast) }).prefix(60) {
            let far = entry.watched.compactMap { TrackerTarget(meta: entry.meta, videoId: $0) }.filter { $0.animeId != nil }
                .map { (target: $0, episode: $0.kind == .movie ? 1 : $0.episode ?? 0) }.max { $0.episode < $1.episode }
            guard let far, far.episode > 0 else { continue }
            guard space == .current, who.isOn(service), who.name(service) == account else { break }
            let done = list == .aniList ? await who.anilist.markWatched(target: far.target, episode: far.episode)
                : await who.mal.markWatched(target: far.target, episode: far.episode)
            if done { sent += 1 } else { failed += 1 }
        }
        return (sent, failed)
    }

    private func advanceAnime(_ targets: [TrackerTarget], at: Date, space: ProfileSpace) {
        // One write per title: the furthest episode among those just watched.
        var furthest: [String: (target: TrackerTarget, episode: Int)] = [:]
        for t in targets where t.animeId != nil {
            let n = t.listEpisode
            if n > (furthest[t.metaId]?.episode ?? 0) { furthest[t.metaId] = (t, n) }
        }
        for (_, item) in furthest {
            if anilist.isConnected, anilist.syncEnabled, anilist.canTrack(item.target) {
                let anilist = anilist
                tell(.aniList, true, [item.target], at: at, space: space) { for t in $0 { _ = try await anilist.sendWatched(target: t, episode: t.listEpisode) } }
            }
            if mal.isConnected, mal.syncEnabled, mal.canTrack(item.target) {
                let mal = mal
                tell(.myAnimeList, true, [item.target], at: at, space: space) { for t in $0 { _ = try await mal.sendWatched(target: t, episode: t.listEpisode) } }
            }
        }
    }

    // MARK: Library

    /// Episodes or a film were marked watched (or unwatched) by hand.
    func markedWatched(meta: MetaItem, videoIds: [String], watched: Bool = true) {
        guard hasLinked else { return }
        let targets = videoIds.compactMap { TrackerTarget(meta: meta, videoId: $0) }
        guard !targets.isEmpty else { return }
        let at = Date(), space = ProfileSpace.current, trakt = trakt, simkl = simkl
        let keys = Set(targets.map(\.key))
        sender.note(keys, watched: watched, in: space, at: at)
        TrackerOutbox.update(space) { box in
            if watched { box.removeUnwatched(keys) } else { for service in TrackerOutbox.Service.allCases { box.remove(service, keys: keys) } }
        }
        if trakt.isConnected, trakt.scrobbleEnabled {
            tell(.trakt, watched, targets.filter(trakt.canTrack), at: at, space: space) { _ = try await trakt.sendWatched(watched, targets: $0, at: at) }
        }
        if simkl.isConnected, simkl.scrobbleEnabled {
            tell(.simkl, watched, targets.filter(simkl.canTrack), at: at, space: space) { _ = try await simkl.sendWatched(watched, targets: $0, at: at) }
        }
        // Anime lists hold a single progress counter, so only marking watched moves it.
        if watched { advanceAnime(targets, at: at, space: space) }
    }

    /// A single finished item, for callers that hold a `MediaRef`.
    func markedWatched(media: MediaRef) {
        guard let target = TrackerTarget(media: media) else { return }
        finish(target)
    }

    func watchlistChanged(meta: MetaItem, inWatchlist: Bool) {
        guard trakt.isConnected, trakt.syncWatchlist else { return }
        trakt.changeWatchlist(inWatchlist, meta: meta)
    }
}
