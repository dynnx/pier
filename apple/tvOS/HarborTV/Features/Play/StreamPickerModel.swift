import Foundation
import Observation

/// What auto-play is about to start.
struct PlayAutoTarget: Hashable {
    enum Source: Hashable {
        case stream(RankedStream)
        case server(MediaServerCopy)
    }
    var source: Source
    var title: String
    var detail: String
}

/// An inline error in the picker, with the stream to try instead.
struct PlayPickerFailure: Hashable {
    var message: String
    /// The setting section that fixes it ("debrid", "addons"), when there is one.
    var settingsSection: String?
    var settingsLabel: String?
    var suggestion: RankedStream?
}

/// Why debrid didn't play a source, for the card over the list.
struct PlayPickerStop: Identifiable {
    let id = UUID()
    var stream: RankedStream
    var stop: DebridStop
    var isBusy = false
}

/// One titled group of rows in the picker.
struct PlayPickerGroup: Identifiable, Equatable {
    var id: String
    var title: String
    var streams: [RankedStream]
}

/// The groups as one flat list. A row that moves from one group to another, as a new best pick does, stays the same row there. In a
/// list per group it was made anew: the remote stood on the old one, nothing was lit and OK did nothing (BUG 852).
enum PlayPickerLine: Identifiable {
    case header(PlayPickerGroup)
    case row(RankedStream, isFirst: Bool)

    var id: String {
        switch self {
        case .header(let group): "header:" + group.id
        case .row(let stream, _): "row:" + stream.id
        }
    }

    static func all(_ groups: [PlayPickerGroup]) -> [PlayPickerLine] {
        groups.flatMap { group in [.header(group)] + group.streams.enumerated().map { .row($1, isFirst: $0 == 0) } }
    }

    /// The next list on the way from what is shown to all sources: above the lit row at most this many new ones at a time, the nearest
    /// first. The list only guesses how high the rows are that it hasn't drawn, and for many at once it guesses too far off (BUG 866).
    static func step(from shown: [PlayPickerGroup], to all: [PlayPickerGroup], lit: String, most: Int = 8) -> [PlayPickerGroup] {
        let have = Set(shown.flatMap { $0.streams.map(\.id) })
        let above = all.flatMap { $0.streams.map(\.id) }.prefix { $0 != lit }.filter { !have.contains($0) }
        guard above.count > most else { return all }
        let later = Set(above.dropLast(most))
        return all.compactMap { group in
            var group = group
            group.streams.removeAll { later.contains($0.id) }
            return group.streams.isEmpty ? nil : group
        }
    }
}

@MainActor
@Observable
final class StreamPickerModel {
    enum AutoState: Equatable {
        case off
        /// Waiting for the results to settle.
        case searching
        /// A pick is being resolved; playback starts at `startsAt` or when the link is ready, whichever is later.
        case starting(PlayAutoTarget, startsAt: Date)
        /// Every candidate that was tried failed.
        case exhausted(tried: Int)
    }

    let item: MediaItem
    let episode: Episode?
    let episodes: [Episode]
    private let autoPlayOverride: Bool?

    private(set) var feed: PlayStreamFeed?
    private(set) var copies: [MediaServerCopy] = []
    private(set) var copiesLoaded = false
    /// Why the servers have nothing to play of an anime episode, so the viewer is told.
    private(set) var serverMiss: MediaServerMiss?

    var cachedOnly = false
    var resolution: StreamResolution?
    var addonURL: String?
    /// Only torrents or online streams, and only one language.
    var choice = SourceChoice()
    /// Start from the beginning instead of the saved position.
    var startOver = false

    private(set) var resolvingID: String?
    private var caption: String?
    /// People and speed while a torrent opens here, else who is being asked.
    var resolvingCaption: String? { Self.openingCaption(torrent: TorrentEngine.shared.openingLine, caption: caption) }
    /// A child isn't told about the people who share a torrent (BUG 757).
    static func openingCaption(torrent: String?, caption: String?) -> String? { ParentalGate.isActive ? caption : torrent ?? caption }
    /// A torrent that waits for a yes to the address notice.
    var askingAbout: RankedStream?
    private(set) var failure: PlayPickerFailure?
    /// Debrid didn't play this one; the card over the list says why.
    private(set) var stopped: PlayPickerStop?
    private(set) var failedIDs: Set<String> = []
    private(set) var auto: AutoState = .off
    /// Ticks while auto-play is active so the countdown redraws.
    private(set) var clock = Date()
    /// Set after auto-play started the player: the picker steps out of the way.
    private(set) var shouldDismiss = false
    /// The trust level the list was widened to from an empty state, if any.
    private(set) var widenedTo: StreamFilterLevel?
    /// Cinema recordings were let in from an empty state.
    private(set) var showsRecordings = false

