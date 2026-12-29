import Foundation
import Network
import Observation
import UIKit

// Offline downloads: direct HTTP(S) video files fetched by a background URLSession, so they keep
// going while Harbor is suspended and are picked back up after a relaunch.

struct DownloadItem: Codable, Identifiable, Hashable {
    enum State: String, Codable { case downloading, paused, completed, failed }

    var id: String
    var media: MediaRef
    var year: String?
    /// "4K · DV · HEVC", from the stream that was picked.
    var quality: String?
    var sourceURL: String
    var headers: [String: String] = [:]
    /// The transfer runs on another site, without the sign-in. What was kept to go on with holds none either.
    var leftSignIn: Bool?
    /// File name inside the downloads folder; empty until the file has landed.
    var fileName: String = ""
    var bytesTotal: Int64 = 0
    var bytesReceived: Int64 = 0
    var state: State = .downloading
    var error: String?
    var addedAt = Date()
    var completedAt: Date?
    var subtitles: [SubtitleTrack] = []
    /// Subtitle address → its file in the downloads folder.
    var subtitleFiles: [String: String]?
    /// How often they were looked for in vain, and when last.
    var subtitleTries: Int?
    var subtitlesAskedAt: Date?
    /// The poster's file in the downloads folder.
    var posterFile: String?
    /// Never over mobile data, whatever the setting says. For downloads nobody started by hand.
    var onlyWifi: Bool?
    /// Who saved it; nil for one from before this was kept.
    var profile: String?
    /// Children who saved it too when it was already there: they share the file.
    var sharedWith: [String]?

    /// Whether `person` may see it without a connection. A child only sees what was saved in their own profile.
    func isShown(to person: String, isKid: Bool) -> Bool { !isKid || profile == person || sharedWith?.contains(person) == true }

    var fraction: Double {
        if state == .completed { return 1 }
        guard bytesTotal > 0 else { return 0 }
        return min(max(Double(bytesReceived) / Double(bytesTotal), 0), 1)
    }

    /// "S1 · E3 — Pilot" for episodes, the title for everything else.
    var displayTitle: String {
        guard let s = media.season, let e = media.episode else { return media.name }
        return ["S\(s) · E\(e)", media.episodeTitle].compactMap { $0 }.joined(separator: " — ")
    }
}

/// One show (or the loose movies) in the downloads list.
struct DownloadGroup: Identifiable {
    var id: String
    var title: String
    var items: [DownloadItem]
}

/// Why a download failed is a grown-up's: it can name a service, a key or a server (BUG 751). What is kept with the download
/// stays as it was, so a grown-up still reads the reason.
@MainActor enum DownloadTrouble {
    static let childs = "This can't be downloaded right now. Ask a grown-up."
    static func words(_ reason: String) -> String { KidsGate.isActive ? childs : reason }
    static func words(for error: Error) -> String {
        // It has the video already, so nothing failed.
        if case DownloadError.alreadyThere = error { return error.plainWords }
        return words(error.plainWords)
    }
}

enum DownloadError: LocalizedError {
    case notDownloadable
    case streamingOnly
    case alreadyThere
    case noSpace(needed: Int64, free: Int64)
    case fileMissing

    var errorDescription: String? {
        switch self {
        case .notDownloadable: "This stream can't be saved for offline. Only direct video files can be downloaded."
        case .streamingOnly: "This stream is a live playlist rather than a single file, so it can't be saved for offline."
        case .alreadyThere: "This is already in your downloads."
        case .noSpace(let needed, let free):
            "Not enough free space. This needs about \(needed.byteString) and \(free.byteString) is available."
        case .fileMissing: "The downloaded file is missing. Delete it and download it again."
        }
    }
}

@MainActor
@Observable
final class DownloadStore {
    static let shared = DownloadStore()

    nonisolated static let sessionIdentifier = "io.github.dynnx.harbor.downloads"
    /// The transfers that may only use Wi-Fi. A request keeps the network it was allowed when it began, a session holds all of
    /// its transfers to its own rule; so a transfer changes session when the setting changes, and goes on where it was.
    nonisolated static let wifiSessionIdentifier = sessionIdentifier + ".wifi"
    private static let manifestName = "downloads.json"
    private static let wifiOnlyKey = "downloads.wifiOnly"
    /// Space always left free on the device.
    private static let reserve: Int64 = 500 << 20

