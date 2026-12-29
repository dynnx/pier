import Darwin
import Foundation
import Network
import Observation

/// Finds Chromecast and Google TV, Roku and DLNA devices on the local network and plays a direct stream URL on one of them.
///
/// Discovery is off until the viewer turns it on (`discoveryEnabled`): the first search makes iOS ask for
/// local-network access. Only one cast runs at a time.
@Observable
@MainActor
final class CastStore {
    static let shared = CastStore()
    private static let enabledKey = "castDiscoveryEnabled"

    // MARK: Discovery state

    /// The viewer's opt-in. Off by default; turning it on is what triggers the local-network permission prompt.
    var discoveryEnabled: Bool {
        didSet {
            UserDefaults.standard.set(discoveryEnabled, forKey: Self.enabledKey)
            if discoveryEnabled {
                if watchers > 0 { startSearching() }
            } else {
                stopSearching()
                chromecasts = []
                upnp = [:]
                rebuildDevices()
            }
        }
    }
    private(set) var devices: [CastDevice] = []
    private(set) var isScanning = false
    /// Why discovery cannot work (permission denied, missing Info.plist entry).
    private(set) var discoveryProblem: String?

    // MARK: Session state

    /// The device a connection is being made to.
    private(set) var connectingID: String?
    /// The last failure, for the picker and the remote.
    var errorMessage: String?
    private(set) var activeDevice: CastDevice?
    private(set) var media: CastMedia?
    private(set) var playerState: CastPlayerState = .idle
    private(set) var position = 0.0
    private(set) var duration = 0.0
    /// When the device last said how far it is. `position` is that old.
    @ObservationIgnored private(set) var heardAt: ContinuousClock.Instant?
    /// How far the last cast got.
    @ObservationIgnored private(set) var ended: CastEnded?

    var isCasting: Bool { activeDevice != nil }
    var isPaused: Bool { playerState == .paused }
    /// Roku's control protocol has no absolute seek, and live streams have nowhere to seek to.
    var canSeek: Bool {
        guard let device = activeDevice, let media else { return false }
        return device.kind != .roku && !media.isLive && duration > 0
    }

    @ObservationIgnored private var watchers = 0
    @ObservationIgnored private var scanLoop: Task<Void, Never>?
    @ObservationIgnored private let browser = ChromecastBrowser()
    @ObservationIgnored private var chromecasts: [CastDevice] = []
    /// DLNA and Roku devices with the time each last answered a search.
    @ObservationIgnored private var upnp: [String: (device: CastDevice, seen: Date)] = [:]

    @ObservationIgnored private var chromecast: ChromecastSession?
    /// What was started on a Chromecast that can't be reached for the moment.
    @ObservationIgnored private var lost: (session: String, media: Int?)?
    /// When the device last had the film on, and whether it ran.
    @ObservationIgnored private var lastOn: (at: ContinuousClock.Instant, isPlaying: Bool)?
    @ObservationIgnored private var poller: Task<Void, Never>?
    @ObservationIgnored private var endHandler: ((Double) -> Void)?
    @ObservationIgnored private var placeHandler: ((Double) -> Void)?
    @ObservationIgnored private var pace = CastPace()
    @ObservationIgnored private var hasPlayed = false
    @ObservationIgnored private var startedAt = Date()
    @ObservationIgnored private var pollFailures = 0
    /// Consecutive polls that reported the receiver idle. Some TVs report STOPPED for a moment while seeking.
    @ObservationIgnored private var idleStreak = 0
    /// The furthest position reported while the stream was actually loaded; a stopped renderer reports zero.
    @ObservationIgnored private var lastPosition = 0.0
    /// While a seek settles, the receiver still reports the old position; ignore it until then.
    @ObservationIgnored private var holdPositionUntil = Date.distantPast
    /// Bumped for every new cast and every end, so late callbacks of an old session are ignored.
    @ObservationIgnored private var generation = 0

    private init() {
        discoveryEnabled = UserDefaults.standard.bool(forKey: Self.enabledKey)
        browser.onDevices = { [weak self] found in
            guard let self, self.discoveryEnabled else { return }
            self.chromecasts = found
            self.rebuildDevices()
        }
        browser.onProblem = { [weak self] problem in self?.discoveryProblem = problem }
    }

    // MARK: - Discovery

    /// Call when a device list comes on screen; pair with `endDiscovery()`. Does nothing until discovery is enabled.
    func beginDiscovery() {
        watchers += 1
        if discoveryEnabled { startSearching() }
    }

    func endDiscovery() {
        watchers = max(0, watchers - 1)
        if watchers == 0 { stopSearching() }
    }

    /// Runs one more search now.
    func refresh() {
        guard discoveryEnabled, watchers > 0 else { return }
        stopSearching()
        startSearching()
    }