    @ObservationIgnored private var resolveTask: Task<Void, Never>?
    @ObservationIgnored private var autoTask: Task<Void, Never>?
    @ObservationIgnored private var autoResolve: Task<PlaybackRequest, Error>?
    @ObservationIgnored private var autoAttempts = 0
    /// What debrid said while auto-play tried, for when nothing else plays either.
    @ObservationIgnored private var autoStop: PlayPickerStop?
    @ObservationIgnored private var autoStartedAt = Date()
    @ObservationIgnored private var hasStarted = false

    private static let maxAutoAttempts = 4
    /// How long auto-play waits for the media servers to say whether they hold the title.
    private static let serverLookupBudget: TimeInterval = 3

    init(item: MediaItem, episode: Episode?, episodes: [Episode], autoPlay: Bool? = nil) {
        self.item = item
        self.episode = episode
        self.episodes = episodes
        self.autoPlayOverride = autoPlay
    }

    // MARK: Lifecycle

    func start() {
        guard !hasStarted else { return }
        hasStarted = true
        feed = PlayStreamCache.shared.feed(for: item, episode: episode)
        if !episodes.isEmpty { LibraryStore.shared.registerEpisodes(for: item, episodes: episodes) }
        findCopies()
        let intent = PlayIntent.takeAutoPlay(item, episode)
        if autoPlayOverride ?? intent { beginAuto() }
    }

    /// What the viewer's own servers have.
    func findCopies() {
        (copiesLoaded, serverMiss) = (false, nil)
        Task {
            do { copies = try await MediaServerStore.shared.findVersions(for: item, episode: episode) } catch { serverMiss = error as? MediaServerMiss }
            copiesLoaded = true
        }
    }

    func stop() {
        resolveTask?.cancel()
        cancelAuto()
        TorrentEngine.shared.releaseSoon()
    }

    /// A grown-up turned the saved filter off for the child who is watching, and only for them.
    func turnOffChildsFilter() {
        guard ParentalGate.isActive else { return }
        AppSettings.shared[.streamActiveFilterID] = ""
        refresh()
    }

    /// Asks the addons again, optionally with a looser trust filter (upstream's "Search wider" / "Show everything").
    /// "Show everything" lets cinema recordings in as well.
    /// A child's search keeps every rule and setting, whoever asks: also "Search wider" lets other titles and likely fakes in (BUG 726).
    func refresh(filterLevel: StreamFilterLevel? = nil, recordings: Bool = false) {
        var preferences: StreamPreferences?
        let isChild = ParentalGate.isActive
        let filterLevel = isChild ? nil : filterLevel
        let recordings = !isChild && (recordings || filterLevel == .off)
        if filterLevel != nil || recordings {
            var widened = StreamPreferences.current()
            if let filterLevel { widened.filterLevel = filterLevel }
            if recordings { widened.hideCinemaRecordings = false }
            preferences = widened
        }
        widenedTo = filterLevel
        showsRecordings = recordings
        failure = nil
        failedIDs = []
        feed = PlayStreamCache.shared.feed(for: item, episode: episode, fresh: true, preferences: preferences)
    }

    func toggleSort() {
        AppSettings.shared[.streamSort] = sortMode == .harbor ? .addon : .harbor
        refresh(filterLevel: widenedTo, recordings: showsRecordings)
    }

    // MARK: Derived state

