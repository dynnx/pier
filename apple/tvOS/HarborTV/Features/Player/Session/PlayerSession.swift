import Foundation
import Observation
import UIKit

/// Why playback cannot continue, as shown on the error screen.
struct PlayerFailure: Equatable {
    var title: String
    var detail: String?
    /// True when other streams may exist for this title, so "Try another stream" is worth offering.
    var canTryAnotherStream: Bool
    /// The video in YouTube's own app, when that is where this came from.
    var youtubeID: String? = nil

    /// As it is shown. A child reads that a grown-up can help, not what went wrong; what YouTube's own app plays stays.
    func shown(isChild: Bool) -> PlayerFailure {
        guard isChild, youtubeID == nil else { return self }
        return PlayerFailure(title: NothingStarts.title, detail: NothingStarts.message, canTryAnotherStream: false)
    }
}

/// The card offering the next episode near the end.
struct PlayerUpNext: Equatable {
    var request: PlaybackRequest
    /// Seconds until it plays by itself; nil when autoplay is off or was cancelled.
    var secondsLeft: Int?
    /// Many episodes went by without a touch of the remote: the card asks and waits.
    var asksStillWatching = false
}

enum PlayerSleepOption: Hashable {
    case off
    case minutes(Int)
    /// Stop when this episode or film ends instead of playing the next one.
    case endOfItem
    /// Play one more episode, then stop.
    case endOfNextItem

    static let minuteChoices = [15, 30, 45, 60, 90, 120, 180, 240, 360]
    static let customMinutes = 5...1440
}

/// One playback: owns the engine for a `PlaybackRequest` and everything that happens around it
/// (resume, track defaults, skip segments, progress, recovery, Up Next, stream switching).
@Observable
@MainActor
final class PlayerSession {
    enum Phase: Equatable { case opening, playing, failed(PlayerFailure) }

    let request: PlaybackRequest
    var engine: (any PlayerEngine)?
    var phase: Phase = .opening
    /// True while a failed or stalled stream is being reopened.
    var isReconnecting = false
    var skipSegments: [SkipSegment] = []
    var activeSkip: SkipSegment?
    /// While true the skip button is highlighted and Select skips.
    var skipPromptArmed = false
    var upNext: PlayerUpNext?
    var nextRequest: PlaybackRequest?
    /// The next episode with only a word that debrid can't be reached: opened when nothing better came by the end.
    @ObservationIgnored var nextLastResort: PlaybackRequest?
    var alternatives: [StreamChoice] = []
    var alternativesLoading = false
    var subtitleOffers: [SubtitleOffer] = []
    var subtitleOffersLoading = false
    /// URL of the external subtitle being downloaded.
    var loadingSubtitleURL: String?
    var liveChannels: [PlayerLiveChannel] = []
    /// Id of the stream, episode or channel being resolved after the viewer picked it.
    var busyChoiceID: String?
    /// Debrid didn't play this one: the card is up and the video waits (PlayerSession+Debrid.swift).
    var debridPause: PlayerDebridPause?
    @ObservationIgnored var debridCheck: Task<Void, Never>?
    @ObservationIgnored var debridTask: Task<Void, Never>?
    /// A short message shown for a few seconds ("Skipped intro").
    var notice: String?
    var subtitleStyle: PlayerSubtitleStyle
    var subtitleDelay = 0.0
    /// mpv's sub-speed, set only to undo a subtitle's drift (SubtitleSoundSync).
    var subtitleSpeed = 1.0
    let soundSync = SubtitleSoundSync()
    var aspect: PlayerAspectMode
    var deinterlace = false
    var hdrMode: PlayerHDRMode
    /// True when HDR is passed through to the display for this engine.
    var hdrOutputActive = false
    var speed: Double
    var sleepOption: PlayerSleepOption = .off
    var sleepDeadline: Date?
    var showStats = false
    var muted = false
    var audioDelay = 0.0
    var soundProfile: PlayerSoundProfile
    /// Picture dials and smart picture (PlayerSession+Picture.swift).
    var picture: PlayerPicture
    var smartPicture: PlayerSmartPicture
    /// The Anime4K mode picked while this video plays; nil follows the settings.
    var anime4KPicked: PlayerAnime4K?
    @ObservationIgnored var appliedPicture: PlayerPictureOrders?
    @ObservationIgnored var pictureGuard = PlayerPictureGuard()
    /// Episodes that started by themselves since the viewer last touched the remote.
    var autoAdvances = 0
    // Switching away from a source that stopped sending (PlayerSession+Stall.swift)
    @ObservationIgnored var stallSwitching = false
    @ObservationIgnored var stallGaveUp = false
    /// Start and end of the repeated stretch, in seconds. mpv loops once both are set.
    var abLoopA: Double?
    var abLoopB: Double?
    /// The temporary speed while Play/Pause is held; nil otherwise.
    var boostSpeed: Double?

    /// Channel up (+1) or down (-1) for live playback. When nil the session asks `PlayerLiveHooks`.
    @ObservationIgnored var onChannelStep: ((Int) -> Void)?
    @ObservationIgnored var onClose: () -> Void = { PlayerPresenter.shared.dismiss() }
    @ObservationIgnored var onReplace: (PlaybackRequest) -> Void = { PlayerPresenter.shared.replace(with: $0) }

    /// Whose playback this is. A place reached is never kept for somebody else, as when this profile is deleted meanwhile.
    @ObservationIgnored private let profile = AppSettings.shared.activeProfileID
    private var isTheirs: Bool { AppSettings.shared.activeProfileID == profile }