    private func startSearching() {
        guard scanLoop == nil else { return }
        browser.start()
        scanLoop = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                await self?.scan()
                try? await Task.sleep(for: .seconds(6))
            }
        }
    }

    private func stopSearching() {
        scanLoop?.cancel()
        scanLoop = nil
        browser.stop()
        isScanning = false
    }

    /// One SSDP search for DLNA renderers and Rokus.
    private func scan() async {
        isScanning = true
        let replies = await Task.detached(priority: .utility) { SSDP.search(timeout: 2.5) }.value
        async let renderers = DLNAClient.resolve(replies)
        async let rokus = RokuClient.resolve(replies)
        let found = await renderers + rokus
        guard discoveryEnabled else { return }
        let now = Date()
        for device in found { upnp[device.id] = (device, now) }
        // A device that misses a search or two is kept; TVs answer SSDP unreliably.
        upnp = upnp.filter { now.timeIntervalSince($0.value.seen) < 45 || $0.key == activeDevice?.id }
        rebuildDevices()
        isScanning = false
    }

    /// Desktop's `dedupe_by_host`: one entry per device, keeping the better protocol when a TV answers as several.
    private func rebuildDevices() {
        var byHost: [String: CastDevice] = [:]
        for device in upnp.values.map(\.device) {
            let host = device.host.split(separator: ":").first.map(String.init) ?? device.id
            if let existing = byHost[host], existing.kind.priority <= device.kind.priority { continue }
            byHost[host] = device
        }
        // A Chromecast is found by name, not address, so a TV that is both is matched on its name.
        let castNames = Set(chromecasts.map { $0.name.lowercased() })
        let others = byHost.values.filter { !castNames.contains($0.name.lowercased()) }
        devices = (chromecasts + others).sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    // MARK: - Casting

    /// Sends `media` to `device`. Returns true once the receiver accepted it; on failure `errorMessage` says why.
    /// `onEnded` runs once when this cast ends for any reason, with the last known position in seconds.
    /// `onPlace` runs about every 15 seconds while it plays, so the place is saved even if this app is closed meanwhile.
    /// `onLoading` runs right before the device is given it, which then plays it also without this app, and when that didn't work.
    @discardableResult
    func cast(_ media: CastMedia, to device: CastDevice, onEnded: ((Double) -> Void)? = nil, onPlace: ((Double) -> Void)? = nil,
              onLoading: ((CastSending) -> Void)? = nil) async -> Bool {
        guard connectingID == nil else { return false }
        errorMessage = nil
        if case .notCastable(let reason) = CastAbility.check(url: media.url, headers: media.headers) {
            errorMessage = reason
            return false
        }
        connectingID = device.id
        defer { connectingID = nil }
        if isCasting { await stop() }
        generation += 1
        let mine = generation
        var isStopped = false

        do {
            // Ask the stream's server what it serves, with no headers, exactly as the TV will.
            async let asked: Void = GrownUpFilms.ask(device.id, look)
            let probe = await CastProbe.run(media.url)
            await asked
            if let status = probe.status, status == 401 || status == 403 {
                let ability = CastAbility.check(url: media.url, headers: media.headers)
                throw CastError("The stream's server refused a plain request, so it would refuse the TV as well. "
                    + (ability.headerExplanation ?? "Its link may have expired, or it only answers this \(CastHere.name). Try another source."))
            }
            switch device.kind {
            case .dlna:
                let mime = CastMIME.dlna(url: media.url, served: probe.contentType, isLive: media.isLive)
                do {
                    onLoading?(.loading(Self.trace(of: device, media)))
                    try await DLNAClient.load(device, media: media, mime: mime)
                    try finish(starting: device, media, generation: mine, onEnded: onEnded, onPlace: onPlace)
                } catch let error as CastError where error.unanswered {
                    // Some receivers (EShare among them) restart their renderer on a new port after every stop,
                    // which leaves the control URL dead. Search again and retry on the fresh address.
                    await scan()
                    guard let fresh = upnp[device.id]?.device, fresh.controlURL != device.controlURL else { throw error }
                    onLoading?(.loading(Self.trace(of: fresh, media)))
                    try await DLNAClient.load(fresh, media: media, mime: mime)
                    try finish(starting: fresh, media, generation: mine, onEnded: onEnded, onPlace: onPlace)
                }
            case .roku:
                onLoading?(.loading(Self.trace(of: device, media)))
                try await RokuClient.load(device, media: media, served: probe.contentType)
                try finish(starting: device, media, generation: mine, onEnded: onEnded, onPlace: onPlace)
            case .chromecast:
                guard let endpoint = device.endpoint else { throw CastError("This Chromecast is no longer on the network.") }
                let session = try await connectChromecast(endpoint)
                do {
                    try await session.launch()
                    onLoading?(.loading(Self.trace(of: device, media, session: session.sessionID)))
                    try await session.load(url: media.url, contentType: CastMIME.chromecast(url: media.url, served: probe.contentType),
                                           title: media.title, poster: media.poster, position: media.position, isLive: media.isLive)
                    try finish(starting: device, media, generation: mine, onEnded: onEnded, onPlace: onPlace)
                } catch {
                    isStopped = await session.stopAndClose()
                    throw error
                }
                listen(to: session, generation: mine)
            }
            #if os(iOS)
            Haptics.success()
            #endif
            return true
        } catch {
            onLoading?((error as? CastError)?.unanswered == true ? .unanswered : .refused)
            if isStopped { onLoading?(.stopped(device.id)) }
            if generation == mine { errorMessage = CastError.humanized(error).message }
            #if os(iOS)
            Haptics.warn()
            #endif
            return false
        }
    }

    private func listen(to session: ChromecastSession, generation mine: Int) {
        chromecast = session
        session.onStatus = { [weak self] status in
            guard let self, self.generation == mine else { return }
            self.apply(status)
        }
        session.onClosed = { [weak self, weak session] reason, isLost in
            guard let self, self.generation == mine else { return }
            guard isLost, let id = session?.sessionID else { return self.endSession(message: reason, isOver: true) }
            self.chromecast = nil
            self.lost = (id, session?.mediaSessionID)
            Task { await self.findAgain(generation: mine, reason: reason) }
        }
    }

    /// A Chromecast plays on when the connection breaks, which it does whenever this device sleeps for long. So the running
    /// film is looked for before the cast is called over.
    private func findAgain(generation mine: Int, reason: String) async {
        var tries = 0
        while tries < 4 {
            let before = Date()
            if tries > 0 { try? await Task.sleep(for: .seconds(tries * 2)) }
            guard generation == mine, let endpoint = activeDevice?.endpoint, let lost, let media else { return }
            let session = ChromecastSession(endpoint: endpoint)
            do {
                try await session.connect()
                let status = try await session.rejoin(session: lost.session, media: lost.media, url: media.url)
                guard generation == mine else { return session.close() }
                guard let status else {
                    session.close()
                    return endSession(message: "Casting ended on the device.", isOver: true)
                }
                self.lost = nil
                listen(to: session, generation: mine)
                return apply(status)
            } catch {
                session.close()
                // This device slept in between: that was no fair try.
                tries = Date().timeIntervalSince(before) > 60 ? 0 : tries + 1
            }
        }
        if generation == mine { endSession(message: reason, isLost: true) }
    }

    /// Desktop's `connect_device`: one retry after half a second, since a sleeping device often drops the first try.
    private func connectChromecast(_ endpoint: NWEndpoint) async throws -> ChromecastSession {
        let first = ChromecastSession(endpoint: endpoint)
        do {
            try await first.connect()
            return first
        } catch {
            first.close()
            try await Task.sleep(for: .milliseconds(500))
            let second = ChromecastSession(endpoint: endpoint)
            do {
                try await second.connect()
                return second
            } catch {
                second.close()
                throw CastError.humanized(error)
            }
        }
    }

    private func finish(starting device: CastDevice, _ media: CastMedia, generation mine: Int, onEnded: ((Double) -> Void)?, onPlace: ((Double) -> Void)?) throws {
        // The viewer started another cast, or stopped, while this one was loading.
        guard generation == mine else { throw CastError("Cancelled.") }
        activeDevice = device
        self.media = media
        playerState = .buffering
        position = media.isLive ? 0 : media.position
        duration = 0
        heardAt = .now
        lastOn = nil
        lost = nil
        hasPlayed = false
        startedAt = Date()
        pollFailures = 0
        idleStreak = 0
        lastPosition = position
        endHandler = onEnded
        placeHandler = onPlace
        pace = CastPace()
        startPolling(generation: mine)
    }

    // MARK: - Remote control

    func togglePlayPause() {
        guard isCasting else { return }
        if playerState == .paused || playerState == .idle { play() } else { pause() }
    }

    func play() { command(optimistic: .playing) { device, cast in
        switch device.kind {
        case .dlna: try await DLNAClient.play(device)
        case .roku: try await RokuClient.togglePlayPause(device)
        case .chromecast: try await cast?.play()
        }
    } }

    func pause() { command(optimistic: .paused) { device, cast in
        switch device.kind {
        case .dlna: try await DLNAClient.pause(device)
        case .roku: try await RokuClient.togglePlayPause(device)
        case .chromecast: try await cast?.pause()
        }
    } }

    func seek(to seconds: Double) {
        guard canSeek else { return }
        let target = min(max(0, seconds), max(0, duration - 1))
        position = target
        lastPosition = target
        holdPositionUntil = Date().addingTimeInterval(2.5)
        command(optimistic: nil) { device, cast in
            switch device.kind {
            case .dlna: try await DLNAClient.seek(device, to: target)
            case .chromecast: try await cast?.seek(to: target)
            case .roku: break
            }
        }
    }

    func skip(by seconds: Double) { seek(to: position + seconds) }

    /// Stops playback on the device and ends the cast.
    func stop() async {
        guard let device = activeDevice else { return }
        let session = chromecast, lost = lost, url = media?.url
        chromecast = nil
        endSession(message: nil)
        switch device.kind {
        case .dlna: if (try? await DLNAClient.stop(device)) != nil { GrownUpFilms.over(url, on: device.id) }
        case .roku: if (try? await RokuClient.stop(device)) != nil { GrownUpFilms.over(url, on: device.id) }
        case .chromecast:
            if let session {
                if await session.stopAndClose() { GrownUpFilms.over(url, on: device.id) }
                return
            }
            guard let lost, let url, let endpoint = device.endpoint, let again = try? await connectChromecast(endpoint) else { return }
            guard (try? await again.rejoin(session: lost.session, media: lost.media, url: url)) != nil else { return again.close() }
            if await again.stopAndClose() { GrownUpFilms.over(url, on: device.id) }
        }
    }

    private func command(optimistic: CastPlayerState?, _ work: @escaping (CastDevice, ChromecastSession?) async throws -> Void) {
        guard let device = activeDevice else { return }
        if device.kind == .chromecast, chromecast == nil {
            errorMessage = "Lost contact with \(device.name). Connecting again…"
            return
        }
        // A Roku only has a play/pause toggle; sending it when the state already matches would flip it back.
        if device.kind == .roku, let optimistic, optimistic == playerState { return }
        let mine = generation
        let session = chromecast
        if let optimistic { playerState = optimistic }
        errorMessage = nil
        Task { @MainActor [weak self] in
            do {
                try await work(device, session)
            } catch {
                guard let self, self.generation == mine else { return }
                self.errorMessage = CastError.humanized(error).message
            }
        }
    }

    // MARK: - What was left on a device

    /// The running cast, to ask about later.
    var trace: CastTrace? {
        guard let device = activeDevice, let media else { return nil }
        var trace = Self.trace(of: device, media, session: chromecast?.sessionID ?? lost?.session)
        trace.item = chromecast?.mediaSessionID ?? lost?.media
        (trace.place, trace.duration, trace.isPlaying) = (lastPosition, duration, playerState != .paused)
        return trace
    }
    /// The same for one that is only being started.
    private static func trace(of device: CastDevice, _ media: CastMedia, session: String? = nil) -> CastTrace {
        var service: [String]?
        switch device.endpoint {
        case .service(let name, let type, let domain, _)?: service = [name, type, domain]
        case .hostPort(let host, let port)?: service = ["\(host)", "\(port)"]
        default: break
        }
        return CastTrace(kind: device.kind, id: device.id, name: device.name, controlURL: device.controlURL, service: service,
                         session: session, item: nil, url: media.url, place: media.isLive ? 0 : media.position, duration: media.isLive ? 0 : media.duration,
                         isPlaying: true, isLive: media.isLive)
    }

    /// Whether the device still has it on. Changes nothing there or here.
    func look(for trace: CastTrace) async -> CastTrace.Sight {
        do {
            let status: CastStatus?
            switch trace.kind {
            case .dlna: status = try await DLNAClient.status(trace.device)
            case .roku: status = try await RokuClient.status(trace.device)
            case .chromecast:
                guard let session = try await rejoin(trace) else { return .gone(at: nil) }
                status = session.status
                session.line.close()
            }
            return trace.sight(status)
        } catch { return .silent }
    }

    /// Stops it, after `look` has found it.
    func stop(_ trace: CastTrace) async {
        switch trace.kind {
        case .dlna: _ = try? await DLNAClient.stop(trace.device)
        case .roku: _ = try? await RokuClient.stop(trace.device)
        case .chromecast: await (try? rejoin(trace))?.line.stopAndClose()
        }
    }

    private func rejoin(_ trace: CastTrace) async throws -> (line: ChromecastSession, status: CastStatus)? {
        guard let endpoint = trace.device.endpoint, let id = trace.session else { throw CastError("This Chromecast is no longer on the network.") }
        let line = ChromecastSession(endpoint: endpoint)
        do {
            try await line.connect()
            if let status = try await line.rejoin(session: id, media: trace.item, url: trace.url) { return (line, status) }
            line.close()
            return nil
        } catch {
            line.close()
            throw error
        }
    }

    // MARK: - Status

    private func startPolling(generation mine: Int) {
        poller?.cancel()
        poller = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                guard let self, !Task.isCancelled, self.generation == mine, let device = self.activeDevice else { return }
                switch device.kind {
                case .chromecast:
                    self.chromecast?.requestStatus()
                    self.checkStartup()
                case .dlna, .roku:
                    do {
                        let status = device.kind == .dlna ? try await DLNAClient.status(device) : try await RokuClient.status(device)
                        guard self.generation == mine else { return }
                        self.pollFailures = 0
                        self.apply(status)
                    } catch {
                        guard self.generation == mine else { return }
                        self.pollFailures += 1
                        if self.pollFailures >= 8 {
                            self.endSession(message: "Lost contact with \(device.name). It may have been switched off or left the Wi-Fi.", isLost: true)
                        }
                    }
                }
            }
        }
    }

    private func apply(_ status: CastStatus) {
        guard isCasting else { return }
        heardAt = .now
        if let duration = status.duration { self.duration = duration }
        if let position = status.position, Date() >= holdPositionUntil {
            self.position = position
            if position > 0, status.state != .idle { lastPosition = position }
        }
        if let state = status.state, state != .idle { lastOn = (.now, state != .paused) }
        idleStreak = status.state == .idle && hasPlayed ? idleStreak + 1 : 0
        if let state = status.state {
            if state == .playing || state == .paused { hasPlayed = true }
            // Before the first frame a renderer reports STOPPED or NO_MEDIA_PRESENT; that is still "starting".
            playerState = (state == .idle && !hasPlayed) ? .buffering : state
        }
        if status.failed {
            endSession(message: "\(activeDevice?.name ?? "The device") could not play this stream. Its format may not be supported there, or the source refused the request from the TV.", isOver: true)
        } else if status.finished || idleStreak >= 2 {
            // Played to the end, or stopped from the TV's own remote. The end may have come while this device slept.
            if status.finished, media?.isLive != true, duration > 0 {
                lastPosition = duration
                lastOn = nil
            }
            endSession(message: nil, isOver: true)
        } else {
            checkStartup()
            if media?.isLive != true, let place = pace.next(position: position, duration: duration, isPlaying: playerState == .playing) { placeHandler?(place) }
        }
    }

    /// A receiver that accepted the stream but never starts it has usually failed to fetch or decode it.
    private func checkStartup() {
        guard isCasting, !hasPlayed, Date().timeIntervalSince(startedAt) > 45 else { return }
        let device = activeDevice
        let session = chromecast
        chromecast = nil
        endSession(message: "\(device?.name ?? "The device") accepted the stream but never started playing it. It may not support this format, or the source refused the request from the TV.")
        Task {
            guard let device else { return }
            switch device.kind {
            case .dlna: _ = try? await DLNAClient.stop(device)
            case .roku: _ = try? await RokuClient.stop(device)
            case .chromecast: await session?.stopAndClose()
            }
        }
    }

    /// Clears the session and tells the caller that started it. Does not talk to the device. `isOver`: the device itself said so.
    private func endSession(message: String?, isLost: Bool = false, isOver: Bool = false) {
        guard isCasting else { return }
        generation += 1
        poller?.cancel()
        poller = nil
        chromecast?.close()
        chromecast = nil
        let last = lastPosition
        let handler = endHandler
        endHandler = nil
        placeHandler = nil
        let tv = activeDevice?.id
        activeDevice = nil
        if let media {
            ended = CastEnded(url: media.url, place: last, unseen: CastEnded.unseen(lastOn: lastOn, left: media.isLive || duration <= 0 ? nil : duration - last),
                               isLost: isLost, tv: tv)
            if let tv { if isOver { GrownUpFilms.over(media.url, on: tv) } else { GrownUpFilms.left(media.url, on: tv, at: last) } }
        }
        lost = nil
        media = nil
        playerState = .idle
        position = 0
        duration = 0
        if let message { errorMessage = message }
        handler?(last)
    }
}

