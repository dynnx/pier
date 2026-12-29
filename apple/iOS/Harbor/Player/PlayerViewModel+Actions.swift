import Foundation
import UIKit

// Transport, tracks, appearance and transient UI (controls visibility, HUDs, timers).
extension PlayerViewModel {

    // MARK: Transport

    /// The system player has the video now. Headphones, the lock screen, a remote and Watch Together still reach this one, and
    /// two would sound at once.
    var isCovered: Bool { SystemPlayerReturn.covers(self) }

    func play() {
        guard !isCovered else { return }
        if debridPause != nil { return goOnAfterDebrid() }
        guard isReady else { return }
        if hasEnded {
            hasEnded = false
            upNext = nil
            seek(to: 0)
        }
        isPaused = false
        pausedWhileAway = false
        engine?.set("pause", false)
        syncPiP()
        scheduleHide()
    }

    func pause() {
        guard !isPaused else { return }
        isPaused = true
        engine?.set("pause", true)
        syncPiP()
        showControls()
    }

    func togglePlay() {
        guard !isCovered else { return }
        isPaused || hasEnded ? play() : pause()
        Haptics.tap()
    }

    func seek(to seconds: Double) {
        guard !isCovered, canSeek || (isLive && isSeekable) else { return }
        let target = duration > 0 ? min(max(seconds, 0), max(duration - 0.5, 0)) : max(seconds, 0)
        // Only a lookup the end of the episode started: Next pressed in the middle stays wanted.
        let wasAtEnd = position >= upNextTrigger - 1
        position = target
        isSeeking = true
        lastSeekAt = Date()
        if hasEnded {
            // keep-open paused us at the end; moving away from it resumes.
            hasEnded = false
            isPaused = false
            engine?.set("pause", false)
        }
        engine?.seek(to: target)
        syncPiP()
        if target < upNextTrigger - 1 {
            upNextDismissed = false
            if wasAtEnd { cancelNext() }
            cancelUpNext()
        }
        updateActiveSegment()
        updateNowPlaying(force: true)
        reportProgress(force: true)
        scheduleHide()
    }

    func seek(by delta: Double) { seek(to: position + delta) }