    @ObservationIgnored let placeholderState = PlayerEngineState()
    /// Scrub-bar thumbnails (PlayerSeekPreview.swift).
    @ObservationIgnored let seekPreviews = PlayerSeekPreviewModel()
    @ObservationIgnored var didStart = false
    @ObservationIgnored var stopped = false
    @ObservationIgnored var hasStarted = false
    @ObservationIgnored var everPlayed = false
    @ObservationIgnored var announcedStart = false
    @ObservationIgnored var generation = 0
    @ObservationIgnored var openedAt = Date()
    @ObservationIgnored var startedAt: Date?
    @ObservationIgnored var pendingStart: Double?
    @ObservationIgnored var lastGoodPosition = 0.0
    @ObservationIgnored var lastReport = Date.distantPast
    @ObservationIgnored var lastPaused = false
    @ObservationIgnored var bufferingSince: Date?
    @ObservationIgnored var endHandled = false
    @ObservationIgnored var retriedSameURL = false
    @ObservationIgnored var midRetries = 0
    @ObservationIgnored var liveRetries = 0
    @ObservationIgnored var failingOver = false
    @ObservationIgnored var resumeAfterBackground = false
    @ObservationIgnored private var castPlace: Double?
    /// Where a torrent plays from after the app slept, when that is not `request.url` any more.
    @ObservationIgnored var movedURL: URL?
    /// `url` stopped halfway: `restURL` plays, with its own sound.
    @ObservationIgnored private var playsRest = false
    var soundURL: URL? { playsRest ? nil : request.audioURL }
    @ObservationIgnored private var waking: Task<Void, Never>?
    @ObservationIgnored var matchedDisplayFor: String?
    /// True while the TV changes picture mode for this video (Match Content): the loading screen stays up and
    /// playback waits, so the video does not start and then go black for the length of the HDMI resync.
    var holdingForDisplay = false
    @ObservationIgnored var displayHoldStart: Date?
    @ObservationIgnored var displayHoldPaused = false
    @ObservationIgnored var displaySwitchSeen = false
    @ObservationIgnored var displaySwitchEnded: Date?
    @ObservationIgnored var displayHoldTask: Task<Void, Never>?
    @ObservationIgnored var tickTask: Task<Void, Never>?
    @ObservationIgnored var retryTask: Task<Void, Never>?
    @ObservationIgnored var noticeTask: Task<Void, Never>?
    @ObservationIgnored var nextTask: Task<Void, Never>?
    @ObservationIgnored var alternativesTask: Task<[StreamChoice], Never>?
    @ObservationIgnored var observers: [NSObjectProtocol] = []
    // Track state (PlayerSession+Tracks.swift)
    @ObservationIgnored var manualAudio: PlayerTrackKey?
    @ObservationIgnored var manualSubtitle: PlayerSubtitleChoice?
    /// Downloads the viewer didn't wait for. The engine selects each one when it arrives, over the newer choice.
    @ObservationIgnored var droppedSubtitleURLs: Set<String> = []
    /// Every download on its way: Subling may ask for one while the viewer's is still loading (d187).
    @ObservationIgnored var runningSubtitleURLs: Set<String> = []
    /// The second subtitle (PlayerSession+SecondSubtitle.swift); nil follows the setting.
    @ObservationIgnored var secondSubtitleChoice: PlayerSecondSubtitle?
    @ObservationIgnored var secondSubtitleSettled = false
    @ObservationIgnored var pendingSecondSubtitleURL: String?
    @ObservationIgnored var controlsCoverSubtitles = false
    @ObservationIgnored var wantsExternalSubtitle = false
    @ObservationIgnored var fileLoaded = false
    @ObservationIgnored var styledForSubtitleID: Int?
    // Skip and Up Next state (PlayerSession+UpNext.swift)
    @ObservationIgnored var skipSegmentsRequested = false
    @ObservationIgnored var autoSkipped: Set<SkipSegment> = []
    @ObservationIgnored var skipArmedUntil = Date.distantPast
    @ObservationIgnored var upNextCancelled = false
    /// Lookups of the next episode that found nothing, and when to try again.
    @ObservationIgnored var nextMisses = 0
    @ObservationIgnored var nextRetryAt = Date.distantPast
    /// The viewer skipped the credits: the goodbye report must not put the episode back to "part watched".
    @ObservationIgnored var leavesFinished = false

    /// Stream failover survives the move from one request to the next, so a run of dead streams stops after five.
    private static var failover: (key: String, attempts: Int, tried: Set<String>)?

    init(request: PlaybackRequest) {
        self.request = request
        let settings = AppSettings.shared
        subtitleStyle = settings[.playerSubtitleStyle]
        aspect = settings[.playerAspectMode]
        hdrMode = settings[.playerHDRMode]
        speed = request.kind == .video ? settings[.playerDefaultSpeed] : 1
        soundProfile = settings[.playerSoundProfile]
        picture = settings[.playerPicture]
        smartPicture = settings[.playerSmartPicture]
        takeCarry()
    }

    var state: PlayerEngineState { engine?.state ?? placeholderState }
    var isLive: Bool { request.kind == .live }
    /// Playing in Picture in Picture, with the full-screen player gone.
    var isInLittleWindow: Bool { PlayerPiP.shared.isHolding(self) }
    var reportsProgress: Bool { request.kind == .video }
    var isSeekable: Bool { !isLive && state.duration > 0 }
    var hasEpisodes: Bool { request.kind == .video && request.episode != nil && request.episodes.count > 1 }