/// How far a film is that a device is being given. `unanswered`: it may have it all the same. `stopped`: comes after one of those two, when
/// this app then ended whatever that device had on, and it said so.
enum CastSending { case loading(CastTrace), refused, unanswered, stopped(String) }

/// What it takes to ask a device about a film it was given, also after this app was closed.
struct CastTrace: Codable {
    var kind: CastKind, id: String, name: String, controlURL: String?
    /// Chromecast: its Bonjour name, type and domain, or an address and port, and what was started on it.
    var service: [String]?, session: String?, item: Int?
    var url: URL
    var place: Double, duration: Double, isPlaying: Bool, isLive: Bool

    /// `gone`: with the place where it stopped, if the device still says so. `failed`: it couldn't play it. `silent`: it doesn't answer.
    enum Sight: Equatable { case on(place: Double, isPlaying: Bool), gone(at: Double?), failed, silent }

    /// The same film on the same TV.
    func isSame(as other: CastTrace) -> Bool { id == other.id && url == other.url }

    /// Nobody can tell the two apart on the device: the same address, or a Roku's length.
    func looksLike(_ other: CastTrace) -> Bool { url == other.url || kind == .roku && abs(duration - other.duration) <= 2 }

    /// A Roku tells no address: without the film's length nobody can say later whether it is still this one.
    var canTell: Bool { kind != .roku || duration > 0 }