    nonisolated static let directory: URL = {
        var dir = Storage.directory.appendingPathComponent("Downloads", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? dir.setResourceValues(values)
        return dir
    }()

    private(set) var items: [DownloadItem] = []
    /// True while the device is on cellular or a personal hotspot.
    private(set) var onExpensiveNetwork = false

    /// Downloads only use Wi-Fi when this is on, also the ones that run already.
    var wifiOnly: Bool {
        didSet {
            UserDefaults.standard.set(wifiOnly, forKey: Self.wifiOnlyKey)
            if wifiOnly != oldValue { moveTransfers() }
        }
    }

    /// Handed over by the app delegate when iOS relaunches Harbor for finished background transfers.
    @ObservationIgnored var backgroundCompletion: [String: () -> Void] = [:]

    @ObservationIgnored private var session: URLSession!
    @ObservationIgnored private var wifiSession: URLSession!
    private struct Running {
        let task: URLSessionDownloadTask
        /// Its number over both sessions.
        let number: Int
        let mobile: Bool
    }
    @ObservationIgnored private var tasks: [String: Running] = [:]
    /// Finding out where a download with a sign-in leads, with what was kept to go on from.
    @ObservationIgnored private var looking: [String: (task: Task<Void, Never>, resumeData: Data?, mobile: Bool)] = [:]
    /// Transfers that go on from an earlier part.
    @ObservationIgnored private var goingOn: Set<String> = []
    @ObservationIgnored private var lastSave = Date.distantPast
    @ObservationIgnored private let monitor = NWPathMonitor()
    @ObservationIgnored private var savingExtras: Set<String> = []
    /// Paused a moment ago: what a transfer needs to go on is still being written. True once it was resumed meanwhile.
    @ObservationIgnored private var pausing: [String: Bool] = [:]

    /// Episodes of a season the person watching waits for a stream of, by video id. Somebody else's are only looked for in their profile.
    var preparing: Set<String> {
        preparing(for: ask.person())
    }
    private func preparing(for person: Person) -> Set<String> { Set(plan.filter { $0.isFor(person) }.map(\.video.id)) }
    private var plan: [Planned] = []
    @ObservationIgnored private var isPlanning = false
    /// What went wrong while finding streams for a season.
    var planProblem: String? {
        let rest = isResting && !preparing.isEmpty && nextPlanned != nil ? "Your add-ons aren't answering. The rest is looked for again in a few minutes." : nil
        if planMiss != nil || rest != nil, KidsGate.isActive { return DownloadTrouble.childs }
        let all = [planMiss, rest].compactMap { $0 }
        return all.isEmpty ? nil : all.joined(separator: " ")
    }
    private var planMiss: String?
    /// The add-ons gave no answer several times in a row; the search goes on after a while.
    private var isResting = false
    @ObservationIgnored private var resting: Task<Void, Never>?
    /// Rests since an add-on last answered.
    @ObservationIgnored private var rests = 0

    /// What the store asks the rest of the app. A test puts its own answers in.
    struct Outside {
        var person: @MainActor () -> Person = { Person(id: ProfileStore.shared.activeID, isKid: ProfileStore.shared.active.isKid) }
        /// Another one after every change of profile, also when the same person is back.
        var visit: @MainActor () -> AnyObject = { AutoDownloads.shared }
        var canFetch: @MainActor () -> Bool = { OfflineMode.shared.allowsFetching }
        var streams: @MainActor (MetaItem, Video) async -> RankedStreams = { await PlaybackBuilder.loadRanked(meta: $0, video: $1) }
        var link: @MainActor (AddonStream, Video?, DebridStore?) async throws -> (url: URL, headers: [String: String]) = { try await PlaybackBuilder.resolve($0, video: $1, keys: $2) }
        var subtitles: @MainActor (MediaRef) async -> [SubtitleTrack] = { await AddonStore.shared.subtitles(type: $0.type, id: $0.videoId) }
        var file: @MainActor (URL) async -> Data? = { await DownloadStore.fetch($0) }
        var languages: @MainActor () -> [String] = { DownloadStore.subtitleLanguages }
        var pause: @MainActor (Double) async -> Void = { try? await Task.sleep(for: .seconds($0)) }
    }
    struct Person { var id: String; var isKid: Bool }
    @ObservationIgnored var ask = Outside()

    private init() {
        wifiOnly = UserDefaults.standard.object(forKey: Self.wifiOnlyKey) as? Bool ?? true
        items = Storage.restore([DownloadItem].self, from: Self.manifestName) ?? []
        plan = Storage.restore([Planned].self, from: Self.planName) ?? []

        session = Self.makeSession(Self.sessionIdentifier, mobile: true)
        wifiSession = Self.makeSession(Self.wifiSessionIdentifier, mobile: false)

        adoptTransfers()

        monitor.pathUpdateHandler = { [weak self] path in
            let expensive = path.isExpensive
            Task { @MainActor in self?.onExpensiveNetwork = expensive }
        }
        monitor.start(queue: DispatchQueue(label: "harbor.downloads.path"))
    }

    private static func makeSession(_ identifier: String, mobile: Bool) -> URLSession {
        let config = URLSessionConfiguration.background(withIdentifier: identifier)
        config.sessionSendsLaunchEvents = true
        config.isDiscretionary = false
        config.allowsCellularAccess = mobile
        config.allowsExpensiveNetworkAccess = mobile
        config.timeoutIntervalForResource = 7 * 24 * 3600
        config.httpMaximumConnectionsPerHost = 3
        return URLSession(configuration: config, delegate: DownloadSessionDelegate(isWifi: !mobile), delegateQueue: nil)
    }

    private func adoptTransfers() {
        Task {
            let mobile = await session.allTasks, wifi = await wifiSession.allTasks
            adopt(mobile, wifi: wifi)
        }
    }

    /// The files couldn't be opened before.
    func openAgain() {
        guard Storage.isClosed(Self.manifestName) || Storage.isClosed(Self.planName) else { return }
        items = Storage.restore([DownloadItem].self, from: Self.manifestName) ?? []
        plan = Storage.restore([Planned].self, from: Self.planName) ?? []
        adoptTransfers()
    }

    // MARK: Reading

    /// The next episode on this phone, for when the show's own list can't be asked for.
    func next(of metaId: String, after videoId: String) -> WatchProgress? { Self.next(in: shown, of: metaId, after: videoId) }
    /// What the person watching knows of.
    private var shown: [DownloadItem] {
        let me = ask.person()
        return items.filter { $0.isShown(to: me.id, isKid: me.isKid) }
    }
    static func next(in items: [DownloadItem], of metaId: String, after videoId: String) -> WatchProgress? {
        func place(_ media: MediaRef) -> (Int, Int)? { media.episode.map { (media.season ?? 1, $0) } }
        let told = WatchSyncRules.episode(videoId)
        guard let here = items.first(where: { $0.media.videoId == videoId }).flatMap({ place($0.media) }) ?? told.episode.map({ (told.season ?? 1, $0) }) else { return nil }
        let later = items.filter { $0.state == .completed && $0.media.metaId == metaId }.compactMap { item in place(item.media).map { (at: $0, media: item.media) } }
            .filter { $0.at > here && !SkipFiller.skips($0.media.videoId) }
        guard let next = later.min(by: { $0.at < $1.at })?.media else { return nil }
        return WatchProgress(videoId: next.videoId, position: 0, duration: 0, season: next.season, episode: next.episode, episodeTitle: next.episodeTitle,
                             updatedAt: Date(), upNext: true)
    }

    var groups: [DownloadGroup] {
        var movies: [DownloadItem] = []
        var shows: [String: DownloadGroup] = [:]
        var order: [String] = []
        for item in items.sorted(by: { $0.addedAt > $1.addedAt }) {
            guard item.media.isEpisode else { movies.append(item); continue }
            if shows[item.media.metaId] == nil {
                shows[item.media.metaId] = DownloadGroup(id: item.media.metaId, title: item.media.name, items: [])
                order.append(item.media.metaId)
            }
            shows[item.media.metaId]?.items.append(item)
        }
        var out: [DownloadGroup] = []
        if !movies.isEmpty { out.append(DownloadGroup(id: "movies", title: "Movies", items: movies)) }
        for id in order {
            guard var g = shows[id] else { continue }
            g.items.sort { ($0.media.season ?? 0, $0.media.episode ?? 0) < ($1.media.season ?? 0, $1.media.episode ?? 0) }
            out.append(g)
        }
        return out
    }

    var activeCount: Int { items.filter { $0.state == .downloading }.count }
    var waitingForWiFi: Bool { wifiOnly && onExpensiveNetwork && activeCount > 0 }

    /// Bytes on disk across finished and partial downloads.
    var bytesUsed: Int64 { items.reduce(0) { $0 + ($1.state == .completed ? max($1.bytesTotal, $1.bytesReceived) : 0) } }

    var freeSpace: Int64 {
        let values = try? Self.directory.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        return values?.volumeAvailableCapacityForImportantUsage ?? 0
    }

    /// Space for new files when `spare` has to stay free.
    func room(sparing spare: Int64) -> Int64 { DownloadRules.room(free: freeSpace, reserve: max(spare, Self.reserve), items: items) }

    func item(metaId: String, videoId: String) -> DownloadItem? {
        items.first { $0.media.metaId == metaId && $0.media.videoId == videoId }
    }

    func fileURL(for item: DownloadItem) -> URL? {
        guard item.state == .completed, !item.fileName.isEmpty else { return nil }
        let url = Self.directory.appendingPathComponent(item.fileName)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    func item(for route: StreamRoute) -> DownloadItem? {
        item(metaId: route.meta.id, videoId: PlaybackBuilder.mediaRef(meta: route.meta, video: route.video).videoId)
    }

    /// The download of a title the person watching knows of. A child who asks for one somebody else saved gets it at once.
    func known(metaId: String, videoId: String) -> DownloadItem? {
        let me = ask.person()
        return item(metaId: metaId, videoId: videoId).flatMap { $0.isShown(to: me.id, isKid: me.isKid) ? $0 : nil }
    }
    func known(for route: StreamRoute) -> DownloadItem? {
        known(metaId: route.meta.id, videoId: PlaybackBuilder.mediaRef(meta: route.meta, video: route.video).videoId)
    }

    /// What "save new episodes" goes by: one that stopped, whoever started it, else what the person watching knows of.
    func known(toAutomatic videoId: String, of metaId: String) -> DownloadItem? {
        if let there = item(metaId: metaId, videoId: videoId), there.state == .failed { return there }
        return known(metaId: metaId, videoId: videoId)
    }
    /// Puts one somebody else saved on a child's list too. Whether there was one.
    func shareSaved(metaId: String, videoId: String) -> Bool { (try? share(metaId, videoId, with: ask.person())) != nil }

    /// The finished download of a title, when its file is really there.
    func saved(for route: StreamRoute) -> DownloadItem? {
        item(for: route).flatMap { fileURL(for: $0) == nil ? nil : $0 }
    }

    /// The poster kept with the file, else its address.
    func poster(for item: DownloadItem) -> URL? {
        if let file = item.posterFile {
            let url = Self.directory.appendingPathComponent(file)
            if FileManager.default.fileExists(atPath: url.path) { return url }
        }
        return item.media.poster.flatMap(URL.init(string:))
    }

    // MARK: Eligibility

    /// Direct files only: no HLS/DASH playlists, no YouTube, and torrents only through a debrid link.
    static func isEligible(_ stream: AddonStream, keys: DebridStore? = nil) -> Bool {
        if stream.ytId != nil { return false }
        if let s = stream.url {
            guard let url = URL(string: s), isDirectFile(url) else { return false }
            return true
        }
        if stream.infoHash != nil { return (keys ?? .shared).hasLinked }
        return false
    }

    nonisolated static func isDirectFile(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else { return false }
        return !["m3u8", "m3u", "mpd", "ism"].contains(url.pathExtension.lowercased())
    }

    nonisolated private static let videoExtensions: Set<String> = ["mp4", "mkv", "m4v", "mov", "avi", "webm", "ts", "m2ts", "wmv", "flv", "mpg", "mpeg"]

    nonisolated static func videoExtension(_ name: String?) -> String? {
        guard let ext = name.map({ ($0 as NSString).pathExtension.lowercased() }), videoExtensions.contains(ext) else { return nil }
        return ext
    }

    // MARK: Starting

    /// Resolves the stream (debrid included) and starts downloading it. `profile`: who asked for it, when that was a while
    /// ago; `keys`: whose debrid services, when not of whoever watches.
    @discardableResult
    func enqueue(meta: MetaItem, video: Video?, stream: AddonStream, quality: String? = nil,
                 sizeHint: Int64? = nil, subtitles: [SubtitleTrack] = [], onlyWifi: Bool = false, profile: String? = nil,
                 keys: DebridStore? = nil) async throws -> DownloadItem {
        // Taken now: another profile may be in use once there is a link.
        let me = ask.person()
        guard Self.isEligible(stream, keys: keys) else { throw DownloadError.notDownloadable }
        let media = PlaybackBuilder.mediaRef(meta: meta, video: video)
        if let there = try share(media.metaId, media.videoId, with: me) { return there }
        let resolved = try await ask.link(stream, video, keys)
        guard Self.isDirectFile(resolved.url) else { throw DownloadError.streamingOnly }
        if let need = sizeHint ?? stream.behaviorHints?.videoSize, need > 0 {
            let free = freeSpace
            let room = DownloadRules.room(free: free, reserve: Self.reserve, items: items)
            if free > 0, need > room { throw DownloadError.noSpace(needed: need, free: room) }
        }
        // A second tap while the first was still resolving.
        if let there = try share(media.metaId, media.videoId, with: me) { return there }
        // Only now is there something to put in its place.
        let failed = item(metaId: media.metaId, videoId: media.videoId)
        if let failed { delete(failed.id) }

        var subs = stream.subtitles ?? []
        let known = Set(subs.map(\.url))
        subs += subtitles.filter { !known.contains($0.url) }

        var item = DownloadItem(id: UUID().uuidString, media: media, year: meta.year, quality: quality,
                                sourceURL: resolved.url.absoluteString, headers: resolved.headers)
        item.bytesTotal = sizeHint ?? stream.behaviorHints?.videoSize ?? 0
        item.subtitles = DownloadTries.remembered(subs, languages: ask.languages())
        if onlyWifi { item.onlyWifi = true }
        // Another file for one that stopped stays on the list of everybody who had it.
        let asker = profile ?? me.id
        item.profile = failed == nil ? asker : failed?.profile
        item.sharedWith = failed?.sharedWith
        if !item.isShown(to: asker, isKid: me.isKid) { item.sharedWith = (item.sharedWith ?? []) + [asker] }
        item.fileName = "\(item.id).\(Self.videoExtension(stream.behaviorHints?.filename) ?? Self.videoExtension(resolved.url.lastPathComponent) ?? "mkv")"
        items.append(item)
        start(item, resumeData: nil)
        save()
        Task { await saveExtras(item.id) }
        noteRating(item, for: me)
        return item
    }

    /// One that is there already. A child who saves what somebody else saved shares that file; for everybody else it is in the list.
    private func share(_ metaId: String, _ videoId: String, with person: Person) throws -> DownloadItem? {
        guard let there = item(metaId: metaId, videoId: videoId), there.state != .failed, let i = index(there.id) else { return nil }
        guard !there.isShown(to: person.id, isKid: person.isKid) else { throw DownloadError.alreadyThere }
        items[i].sharedWith = (there.sharedWith ?? []) + [person.id]
        save()
        noteRating(items[i], for: person)
        return items[i]
    }
    /// Kept while there is a connection: without one a child's profile asks a grown-up about what it doesn't know (BUG 712).
    private func noteRating(_ item: DownloadItem, for person: Person) {
        if person.isKid { Task { await KidsGate.noteRating(ofSaved: item.media.title) } }
    }

    /// Takes a download off this person's list. The file stays while it is somebody else's too.
    func drop(_ id: String) {
        let me = ask.person()
        guard me.isKid, let i = index(id), items[i].profile != me.id || items[i].sharedWith?.isEmpty == false else { delete(id); return }
        if items[i].profile == me.id { items[i].profile = items[i].sharedWith?.removeFirst() } else { items[i].sharedWith?.removeAll { $0 == me.id } }
        save()
    }

    // MARK: Whole seasons

    /// An episode still without a stream, kept on disk so a season goes on after Harbor was closed.
    struct Planned: Codable {
        var meta: MetaItem
        var video: Video
        var resolution: Int
        /// Whose add-ons and debrid services are asked; nil in a plan from before this was kept.
        var profile: String?
        var tries: Int?

        /// One from before `profile` was kept may be anybody's, so it isn't looked for in a child's profile.
        func isFor(_ person: Person) -> Bool { profile.map { $0 == person.id } ?? !person.isKid }
        /// Two people may wait for the same episode.
        func isSame(_ other: Planned) -> Bool { video.id == other.video.id && profile == other.profile }
    }
    private static let planName = "download-plan.json"

    /// The stream picked for one episode, then others like it. All of them are for whoever asked, also when somebody else's
    /// profile is opened before the first has its link (BUG 789).
    func enqueue(meta: MetaItem, video: Video?, stream: AddonStream, quality: String?, sizeHint: Int64?, subtitles: [SubtitleTrack],
                 others: [Video], resolution: Resolution) async throws {
        let me = ask.person()
        if known(metaId: meta.id, videoId: PlaybackBuilder.mediaRef(meta: meta, video: video).videoId).map({ $0.state == .failed }) ?? true {
            try await enqueue(meta: meta, video: video, stream: stream, quality: quality, sizeHint: sizeHint, subtitles: subtitles)
        }
        enqueue(others, of: meta, resolution: resolution, for: me)
    }

    /// Finds a stream near the wanted quality for each episode, one after another, and downloads it.
    func enqueue(_ videos: [Video], of meta: MetaItem, resolution: Resolution, for person: Person? = nil) {
        let me = person ?? ask.person()
        for v in videos { _ = try? share(meta.id, v.id, with: me) }
        let mine = preparing(for: me)
        let wanted = videos.filter { v in
            !mine.contains(v.id) && item(metaId: meta.id, videoId: v.id).map { $0.state == .failed } ?? true
        }
        guard !wanted.isEmpty else { return }
        planMiss = nil
        plan += wanted.map { Planned(meta: meta, video: $0, resolution: resolution.rawValue, profile: me.id) }
        savePlan()
        workThroughPlan()
    }

    /// Ends the search for what the person watching asked for.
    func stopPreparing() { stopPreparing(for: ask.person()) }
    private func stopPreparing(for person: Person) {
        plan.removeAll { $0.isFor(person) }
        stopResting()
        rests = 0
        savePlan()
    }

    private func savePlan() {
        if plan.isEmpty { Storage.remove(Self.planName) } else { Storage.save(plan, to: Self.planName) }
    }

    /// The next episode the active profile asked for.
    private var nextPlanned: Planned? {
        let me = ask.person()
        return plan.first { $0.isFor(me) }
    }

    /// Nothing came of an episode: puts it off, unless it has to be given up. Whether it is asked for again.
    private func putOff(_ next: Planned, asked: Int, failed: Int) -> Bool {
        guard plan.contains(where: { $0.isSame(next) }) else { return true }   // looking was stopped meanwhile
        let tries = (next.tries ?? 0) + 1
        guard DownloadTries.asksAgain(asked: asked, failed: failed, tries: tries) else { return false }
        // Behind the others, so one episode doesn't hold up the season.
        plan.removeAll { $0.isSame(next) }
        var again = next
        again.tries = tries
        plan.append(again)
        savePlan()
        return true
    }

    /// Looks again after a while, by itself: the app may stay open and online all that time.
    private func rest() {
        guard nextPlanned != nil else { return }
        let time = DownloadTries.rests[min(rests, DownloadTries.rests.count - 1)]
        rests += 1
        isResting = true
        resting = Task {
            await ask.pause(time)
            guard !Task.isCancelled else { return }
            isResting = false
            workThroughPlan()
        }
    }
    private func stopResting() {
        resting?.cancel()
        resting = nil
        isResting = false
    }

    /// Goes on where it stopped; called again whenever there is a connection, and when the app comes back.
    func workThroughPlan() {
        guard !isPlanning, nextPlanned != nil else { return }
        isPlanning = true
        stopResting()
        // A little longer after the app is left, to get through the season.
        var time = UIBackgroundTaskIdentifier.invalid
        func release() {
            if time != .invalid { UIApplication.shared.endBackgroundTask(time) }
            time = .invalid
        }
        time = UIApplication.shared.beginBackgroundTask(withName: "Finding streams") { release() }
        Task {
            var missed: [String] = []
            /// Episodes in a row no add-on answered about.
            var silent = 0
            defer {
                isPlanning = false
                release()
                if !missed.isEmpty { planMiss = "Nothing to download was found for " + missed.joined(separator: ", ") + "." }
            }
            while let next = nextPlanned, ask.canFetch() {
                let me = ask.person(), visit = ask.visit()
                // It came through somebody else's search meanwhile.
                if let there = item(metaId: next.meta.id, videoId: next.video.id), there.state != .failed {
                    _ = try? share(next.meta.id, next.video.id, with: me)
                    plan.removeAll { $0.isSame(next) }
                    savePlan()
                    continue
                }
                if let tries = next.tries { await ask.pause(Double(min(tries, 5) * 2)) }
                let ranked = await ask.streams(next.meta, next.video)
                // The connection went while asking, so an empty answer says nothing.
                guard ask.canFetch() else { return }
                // Cancelled while the addons were answering.
                guard nextPlanned?.isSame(next) == true else { continue }
                // Somebody else was here meanwhile, so this list may be by their rules, not by a child's (BUG 789).
                guard ask.visit() === visit else { continue }
                let isSilent = ranked.asked > 0 && ranked.failed >= ranked.asked
                silent = isSilent ? silent + 1 : 0
                if !isSilent { rests = 0 }
                let name = next.video.episodeTag ?? next.video.displayTitle
                let near = Resolution(rawValue: next.resolution) ?? .p1080, keys = DebridStore.of(next.profile)
                if let pick = DownloadChoice.pick(from: ranked.inVoice, near: near, minutes: DownloadChoice.minutes(next.meta, next.video), keys: keys) {
                    do {
                        try await enqueue(meta: next.meta, video: next.video, stream: pick.stream, quality: pick.headline, sizeHint: pick.parsed.size, profile: next.profile, keys: keys)
                    } catch DownloadError.noSpace(let needed, let free) {
                        planMiss = DownloadError.noSpace(needed: needed, free: free).localizedDescription
                        stopPreparing(for: me)
                        // Another profile opened meanwhile has its own list.
                        continue
                    } catch DownloadError.alreadyThere {
                    } catch is DownloadError { missed.append(name) } catch {
                        // The stream's own site gave no answer.
                        if putOff(next, asked: 2, failed: 1) { continue }
                        missed.append(name)
                    }
                } else {
                    if putOff(next, asked: ranked.asked, failed: ranked.failed) {
                        // One answer that failed is that episode's; several in a row are the add-ons', and asking on only wears them out.
                        guard silent < DownloadTries.silentAtMost else { rest(); return }
                        continue
                    }
                    missed.append(name)
                }
                plan.removeAll { $0.isSame(next) }
                savePlan()
            }
        }
    }

    // MARK: What goes with a file

    /// Keeps the poster and the likeliest subtitles next to the video, since neither is reachable offline.
    private func saveExtras(_ id: String) async {
        guard savingExtras.insert(id).inserted else { return }
        defer { savingExtras.remove(id) }
        guard let item = items.first(where: { $0.id == id }) else { return }
        if item.posterFile == nil, let url = item.media.poster.flatMap(URL.init(string:)), let data = await ask.file(url) {
            let name = "\(id)-poster"
            if index(id) != nil, (try? data.write(to: Self.directory.appendingPathComponent(name), options: .atomic)) != nil, let i = index(id) {
                items[i].posterFile = name
            }
        }
        let languages = ask.languages(), saved = item.subtitleFiles ?? [:]
        guard DownloadTries.wantsSubtitles(item, languages: languages) else { save(); return }
        var tracks = item.subtitles
        // Nothing in the language wanted most, or it was no use the last time: the add-ons may have more by now.
        if item.subtitleTries != nil || item.subtitleFiles != nil || DownloadTries.worthKeeping(tracks, languages: Array(languages.filter { !$0.isEmpty }.prefix(1))).isEmpty {
            // Those with a file stay in front: without their track the file is never offered.
            let kept = tracks.filter { saved[$0.url] != nil }
            let found = await ask.subtitles(item.media).filter { saved[$0.url] == nil }, known = Set(found.map(\.url))
            tracks = DownloadTries.remembered(kept + found + tracks.filter { saved[$0.url] == nil && !known.contains($0.url) }, languages: languages)
            if let i = index(id) { items[i].subtitles = tracks }
        }
        var files: [String: String] = [:]
        for track in DownloadTries.worthKeeping(tracks, languages: languages) where saved[track.url] == nil {
            guard index(id) != nil else { break }
            guard let url = URL(string: track.url), let data = await ask.file(url) else { continue }
            // Archives are for the addon's site, not for a player.
            guard data.count < 8 << 20, !data.starts(with: [0x50, 0x4B]), !data.starts(with: [0x1F, 0x8B]) else { continue }
            let head = String(decoding: data.prefix(400), as: UTF8.self)
            let ext = head.contains("WEBVTT") ? "vtt" : head.contains("[Script Info]") ? "ass" : "srt"
            let name = "\(id)-sub\(saved.count + files.count).\(ext)"
            if (try? data.write(to: Self.directory.appendingPathComponent(name), options: .atomic)) != nil { files[track.url] = name }
        }
        if let i = index(id) {
            if !files.isEmpty { items[i].subtitleFiles = saved.merging(files) { $1 } }
            if DownloadTries.lacksSubtitles(items[i], languages: languages), ask.canFetch(), !Task.isCancelled {
                // Another look comes later. Without a connection this wasn't one.
                items[i].subtitleTries = (items[i].subtitleTries ?? 0) + 1
                items[i].subtitlesAskedAt = Date()
            }
            save()
        } else {
            for name in files.values + ["\(id)-poster"] { try? FileManager.default.removeItem(at: Self.directory.appendingPathComponent(name)) }
        }
    }

    /// Downloads made without a connection to spare, or before Harbor kept these.
    func saveMissingExtras() async {
        guard !OfflineMode.shared.isOn else { return }
        for item in items where item.state != .failed && (DownloadTries.wantsSubtitles(item, languages: ask.languages()) || item.posterFile == nil && item.media.poster != nil) { await saveExtras(item.id) }
    }

    fileprivate static var subtitleLanguages: [String] {
        let s = AppSettings.shared
        return [s.subtitleLanguage] + s.preferredLanguages + Locale.preferredLanguages + ["en"]
    }

    nonisolated fileprivate static func fetch(_ url: URL) async -> Data? {
        guard let (data, response) = try? await HTTP.session.data(from: url), !data.isEmpty,
              (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? true else { return nil }
        return data
    }

    /// iOS follows redirects by itself while the app sleeps and sends every header along. So a download with a sign-in starts at
    /// the last address, and when that is another site's, without the sign-in.
    private func start(_ item: DownloadItem, resumeData: Data?) {
        guard let url = URL(string: item.sourceURL) else { fail(item.id, "This download's address is no longer valid."); return }
        guard HeaderRules.holdsPrivate(item.headers), resumeData == nil || item.leftSignIn != true else {
            return transfer(item, from: url, headers: item.headers, resumeData: resumeData)
        }
        let id = item.id, mobile = mayUseMobile(item)
        // Time to finish looking when the app is left right after the tap.
        var stay = UIBackgroundTaskIdentifier.invalid
        func leave() { if stay != .invalid { UIApplication.shared.endBackgroundTask(stay); stay = .invalid } }
        stay = UIApplication.shared.beginBackgroundTask { leave() }
        let look = Task { [weak self] in
            defer { leave() }
            for attempt in 1 ... 3 {
                do {
                    let last = try await LastAddress.find(url, headers: item.headers, patient: true, cellular: mobile)
                    guard let self, !Task.isCancelled else { return }
                    self.looking[id] = nil
                    guard let i = self.index(id), self.items[i].state == .downloading else { return }
                    self.items[i].leftSignIn = last.leftSignIn
                    // What was kept belongs to the first site and holds its sign-in.
                    if last.leftSignIn { self.items[i].bytesReceived = 0 }
                    self.transfer(self.items[i], from: last.url, headers: last.headers, resumeData: last.leftSignIn ? nil : resumeData)
                    return self.save()
                } catch {
                    guard !Task.isCancelled else { return }
                    guard attempt == 3 else { try? await Task.sleep(for: .seconds(2)); continue }
                    guard let self else { return }
                    self.looking[id] = nil
                    if let resumeData { try? resumeData.write(to: Self.resumeURL(id), options: .atomic) }
                    self.fail(id, error.plainWords)
                }
            }
        }
        looking[id] = (look, resumeData, mobile)
    }

    private func transfer(_ item: DownloadItem, from url: URL, headers: [String: String], resumeData: Data?) {
        let task: URLSessionDownloadTask
        let mobile = mayUseMobile(item), session: URLSession = mobile ? session : wifiSession
        if let resumeData {
            task = session.downloadTask(withResumeData: resumeData)
            goingOn.insert(item.id)
        } else {
            goingOn.remove(item.id)
            var req = URLRequest(url: url)
            for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
            task = session.downloadTask(with: req)
        }
        // The delegate runs off the main actor; it reads the id and target extension from here.
        task.taskDescription = "\(item.id)|\((item.fileName as NSString).pathExtension)"
        tasks[item.id] = Running(task: task, number: DownloadRules.number(task.taskIdentifier, isWifi: !mobile), mobile: mobile)
        task.resume()
    }

    private func mayUseMobile(_ item: DownloadItem) -> Bool { !wifiOnly && item.onlyWifi != true }

    /// Whether the running transfer, or the search for its address, may use mobile data; nil when none runs.
    func usesMobile(_ id: String) -> Bool? { tasks[id]?.mobile ?? looking[id]?.mobile }

    /// Takes the running transfers to the session that fits the setting now.
    private func moveTransfers() {
        for item in items where item.state == .downloading && usesMobile(item.id).map({ $0 != mayUseMobile(item) }) == true {
            pause(item.id)
            resume(item.id)
        }
    }

    // MARK: Controls

    func pause(_ id: String) {
        guard let i = index(id), items[i].state == .downloading else { return }
        items[i].state = .paused
        save()
        if let look = looking.removeValue(forKey: id) {
            look.task.cancel()
            if let data = look.resumeData { try? data.write(to: Self.resumeURL(id), options: .atomic) }
            return
        }
        guard let task = tasks.removeValue(forKey: id)?.task else { return }
        pausing[id] = false
        task.cancel { data in
            if let data { try? data.write(to: Self.resumeURL(id), options: .atomic) }
            Task { @MainActor in DownloadStore.shared.paused(id) }
        }
    }

    private func paused(_ id: String) {
        let goesOn = pausing.removeValue(forKey: id) == true
        if index(id) == nil { try? FileManager.default.removeItem(at: Self.resumeURL(id)) } else if goesOn { resume(id) }
    }

    /// Whether the part that arrived was kept, so `resume` doesn't start from zero.
    func canGoOn(_ id: String) -> Bool { FileManager.default.fileExists(atPath: Self.resumeURL(id).path) }

    /// Continues a paused download, or retries a failed one.
    func resume(_ id: String) {
        guard let i = index(id), items[i].state == .paused || items[i].state == .failed else { return }
        guard pausing[id] == nil else { pausing[id] = true; return }
        let resumeURL = Self.resumeURL(id)
        let data = try? Data(contentsOf: resumeURL)
        try? FileManager.default.removeItem(at: resumeURL)
        if data == nil { items[i].bytesReceived = 0 }
        items[i].state = .downloading
        items[i].error = nil
        start(items[i], resumeData: data)
        save()
    }

    func delete(_ id: String) {
        looking.removeValue(forKey: id)?.task.cancel()
        goingOn.remove(id)
        tasks.removeValue(forKey: id)?.task.cancel()
        guard let i = index(id) else { return }
        let item = items.remove(at: i)
        if !item.fileName.isEmpty {
            try? FileManager.default.removeItem(at: Self.directory.appendingPathComponent(item.fileName))
        }
        for file in Array((item.subtitleFiles ?? [:]).values) + [item.posterFile].compactMap({ $0 }) {
            try? FileManager.default.removeItem(at: Self.directory.appendingPathComponent(file))
        }
        try? FileManager.default.removeItem(at: Self.resumeURL(id))
        save()
    }

    func deleteAll() {
        plan = []
        stopPreparing()
        for id in items.map(\.id) { delete(id) }
    }

    // MARK: Playback

    /// A request for the local file, with progress tracked like any other playback.
    func playbackRequest(for item: DownloadItem) throws -> PlaybackRequest {
        guard let url = fileURL(for: item) else { throw DownloadError.fileMissing }
        var req = PlaybackRequest(url: url, title: item.media.name)
        req.subtitle = item.media.isEpisode ? item.displayTitle : item.year
        req.artwork = (item.media.background ?? item.media.poster).flatMap(URL.init(string:))
        req.media = item.media
        if OfflineMode.shared.isOn { req.artwork = poster(for: item) }
        // Saved ones first; the rest only while they can be fetched.
        let files = item.subtitleFiles ?? [:]
        req.externalSubtitles = item.subtitles.compactMap { track in
            guard let name = files[track.url] else { return nil }
            var local = track
            local.url = Self.directory.appendingPathComponent(name).absoluteString
            return local
        }
        if !OfflineMode.shared.isOn { req.externalSubtitles += item.subtitles.filter { files[$0.url] == nil } }
        if AppSettings.shared.resumePlayback {
            req.resumeAt = LibraryStore.shared.resumePoint(metaId: item.media.metaId, videoId: item.media.videoId)?.position
        }
        if item.media.isEpisode {
            let id = item.id
            if SkipFiller.isOn, !OfflineMode.shared.isOn {
                Task { if let list = await AddonStore.shared.meta(type: item.media.type, id: item.media.metaId) { await AnimeFiller.learn(list) } }
            }
            req.nextEpisode = { try await DownloadStore.shared.nextRequest(after: id) }
        }
        return req
    }

    /// The episode that follows, from this device or else streamed. nil when there is none. A child who watches a show somebody
    /// else saved goes on with those files, as the show's own page would; without a connection only what is on their own list
    /// follows their own.
    func nextRequest(after id: String) async throws -> PlaybackRequest? {
        guard let current = items.first(where: { $0.id == id }) else { throw NextEpisodeProblem.notFound }
        let me = ask.person()
        let here = (ask.canFetch() || !current.isShown(to: me.id, isKid: me.isKid) ? items : shown).filter { fileURL(for: $0) != nil }
        if let next = DownloadRules.following(current, in: here) { return try playbackRequest(for: next) }
        let list = await AddonStore.shared.meta(type: current.media.type, id: current.media.metaId)
        switch DownloadRules.next(after: current, in: here, list: list, isOnline: !OfflineMode.shared.isOn) {
        case .saved(let item): return try playbackRequest(for: item)
        case .last: return nil
        case .problem(let problem): throw problem
        case .stream(let show, let episode):
            guard let found = try await PlaybackBuilder.request(meta: show, episode: episode, previous: nil) else { throw NextEpisodeProblem.notFound }
            return found
        }
    }

    // MARK: Session events (called by the delegate on the main actor)

    /// While its address is still looked for, any transfer that speaks up is an old one.
    private func isCurrent(_ id: String, _ task: Int) -> Bool { looking[id] == nil && DownloadRules.isCurrent(task: task, running: tasks[id]?.number) }

    fileprivate func progress(_ id: String, task: Int, written: Int64, expected: Int64) {
        guard let i = index(id), items[i].state == .downloading, isCurrent(id, task) else { return }
        let firstSize = expected > 0 && items[i].bytesTotal != expected
        items[i].bytesReceived = written
        if expected > 0 { items[i].bytesTotal = expected }
        if firstSize {
            let free = freeSpace
            let room = DownloadRules.room(free: free, reserve: Self.reserve, items: items, except: id)
            if free > 0, expected - written > room {
                tasks.removeValue(forKey: id)?.task.cancel()
                fail(id, DownloadError.noSpace(needed: expected, free: room).localizedDescription)
                return
            }
        }
        if Date().timeIntervalSince(lastSave) > 5 { save() }
    }

    func finished(_ id: String, task: Int, fileName: String, size: Int64) {
        // The file is whole, so a newer transfer of it has nothing left to do.
        let isRunning = isCurrent(id, task)
        if let running = tasks.removeValue(forKey: id), !isRunning { running.task.cancel() }
        looking.removeValue(forKey: id)?.task.cancel()
        guard let i = index(id) else {
            // Deleted while the last bytes were landing.
            try? FileManager.default.removeItem(at: Self.directory.appendingPathComponent(fileName))
            return
        }
        items[i].fileName = fileName
        items[i].bytesReceived = size
        items[i].bytesTotal = size
        items[i].state = .completed
        items[i].error = nil
        items[i].completedAt = Date()
        try? FileManager.default.removeItem(at: Self.resumeURL(id))
        save()
    }

    /// `task`: the transfer that failed, when one did. One that was replaced meanwhile says nothing about the new one.
    func fail(_ id: String, task: Int? = nil, _ message: String) {
        if let task, !isCurrent(id, task) { return }
        tasks[id] = nil
        guard let i = index(id), items[i].state != .completed else { return }
        items[i].state = .failed
        items[i].error = message
        save()
    }

    /// The site no longer knows the link. A part that went on by an old address starts over from the first one, once.
    fileprivate func refused(_ id: String, task: Int, _ message: String) {
        guard isCurrent(id, task), goingOn.remove(id) != nil, let i = index(id), items[i].state == .downloading, HeaderRules.holdsPrivate(items[i].headers) else {
            return fail(id, task: task, message)
        }
        tasks[id] = nil
        items[i].bytesReceived = 0
        start(items[i], resumeData: nil)
        save()
    }

    /// The transfer stopped with an error (not one of our own pauses or deletes).
    fileprivate func stopped(_ id: String, task: Int, message: String, resumeData: Data?) {
        guard let i = index(id), items[i].state == .downloading, isCurrent(id, task) else { return }
        if let resumeData { try? resumeData.write(to: Self.resumeURL(id), options: .atomic) }
        fail(id, message)
    }

    fileprivate func backgroundEventsFinished(_ session: String) {
        save()
        backgroundCompletion.removeValue(forKey: session)?()
    }

    // MARK: Relaunch

    /// Re-attaches to transfers the system kept running while Harbor wasn't.
    private func adopt(_ mobile: [URLSessionTask], wifi: [URLSessionTask]) {
        // Which of them are wanted isn't known until the list can be read.
        guard !Storage.isClosed(Self.manifestName) else { return }
        for (found, isMobile) in [(mobile, true), (wifi, false)] { for case let task as URLSessionDownloadTask in found {
            guard let id = task.taskDescription?.split(separator: "|").first.map(String.init),
                  let i = index(id), items[i].state == .downloading, task.state == .running || task.state == .suspended else {
                if task.state == .running || task.state == .suspended { task.cancel() }
                continue
            }
            // One an older Pier began for Wi-Fi only is in the first session, with the rule in its request.
            let mobile = isMobile && task.originalRequest?.allowsCellularAccess != false
            tasks[id] = Running(task: task, number: DownloadRules.number(task.taskIdentifier, isWifi: !isMobile), mobile: mobile)
            if task.state == .suspended { task.resume() }
        } }
        // Those an older Pier left on mobile data after the switch.
        moveTransfers()
        // Anything still marked as downloading with no transfer behind it was lost (force-quit, reboot).
        // Give pending delegate callbacks a moment to land first.
        Task {
            try? await Task.sleep(for: .seconds(4))
            for item in items where item.state == .downloading && tasks[item.id] == nil && looking[item.id] == nil {
                let resumable = FileManager.default.fileExists(atPath: Self.resumeURL(item.id).path)
                guard let i = index(item.id) else { continue }
                items[i].state = resumable ? .paused : .failed
                items[i].error = resumable ? nil : "The download was interrupted. Tap to try again."
            }
            save()
        }
    }

    // MARK: Helpers

    private func index(_ id: String) -> Int? { items.firstIndex { $0.id == id } }

    nonisolated private static func resumeURL(_ id: String) -> URL {
        directory.appendingPathComponent("\(id).resume")
    }

    private func save() {
        lastSave = Date()
        Storage.save(items, to: Self.manifestName)
    }
}

// MARK: - Session delegate

/// Runs on the session's own queue. Moves finished files into place (which has to happen before
/// the callback returns) and forwards everything else to the store.
private final class DownloadSessionDelegate: NSObject, URLSessionDownloadDelegate {
    private let lock = NSLock()
    private var lastProgress: [Int: Date] = [:]
    /// Tasks whose outcome was already reported from `didFinishDownloadingTo`.
    private var settled: Set<Int> = []
    private let isWifi: Bool

    init(isWifi: Bool) { self.isWifi = isWifi }

    private func number(_ task: URLSessionTask) -> Int { DownloadRules.number(task.taskIdentifier, isWifi: isWifi) }

    private func parts(_ task: URLSessionTask) -> (id: String, ext: String)? {
        guard let p = task.taskDescription?.split(separator: "|", omittingEmptySubsequences: false), let id = p.first else { return nil }
        return (String(id), p.count > 1 ? String(p[1]) : "mkv")
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard let (id, _) = parts(downloadTask) else { return }
        let now = Date()
        lock.lock()
        let last = lastProgress[downloadTask.taskIdentifier]
        let due = last == nil || now.timeIntervalSince(last!) >= 0.5
        if due { lastProgress[downloadTask.taskIdentifier] = now }
        lock.unlock()
        guard due else { return }
        let task = number(downloadTask)
        Task { @MainActor in
            DownloadStore.shared.progress(id, task: task, written: totalBytesWritten, expected: totalBytesExpectedToWrite)
        }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didResumeAtOffset fileOffset: Int64,
                    expectedTotalBytes: Int64) {
        guard let (id, _) = parts(downloadTask) else { return }
        let task = number(downloadTask)
        Task { @MainActor in DownloadStore.shared.progress(id, task: task, written: fileOffset, expected: expectedTotalBytes) }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard let (id, fallbackExt) = parts(downloadTask) else { return }
        let task = number(downloadTask)
        lock.lock(); settled.insert(task); lock.unlock()

        let response = downloadTask.response as? HTTPURLResponse
        if let code = response?.statusCode, !(200..<300).contains(code) {
            let message = code == 401 || code == 403 || code == 404 || code == 410
                ? "The link expired or was refused (\(code)). Pick the stream again to download it."
                : HTTPError.status(code).localizedDescription
            let isRefused = [401, 403, 404, 410].contains(code)
            Task { @MainActor in
                if isRefused { DownloadStore.shared.refused(id, task: task, message) } else { DownloadStore.shared.fail(id, task: task, message) }
            }
            return
        }
        if let first = downloadTask.originalRequest, let from = first.url, let last = downloadTask.currentRequest?.url,
           HeaderRules.holdsPrivate(first.allHTTPHeaderFields ?? [:]), !HeaderRules.keepsHeaders(from: from, to: last) {
            NSLog("[downloads] the site led to another one after the start; the headers went along")
        }
        let mime = response?.mimeType?.lowercased() ?? ""
        if mime.hasPrefix("text/") || mime.contains("mpegurl") || mime.contains("dash+xml") || mime == "application/json" {
            Task { @MainActor in DownloadStore.shared.fail(id, task: task, DownloadError.streamingOnly.localizedDescription) }
            return
        }

        let ext = DownloadStore.videoExtension(response?.suggestedFilename) ?? fallbackExt
        let fileName = "\(id).\(ext)"
        let target = DownloadStore.directory.appendingPathComponent(fileName)
        do {
            try? FileManager.default.removeItem(at: target)
            try FileManager.default.moveItem(at: location, to: target)
            let size = Int64((try? target.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
            Task { @MainActor in DownloadStore.shared.finished(id, task: task, fileName: fileName, size: size) }
        } catch {
            let message = "The file couldn't be saved: \(error.plainWords)"
            Task { @MainActor in DownloadStore.shared.fail(id, task: task, message) }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        lock.lock()
        lastProgress[task.taskIdentifier] = nil
        let wasSettled = settled.remove(number(task)) != nil
        lock.unlock()
        guard !wasSettled, let error, let (id, _) = parts(task) else { return }
        let ns = error as NSError
        let resumeData = ns.userInfo[NSURLSessionDownloadTaskResumeData] as? Data
        // Our own pause / delete: the store already moved the item out of `.downloading`,
        // so `stopped` ignores it. A system cancel (force-quit) still lands here with resume data.
        let message = ns.code == NSURLErrorCancelled ? "The download was interrupted. Tap to continue." : error.plainWords
        let which = number(task)
        Task { @MainActor in DownloadStore.shared.stopped(id, task: which, message: message, resumeData: resumeData) }
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        let name = session.configuration.identifier ?? ""
        Task { @MainActor in DownloadStore.shared.backgroundEventsFinished(name) }
    }
}