    var collection: StreamCollection { feed?.collection ?? StreamCollection() }
    var isLoading: Bool { !(feed?.isComplete ?? false) }
    /// Every add-on has answered and there is nothing to list.
    var isEmptyPage: Bool { !isLoading && !isAutoActive && !hasNoStreamAddons && collection.streams.isEmpty && copies.isEmpty }
    var hasNoStreamAddons: Bool { feed?.hasNoStreamAddons ?? false }
    var sortMode: StreamSortMode { feed?.preferences.sort ?? AppSettings.shared[.streamSort] }
    var filterLevel: StreamFilterLevel { feed?.preferences.filterLevel ?? .strict }
    var isAutoActive: Bool { auto != .off }
    var hasFilters: Bool { cachedOnly || resolution != nil || addonURL != nil || choice.isSet }
    /// Whether "All" is there: while sources may still come, and after that only beside another filter (BUG 946).
    var offersFilters: Bool { isLoading || hasFilters || cachedCount > 0 || !resolutionOptions.isEmpty || addonOptions.count > 1 }

    /// Saved position worth resuming from, in seconds.
    var resumeSeconds: Double? { LibraryStore.shared.resumePosition(for: item, episodeID: episode?.id, minutes: episode?.runtimeMinutes) }

    var episodeLine: String? { episode.map { "\($0.code) — \($0.title)" } }

    private var lastSource: PlaySourceMemory? { PlaySourceMemory.entry(for: item) }

    func wasPlayedLast(_ stream: RankedStream) -> Bool { lastSource?.matches(stream) ?? false }

    func passesFilters(_ stream: RankedStream) -> Bool {
        if cachedOnly && !stream.isCached { return false }
        if let resolution, stream.facts.resolution != resolution { return false }
        if let addonURL, stream.addon.transportUrl != addonURL { return false }
        return choice.holds(stream.origin, stream.facts.voice, collection.wish, torrentsOff: torrentsOff)
    }
    private var torrentsOff: Bool { feed?.preferences.mode == .addons }
    /// Both kinds are there, so one can be left out.
    var offersKinds: Bool { choice.kind != .all || [SourceKind.torrents, .online].allSatisfy { kind in collection.streams.contains { kind.holds($0.origin, torrentsOff: torrentsOff) } } }
    var languagesFound: (mine: [SourceChoice.Found], others: [SourceChoice.Found]) { SourceChoice.found(collection.streams.map(\.facts.voice), collection.wish) }
    func isOther(_ stream: RankedStream) -> Bool { choice.language == nil && collection.wish.isOther(stream.facts.voice) }

    var visibleStreams: [RankedStream] { collection.streams.filter(passesFilters) }

    /// The best pick on top, then upstream's quality tiers, best first.
    var groups: [PlayPickerGroup] {
        let visible = visibleStreams
        var out: [PlayPickerGroup] = []
        let best = collection.best.flatMap { best in visible.first { $0.id == best.id } }
        if let best { out.append(PlayPickerGroup(id: "best", title: "Best pick", streams: [best])) }
        for tier in StreamTier.allCases {
            let rows = visible.filter { $0.tier == tier && $0.id != best?.id && !isOther($0) }
            if !rows.isEmpty { out.append(PlayPickerGroup(id: tier.rawValue, title: tier.label, streams: rows)) }
        }
        let others = visible.filter { $0.id != best?.id && isOther($0) }
        if !others.isEmpty { out.append(PlayPickerGroup(id: "others", title: "Other languages", streams: others)) }
        return out
    }

    /// The row focus should land on when the list first appears.
    var firstFocusID: String? {
        if let copy = copies.first { return Self.rowID(copy) }
        return groups.first?.streams.first?.id
    }

    var cachedCount: Int { collection.streams.filter(\.isCached).count }

    var resolutionOptions: [(resolution: StreamResolution, count: Int)] {
        let pool = collection.streams.filter { (!cachedOnly || $0.isCached) && (addonURL == nil || $0.addon.transportUrl == addonURL) }
        return StreamResolution.allCases.compactMap { value in
            let count = pool.filter { $0.facts.resolution == value }.count
            return count > 0 ? (value, count) : nil
        }
    }

    var addonOptions: [(status: StreamAddonStatus, count: Int)] {
        Self.shownAddons(collection).compactMap { status in
            let count = collection.streams.filter { $0.addon.transportUrl == status.id }.count
            return count > 0 ? (status, count) : nil
        }
    }

    /// The add-ons that are named beside the list and in the filters: none for a child (BUG 757).
    static func shownAddons(_ collection: StreamCollection) -> [StreamAddonStatus] { ParentalGate.isActive ? [] : collection.addons }