    var device: CastDevice {
        var place: NWEndpoint?
        if let service, service.count == 3 { place = .service(name: service[0], type: service[1], domain: service[2], interface: nil) }
        if let service, service.count == 2, let port = NWEndpoint.Port(service[1]) { place = .hostPort(host: .init(service[0]), port: port) }
        return CastDevice(id: id, name: name, kind: kind, controlURL: controlURL, endpoint: place)
    }

    /// What the device's answer says about this film. Something else may be on by now; a Roku tells no address, so its length has to do.
    func sight(_ status: CastStatus?) -> Sight {
        guard let status else { return .gone(at: nil) }
        if let address = status.address, !address.isEmpty { if address != url.absoluteString { return .gone(at: nil) } }
        else if kind != .chromecast, duration > 0, let other = status.duration, abs(other - duration) > 2 { return .gone(at: nil) }
        guard let state = status.state, state != .idle, !status.finished, !status.failed else {
            // A stopped one often says zero, which is no place.
            let place = status.finished && duration > 0 ? duration : status.position.flatMap { $0 > 1 ? $0 : nil }
            return status.failed && place == nil ? .failed : .gone(at: place)
        }
        return .on(place: status.position ?? place, isPlaying: state != .paused)
    }
}
extension CastKind: Codable {}

