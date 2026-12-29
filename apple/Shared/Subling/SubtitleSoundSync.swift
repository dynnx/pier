import Foundation
import Observation
import UIKit

/// Moves subtitles so they fit what is being said. It listens to a minute or two of the sound (on this device, the way
/// Subling's made subtitles do), notes when each subtitle line comes up, and finds the shift and drift that fit best
/// (`SoundMatch`). Asked for with the player's button, or on its own every few minutes while subtitles show
/// ("Keep subtitles in step with the sound"). Subling draws mpv's line, so its lines follow.
@MainActor @Observable
final class SubtitleSoundSync {
    typealias Timing = SoundMatch.Timing
    enum Phase: Equatable { case off, preparing, listening(Double) }

    /// What the player gives: everything is read when needed, so a new file or track is seen at once.
    struct Player {
        /// The sound to read, its language, and a key for the file and subtitle (a new key starts afresh).
        var source: () -> (source: MadeSound.Source, language: String?, key: String)?
        /// The line on screen now and the player's position; nil while paused, waiting or closed.
        var sample: () async -> (text: String, position: Double)?
        var timing: () -> Timing
        var apply: (Timing) -> Void
        /// A short message for the viewer.
        var tell: (String) -> Void
        /// Subtitles show and the viewer wants them kept in step.
        var keepInStep: () -> Bool
    }

    /// The asked-for run only: the automatic one stays out of sight.
    private(set) var phase: Phase = .off
    var isOn: Bool { phase != .off }
    var detail: String {
        switch phase {
        case .off: "Listens for a minute while you watch"
        case .preparing: "Getting ready"
        case .listening(let part): "Keep watching, \(Int(part * 100))%"
        }
    }

    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var keeper: Task<Void, Never>?
    @ObservationIgnored private var autoRun: Task<String?, Never>?
    @ObservationIgnored private var listener: MadeListener?
    @ObservationIgnored private var base = 0.0
    @ObservationIgnored private var begin = 0.0
    @ObservationIgnored private var words: [MadeWord] = []
    @ObservationIgnored private var heard = 0.0
    @ObservationIgnored private var failure: String?
    @ObservationIgnored private var timeline = SoundTimeline()
    @ObservationIgnored private var key = ""
    /// The timing this set last; another one means the viewer moved the lines by hand.
    @ObservationIgnored private var mine: Timing?
    @ObservationIgnored private var player: Player?
    /// The file and subtitle this can't be done for (no speech files for the language, say).
    @ObservationIgnored private var refused: String?
    /// The player loaded a file, which puts mpv's subtitle timing back to none.
    @ObservationIgnored private var wasLoaded = false

    private static let every = 600.0, retry = 150.0, firstAfter = 15.0

    /// Stops listening and keeping in step (the player closes).
    func stop() {
        keeper?.cancel(); keeper = nil
        cancelRun()
    }

    /// The player shows a file from its first frame on. The same one again (after a lost connection) gets back the
    /// timing that was found for it.
    func fileLoaded() { wasLoaded = true }

    /// An Xtream film or episode (`/movie/<user>/<password>/<id>.mkv`). Many of those accounts allow one connection at a
    /// time, so listening alongside could stop the picture; only the button does it.
    nonisolated static func sharesOneConnection(_ url: URL) -> Bool {
        let parts = url.pathComponents.filter { $0 != "/" }
        guard parts.count >= 4, ["movie", "series"].contains(parts[parts.count - 4].lowercased()) else { return false }
        let id = (parts[parts.count - 1] as NSString).deletingPathExtension
        return !id.isEmpty && id.allSatisfy(\.isNumber)
    }

    /// Stops a check that runs now (the button again). Keeping in step goes on.
    func cancelRun() {
        task?.cancel(); task = nil
        autoRun?.cancel(); autoRun = nil
        listener?.stop(); listener = nil
        phase = .off
    }

