import Foundation

/// Listens to a live channel for Subling's page (SublingLiveScript). The same rules as on the Apple TV: the sound comes
/// over a second connection, is followed with `LiveSoundPlace`, and the picture comes first (`LivePictureGuard`).
/// Nothing is read while nobody can see the lines: in the background, on the lock screen and in picture in picture.
///
/// Messages: `{ type: "state", phase, progress }`, `{ type: "text", words, final, heard }` in seconds of sound,
/// `{ type: "gap" }` where no line may go across, `{ type: "place", add }` (picture time + add = sound time; null while
/// that isn't known), and `{ problem }` when it stopped for good.
@MainActor
final class SublingChannelEars {
    /// What the player shows now.
    struct Picture {
        var url: URL
        var headers: [String: String] = [:]
        /// Its place as the player counts it, and what the stream's own clock said at 0.
        var position = 0.0
        var start: Double?
        var isPlaying = true
        var isPaused = false
        var isHungry = false
        var speed = 1.0
        /// Seconds of video that are loaded.
        var waiting = 0.0
        /// The language of the sound that plays.
        var language: String?
        /// Which one that is in the file.
        var track: Int?
        /// Nobody can see the lines.
        var isAway = false
        /// The account is known to allow only one connection.
        var isOnlyOne = false
    }

    var picture: () -> Picture? = { nil }
    var makeEars: (String) -> MadeEars? = { language in
        #if DEBUG
        if let fake = FakeEars.make(language) { return fake }
        #endif
        return AppleEars.make(language, live: true)
    }
    var isTooHot: () -> Bool = { ProcessInfo.processInfo.thermalState == .critical }
    static let tooHot = "The iPhone is too warm, so Subling stopped listening."
    static let tooSlow = "The picture kept stopping, so Subling stopped listening. The connection is too slow for both."
    /// A picture that stops this many seconds after the sound's connection was made doesn't stop because of it.
    private static let settled = 60.0

    private var language = ""
    private var tell: (([String: Any]) -> Void)?
    private var listener: MadeListener?
    private var opened: (at: Date, format: String, start: Double)?
    private var place = LiveSoundPlace()
    private var keeper = LivePictureGuard()
    private var ticker: Task<Void, Never>?
    /// The language of the sound that is read.
    private var heardTrack: (language: String?, track: Int?)
    /// When the sound's connection was asked for, and when the picture fell away while it was there.
    private var askedAt = Date.distantPast
    private var drops: [(at: Date, wasSoon: Bool)] = []
    /// The waits of the picture while the sound was read.
    private var waits: [Date] = []
    private var isWaiting = false
    /// Every connection counts its sound from 0: what came before it, so the page's clock goes on.
    private var before = 0.0
    private var told: Double??

    var isOn: Bool { tell != nil }
    /// A connection for the sound is open or being made.
    var isReading: Bool { listener != nil }

    /// Why this channel can't be listened to; nil when it can.
    func problem() -> String? { picture()?.isOnlyOne == true ? LivePictureGuard.onlyOne : nil }

