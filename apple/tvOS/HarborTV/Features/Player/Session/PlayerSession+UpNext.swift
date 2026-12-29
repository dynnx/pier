import Foundation

extension SkipSegment {
    /// The label on the skip button.
    var playerLabel: String {
        switch kind {
        case .intro: return "Skip Intro"
        case .recap: return "Skip Recap"
        case .outro: return "Skip Credits"
        case .preview: return "Skip Preview"
        case .sponsor: return "Skip Sponsor"
        }
    }
}

extension PlayerSession {
    /// A credits range can stop a little before the file does and still be the end of the episode.
    private static let outroEndTolerance = 5.0

    // MARK: Skip segments

    func loadSkipSegmentsIfNeeded(_ state: PlayerEngineState) {
        guard !skipSegmentsRequested, state.duration > 0 else { return }
        skipSegmentsRequested = true
        let duration = state.duration
        Task { [weak self, request] in
            let found = await PlayerHooks.skipSegments(request, duration)
            guard let self, !self.stopped else { return }
            // No provider knows this title: read the file's own chapters ("Intro", "Opening", "Credits").
            let segments = found.isEmpty ? PlayerSkipChapters.segments(chapters: self.state.chapters, duration: duration) : found
            self.skipSegments = segments.filter { $0.end > $0.start }.sorted { $0.start < $1.start }
        }
    }

    func updateSkip(_ state: PlayerEngineState, now: Date) {
        let position = state.position
        let active = skipSegments.first { position >= $0.start && position < $0.end - 1 }
        if active != activeSkip {
            activeSkip = active
            skipPromptArmed = active != nil
            skipArmedUntil = now.addingTimeInterval(skipButtonTime)
            if let active, position > 0, !autoSkipped.contains(active), wantsAutoSkip(active.kind),
               // Up Next was dismissed to see this episode out: only the viewer's own press skips the credits now.
               !(upNextCancelled && endsVideo(active)) {
                autoSkipped.insert(active)
                show(notice: active.playerLabel.replacingOccurrences(of: "Skip", with: "Skipped"))
                skipActiveSegment(byItself: true)
            }
        } else if skipPromptArmed, now >= skipArmedUntil {
            skipPromptArmed = false
        }
    }

    private func wantsAutoSkip(_ kind: SkipSegment.Kind) -> Bool {
        let settings = AppSettings.shared
        switch kind {
        case .intro: return settings[.playerAutoSkipIntro]
        case .recap: return settings[.playerAutoSkipRecap]
        case .outro, .preview: return settings[.playerAutoSkipCredits]
        case .sponsor: return true
        }
    }

    /// Highlights the skip button again (the viewer brought the controls up during a segment).
    func armSkipPrompt() {
        guard activeSkip != nil else { return }
        skipPromptArmed = true
        skipArmedUntil = Date().addingTimeInterval(skipButtonTime)
    }

    private var skipButtonTime: Double { Double(max(3, AppSettings.shared[.playerSkipButtonSeconds])) }

    /// Credits or a preview that run to the end of the video.
    private func endsVideo(_ segment: SkipSegment) -> Bool {
        (segment.kind == .outro || segment.kind == .preview) && state.duration > 0
            && segment.end >= state.duration - PlayerSession.outroEndTolerance
    }

    func skipActiveSegment(byItself: Bool = false) {
        guard let segment = activeSkip, let engine else { return }
        let duration = state.duration
        activeSkip = nil
        skipPromptArmed = false
        if endsVideo(segment) {
            // Credits that run to the end: skipping them means the next episode, or the end of the film.
            // By itself it goes on only when episodes may follow each other; otherwise the end shows the Up Next card.
            if let next = nextRequest, sleepOption != .endOfItem,
               !byItself || (goesOn && !asksStillWatching && !isInLittleWindow) {
                leavesFinished = true
                report(forceFinished: true)
                if byItself { advanceAutomatically(to: next) } else { replace(with: next) }
            } else {
                engine.seek(to: max(0, duration - 1), exact: false)
            }
            return
        }
        engine.seek(to: segment.end, exact: true)
    }

    // MARK: Next episode

    /// Resolves the next episode once the viewer is clearly going to finish this one, early enough that the
    /// card is ready before the credits and late enough that a resolved link has not expired.
    func resolveNextIfNeeded(_ state: PlayerEngineState) {
        guard nextTask == nil, nextRequest == nil, request.episode != nil || request.own != nil, state.duration > 0,
              nextMisses < Self.nextLookups, Date() >= nextRetryAt else { return }
        let remaining = state.duration - state.position
        guard state.position / state.duration >= 0.6 || remaining <= 300 else { return }
        resolveNext()
    }

