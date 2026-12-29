import BackgroundTasks
import Foundation
import Observation

/// A show whose new episodes are saved as they come out.
struct AutoDownloadShow: Codable, Identifiable, Hashable {
    struct Attempt: Codable, Hashable { var count: Int; var at: Date }

    var meta: MetaItem
    /// Episodes from this day on; the ones before it were never asked for.
    var since: Date
    var resolution: Int
    /// Episodes that were started, by `key`. One deleted later isn't fetched again.
    var taken: Set<String> = []
    var attempts: [String: Attempt] = [:]
    var id: String { meta.id }

    /// The same for every add-on that lists the show.
    static func key(_ video: Video) -> String {
        guard let episode = video.episode else { return video.id }
        return "S\(video.season ?? 1)E\(episode)"
    }

    /// Hours until an episode that couldn't be had is asked for again; after the last one it is left alone.
    static let waits: [Double] = [1, 3, 6, 12, 24, 24, 48]
    static let atOnce = 5

    /// The episodes to fetch now, oldest first. `download` is the one there is of it already.
    func due(_ episodes: [(video: Video, airs: Date)], now: Date = Date(), calendar: Calendar = .current,
             download: (Video) -> DownloadItem?) -> [Video] {
        let from = calendar.startOfDay(for: since)
        var seen = Set<String>()
        let wanted = episodes.filter { e in
            let key = Self.key(e.video)
            guard e.video.season != 0, e.airs >= from, e.airs <= now, !seen.contains(key) else { return false }
            if let there = download(e.video) {
                // One that was started by hand is that person's to try again.
                guard there.state == .failed, there.onlyWifi == true else { return false }
            } else if taken.contains(key) { return false }
            if let last = attempts[key] {
                guard last.count <= Self.waits.count,
                      now.timeIntervalSince(last.at) >= Self.waits[max(last.count, 1) - 1] * 3600 else { return false }
            }
            seen.insert(key)
            return true
        }
        return wanted.sorted { ($0.airs, $0.video.season ?? 1, $0.video.episode ?? 0) < ($1.airs, $1.video.season ?? 1, $1.video.episode ?? 0) }
            .prefix(Self.atOnce).map(\.video)
    }

    mutating func tried(_ video: Video, now: Date = Date()) {
        let key = Self.key(video)
        attempts[key] = Attempt(count: (attempts[key]?.count ?? 0) + 1, at: now)
    }
}

/// Saves new episodes of the chosen shows, on Wi-Fi and with room to spare.
@MainActor
@Observable
final class AutoDownloads {
    private(set) static var shared = AutoDownloads()
    static func useActiveProfile() { shared = AutoDownloads() }
    /// Also listed under BGTaskSchedulerPermittedIdentifiers.
    nonisolated static let taskId = "io.github.dynnx.harbor.new-episodes"

    private struct Saved: Codable { var shows: [AutoDownloadShow] = []; var checkedAt: Date? }
    @ObservationIgnored private let space = ProfileSpace.current
    private var saved: Saved
    private(set) var isChecking = false
    /// Why nothing more was fetched the last time, in plain words.
    private(set) var problem: String?

    /// An episode was asked for in this round and no add-on answered.
    @ObservationIgnored private var unheard = false

    private static let file = "auto-downloads.json"
    private static let every: TimeInterval = 3 * 3600
    /// Left free on the device by downloads nobody started by hand.
    static let spare: Int64 = 3 << 30

    private init() { saved = Storage.restore(Saved.self, from: ProfileSpace.current.file(Self.file)) ?? Saved() }

    var shows: [AutoDownloadShow] { saved.shows }
    func isOn(_ meta: MetaItem) -> Bool { saved.shows.contains { $0.id == meta.id } }
    func resolution(_ meta: MetaItem) -> Resolution { saved.shows.first { $0.id == meta.id }.flatMap { Resolution(rawValue: $0.resolution) } ?? .p1080 }

    func turnOn(_ meta: MetaItem, resolution: Resolution) {
        guard !isOn(meta) else { return }
        var bare = meta
        bare.videos = nil
        saved.shows.append(AutoDownloadShow(meta: bare, since: Date(), resolution: resolution.rawValue))
        save()
        scheduleBackground()
        Task { await check() }
    }

    func turnOff(_ id: String) {
        saved.shows.removeAll { $0.id == id }
        if saved.shows.isEmpty { problem = nil }
        save()
    }

    func set(_ resolution: Resolution, for id: String) { change(id) { $0.resolution = resolution.rawValue } }

    func checkIfStale() async {
        if let at = saved.checkedAt, Date().timeIntervalSince(at) < Self.every { return }
        await check()
    }