/// How a cast ended.
struct CastEnded {
    var url: URL
    /// The last place the device told.
    var place: Double
    /// Seconds it may have played on after that without this device knowing: it slept, or the contact was gone.
    var unseen = 0.0
    /// Only the contact is gone. It may be on for hours yet.
    var isLost = false
    /// The device it was on, and when that was.
    var tv: String?
    var at = SteadyMoment.now

    /// Whether it says how that film ended: on that very device, and not before the film was sent there.
    func isEnd(of film: LeftCast) -> Bool {
        url == film.trace.url && (tv == nil || tv == film.trace.id) && !film.at.isSameStart(as: at)
    }

    /// `left`: what the film still had, nil for a channel.
    static func unseen(lastOn: (at: ContinuousClock.Instant, isPlaying: Bool)?, left: Double?, now: ContinuousClock.Instant = .now) -> Double {
        guard let lastOn, lastOn.isPlaying else { return 0 }
        return max(min((now - lastOn.at) / .seconds(1), left ?? .infinity), 0)
    }
}

/// When the place on the TV is worth saving. Receivers report 0, or the whole length, around the start and the end; neither
/// is a place.
struct CastPace {
    private var told: Date?

    mutating func next(position: Double, duration: Double, isPlaying: Bool, now: Date = Date()) -> Double? {
        guard isPlaying, position.isFinite, position > 1, duration <= 0 || position < duration - 1 else { return nil }
        if let told, (0..<15).contains(now.timeIntervalSince(told)) { return nil }
        told = now
        return position
    }
}