    func start(_ language: String, tell: @escaping ([String: Any]) -> Void) {
        stop()
        self.language = language
        self.tell = tell
        tick()
        ticker = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(200))
                guard !Task.isCancelled else { return }
                self?.tick()
            }
        }
    }

    func stop() {
        ticker?.cancel()
        ticker = nil
        tell = nil
        hangUp()
        before = 0
        told = nil
        drops = []
        waits = []
    }

    /// The player opens something else, or the same channel again: its connection is needed now.
    /// `isDrop`: the picture broke off and is opened again.
    func hangUp(isDrop: Bool = false, at date: Date = Date()) {
        guard let listener else { return }
        if isDrop {
            // Some accounts let go of the picture for the second connection, at once or when they are looked at the next
            // time. Once can be chance.
            drops = drops.filter { date.timeIntervalSince($0.at) < 900 } + [(date, date.timeIntervalSince(askedAt) < Self.settled)]
            if drops.count > 2 || drops.filter(\.wasSoon).count > 1 { return fail(LivePictureGuard.gaveWay) }
        }
        before += listener.clock.end + 5
        listener.stop()
        self.listener = nil
        opened = nil
        place = LiveSoundPlace()
        keeper = LivePictureGuard()
        isWaiting = false
        tell?(["type": "gap"])
        say(place: nil)
    }

    private func listen(to picture: Picture) {
        guard let ears = makeEars(language) else { return fail("This iPhone can't turn speech into text.") }
        var source = MadeSound.Source(url: picture.url, headers: picture.headers, live: true)
        source.language = picture.language
        source.track = picture.track
        heardTrack = (picture.language, picture.track)
        askedAt = Date()
        let listener = MadeListener(language: language, ears: ears)
        listener.onEvent = { [weak self, weak listener] event in
            MainActor.assumeIsolated { if let self, let listener, self.listener === listener { self.handle(event) } }
        }
        self.listener = listener
        listener.allow(LiveSoundPlace.ahead / 2)
        listener.start(source)
    }

    func handle(_ event: MadeListener.Event, at date: Date = Date()) {
        guard let listener else { return }
        switch event {
        case .loading(let progress):
            var message: [String: Any] = ["type": "state", "phase": "loading"]
            if let progress { message["progress"] = progress }
            tell?(message)
        case .opened(let opened):
            self.opened = (date, opened.format, opened.startTime)
            tell?(["type": "state", "phase": "listening"])
        case .words(let words, let final, let heard):
            // With time to spare only finished words are used: they are right more often, and have exact times.
            if !final, let now = place.now, listener.clock.end - now > 12 { return }
            tell?(["type": "text", "words": words.map { [$0.text, $0.start + before, $0.end + before] as [Any] }, "final": final, "heard": heard + before])
        case .broken(let at): tell?(["type": "gap", "at": at + before])
        case .ended: break
        case .failed(let message):
            // A channel's connection can break off at any time, and is let go by the server in a long pause.
            if isSettled(at: date) || LivePictureGuard.isWorthAnotherTry(opened: opened.map { ($0.at, $0.format) }, at: date) { return hangUp() }
            fail("Subling stopped listening. \(message.hasSuffix(".") ? message : message + ".")")
        }
    }

    /// Five times a second.
    func tick(at date: Date = Date()) {
        guard isOn, let picture = picture() else { return }
        if isTooHot() { return fail(Self.tooHot) }
        if picture.isAway { return hangUp() }
        guard let listener else {
            if picture.isPlaying, !picture.isPaused, !picture.isHungry { listen(to: picture) }
            return
        }
        if keeper.mustGo(opened: opened.map { ($0.at, $0.format) }, isPlaying: picture.isPlaying, isHungry: picture.isHungry, at: date) {
            if isSettled(at: date) { return hangUp(isDrop: !picture.isPlaying, at: date) }
            return fail(LivePictureGuard.gaveWay)
        }
        guard picture.isPlaying, let opened else { return }
        // Another sound track was picked.
        if picture.language != heardTrack.language || picture.track != heardTrack.track { return hangUp() }
        // The picture waits for data: it gets the whole connection.
        if picture.isHungry != isWaiting {
            isWaiting = picture.isHungry
            if isWaiting {
                waits = waits.filter { date.timeIntervalSince($0) < 300 } + [date]
                if waits.count > 4 { return fail(Self.tooSlow) }
            }
        }
        let base = picture.start ?? opened.start
        let until = place.follow(picture.position + base, in: listener.clock, isStill: picture.isPaused || picture.isHungry, speed: picture.speed,
                                    waiting: picture.waiting, at: date)
        listener.allow(isWaiting ? 0 : until)
        say(place: place.now.map { $0 + before - picture.position })
    }

    private func isSettled(at date: Date) -> Bool { opened.map { date.timeIntervalSince($0.at) > Self.settled } ?? false }

    private func say(place add: Double?) {
        if let told, told == add || (told != nil && add != nil && abs(told! - add!) < 0.05) { return }
        told = .some(add)
        tell?(["type": "place", "add": add ?? NSNull()])
    }

    private func fail(_ message: String) {
        let tell = tell
        stop()
        tell?(["problem": message])
    }
}