    func resolveNext() {
        guard nextTask == nil else { return }
        nextTask = Task { [weak self, request] in
            let next = await PlayerHooks.nextEpisode(request)
            guard let self, !self.stopped else { return }
            // No internet or debrid away for a moment is no answer either (d182).
            let isStopped = next?.debridStop?.mayPass == true
            self.nextLastResort = isStopped ? next : nil
            self.nextRequest = isStopped ? nil : next
            guard self.nextRequest == nil else { return }
            if self.nextMisses == 0, !isStopped, let lack = PlayerHooks.lack { self.show(notice: "Next episode: " + lack) }
            // Nothing found may be a network that dropped for a moment, so it is asked again a few times.
            self.nextMisses += 1
            self.nextRetryAt = Date().addingTimeInterval(Self.nextRetryDelay)
            self.nextTask = nil
        }
    }

    private static let nextLookups = 4
    private static let nextRetryDelay: TimeInterval = 30

    func updateUpNext(_ state: PlayerEngineState) {
        guard let next = nextRequest, state.duration >= 90, sleepOption != .endOfItem else {
            if upNext != nil, !state.eofReached { upNext = nil }
            return
        }
        let duration = state.duration
        let remaining = duration - state.position
        let lead = PlayerSettingsOptions.nextEpisodeLead(setting: AppSettings.shared[.playerNextEpisodeLead], duration: duration)
        let inFinalOutro = activeSkipReachesEnd(duration)
            || skipSegments.contains { ($0.kind == .outro || $0.kind == .preview) && state.position >= $0.start && $0.end >= duration - PlayerSession.outroEndTolerance }
        let inWindow = inFinalOutro || (lead > 0 && remaining <= lead)
        guard inWindow else {
            if !state.eofReached {
                upNext = nil
                // Back before the closing stretch: a dismissed card may come back next time round.
                if remaining > lead + 30 { upNextCancelled = false }
            }
            return
        }
        guard !upNextCancelled else { return }
        let autoplay = goesOn
        let asks = autoplay && asksStillWatching
        let card = PlayerUpNext(request: next, secondsLeft: autoplay && !asks ? max(0, Int(remaining.rounded(.up))) : nil, asksStillWatching: asks)
        if card != upNext { upNext = card }
    }

    private func activeSkipReachesEnd(_ duration: Double) -> Bool {
        guard let segment = activeSkip, segment.kind == .outro || segment.kind == .preview else { return false }
        return segment.end >= duration - PlayerSession.outroEndTolerance
    }

    /// A channel somebody made goes on like any other channel.
    var goesOn: Bool { AppSettings.shared[.playerAutoplayNext] || request.own != nil }

    /// Nothing played this title of a channel, so the next one starts. False where that isn't for the channel to decide.
    func passesOver() -> Bool {
        guard let own = request.own, !stopped else { return false }
        phase = .opening
        nextTask?.cancel()
        nextTask = Task { [weak self, title = request.title] in
            let isOnline = await OwnChannelPlayback.isOnline()
            let answer = isOnline ? await OwnChannelPlayback.next(after: own, failed: true) : .nothing(PlainError.network(.notConnectedToInternet))
            guard let self, !self.stopped, !Task.isCancelled else { return }
            switch answer {
            case .plays(let next):
                OwnChannelPlayback.say("No source plays \(title). The next one starts.", on: own.name)
                self.replace(with: next)
            case .nothing(let why):
                self.phase = .failed(PlayerFailure(title: own.name, detail: why, canTryAnotherStream: false))
            }
        }
        return true
    }

    func playNextNow() {
        guard let next = upNext?.request ?? nextRequest else { return }
        // In the credits that end it, going on is the same as skipping them; "Next" in the middle leaves the place (d180).
        if skipSegments.contains(where: { state.position >= $0.start && endsVideo($0) }) { leavesFinished = true }
        report(forceFinished: leavesFinished || state.duration > 0 && state.position / state.duration >= PlayerSettingsOptions.watchedRatio(for: request))
        replace(with: next)
    }

    /// Dismisses the card and keeps this episode playing to its end.
    func cancelUpNext() {
        upNext = nil
        upNextCancelled = true
        if state.eofReached { close() }
    }
}