// MARK: - Left on a TV
// (Tests/Mac/run.sh takes this file from here on.)

/// Time that nobody can move: seconds since this device was started, sleep included, and which start that was.
struct SteadyMoment: Codable, Equatable {
    var boot: String, up: TimeInterval

    static var now: SteadyMoment { SteadyMoment(boot: thisBoot, up: Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1e9) }
    private static let thisBoot: String = {
        var size = 0
        guard sysctlbyname("kern.bootsessionuuid", nil, &size, nil, 0) == 0, size > 1 else { return "" }
        var text = [CChar](repeating: 0, count: size)
        return sysctlbyname("kern.bootsessionuuid", &text, &size, nil, 0) == 0 ? String(cString: text) : ""
    }()

    /// How long ago that was, for certain: after a restart of the device only the time since then is.
    func since(_ then: SteadyMoment) -> TimeInterval { isSameStart(as: then) ? up - then.up : up }
    func isSameStart(as then: SteadyMoment) -> Bool { boot == then.boot && up >= then.up }
}

/// A day for a child's time. It ends at the midnight that was ahead when it was first counted, by time that nobody can move: a date
/// set forward gives no new day. Only after a restart of the device the clock has to be believed.
struct SteadyDay: Codable {
    var name: String, ends: SteadyMoment

    /// What the clock on the wall says at the end of it, if nobody touches that. (A zone or summer time doesn't change it.)
    private var clock: Date?
    /// What is counted under it began then. Around a flight that isn't 24 hours before the end.
    private var begins: TimeInterval?

    /// `last`: the day that was counted before this one. It ends at the next midnight here, with two exceptions (BUG 573). A clock that
    /// was moved since is not believed yet: the day ends whole days after the last one did. And in another time zone the next day
    /// begins more than half a day later, so going there and back brings no day more.
    init(_ name: String, after last: SteadyDay? = nil, now: SteadyMoment = .now, clock: Date = Date(), calendar: Calendar = .current) {
        self.name = name
        let day = 24 * 3600.0
        var end = clock
        func midnight() { end = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: end)) ?? end + day }
        midnight()
        // The same date goes on with what was counted under it, so its end can be believed.
        if let last, last.name != name, now.isSameStart(as: SteadyMoment(boot: last.ends.boot, up: 0)) {
            let since = now.up - last.ends.up
            if let told = last.clock, abs(told.addingTimeInterval(since).timeIntervalSince(clock)) > 600 {
                let over = since.truncatingRemainder(dividingBy: day)
                end = clock + (over < 0 ? -over : day - over)
            } else if since + end.timeIntervalSince(clock) < 12.5 * 3600 {
                midnight()
            }
        }
        ends = SteadyMoment(boot: now.boot, up: now.up + max(end.timeIntervalSince(clock), 0))
        self.clock = end
        if let last, last.ends.boot == now.boot {
            if last.name == name { begins = last.begins ?? last.ends.up - day } else if ends.up - last.ends.up < 2 * day { begins = last.ends.up }
        }
    }
    func isOn(_ now: SteadyMoment = .now) -> Bool { now.boot == ends.boot && now.up < ends.up }
    /// Seconds of it that have passed.
    func passed(_ now: SteadyMoment = .now) -> Double { max(now.up - (begins ?? ends.up - 24 * 3600), 0) }
}

/// The Wi-Fi and cable networks this device is in, each with its own address there. Read at the very moment it is asked, so also right
/// after a sleep.
enum OwnNetwork {
    /// The tests say something else.
    nonisolated(unsafe) static var read: () -> [String] = addresses

    static func addresses() -> [String] {
        var first: UnsafeMutablePointer<ifaddrs>?, all: [String] = []
        guard getifaddrs(&first) == 0 else { return [] }
        defer { freeifaddrs(first) }
        for one in sequence(first: first, next: { $0?.pointee.ifa_next }) {
            guard let one = one?.pointee, let address = one.ifa_addr, address.pointee.sa_family == UInt8(AF_INET), one.ifa_flags & UInt32(IFF_RUNNING) != 0 else { continue }
            var text = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            guard getnameinfo(address, socklen_t(address.pointee.sa_len), &text, socklen_t(text.count), nil, 0, NI_NUMERICHOST) == 0 else { continue }
            let name = String(cString: one.ifa_name), number = String(cString: text)
            // One that begins so is no network, only a cable to a computer.
            if name.hasPrefix("en"), !number.hasPrefix("169.254.") { all.append(name + " " + number) }
        }
        return all.sorted()
    }
}