    /// "12 of 40 sources · 2 addons loading". A child isn't told how many add-ons there are (BUG 757),
    /// nor how many sources were left out (BUG 750).
    var summaryLine: String {
        Self.summary(collection, shown: visibleStreams.count, isLoading: isLoading, listed: !isAutoActive && !(collection.streams.isEmpty && copies.isEmpty))
    }
    /// `listed`: something to pick is on screen already.
    static func summary(_ collection: StreamCollection, shown: Int, isLoading: Bool, listed: Bool = false) -> String {
        let total = collection.streams.count
        let pending = collection.addons.filter { !$0.isSettled }.count
        if ParentalGate.isActive, isLoading || pending > 0 { return listed ? "Looking for more…" : "Opening…" }
        var parts: [String] = []
        if total == 0 { parts.append(isLoading ? "Searching" : "No sources") }
        else if shown != total { parts.append("\(shown) of \(total) sources") }
        else { parts.append(total == 1 ? "1 source" : "\(total) sources") }
        if pending > 0 { parts.append(pending == 1 ? "1 add-on loading" : "\(pending) add-ons loading") }
        let hidden = collection.rejected.count + collection.hiddenByPreferences
        if hidden > 0, !ParentalGate.isActive { parts.append("\(hidden) hidden") }
        return parts.joined(separator: " · ")
    }

    /// How often a locked source was picked where nothing can play.
    private(set) var answers = 0

    /// Streams came back but none can play on this device.
    var onlyUnsupported: Bool {
        !collection.streams.isEmpty && collection.best == nil && !collection.streams.contains { $0.playability.isPlayable || $0.offer.youtubeVideo != nil } && copies.isEmpty
    }

    /// The fix for an unplayable stream, when a setting solves it.
    static func remedy(for reason: String) -> (section: String, label: String)? {
        PlayRemedy.remedy(for: reason, isChild: ParentalGate.isActive)
    }

    static func rowID(_ copy: MediaServerCopy) -> String { "server:\(copy.id)" }

    func clearFilters() {
        cachedOnly = false
        resolution = nil
        addonURL = nil
        choice = SourceChoice()
    }

    func dismissFailure() { failure = nil }

    // MARK: Manual pick

    private var startAt: Double? { startOver ? 0 : nil }

    /// `withoutDebrid`: "Play without debrid" was pressed on the card.
    func select(_ stream: RankedStream, withoutDebrid: Bool = false) {
        cancelAuto()
        if ParentalGate.isActive, collection.leftOut(stream) { return }
        guard stream.playability.isPlayable else {
            // The page says it already: that line stands out for a moment instead of a second card.
            if ParentalGate.isActive, onlyUnsupported {
                failure = nil
                answers += 1
                return
            }
            let reason = stream.playability.reason ?? "This source can't play on Apple TV"
            let remedy = Self.remedy(for: reason)
            let message = PlayRemedy.refusal(reason, isChild: ParentalGate.isActive)
            failure = PlayPickerFailure(message: message, settingsSection: remedy?.section, settingsLabel: remedy?.label,
                                        suggestion: message == NothingStarts.line ? nil : nextBest(after: stream.id))
            return
        }
        resolveTask?.cancel()
        failure = nil
        resolvingID = stream.id
        caption = PlayEngine.resolvingCaption(for: stream, withoutDebrid: withoutDebrid, preferences: feed?.preferences ?? .current())
        resolveTask = Task {
            let who = AppGates.who
            do {
                let request = try await PlayEngine.resolve(stream, item: item, episode: episode, episodes: episodes, startAt: startAt, withoutDebrid: withoutDebrid)
                guard !Task.isCancelled, who == AppGates.who else { return }
                resolvingID = nil
                stopped = nil
                PlayerPresenter.shared.play(request)
            } catch {
                guard !Task.isCancelled, !(error is CancellationError) else { return }
                resolvingID = nil
                fail(stream, error)
            }
        }
    }

