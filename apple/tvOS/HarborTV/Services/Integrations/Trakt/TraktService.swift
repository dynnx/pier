import Foundation
import Observation

/// The active profile's Trakt connection: device-code sign in, profile, scrobbling.
/// List reads and writes live in `TraktService+Library.swift`.
@MainActor
@Observable
final class TraktService {
    static let shared = TraktService()

    private(set) var session: TraktSession?
    private(set) var profile: TraktProfile?
    private(set) var signInState: TraktSignInState = .idle
    /// Ids ("tt…" and "tmdb:<id>") of the titles on the watchlist, for bookmark badges. Filled by `watchlist()`.
    internal(set) var watchlistKeys: Set<String> = []

    var isConnected: Bool { session != nil }
    var username: String? { session?.username ?? profile?.username }

    @ObservationIgnored private var pollTask: Task<Void, Never>?
    @ObservationIgnored private var tracker = IntegrationScrobbleTracker()
    /// Where the anime episodes being played sit on Trakt, and the last start or pause on its way.
    @ObservationIgnored private var animePlaces: [String: TraktTarget] = [:]
    @ObservationIgnored private(set) var animeActions: Task<Void, Never>?
    /// What tells Trakt about an anime episode; the tests put their own here.
    @ObservationIgnored lazy var sendAnime: (IntegrationScrobbleTracker.Action, TraktTarget) async -> TraktScrobbleOutcome = { [weak self] in
        await self?.scrobble($0, target: $1) ?? .failed
    }
    @ObservationIgnored private var observers: [NSObjectProtocol] = []