/// What grown-ups have on the TVs, and what they sent to one that never answered. A child may send the very same film there, and nobody
/// could tell the two apart when a TV is back. One that shows the grown-up's just before keeps it theirs: it never counts for the
/// child. In doubt the time counts, and still nothing is stopped that may be a grown-up's (BUG 875).
@MainActor
enum GrownUpFilms {
    static let key = "kids.clock.grownUps"
    enum Claim { case none, inDoubt, theirs }
    /// `isInDoubt` is false once the TV itself has shown it.
    private static var films: [LeftCast] {
        get { UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([LeftCast].self, from: $0) } ?? [] }
        set { UserDefaults.standard.set(newValue.isEmpty ? nil : try? JSONEncoder().encode(newValue.suffix(8)), forKey: key) }
    }
    private static func isIt(_ film: LeftCast, _ url: URL, _ tv: String) -> Bool { film.trace.id == tv && film.trace.url == url }

    /// It is on its way there. The TV may never say so, and what it had on may go on.
    static func sent(_ trace: CastTrace) {
        if before == nil { before = films }
        films = films.filter { !isIt($0, trace.url, trace.id) } + [LeftCast(trace)]
    }
    /// A child sent the same film to that TV, so what it shows from now on may be the child's.
    static func childSent(_ trace: CastTrace) {
        var all = films
        for i in all.indices where all[i].trace.id == trace.id && all[i].trace.looksLike(trace) { all[i].isContested = true }
        films = all
    }
    /// What there was before that, until it is known how it went.
    private static var before: [LeftCast]?
    static func answered(isRefused: Bool) {
        if isRefused, let before { films = before }
        before = nil
    }
    /// That TV took a film, and has nothing else on now.
    static func began(_ trace: CastTrace, isGrownUps: Bool) {
        before = nil
        let all = films, others = all.filter { $0.trace.id != trace.id }
        if isGrownUps { films = others + [LeftCast(trace)] } else if others.count < all.count { films = others }
    }
    /// Nothing is on there. `url`: only if it was that one.
    static func over(_ url: URL? = nil, on tv: String) {
        let all = films, kept = all.filter { film in url.map { !isIt(film, $0, tv) } ?? (film.trace.id != tv) }
        if kept.count < all.count { films = kept }
    }
    /// Pier has no contact with it any more, and it may play on from there.
    static func left(_ url: URL, on tv: String, at place: Double) {
        var all = films
        guard let i = all.firstIndex(where: { isIt($0, url, tv) }) else { return }
        var trace = all[i].trace
        trace.place = place
        all[i] = LeftCast(trace)
        films = all
    }
    /// Before a TV gets a film: is the grown-up's still on there? It may have ended while Pier was closed, and then the next one is
    /// the child's, even if it is the very same.
    static func ask(_ tv: String, _ look: (CastTrace) async -> CastTrace.Sight) async {
        for film in films where film.trace.id == tv {
            let sight = await look(film.trace)
            var all = films
            guard let i = all.firstIndex(where: { isIt($0, film.trace.url, tv) }) else { continue }
            switch sight {
            case .gone, .failed: all.remove(at: i)
            case .on(let place, let isPlaying):
                // What is on may be what a child sent there since. Then only its place can say that it is the grown-up's, and what
                // was known of that one stays (BUG 880).
                if all[i].isContested == true { all[i].isInDoubt = !isPlaying || !all[i].mayHaveReached(place); break }
                var trace = all[i].trace
                if !trace.isLive { trace.place = place }
                trace.isPlaying = isPlaying
                all[i] = LeftCast(trace)
                all[i].isInDoubt = !isPlaying
            case .silent: all[i].isInDoubt = nil
            }
            films = all
        }
    }
    /// Whether a film that a child sent, and no TV answered for, may be the grown-up's that was on there then.
    static func claim(_ film: LeftCast) -> Claim {
        let same = same(as: film)
        return same.isEmpty ? .none : same.contains { $0.isInDoubt == false } ? .theirs : .inDoubt
    }
    private static func same(as film: LeftCast) -> [LeftCast] {
        films.filter { $0.trace.id == film.trace.id && $0.trace.looksLike(film.trace) && $0.away - film.away < $0.longest }
    }
    /// The TV is back and shows it. Only a place that one of the two would have reached by now, and the other clearly not, says whose
    /// it is: a grown-up may jump back as well. `none`: the child's (BUG 880).
    static func whose(_ film: LeftCast, _ sight: CastTrace.Sight) -> Claim {
        let same = same(as: film)
        guard case .on(let place, _) = sight, film.isUnseen == true, !film.trace.isLive, !same.isEmpty else { return .inDoubt }
        let isChilds = film.mayHaveReached(place), isTheirs = same.contains { $0.mayHaveReached(place) }
        if isChilds { return isTheirs || same.contains { abs($0.reached - place) <= 120 } ? .inDoubt : .none }
        return isTheirs ? .theirs : .inDoubt
    }
}