    // MARK: Lifecycle

    func start() {
        guard !didStart else { return }
        didStart = true
        soundSync.keepInStep(soundPlayer())
        TogetherPlayerLink.attach(self)
        TorrentEngine.shared.playerOpened(request)
        PlaybackMonitor.shared.attach(self)
        if let stop = request.debridStop {
            pendingStart = request.startAt
            showDebridStop(stop)
        } else {
            startEngine(at: nil, resolveResume: true)
        }
        loadSubtitleOffers()
        observeAppLifecycle()
        updateScreenAwake()
        tickTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(500))
                guard let self else { return }
                self.tick()
                self.updateScreenAwake()
            }
        }
    }

    func startEngine(at position: Double?, resolveResume: Bool) {
        guard let engine = PlayerEngineFactory.make() else {
            phase = .failed(PlayerFailure(title: "The player is unavailable", detail: "This build does not include the playback engine.", canTryAnotherStream: false))
            return
        }
        let settings = AppSettings.shared
        hdrOutputActive = hdrMode == .auto && PlayerDisplay.supportsHDR
        var config = PlayerEngineConfig()
        config.hardwareDecoding = settings[.playerHardwareDecoding]
        config.hdrOutput = hdrOutputActive
        config.audioPassthrough = settings[.playerAudioPassthrough]
        config.stereoDownmix = settings[.playerStereoDownmix]
        config.quality = settings[.playerVideoQuality]
        config.buffer = settings[.playerBufferSize]
        config.toneMapping = settings[.playerToneMapping]
        engine.onEvent = { [weak self] event in
            MainActor.assumeIsolated { self?.handle(event) }
        }
        self.engine = engine
        engine.start(config)
        engine.applySubtitleStyle(drawnSubtitleStyle, styledTrack: false)
        engine.setAspect(aspect)
        if deinterlace { engine.setDeinterlace(true) }
        if speed != 1 { engine.setSpeed(speed) }
        applySecondSubtitlePlacement()
        applySound()
        appliedPicture = nil
        refreshPicture()
        if subtitleDelay != 0 { engine.setSubtitleDelay(subtitleDelay) }
        if subtitleSpeed != 1 { engine.setSubtitleSpeed(subtitleSpeed) }
        if abLoopA != nil || abLoopB != nil { engine.setABLoop(a: abLoopA, b: abLoopB) }

        generation += 1
        let generation = generation
        phase = .opening
        openedAt = Date()
        Task { [weak self, request] in
            var start = position
            if resolveResume {
                start = request.startAt
                if start == nil, request.kind == .video, settings[.playerResume] {
                    start = await PlayerHooks.resumePosition(request)
                }
            }
            guard let self, self.generation == generation, !self.stopped else { return }
            self.open(at: start)
        }
    }

    /// Loads the request into the current engine, from `position` when given.
    func open(at position: Double?) {
        guard let engine, !stopped else { return }
        phase = .opening
        hasStarted = false
        fileLoaded = false
        secondSubtitleSettled = false
        pendingSecondSubtitleURL = nil
        stallGaveUp = false
        endHandled = false
        bufferingSince = nil
        openedAt = Date()
        // A few seconds in is not worth resuming (use-resume-autosave.ts MIN_POSITION_SEC).
        pendingStart = position.flatMap { $0 >= 5 ? $0 : nil }
        var options = PlayerLoadOptions(url: movedURL ?? request.url, headers: request.headers, startAt: pendingStart, isLive: isLive)
        options.highBitrate = PlayerSession.isHighBitrate(request)
        options.audioURL = soundURL
        options.parts = request.parts
        PlayerRecordingHooks.willOpen(self)
        engine.load(options)
    }

    /// 4K and remux sources start with a bigger cache (startup-profile.ts).
    private static func isHighBitrate(_ request: PlaybackRequest) -> Bool {
        let text = [request.sourceLabel, request.title].compactMap { $0 }.joined(separator: " ")
        return text.range(of: #"(^|[^a-z0-9])(2160p?|4320p?|4k|8k|uhd|remux)([^a-z0-9]|$)"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    enum StopReason { case closing, replacing }

    /// Reports the final position and frees the engine. Safe to call more than once.
    func stop(_ reason: StopReason = .closing) {
        guard !stopped else { return }
        report(forceFinished: leavesFinished)
        stopped = true
        saveCarry(reason)
        if announcedStart, isTheirs {
            PlayerHooks.playbackStopped(request, leavesFinished ? max(state.position, state.duration) : reached, state.duration)
        }
        tickTask?.cancel()
        ScreenAwake.hold(ObjectIdentifier(self), while: false)
        retryTask?.cancel()
        waking?.cancel()
        debridCheck?.cancel()
        debridTask?.cancel()
        nextTask?.cancel()
        displayHoldTask?.cancel()
        noticeTask?.cancel()
        observers.forEach(NotificationCenter.default.removeObserver)
        observers.removeAll()
        PlayerRecordingHooks.closed(self)
        seekPreviews.discard()
        engine?.shutdown()
        engine = nil
        TorrentEngine.shared.playerClosed(request)
        PlayerPiP.shared.sessionStopped(self)
        PlaybackMonitor.shared.sessionStopped(self, replacing: reason == .replacing)
        soundSync.stop()
        // Another request is about to play: leaving the display mode alone avoids a second HDMI resync.
        // The mode may also come from the episode before, when this one never got as far as asking for its own.
        if reason == .closing, matchedDisplayFor != nil || PlayerDisplay.isApplied { PlayerDisplay.reset() }
    }

    func close() {
        if case .failed = phase { KidPasses.shared.lastFailed = true }
        stop(.closing)
        onClose()
    }

    func replace(with next: PlaybackRequest) {
        stop(.replacing)
        onReplace(next)
    }

    /// Tears the engine down and starts a fresh one at the current position (for options libmpv only reads at start).
    func restartEngine() {
        let position = isLive ? nil : (lastGoodPosition > 0 ? lastGoodPosition : pendingStart)
        engine?.shutdown()
        engine = nil
        matchedDisplayFor = nil
        startEngine(at: position, resolveResume: false)
    }

    private func observeAppLifecycle() {
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, let engine = self.engine else { return }
                self.waking?.cancel()
                // The picture-in-picture window keeps playing over the Home Screen and other apps.
                if PlayerPiP.shared.carriesInBackground(self) { return }
                // A pause of our own, waiting for the TV to change mode, is not the viewer's.
                self.resumeAfterBackground = !engine.state.paused || self.displayHoldPaused
                self.displayHoldPaused = false
                self.releaseDisplayHold()
                engine.setPaused(true)
                self.report()
                engine.setVideoSuspended(true)
            }
        })
        observers.append(center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, let engine = self.engine else { return }
                if PlayerPiP.shared.consumeBackgroundPass(self) { return }
                engine.setVideoSuspended(false)
                // Time spent on the Home Screen is not time the source took to answer.
                if self.phase == .opening { self.openedAt = Date() }
                self.waking = HeaderRelay.shared.whenAwake { [weak self] in self?.goOnAfterSleep(sameAddress: $0) }
            }
        })
    }

    private func goOnAfterSleep(sameAddress: Bool) {
        guard !stopped, let engine else { return }
        let resume = resumeAfterBackground && debridPause == nil
        if isLive {
            // A paused live stream is stale; rejoin at the live edge.
            if case .failed = phase { return }
            open(at: nil)
        } else if TorrentEngine.shared.serves(request) {
            wakeTorrent(resume: resumeAfterBackground)
        } else if !sameAddress {
            if case .failed = phase { return }
            open(at: lastGoodPosition > 0 ? lastGoodPosition : pendingStart)
            engine.setPaused(!resume)
        } else if resume {
            engine.setPaused(false)
        }
    }

    private func wakeTorrent(resume: Bool) {
        Task { [weak self] in
            guard let request = self?.request else { return }
            let address = await TorrentEngine.shared.addressAfterSleep(request)
            guard let self, !self.stopped else { return }
            if let address {
                self.movedURL = address
                if case .failed = self.phase { return }
                self.open(at: self.lastGoodPosition > 0 ? self.lastGoodPosition : self.pendingStart)
            }
            self.engine?.setPaused(!resume)
        }
    }

    // MARK: Engine events

    private func handle(_ event: PlayerEngineEvent) {
        guard !stopped else { return }
        switch event {
        case .fileLoaded:
            fileLoaded = true
            applyInitialTracks()
        case .playbackRestart:
            if !hasStarted {
                hasStarted = true
                everPlayed = true
                isReconnecting = false
                startedAt = Date()
                // Ask the TV for the video's mode before the first frame is shown, not seconds into playback.
                matchDisplay(engine?.state ?? placeholderState)
                phase = .playing
                PlayerSession.failover = nil
                if !isLive { engine?.applySteadyBuffer() }
                if !announcedStart {
                    announcedStart = true
                    if isTheirs { PlayerHooks.playbackStarted(request) }
                }
            } else {
                // A seek settled.
                report()
            }
        case .ended where debridPause != nil: break
        case .ended(let reason, let message):
            switch reason {
            case .error: recover(message)
            case .eof:
                if isLive { recover(nil) } else { handleEnd() }
            default: break
            }
        case .subtitleAddFailed(let url):
            if loadingSubtitleURL == url { loadingSubtitleURL = nil }
            droppedSubtitleURLs.remove(url)
            runningSubtitleURLs.remove(url)
            show(notice: "That subtitle could not be loaded.")
        case .engineFailed(let message):
            phase = .failed(PlayerFailure(title: "The player could not start", detail: message, canTryAnotherStream: false))
        }
    }

    // MARK: Heartbeat

    /// Loading and buffering count as watching; a paused video and the error screen may go to the screen saver.
    private func updateScreenAwake() {
        guard !stopped else { return }
        let watching = switch phase {
        case .opening: true
        case .playing: !state.paused
        case .failed: false
        }
        ScreenAwake.hold(ObjectIdentifier(self), while: watching && debridPause == nil)
    }

    private func tick() {
        guard !stopped, debridPause == nil, let engine else { return }
        let state = engine.state
        let now = Date()
        if let deadline = sleepDeadline, now >= deadline {
            // The sleep timer pauses and leaves the player open, so the position is still there in the morning.
            setSleep(.off)
            if !state.paused {
                engine.setPaused(true)
                show(notice: "Sleep timer: paused")
            }
        }
        switch phase {
        case .failed:
            return
        case .opening:
            let waited = now.timeIntervalSince(openedAt)
            // A torrent first has to find people who share it.
            let isTorrent = TorrentEngine.shared.serves(request)
            let stallWait = isTorrent ? 0 : AppSettings.shared[.playerStallWait]
            if waited >= (isTorrent ? 90 : 45) {
                // Nothing after 45 s is a dead source, not a slow one (NEVER_STARTED_CEILING_MS).
                if isLive || everPlayed { recover("The stream did not start.") } else { startupTimedOut() }
            } else if !isLive, !everPlayed, !failingOver, stallWait > 0, waited >= Double(min(120, max(5, stallWait))),
                      AppSettings.shared[.playerAutoNextStream] {
                failOver(message: "The stream did not start in time.", manual: false)
            }
        case .playing:
            if state.position > 0 { lastGoodPosition = state.position }
            if let startedAt {
                let stable = now.timeIntervalSince(startedAt)
                if stable >= 10 { liveRetries = 0 }
                if stable >= 60 { midRetries = 0 }
            }
            if state.pausedForCache, !state.paused {
                if let since = bufferingSince {
                    // A live channel that froze comes back by opening it again, not by waiting.
                    if now.timeIntervalSince(since) >= (isLive ? 12 : TorrentEngine.shared.serves(request) ? 120 : 45) {
                        bufferingSince = nil
                        recover("The stream stopped sending data.")
                        return
                    }
                    switchAfterStallIfNeeded(since: since, now: now)
                } else {
                    bufferingSince = now
                }
            } else {
                bufferingSince = nil
                stallGaveUp = false
            }
            if !isLive {
                if state.eofReached, !endHandled {
                    handleEnd()
                    return
                }
                if !state.eofReached { endHandled = false }
            }
            if state.paused != lastPaused {
                lastPaused = state.paused
                if state.paused { report() }
            } else if !state.paused, now.timeIntervalSince(lastReport) >= 4 {
                report()
            }
            followSubtitleTrack(state)
            followSecondSubtitle(state)
            followPicture(state, now: now)
            matchDisplay(state)
            if request.kind == .video {
                loadSkipSegmentsIfNeeded(state)
                updateSkip(state, now: now)
                resolveNextIfNeeded(state)
                updateUpNext(state)
            }
        }
    }

    /// While opening, the loading screen waits for `matchDisplay` so the first frame never shows before a mode switch.
    var awaitsDisplayMatch: Bool {
        matchedDisplayFor == nil && AppSettings.shared[.playerMatchDisplay] && PlayerDisplay.canMatch
    }

    private func matchDisplay(_ state: PlayerEngineState) {
        guard AppSettings.shared[.playerMatchDisplay], let video = state.video, video.width > 0 else { return }
        // The file's own frame rate is there from the start; a stream without one (live TV) is measured for a moment.
        let fps: Double
        if state.containerFPS > 10 {
            fps = state.containerFPS
        } else if state.fps > 10, let startedAt, Date().timeIntervalSince(startedAt) >= 1.5 {
            fps = state.fps
        } else {
            return
        }
        let key = "\(video.width)x\(video.height)-\(video.gamma)"
        guard key != matchedDisplayFor else { return }
        matchedDisplayFor = key
        if PlayerDisplay.match(video: video, fps: fps, hdrOutput: hdrOutputActive) { holdForDisplaySwitch() }
    }

    /// Keeps the loading screen up, and playback paused, until the TV has finished changing mode.
    func holdForDisplaySwitch() {
        guard !holdingForDisplay, let engine else { return }
        holdingForDisplay = true
        displayHoldStart = Date()
        displaySwitchSeen = false
        displaySwitchEnded = nil
        // A pause in a Watch Together room would reach everyone, and live TV cannot wait: those are only covered.
        displayHoldPaused = !isLive && !TogetherStore.shared.isInRoom && !engine.state.paused
        if displayHoldPaused { engine.setPaused(true) }
        displayHoldTask?.cancel()
        displayHoldTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(100))
                guard let self, self.holdingForDisplay else { return }
                self.updateDisplayHold()
            }
        }
    }

    private func updateDisplayHold() {
        guard let start = displayHoldStart else { return releaseDisplayHold() }
        let now = Date()
        let waited = now.timeIntervalSince(start)
        if PlayerDisplay.isSwitching {
            displaySwitchSeen = true
            displaySwitchEnded = nil
        } else if displaySwitchSeen, displaySwitchEnded == nil {
            displaySwitchEnded = now
        }
        // The TV needs a moment after the switch to show a picture; no switch within 0.6 s means none is coming.
        let settled = displaySwitchEnded.map { now.timeIntervalSince($0) >= 0.3 } ?? (!displaySwitchSeen && waited >= 0.6)
        if settled || waited >= 6 || stopped { releaseDisplayHold() }
    }

    /// Play or Pause pressed while playback waits for the TV: remembered for the end of the wait. False when there is
    /// nothing to wait for and the player should act now.
    func takesPauseDuringHold(_ paused: Bool) -> Bool {
        guard holdingForDisplay, !isLive, !TogetherStore.shared.isInRoom else { return false }
        displayHoldPaused = !paused
        if engine?.state.paused == false { engine?.setPaused(true) }
        return true
    }

    func releaseDisplayHold() {
        displayHoldTask?.cancel()
        displayHoldTask = nil
        displayHoldStart = nil
        guard holdingForDisplay else { return }
        holdingForDisplay = false
        if displayHoldPaused, !stopped, engine?.state.paused == true { engine?.setPaused(false) }
        displayHoldPaused = false
    }

    // MARK: Progress

    /// Tells the library where playback is. `finished` once the watched threshold is passed.
    /// While another screen plays this, its place counts and not the one this paused player stands at.
    private var reached: Double { state.paused ? castPlace ?? place : place }
    /// A stream that broke leaves the player without a place, which it calls 0. An own server would keep that (BUG 261).
    private var place: Double { state.position > 0 || (phase == .playing && state.duration > 0) ? state.position : max(lastGoodPosition, pendingStart ?? 0) }

    /// What to do with the places another screen reports. It goes on when this player is closed, for the person who started it.
    func castPlaces() -> (reached: (Double) -> Void, ended: (Double) -> Void) {
        let request = request, length = state.duration, profile = profile, isLive = isLive
        // A place in the last part would mark it watched, which another screen's clock alone must not do.
        let end = length * PlayerSettingsOptions.watchedRatio(for: request)
        func counts(_ seconds: Double) -> Bool { !isLive && seconds > 1 && seconds < end && AppSettings.shared.activeProfileID == profile }
        return ({ [weak self] seconds in
            guard counts(seconds) else { return }
            PlayerHooks.savePlace(request, seconds, length)
            self?.castPlace = seconds
        }, { [weak self] seconds in
            self?.castPlace = nil
            guard let self, !self.stopped else {
                if counts(seconds) { PlayerHooks.savePlace(request, seconds, length) }
                return
            }
            if !isLive, seconds > 1 { self.seek(to: seconds) }
        })
    }

    func report(forceFinished: Bool = false) {
        guard reportsProgress, everPlayed, !stopped, isTheirs else { return }
        let duration = state.duration
        let position = max(reached, forceFinished ? duration : 0)
        guard duration > 0, position >= 5 else { return }
        let finished = forceFinished || position / duration >= PlayerSettingsOptions.watchedRatio(for: request)
        PlayerHooks.reportProgress(request, position, duration, finished)
        lastReport = Date()
    }

    // MARK: Recovery

    /// Harbor's retry policy: live streams reconnect, a stream that never started is retried once and then
    /// replaced by the next one, and a stream that dies mid-way is reopened where it stopped.
    func recover(_ message: String?) {
        guard !stopped, !failingOver, debridPause == nil else { return }
        if case .failed = phase { return }
        if pauseIfDebridIsDown(else: { [weak self] in self?.recoverStream(message) }) { return }
        recoverStream(message)
    }

    private func recoverStream(_ message: String?) {
        guard !failingOver else { return }
        if isLive {
            let limit = everPlayed ? 2 : 1
            guard liveRetries < limit else {
                fail(title: "This channel is not responding", detail: message, canTryAnother: false)
                return
            }
            liveRetries += 1
            reopen(after: liveRetries > 1 ? 4 : 1, at: nil)
        } else if everPlayed, request.kind == .trailer, request.youtubeID != nil {
            // YouTube stopped giving the file. Asking again gets the same answer; the other link it named may go on.
            if let rest = request.restURL, !playsRest {
                playsRest = true
                movedURL = rest
                reopen(after: 0.5, at: lastGoodPosition)
                return
            }
            fail(title: "YouTube only gives the first part", detail: "The rest plays in YouTube's own app.", canTryAnother: false)
        } else if everPlayed {
            guard midRetries < 2 else {
                fail(title: "Playback stopped", detail: message, canTryAnother: true)
                return
            }
            midRetries += 1
            reopen(after: 1.5, at: lastGoodPosition)
        } else if !retriedSameURL {
            retriedSameURL = true
            reopen(after: 1.5, at: pendingStart)
        } else if AppSettings.shared[.playerAutoNextStream] {
            failOver(message: message, manual: false)
        } else {
            fail(title: "This stream could not be played", detail: message, canTryAnother: true)
        }
    }

    private func startupTimedOut() {
        if !pauseIfDebridIsDown(else: { [weak self] in self?.startupFailed() }) { startupFailed() }
    }

    private func startupFailed() {
        let message = "The stream did not start."
        if AppSettings.shared[.playerAutoNextStream], !failingOver {
            failOver(message: message, manual: false)
        } else if !failingOver {
            fail(title: "This stream could not be played", detail: message, canTryAnother: true)
        }
    }

    private func reopen(after delay: Double, at position: Double?) {
        isReconnecting = true
        phase = .opening
        openedAt = Date().addingTimeInterval(delay)
        retryTask?.cancel()
        retryTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled, let self, !self.stopped else { return }
            self.open(at: position)
        }
    }

    func fail(title: String, detail: String?, canTryAnother: Bool) {
        isReconnecting = false
        failingOver = false
        retryTask?.cancel()
        engine?.setPaused(true)
        if canTryAnother, passesOver() { return }
        let offer = canTryAnother && request.kind == .video && request.item != nil
        let video = request.youtubeSource
        let reason = video == nil || everPlayed ? PlayerSession.readable(detail) : "This link didn't work. The video plays in YouTube's own app."
        phase = .failed(PlayerFailure(title: title, detail: reason, canTryAnotherStream: offer, youtubeID: video))
    }

    /// Plain words for mpv's error text, which can name codes, codecs and whole links.
    private static func readable(_ detail: String?) -> String? {
        guard let detail else { return nil }
        if let http = detail.firstMatch(of: /HTTP error (\d\d\d)/), let status = Int(http.1) { return PlainError.answer("The server", status) }
        let text = detail.lowercased()
        if text.contains("timed out") || text.contains("timeout") { return PlainError.network(.timedOut) }
        if text.contains("unrecognized file format") || text.contains("no audio or video") || text.contains("nothing to play") { return "This isn't a video Pier can play." }
        // The app's own sentences are one line and end like one.
        if !detail.contains("\n"), !detail.contains("://"), detail.hasSuffix(".") { return detail }
        return "The stream didn't open."
    }

    /// Error screen: try the same stream again from where it stopped.
    func retry() {
        retriedSameURL = false
        midRetries = 0
        liveRetries = 0
        // Both links again: the first may only have lost the internet.
        if playsRest { (playsRest, movedURL) = (false, nil) }
        isReconnecting = true
        if engine == nil {
            startEngine(at: lastGoodPosition > 0 ? lastGoodPosition : pendingStart, resolveResume: false)
        } else {
            open(at: isLive ? nil : (lastGoodPosition > 0 ? lastGoodPosition : pendingStart))
        }
    }

    /// Error screen: move to the next stream that has not been tried.
    func tryAnotherStream() {
        failOver(message: nil, manual: true)
    }

    /// The voices this anime goes on in: another source never changes Sub to Dub by itself.
    func goesOnIn(_ choices: [StreamChoice]) -> SourceVoice.Kind? {
        choices.first(where: \.isCurrent)?.voice?.heard
            ?? MainVoice.wanted(heard: request.item.flatMap { PlaySourceMemory.entry(for: $0)?.voice }, main: AppSettings.shared[.animeMainVoice])
    }

    private func failOver(message: String?, manual: Bool) {
        guard !failingOver, !stopped, debridPause == nil else { return }
        failingOver = true
        isReconnecting = true
        phase = .opening
        openedAt = Date()
        Task { [weak self] in
            guard let self else { return }
            if !manual, await self.showStopIfDebridIsDown() { return }
            var missed: (choice: StreamChoice, stop: DebridStop)?
            let key = self.request.streamID ?? self.request.url.absoluteString
            var record = PlayerSession.failover.flatMap { $0.key == key ? $0 : nil } ?? (key: key, attempts: 0, tried: [])
            let choices = await self.loadAlternatives()
            if let current = choices.first(where: \.isCurrent) { record.tried.insert(current.id) }
            let heard = self.goesOnIn(choices)
            // MAX_AUTORETRY_ATTEMPTS: a run of dead streams ends after five.
            while !self.stopped, manual || record.attempts < 5,
                  let choice = choices.first(where: { !$0.isCurrent && $0.voice?.keeps(heard) != false && !record.tried.contains($0.id) && !($0.isTorrent && missed?.stop.isDown == true) }) {
                record.attempts += 1
                record.tried.insert(choice.id)
                PlayerSession.failover = record
                self.show(notice: "Trying \(choice.title)")
                do {
                    var next = try await choice.resolve()
                    guard !self.stopped else { return }
                    next.startAt = self.lastGoodPosition >= 5 ? self.lastGoodPosition : (self.pendingStart ?? self.request.startAt)
                    next.own = self.request.own
                    self.replace(with: next)
                    return
                } catch let stop as DebridStop {
                    if missed == nil || (stop.isDown && missed?.stop.isDown != true) { missed = (choice, stop) }
                } catch {}
            }
            guard !self.stopped else { return }
            if let missed { return self.showDebridStop(missed.stop, open: missed.choice.open) }
            self.failingOver = false
            self.fail(title: choices.count > 1 ? "None of the streams could be played" : "This stream could not be played",
                      detail: (choices.contains { $0.voice?.keeps(heard) == false } ? heard?.words : nil).map { "No other source has it in \($0). Pick one from the list to change the voices." } ?? message, canTryAnother: false)
        }
    }

    // MARK: End of file

    func handleEnd() {
        guard !endHandled, !stopped else { return }
        endHandled = true
        let duration = state.duration
        let position = max(state.position, lastGoodPosition)
        // Shorter than the channel thought: the minute it was joined at lies behind its end.
        if request.own != nil, OwnTune.endedAtOnce(duration: duration, start: request.startAt ?? 0) { return finishEnd(counts: false) }
        // An end well short of the runtime is a truncated stream, not the credits (playback-end.ts).
        // A trailer has another link that may go on, so there only its last moment is the end.
        let isShort = request.kind == .trailer && request.restURL != nil && !playsRest && duration - position > 2
        if duration > 0, position / duration < 0.85 || isShort {
            endHandled = false
            recover("The stream ended early.")
            return
        }
        // Closer to the end it only counts as broken off when debrid itself is gone.
        if duration > 0, duration - position > min(30, duration * 0.1) {
            endHandled = false
            if pauseIfDebridIsDown(else: { [weak self] in self?.finishEnd() }) { return }
        }
        finishEnd()
    }

    private func finishEnd(counts: Bool = true) {
        endHandled = true
        if counts { report(forceFinished: true) }
        if sleepOption == .endOfItem {
            // Sleep at the end: stay on the last frame, paused, with nothing queued behind it.
            setSleep(.off)
            upNext = nil
            upNextCancelled = true
            engine?.setPaused(true)
            show(notice: "Sleep timer: paused")
            return
        }
        guard request.kind == .video, request.episode != nil || request.own != nil else {
            close()
            return
        }
        Task { [weak self] in
            guard let self else { return }
            if self.nextTask == nil { self.resolveNext() }
            await self.nextTask?.value
            guard !self.stopped else { return }
            // In the little window the viewer is doing something else: the next episode would take over the screen.
            if self.isInLittleWindow { self.close(); return }
            guard let next = self.nextRequest ?? self.nextLastResort else {
                self.close()
                return
            }
            if self.upNextCancelled {
                // The viewer dismissed the card: the episode ends here.
                self.close()
            } else if self.goesOn, !self.asksStillWatching {
                self.advanceAutomatically(to: next)
            } else {
                self.upNext = PlayerUpNext(request: next, secondsLeft: nil,
                                           asksStillWatching: self.goesOn && self.asksStillWatching)
            }
        }
    }

    // MARK: Streams, episodes, channels

    @discardableResult
    func loadAlternatives() async -> [StreamChoice] {
        if let alternativesTask { return await alternativesTask.value }
        alternativesLoading = true
        let task = Task { [request] in await PlayerHooks.alternativeStreams(request) }
        alternativesTask = task
        let choices = await task.value
        alternatives = choices
        alternativesLoading = false
        return choices
    }

    func switchStream(_ choice: StreamChoice) {
        guard busyChoiceID == nil, !choice.isCurrent else { return }
        busyChoiceID = choice.id
        Task { [weak self] in
            var resolved: PlaybackRequest?
            var stop: DebridStop?
            do { resolved = try await choice.resolve() } catch { stop = error as? DebridStop }
            guard let self, !self.stopped else { return }
            self.busyChoiceID = nil
            if let stop { return self.showDebridStop(stop, open: choice.open) }
            guard var next = resolved else {
                self.show(notice: ParentalGate.isActive ? NothingStarts.line : "That stream could not be opened.")
                return
            }
            if !self.isLive { next.startAt = self.lastGoodPosition >= 5 ? self.lastGoodPosition : self.request.startAt }
            next.own = self.request.own
            self.replace(with: next)
        }
    }

    func playEpisode(_ episode: Episode) {
        guard busyChoiceID == nil, episode.id != request.episode?.id else { return }
        busyChoiceID = episode.id
        Task { [weak self, request] in
            let next = await PlayerHooks.requestForEpisode(request, episode)
            guard let self, !self.stopped else { return }
            self.busyChoiceID = nil
            if let next { self.replace(with: next) } else { self.show(notice: PlayerHooks.lack ?? "No stream was found for that episode.") }
        }
    }

    /// Live: the next (+1) or previous (-1) channel.
    func stepChannel(_ delta: Int) {
        guard isLive else { return }
        if let onChannelStep {
            onChannelStep(delta)
            return
        }
        guard busyChoiceID == nil else { return }
        busyChoiceID = "channel-step"
        Task { [weak self, request] in
            let next = await (delta > 0 ? PlayerLiveHooks.nextChannel : PlayerLiveHooks.previousChannel)(request)
            guard let self, !self.stopped else { return }
            self.busyChoiceID = nil
            if let next { self.replace(with: next) }
        }
    }

    func loadLiveChannels() {
        guard isLive, liveChannels.isEmpty else { return }
        Task { [weak self, request] in
            let channels = await PlayerLiveHooks.channelList(request)
            self?.liveChannels = channels
        }
    }

    func playChannel(_ channel: PlayerLiveChannel) {
        guard busyChoiceID == nil, !channel.isCurrent else { return }
        busyChoiceID = channel.id
        Task { [weak self] in
            let next = try? await channel.resolve()
            guard let self, !self.stopped else { return }
            self.busyChoiceID = nil
            if let next { self.replace(with: next) } else { self.show(notice: "That channel could not be opened.") }
        }
    }

    // MARK: Notices and sleep

    func show(notice text: String) {
        notice = text
        noticeTask?.cancel()
        noticeTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            guard !Task.isCancelled else { return }
            self?.notice = nil
        }
    }

    func setSleep(_ option: PlayerSleepOption) {
        sleepOption = option
        if case .minutes(let minutes) = option {
            sleepDeadline = Date().addingTimeInterval(Double(minutes) * 60)
        } else {
            sleepDeadline = nil
        }
    }

    /// "23m left" for a running timer, "<1m left" in its last minute.
    func sleepRemainingLabel(at date: Date) -> String? {
        guard let deadline = sleepDeadline else { return nil }
        let seconds = deadline.timeIntervalSince(date)
        return seconds < 60 ? "<1m left" : TimeLeft.text(minutes: Int((seconds / 60).rounded(.up)))
    }
}

// MARK: - Seams for other features

/// A channel in the live player's channel list.
struct PlayerLiveChannel: Identifiable {
    var id: String
    var name: String
    var number: Int?
    var logo: URL?
    /// The programme on air, when a guide is available.
    var nowPlaying: String?
    var isCurrent = false
    var resolve: () async throws -> PlaybackRequest
}

/// Live TV's seams: the IPTV feature installs these so the player can zap without knowing about playlists.
enum PlayerLiveHooks {
    static var nextChannel: (PlaybackRequest) async -> PlaybackRequest? = { _ in nil }
    static var previousChannel: (PlaybackRequest) async -> PlaybackRequest? = { _ in nil }
    static var channelList: (PlaybackRequest) async -> [PlayerLiveChannel] = { _ in [] }
}

/// Library lookups the player needs beyond `PlayerHooks`.
enum PlayerLibraryHooks {
    /// Whether an episode of the show being played is already watched (ticks in the episode list).
    static var isEpisodeWatched: (PlaybackRequest, Episode) -> Bool = { _, _ in false }
}
