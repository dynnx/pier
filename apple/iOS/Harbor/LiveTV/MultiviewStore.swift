import AVFoundation
import Foundation
import Observation
import UIKit

// Multiview: up to four live channels at once, each on its own mpv engine. One tile has the sound.

/// How the tiles are arranged.
enum MultiviewLayout: String, CaseIterable, Identifiable, Sendable {
    /// Three tiles use one big + two small; anything else is an even grid.
    case auto
    /// Equal tiles: two split the screen, three and four use a 2×2 grid.
    case grid
    /// The tile with the sound is big, the others sit beside (or below) it.
    case focus

    var id: String { rawValue }
    var title: String {
        switch self {
        case .auto: "Automatic"
        case .grid: "Grid"
        case .focus: "One large"
        }
    }
    var symbol: String {
        switch self {
        case .auto: "rectangle.3.group"
        case .grid: "square.grid.2x2"
        case .focus: "rectangle.leadinghalf.inset.filled"
        }
    }
}

/// Picture quality for adaptive (HLS) channels in Multiview. Fixed-bitrate streams are unaffected.
enum MultiviewQuality: String, CaseIterable, Identifiable, Sendable {
    case best, balanced, saver

    var id: String { rawValue }
    var title: String {
        switch self {
        case .best: "Best"
        case .balanced: "Balanced"
        case .saver: "Data saver"
        }
    }
    /// Value for mpv's `hls-bitrate`.
    var hlsBitrate: String {
        switch self {
        case .best: "max"
        case .balanced: "4000000"
        case .saver: "1500000"
        }
    }
}

/// One channel in Multiview. Owns its mpv engine while Multiview is on screen.
@Observable
@MainActor
final class MultiviewTile: Identifiable {
    enum Phase: Equatable {
        case idle
        case loading
        case playing
        /// Waiting to try again; the number is the attempt.
        case reconnecting(Int)
        case failed(String)
    }

    let id = UUID()
    private(set) var channel: LiveChannel
    private(set) var phase: Phase = .idle
    /// The layer mpv draws into; nil until the engine exists.
    private(set) var layer: MPVVideoLayer?
    private(set) var hasAudio = false

    @ObservationIgnored private(set) var engine: MPVPlayerEngine?
    @ObservationIgnored private(set) var videoAspect = 0.0
    /// Paused by hand. The picture stays; the channel itself goes on.
    private(set) var isPaused = false
    /// Held back by the viewer, so this is no longer what is being sent now.
    private(set) var isBehind = false
    private(set) var tracks: [PlayerTrack] = []
    /// The picture quality of this channel only; nil follows the setting.
    private(set) var ownQuality: MultiviewQuality?
    /// Subling over this channel. The store puts it on and takes it off.
    private(set) var subling: SublingOverlay?
    @ObservationIgnored private(set) var currentURL = URL(string: "about:blank")!
    @ObservationIgnored private(set) var currentHeaders: [String: String] = [:]
    @ObservationIgnored private(set) var position = 0.0
    @ObservationIgnored private(set) var cachedUntil = 0.0
    @ObservationIgnored private(set) var videoSize = CGSize.zero
    @ObservationIgnored private(set) var isReady = false
    @ObservationIgnored private var pausedAt: Date?
    /// The viewer's picks, for the next time this channel is opened.
    @ObservationIgnored private var pickedSound: PlayerTrack?
    @ObservationIgnored private var pickedSubtitle: PlayerTrack?
    @ObservationIgnored private var retries = 0
    @ObservationIgnored private var retryTask: Task<Void, Never>?
    @ObservationIgnored private var watchdog: Task<Void, Never>?
    @ObservationIgnored private var lastProgress = Date()
    @ObservationIgnored private var lastPosition = -1.0
    @ObservationIgnored private var awaitingStart = false
    @ObservationIgnored private var suspended = false

    /// Attempts before a tile gives up and shows "Try again".
    private static let maxRetries = 6

    init(channel: LiveChannel) {
        self.channel = channel
    }

    // MARK: Lifecycle

