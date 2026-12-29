import AVFoundation
import Observation

/// Plays an address and says what became of it. The tests have one without sound.
@MainActor
protocol RadioEngine: AnyObject {
    var onChange: ((RadioSound) -> Void)? { get set }
    func start(_ url: URL)
    func stop()
}
enum RadioSound { case waiting, playing, broke }

/// The system's own buttons: the lock screen, Control Center, headphones, the TV's remote.
@MainActor
protocol RadioButtons: AnyObject {
    func show(_ station: Station, player: RadioPlayer)
    func update(isPaused: Bool)
    func hide()
}

/// The rest of the app, as the radio needs it.
@MainActor
struct RadioHome {
    var read: () -> StationBook
    var write: (StationBook) -> Void
    var isChild: () -> Bool
    var isOffline: () -> Bool
    /// Whether the directory may be told that a station is played here.
    var counts: () -> Bool
    /// Why nothing may play now, like a child's time that is up.
    var refuses: () -> String? = { nil }
    /// Ends what else makes a sound here.
    var clears: () -> Void = {}
}

/// Live radio. Pausing lets go of the station; playing opens it again, live.
@Observable @MainActor
final class RadioPlayer {
    enum Phase { case opening, playing, paused }
    static let patience = 12.0
    /// As long as it has to play before breaking off is again worth a new try.
    static let steady = 30.0

    private(set) var station: Station?
    private(set) var phase = Phase.paused
    private(set) var error: String?
    private(set) var sleepsAt: Date?

    @ObservationIgnored private let engine: RadioEngine
    @ObservationIgnored private let buttons: RadioButtons?
    @ObservationIgnored var home: RadioHome
    @ObservationIgnored private let directory: StationDirectory
    @ObservationIgnored private let patience: Double
    @ObservationIgnored private var turn = 0
    @ObservationIgnored private var silence: Task<Void, Never>?
    @ObservationIgnored private var sleep: Task<Void, Never>?
    @ObservationIgnored private var playsSince: Date?
    @ObservationIgnored private var hasPlayed = false
    @ObservationIgnored private var hasReopened = false
    @ObservationIgnored private var resumesAfterCall = false

    init(engine: RadioEngine, buttons: RadioButtons?, home: RadioHome, directory: StationDirectory = .shared, patience: Double = RadioPlayer.patience) {
        self.engine = engine; self.buttons = buttons; self.home = home; self.directory = directory; self.patience = patience
        engine.onChange = { [weak self] in self?.heard($0) }
    }

    var isOn: Bool { station != nil && phase != .paused }
    func isCurrent(_ id: String) -> Bool { station?.id == id }

    // MARK: Buttons

    func play(_ new: Station) async {
        turn += 1
        let mine = turn
        letGo()
        station = new
        error = nil
        hasPlayed = false; hasReopened = false; resumesAfterCall = false
        if let why = home.refuses() { return fail(why) }
        guard !new.isAdult, !home.isChild() || new.suitsChild else { return fail("This station isn't for children.") }
        guard !home.isOffline() else { return fail("There is no internet right now.") }
        home.clears()
        phase = .opening
        buttons?.show(new, player: self)
        buttons?.update(isPaused: false)
        var new = new
        if new.url.isEmpty {
            // A favorite from another device: only its name travelled.
            let found: Station?
            do { found = try await directory.stations([new.id]).first } catch {
                if mine == turn { fail("The list of stations isn't answering. Try again in a moment.") }
                return
            }
            guard mine == turn else { return }
            guard let found else { return fail("\(new.name) isn't in the list of stations any more.") }
            var book = home.read()
            book.refresh([found])
            home.write(book)
            guard !home.isChild() || found.suitsChild else { return fail("This station isn't for children.") }
            new = found
            station = found
        }
        guard new.isPlayable, let url = URL(string: new.url) else { return fail("\(new.name) sends a kind of sound that can't be played here.") }
        if !home.isChild(), home.counts() { Task { await directory.countPlay(new.id) } }
        open(url)
    }

    func pause() {
        guard isOn else { return }
        turn += 1
        letGo()
        phase = .paused
        buttons?.update(isPaused: true)
    }
    func resume() { if let station, !isOn { Task { await play(station) } } }
    func toggle() { isOn ? pause() : resume() }
    func toggle(_ other: Station) { if isCurrent(other.id) { toggle() } else { Task { await play(other) } } }

    func stop() {
        turn += 1
        letGo()
        phase = .paused
        guard station != nil else { return }
        station = nil
        error = nil
        setSleep(minutes: nil)
        buttons?.hide()
    }

