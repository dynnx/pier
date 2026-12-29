import Foundation
import Observation
import UIKit

/// Playback position for one title (for series: the episode being watched or up next).
struct WatchProgress: Codable, Hashable {
    var videoId: String
    var position: Double
    var duration: Double
    var season: Int?
    var episode: Int?
    var episodeTitle: String?
    var updatedAt: Date
    /// True when this is the next unwatched episode queued after finishing the previous one.
    var upNext: Bool = false

    var fraction: Double { duration > 0 ? min(max(position / duration, 0), 1) : 0 }
    var remaining: Double { max(duration - position, 0) }
    var episodeTag: String? {
        guard let season, let episode else { return nil }
        return "S\(season) · E\(episode)"
    }
}

/// Everything Harbor remembers about one title.
struct LibraryEntry: Codable, Hashable, Identifiable {
    var id: String              // meta id
    var type: String
    var name: String
    var poster: String?
    var background: String?
    var inWatchlist: Bool = false { didSet { if inWatchlist { accountTookOffAt = nil }; isTheirs = nil } }
    /// On the watchlist only because a Stremio account has it that somebody else on this device uses too. Anything this person does
    /// with it, here or on another device, makes it their own (BUG 778). Not set: own, or not known.
    var isTheirs: Bool?
    var addedAt: Date = Date()
    /// When it was put on the watchlist once more while it was still on it. Its place in the list stays.
    var addedAgainAt: Date?
    var progress: WatchProgress? { didSet { placeIsTheirs = nil } }
    /// Its place, or that it has none, was last changed in a Stremio account that somebody else on this device uses too. What this
    /// person does with it, here or on another device, counts as their own again (BUG 778).
    var placeIsTheirs: Bool?
    var watched: Set<String> = []          // finished video ids
    /// Set to not watched here, and when. Only what was watched somewhere after that ticks them again.
    var unticked: [String: Date]?
    /// When each of them was watched to its end, as far as that is known; long ago for one that was only marked as watched.
    var finishedAt: [String: Date]?
    var positions: [String: WatchProgress] = [:]   // per-episode resume points
    var lastWatched: Date?
    var hiddenFromContinue: Bool = false { didSet { placeIsTheirs = nil } }
    /// When it was taken off Continue Watching.
    var hiddenAt: Date?
    /// When marking it as watched or not took its place away.
    var tickedAt: Date?
    /// When something of it was last marked as watched by hand on this device. Only "Catch me up" asks: no sync or order goes by it.
    var markedAt: Date?
    /// When Stremio says somebody took it off the watchlist there; long ago if it doesn't say when. Nothing once it is on again.
    var accountTookOffAt: Date?
    var preferredBingeGroup: String?
    var preferredAddonId: String?
    /// The voices an anime was last played in, here.
    var preferredVoice: SourceVoice.Kind?
    var isAnime: Bool = false

    var meta: MetaItem { MetaItem(id: id, type: type, name: name, poster: poster, background: background) }

    mutating func tick(_ video: String) {
        watched.insert(video)
        unticked?[video] = nil
        if unticked?.isEmpty == true { unticked = nil }
    }
    /// Watched to its end, not only marked.
    mutating func finish(_ video: String, at: Date) {
        tick(video)
        finishedAt = (finishedAt ?? [:]).merging([video: at]) { max($0, $1) }
    }
    mutating func untick(_ video: String, at: Date = Date()) {
        watched.remove(video)
        finishedAt?[video] = nil
        unticked = (unticked ?? [:]).merging([video: at]) { $1 }
    }
    /// Whether an account that says this was watched at `at` ticks it. Services write their own time, a little after the fact.
    func takesTick(_ video: String, at: Date?) -> Bool {
        guard let off = unticked?[video] else { return true }
        return (at ?? .distantPast) > off.addingTimeInterval(90)
    }
    var lastAdded: Date { max(addedAt, addedAgainAt ?? .distantPast) }
    /// The place this show went back to after another episode was finished: only what is left, so older than the last thing that was
    /// watched. Whatever another device did after it, before that finish or later, counts instead of it (BUG 980).
    var isBack: Bool { progress.map { $0.updatedAt.addingTimeInterval(0.01) < lastWatched ?? .distantPast } ?? false }
    /// The last thing done with it here: watching it, marking it, or taking it off Continue Watching.
    var lastTouched: Date { max(lastWatched ?? .distantPast, tickedAt ?? .distantPast, hiddenFromContinue ? hiddenAt ?? .distantPast : .distantPast) }
}

/// Watchlist, history and Continue Watching. Local-first; mirrors to a Stremio account when signed in.
@MainActor
@Observable
final class LibraryStore: PlaybackReporting {
    private(set) static var shared = LibraryStore()
    static func useActiveProfile() {
        // A save still under way belongs in the files before they are read.
        LibraryFiles.shared.finish()
        shared.writeFinished()
        shared = LibraryStore()
    }
    @ObservationIgnored let space = ProfileSpace.current
    /// How far through a title has to be before it counts as watched.
    static var finishedRatio: Double { Double(AppSettings.shared.finishedPercent) / 100 }
    /// Whether a place was past the finished mark when it was left there. A lower mark chosen since only hides it: nobody watched
    /// that title to its end (BUG 584).
    static func wasFinished(_ p: WatchProgress) -> Bool {
        guard let before = AppSettings.shared.finishedBefore, p.updatedAt <= before.until else { return p.fraction >= finishedRatio }
        return p.fraction >= max(finishedRatio, Double(before.percent) / 100)
    }

    nonisolated static let file = "library.json"
    private(set) var entries: [String: LibraryEntry] = [:]
    /// When things were ticked. Also holds ticks from other devices for titles that aren't in the library here.
    private(set) var ticks = LibraryTicks()
    @ObservationIgnored private var saveTask: Task<Void, Never>?
    /// The id a title is kept under, for posters that only have its TMDB number.
    var twins: [String: String] = [:]
    /// The id a TMDB poster's title goes by on its own page.
    @ObservationIgnored var ownId: @MainActor (MetaItem) async -> String? = { await TMDB.pageId(for: $0) }

    private init() {
        let file = ProfileSpace.current.file(Self.file)
        entries = Storage.restore([String: LibraryEntry].self, from: file) ?? [:]
        // Gone, and no copy either: what the book knows was taken off by nobody. A new library has nothing in the book.
        Storage.noteGone(file)
        ticks = Storage.restore(LibraryTicks.self, from: ProfileSpace.current.file(LibraryTicks.file)) ?? LibraryTicks()
        twins = Self.knownTwins(space, besides: entries)
        // Linked trackers (Trakt etc.) refresh once the store exists.
        Task { @MainActor in
            TrackerHub.shared.appLaunched()
            await finishPosters()
        }
    }