    /// Double-tap / transport button seek with the accumulating "+30s" indicator.
    func stepSeek(forward: Bool) {
        guard !isCovered, canSeek else { return }
        let step = forward ? seekStep : seekBackStep
        seek(by: Double(forward ? step : -step))
        feedbackToken += 1
        let previous = seekFeedback?.forward == forward ? (seekFeedback?.seconds ?? 0) : 0
        seekFeedback = SeekFeedback(forward: forward, seconds: previous + step, token: feedbackToken)
        Haptics.tap()
        feedbackTask?.cancel()
        feedbackTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(800))
            guard !Task.isCancelled else { return }
            self?.seekFeedback = nil
        }
    }

    func beginScrub() {
        guard canSeek else { return }
        isScrubbing = true
        scrubPosition = position
        lastChapterIndex = chapterIndex(at: position)
        hideTask?.cancel()
        updateSeekPreview()
    }

    func scrub(to seconds: Double) {
        guard isScrubbing else { return }
        scrubPosition = min(max(seconds, 0), duration)
        let index = chapterIndex(at: scrubPosition)
        if index != lastChapterIndex {
            lastChapterIndex = index
            Haptics.select()
        }
        updateSeekPreview()
    }

    func endScrub(commit: Bool = true) {
        guard isScrubbing else { return }
        isScrubbing = false
        endSeekPreview()
        if commit { seek(to: scrubPosition) }
        scheduleHide()
    }

    private func chapterIndex(at time: Double) -> Int? {
        chapters.lastIndex { $0.time <= time + 0.01 }
    }

    func setSpeed(_ value: Double) {
        let clamped = min(max(value, 0.25), 3)
        speed = clamped
        engine?.set("speed", clamped)
    }

    func beginBoost() {
        guard isReady, !isPaused, !isLive, !isBoosting else { return }
        speedBeforeBoost = speed
        isBoosting = true
        engine?.set("speed", min(max(AppSettings.shared.holdSpeed, 1.25), 4))
        Haptics.tap()
    }

    func endBoost() {
        guard isBoosting else { return }
        isBoosting = false
        engine?.set("speed", speedBeforeBoost)
    }

    // MARK: Volume / brightness

    func setVolume(_ value: Double, showHUD: Bool = true) {
        let clamped = min(max(value, 0), 100)
        volume = clamped
        Self.sessionVolume = clamped
        engine?.set("volume", clamped)
        if isMuted, clamped > 0 { toggleMute(showHUD: false) }
        if showHUD { flash(.volume(clamped / 100)) }
    }

    func toggleMute(showHUD: Bool = true) {
        isMuted.toggle()
        engine?.set("mute", isMuted)
        if showHUD { flash(.volume(isMuted ? 0 : volume / 100)) }
    }

    var brightness: Double { Double(Self.screen?.brightness ?? 0.5) }

    func setBrightness(_ value: Double) {
        guard let screen = Self.screen else { return }
        let clamped = min(max(value, 0), 1)
        heldBrightness.set(CGFloat(clamped), now: screen.brightness)
        screen.brightness = CGFloat(clamped)
        flash(.brightness(clamped))
    }

    private func flash(_ value: HUD) {
        hud = value
        hudTask?.cancel()
        hudTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(1100))
            guard !Task.isCancelled else { return }
            self?.hud = nil
        }
    }

    // MARK: Picture

    func setAspect(_ mode: AspectMode) {
        aspect = mode
        switch mode {
        case .fit:
            engine?.set("keepaspect", true)
            engine?.panscan = 0
        case .fill:
            engine?.set("keepaspect", true)
            engine?.panscan = 1
        case .stretch:
            engine?.panscan = 0
            engine?.set("keepaspect", false)
        }
    }

    func cycleAspect() {
        setAspect(aspect.next)
        showToast(aspect.title)
    }

    /// Pinch: out fills the screen, in fits.
    func pinch(zoomIn: Bool) {
        let target: AspectMode = zoomIn ? .fill : .fit
        guard aspect != target else { return }
        setAspect(target)
        showToast(target.title)
        Haptics.tap()
    }

    // MARK: Tracks

    func selectAudio(_ track: PlayerTrack) {
        picked.audio = track
        engine?.set("aid", String(track.id))
        Haptics.select()
    }

    /// `nil` turns subtitles off.
    func selectSubtitle(_ track: PlayerTrack?) {
        loadingExternalSubtitleID = nil
        picked.subtitle = HandPicked.Subtitle(track)
        engine?.set("sid", track.map { String($0.id) } ?? "no")
        Haptics.select()
    }

    func selectExternalSubtitle(_ track: SubtitleTrack, byHand: Bool = true) {
        Haptics.select()
        if byHand { picked.subtitle = .file(track.url) }
        if let loaded = subtitleTracks.first(where: { $0.isExternal && $0.externalFilename == track.url }) {
            engine?.set("sid", String(loaded.id))
            return
        }
        loadingExternalSubtitleID = track.id
        engine?.addSubtitle(url: track.url, title: track.displayName, lang: track.lang)
        subtitleLoadTask?.cancel()
        subtitleLoadTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(20))
            guard !Task.isCancelled, let self, self.loadingExternalSubtitleID == track.id else { return }
            self.loadingExternalSubtitleID = nil
            self.showToast("Couldn't load those subtitles")
        }
    }

    /// Adds subtitles found after playback started (e.g. from subtitle addons).
    func addSubtitles(_ tracks: [SubtitleTrack]) {
        let known = Set(externalSubtitles.map(\.url))
        var seen = known
        let fresh = tracks.filter { !$0.url.isEmpty && seen.insert($0.url).inserted }
        guard !fresh.isEmpty else { return }
        externalSubtitles.append(contentsOf: fresh)
        if isReady { selectPreferredExternalSubtitle() }
    }

    /// When subtitles are wanted and the file has none in those languages, the first external one of them.
    func selectPreferredExternalSubtitle() {
        // What somebody chose here, "Off" too, stays: a slow add-on may answer long after it.
        guard !autoSubtitleDone, picked.subtitle == nil else { return }
        let isNeeded = settings.subtitleLanguage.isEmpty
        if isNeeded { guard settings.subtitlesWhenNeeded, !settings.subtitlesOffByDefault, !isLive, soundIsForeign else { return } }
        let wanted = (isNeeded ? settings.preferredLanguages : settings.shownSubtitleLanguages).map(LanguageNames.twoLetter)
        for (place, code) in wanted.enumerated() {
            if let now = autoSubtitlePlace, now <= place { return }
            let track = embeddedSubtitles.first { !$0.isForced && $0.lang.map(LanguageNames.twoLetter) == code }
            let outside = track == nil ? externalSubtitles.first { LanguageNames.twoLetter($0.lang) == code } : nil
            guard track != nil || outside != nil else { continue }
            // Their first language ends the search. Another one is shown until a better one comes.
            (autoSubtitlePlace, autoSubtitleDone) = (place, place == 0)
            // The player looks for them by itself only when a language is set.
            if let track, isNeeded { engine?.set("sid", String(track.id)) }
            if let outside { selectExternalSubtitle(outside, byHand: false) }
            return
        }
    }

    /// The sound that plays is surely in none of the languages they understand, nor in the one this device speaks to them. A track that doesn't say counts as what the title was made in.
    var soundIsForeign: Bool {
        let track = audioTracks.first(where: \.isSelected) ?? (audioTracks.count == 1 ? audioTracks.first : nil)
        let said = track?.lang.map(LanguageBook.code).flatMap { LanguageBook.isKnown($0) ? $0 : nil }
        return Self.isForeign(said ?? media.flatMap { OriginalLanguage.found($0.metaId) }, to: settings.preferredLanguages.isEmpty ? [] : settings.preferredLanguages + [AppSettings.deviceLanguage])
    }
    static func isForeign(_ spoken: String?, to mine: [String]) -> Bool {
        guard let spoken, !mine.isEmpty else { return false }
        return !mine.contains { SourceVoice.speaks([spoken], $0) != nil }
    }

    /// The same video was opened again: what was chosen by hand goes before what Settings would choose.
    func putBackPicked() {
        if let track = picked.audio?.twin(in: audioTracks) { engine?.set("aid", String(track.id)) }
        switch picked.subtitle {
        case nil: break
        case .off:
            autoSubtitleDone = true
            engine?.set("sid", "no")
        case .track(let old):
            guard let track = old.twin(in: subtitleTracks) else { break }
            autoSubtitleDone = true
            engine?.set("sid", String(track.id))
        case .file(let address):
            if let track = externalSubtitles.first(where: { $0.url == address }) {
                autoSubtitleDone = true
                selectExternalSubtitle(track)
            } else if let track = subtitleTracks.first(where: { $0.externalFilename == address }) {
                autoSubtitleDone = true
                engine?.set("sid", String(track.id))
            }
        }
        if case .track(let old) = picked.secondSubtitle, let track = old.twin(in: subtitleTracks) {
            secondarySubtitleID = track.id
            engine?.set("secondary-sid", String(track.id))
        }
        if let delays = picked.delays, delays.source == currentSourceID {
            subtitleDelay = delays.subtitle
            subtitleSpeed = delays.subtitleSpeed
            audioDelay = delays.audio
            engine?.set("sub-delay", delays.subtitle)
            engine?.set("sub-speed", String(format: "%.6f", delays.subtitleSpeed))
            engine?.set("audio-delay", delays.audio)
        }
    }

    private func noteDelays() {
        picked.delays = .init(audio: audioDelay, subtitle: subtitleDelay, subtitleSpeed: subtitleSpeed, source: currentSourceID)
    }

    func setSubtitleScale(_ value: Double) {
        let clamped = min(max(value, 0.6), 2.0)
        subtitleScale = clamped
        settings.subtitleScale = clamped
        engine?.set("sub-scale", clamped)
    }

    func setSubtitleBackground(_ on: Bool) {
        subtitleBackground = on
        settings.subtitleBackground = on
        engine?.setSubtitleBackground(on)
    }

    /// 100 = bottom (default), lower values move subtitles up.
    func setSubtitlePosition(_ value: Double) {
        let clamped = min(max(value, 50), 100)
        subtitlePosition = clamped
        Self.sessionSubtitlePosition = clamped
        AppSettings.shared.subtitlePosition = clamped
        engine?.set("sub-pos", clamped)
    }

    func nudgeSubtitleDelay(_ delta: Double) {
        subtitleDelay = abs(subtitleDelay + delta) < 0.001 ? 0 : subtitleDelay + delta
        engine?.set("sub-delay", subtitleDelay)
        noteDelays()
    }

    /// Finds the subtitle delay (and drift) by listening to the film.
    func toggleSoundSync() {
        if soundSync.isOn { return soundSync.cancelRun() }
        guard subtitleTracks.contains(where: \.isSelected) else { return showToast("Turn subtitles on first.") }
        soundSync.start(soundPlayer())
        // The button stopped the automatic checks too; they go on afterwards.
        if AppSettings.shared.sublingSoundMatch { soundSync.keepInStep(soundPlayer()) }
    }

    /// What `SubtitleSoundSync` reads and sets on this player.
    func soundPlayer() -> SubtitleSoundSync.Player {
        SubtitleSoundSync.Player(
            source: { [weak self] in
                guard let self, let sub = self.subtitleTracks.first(where: \.isSelected) else { return nil }
                let track = self.audioTracks.first(where: \.isSelected)
                var source = MadeSound.Source(url: self.currentURL, headers: self.currentHeaders)
                source.language = track?.lang
                return (source, track?.lang ?? sub.lang, "\(self.currentURL.absoluteString)|\(sub.id)")
            },
            sample: { [weak self] in
                guard let self, !self.closed, let engine = self.engine else { return nil }
                let out = await withCheckedContinuation { go in engine.read(["sub-text", "time-pos"]) { go.resume(returning: $0) } }
                return (out["sub-text"] ?? "", out["time-pos"].flatMap(Double.init) ?? self.position)
            },
            timing: { [weak self] in SubtitleSoundSync.Timing(speed: self?.subtitleSpeed ?? 1, delay: self?.subtitleDelay ?? 0) },
            apply: { [weak self] timing in
                guard let self else { return }
                self.subtitleDelay = timing.delay
                self.subtitleSpeed = timing.speed
                self.engine?.set("sub-delay", String(format: "%.3f", timing.delay))
                self.engine?.set("sub-speed", String(format: "%.6f", timing.speed))
                self.noteDelays()
            },
            tell: { [weak self] in self?.showToast($0) },
            keepInStep: { [weak self] in
                guard let self else { return false }
                return AppSettings.shared.sublingSoundMatch && !self.isLive && self.duration > 0 && !self.isPaused
                    && self.subtitleTracks.contains(where: \.isSelected)
                    && !DownloadStore.shared.onExpensiveNetwork && !SubtitleSoundSync.sharesOneConnection(self.currentURL)
            })
    }

    func nudgeAudioDelay(_ delta: Double) {
        audioDelay = abs(audioDelay + delta) < 0.001 ? 0 : audioDelay + delta
        engine?.set("audio-delay", audioDelay)
        noteDelays()
    }

    // MARK: Controls visibility

    func showControls() {
        if !controlsVisible { controlsVisible = true }
        scheduleHide()
    }

    func toggleControls() {
        if controlsVisible {
            hideTask?.cancel()
            controlsVisible = false
        } else {
            showControls()
        }
    }

    /// Hides the controls after 3.5 s unless something keeps them up.
    func scheduleHide() {
        hideTask?.cancel()
        guard controlsVisible else { return }
        hideTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(3500))
            guard !Task.isCancelled, let self else { return }
            guard self.isReady, !self.isPaused, !self.isScrubbing, self.panel == nil, !self.castListOpen, !self.hasEnded,
                  self.phase == .playing, !UIAccessibility.isVoiceOverRunning else { return }
            self.controlsVisible = false
        }
    }

    func open(_ panel: Panel) {
        self.panel = panel
        hideTask?.cancel()
        Haptics.tap()
    }

    func closePanel() {
        panel = nil
        scheduleHide()
    }

    func setLocked(_ locked: Bool) {
        isLocked = locked
        panel = nil
        if locked { endBoost(); endScrub(commit: false) }
        Haptics.tap()
        showControls()
    }

    func showToast(_ text: String, for seconds: Double = 1.8) {
        toast = text
        toastTask?.cancel()
        toastTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled else { return }
            self?.toast = nil
        }
    }

    // MARK: Sleep timer

    func setSleepTimer(_ timer: SleepTimer) {
        sleepTimer = timer
        sleepTask?.cancel()
        sleepDeadline = nil
        guard case .minutes(let minutes) = timer else { return }
        let deadline = Date().addingTimeInterval(Double(minutes) * 60)
        sleepDeadline = deadline
        sleepTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(Double(minutes) * 60))
            guard !Task.isCancelled, let self else { return }
            self.sleepTimer = .off
            self.sleepDeadline = nil
            self.cancelNext()
            self.cancelUpNext()
            self.upNextDismissed = true
            self.pause()
            self.showToast("Sleep timer ended")
        }
    }

    // MARK: Stats

    func setStats(_ on: Bool) {
        showStats = on
        statsTask?.cancel()
        guard on else { return }
        statsTask = Task { [weak self] in
            while !Task.isCancelled {
                self?.refreshStats()
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }

    private func refreshStats() {
        let names = ["video-format", "video-params/w", "video-params/h", "container-fps", "estimated-vf-fps",
                     "video-bitrate", "audio-codec-name", "audio-bitrate", "audio-params/channel-count",
                     "hwdec-current", "frame-drop-count", "decoder-frame-drop-count", "demuxer-cache-duration",
                     "cache-speed", "video-params/pixelformat", "video-params/gamma", "video-params/primaries",
                     "file-format", "current-vo"]
        engine?.read(names) { [weak self] p in
            guard let self, self.showStats else { return }
            func number(_ key: String) -> Double? { p[key].flatMap(Double.init) }
            func rate(_ key: String) -> String? {
                guard let bits = number(key), bits > 0 else { return nil }
                return bits >= 1_000_000 ? String(format: "%.1f Mbps", bits / 1_000_000) : String(format: "%.0f kbps", bits / 1000)
            }
            var out: [PlayerStat] = []
            if let codec = p["video-format"] { out.append(.init(label: "Video", value: codec.uppercased())) }
            if let w = number("video-params/w"), let h = number("video-params/h") {
                var value = "\(Int(w))×\(Int(h))"
                if let format = p["video-params/pixelformat"] { value += " · \(format)" }
                out.append(.init(label: "Resolution", value: value))
            }
            if let gamma = p["video-params/gamma"], let primaries = p["video-params/primaries"] {
                out.append(.init(label: "Color", value: "\(primaries) / \(gamma)"))
            }
            if let fps = number("container-fps") {
                var value = String(format: "%.3f", fps)
                if let shown = number("estimated-vf-fps") { value += String(format: " (%.1f shown)", shown) }
                out.append(.init(label: "Frame rate", value: value))
            }
            if let value = rate("video-bitrate") { out.append(.init(label: "Video bitrate", value: value)) }
            if let codec = p["audio-codec-name"] {
                var value = codec
                if let channels = p["audio-params/channel-count"] { value += " · \(channels) ch" }
                if let bitrate = rate("audio-bitrate") { value += " · \(bitrate)" }
                out.append(.init(label: "Audio", value: value))
            }
            out.append(.init(label: "Decoder", value: {
                let hw = p["hwdec-current"] ?? "no"
                return hw == "no" || hw.isEmpty ? "software" : "hardware (\(hw))"
            }()))
            let dropped = Int(number("frame-drop-count") ?? 0), late = Int(number("decoder-frame-drop-count") ?? 0)
            out.append(.init(label: "Dropped frames", value: "\(dropped) output · \(late) decoder"))
            var cache = String(format: "%.1f s", number("demuxer-cache-duration") ?? 0)
            if let bytes = number("cache-speed"), bytes > 0 {
                cache += String(format: " · %.1f MB/s", bytes / 1_048_576)
            }
            out.append(.init(label: "Cache", value: cache))
            if let format = p["file-format"] { out.append(.init(label: "Container", value: format)) }
            if let vo = p["current-vo"] { out.append(.init(label: "Renderer", value: vo)) }
            self.stats = out
        }
    }
}

/// The brightness set in the player, and the one the phone had before it.
struct HeldBrightness {
    private var original: CGFloat?
    private var ours: CGFloat?
    private var isAway = false

    mutating func set(_ value: CGFloat, now: CGFloat) {
        if original == nil { original = now }
        ours = value
    }

    /// Pier is being left: what the screen goes back to.
    mutating func leave() -> CGFloat? {
        guard ours != nil else { return nil }
        isAway = true
        return original
    }

    /// Back in the player: what to set again. Nothing when the brightness was changed meanwhile; that one stays.
    mutating func back(now: CGFloat) -> CGFloat? {
        guard isAway, let original, let ours else { return nil }
        isAway = false
        if abs(now - original) < 0.02 { return ours }
        self = HeldBrightness()
        return nil
    }

    /// The player closes. Nothing to do when it was put back already.
    mutating func end() -> CGFloat? {
        defer { self = HeldBrightness() }
        return isAway ? nil : original
    }
}