    private init() {
        session = TraktAPI.session
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: .harborProfileChanged, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.reloadForProfile() }
        })
        observers.append(center.addObserver(forName: .harborTrackersChanged, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.sessionDidChange() }
        })
        Task { await self.start() }
    }

    private func start() async {
        guard let session else { return }
        if session.shouldRefresh { _ = await TraktRefresher.shared.refresh() }
        await refreshProfile()
    }

    private func reloadForProfile() {
        cancelSignIn()
        profile = nil
        watchlistKeys = []
        // The next person has a watchlist and places of their own (BUG 245).
        TraktLibraryCache.shared.clear()
        tracker.reset(key: nil)
        session = TraktAPI.session
        Task { await self.start() }
    }

    private func sessionDidChange() {
        let stored = TraktAPI.session
        guard stored != session else { return }
        let accountChanged = stored?.username != session?.username
        session = stored
        if stored == nil || accountChanged {
            profile = nil
            watchlistKeys = []
            TraktLibraryCache.shared.clear()
        }
    }

    // MARK: Sign in

    /// Starts the device-code flow. Show `userCode` and `verificationURL` on screen; the store polls until the
    /// user authorises (then `isConnected` turns true and `signInState` returns to `.idle`), the code expires or is denied.
    @discardableResult
    func beginSignIn() async throws -> TraktDeviceCode {
        cancelSignIn()
        let code: TraktDeviceCode
        do { code = try await TraktAPI.requestDeviceCode() }
        catch {
            signInState = .failed(error.plainMessage)
            throw error
        }
        signInState = .waiting(code)
        let profileID = AppSettings.shared.activeProfileID
        pollTask = Task { [weak self] in
            var interval = code.pollInterval
            let started = Date()
            while !Task.isCancelled {
                if Date().timeIntervalSince(started) >= code.expiresIn {
                    self?.finishSignIn(.expired)
                    return
                }
                let result = await TraktAPI.pollDeviceToken(code.deviceCode)
                if Task.isCancelled { return }
                switch result {
                case .authorized(var granted):
                    granted.username = await TraktAPI.fetchUsername(granted)
                    guard !Task.isCancelled, AppSettings.shared.activeProfileID == profileID else { return }
                    TraktAPI.store(granted)
                    self?.session = granted
                    self?.finishSignIn(.idle)
                    await self?.refreshProfile()
                    return
                case .pending: break
                case .slowDown: interval += 5
                case .expired: self?.finishSignIn(.expired); return
                case .denied: self?.finishSignIn(.denied); return
                case .failed(let message): self?.finishSignIn(.failed(message)); return
                }
                try? await Task.sleep(nanoseconds: UInt64(interval * 1_000_000_000))
            }
        }
        return code
    }

    private func finishSignIn(_ state: TraktSignInState) {
        signInState = state
        pollTask = nil
    }

    func cancelSignIn() {
        pollTask?.cancel()
        pollTask = nil
        signInState = .idle
    }

    func signOut() {
        cancelSignIn()
        TraktAPI.store(nil)
        TrackerSender.shared.signedOut(.trakt)
        session = nil
        profile = nil
        watchlistKeys = []
        tracker.reset(key: nil)
        TraktLibraryCache.shared.clear()
        RemoteSync.shared.signedOut("key|trakt")
    }

    /// Reloads the user's profile (name, avatar, VIP flag).
    func refreshProfile() async {
        guard isConnected else { profile = nil; return }
        guard let json = try? await TraktAPI.json("/users/me?extended=full"), let username = json["username"]?.string else { return }
        profile = TraktProfile(username: username, name: json["name"]?.string?.nilIfEmpty,
                               avatar: TraktService.avatarURL(json["images"]?["avatar"]?["full"]?.string),
                               isVIP: json["vip"]?.bool ?? false, isPrivate: json["private"]?.bool ?? false)
        if var current = session, current.username != username {
            current.username = username
            session = current
            TraktAPI.store(current)
        }
    }

    nonisolated static func avatarURL(_ raw: String?) -> URL? {
        guard let url = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !url.isEmpty else { return nil }
        if url.hasPrefix("//") { return URL(string: "https:\(url)") }
        if url.hasPrefix("http://") { return URL(string: "https://\(url.dropFirst(7))") }
        if url.hasPrefix("https://") { return URL(string: url) }
        if url.range(of: #"^[a-z0-9.-]+\.[a-z]{2,}/"#, options: [.regularExpression, .caseInsensitive]) != nil {
            return URL(string: "https://\(url)")
        }
        return nil
    }

    // MARK: Scrobbling

    /// Sends one scrobble. A "stop" is retried once and treats 409 (already scrobbled) as success.
    @discardableResult
    nonisolated func scrobble(_ action: IntegrationScrobbleTracker.Action, target: TraktTarget) async -> TraktScrobbleOutcome {
        guard var body = target.scrobbleBody, let owner = TraktAPI.session else { return .failed }
        let profile = AppSettings.shared.activeProfileID
        func owned() -> Bool {
            guard AppSettings.shared.activeProfileID == profile, let current = TraktAPI.session else { return false }
            return owner.username != nil ? current.username == owner.username : true
        }
        body["progress"] = (min(100, max(0, action.progress)) * 100).rounded() / 100
        let isStop = action.name == "stop"
        for attempt in 0..<2 {
            guard owned() else { return .failed }
            do {
                let answer = try await TraktAPI.json("/scrobble/\(action.name)", method: "POST", body: body)
                guard owned() else { return .failed }
                // The stop endpoint may acknowledge a pause instead of writing history.
                if isStop, answer["action"]?.string != "scrobble" { return .failed }
                if isStop { TraktLibraryCache.shared.clear() }
                return .recorded
            } catch {
                if isStop, (error as? TraktAPI.Failure)?.status == 409 { return .alreadyRecorded }
                if attempt == 0, isStop {
                    try? await Task.sleep(nanoseconds: 800_000_000)
                    continue
                }
                return TrackerOutbox.canRetry(error) ? .failed : .refused
            }
        }
        return .failed
    }

    @discardableResult
    nonisolated func scrobble(_ action: IntegrationScrobbleTracker.Action, item: MediaItem, episode: Episode? = nil) async -> TraktScrobbleOutcome {
        guard let target = TraktTarget(item: item, episode: episode) else { return .failed }
        return await scrobble(action, target: target)
    }

    /// The play's key, when Trakt is to hear about it.
    private func scrobblingKey(_ request: PlaybackRequest) -> String? {
        guard isConnected, AppSettings.shared[.traktScrobbleEnabled], request.kind == .video,
              let item = request.item, let key = IntegrationScrobbleTracker.key(for: request) else { return nil }
        if item.isAnimeID, request.episode != nil { return key }
        return TraktTarget(item: item, episode: request.episode)?.scrobbleBody == nil ? nil : key
    }

    private func dispatch(_ action: IntegrationScrobbleTracker.Action?, _ key: String, _ request: PlaybackRequest) {
        guard let action, let item = request.item else { return }
        if item.isAnimeID, let episode = request.episode { tellAnime(action, key, item, episode); return }
        guard let target = TraktTarget(item: item, episode: request.episode) else { return }
        if case .stop = action {
            TrackerSender.shared.finished(item, request.episode, for: .trakt) { [weak self] in
                TraktService.answer(await self?.scrobble(action, target: target))
            }
            return
        }
        let who = TraktPerson.now
        Task { [weak self] in if who == .now { _ = await self?.scrobble(action, target: target) } }
    }

    private nonisolated static func answer(_ outcome: TraktScrobbleOutcome?) -> TrackerOutbox.Answer {
        switch outcome {
        case .recorded, .alreadyRecorded: return .done
        case .refused: return .refused
        case .failed, nil: return .later
        }
    }

    /// An anime episode is told under the show's own number, which is looked up once per play. Playback doesn't wait for it;
    /// the start, the pauses and the stop do, in order, and so does the next play. Without a number Trakt hears nothing now, and a finished one waits in the outbox.
    func tellAnime(_ action: IntegrationScrobbleTracker.Action, _ key: String, _ item: MediaItem, _ episode: Episode) {
        let who = TraktPerson.now, before = animeActions
        let work: @MainActor () async -> TrackerOutbox.Answer = { [weak self] in
            await before?.value
            guard let self, who == .now else { return .later }
            if animePlaces[key] == nil {
                let found: TraktTarget?
                do { found = try await WatchedEverywhere.onIMDb(item, episode).flatMap { TraktTarget(item: $0.0, episode: $0.1) } } catch { return .unreached }
                if animePlaces.count > 20 { animePlaces = [:] }
                animePlaces[key] = animePlaces[key] ?? found
            }
            guard let target = animePlaces[key] else { return .unknown }
            // Somebody else is watching now, or signed in: this isn't theirs.
            guard who == .now else { return .later }
            return TraktService.answer(await sendAnime(action, target))
        }
        if case .stop = action {
            // What is played next waits for it, but not for the rest of the outbox.
            let (gone, gate) = AsyncStream<Void>.makeStream()
            let sent = TrackerSender.shared.finished(item, episode, for: .trakt, isOver: { gate.finish() }, first: work)
            if sent == nil { gate.finish() } else { animeActions = Task { for await _ in gone {} } }
        } else {
            animeActions = Task { _ = await work() }
        }
    }

    /// Player hook: call on every progress report (see `IntegrationPlayback`).
    func playbackProgress(_ request: PlaybackRequest, position: Double, duration: Double, finished: Bool) {
        guard let key = scrobblingKey(request) else { return }
        dispatch(tracker.progress(key: key, position: position, duration: duration, finished: finished,
                                  threshold: Double(AppSettings.shared[.trackerWatchedPercent])), key, request)
    }

    func playbackPaused(_ request: PlaybackRequest, position: Double, duration: Double) {
        guard let key = scrobblingKey(request) else { return }
        dispatch(tracker.paused(key: key, position: position, duration: duration), key, request)
    }

    func playbackStopped(_ request: PlaybackRequest, position: Double, duration: Double) {
        guard let key = scrobblingKey(request) else { return }
        dispatch(tracker.stopped(key: key, position: position, duration: duration,
                                 threshold: Double(AppSettings.shared[.trackerWatchedPercent])), key, request)
    }
}