    /// Creates the engine and starts the channel. Does nothing when already running.
    func start(focused: Bool) {
        hasAudio = focused
        guard engine == nil else { return }
        var config = MPVPlayerEngine.Configuration()
        config.isLive = true
        config.hardwareDecoding = AppSettings.shared.hardwareDecoding
        // Several HDR surfaces at once fight over the display's headroom; tiles stay SDR.
        config.hdrPassthrough = false
        config.subtitleLanguages = []
        config.volume = 100
        config.speed = 1
        guard let engine = MPVPlayerEngine(configuration: config) else {
            phase = .failed("The video engine could not start.")
            return
        }
        self.engine = engine
        layer = engine.layer
        engine.onEvent = { [weak self] event in self?.handle(event) }
        // A small tile never needs to stall for a deep buffer: keep playing through short gaps.
        engine.set("cache-pause", false)
        engine.set("sid", "no")
        engine.set("hls-bitrate", (ownQuality ?? MultiviewStore.shared.quality).hlsBitrate)
        applyFocus()
        suspended = false
        retries = 0
        load()
        startWatchdog()
    }

    /// Destroys the engine. `completion` runs on the main thread once mpv is gone.
    func stop(completion: (() -> Void)? = nil) {
        retryTask?.cancel()
        watchdog?.cancel()
        retryTask = nil
        watchdog = nil
        setSubling(false)
        phase = .idle
        layer = nil
        isReady = false
        (isPaused, isBehind, pausedAt) = (false, false, nil)
        tracks = []
        let engine = engine
        self.engine = nil
        if let engine { engine.shutdown(completion: completion) } else { completion?() }
    }

    /// Stops the stream but keeps the engine (app in the background).
    func suspend() {
        guard engine != nil, !suspended else { return }
        suspended = true
        retryTask?.cancel()
        awaitingStart = true
        isReady = false
        subling?.opensFile()
        engine?.stop()
        engine?.setVideoEnabled(false)
        if !isPaused { phase = .loading }
    }

    func resume() {
        guard engine != nil, suspended else { return }
        suspended = false
        engine?.setVideoEnabled(true)
        // One paused by hand stays paused, and Play goes on with what is live then.
        if isPaused { pausedAt = .distantPast; return }
        retries = 0
        load()
    }

    // MARK: Actions

    func setFocused(_ focused: Bool) {
        guard hasAudio != focused else { return }
        hasAudio = focused
        applyFocus()
    }

    func swap(to channel: LiveChannel) {
        self.channel = channel
        retries = 0
        (pickedSound, pickedSubtitle, ownQuality) = (nil, nil, nil)
        engine?.set("hls-bitrate", MultiviewStore.shared.quality.hlsBitrate)
        guard engine != nil else { return }
        load()
    }

    func retry() {
        retries = 0
        if engine == nil { start(focused: hasAudio); MultiviewStore.shared.placeSubling() } else { load() }
    }

    // MARK: Player controls

    /// A small tile keeps a few seconds only. Paused for longer, it goes on with what is being sent now.
    static let longestPause: TimeInterval = 20

    func setPaused(_ paused: Bool) {
        guard let engine, phase == .playing, paused != isPaused else { return }
        isPaused = paused
        if paused {
            pausedAt = Date()
            engine.set("pause", true)
        } else {
            let away = pausedAt.map { Date().timeIntervalSince($0) } ?? 0
            pausedAt = nil
            lastProgress = Date()
            if away > Self.longestPause { goLive() } else {
                if away > 2 { isBehind = true }
                engine.set("pause", false)
            }
        }
        subling?.chromeChanged()
    }

    /// Back to what the channel is sending now.
    func goLive() {
        retries = 0
        load()
    }

    var sounds: [PlayerTrack] { tracks.filter { $0.kind == .audio } }
    var hasQualities: Bool { tracks.filter { $0.kind == .video }.count > 1 }

    func selectSound(_ track: PlayerTrack) {
        pickedSound = track
        engine?.set("aid", String(track.id))
    }

    func selectSubtitle(_ track: PlayerTrack?) {
        pickedSubtitle = track
        engine?.set("sid", track.map { String($0.id) } ?? "no")
    }

