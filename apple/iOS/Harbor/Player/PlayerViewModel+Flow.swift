import Foundation
import UIKit

// What happens around a file: skip segments, the end of playback, next episode, source switching,
// live channels and failures.
extension PlayerViewModel {

    // MARK: Skip segments

    /// Fetches provider segments once per item, as soon as the duration is known.
    func loadSegmentsIfNeeded() {
        guard isReady, !isLive, duration > 0, let media else { return }
        let key = "\(media.videoId)@\(Int(duration))"
        guard segmentsKey != key else { return }
        segmentsKey = key
        rebuildSegments()
        let duration = duration
        segmentTask?.cancel()
        segmentTask = Task { [weak self] in
            let lists = await SkipSegments.fetch(media: media, duration: duration)
            guard !Task.isCancelled, let self, self.segmentsKey == key else { return }
            self.providerSegments = lists
            self.rebuildSegments()
        }
    }

    func rebuildSegments() {
        guard !isLive else { return }
        chapterSegments = SkipSegments.fromChapters(chapters, duration: duration)
        segments = SkipSegments.merge(providerSegments + [chapterSegments], duration: duration)
        updateActiveSegment()
    }

    func updateActiveSegment() {
        let segment = isReady && !isNotice ? SkipSegments.active(in: segments, at: position) : nil
        if segment?.id != activeSegment?.id {
            activeSegment = segment
            segmentShownAt = position
        }
        guard let segment, !isScrubbing, !autoSkipped.contains(segment.id) else { return }
        let wanted = switch segment.kind {
        case .recap: settings.autoSkipRecap
        case .outro: settings.autoSkipCredits
        default: settings.autoSkipIntro
        }
        guard wanted else { return }
        autoSkipped.insert(segment.id)
        if segment.kind == .outro {
            // With a next episode the Up Next card takes over; its countdown is skipped too.
            if hasNext, goesOn, sleepTimer != .endOfEpisode { playNext() } else { seek(to: segment.end) }
            return
        }
        seek(to: segment.end)
        showToast(segment.kind == .recap ? "Skipped recap" : "Skipped intro")
    }

    /// 0...1 fill of the skip pill: empty where it appeared, full where the segment ends.
    var segmentProgress: Double {
        guard let segment = activeSegment else { return 0 }
        let start = max(segment.start, segmentShownAt)
        let span = segment.end - SkipSegments.endGuard - start
        guard span > 0 else { return 1 }
        return min(max((position - start) / span, 0), 1)
    }

    func skipActiveSegment() {
        guard let segment = activeSegment else { return }
        autoSkipped.insert(segment.id)
        Haptics.tap()
        if segment.kind == .outro, hasNext {
            playNext()
        } else {
            seek(to: segment.end)
        }
    }

    // MARK: Up next

    func updateUpNext() {
        guard hasNext, duration > 0, !isLoadingNext, !isNotice else { return }
        if position >= upNextTrigger {
            // The filler marks came while this played, and nothing else is out.
            if upNext == nil, let next = request.nextEpisodeId, next() == nil {
                hasNext = false
                nowPlaying.setNextAvailable(false)
                return
            }
            guard upNext == nil, !upNextDismissed, !isScrubbing, !hasEnded else { return }
            let auto = goesOn && sleepTimer != .endOfEpisode
            upNext = UpNext(remaining: auto ? UpNext.countdown : nil)
            if auto { startUpNextCountdown() }
        } else if upNext != nil, position < upNextTrigger - 1 {
            cancelUpNext()
        }
    }