    /// The title whose place was last noted.
    @ObservationIgnored private var playing: String?

    /// Something changed and isn't in the files yet.
    @ObservationIgnored private var isWaiting = false
    /// Counts the changes, so that a save only answers for those it took along. `underWay`: the last one a save beside the screen has.
    @ObservationIgnored private var change = 0
    @ObservationIgnored private var underWay: Int?
    @ObservationIgnored private var afterwards: (() -> Void)?
    private func scheduleSave() {
        isWaiting = true
        change += 1
        saveTask?.cancel()
        saveTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(400))
            guard let self, !Task.isCancelled else { return }
            self.save()
        }
    }
    /// Beside the screen, because a long library takes a while (BUG 800). When Pier isn't in front iOS may stop it any moment, so then at once.
    private func save() {
        guard UIApplication.shared.applicationState == .active else { return flush() }
        saveTask?.cancel()
        guard underWay != change else { return }
        let change = change
        underWay = change
        writeFinished()
        let found = foundNext
        LibraryFiles.shared.save(entries, ticks, in: space) { [weak self] in self?.saved($0, change, found) }
    }
    /// At once: for leaving Pier, another profile, and what may not come back.
    func flush() {
        saveTask?.cancel()
        change += 1
        writeFinished()
        saved(LibraryFiles.shared.saveNow(entries, ticks, in: space), change, foundNext)
    }
    private func saved(_ kept: LibraryFiles.Kept, _ change: Int, _ found: Set<String>) {
        if kept.library { writeFound(found) }
        if underWay == change { underWay = nil }
        // Changed again meanwhile: the save that has that one tells.
        guard change == self.change else { return }
        if let playing { UnsavedPlace.note(playing, kept: kept.library) { [weak self] in self?.saveAgain() ?? true } }
        settle(kept)
    }
    private func settle(_ kept: LibraryFiles.Kept) {
        isWaiting = !(kept.library && kept.ticks)
        guard !isWaiting, let then = afterwards else { return }
        afterwards = nil
        then()
    }
    /// Writes what is still waiting. False when it couldn't be written.
    func flushWaiting() -> Bool {
        if isWaiting { flush() }
        return !isWaiting
    }
    /// Runs `then` once everything is in the files: right away when it is, or when Pier isn't in front. While they can't be written it
    /// waits for the next save that works. Only the last one asked for runs.
    func onceSaved(_ then: @escaping () -> Void) {
        guard isWaiting else { return then() }
        afterwards = then
        save()
    }
    private func saveAgain() -> Bool {
        // It takes the place of one that still waits.
        underWay = nil
        let kept = LibraryFiles.shared.saveNow(entries, ticks, in: space)
        settle(kept)
        return kept.library
    }

    // MARK: Queries

    func entry(_ id: String) -> LibraryEntry? { entries[id] }
    /// What the marks on a poster show, in words for VoiceOver.
    func spokenState(_ id: String) -> String {
        guard let e = entries[id] else { return "" }
        var parts: [String] = []
        if e.inWatchlist { parts.append("In your watchlist") }
        if let p = e.progress, !p.upNext, p.fraction > 0.01 { parts.append("\(Int(p.fraction * 100)) percent watched") }
        return parts.joined(separator: ", ")
    }
    func isInWatchlist(_ id: String) -> Bool { entries[id]?.inWatchlist ?? false }
    func isWatched(metaId: String, videoId: String) -> Bool { entries[metaId]?.watched.contains(videoId) == true || ticks.isOn(videoId) }
    func resumePoint(metaId: String, videoId: String) -> WatchProgress? {
        guard let e = entries[metaId] else { return nil }
        if let p = e.positions[videoId], p.fraction < Self.finishedRatio, p.position > 15 { return p }
        return nil
    }
    func fraction(metaId: String, videoId: String) -> Double {
        guard let e = entries[metaId] else { return 0 }
        if isWatched(metaId: metaId, videoId: videoId) { return 1 }
        return e.positions[videoId]?.fraction ?? 0
    }

    var watchlist: [LibraryEntry] {
        entries.values.filter(\.inWatchlist).sorted { $0.addedAt > $1.addedAt }
    }
    var history: [LibraryEntry] {
        entries.values.filter { $0.lastWatched != nil }.sorted { ($0.lastWatched ?? .distantPast) > ($1.lastWatched ?? .distantPast) }
    }
    /// In-progress titles and queued next episodes, most recent first.
    var continueWatching: [LibraryEntry] { places.compactMap(pastFiller) }
    /// The same as it is noted, for other devices.
    var places: [LibraryEntry] {
        entries.values.filter { e in
            guard !e.hiddenFromContinue, let p = e.progress else { return false }
            if p.upNext { return true }
            return p.position > 30 && p.fraction < Self.finishedRatio
        }
        .sorted { ($0.progress?.updatedAt ?? .distantPast) > ($1.progress?.updatedAt ?? .distantPast) }
    }
    private(set) var listsRead = 0
    @ObservationIgnored private var listsAsked: Set<String> = []
    /// Filler that was noted as up next, by an older Pier or before filler was skipped, gives way to the episode Play goes on with.
    /// nil when only filler is left. Only for showing: what is noted stays.
    private func pastFiller(_ e: LibraryEntry) -> LibraryEntry? {
        guard AppSettings.shared.skipFiller, let p = e.progress, p.upNext, SkipFiller.skips(p.videoId) else { return e }
        _ = listsRead
        guard let meta = AddonStore.shared.cachedMeta(type: e.type, id: e.id) else {
            // Until the list is there the number says it, for the ids that end in one.
            if listsAsked.insert(e.id).inserted {
                Task { if await AddonStore.shared.meta(type: e.type, id: e.id) == nil { listsAsked.remove(e.id) } else { listsRead += 1 } }
            }
            guard let number = p.episode, p.videoId.hasSuffix(":\(number)") else { return e }
            let show = p.videoId.dropLast(String(number).count)
            let next = SkipFiller.number(from: number, last: nil) { SkipFiller.skips("\(show)\($0)") }
            var shown = e
            shown.progress = WatchProgress(videoId: "\(show)\(next)", position: 0, duration: 0, season: p.season, episode: next, updatedAt: p.updatedAt, upNext: true)
            return shown
        }
        guard meta.orderedEpisodes.contains(where: { $0.id == p.videoId }) else { return e }
        var next = meta.video(after: p.videoId)
        while let seen = next, e.watched.contains(seen.id) { next = meta.video(after: seen.id) }
        guard let next else { return nil }
        var shown = e
        shown.progress = WatchProgress(videoId: next.id, position: 0, duration: 0, season: next.season, episode: next.episode, episodeTitle: next.title, updatedAt: p.updatedAt, upNext: true)
        return shown
    }
    /// Series the user follows (watchlist or started), for the calendar.
    var followedSeries: [LibraryEntry] {
        entries.values.filter { ($0.type == "series" || $0.type == "anime") && ($0.inWatchlist || $0.lastWatched != nil) }
            .sorted { ($0.lastWatched ?? $0.addedAt) > ($1.lastWatched ?? $1.addedAt) }
    }

    // MARK: Mutations

    /// A new title starts with what other devices ticked of it.
    func newEntry(_ id: String, type: String, name: String) -> LibraryEntry {
        var e = LibraryEntry(id: id, type: type, name: name)
        e.watched = ticks.videos(of: id)
        return e
    }

    /// Ticked or unticked here, by hand or by watching.
    func noteTicks(_ videos: some Sequence<String>, on: Bool) {
        ticks.note(videos, on: on, now: Date().timeIntervalSince1970 * 1000)
        if space == .current { CloudSync.shared.changedLibrary() }
    }

    func takesTick(_ video: String, watchedAt: Date?, isLater: Bool, isShared: Bool) -> Bool {
        ticks.takes(video, watchedAt: watchedAt, isLater: isLater, isShared: isShared)
    }
    /// Ticked in an account that somebody else on this device uses too.
    func ticksCame(_ videos: [String]) { ticks.came(videos) }

    /// What other devices ticked and unticked. Linked accounts hear about it from the device it was done on.
    func adoptTicks(_ shelf: WatchedTicks.Shelf) {
        let (on, off) = ticks.take(shelf)
        for (title, video) in on { entries[title]?.tick(video); if entries[title]?.progress?.videoId == video { stepOn(title) } }
        if !off.isEmpty {
            for (id, entry) in entries {
                let gone = entry.watched.filter { LibraryTicks.isOff($0, off) }
                if !gone.isEmpty { entries[id]?.watched.subtract(gone); for video in gone { entries[id]?.finishedAt?[video] = nil } }
            }
        }
        scheduleSave()
    }

    private func upsert(_ meta: MetaItem, _ change: (inout LibraryEntry) -> Void) {
        var e = entries[meta.id] ?? newEntry(meta.id, type: meta.type, name: meta.name)
        if !meta.name.isEmpty { e.name = meta.name }
        if let p = meta.poster { e.poster = p }
        if let b = meta.background { e.background = b }
        change(&e)
        entries[meta.id] = e
        scheduleSave()
    }

    func keep(_ e: LibraryEntry?, as id: String) {
        entries[id] = e
        scheduleSave()
    }

    @discardableResult
    func toggleWatchlist(_ meta: MetaItem) -> Bool {
        let meta = held(meta), isKnown = entries[meta.id] != nil
        var nowIn = false
        upsert(meta) { e in
            e.inWatchlist.toggle()
            if e.inWatchlist { e.addedAt = Date() }
            nowIn = e.inWatchlist
        }
        tellAccount(meta, .listed, isKnown: isKnown)
        TrackerHub.shared.watchlistChanged(meta: meta, inWatchlist: nowIn)
        return nowIn
    }

    /// Also for one that is on it already: then it was chosen now, and taking it off elsewhere before this no longer counts.
    func addToWatchlist(_ poster: MetaItem) {
        let meta = held(poster)
        guard isInWatchlist(meta.id) else { toggleWatchlist(poster); return }
        upsert(meta) { $0.addedAgainAt = Date(); $0.isTheirs = nil }
        tellAccount(meta, .listed, isKnown: true)
        TrackerHub.shared.watchlistChanged(meta: meta, inWatchlist: true)
    }

    /// Takes back one `addToWatchlist`. `before`: the title as it was then. What was on the list already stays there.
    func undoAdding(_ poster: MetaItem, before: LibraryEntry?) {
        let id = held(poster).id
        guard isInWatchlist(id) else { return }
        if let before, before.inWatchlist {
            if before.id == id { entries[id]?.addedAgainAt = before.addedAgainAt; entries[id]?.isTheirs = before.isTheirs }
        } else {
            toggleWatchlist(poster)
            if let before, before.id == id { entries[id]?.addedAt = before.addedAt }
        }
        scheduleSave()
    }

    // MARK: From a linked device

    /// `at`: when it was put on or taken off.
    func adoptWatchlist(_ meta: MetaItem, _ on: Bool, at: Date? = nil) {
        guard isInWatchlist(meta.id) != on else {
            if on, entries[meta.id]?.isTheirs == true { upsert(meta) { $0.isTheirs = nil } }
            return
        }
        upsert(meta) { $0.inWatchlist = on; if on { $0.addedAt = at ?? Date() } }
        let own = held(meta).id
        if on, own != meta.id { return joinSoon(meta, as: own) }
        if !LinkSync.isHealing { StremioAccount.shared.pushLibraryItem(metaId: meta.id, .listed, arrived: true) }
    }

    /// Where a title was left on another device.
    func adoptProgress(_ meta: MetaItem, _ progress: WatchProgress) {
        upsert(meta) { e in
            e.progress = progress
            e.positions[progress.videoId] = progress.upNext ? nil : progress
            e.lastWatched = max(e.lastWatched ?? .distantPast, progress.updatedAt)
            e.hiddenFromContinue = false
        }
        let own = held(meta).id
        if own != meta.id { return joinSoon(meta, as: own) }
        if !LinkSync.isHealing { StremioAccount.shared.pushLibraryItem(metaId: meta.id, arrived: true) }
    }

    /// Finished or taken off Continue Watching on another device.
    func dropProgress(_ id: String, videoId: String, at: Date? = nil) {
        guard var e = entries[id], e.progress?.videoId == videoId else { return }
        e.progress = nil
        e.positions[videoId] = nil
        entries[id] = e
        scheduleSave()
        StremioAccount.shared.pushLibraryItem(metaId: id, .ended([videoId]), at: at, isLate: at != nil, arrived: true)
    }

    func setWatched(_ watched: Bool, meta poster: MetaItem, videoIds: [String]) {
        let meta = held(poster), isKnown = entries[meta.id] != nil
        let videoIds = videoIds.map { $0 == poster.id ? meta.id : $0 }
        // One that was watched before keeps its time, also on another device when the title isn't in the library here yet.
        let times = watched ? finishedTimes(entries[meta.id] ?? newEntry(meta.id, type: meta.type, name: meta.name)) : [:]
        upsert(meta) { e in
            for v in videoIds {
                if watched { e.finish(v, at: times[v] ?? .distantPast) } else { e.untick(v) }
                e.positions[v] = nil
            }
            if let p = e.progress, videoIds.contains(p.videoId) { e.progress = nil; e.tickedAt = Date() }
            e.placeIsTheirs = nil
            if watched { e.lastWatched = e.lastWatched ?? Date(); e.markedAt = Date() }
        }
        noteTicks(videoIds, on: watched)
        if watched, let last = videoIds.last { queueNext(metaId: meta.id, after: last) }
        tellAccount(meta, watched ? .ended(videoIds) : .unmarked(videoIds), isKnown: isKnown)
        TrackerHub.shared.markedWatched(meta: meta, videoIds: videoIds, watched: watched)
    }

    /// When each episode, or the film, was watched to its end, as far as that can be told.
    func finishedTimes(_ e: LibraryEntry) -> [String: Date] {
        var known: [String: Date] = [:], ticked: [Date: [String]] = [:], unknown: [String] = []
        for video in e.watched {
            if let at = e.finishedAt?[video] { known[video] = at }
            else if let at = ticks.tickedAt(video) { ticked[at, default: []].append(video) }
            else { unknown.append(video) }
        }
        // Several in the same second were marked together, not watched.
        for (at, videos) in ticked { if videos.count == 1 { known[videos[0]] = at } else { unknown += videos } }
        // Of the others nobody noted when. One of them was the last thing watched, if nothing else was.
        if let one = unknown.max(), let last = e.lastWatched, !known.values.contains(where: { $0 > last.addingTimeInterval(-86_400) }),
           !e.positions.values.contains(where: { $0.updatedAt >= last }) {
            known[one] = last
        }
        return known
    }

    func hideFromContinue(_ id: String) {
        guard var e = entries[id] else { return }
        e.hiddenFromContinue = true
        e.hiddenAt = Date()
        entries[id] = e
        scheduleSave()
        StremioAccount.shared.pushLibraryItem(metaId: id, .hidden)
    }

    func removeFromHistory(_ id: String) {
        guard var e = entries[id] else { return }
        StremioAccount.shared.pushLibraryItem(metaId: id, .forgotten)
        let videos = e.watched.union(ticks.videos(of: id))
        noteTicks(videos, on: false)
        // Or their next answer brings it back.
        TrackerHub.shared.markedWatched(meta: e.meta, videoIds: videos.sorted(), watched: false)
        for video in e.watched { e.untick(video) }
        e.progress = nil; e.positions = [:]; e.lastWatched = nil; e.tickedAt = Date()
        if e.inWatchlist { entries[id] = e } else { entries[id] = nil }
        scheduleSave()
    }

    func rememberSource(metaId: String, bingeGroup: String?, addonId: String?) {
        guard var e = entries[metaId] else { return }
        e.preferredBingeGroup = bingeGroup; e.preferredAddonId = addonId
        entries[metaId] = e
        scheduleSave()
    }

    /// A source with both says nothing about which of them is heard.
    func rememberVoice(metaId: String, _ voice: SourceVoice) {
        guard var e = entries[metaId], let heard = voice.heard, e.preferredVoice != heard else { return }
        e.preferredVoice = heard
        entries[metaId] = e
        scheduleSave()
    }

    // MARK: Erasing, on this device only

    /// No account and no other device hears of these two, and the next sync brings back what they still have.
    func clearAll() {
        beforeErasing()
        ticks.erase(library: entries.values.flatMap(\.watched))
        entries = [:]
        flush()
    }
    /// The watchlist stays.
    func clearHistory() {
        beforeErasing()
        // Also what was ticked on another device and never watched here, in the library or not (BUG 616).
        ticks.erase(library: entries.values.flatMap(\.watched))
        for (id, entry) in entries {
            var e = entry
            guard e.lastWatched != nil || !e.watched.isEmpty || e.progress != nil || !e.positions.isEmpty else { continue }
            guard e.inWatchlist else { entries[id] = nil; continue }
            e.watched = []; e.finishedAt = nil; e.progress = nil; e.positions = [:]; e.lastWatched = nil
            entries[id] = e
        }
        flush()
    }
    private func beforeErasing() {
        if space == .current { LinkCenter.shared.lookNow() }
        // To the sync this is a loss, not something the person took off.
        Storage.noteLost(space.file(Self.file))
    }
    /// The watchlist and the places came back out of what this phone last had in sync, maybe while offline. The ticks come
    /// with them, so that it is never half a library. `healed`: the loss that was made good.
    func bringTicksBack(healed: Double?) {
        guard ticks.joined, ticks.hidesErased, let healed, healed == Storage.lostAt([space.file(Self.file)]) else { return }
        adoptTicks([:])
    }

    /// The titles the Stremio account says were taken off the watchlist there, and when.
    var takenOffInAccount: [String: Double] {
        entries.values.reduce(into: [:]) {
            if !$1.inWatchlist, let at = $1.accountTookOffAt, at > .distantPast { $0["watchlist|" + $1.id] = at.timeIntervalSince1970 * 1000 }
        }
    }

    /// Imports items pulled from a Stremio account without overwriting newer local state.
    /// `watchedAt`: when each of its episodes and films was watched. Without it everything ticked there is taken, as from a backup.
    /// `isShared`: from a Stremio account that somebody else on this device uses too, so it isn't known who did it.
    func merge(remote: [LibraryEntry], watchedAt: [String: Date]? = nil, takenOff: [String: Date] = [:], ended: [WatchSyncRules.Ended] = [], newer: Set<String> = [],
               isShared: Bool = false) {
        for (id, at) in takenOff {
            guard var e = entries[id], e.inWatchlist else { continue }
            // Put on it after that, here or on another device.
            if at > .distantPast, max(e.lastAdded.timeIntervalSince1970 * 1000, LinkCenter.shared.knownAt("watchlist|" + id)) > at.timeIntervalSince1970 * 1000 { continue }
            e.inWatchlist = false
            // Without its time nobody else hears of it: in an account two people here use, one of them never takes a title off the
            // other's own devices (BUG 778).
            e.accountTookOffAt = isShared ? .distantPast : at
            entries[id] = e
        }
        for end in ended {
            guard var e = entries[end.id] else { continue }
            if end.finished, ticks.takes(end.videoId, watchedAt: end.at, isLater: e.unticked?[end.videoId] != nil, isShared: isShared) {
                if isShared, !e.watched.contains(end.videoId) { ticks.came([end.videoId]) }
                e.finish(end.videoId, at: end.at)
            }
            if let p = e.positions[end.videoId], p.updatedAt <= end.at { e.positions[end.videoId] = nil }
            // What the show went back to here goes with it: the account has no place any more.
            if end.next == nil, e.isBack, let p = e.progress, p.videoId != end.videoId, p.updatedAt <= end.at { e.progress = nil; e.placeIsTheirs = isShared ? true : nil }
            if let p = e.progress, !p.upNext, p.videoId == end.videoId, p.updatedAt <= end.at {
                e.progress = nil; e.placeIsTheirs = isShared ? true : nil
                // Another episode was finished there, and the one after that was watched here before. The show goes on there all the same:
                // with no place here, the other devices hear that it was taken off, and the account loses it too (BUG 947).
                if !end.finished, !isShared, !e.hiddenFromContinue, let next = end.next, e.watched.contains(next) {
                    let (season, episode) = WatchSyncRules.episode(next)
                    e.progress = WatchProgress(videoId: next, position: 0, duration: 0, season: season, episode: episode, updatedAt: end.at, upNext: true)
                    e.lastWatched = max(e.lastWatched ?? .distantPast, end.at)
                }
            }
            entries[end.id] = e
            guard let next = end.next else { continue }
            let (season, episode) = WatchSyncRules.episode(next)
            queueUpNext([(e.meta, WatchProgress(videoId: next, position: 0, duration: 0, season: season, episode: episode, updatedAt: end.at, upNext: true))], isShared: isShared)
        }
        // Where the other one is in a series this person took off, at whichever episode, doesn't come back into their list (BUG 884).
        let gone = isShared ? LinkCenter.shared.seriesTakenOff : [:]
        for r in remote {
            var refused: (video: String, at: Date)?
            // Still under a TMDB number in the account.
            if watchedAt != nil, case let own = held(r.meta).id, own != r.id { join(r.meta, as: own, copy: r, isNewer: newer.contains(r.id)); continue }
            if var local = entries[r.id] {
                if r.inWatchlist {
                    if !local.inWatchlist { local.inWatchlist = true; local.isTheirs = isShared ? true : nil } else if !isShared { local.isTheirs = nil }
                }
                if let rp = r.progress {
                    let key = "watch|\(r.id)|\(rp.videoId)"
                    if watchedAt != nil, LinkCenter.shared.isTakenOff(key, after: rp.updatedAt) {
                        refused = (rp.videoId, Date(timeIntervalSince1970: LinkCenter.shared.knownAt(key) / 1000))
                    } else if let at = gone[r.id], at > rp.updatedAt.timeIntervalSince1970 * 1000, local.progress == nil {
                        // Only not for this person: nothing is told.
                    } else if WatchSyncRules.takes(rp, over: local, isNewer: newer.contains(r.id)) {
                        // This person's own place as the account gives it back: the same, give or take the rounding.
                        let isOwn = local.placeIsTheirs != true && local.progress.map {
                            $0.videoId == rp.videoId && abs($0.position - rp.position) < 1 && abs($0.updatedAt.timeIntervalSince(rp.updatedAt)) < 1
                        } == true
                        local.progress = rp
                        local.hiddenFromContinue = false
                        local.placeIsTheirs = isShared && !isOwn ? true : nil
                        local.positions[rp.videoId] = rp
                        local.lastWatched = max(local.lastWatched ?? .distantPast, rp.updatedAt)
                    }
                }
                // Past the finished mark there: an older place here is where it was before that. This device's own place comes
                // back with the time it has here, give or take the rounding.
                if r.progress == nil, let watchedAt {
                    for video in r.watched {
                        guard let at = watchedAt[video] else { continue }
                        func isOlder(_ p: WatchProgress?) -> Bool { p.map { $0.videoId == video && !$0.upNext && $0.updatedAt.addingTimeInterval(1) < at } ?? false }
                        guard isOlder(local.positions[video]) || isOlder(local.progress) else { continue }
                        if isOlder(local.positions[video]) { local.positions[video] = nil }
                        if isOlder(local.progress) { local.progress = nil; local.placeIsTheirs = isShared ? true : nil }
                        local.lastWatched = max(local.lastWatched ?? .distantPast, at)
                    }
                }
                for video in r.watched where !local.watched.contains(video) {
                    let isOff = local.unticked?[video] != nil
                    if let watchedAt, !local.takesTick(video, at: watchedAt[video]) { continue }
                    guard ticks.takes(video, watchedAt: watchedAt?[video] ?? r.lastWatched, isLater: isOff, isShared: isShared) else { continue }
                    local.tick(video)
                    if isShared { ticks.came([video]) }
                }
                // Taken out of History here since.
                if local.lastWatched == nil, r.lastWatched ?? .distantPast > local.tickedAt ?? .distantPast { local.lastWatched = r.lastWatched }
                if local.poster == nil { local.poster = r.poster }
                entries[r.id] = local
                stepOn(r.id)
            } else {
                var r = r
                if let at = gone[r.id], let place = r.progress, at > place.updatedAt.timeIntervalSince1970 * 1000 { r.progress = nil }
                var new = r
                new.isTheirs = isShared && r.inWatchlist ? true : nil
                new.placeIsTheirs = isShared && r.progress != nil ? true : nil
                new.watched = r.watched.filter { ticks.takes($0, watchedAt: watchedAt?[$0] ?? r.lastWatched, isShared: isShared) }
                if isShared { ticks.came(new.watched) }
                new.watched.formUnion(ticks.videos(of: r.id))
                // Only there because it was watched, which was undone here since: nothing to show.
                if watchedAt != nil, !r.watched.isEmpty, new.watched.isEmpty, !new.inWatchlist, new.progress == nil { continue }
                entries[r.id] = new
            }
            // The account hears that it is gone, unless somebody else here uses it too: then it stays there, only not for this person.
            if let refused { StremioAccount.shared.pushLibraryItem(metaId: r.id, .ended([refused.video]), at: refused.at, isLate: true, arrived: true) }
            // The same in a backup.
            let own = held(r.meta).id
            if own != r.id { join(r.meta, as: own) }
        }
        scheduleSave()
    }

    /// From a backup, which only adds. A title or watched mark that is gone here comes back as if it was put there now, also when
    /// it was taken off since. A title that is here too keeps the newer place, with its own time. Nothing in it takes anything off.
    func restore(_ backup: [LibraryEntry]) {
        // What was done here since was done under the id a title has now.
        let backup = backup.map(underOwn)
        func place(_ e: LibraryEntry, _ video: String) -> String { "watch|\(e.id)|\(video)" }
        let gone = LinkCenter.shared.takenOff(backup.compactMap { e in e.progress.map { place(e, $0.videoId) } })
        let missing = backup.filter { $0.inWatchlist && !isInWatchlist($0.id) }.sorted { $0.addedAt < $1.addedAt }, now = Date()
        let marks = backup.map { e in (id: e.id, videos: e.watched.filter { !isWatched(metaId: e.id, videoId: $0) }) }
        let kept = backup.map { held in
            var e = held
            e.unticked = nil
            if let p = e.progress, let here = entries[e.id], here.inWatchlist || here.lastWatched != nil,
               (gone[place(e, p.videoId)] ?? 0) > p.updatedAt.timeIntervalSince1970 * 1000 || (here.progress == nil && here.lastTouched > p.updatedAt) {
                // Finished, moved on or taken off since.
                e.progress = nil
                e.positions[p.videoId] = nil
            }
            return e
        }
        merge(remote: kept)
        // Where its other episodes were left, if nothing is known of that here (BUG 110).
        for e in kept {
            for (video, p) in e.positions where entries[e.id]?.positions[video] == nil && !isWatched(metaId: e.id, videoId: video) { entries[e.id]?.positions[video] = p }
        }
        // In the order they had.
        for (n, e) in missing.enumerated() { entries[e.id]?.addedAt = now.addingTimeInterval(Double(n + 1 - missing.count) / 1000) }
        for (id, videos) in marks where !videos.isEmpty {
            let dates = backup.first { $0.id == id }?.finishedAt ?? [:]
            for video in videos { if let at = dates[video] { entries[id]?.finish(video, at: at) } else { entries[id]?.tick(video) } }
            noteTicks(videos, on: true)
        }
        // Known before anything looks for what is gone, also when the app is closed now.
        flush()
        LinkCenter.shared.lookNow()
    }

    /// Next episodes a linked account knows about. Anything watched here since, hidden, or already seen stays as it is.
    /// `isShared`: as in `merge`.
    func queueUpNext(_ items: [(meta: MetaItem, next: WatchProgress)], isShared: Bool = false) {
        var changed = false
        for item in items {
            let own = underOwn(LibraryEntry(id: item.meta.id, type: item.meta.type, name: item.meta.name, progress: item.next))
            let meta = held(item.meta), next = own.progress ?? item.next
            var e = entries[meta.id] ?? LibraryEntry(id: meta.id, type: meta.type, name: meta.name, poster: meta.poster, background: meta.background,
                                                     addedAt: next.updatedAt)
            guard Self.takes(next, over: e) else { continue }
            e.progress = next
            e.placeIsTheirs = isShared ? true : nil
            e.lastWatched = max(e.lastWatched ?? .distantPast, next.updatedAt)
            entries[meta.id] = e
            changed = true
        }
        if changed { scheduleSave() }
    }

    static func takes(_ next: WatchProgress, over e: LibraryEntry) -> Bool {
        guard !e.hiddenFromContinue, !e.watched.contains(next.videoId), e.progress?.videoId != next.videoId else { return false }
        // Started or finished here after the account last heard of it.
        guard let now = e.progress else { return (e.lastWatched ?? .distantPast) <= next.updatedAt.addingTimeInterval(60) }
        return now.updatedAt < next.updatedAt
    }

    // MARK: PlaybackReporting

    func playbackProgress(media: MediaRef, position: Double, duration: Double) {
        if LiveVodStore.owns(media) { return LiveVodStore.shared.note(media, position: position, duration: duration, stopped: false) }
        record(media: media, position: position, duration: duration, finished: false)
        TrackerHub.shared.playbackProgress(media: media, position: position, duration: duration)
    }

    func playbackEnded(media: MediaRef, position: Double, duration: Double, finished: Bool) {
        if LiveVodStore.owns(media) { return LiveVodStore.shared.note(media, position: finished ? duration : position, duration: duration, stopped: true) }
        let done = finished || (duration > 0 && position / duration >= Self.finishedRatio)
        record(media: media, position: position, duration: duration, finished: done)
        isWaiting = true
        change += 1
        save()
        // A finished episode leaves no place behind; without saying so the account keeps the old one and hands it back.
        StremioAccount.shared.pushLibraryItem(metaId: media.metaId, done ? .ended([media.videoId]) : .played, isLate: done && entries[media.metaId]?.isBack == true, isPlay: true)
        TrackerHub.shared.playbackStopped(media: media, position: position, duration: duration, finished: done)
    }

    private func record(media: MediaRef, position: Double, duration: Double, finished: Bool) {
        guard duration > 0 || finished else { return }
        var e = entries[media.metaId] ?? newEntry(media.metaId, type: media.type, name: media.name)
        e.name = media.name
        if let p = media.poster { e.poster = p }
        if let b = media.background { e.background = b }
        e.isAnime = media.isAnime
        // A player that only stood still, such as one paused overnight: its place is as old as when it got there. With the
        // time of now it would win over what was watched on another device since.
        let stood = e.progress.flatMap { !finished && !e.hiddenFromContinue && !$0.upNext && $0.videoId == media.videoId && abs($0.position - position) < 1 ? $0.updatedAt : nil }
        let at = stood ?? Date()
        e.lastWatched = max(e.lastWatched ?? .distantPast, at)
        // Where the show was before this episode. Again at the same one it is still that; one that came from another device since, or
        // was begun before Pier was closed, says nothing about it.
        if e.hiddenFromContinue || e.progress == nil {
            begun[media.metaId] = Begun(video: media.videoId, isFresh: true)
        } else if let old = e.progress, old.videoId != media.videoId || old.upNext {
            begun[media.metaId] = Begun(video: media.videoId, before: old.videoId == media.videoId ? nil : PlaceBefore(place: old, isTheirs: e.placeIsTheirs))
        } else if begun[media.metaId]?.video != media.videoId {
            begun[media.metaId] = nil
        }
        e.hiddenFromContinue = false
        let p = WatchProgress(videoId: media.videoId, position: position, duration: duration, season: media.season,
                              episode: media.episode, episodeTitle: media.episodeTitle, updatedAt: at)
        if finished {
            e.finish(media.videoId, at: at)
            e.positions[media.videoId] = nil
            let start = begun.removeValue(forKey: media.metaId)
            var before = start?.before, told = e.progress.flatMap { $0.videoId == media.videoId ? $0.updatedAt : nil }
            // Nobody heard that it was left, as without a connection: then it never was.
            if let old = before?.place, !isHeard(media.metaId, media.videoId) { told = old.updatedAt.addingTimeInterval(-0.002) }
            // Back to where the show was, until the next episode is known. It counts from when it was left, not from now: what another
            // device did since is newer, also when that is only heard of later.
            if var back = before, back.isTheirs != true, !e.watched.contains(back.place.videoId) {
                wentBack[media.metaId] = back.place
                if let told { back.place.updatedAt = max(back.place.updatedAt, told.addingTimeInterval(0.002)) }
                (e.progress, e.placeIsTheirs, before) = (back.place, back.isTheirs, back)
            } else {
                e.progress = nil
                // Watched here already: no place to go back to.
                if before?.isTheirs != true { before = nil }
            }
            entries[media.metaId] = e
            playing = nil
            noteTicks([media.videoId], on: true)
            queueNext(metaId: media.metaId, after: media.videoId, before: before, wasThere: start?.isFresh != true, since: told)
        } else {
            e.positions[media.videoId] = p
            e.progress = p
            entries[media.metaId] = e
            playing = media.metaId
        }
        scheduleSave()
    }

    // MARK: The next episode

    /// A finished episode whose next one isn't known yet. `at`: when it was finished, which is how new its next episode is: found hours
    /// later it may not beat what was watched elsewhere in between. Nil for one from before the time was kept.
    /// `before`: where the show was before that, kept only while Pier is open.
    /// `wasThere`: the show had a place before this episode was begun here, or this one was it: begun on another device, or before Pier was closed.
    /// `since`: when that episode was last noted before it was finished. What the show only goes back to counts from there.
    /// `isRead`: from before Pier was closed.
    private struct Finished { var video: String, at: Double?, before: PlaceBefore? = nil, wasThere = false, since: Date? = nil, isRead = false }
    private struct PlaceBefore { var place: WatchProgress, isTheirs: Bool? }
    /// The episode of a show that was begun here last. `isFresh`: the show had no place then, or was taken off.
    private struct Begun { var video: String, before: PlaceBefore? = nil, isFresh = false }
    @ObservationIgnored private var begun: [String: Begun] = [:]
    /// Where a show went back to, as it was when it was left.
    @ObservationIgnored private var wentBack: [String: WatchProgress] = [:]
    private static let waitingKey = "library.nextAfter", sinceKey = "library.nextAfter.at"
    /// By title. Kept until the episode list could be asked for. Written once for everything that was marked together (BUG 826): what is new
    /// just before the library, what is found only once the library has it. Stopped in between, it is looked for again.
    @ObservationIgnored private lazy var waitingForNext: [String: Finished] = {
        let since = space.defaults.dictionary(forKey: Self.sinceKey) as? [String: Double] ?? [:]
        return (space.defaults.dictionary(forKey: Self.waitingKey) as? [String: String] ?? [:]).reduce(into: [:]) { $0[$1.key] = Finished(video: $1.value, at: since[$1.key], isRead: true) }
    }()
    @ObservationIgnored private var newFinished: Set<String> = []
    @ObservationIgnored private var foundNext: Set<String> = []

    private func writeFinished() { write(newFinished); newFinished = [] }
    private func writeFound(_ ids: Set<String>) {
        // Finished again since: that one waits.
        let ids = ids.intersection(foundNext)
        write(ids); foundNext.subtract(ids)
    }
    private func write(_ ids: Set<String>) {
        guard !ids.isEmpty else { return }
        var videos = space.defaults.dictionary(forKey: Self.waitingKey) ?? [:], times = space.defaults.dictionary(forKey: Self.sinceKey) ?? [:]
        for id in ids { (videos[id], times[id]) = (waitingForNext[id]?.video, waitingForNext[id]?.at) }
        space.defaults.set(videos.isEmpty ? nil : videos, forKey: Self.waitingKey)
        space.defaults.set(times.isEmpty ? nil : times, forKey: Self.sinceKey)
    }
    private func stopWaiting(_ metaId: String) {
        guard waitingForNext.removeValue(forKey: metaId) != nil else { return }
        newFinished.remove(metaId); foundNext.insert(metaId)
        scheduleSave()
    }

    /// After finishing an episode, queue the next aired one as "Up next" in Continue Watching.
    private func queueNext(metaId: String, after videoId: String, before: PlaceBefore? = nil, wasThere: Bool = false, since: Date? = nil, at: Date = Date()) {
        guard let e = entries[metaId], e.type != "movie" else { return }
        waitingForNext[metaId] = Finished(video: videoId, at: at.timeIntervalSince1970, before: before, wasThere: wasThere, since: since)
        newFinished.insert(metaId); foundNext.remove(metaId)
        Task { await findNext(metaId) }
    }

    /// The episode a show went back to was watched on another device: the one after it is what is left.
    private func stepOn(_ metaId: String) {
        guard let e = entries[metaId], e.isBack, let p = e.progress, e.watched.contains(p.videoId) else { return }
        queueNext(metaId: metaId, after: p.videoId, before: PlaceBefore(place: p, isTheirs: e.placeIsTheirs), wasThere: true, since: p.updatedAt, at: e.lastWatched ?? Date())
    }
    /// Another device was somewhere else in a show since the place it had when an episode of it was begun here, or took it off (nil), which
    /// is only heard now. That one plays on, and it goes back there instead of to the older place known until now.
    func was(at place: WatchProgress?, in metaId: String) {
        guard let now = begun[metaId] else {
            // Begun before Pier was closed: what was left in the middle before that take-off doesn't come back either.
            if place == nil, let e = entries[metaId], !e.isBack, let p = e.progress, !p.upNext { begun[metaId] = Begun(video: p.videoId, isFresh: true) }
            return goElsewhere(metaId, place)
        }
        // Marked there: that keeps the time it was last watched, give or take the rounding.
        guard let place else { begun[metaId] = Begun(video: now.video, isFresh: true); return }
        guard place.videoId != now.video, place.updatedAt > now.before?.place.updatedAt.addingTimeInterval(-0.01) ?? .distantPast else { return }
        begun[metaId] = Begun(video: now.video, before: PlaceBefore(place: place, isTheirs: nil))
    }
    /// The same, heard after that episode was finished: the show is at the older place already.
    private func goElsewhere(_ metaId: String, _ place: WatchProgress?) {
        if place == nil { waitingForNext[metaId]?.before = nil; waitingForNext[metaId]?.wasThere = false }
        guard var e = entries[metaId], e.isBack, !e.hiddenFromContinue, let p = e.progress, let old = wentBack[metaId], old.videoId == p.videoId else { return }
        if let place { guard place.videoId != p.videoId, !e.watched.contains(place.videoId), place.updatedAt > old.updatedAt.addingTimeInterval(-0.01) else { return } }
        wentBack[metaId] = place
        e.progress = place
        e.progress?.updatedAt = max(place?.updatedAt ?? p.updatedAt, p.updatedAt)
        entries[metaId] = e
        waitingForNext[metaId]?.before = e.progress.map { PlaceBefore(place: $0, isTheirs: nil) }
        scheduleSave()
        StremioAccount.shared.pushLibraryItem(metaId: metaId, place == nil ? .ended([p.videoId]) : .played, at: p.updatedAt, isLate: true)
    }
    /// Whether the account or another device can know that this episode was begun here.
    private func isHeard(_ metaId: String, _ video: String) -> Bool {
        LinkCenter.shared.knownAt("watch|\(metaId)|\(video)") > 0 || StremioAccount.shared.wasTold(metaId, video)
    }

    /// Episodes finished without a connection. Call once there is one again.
    func findWaitingNext() async {
        for id in waitingForNext.keys.sorted() { await findNext(id) }
    }

    func findNext(_ metaId: String, lookUp: (String, String) async -> MetaItem? = { await AddonStore.shared.meta(type: $0, id: $1) },
                  downloaded: @MainActor (String, String) -> WatchProgress? = { DownloadStore.shared.next(of: $0, after: $1) }) async {
        // Another profile is open: this waits until that one is opened again.
        guard self === Self.shared else { return }
        guard let videoId = waitingForNext[metaId]?.video, let e = entries[metaId] else { return stopWaiting(metaId) }
        let meta = await lookUp(e.type, metaId)
        // Another one was finished meanwhile; that has its own turn.
        guard self === Self.shared, var waiting = waitingForNext[metaId], waiting.video == videoId else { return }
        // One from before the time was kept: when the show was last watched.
        let finished = waiting.at.map(Date.init(timeIntervalSince1970:)) ?? entries[metaId]?.lastWatched ?? Date()
        if meta != nil { stopWaiting(metaId) }
        guard var cur = entries[metaId] else { return }
        // Pier was closed since: a place older than that finish is where the show went back to then. One that was chosen since is newer.
        if waiting.isRead, cur.isBack, cur.placeIsTheirs != true, let p = cur.progress, p.videoId != videoId, cur.lastWatched ?? .distantPast >= finished.addingTimeInterval(-1) {
            (waiting.before, waiting.wasThere, waiting.since) = (PlaceBefore(place: p, isTheirs: nil), true, p.updatedAt.addingTimeInterval(-0.002))
        }
        // Where it went back to is no place that somebody chose since. If that is gone already, another device took the show off.
        let back = waiting.before.flatMap { $0.isTheirs == true ? nil : $0.place }
        if let back, let p = cur.progress, p.videoId == back.videoId, abs(p.updatedAt.timeIntervalSince(back.updatedAt)) < 0.01 {
            // Times that went through the account are whole milliseconds.
            cur.progress = nil
        } else if back != nil, cur.progress == nil {
            return stopWaiting(metaId)
        }
        // Don't clobber something the user started in the meantime, or put back what was taken off.
        if cur.hiddenFromContinue || Self.hasMovedOn(cur, since: finished, from: videoId) { return stopWaiting(metaId) }
        func upNext(_ v: Video) -> WatchProgress {
            WatchProgress(videoId: v.id, position: 0, duration: 0, season: v.season, episode: v.episode, episodeTitle: v.title, updatedAt: finished, upNext: true)
        }
        var next = meta.map { $0.video(after: videoId).map(upNext) } ?? downloaded(metaId, videoId)
        let left = waiting.since?.addingTimeInterval(0.002) ?? finished
        func goBack(to place: WatchProgress, isTheirs: Bool?) {
            wentBack[metaId] = place
            cur.progress = place
            // The account and the other devices heard that it was over: later than that, but not than what they did since.
            cur.progress?.updatedAt = max(place.updatedAt, left)
            cur.placeIsTheirs = isTheirs
            entries[metaId] = cur
            scheduleSave()
            StremioAccount.shared.pushLibraryItem(metaId: metaId, at: cur.progress?.updatedAt, isLate: true)
        }
        // Nothing to go on with after this one: the last episode, or the next one was watched before. The show stays where it was
        // before that, begun or up next, here and in the account (BUG 973).
        if next.map({ cur.watched.contains($0.videoId) }) ?? (meta != nil), cur.progress == nil, let before = waiting.before, !cur.watched.contains(before.place.videoId) {
            if back != nil { return }
            return goBack(to: before.place, isTheirs: before.isTheirs)
        }
        // The one after it was watched before, but the show had a place: the first one after it that wasn't watched is next. The same
        // when the account still has the show at that one, watched to its end on another device, which hasn't said yet what comes
        // after it (BUG 974).
        var stuck: String?, isLeft = waiting.video == back?.videoId
        if let meta, let first = next?.videoId, cur.progress == nil, cur.watched.contains(first) {
            if StremioAccount.shared.isAt(metaId, first) { stuck = first }
            if waiting.wasThere || stuck != nil {
                while let seen = next, cur.watched.contains(seen.videoId) { next = meta.video(after: seen.videoId).map(upNext) }
                isLeft = isLeft || stuck == nil
            }
        }
        // Nothing left after it, but not everything before it was watched: the show stays, at the one begun last (what was taken off
        // since doesn't count), else at the first unwatched one after one that was ticked before. What comes before every tick was
        // watched elsewhere, or skipped: that isn't offered (BUG 977).
        if let meta, next == nil, cur.progress == nil, waiting.wasThere {
            let all = meta.out(of: meta.orderedEpisodes), left = all.filter { !cur.watched.contains($0.id) }
            let last = left.compactMap { cur.positions[$0.id] }
                .filter { !$0.upNext && $0.position > 15 && $0.fraction < Self.finishedRatio && $0.updatedAt > cur.hiddenAt ?? .distantPast }
                .max { $0.updatedAt < $1.updatedAt }
            if let last { return goBack(to: last, isTheirs: nil) }
            next = all.drop { $0.id == videoId || !cur.watched.contains($0.id) }.first { !cur.watched.contains($0.id) && !SkipFiller.skips($0.id) }.map(upNext)
            isLeft = true
        }
        // Watched elsewhere meanwhile, and nothing is left.
        if next == nil, meta != nil, let back {
            entries[metaId] = cur
            scheduleSave()
            return StremioAccount.shared.pushLibraryItem(metaId: metaId, .ended([back.videoId]), at: left, isLate: true)
        }
        // Everything was watched: then the account's place is over too.
        if next == nil, let stuck { return StremioAccount.shared.pushLibraryItem(metaId: metaId, .ended([stuck])) }
        guard var next, !cur.watched.contains(next.videoId), cur.progress?.videoId != next.videoId else { return }
        next.updatedAt = isLeft ? left : finished
        cur.progress = next
        entries[metaId] = cur
        scheduleSave()
        // The account was told the show has no place any more.
        StremioAccount.shared.pushLibraryItem(metaId: metaId, at: next.updatedAt, isLate: isLeft)
    }

    /// Whether something was done with a show, here or on another device, after `videoId` was finished.
    private static func hasMovedOn(_ e: LibraryEntry, since finished: Date, from videoId: String) -> Bool {
        // Times that went through the sync are whole milliseconds.
        let after = finished.addingTimeInterval(0.001)
        guard let p = e.progress else {
            // Watched to the end elsewhere. A tracker may note this very finish some seconds late.
            return (e.lastWatched ?? .distantPast) > finished.addingTimeInterval(60)
        }
        // A finished episode leaves no place behind, so one of its own is an older echo or was started again since.
        return p.upNext ? p.updatedAt > after : p.videoId != videoId || p.updatedAt >= finished
    }
}