    /// Read when a channel is opened, so it is opened again.
    func setQuality(_ quality: MultiviewQuality) {
        guard quality != ownQuality ?? MultiviewStore.shared.quality else { return }
        ownQuality = quality
        engine?.set("hls-bitrate", quality.hlsBitrate)
        goLive()
    }

    func setSubling(_ on: Bool) {
        if on {
            if subling == nil, engine != nil { subling = SublingOverlay(vm: self) }
        } else if let overlay = subling {
            subling = nil
            overlay.tearDown()
        }
    }

    /// Opening a channel numbers its tracks anew.
    private func putBackPicked() {
        if let track = pickedSound?.twin(in: sounds), !track.isSelected { engine?.set("aid", String(track.id)) }
        if let track = pickedSubtitle?.twin(in: subtitleTracks), !track.isSelected { engine?.set("sid", String(track.id)) }
    }

    /// The tile's view changed size (layout change, rotation).
    func surfaceResized() {
        engine?.outputSizeChanged(displayAspect: videoAspect)
    }

    // MARK: Internals

    /// The tile with the sound gets a normal live buffer; the others keep only a few seconds.
    private func applyFocus() {
        guard let engine else { return }
        engine.set("mute", !hasAudio)
        engine.set("volume", hasAudio ? 100.0 : 0.0)
        engine.set("demuxer-max-bytes", hasAudio ? "24MiB" : "6MiB")
        engine.set("demuxer-max-back-bytes", hasAudio ? "4MiB" : "1MiB")
        engine.set("demuxer-readahead-secs", hasAudio ? "8" : "3")
    }

    private func load() {
        retryTask?.cancel()
        guard let engine, !suspended else { return }
        guard let url = LiveTVStore.shared.streamURL(for: channel) else {
            phase = .failed(channel.streamID != nil ? "The login for this playlist is missing." : "This channel's address is not valid.")
            return
        }
        phase = retries == 0 ? .loading : .reconnecting(retries)
        awaitingStart = true
        lastProgress = Date()
        lastPosition = -1
        currentURL = url
        currentHeaders = LiveTVStore.shared.headers(for: channel)
        (isPaused, isBehind, pausedAt, isReady) = (false, false, nil, false)
        (position, cachedUntil, videoSize) = (0, 0, .zero)
        engine.set("sid", "no")     // the numbers of the last channel mean nothing here
        engine.set("aid", "auto")
        engine.load(url: url, headers: currentHeaders)
        engine.set("pause", false)
        subling?.opensFile()
    }

    private func handle(_ event: MPVEvent) {
        guard engine != nil, !suspended else { return }
        switch event {
        case .startFile:
            awaitingStart = false
        case .fileLoaded:
            break
        case .playbackRestart:
            guard !awaitingStart else { break }
            lastProgress = Date()
            phase = .playing
            if !isReady {
                isReady = true
                putBackPicked()
            }
        case .endFile:
            if !awaitingStart { reconnect(reason: "The stream ended.") }
        case .endFileError(let message):
            // An error for a stream a newer load already replaced is not interesting.
            if !awaitingStart { reconnect(reason: PlayerViewModel.message(for: message)) }
        case .property(let name, let value):
            switch name {
            case "time-pos":
                guard let position = value.double else { break }
                self.position = max(0, position)
                if position != lastPosition {
                    lastPosition = position
                    lastProgress = Date()
                    // Playing for a while again: the next drop starts its backoff from the beginning.
                    if phase == .playing, retries > 0, position > 20 { retries = 0 }
                }
            case "eof-reached":
                if value.bool == true, phase == .playing { reconnect(reason: "The stream ended.") }
            case "video-params/aspect":
                videoAspect = value.double ?? 0
            case "video-params/w": videoSize.width = CGFloat(value.int ?? 0)
            case "video-params/h": videoSize.height = CGFloat(value.int ?? 0)
            case "demuxer-cache-time": cachedUntil = value.double ?? 0
            case "track-list":
                let all = (value.array ?? []).compactMap(PlayerTrack.init(node:))
                if all != tracks { tracks = all }
            default:
                break
            }
        }
        subling?.handle(event)
    }