    /// The button: listens now, tells what it found, asks before downloading speech files.
    func start(_ player: Player) {
        cancelRun()
        self.player = player
        phase = .preparing
        task = Task { [weak self] in
            let result = await self?.check(asked: true)
            guard !Task.isCancelled, let self else { return }
            self.cancelRun()
            // The speech files may be there now.
            self.refused = nil
            if let result { player.tell(result) }
        }
    }

    /// Starts checking every few minutes while `player.keepInStep()` says so. Quiet unless it moves the lines.
    func keepInStep(_ player: Player) {
        self.player = player
        guard keeper == nil else { return }
        keeper = Task { [weak self] in
            var nextAt: Double?, misses = 0
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                guard let self, !Task.isCancelled else { return }
                guard self.task == nil, self.autoRun == nil, player.keepInStep(), let now = await player.sample()?.position else { continue }
                self.follow(player)
                if self.wasLoaded, player.source() != nil {
                    self.wasLoaded = false
                    if let mine = self.mine, player.timing() == Timing(speed: 1, delay: 0) { player.apply(mine) }
                }
                if let refused = self.refused, refused == self.key { continue }
                if let mine = self.mine, player.timing() != mine { continue }
                guard let due = nextAt else { nextAt = now + Self.firstAfter; continue }
                // A jump back starts the wait again from there.
                if due - now > Self.every + 5 { nextAt = now + Self.firstAfter; continue }
                guard now >= due else { continue }
                let run = Task { await self.check(asked: false) }
                self.autoRun = run
                let said = await run.value
                if self.autoRun == run { self.autoRun = nil; self.listener?.stop(); self.listener = nil }
                if said == Self.unable {
                    // Not for this one; another file or subtitle may do.
                    if player.source() != nil { self.refused = self.key }
                    nextAt = nil
                    continue
                }
                misses = said == nil ? misses + 1 : 0
                let at = await player.sample()?.position ?? now
                nextAt = at + (said == nil && misses < 3 ? Self.retry : Self.every)
            }
        }
    }

    /// A new file or subtitle: what was learnt about the last one no longer holds.
    private func follow(_ player: Player) {
        guard let now = player.source(), now.key != key else { return }
        key = now.key
        mine = nil
        // A drift fixed for the last file or track is not this one's.
        let timing = player.timing()
        if timing.speed != 1 { player.apply(Timing(speed: 1, delay: timing.delay)) }
        timeline.reset(player.timing())
    }

    private static let unable = "\u{0}unable"

    /// One check. Asked: a message for the viewer (nil when stopped). Not asked: a message only when it moved the
    /// lines, `unable` when it never can here, and nil when it found nothing.
    private func check(asked: Bool) async -> String? {
        guard let player, let given = player.source() else { return asked ? "Turn subtitles on first." : Self.unable }
        follow(player)
        guard MadeSound.isSupported else { return asked ? "This build can't read sound." : Self.unable }
        let language = Self.short(given.language) ?? "en"
        if let problem = await AppleEars.problem(language) { return asked ? problem : Self.unable }
        // Nothing is downloaded without a yes, and the automatic check never asks.
        if await !AppleEars.installed(language) {
            guard asked, await Self.mayDownload(language) else { return asked ? "The speech files were not downloaded." : Self.unable }
        }
        guard !Task.isCancelled, let first = await player.sample(), let ears = AppleEars.make(language, live: false) else { return nil }
        let timing = player.timing()
        words = []; heard = 0; base = 0; failure = nil
        // A little from before too: the words of a late subtitle were already said.
        let start = max(0, first.position - 20)
        var source = given.source
        source.start = start
        begin = start
        let listener = MadeListener(language: language, ears: ears)
        listener.onEvent = { [weak self] event in MainActor.assumeIsolated { self?.handle(event) } }
        self.listener = listener
        listener.allow(65)
        listener.start(source)

        var lines: [SoundMatch.Timed] = [], current: SoundMatch.Timed?, last = first.position, nextTry = first.position + 45
        while !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(100))
            if let failure { return asked ? failure : nil }
            // A delay changed by hand meanwhile makes the measured lines worthless.
            guard !Task.isCancelled, player.timing() == timing, let now = await player.sample() else { return nil }
            if now.position < last - 1 || now.position > last + 15 {
                return asked ? "Stopped matching the subtitles because you skipped. Try again." : nil
            }
            let text = now.text.trimmingCharacters(in: .whitespacesAndNewlines)
            if text != current?.text ?? "" {
                if var line = current { line.end = now.position; lines.append(line) }
                // The line that was up already when this began has no known start.
                current = text.isEmpty ? nil : SoundMatch.Timed(text: text, start: now.position, end: now.position)
            }
            last = now.position
            listener.allow(last - start + 45)
            if asked { phase = heard > 0 ? .listening(min(0.99, (last - first.position) / 120)) : .preparing }
            guard last >= nextTry else { continue }
            nextTry += 15
            let heardWords = words.filter { $0.start >= start && $0.start <= heard }.map { SoundMatch.Timed(text: $0.text, start: $0.start, end: $0.end) }
            if let fit = SoundMatch.fit(lines: Array(lines.dropFirst()), words: heardWords, from: start, to: heard) {
                timeline.applied = timing
                timeline.add(fit)
                guard let next = timeline.solve(now: last) else { mine = timing; return asked ? "The subtitles already fit the sound." : "" }
                let by = next.speed * ((last - timing.delay) / timing.speed) + next.delay - last
                mine = next
                timeline.applied = next
                player.apply(next)
                let drift = abs(next.speed - timing.speed) > 1e-6 ? ", and their drift fixed" : ""
                let message = "Subtitles moved \(String(format: "%.1f", abs(by))) s \(by > 0 ? "later" : "earlier")\(drift) to fit the sound."
                if !asked { player.tell(message) }
                return message
            }
            if last > first.position + 120 {
                return asked ? "Couldn't tell from the sound, so nothing was changed. A part with more talking works better." : nil
            }
        }
        return nil
    }

    private func handle(_ event: MadeListener.Event) {
        switch event {
        case .opened(let opened):
            base = opened.startTime
            // This stream doesn't count from zero, so the place to start was off by that much.
            if base > 1 { listener?.seek(begin + base) }
        case .words(let new, let final, let until):
            guard final, let clock = listener?.clock else { return }
            words += new.map { MadeWord(text: $0.text, start: clock.video($0.start) - base, end: clock.video($0.end) - base) }
            heard = max(heard, clock.video(until) - base)
        case .failed(let message): failure = message
        case .loading, .broken, .ended: break
        }
    }

    // MARK: Language

    /// "eng", "en-US" → "en".
    private static func short(_ language: String?) -> String? {
        guard let language, !language.isEmpty, language != "und" else { return nil }
        return Locale.Language(identifier: language).languageCode?.identifier(.alpha2) ?? language
    }

    /// Nothing is downloaded without a yes.
    private static func mayDownload(_ language: String) async -> Bool {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        var top = (windows.first(where: \.isKeyWindow) ?? windows.first)?.rootViewController
        while let next = top?.presentedViewController { top = next }
        guard let top else { return false }
        let name = Locale(identifier: "en").localizedString(forIdentifier: language) ?? language
        return await withCheckedContinuation { go in
            let alert = UIAlertController(title: "Download speech files for \(name)?",
                message: "Pier matches the subtitles by listening to the movie on this device. Apple's speech files for this language are downloaded once. The sound stays here.",
                preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Not now", style: .cancel) { _ in go.resume(returning: false) })
            alert.addAction(UIAlertAction(title: "Download", style: .default) { _ in go.resume(returning: true) })
            top.present(alert, animated: true)
        }
    }
}