    func select(_ copy: MediaServerCopy) {
        cancelAuto()
        resolveTask?.cancel()
        failure = nil
        resolvingID = Self.rowID(copy)
        caption = ParentalGate.isActive ? "Opening…" : "Asking \(copy.connection.name)…"
        resolveTask = Task {
            let who = AppGates.who
            do {
                let request = try await PlayEngine.resolve(copy, item: item, episode: episode, episodes: episodes, startAt: startAt)
                guard !Task.isCancelled, who == AppGates.who else { return }
                resolvingID = nil
                PlayerPresenter.shared.play(request)
            } catch {
                guard !Task.isCancelled, !(error is CancellationError) else { return }
                resolvingID = nil
                failedIDs.insert(Self.rowID(copy))
                let words = NothingStarts.words(for: error)
                failure = ParentalGate.isActive ? PlayPickerFailure(message: words == NothingStarts.message ? NothingStarts.line : words)
                    : PlayPickerFailure(message: "\(copy.connection.name): \(error.plainMessage)", suggestion: nextBest(after: nil))
            }
        }
    }

    func cancelResolve() {
        resolveTask?.cancel()
        resolvingID = nil
    }

    /// The card's "Try again" and "Play without debrid". It stays up until something plays.
    func goOnAfterDebrid(withoutDebrid: Bool = false) {
        guard let stream = stopped?.stream else { return }
        stopped?.isBusy = true
        select(stream, withoutDebrid: withoutDebrid)
    }

    func closeDebridStop() {
        cancelResolve()
        stopped = nil
    }

    /// The viewer read the notice and wants to play. A child's answer is never kept (BUG 747).
    func agreeToTorrents(_ stream: RankedStream) {
        if !ParentalGate.isActive { AppSettings.shared[.torrentYes] = true }
        select(stream)
    }

    private func fail(_ stream: RankedStream, _ error: Error) {
        if case StreamResolveError.torrentNotice = error { stopped = nil; askingAbout = stream; return }
        if let stop = error as? DebridStop {
            if !stop.isDown { failedIDs.insert(stream.id) }
            stopped = PlayPickerStop(stream: stream, stop: stop)
            return
        }
        stopped = nil
        failedIDs.insert(stream.id)
        if ParentalGate.isActive { self.failure = PlayPickerFailure(message: NothingStarts.line); return }
        var failure = PlayPickerFailure(message: error.plainMessage, suggestion: nextBest(after: stream.id))
        if case StreamResolveError.unsupported(let reason) = error, let remedy = Self.remedy(for: reason) {
            failure.settingsSection = remedy.section
            failure.settingsLabel = remedy.label
        }
        if case StreamResolveError.addonNotConfigured = error {
            failure.settingsSection = "addons"
            failure.settingsLabel = "Open add-ons"
        }
        self.failure = failure
    }

    /// The next stream worth trying after a failure: instant ones first, never one that already failed.
    private func nextBest(after id: String?) -> RankedStream? {
        var excluded = failedIDs
        if let id { excluded.insert(id) }
        guard let feed else { return nil }
        return candidates(excluding: excluded).first(where: feed.isInstant) ?? candidates(excluding: excluded).first
    }

    private func candidates(excluding failed: Set<String>) -> [RankedStream] {
        PlayEngine.autoCandidates(in: collection, memory: PlaySourceMemory.continuing(item), excluding: failed)
    }

    // MARK: Auto-play

    private func beginAuto() {
        auto = .searching
        autoAttempts = 0
        autoStop = nil
        autoStartedAt = Date()
        clock = Date()
        autoTask?.cancel()
        autoTask = Task {
            while !Task.isCancelled, isAutoActive {
                await autoStep()
                if case .exhausted = auto { break }
                try? await Task.sleep(for: .milliseconds(200))
            }
        }
    }

    /// Stops auto-play and shows the list.
    func cancelAuto() {
        autoResolve?.cancel()
        autoResolve = nil
        autoTask?.cancel()
        autoTask = nil
        if auto != .off { auto = .off }
    }

    /// Skips the rest of the countdown.
    func playNow() {
        if case .starting(let target, _) = auto { auto = .starting(target, startsAt: Date()) }
    }

    var countdownRemaining: Int {
        guard case .starting(_, let startsAt) = auto else { return 0 }
        return max(0, Int(startsAt.timeIntervalSince(clock).rounded(.up)))
    }