    private func reconnect(reason: String) {
        guard engine != nil, !suspended else { return }
        guard retries < Self.maxRetries else {
            phase = .failed(reason)
            return
        }
        retries += 1
        phase = .reconnecting(retries)
        awaitingStart = true      // ignore anything further from the dead stream
        lastProgress = Date()
        let delay = min(pow(2.0, Double(retries - 1)), 15)
        retryTask?.cancel()
        retryTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled, let self else { return }
            self.load()
        }
    }

    /// Catches streams that stop delivering without ever reporting an error.
    private func startWatchdog() {
        watchdog?.cancel()
        watchdog = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(4))
                guard !Task.isCancelled, let self else { return }
                guard self.engine != nil, !self.suspended else { continue }
                let quiet = Date().timeIntervalSince(self.lastProgress)
                switch self.phase {
                case .playing where quiet > 12 && !self.isPaused:
                    self.reconnect(reason: "The stream stopped.")
                case .loading where quiet > 30:
                    self.reconnect(reason: "The server took too long to answer.")
                case .reconnecting where quiet > 45:
                    self.reconnect(reason: "The server took too long to answer.")
                default:
                    break
                }
            }
        }
    }
}

/// State of the Multiview screen. Tiles outlive the screen (so channels can be collected from the
/// channel list first); engines only exist while it is on screen.
@Observable
@MainActor
final class MultiviewStore {
    static let shared = MultiviewStore()

    /// Hard limit: four decoders and four network streams is what a phone can carry.
    static let hardLimit = 4

    private(set) var tiles: [MultiviewTile] = []
    private(set) var focusedID: UUID?
    /// True when even the focused tile is silent.
    private(set) var allMuted = false
    /// Subling writes over the channel with the sound.
    private(set) var isSublingOn = false
    /// The buttons over the tiles show. Subling keeps its line clear of them.
    var chromeVisible = true { didSet { if chromeVisible != oldValue { focused?.subling?.chromeChanged() } } }
    /// Drives the full-screen cover.
    var isPresented = false

    var layout: MultiviewLayout { didSet { defaults.set(layout.rawValue, forKey: Keys.layout) } }
    var quality: MultiviewQuality { didSet { defaults.set(quality.rawValue, forKey: Keys.quality) } }
    /// 2...4.
    var maxTiles: Int {
        didSet {
            let clamped = min(max(maxTiles, 2), Self.hardLimit)
            if clamped != maxTiles { maxTiles = clamped; return }
            defaults.set(maxTiles, forKey: Keys.maxTiles)
        }
    }
    var rememberChannels: Bool { didSet { defaults.set(rememberChannels, forKey: Keys.remember) } }

    @ObservationIgnored private let defaults = UserDefaults.standard
    @ObservationIgnored private var active = false
    @ObservationIgnored private var restored = false
    @ObservationIgnored private var observers: [NSObjectProtocol] = []
    @ObservationIgnored private var waking: Task<Void, Never>?
    @ObservationIgnored private var pendingShutdowns = 0

    private enum Keys {
        static let layout = "multiview.layout"
        static let quality = "multiview.quality"
        static let maxTiles = "multiview.maxTiles"
        static let remember = "multiview.remember"
        static let channels = "multiview.channels"
    }

    private static let sessionQueue = DispatchQueue(label: "harbor.multiview.audio-session")

    private init() {
        layout = defaults.string(forKey: Keys.layout).flatMap(MultiviewLayout.init(rawValue:)) ?? .auto
        quality = defaults.string(forKey: Keys.quality).flatMap(MultiviewQuality.init(rawValue:)) ?? .balanced
        maxTiles = min(max(defaults.object(forKey: Keys.maxTiles) as? Int ?? Self.hardLimit, 2), Self.hardLimit)
        rememberChannels = defaults.object(forKey: Keys.remember) as? Bool ?? true
    }

    // MARK: Queries

    var isFull: Bool { tiles.count >= maxTiles }
    var focused: MultiviewTile? { tiles.first { $0.id == focusedID } }
    func contains(_ channel: LiveChannel) -> Bool { tiles.contains { $0.channel.id == channel.id } }

    // MARK: Editing