/// What a child with a daily limit has on a TV, to be kept on the device: the app may be closed or the Wi-Fi gone, and the TV plays
/// on. Says how much of that time was watched. The app keeps it, asks the TV (`CastStore.look`) and does the counting.
struct LeftCast: Codable {
    private(set) var trace: CastTrace
    /// Until when it has been counted.
    private(set) var at = SteadyMoment.now, clock = Date()
    /// Counted since the TV last answered.
    private var guessed = 0.0
    /// It was only sent: nobody has seen it play yet. Nil in what earlier versions wrote.
    fileprivate var isUnseen: Bool?
    /// How long one goes on that has no end, or tells none. Nil: two hours.
    private var length: Double?
    /// The networks of this device when it was sent, as long as it may still be starting.
    private var network: [String]?
    /// This device left its network while the TV may have been starting it, so nobody could hear that it plays (BUG 870).
    private(set) var isCutOff: Bool?
    /// It may be a grown-up's, so it is never stopped (BUG 875).
    var isInDoubt: Bool?
    /// A grown-up's, and a child sent the same film there since.
    fileprivate var isContested: Bool?

    init(_ trace: CastTrace) { self.trace = trace }
    /// One that is only being sent. `limit`: the child's seconds a day.
    init(sent trace: CastTrace, limit: Double) { (self.trace, isUnseen, length, network) = (trace, true, max(limit, 2 * 3600), OwnNetwork.read()) }

    /// Whether this device is still where it was when it was sent. `isStarting`: the TV may not have begun yet.
    mutating func checkNetwork(isStarting: Bool) {
        guard let sent = network else { return }
        // Without any network it was never sent.
        if !Set(sent).isSubset(of: OwnNetwork.read()) { (isCutOff, network) = (true, nil) } else if !isStarting { network = nil }
    }

    /// The same try once more: the TV has another port now.
    mutating func sentAgain(_ trace: CastTrace) { self.trace = trace }

    /// It has been counted up to now, but as time in front of Pier.
    mutating func countedHere() { (at, clock) = (.now, Date()) }

    /// What it still had to play then. A channel has no end, and some TVs don't tell a film's: two hours have to do.
    private var rest: Double { max(trace.isLive || trace.duration <= 0 ? (length ?? 2 * 3600) - guessed : trace.duration - trace.place, 0) }
    var isOver: Bool { rest <= 0 }
    /// Where it is by now if it just plays on.
    fileprivate var reached: Double { trace.isPlaying ? trace.place + min(away, rest) : trace.place }
    /// A TV takes its time to start one.
    fileprivate func mayHaveReached(_ place: Double) -> Bool { !trace.isLive && (reached - 60...reached + 10).contains(place) }
    /// Nobody watches it for longer than that in one go, a pause included.
    var longest: Double { max(2 * (trace.duration - trace.place), 2 * 3600) }
    /// Since it was last counted. The clock on the wall only says something when the device was started again meanwhile.
    var away: Double {
        let now = SteadyMoment.now
        return now.isSameStart(as: at) ? now.since(at) : max(now.since(at), Date().timeIntervalSince(clock))
    }

    /// `seconds` passed and the TV didn't say anything new. What of it was watched.
    mutating func goOn(_ seconds: Double) -> Double {
        let watched = trace.isPlaying ? min(seconds, rest) : 0
        trace.place += watched
        guessed += watched
        (at, clock) = (.now, Date())
        return watched
    }

    /// The TV has been asked. What was watched in the `away` seconds before, as far as that was today. `sinceMidnight` seconds are.
    /// What the TV says goes before what may have been.
    mutating func settle(_ sight: CastTrace.Sight, away: Double, sinceMidnight: Double) -> Double {
        var told: Double?
        switch sight {
        case .on(let place, let isPlaying):
            // It may have been let go on with the TV's own remote.
            trace.isPlaying = isPlaying || trace.isLive && trace.isPlaying
            told = place
        case .gone(let place): told = place
        case .failed: told = isUnseen == true ? trace.place : nil
        case .silent: break
        }
        let watched: Double
        if let told, !trace.isLive || sight == .failed {
            watched = min(away, Self.moved(from: trace.place, to: told))
            trace.place = told
            (at, clock) = (.now, Date())
        } else {
            watched = goOn(away)
        }
        if case .on = sight { (guessed, isUnseen) = (0, nil) }
        return Self.today(watched, ago: away, sinceMidnight)
    }

    /// It is known how it ended: at `place`, and `unseen` seconds may have come after that.
    func ended(at place: Double, unseen: Double, sinceMidnight: Double) -> Double {
        let away = away
        return Self.today(min(Self.moved(from: trace.place, to: place) + unseen, away), ago: away, sinceMidnight)
    }

    /// What of it was today: it began `ago` seconds back, so what was watched last evening is not taken from this morning.
    static func today(_ watched: Double, ago: Double, _ sinceMidnight: Double) -> Double {
        let watched = min(watched, ago)
        return max(min(watched, watched - ago + sinceMidnight), 0)
    }

    /// Started again from the beginning, it was watched at least up to where it is now.
    static func moved(from: Double, to: Double) -> Double { to < from ? max(to, 0) : to - from }
}