    /// Asks for each show's episodes and starts what came out. Nothing is asked for on mobile data.
    func check() async {
        guard !isChecking, !saved.shows.isEmpty, OfflineMode.shared.allowsFetching, !DownloadStore.shared.onExpensiveNetwork else { return }
        isChecking = true
        defer { isChecking = false }
        var answered = false
        unheard = false
        problem = nil
        for show in saved.shows {
            guard !Task.isCancelled, isCurrent else { return }
            guard let meta = await AddonStore.shared.meta(type: show.meta.type, id: show.id, forceRefresh: true) else { continue }
            answered = true
            let episodes = (meta.videos ?? []).compactMap { v in meta.airs(v).map { (video: v, airs: $0) } }
            // Turned off, or changed, while the add-on was answering.
            guard isCurrent, let now = saved.shows.first(where: { $0.id == show.id }) else { continue }
            for video in now.due(episodes, download: { DownloadStore.shared.known(toAutomatic: $0.id, of: show.id) }) {
                guard !Task.isCancelled, isCurrent, isOn(show.meta) else { break }
                guard await fetch(video, of: meta, near: Resolution(rawValue: now.resolution) ?? .p1080) else { return }
            }
        }
        guard answered, isCurrent else { return }   // offline: try again soon
        // Nobody answered about an episode: the next round comes in a quarter of an hour, not in three hours.
        saved.checkedAt = unheard ? Date().addingTimeInterval(15 * 60 - Self.every) : Date()
        save()
    }

    /// False when the round has to stop: no room, or no Wi-Fi any more.
    private func fetch(_ video: Video, of meta: MetaItem, near: Resolution) async -> Bool {
        let store = DownloadStore.shared, key = AutoDownloadShow.key(video)
        // Somebody else has it already: a child gets the same file.
        guard !store.shareSaved(metaId: meta.id, videoId: video.id) else {
            change(meta.id) { $0.taken.insert(key) }
            return true
        }
        guard store.room(sparing: Self.spare) > 0 else {
            problem = "New episodes wait until there is more free space on this device."
            return false
        }
        // Asked for by hand meanwhile.
        guard !store.preparing.contains(video.id) else { return true }
        // What has arrived of one that stopped is kept: it goes on from there.
        if let old = store.item(metaId: meta.id, videoId: video.id), old.state == .failed, store.canGoOn(old.id) {
            guard max(old.bytesTotal - old.bytesReceived, 0) <= store.room(sparing: Self.spare) else {
                problem = "New episodes wait until there is more free space on this device."
                return false
            }
            change(meta.id) { $0.tried(video); $0.taken.insert(key) }
            store.resume(old.id)
            return true
        }
        let ranked = await PlaybackBuilder.loadRanked(meta: meta, video: video)
        guard OfflineMode.shared.allowsFetching, !store.onExpensiveNetwork, isCurrent, isOn(meta) else { return false }
        guard let pick = DownloadChoice.pick(from: ranked.inVoice, near: near, minutes: DownloadChoice.minutes(meta, video)) else {
            guard DownloadTries.counts(asked: ranked.asked, failed: ranked.failed, isCancelled: Task.isCancelled) else {
                unheard = true
                return !Task.isCancelled
            }
            change(meta.id) { $0.tried(video) }
            return true
        }
        if let size = pick.parsed.size, size > store.room(sparing: Self.spare) {
            // Not the episode's fault, so it doesn't count as a try.
            problem = "New episodes wait until there is more free space on this device."
            return false
        }
        do {
            try await store.enqueue(meta: meta, video: video, stream: pick.stream, quality: pick.headline, sizeHint: pick.parsed.size, onlyWifi: true)
            change(meta.id) { $0.tried(video); $0.taken.insert(key) }
        } catch DownloadError.alreadyThere {
            change(meta.id) { $0.tried(video); $0.taken.insert(key) }
        } catch {
            guard !Task.isCancelled else { return false }
            change(meta.id) { $0.tried(video) }   // the next try comes after its wait
        }
        return true
    }

    /// False once another profile is in use: its add-ons would answer for this one's shows.
    private var isCurrent: Bool { self === Self.shared }

    private func change(_ id: String, _ edit: (inout AutoDownloadShow) -> Void) {
        guard let i = saved.shows.firstIndex(where: { $0.id == id }) else { return }
        edit(&saved.shows[i])
        save()
    }
    private func save() { Storage.save(saved, to: space.file(Self.file)) }

    // MARK: Background

    /// iOS picks the moment; a few hours is the soonest it may be.
    func scheduleBackground() {
        guard !saved.shows.isEmpty else { return }
        let request = BGAppRefreshTaskRequest(identifier: Self.taskId)
        request.earliestBeginDate = Date().addingTimeInterval(Self.every)
        try? BGTaskScheduler.shared.submit(request)
    }
}