    /// Adds a channel as a new tile. Returns false when Multiview is full or already shows it.
    @discardableResult
    func add(_ channel: LiveChannel) -> Bool {
        restoreIfNeeded()
        guard !isFull, !contains(channel) else { return false }
        let tile = MultiviewTile(channel: channel)
        tiles.append(tile)
        if focusedID == nil { focusedID = tile.id }
        if active { tile.start(focused: hasSound(tile)); placeSubling() }
        save()
        return true
    }

    func remove(_ tile: MultiviewTile) {
        guard let index = tiles.firstIndex(where: { $0.id == tile.id }) else { return }
        tiles.remove(at: index)
        tile.stop()
        if focusedID == tile.id {
            focusedID = tiles.isEmpty ? nil : tiles[min(index, tiles.count - 1)].id
            applyFocus()
        }
        save()
    }

    func removeAll() {
        for tile in tiles { tile.stop() }
        tiles.removeAll()
        focusedID = nil
        save()
    }

    func swap(_ tile: MultiviewTile, to channel: LiveChannel) {
        guard !contains(channel) else { return }
        tile.swap(to: channel)
        save()
    }

    /// Gives a tile the sound and mutes the rest.
    func focus(_ tile: MultiviewTile) {
        guard focusedID != tile.id || allMuted else { return }
        focusedID = tile.id
        allMuted = false
        applyFocus()
    }

    /// Silences every tile, or gives the sound back to the focused one.
    func toggleMute() {
        allMuted.toggle()
        applyFocus()
    }

    private func hasSound(_ tile: MultiviewTile) -> Bool { tile.id == focusedID && !allMuted }

    private func applyFocus() {
        for tile in tiles { tile.setFocused(hasSound(tile)) }
        placeSubling()
    }

    // MARK: Subling

    /// A film in the corner of the screen has it already: there is one Subling at a time.
    var canUseSubling: Bool { PlayerViewModel.current?.subling == nil }

    func setSubling(_ on: Bool) {
        isSublingOn = on && canUseSubling
        placeSubling()
        if !isSublingOn { SublingRuntime.shutdownIfIdle() }
    }

    /// It goes with the sound: off the one before first, since both would speak for the same page.
    fileprivate func placeSubling() {
        for tile in tiles where tile.id != focusedID || !isSublingOn || !active { tile.setSubling(false) }
        if isSublingOn, active { focused?.setSubling(true) }
    }

    // MARK: Presentation

    /// Opens the Multiview screen.
    func present() {
        restoreIfNeeded()
        isPresented = true
    }