    private func startUpNextCountdown() {
        upNextTask?.cancel()
        upNextTask = Task { [weak self] in
            let step = 0.1
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(100))
                guard !Task.isCancelled, let self, var card = self.upNext, let remaining = card.remaining else { return }
                // The ring only runs while the episode does.
                if self.isPaused && !self.hasEnded || self.panel != nil || self.isScrubbing { continue }
                card.remaining = max(remaining - step, 0)
                self.upNext = card
                if remaining - step <= 0 {
                    self.playNext()
                    return
                }
            }
        }
    }

    func cancelUpNext() {
        upNextTask?.cancel()
        upNext = nil
    }

    /// The next episode isn't wanted any more: one that is being looked up won't start.
    func cancelNext() {
        nextTask?.cancel()
        nextTask = nil
        isLoadingNext = false
    }

    /// The user closed the card: stay on this episode.
    func dismissUpNext() {
        upNextDismissed = true
        cancelNext()
        cancelUpNext()
        Haptics.tap()
    }

    // MARK: End of file

    func playbackEnded() {
        if debridPause != nil { return }
        if waking != nil { brokeWhileWaking = true; return }
        if isLive {
            reconnectLive(reason: "The stream ended.")
            return
        }
        if isNotice {
            // Heard to its end, since it says what is wrong. Then it counts as a source that failed.
            position = place
            return loadFailed("only a notice")
        }
        // A broken connection looks like the end. When debrid itself is gone the video waits for it at this spot.
        if let spot = earlyEndSpot(margin: min(30, duration * 0.1)) {
            position = spot
            if pauseIfDebridIsDown(else: { [weak self] in self?.fileEnded() }) { return }
        }
        fileEnded()
    }

    private func fileEnded() {
        // Shorter than the channel thought: the minute it was joined at lies behind its end.
        if request.own != nil, OwnTune.endedAtOnce(duration: duration, start: request.resumeAt ?? 0) { return playNext() }
        if reloadAfterEarlyEnd() { return }
        // Loading it again didn't help. It did not finish, so it isn't marked watched and the next episode doesn't start.
        if let spot = earlyEndSpot(margin: 30), EarlyEnd.isBroken(at: spot, of: duration, finishedRatio: LibraryStore.finishedRatio) {
            position = spot
            return sourceFailed("loading failed")
        }
        hasEnded = true
        isPaused = true
        if duration > 0 { position = duration }
        UIApplication.shared.isIdleTimerDisabled = false
        reportProgress(force: true)
        updateNowPlaying(force: true)
        syncPiP()
        pip?.playbackStateChanged()
        showControls()
        if sleepTimer == .endOfEpisode {
            setSleepTimer(.off)
            cancelUpNext()
            return
        }
        guard hasNext, !isLoadingNext else { return }
        if goesOn && !upNextDismissed {
            playNext()
        } else if upNext == nil {
            upNext = UpNext(remaining: nil)
        }
    }

    /// mpv reports the end of the file when the connection breaks too, most often after the app slept in the
    /// background (iOS closes its sockets). A film that "ends" well before its last minute did not finish: load
    /// it again where it stood instead of jumping to the end, marking it watched or starting the next episode.
    private func reloadAfterEarlyEnd() -> Bool {
        guard duration > 120, let spot = earlyEndSpot(margin: 30) else { return false }
        if Date().timeIntervalSince(lastEarlyEnd) > 180 { earlyEndReloads = 0 }
        guard earlyEndReloads < 3 else { return false }
        earlyEndReloads += 1
        lastEarlyEnd = Date()
        backgroundPosition = nil
        let staysPaused = isRecentlyBack && pausedWhileAway
        pip?.log("stream ended early at \(Int(spot))s of \(Int(duration))s, reloading (paused: \(staysPaused))")
        beginLoad(url: currentURL, headers: currentHeaders, start: max(spot - 2, 0), paused: staysPaused)
        return true
    }

    private var isRecentlyBack: Bool { Date().timeIntervalSince(returnedAt) < 45 }

    /// Where the video stood when it "ended" more than `margin` seconds before its end.
    private func earlyEndSpot(margin: Double) -> Double? {
        guard !isLive, duration > 0 else { return nil }
        var spot = position
        // Back from the background, mpv may move the position to the end before reporting it: use where it was.
        if isRecentlyBack, let away = backgroundPosition, duration - spot < margin { spot = away }
        return duration - spot > margin ? spot : nil
    }

    // MARK: Next episode

    /// A channel somebody made goes on like any other channel.
    var goesOn: Bool { settings.autoPlayNext || request.own != nil }

    /// Nothing played this title of a channel, so the next one starts. False where that isn't for the channel to decide.
    private func passesOver() -> Bool {
        guard let own = request.own, !OfflineMode.shared.isOn, !isLoadingNext else { return false }
        showToast("No source plays \(title). The next one starts.", for: 4)
        engine?.stop()
        phase = .loading
        request.nextEpisode = { try await OwnChannelPlayer.next(after: own, failed: true) }
        playNext()
        return true
    }

    func playNext() {
        guard let build = request.nextEpisode, !isLoadingNext, !closed, !isCovered else { return }
        isLoadingNext = true
        upNextTask?.cancel()
        nextTask = Task { [weak self] in
            let result: Result<PlaybackRequest?, Error>
            do { result = .success(try await build()) } catch { result = .failure(error) }
            guard let self, !Task.isCancelled, !self.closed else { return }
            self.nextTask = nil
            self.isLoadingNext = false
            let next: PlaybackRequest?
            switch result {
            case .success(let found): next = found
            case .failure(let problem):
                // There is a next episode, so it can still be asked for. Not by itself, or it would go on asking.
                self.cancelUpNext()
                self.upNextDismissed = true
                if self.request.own != nil {
                    // On a channel there is nothing left to go back to.
                    self.request.nextEpisode = nil
                    self.hasNext = false
                    self.fail((problem as? OwnChannelProblem)?.localizedDescription ?? NothingStarts.words(for: problem))
                    return
                }
                self.showToast((problem as? NextEpisodeProblem ?? .notFound).localizedDescription, for: 4)
                return
            }
            guard let next else {
                self.hasNext = false
                self.nowPlaying.setNextAvailable(false)
                self.cancelUpNext()
                self.showToast("That was the last episode")
                return
            }
            self.replace(with: next)
        }
    }

    /// Swaps in a new request without leaving the player: reports the old item, resets per-file
    /// state and loads the new URL.
    func replace(with next: PlaybackRequest) {
        reportEnded(finished: isFinished || position >= upNextTrigger || hasEnded)
        cancelNext()
        for task in [segmentTask, sourceTask, upNextTask, subtitleLoadTask, laterSourcesTask] { task?.cancel() }

        if next.media == nil || next.media?.videoId != request.media?.videoId { picked = HandPicked() }
        if next.media?.metaId != request.media?.metaId { anime4K = .automatic }
        request = next
        updateShaders()
        if abLoopA != nil { clearABLoop() }
        title = next.title
        subtitle = next.subtitle
        artwork = next.artwork ?? artwork
        isLive = next.isLive
        sources = next.sources
        currentSourceID = next.sources.first(where: \.isCurrent)?.id
        switchingSourceID = nil
        externalSubtitles = next.externalSubtitles
        loadingExternalSubtitleID = nil
        channels = next.channelNeighbors
        channelIndex = next.channelIndex
        hasNext = next.nextEpisode != nil
        nowPlaying.setNextAvailable(hasNext)

        duration = 0
        cachedUntil = 0
        audioTracks = []
        subtitleTracks = []
        chapters = []
        segments = []
        providerSegments = []
        chapterSegments = []
        segmentsKey = nil
        activeSegment = nil
        autoSkipped = []
        upNext = nil
        upNextDismissed = false
        pendingSwitch = nil
        triedSourceIDs = []
        liveRetries = 0
        reconnectAttempt = 0
        lastProgressReport = .distantPast
        panel = nil
        if sleepTimer == .endOfEpisode { setSleepTimer(.off) }

        updateMetadata()
        debridMiss = nil
        openRequest()
        takeLaterSources()
    }

    // MARK: Sources

    /// Adds what slower addons found to the list of sources.
    func takeLaterSources() {
        guard let later = request.laterSources else { return }
        laterSourcesTask = Task { [weak self] in
            while true {
                try? await Task.sleep(for: .seconds(1))
                guard let self, !Task.isCancelled, !self.closed else { return }
                let now = later()
                if now.sources.count > self.sources.count { self.sources = now.sources }
                if now.done { return }
            }
        }
    }

    /// `byHand`: somebody chose this very source. `withoutDebrid`: and wants it around the linked debrid services.
    func switchSource(_ source: PlaybackSource, byHand: Bool = true, withoutDebrid: Bool = false) {
        guard source.id != currentSourceID || phase != .playing, switchingSourceID == nil else { return }
        switchingSourceID = source.id
        Haptics.select()
        let resumeAt = place
        // Only fall back to the old source when it was actually working.
        let fallback = phase == .playing && !isNotice
            ? PendingSwitch(url: currentURL, headers: currentHeaders, sourceID: currentSourceID, position: resumeAt)
            : nil
        sourceTask?.cancel()
        sourceTask = Task { [weak self] in
            do {
                let resolved = try await source.resolve(withoutDebrid)
                guard let self, !Task.isCancelled, !self.closed else { return }
                self.switchingSourceID = nil
                self.pendingSwitch = fallback
                self.currentSourceID = source.id
                self.panel = nil
                self.beginLoad(url: resolved.url, headers: resolved.headers, start: resumeAt)
            } catch {
                guard let self, !Task.isCancelled else { return }
                self.switchingSourceID = nil
                let stop = error as? DebridStop
                if byHand, let stop {
                    self.panel = nil
                    return self.showDebridStop(stop, source: source)
                }
                if !byHand {
                    if let stop, self.debridMiss == nil { self.debridMiss = (source, stop) }
                    if self.advanceToNextSource(reason: "Trying the next source.") { return }
                    if let miss = self.debridMiss { return self.showDebridStop(miss.why, source: miss.source) }
                    if let died = self.sourceDied { return self.fail(died) }
                } else if self.panel == .sources {
                    if case TorrentEngine.Problem.needsConsent = error {
                        self.asking = source.id
                        return
                    }
                    // The panel covers what is said at the top.
                    self.panel = nil
                }
                self.debridPause?.isBusy = false
                self.showToast(KidsGate.isActive ? NothingStarts.line : (error as? StreamResolveError)?.localizedDescription
                    ?? (error as? TorrentEngine.Problem)?.localizedDescription
                    ?? (error as? TorrentKit.Failure)?.message ?? "Couldn't open that source", for: 4)
                Haptics.warn()
            }
        }
    }

    // MARK: Failures

    /// YouTube's own player takes over on the same screen; this one closes as it goes away.
    func goOnInYouTube(_ page: URL, start: Double?) {
        guard !closed, let shown = PlayerPresenter.shared.current else { return }
        engine?.stop()
        var next = request
        next.id = shown.id
        next.url = page
        next.headers = [:]
        next.resumeAt = start
        PlayerPresenter.shared.current = next
    }

    func loadFailed(_ raw: String) {
        if debridPause != nil { return }
        if waking != nil { brokeWhileWaking = true; return }
        // Played from the lock screen after a pause, the app wakes up without coming to the front.
        if inBackground || isRecentlyBack, Date().timeIntervalSince(lastWake) > 20, wakeRelay(broken: true) { return }
        // An addon's link to a YouTube video died, or held no picture: YouTube's own player still has it.
        // A channel goes on with its next title instead.
        if !isLive, request.own == nil, let id = YouTubeVideo.id(inAddonID: media?.videoId) ?? YouTubeVideo.id(inAddonID: media?.metaId),
           let page = YouTubeVideo.page(id) {
            return goOnInYouTube(page, start: position > 1 ? position : requestedStart)
        }
        if let previous = pendingSwitch {
            // The new source did not play: go back to the one that did.
            pendingSwitch = nil
            currentSourceID = previous.sourceID
            showToast("That source didn't play. Back to the previous one.")
            Haptics.warn()
            beginLoad(url: previous.url, headers: previous.headers, start: previous.position)
            return
        }
        if isLive, reconnectLive(reason: Self.message(for: raw)) { return }
        if pauseIfDebridIsDown(else: { [weak self] in self?.sourceFailed(raw) }) { return }
        sourceFailed(raw)
    }

    private func sourceFailed(_ raw: String) {
        sourceDied = TorrentEngine.shared.reason(for: currentURL) ?? Self.message(for: raw)
        if advanceToNextSource(reason: "That source didn't play. Trying the next one.") { return }
        if passesOver() { return }
        fail([sourceDied ?? Self.message(for: raw), voiceLack].compactMap { $0 }.joined(separator: " "))
    }

    /// iOS may have closed the relay while the app slept. Opens the video again where it stood when its address changed, or
    /// when it broke off before the relay was back. False when this video doesn't use the relay.
    @discardableResult
    func wakeRelay(broken: Bool = false) -> Bool {
        guard engine?.usesRelay == true, !closed, !hasEnded else { return false }
        if case .failed = phase { return false }
        lastWake = Date()
        brokeWhileWaking = broken
        waking?.cancel()
        waking = HeaderRelay.shared.whenAwake { [weak self] sameAddress in
            guard let self else { return }
            self.waking = nil
            guard !self.closed, !self.hasEnded, self.debridPause == nil, !sameAddress || self.brokeWhileWaking else { return }
            let spot = self.placeAfterWaking
            self.beginLoad(url: self.currentURL, headers: self.currentHeaders,
                           start: self.isLive ? nil : spot > 1 ? spot : self.requestedStart, paused: !self.isLive && self.pausedWhileAway && (self.inBackground || self.isRecentlyBack))
        }
        return true
    }

    /// Where the film goes on. mpv may have moved to the end while the app slept; a notice's own place says nothing about the film.
    var placeAfterWaking: Double {
        guard !isNotice, let away = backgroundPosition, duration > 0, duration - position < 30 else { return place }
        return away
    }

    /// iOS cut the connections while the app slept, so a torrent has to be opened again where it stood.
    func torrentRevived(from old: URL, to url: URL) {
        guard !closed, currentURL == old, !hasEnded else { return }
        var spot = position
        if let away = backgroundPosition, duration > 0, duration - spot < 30 { spot = away }
        beginLoad(url: url, headers: currentHeaders, start: spot > 1 ? spot : requestedStart, paused: pausedWhileAway)
    }

    func torrentStopped(_ url: URL, because reason: String) {
        guard !closed, currentURL == url, !hasEnded else { return }
        pause()
        fail(reason)
    }

    func fail(_ message: String) {
        phase = .failed(message)
        isReady = false
        isBuffering = false
        cancelUpNext()
        UIApplication.shared.isIdleTimerDisabled = false
        if position > 1 { reportProgress(force: true) }
        Haptics.warn()
        showControls()
    }

    func retry() {
        if debridPause != nil { return goOnAfterDebrid() }
        liveRetries = 0
        reconnectAttempt = 0
        let resume = place > 5 ? place : request.resumeAt
        if TorrentEngine.shared.owns(currentURL) {
            phase = .loading
            sourceTask?.cancel()
            sourceTask = Task { [weak self, currentURL] in
                do {
                    let url = try await TorrentEngine.shared.reopen(currentURL)
                    guard let self, !Task.isCancelled, !self.closed else { return }
                    self.beginLoad(url: url, headers: self.currentHeaders, start: resume)
                } catch {
                    guard let self, !Task.isCancelled, !self.closed else { return }
                    self.fail(error.plainWords)
                }
            }
            return
        }
        beginLoad(url: currentURL, headers: currentHeaders, start: isLive ? nil : resume)
    }

    /// Turns mpv's terse reason (plus its last log line) into something a person can act on.
    static func message(for raw: String) -> String {
        let parts = raw.split(separator: "|", maxSplits: 1).map(String.init)
        let reason = parts.first ?? ""
        let detail = (parts.count > 1 ? parts[1] : "").lowercased()
        if detail.contains("404") || detail.contains("not found") { return "This stream is no longer available (404)." }
        if detail.contains("403") || detail.contains("forbidden") || detail.contains("401") {
            return "The server refused to serve this stream."
        }
        if detail.contains("timed out") || detail.contains("timeout") { return "The server took too long to answer." }
        if detail.contains("resolve") || detail.contains("network is unreachable") || detail.contains("connection refused") {
            return "Couldn't reach the server. Check your connection."
        }
        switch reason {
        case "unrecognized file format": return "This file's format isn't recognised."
        case "no audio or video data played": return "This stream has no playable audio or video."
        case "loading failed": return "The stream couldn't be opened."
        case "only a notice": return "This source only has a short notice, not the video."
        default: return reason.isEmpty ? "Playback failed." : "Playback failed (\(reason))."
        }
    }

    // MARK: Live

    /// Retries a dropped live stream up to three times with backoff. Returns false once it gives up.
    @discardableResult
    func reconnectLive(reason: String) -> Bool {
        guard isLive else { return false }
        guard liveRetries < 3 else {
            fail(reason)
            return false
        }
        liveRetries += 1
        reconnectAttempt = liveRetries
        lastRetryAt = Date()
        phase = .loading
        isReady = false
        awaitingStart = true      // ignore anything further from the dead stream
        let delay = pow(2.0, Double(liveRetries - 1))
        let url = currentURL, headers = currentHeaders
        retryTask?.cancel()
        retryTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled, let self, !self.closed else { return }
            self.beginLoad(url: url, headers: headers, start: nil)
        }
        return true
    }

    func zap(to index: Int) {
        guard channels.count > 1 else { return }
        let wrapped = ((index % channels.count) + channels.count) % channels.count
        guard wrapped != channelIndex || phase != .playing else { return }
        let channel = channels[wrapped]
        channelIndex = wrapped
        picked = HandPicked()
        title = channel.name
        subtitle = channel.nowPlaying
        liveRetries = 0
        reconnectAttempt = 0
        pendingSwitch = nil
        Haptics.select()
        updateMetadata()
        beginLoad(url: channel.url, headers: channel.headers, start: nil)
    }

    func zap(by offset: Int) { zap(to: channelIndex + offset) }
}