    private func autoStep() async {
        clock = Date()
        switch auto {
        case .off, .exhausted:
            return
        case .searching:
            guard let feed else { return }
            let serversPending = MediaServerStore.shared.hasServers && !copiesLoaded
                && clock.timeIntervalSince(autoStartedAt) < Self.serverLookupBudget
            if serversPending { return }
            if let copy = copies.first(where: { !failedIDs.contains(Self.rowID($0)) }) {
                launch(PlayAutoTarget(source: .server(copy), title: copy.title, detail: copy.detail))
                return
            }
            let debridIsDown = autoStop?.stop.isDown == true
            let pool = candidates(excluding: failedIDs).filter { !debridIsDown || !$0.isTorrent }
            if feed.isSettled(candidates: pool), let pick = pool.first, feed.mayStart(pick) {
                launch(PlayAutoTarget(source: .stream(pick), title: pick.titleLine, detail: pick.shownDetail))
            } else if feed.isComplete || clock.timeIntervalSince(autoStartedAt) >= PlayAutoRule.giveUp {
                // Nothing that can start by itself: the viewer chooses, and hears about debrid when that is why.
                if autoStop == nil, let down = await PlayEngine.stopIfDebridIsDown(pool) {
                    autoStop = PlayPickerStop(stream: down.stream, stop: down.stop)
                }
                guard auto == .searching, !Task.isCancelled else { return }
                stopped = autoStop
                if stopped == nil, let lack = collection.wish.lack(among: collection.streams.filter(\.playability.isPlayable).map(\.facts.voice)) { failure = PlayPickerFailure(message: lack) }
                cancelAuto()
            }
        case .starting(let target, let startsAt):
            guard clock >= startsAt, let pending = autoResolve else { return }
            switch await pending.result {
            case .success(let request):
                guard case .starting = auto, !Task.isCancelled else { return }
                autoResolve = nil
                auto = .off
                PlayerPresenter.shared.play(request)
                shouldDismiss = true
            case .failure(let error):
                guard case .starting = auto, !Task.isCancelled, !(error is CancellationError) else { return }
                autoResolve = nil
                if case StreamResolveError.torrentNotice = error, case .stream(let stream) = target.source {
                    askingAbout = stream
                    cancelAuto()
                    return
                }
                if let stop = error as? DebridStop, case .stream(let stream) = target.source {
                    let isNews = stop.isDown && autoStop?.stop.isDown != true
                    if autoStop == nil || isNews { autoStop = PlayPickerStop(stream: stream, stop: stop) }
                    // Other torrents would end the same way; what doesn't need debrid may still play.
                    if isNews {
                        autoAttempts -= 1
                        auto = .searching
                        return
                    }
                }
                switch target.source {
                case .stream(let stream): failedIDs.insert(stream.id)
                case .server(let copy): failedIDs.insert(Self.rowID(copy))
                }
                if autoAttempts >= Self.maxAutoAttempts, let autoStop {
                    stopped = autoStop
                    cancelAuto()
                    return
                }
                auto = autoAttempts >= Self.maxAutoAttempts ? .exhausted(tried: autoAttempts) : .searching
            }
        }
    }

    /// Starts resolving right away; the countdown only delays the hand-over to the player.
    private func launch(_ target: PlayAutoTarget) {
        autoAttempts += 1
        let wait = autoAttempts == 1 ? Double(max(0, min(10, AppSettings.shared[.playAutoCountdownSec]))) : 0
        let item = item, episode = episode, episodes = episodes, startAt = startAt
        autoResolve = Task {
            switch target.source {
            case .stream(let stream):
                return try await PlayEngine.resolve(stream, item: item, episode: episode, episodes: episodes, startAt: startAt)
            case .server(let copy):
                return try await PlayEngine.resolve(copy, item: item, episode: episode, episodes: episodes, startAt: startAt)
            }
        }
        auto = .starting(target, startsAt: Date().addingTimeInterval(wait))
    }

    /// From the "nothing worked" card back to the list.
    func browseManually() { cancelAuto() }

    /// After the last try. A child reads that a grown-up can help.
    func exhaustedWords(_ tried: Int) -> (title: String, message: String) {
        if ParentalGate.isActive { return (NothingStarts.title, NothingStarts.message) }
        return ("We could not find a working stream",
                "Pier tried \(tried) sources for \(item.title) and none of them played. Usually a debrid key has expired or nothing has this title cached.")
    }
}