    /// Called when the screen appears: starts every tile.
    func activate() {
        guard !active else { return }
        active = true
        RadioStore.player.stop()
        restoreIfNeeded()
        while tiles.count > maxTiles { tiles.removeLast() }
        if focused == nil { focusedID = tiles.first?.id }
        UIApplication.shared.isIdleTimerDisabled = true
        Self.sessionQueue.async {
            let session = AVAudioSession.sharedInstance()
            try? session.setCategory(.playback, mode: .moviePlayback)
            try? session.setActive(true)
        }
        for tile in tiles { tile.start(focused: hasSound(tile)) }
        placeSubling()

        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil,
                                            queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.waking?.cancel()
                self?.tiles.forEach { $0.suspend() }
            }
        })
        observers.append(center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil,
                                            queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.active else { return }
                UIApplication.shared.isIdleTimerDisabled = true
                self.waking = HeaderRelay.shared.whenAwake { [weak self] _ in
                    guard let self, self.active else { return }
                    self.tiles.forEach { $0.resume() }
                }
            }
        })
        observers.append(center.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil,
                                            queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.shedLoad() }
        })
        observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil,
                                            queue: .main) { [weak self] note in
            let reason = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt)
                .flatMap(AVAudioSession.RouteChangeReason.init(rawValue:))
            MainActor.assumeIsolated {
                // Headphones unplugged / Bluetooth gone: never blast the speaker.
                guard reason == .oldDeviceUnavailable, let self, self.active, !self.allMuted else { return }
                self.toggleMute()
            }
        })
    }

    /// Called when the screen goes away: tears every engine down and lets the phone sleep again.
    func deactivate() {
        guard active else { return }
        active = false
        isSublingOn = false
        waking?.cancel()
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers.removeAll()
        UIApplication.shared.isIdleTimerDisabled = false
        pendingShutdowns += tiles.count
        if tiles.isEmpty { releaseAudioSession() }
        for tile in tiles {
            tile.stop { [weak self] in
                guard let self else { return }
                self.pendingShutdowns -= 1
                if self.pendingShutdowns == 0 { self.releaseAudioSession() }
            }
        }
        SublingRuntime.shutdownIfIdle()
    }

    /// Give the audio session up once mpv's outputs are gone, unless Multiview or the player took over.
    private func releaseAudioSession() {
        guard !active, PlayerViewModel.current == nil else { return }
        Self.sessionQueue.async {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }

    /// Memory pressure: drop the last tile that doesn't have the sound rather than be killed.
    private func shedLoad() {
        guard active, tiles.count > 2, let victim = tiles.last(where: { $0.id != focusedID }) else { return }
        remove(victim)
        notice = "Closed \u{201C}\(victim.channel.name)\u{201D} to free memory"
    }

    /// A short message for the screen to show (and clear).
    var notice: String?

    // MARK: Persistence

    private func save() {
        guard rememberChannels else { return }
        defaults.set(tiles.map(\.channel.id), forKey: Keys.channels)
    }

    /// Brings back the last session's channels the first time Multiview is used after launch.
    private func restoreIfNeeded() {
        guard !restored else { return }
        // The catalog loads asynchronously; try again later if it isn't there yet.
        let catalog = LiveTVStore.shared.catalog
        guard !catalog.channels.isEmpty else { return }
        restored = true
        guard rememberChannels, tiles.isEmpty else { return }
        let ids = defaults.stringArray(forKey: Keys.channels) ?? []
        for id in ids.prefix(maxTiles) {
            guard let channel = catalog.channel(id) else { continue }
            let tile = MultiviewTile(channel: channel)
            tiles.append(tile)
            if active { tile.start(focused: false) }
        }
        if focusedID == nil { focusedID = tiles.first?.id }
        applyFocus()
    }

    /// Forgets the remembered channels (used when the setting is switched off).
    func forgetChannels() {
        defaults.removeObject(forKey: Keys.channels)
    }
}

// MARK: - Subling

extension MultiviewTile: SublingStage {
    var title: String { channel.name }
    var subtitle: String? { nil }
    var sublingMedia: String? { nil }
    var isLive: Bool { true }
    var currentChannel: PlaybackChannel? {
        PlaybackChannel(id: channel.id, name: channel.name, url: currentURL, headers: currentHeaders,
                        maxConnections: LiveTVStore.shared.maxConnections(for: channel))
    }
    var isPlayingHere: Bool { phase == .playing }
    /// Tiles play through short gaps, so they never wait for data.
    var isBuffering: Bool { false }
    var isSeeking: Bool { false }
    var hasEnded: Bool { false }
    var duration: Double { 0 }
    var speed: Double { 1 }
    var audioTracks: [PlayerTrack] { sounds }
    var subtitleTracks: [PlayerTrack] { tracks.filter { $0.kind == .sub } }
    var externalSubtitles: [SubtitleTrack] { [] }
    var showsWholePicture: Bool { true }
    var isInCorner: Bool { false }
    var isAwayFromScreen: Bool { suspended }
    var isLocked: Bool { false }
    var hasPanel: Bool { false }
    var controlsVisible: Bool { MultiviewStore.shared.chromeVisible }
    /// Subling hears the channel over a connection of its own. No picture may lose its place for that.
    var isOnlyConnection: Bool {
        guard let most = LiveTVStore.shared.maxConnections(for: channel), most > 0 else { return false }
        return MultiviewStore.shared.tiles.filter { $0.channel.playlistID == channel.playlistID }.count >= most
    }
    var sublingBars: (top: CGFloat, bottom: CGFloat) { (44, 46) }
    func setSpeed(_ value: Double) {}
    func sublingSeek(to seconds: Double) {}
    func sublingSetPaused(_ paused: Bool) { setPaused(paused) }
}