    func setSleep(minutes: Int?) {
        sleep?.cancel()
        sleep = nil
        sleepsAt = minutes.map { Date().addingTimeInterval(Double($0) * 60) }
        guard let sleepsAt else { return }
        sleep = Task { [weak self] in
            // Looked at against the clock: a sleeping device doesn't count seconds.
            while Date() < sleepsAt { do { try await Task.sleep(for: .seconds(min(20, max(0.05, sleepsAt.timeIntervalSinceNow)))) } catch { return } }
            guard let self, !Task.isCancelled else { return }
            self.sleepsAt = nil
            self.pause()
        }
    }

    // MARK: What happens around it

    func callBegan() { resumesAfterCall = isOn; pause() }
    func callEnded(_ resumes: Bool) { if resumes, resumesAfterCall { resume() }; resumesAfterCall = false }
    /// Somebody else is using the app now. What the last person listened to is theirs, and the next one may be a child.
    func personChanged() { stop() }

    // MARK: The sound

    private func open(_ url: URL) {
        phase = .opening
        playsSince = nil
        engine.start(url)
        listenForSilence()
    }

    private func letGo() {
        silence?.cancel(); silence = nil
        playsSince = nil
        engine.stop()
    }

    private func listenForSilence() {
        silence?.cancel()
        silence = Task { [weak self, patience] in
            do { try await Task.sleep(for: .seconds(patience)) } catch { return }
            if !Task.isCancelled { self?.broke() }
        }
    }

    private func heard(_ sound: RadioSound) {
        guard isOn else { return }
        switch sound {
        case .playing:
            silence?.cancel(); silence = nil
            guard phase != .playing else { return }
            phase = .playing
            playsSince = Date()
            if !hasPlayed, let station {
                hasPlayed = true
                var book = home.read()
                book.remember(station, now: (Date().timeIntervalSince1970 * 1000).rounded())
                home.write(book)
            }
        case .waiting:
            guard phase == .playing else { return }
            noteSteady()
            phase = .opening
            listenForSilence()
        case .broke: broke()
        }
    }

    private func noteSteady() {
        if let playsSince, Date().timeIntervalSince(playsSince) >= Self.steady { hasReopened = false }
        playsSince = nil
    }

    /// Opened again once when it had been playing, and said when that doesn't help.
    private func broke() {
        guard isOn, let station else { return }
        noteSteady()
        if hasPlayed, !hasReopened, let url = URL(string: station.url) {
            hasReopened = true
            letGo()
            open(url)
        } else { fail(home.isOffline() ? "There is no internet right now." : "\(station.name) isn't answering.") }
    }

    private func fail(_ words: String) {
        letGo()
        phase = .paused
        error = words
        buttons?.update(isPaused: true)
    }
}

/// Apple's own player, for sound that has no end.
@MainActor
final class RadioSoundPlayer: RadioEngine {
    var onChange: ((RadioSound) -> Void)?
    private let player = AVPlayer()
    private var watches: [NSKeyValueObservation] = []
    private var ends: [NSObjectProtocol] = []

    init() {
        player.allowsExternalPlayback = false
        #if targetEnvironment(simulator)
        player.isMuted = true
        #endif
    }

    func start(_ url: URL) {
        stop()
        let item = AVPlayerItem(url: url)
        for name in [AVPlayerItem.failedToPlayToEndTimeNotification, AVPlayerItem.didPlayToEndTimeNotification] {
            ends.append(NotificationCenter.default.addObserver(forName: name, object: item, queue: .main) { [weak self] _ in MainActor.assumeIsolated { self?.tell(.broke, item) } })
        }
        watches = [
            item.observe(\.status) { [weak self] item, _ in Task { @MainActor in if item.status == .failed { self?.tell(.broke, item) } } },
            player.observe(\.timeControlStatus) { [weak self] _, _ in Task { @MainActor in self?.look(item) } },
        ]
        player.replaceCurrentItem(with: item)
        player.play()
    }

    private func look(_ item: AVPlayerItem) {
        guard item === player.currentItem else { return }
        switch player.timeControlStatus {
        case .playing: tell(.playing, item)
        // Also when the system stopped it by itself: nobody pauses here, letting go is how the radio pauses.
        default: tell(.waiting, item)
        }
    }
    private func tell(_ sound: RadioSound, _ item: AVPlayerItem) { if item === player.currentItem { onChange?(sound) } }

    func stop() {
        watches.forEach { $0.invalidate() }
        watches = []
        ends.forEach(NotificationCenter.default.removeObserver)
        ends = []
        player.pause()
        player.replaceCurrentItem(with: nil)
    }
}
