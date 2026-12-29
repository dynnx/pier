import Foundation
import Observation
import UIKit

/// One card of the Continue Watching row.
struct ContinueWatchingEntry: Identifiable, Hashable {
    var item: MediaItem
    /// The video to play: nil for a movie, the episode's `video_id` for a series.
    var episodeID: String?
    var season: Int?
    var episode: Int?
    /// 0…1 of the video watched; 0 for an "up next" card.
    var progress: Double
    /// Seconds.
    var position: Double
    var duration: Double
    var lastWatched: Date?
    /// The previous episode was finished and this is the next released one.
    var isUpNext: Bool = false

    var id: String { item.id }
    var remaining: Double { max(0, duration - position) }
}

/// One title of the watch history, most recent first.
struct LibraryHistoryEntry: Identifiable, Hashable {
    var item: MediaItem
    var episodeID: String?
    var season: Int?
    var episode: Int?
    var lastWatched: Date
    var timesWatched: Int
    var isWatched: Bool
    var id: String { item.id }
}

/// A saved position for one video, kept on the device so every episode has its own progress
/// (a libraryItem only remembers the last video played).
struct StremioResumePoint: Codable, Hashable {
    var position: Double
    var duration: Double
    /// Seconds since 1970 of the playback that wrote it.
    var at: Double
    /// From a tracker, which only knows how far along it was: both numbers assume a typical running time.
    var isGuess: Bool?
}

/// What about a record still has to reach the account.
struct StremioDirtyFlags: OptionSet, Codable, Hashable {
    let rawValue: Int
    static let state = StremioDirtyFlags(rawValue: 1)
    /// Bookmark membership (`removed` / `temp`) was changed here, so the account's value must not win.
    static let membership = StremioDirtyFlags(rawValue: 2)
    /// The watched bitfield was changed here.
    static let watched = StremioDirtyFlags(rawValue: 4)
    static let all: StremioDirtyFlags = [.state, .membership, .watched]
}

/// What came from this person's other devices while somebody else on this TV uses the same account. It counts here until the
/// account changes that; the account is never told.
struct StremioApart: Codable {
    /// Whether it is in the library, and where it was left.
    var list = false, place = false
    /// The record as the account last had it.
    var account: StremioLibraryItem?

    /// The account's record with what counts here instead. `here`: this TV's record, and when its place was last touched.
    mutating func put(into record: StremioLibraryItem, here: StremioLibraryItem, touched: Date) -> StremioLibraryItem {
        var out = record
        if (account?.isBookmarked ?? false) != record.isBookmarked { list = false }
        if list { out.removed = here.removed; out.temp = here.temp }
        let there = record.state, before = account?.state ?? StremioLibraryState()
        let isSame = there.videoID == before.videoID && there.timeOffset == before.timeOffset && there.lastWatched == before.lastWatched
        if !isSame, there.lastWatchedDate ?? .distantPast > touched { place = false }
        if place { out.state = here.state; out.state.watched = there.watched }
        account = record
        return out
    }
    /// Whether the place in the account is the other one's: `own`, this TV's record, was taken off or is at another video. What is
    /// marked or cleared here then leaves it alone (BUG 884).
    func isTheirs(besides own: StremioLibraryItem?) -> Bool {
        guard place, let own = own?.state else { return false }
        return own.timeOffset == 0 || (account?.state).map { $0.timeOffset > 0 && $0.videoID != own.videoID } ?? false
    }
    /// The account's record with the place that counts here, as long as nobody watched on there.
    func placed(_ there: StremioLibraryItem, here: StremioLibraryItem?) -> StremioLibraryItem {
        guard place, let here, let known = account?.state, known.lastWatched == there.state.lastWatched, known.videoID == there.state.videoID else { return there }
        var out = there
        out.state = here.state
        out.state.watched = there.state.watched
        return out
    }
    /// What the account is told of this TV's record: nothing of what counts here only. `there`: its own record as just read.
    /// `isOff`: a film that was set to not watched here.
    func told(_ here: StremioLibraryItem, there: StremioLibraryItem?, isOff: Bool = false) -> StremioLibraryItem {
        let there = there ?? account
        var out = here
        if list { out.removed = there?.removed ?? true; out.temp = out.removed || there?.temp ?? true }
        if place { out.state = there?.state ?? StremioLibraryState(); out.state.watched = here.state.watched }
        // A film's mark isn't an episode's: only how often it was watched says so without ending the place.
        if place, here.type == "movie" {
            if isOff { (out.state.timesWatched, out.state.flaggedWatched) = (0, 0) } else if here.state.flaggedWatched > 0 { out.state.timesWatched = max(1, out.state.timesWatched) }
        }
        return out
    }
}

/// Where this person left a title, kept while the other one who uses their account is somewhere else in it (BUG 786).
struct StremioOwnPlace: Codable {
    var state: StremioLibraryState
    var point: StremioResumePoint?
}

/// The library is written in the background or at once. A slow older write never lands on a newer one.
enum LibraryFile {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var number = 0
    nonisolated(unsafe) private static var full = false

    static var last: Int { lock.withLock { number } }
    /// Whether the last write found the storage full.
    static var isFull: Bool { lock.withLock { full } }
    /// `save` says whether there was room for it.
    static func write(_ new: Int, _ save: () -> Bool) {
        lock.withLock {
            guard new > number else { return }
            full = !save()
            number = new
        }
    }
}

/// Playing goes on when the storage is full, but its place isn't kept. That is said once for each title while Pier runs (BUG 529).
@MainActor enum UnsavedPlace {
    private static var told: Set<String> = []

    /// For the title that is playing. `again` saves once more, because there may be room by now, and says whether it is still full.
    static func takeNotice(_ id: String, isFull: Bool, again: () -> Bool) -> String? {
        guard isFull, !told.contains(id), again() else { return nil }
        told.insert(id)
        return "Storage is full, so your place isn't being saved."
    }
}

/// Everything `LibraryStore` keeps for one profile, saved in the disk cache.
struct StremioLibraryMirror: Codable {
    var items: [String: StremioLibraryItem] = [:]
    var dirty: [String: StremioDirtyFlags] = [:]
    /// Keyed by video id (the record id for a movie).
    var resume: [String: StremioResumePoint] = [:]
    /// Record id → its videos in bitfield order, known once a detail page loaded them.
    var videos: [String: [StremioVideoRef]] = [:]
    /// Record id → watched video ids.
    var watched: [String: Set<String>] = [:]
    /// Episode ticks made before the record's video list was known; folded into the bitfield when it is.
    var pendingWatched: [String: Set<String>] = [:]
    var pendingUnwatched: [String: Set<String>] = [:]
    /// Record id → milliseconds since 1970 of its dismissal from Continue Watching.
    var dismissed: [String: Double] = [:]
    /// The Stremio user the records belong to; empty for a signed-out library.
    var account = ""
    /// A signed-out library was carried into an account: push what the account lacks after the first pull.
    var adoptLocal = false
    /// Milliseconds since 1970 of taking a title off the library, by record id, and of clearing what was watched, by record or video id.
    /// Trakt and Simkl may not bring back what they knew before that.
    var declined: [String: Double]?
    var unticked: [String: Double]?
    /// Record id → the account's watched bitfield as it was before the first tick or untick here that it hasn't got yet.
    /// What differs from it was changed here.
    var agreed: [String: String]?
    /// Record id → the episodes set to not watched here that the account hasn't got yet; the record's own id stands for the
    /// whole title. Empty, not missing, when nothing was. By act, not by time: no two clocks have to agree.
    var off: [String: Set<String>]?
    /// Record id → the episodes ticked here that no write is known to have brought to the account yet.
    var ticked: [String: Set<String>]?
    /// Records the account is known to have. An answer without one of them is a gap in the answer, not a title that isn't there.
    var onAccount: Set<String>?
    /// The library was lost and the sync hasn't handed back what it knows yet. Saved, so closing the app before that doesn't
    /// make an almost empty library look like the real one.
    var isLost: Bool?
    /// Not the library the sync looked at last: that one belongs to a sign-in that is gone. Nobody took off what is missing here.
    /// Saved until the sync has seen it, also when the app is closed in between.
    var isAnother: Bool?
    /// The titles the account had on its list at its last answer, with their `_mtime` in milliseconds. Only one of these can be
    /// taken off there. Nil before the first answer; it goes with the account.
    var listed: [String: Double]?
    /// For the sync, until it has looked: sync key → when Stremio says a title was taken off, or 0 for what is gone from here
    /// without anybody having taken it off.
    var gone: [String: Double]?
    /// Titles taken off the list on this device, until the sync has looked.
    var takenOff: Set<String>?
    /// Films the account marks as watched, which shows no tick here (`noteMark`).
    var unseen: Set<String>?
    /// Shows played as anime under an IMDb or TMDB number, which the record itself doesn't say. The anime limit counts for them.
    var anime: Set<String>?

    /// Record id → the limit its last video was played under here, for as long as that is the last play of it.
    var played: [String: PlayedLimit]?
    struct PlayedLimit: Codable, Hashable { var ratio: Double; var at: String }

    /// What was finished stays so, and what wasn't doesn't become it when the setting changes later (BUG 235).
    func playedLimit(_ record: StremioLibraryItem?) -> Double {
        guard let record, let limit = played?[record.id], limit.at == record.state.lastWatched else { return LibraryStore.usualRatio }
        return limit.ratio
    }

    /// From here on a video of this record is finished on this screen: "Mark as watched at" in Settings, Player.
    func finishedRatio(_ record: StremioLibraryItem) -> Double {
        LibraryStore.finishedRatio(record.id, anime?.contains(record.id) == true ? "anime" : record.type)
    }

    /// Whether a film's mark at the account ticks it here, with or without a place, as in the desktop app. Not for a film that was
    /// taken off there, nor for anime under its own numbers, and not when it was set to not watched here since the account last
    /// saw it watched. A record changes for other reasons too, so only the time it was watched counts; without one the act here does.
    /// What is ticked here already stays.
    mutating func noteMark(_ remote: StremioLibraryItem) {
        let id = remote.id
        guard remote.type == "movie", remote.isWatchedTitle else { return }
        let watched = remote.state.lastWatchedDate.map { $0.timeIntervalSince1970 * 1000 } ?? 0
        let refused = remote.isDeleted || StremioLibraryIDs.isAnime(id) || unticked?[id].map { $0 >= watched } == true
        if !refused { unseen?.remove(id) } else if items[id]?.isWatchedTitle != true { unseen = (unseen ?? []).union([id]) }
    }
    /// For the screens only: the record itself stays as the account has it, so nothing is written there for this.
    mutating func hideMarks(_ id: String? = nil) {
        for id in id.map({ [$0] }) ?? Array(unseen ?? []) where unseen?.contains(id) == true {
            items[id]?.state.flaggedWatched = 0
            items[id]?.state.timesWatched = 0
        }
    }

    /// What no account can hold, such as anime under its own numbers. It never leaves with an account.
    var onlyHere: StremioLibraryMirror {
        func kept<V>(_ all: [String: V]) -> [String: V] { all.filter { !StremioLibraryIDs.isCloudEligible($0.key) } }
        var out = StremioLibraryMirror()
        (out.items, out.resume, out.videos) = (kept(items), kept(resume), kept(videos))
        (out.watched, out.pendingWatched, out.pendingUnwatched) = (kept(watched), kept(pendingWatched), kept(pendingUnwatched))
        (out.dismissed, out.declined, out.unticked, out.played) = (kept(dismissed), declined.map(kept), unticked.map(kept), played.map(kept))
        out.chosen = chosen.map(kept)
        return out
    }
    /// Titles changed here that the account hasn't got yet.
    var unsent: Int { dirty.keys.filter { StremioLibraryIDs.isCloudEligible($0) && items[$0] != nil }.count }

    /// A signed-out library goes into an account it knows nothing about: its ticks are added there, nothing is taken off.
    mutating func enter(_ account: String) {
        self.account = account
        (listed, apart, lent, lentPlaces) = (nil, nil, nil, nil)
        (lentTicks, lentMarks, ownPlaces) = (nil, nil, nil)
        adoptLocal = !items.isEmpty
        agreed = nil
        ticked = nil
        off = items.mapValues { _ in [] }
    }
    mutating func setAgreed(_ id: String, _ field: String?) {
        if agreed == nil { agreed = [:] }
        agreed?[id] = field
    }
    mutating func noteOnAccount(_ ids: some Sequence<String>) { onAccount = (onAccount ?? []).union(ids) }
    /// Among a record's `off`: an older version left something waiting here, of which only `unticked` knows.
    static let older = "?"

    /// The latest act on these episodes: ticked here, or set to not watched. It ends every earlier one that still waits, and
    /// until a write is known to have arrived, nothing read from the account may undo it.
    mutating func note(_ id: String, _ videos: Set<String>, watched: Bool) {
        var off = off?[id] ?? (dirty[id]?.contains(.watched) == true ? [Self.older] : []), ticked = ticked?[id] ?? []
        if watched { off.subtract(videos); ticked.formUnion(videos) } else { off.formUnion(videos); ticked.subtract(videos) }
        self.off = (self.off ?? [:]).merging([id: off]) { $1 }
        self.ticked = (self.ticked ?? [:]).merging([id: ticked]) { $1 }
        pendingWatched[id]?.subtract(videos)
        pendingUnwatched[id]?.subtract(videos)
    }
    /// The same for a whole title, whose `videos` are all that can be ticked.
    mutating func noteAll(_ id: String, _ videos: Set<String>, watched: Bool) {
        off = (off ?? [:]).merging([id: watched ? [] : [id]]) { $1 }
        ticked = (ticked ?? [:]).merging([id: watched ? videos : []]) { $1 }
        pendingUnwatched[id] = nil
        // Without the episode list "all watched" can't be said, so single ticks go on waiting for it.
        if !watched || !videos.isEmpty { pendingWatched[id] = nil }
    }
    /// When a title was last put in the library, by record id, also while it was still in it.
    var chosen: [String: Double]?
    /// By record id, see `StremioApart`.
    var apart: [String: StremioApart]?
    /// Titles on the list only because the account has them, which came while two people here use it: nobody knows whose they
    /// are, so the sync isn't told (BUG 777). What came earlier has no note and is told as before.
    var lent: Set<String>?
    /// Places in Continue Watching that came the same way: by record id, when it was watched. Watched here or on another device of
    /// theirs since, that time is another and the place is theirs.
    var lentPlaces: [String: String]?
    /// By record id, where this person was before such a place took over. Only that one is told.
    var ownPlaces: [String: StremioOwnPlace]?
    /// Episodes and films that were ticked the same way (BUG 786). An older version made no note: those are told as before.
    var lentTicks: Set<String>?
    /// Marks that came the same way and can't be read without the episode list: by record id, the ones that were here before them.
    var lentMarks: [String: String]?

    /// `old`: the record before this answer of the account.
    mutating func noteLent(_ record: StremioLibraryItem, before old: StremioLibraryItem?, isShared: Bool) {
        if !record.isBookmarked { lent?.remove(record.id) } else if old?.isBookmarked != true, chosen?[record.id] == nil, isShared {
            lent = (lent ?? []).union([record.id])
        }
        guard isShared, let at = record.state.lastWatched, at != old?.state.lastWatched else { return }
        if let old, let mine = old.state.lastWatched {
            if lentPlaces?[record.id] != mine {
                ownPlaces = (ownPlaces ?? [:]).merging([record.id: StremioOwnPlace(state: old.state, point: resume[old.state.videoID ?? old.id])]) { $1 }
            }
        } else { ownPlaces?[record.id] = nil }
        lentPlaces = (lentPlaces ?? [:]).merging([record.id: at]) { $1 }
    }

    /// Takes everything about one record from another mirror, as if nothing else had changed.
    mutating func take(_ id: String, from other: StremioLibraryMirror) {
        items[id] = other.items[id]
        dirty[id] = other.dirty[id]
        videos[id] = other.videos[id]
        watched[id] = other.watched[id]
        pendingWatched[id] = other.pendingWatched[id]
        pendingUnwatched[id] = other.pendingUnwatched[id]
        dismissed[id] = other.dismissed[id]
        declined = other.declined
        unticked = other.unticked
        agreed = other.agreed
        off = other.off
        ticked = other.ticked
        unseen = other.unseen
        anime = other.anime
        played = other.played
        chosen = other.chosen
        apart = other.apart
        lent = other.lent
        lentPlaces = other.lentPlaces
        ownPlaces = other.ownPlaces
        lentTicks = other.lentTicks
        lentMarks = other.lentMarks
        func belongs(_ video: String) -> Bool { video == id || video.hasPrefix(id + ":") || video == other.items[id]?.state.videoID }
        for video in resume.keys where belongs(video) { resume[video] = nil }
        for (video, point) in other.resume where belongs(video) { resume[video] = point }
    }
}

extension StremioLibraryItem {
}

/// The active profile's library and watch state in Stremio's libraryItem format.
/// Signed in it mirrors the account's datastore; signed out the same records live only in the disk cache.
@MainActor
@Observable
final class LibraryStore {
    static let shared = LibraryStore()

    /// Every record that is not deleted, most recently changed first.
    private(set) var items: [StremioLibraryItem] = []
    private(set) var continueWatching: [ContinueWatchingEntry] = []
    /// Bookmarked titles, most recently added first.
    private(set) var watchlist: [MediaItem] = []
    private(set) var history: [LibraryHistoryEntry] = []
    var isSyncing = false
    var lastSyncError: String?
    /// Bumped on every change, so views that call `progress` or `isWatched` re-render.
    private(set) var revision = 0

    /// What was done in Harbor and what the Stremio account holds. Only this is saved, pushed to the account and sent to a linked phone.
    @ObservationIgnored var mirror = StremioLibraryMirror()
    /// `mirror` with what Trakt and Simkl know on top: what the screens show. Never written anywhere.
    @ObservationIgnored private(set) var shown = StremioLibraryMirror()
    /// When things were ticked and unticked, here and on the other devices of the Pier account (`LibraryStore+Ticks`).
    @ObservationIgnored var ticks = LibraryTicks()
    /// Anime whose episode list came without some of its episodes, see `registerEpisodes`.
    @ObservationIgnored var partialLists: Set<String> = []
    @ObservationIgnored private var ticksFile = ""
    @ObservationIgnored private var ownLists: (watchlist: [MediaItem], continueWatching: [ContinueWatchingEntry])?
    @ObservationIgnored var generation = 0
    @ObservationIgnored var file = ""
    @ObservationIgnored var saveTask: Task<Void, Never>?
    @ObservationIgnored private var saves = 0
    @ObservationIgnored var pushTask: Task<Void, Never>?
    @ObservationIgnored var pushDeadline = Date.distantFuture
    @ObservationIgnored var isPulling = false
    @ObservationIgnored var isPushing = false
    /// Records written to the account while its library was being read: that answer can be older than the write.
    @ObservationIgnored var sentWhilePulling: Set<String> = []
    @ObservationIgnored var lastSignature: String?
    @ObservationIgnored var lastPull = Date.distantPast
    /// The saved library was gone or unreadable when this profile opened: tvOS clears caches when it runs out of room.
    /// What is missing was not taken off by anyone. Stays set until the sync has handed back what it knows.
    @ObservationIgnored var isLost = false {
        didSet {
            guard isLost != oldValue || (mirror.isLost == true) != isLost else { return }
            mirror.isLost = isLost ? true : nil
            if oldValue, !isLost { scheduleSave() }
        }
    }
    /// What the sync brought for the library before the account had answered.
    @ObservationIgnored var missed: Set<String> = []
    /// The account still has the lost library. Until it has answered, nothing here says what is in it.
    var isWaitingForAccount: Bool { isLost && StremioAccount.shared.authKey != nil && lastPull == .distantPast }
    /// The sign-in came by sync and what it says doesn't tell whether this library is that account's: it came without an email, or with
    /// another one than before. Until the account has answered the library stays as it is and nothing goes to or comes from Stremio.
    @ObservationIgnored private(set) var isUnsure = false

    /// The account has said who it is.
    func accountAnswered(before: StremioUser, now: StremioUser) {
        guard !isUnsure else { return reload() }
        // Filed under the email it came with, which may not be its email any more.
        guard !now.id.isEmpty, mirror.account != now.id, [before.id, before.email].contains(where: { !$0.isEmpty && $0.caseInsensitiveCompare(mirror.account) == .orderedSame }) else { return }
        mirror.account = now.id
        saveNow()
    }

    /// Adds what Trakt and Simkl know to a copy of the library: about one record, or about everything (nil).
    @ObservationIgnored var mergeTrackers: ((inout StremioLibraryMirror, String?) -> Void)?

    /// At or past this ratio a video is finished: ticked, off Continue Watching, on to the next episode. Once the person chose a
    /// limit ("Mark as watched at"), that one decides all of it and where a video starts, or a card would stay that starts at
    /// 0:00 (BUG 234, 235). Whoever never did keeps what has always been.
    nonisolated static func finishedRatio(_ id: String, _ type: String = "") -> Double {
        PlayerSettingsOptions.chosenRatio(anime: type == "anime" || MediaItem.isAnimeID(id)) ?? usualRatio
    }
    nonisolated static let usualRatio = 0.9
    /// From here on a video starts from the beginning, without a limit of the person's own.
    static let usualRestartRatio = 0.85
    /// Below this the player restarts instead of resuming; at or above `finishedRatio` too.
    static let minimumResumeSeconds = 6.0
    /// Videos shorter than this are stubs (trailers, error clips) and never recorded.
    static let stubDurationSeconds = 150.0
    /// How long a finished episode keeps offering its successor.
    static let upNextWindow: TimeInterval = 45 * 86400
    static let resumeLimit = 3000

    private init() {
        let center = NotificationCenter.default
        center.addObserver(forName: .harborProfileChanged, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.reload() }
        }
        center.addObserver(forName: .stremioSessionChanged, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.reload() }
        }
        center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in await self?.flush() }
        }
        center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in await self?.refresh() }
        }
        reload()
    }

    // MARK: Loading

    private func reload() {
        if !file.isEmpty { saveNow() }
        generation += 1
        saveTask?.cancel(); saveTask = nil
        pushTask?.cancel(); pushTask = nil
        pushDeadline = .distantFuture
        sentWhilePulling = []
        lastSignature = nil
        lastPull = .distantPast
        lastSyncError = nil

        let old = isUnsure ? file : ""
        file = AppSettings.shared.profileFile("stremio-library.json")
        let saved = DiskCache.data.loadEither(StremioLibraryMirror.self, file)
        // The copy may lack the last changes: nobody took off what is missing in it.
        var lost = saved.map { $0.isCopy || $0.value.isLost == true } ?? true
        var loaded = saved?.value ?? StremioLibraryMirror()
        let user = StremioAccount.shared.owner
        // A sign-in that came by sync has only its email until the account has answered.
        let names = [user?.id, user?.email].compactMap { $0?.nilIfEmpty }, account = names.first ?? ""
        if names.contains(where: { $0.caseInsensitiveCompare(loaded.account) == .orderedSame }) { loaded.account = account }
        isUnsure = user?.id.isEmpty == true && (account.isEmpty || (loaded.account != account && !loaded.account.isEmpty))
        if !isUnsure, loaded.account != account {
            if loaded.account.isEmpty {
                loaded.enter(account)
            } else {
                // Another account's records (or a signed-out profile that still holds an account's) never mix. What Stremio can't
                // hold is nobody's but this device's.
                loaded = loaded.onlyHere
                loaded.account = account
                // What the sync knows is that other account's, so it isn't handed back to this one.
                (loaded.isAnother, lost) = (true, false)
            }
        }
        mirror = loaded
        ticksFile = AppSettings.shared.profileFile(LibraryTicks.file)
        ticks = DiskCache.data.loadEither(LibraryTicks.self, ticksFile)?.value ?? LibraryTicks()
        if old != file { missed = [] }
        isLost = lost
        giveBackPlaces()
        show(nil)
        rebuild()
        revision &+= 1
        NotificationCenter.default.post(name: .harborLibraryChanged, object: nil)
        Task { await refresh(force: true) }
    }

    func saveNow() {
        saveTask?.cancel(); saveTask = nil
        guard !file.isEmpty else { return }
        saves += 1
        LibraryFile.write(saves) { DiskCache.data.saveWithCopies([(file, mirror), (ticksFile, ticks)]) }
        tellSaved()
    }
    /// Whether the files lack something that counts here already.
    var isUnsaved: Bool { saveTask != nil || LibraryFile.last < saves }

    func scheduleSave() {
        guard saveTask == nil else { return }
        saveTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            guard !Task.isCancelled, let self else { return }
            self.saveBeside()
        }
    }
    /// Now, but beside the screen: a long library takes a while (BUG 800).
    @discardableResult
    private func saveBeside() -> Task<Void, Never> {
        saveTask?.cancel(); saveTask = nil
        saves += 1
        let snapshot = mirror, file = file, ticks = ticks, ticksFile = ticksFile, number = saves
        return Task.detached(priority: .utility) {
            LibraryFile.write(number) { DiskCache.data.saveWithCopies([(file, snapshot), (ticksFile, ticks)]) }
            await self.tellSaved()
        }
    }
    /// Done when it is in the files. Pier not in front can be stopped any moment, so then nothing else goes first.
    func saveAndWait() async {
        guard !file.isEmpty, UIApplication.shared.applicationState == .active else { return saveNow() }
        await saveBeside().value
    }
    @ObservationIgnored private var afterwards: (() -> Void)?
    /// Runs `then` once everything is in the files, without holding up the screen for it (BUG 800): right away when it is already, or when
    /// Pier isn't in front, where tvOS may stop it any moment. Only the last one asked for runs.
    func onceSaved(_ then: @escaping () -> Void) {
        guard isUnsaved else { return then() }
        afterwards = then
        if UIApplication.shared.applicationState != .active { saveNow() }
    }
    private func tellSaved() {
        guard !isUnsaved, let then = afterwards else { return }
        afterwards = nil
        then()
    }

    /// Brings `shown` up to date. With an id only that record is looked at again.
    private func show(_ id: String?) {
        if let id { shown.take(id, from: mirror) } else { shown = mirror }
        shown.hideMarks(id)
        // Before the trackers: what they saw later than an untick on another device still counts.
        ticks.show(in: &shown, id)
        mergeTrackers?(&shown, id)
    }

    /// Call after any change to `mirror`, with the record's id when only one that was there before changed.
    func changed(_ id: String? = nil) {
        show(id)
        rebuild()
        revision &+= 1
        scheduleSave()
        NotificationCenter.default.post(name: .harborLibraryChanged, object: nil)
    }

    // MARK: Lookup

    private static func record(for item: MediaItem, in records: [String: StremioLibraryItem]) -> StremioLibraryItem? {
        let primary = StremioLibraryIDs.recordID(for: item)
        if let hit = records[primary] { return hit }
        if item.id != primary, let hit = records[item.id] { return hit }
        if let imdb = item.imdbID, imdb != primary, let hit = records[imdb] { return hit }
        return nil
    }

    /// The record as it was made here or in the account, without what Trakt and Simkl know. Changes start from this one.
    func ownRecord(for item: MediaItem) -> StremioLibraryItem? { Self.record(for: item, in: mirror.items) }
    func record(for item: MediaItem) -> StremioLibraryItem? { shown.items[recordID(for: item)] }

    /// The id a title's record has, or would be created with.
    func recordID(for item: MediaItem) -> String {
        (ownRecord(for: item) ?? Self.record(for: item, in: shown.items))?.id ?? StremioLibraryIDs.recordID(for: item)
    }

    /// Maps an episode id from any metadata source to the `video_id` of this record.
    func videoID(recordID: String, episodeID: String?) -> String {
        guard let episodeID, episodeID != recordID else { return recordID }
        if episodeID.split(separator: ":").first == recordID.split(separator: ":").first { return episodeID }
        let parts = episodeID.split(separator: ":")
        guard parts.count >= 3, let season = Int(parts[parts.count - 2]), let number = Int(parts[parts.count - 1]) else { return episodeID }
        return "\(recordID):\(season):\(number)"
    }

    func isInLibrary(_ item: MediaItem) -> Bool {
        _ = revision
        return record(for: item)?.isBookmarked == true
    }

    func isInLibrary(id: String) -> Bool {
        _ = revision
        return shown.items[id]?.isBookmarked == true
    }

    /// Saved position and duration in seconds for a movie (`episodeID` nil) or one episode.
    func progress(for item: MediaItem, episodeID: String?) -> (position: Double, duration: Double)? {
        _ = revision
        let id = recordID(for: item)
        let video = videoID(recordID: id, episodeID: episodeID)
        if let point = shown.resume[video], point.position > 0 { return (point.position, point.duration) }
        guard let state = shown.items[id]?.state, state.timeOffset > 0, !state.isQueued, (state.videoID ?? id) == video else { return nil }
        return (Double(state.timeOffset) / 1000, Double(state.duration) / 1000)
    }

    /// Where playback should start, or nil to start from the beginning (nothing saved, barely started, or practically finished).
    /// `minutes`: the video's running time when known, for places that came from a tracker as a percentage.
    func resumePosition(for item: MediaItem, episodeID: String?, minutes: Int? = nil) -> Double? {
        guard let saved = progress(for: item, episodeID: episodeID), saved.position >= Self.minimumResumeSeconds else { return nil }
        if saved.duration > 0, saved.position / saved.duration >= PlayerSettingsOptions.chosenRatio(anime: isAnime(item)) ?? Self.usualRestartRatio { return nil }
        if let minutes = minutes ?? (episodeID == nil ? item.runtimeMinutes : nil), minutes > 0, saved.duration > 0,
           shown.resume[videoID(recordID: recordID(for: item), episodeID: episodeID)]?.isGuess == true {
            return saved.position / saved.duration * Double(minutes) * 60
        }
        return saved.position
    }

    func isAnime(_ item: MediaItem) -> Bool { item.type == .anime || item.isAnimeID || mirror.anime?.contains(recordID(for: item)) == true }
    /// The fraction that counts as watched for this title.
    func watchedThreshold(isAnime: Bool) -> Double { PlayerSettingsOptions.chosenRatio(anime: isAnime) ?? Self.usualRatio }

    func isWatched(item: MediaItem, episode: Episode?) -> Bool {
        _ = revision
        let id = recordID(for: item)
        guard let episode else { return shown.items[id]?.isWatchedTitle ?? ticks.isOn(id) }
        let video = StremioLibraryIDs.videoID(recordID: id, episode: episode)
        if shown.watched[id]?.contains(video) == true { return true }
        if shown.pendingUnwatched[id]?.contains(video) == true { return false }
        let threshold = shown.playedLimit(shown.items[id])
        if let state = shown.items[id]?.state, state.videoID == video {
            if let ratio = state.ratio { if ratio >= threshold { return true } } else if state.flaggedWatched > 0 { return true }
        }
        if let point = shown.resume[video], point.duration > 0, point.position / point.duration >= threshold { return true }
        return false
    }

    /// Whether it was watched or ticked here, not only on Trakt or Simkl.
    func isOwnWatched(item: MediaItem, episode: Episode) -> Bool {
        let id = recordID(for: item)
        return mirror.watched[id]?.contains(StremioLibraryIDs.videoID(recordID: id, episode: episode)) == true
    }

    /// Watched video ids of a series, for ticking a whole episode list at once.
    func watchedVideoIDs(for item: MediaItem) -> Set<String> {
        _ = revision
        return shown.watched[recordID(for: item)] ?? []
    }

    // MARK: Derived lists

    private func rebuild() {
        let all = Array(shown.items.values)
        ownLists = nil
        items = all.filter { !$0.isDeleted }.sorted { ($0.modified ?? .distantPast) > ($1.modified ?? .distantPast) }
        watchlist = Self.bookmarks(all)
        history = all.compactMap { record -> LibraryHistoryEntry? in
            let state = record.state
            guard !record.isDeleted, let last = state.lastWatchedDate,
                  state.timesWatched > 0 || state.flaggedWatched > 0 || state.timeWatched > 0 || state.timeOffset > 0 else { return nil }
            let coordinates = record.isSeries ? record.episodeCoordinates : nil
            return LibraryHistoryEntry(item: record.mediaItem, episodeID: record.isSeries && state.videoID != record.id ? state.videoID : nil,
                                       season: coordinates?.season, episode: coordinates?.episode, lastWatched: last,
                                       timesWatched: state.timesWatched, isWatched: record.isWatchedTitle)
        }.sorted { $0.lastWatched > $1.lastWatched }
        continueWatching = buildContinueWatching(shown)
    }

    private static func bookmarks(_ all: [StremioLibraryItem]) -> [MediaItem] {
        all.filter(\.isBookmarked)
            .sorted { ($0.created ?? $0.modified ?? .distantPast) > ($1.created ?? $1.modified ?? .distantPast) }
            .map(\.mediaItem)
    }

    /// On the list only because of the account two people here use. Empty as soon as it is one person's again.
    var lent: Set<String> { mirror.lent.flatMap { !$0.isEmpty && StremioAccount.shared.isShared ? $0 : nil } ?? [] }
    /// Record ids whose place is only the shared account's. One taken off here by hand is told as always.
    var lentPlaces: Set<String> {
        guard let places = mirror.lentPlaces, !places.isEmpty, StremioAccount.shared.isShared else { return [] }
        return Set(places.filter { id, at in
            guard let state = mirror.items[id]?.state, state.lastWatched == at else { return false }
            return mirror.dismissed[id] ?? 0 <= (state.lastWatchedDate?.timeIntervalSince1970 ?? 0) * 1000
        }.keys)
    }
    /// Continue Watching as the sync is told of it: where the other one who uses this account is, this person's own place counts.
    var toldPlaces: [ContinueWatchingEntry] {
        let lent = lentPlaces
        guard !lent.isEmpty else { return own.continueWatching }
        let mine = own.continueWatching.filter { !lent.contains($0.item.id) }
        guard let kept = mirror.ownPlaces?.filter({ lent.contains($0.key) }), !kept.isEmpty else { return mine }
        var left = StremioLibraryMirror()
        (left.videos, left.dismissed) = (mirror.videos, mirror.dismissed)
        for (id, place) in kept {
            guard var record = mirror.items[id] else { continue }
            record.state = place.state
            left.items[id] = record
            left.resume[place.state.videoID ?? id] = place.point
            left.watched[id] = mirror.watched[id]?.subtracting(mirror.lentTicks ?? [])
        }
        return (mine + buildContinueWatching(left) { [mirror] in mirror.playedLimit($0) }).sorted { $0.lastWatched ?? .distantPast > $1.lastWatched ?? .distantPast }
    }
    /// The account is this person's alone again: their own places show, and the other one's don't become theirs. The account keeps
    /// what it has until they watch on. Gives back whether there were any.
    @discardableResult
    func giveBackPlaces() -> Bool {
        guard let kept = mirror.ownPlaces, StremioAccount.shared.isSignedIn, !StremioAccount.shared.isShared else { return false }
        mirror.ownPlaces = nil
        var any = false
        for (id, place) in kept {
            guard let theirs = mirror.items[id], let at = theirs.state.lastWatched, mirror.lentPlaces?[id] == at,
                  mirror.dismissed[id] ?? 0 <= (theirs.state.lastWatchedDate?.timeIntervalSince1970 ?? 0) * 1000 else { continue }
            mirror.items[id]?.state = place.state
            mirror.items[id]?.state.watched = theirs.state.watched
            mirror.resume[place.state.videoID ?? id] = place.point
            mirror.lentPlaces?[id] = nil
            var apart = mirror.apart?[id] ?? StremioApart()
            (apart.place, apart.account) = (true, theirs)
            mirror.apart = (mirror.apart ?? [:]).merging([id: apart]) { $1 }
            any = true
        }
        return any
    }
    /// Another device of this person says where they are, and that is older than where the other one is. `at`: in milliseconds.
    func keepOwnPlace(_ id: String, video: String, position: Double, duration: Double, next: Bool, at: Double) {
        let held = mirror.ownPlaces?[id]
        guard at > (held?.state.lastWatchedDate?.timeIntervalSince1970 ?? 0) * 1000 else { return }
        var state = StremioLibraryState()
        (state.videoID, state.lastWatched) = (video, StremioDate.string(Date(timeIntervalSince1970: at / 1000)))
        (state.timeOffset, state.duration) = next ? (1, 0) : (Int64(position * 1000), Int64(duration * 1000))
        let point = next ? nil : StremioResumePoint(position: position, duration: duration, at: at / 1000)
        mirror.ownPlaces = (mirror.ownPlaces ?? [:]).merging([id: StremioOwnPlace(state: state, point: point)]) { $1 }
        scheduleSave()
    }
    /// It was taken off on another device of theirs.
    func dropOwnPlace(_ id: String, video: String?, at: Double) {
        guard let state = mirror.ownPlaces?[id]?.state, video == nil || (state.videoID ?? id) == video, (state.lastWatchedDate?.timeIntervalSince1970 ?? 0) * 1000 < at else { return }
        mirror.ownPlaces?[id] = nil
        scheduleSave()
    }
    /// Known from this person's own devices, so it is theirs.
    func isTheirs(_ ids: some Sequence<String>) {
        guard let lent = mirror.lent, !lent.isDisjoint(with: ids) else { return }
        mirror.lent = lent.subtracting(ids)
        scheduleSave()
    }

    /// The watchlist and Continue Watching without what only Trakt or Simkl know, for a linked phone and the sync. A title the
    /// setting hides here stays in it: nobody took that off, so no other device may drop its place.
    var own: (watchlist: [MediaItem], continueWatching: [ContinueWatchingEntry]) {
        if let ownLists { return ownLists }
        let lists = (Self.bookmarks(Array(mirror.items.values)), buildContinueWatching(mirror, isTold: true) { [mirror] in mirror.playedLimit($0) })
        ownLists = lists
        return lists
    }

    private func isFinishedSeriesCheckpoint(_ record: StremioLibraryItem, limit: Double) -> Bool {
        guard record.isSeries, let coordinates = record.episodeCoordinates, coordinates.season >= 1, coordinates.episode >= 1 else { return false }
        // Only a positive duration proves how much was watched; without one the watched flag decides.
        if let ratio = record.state.ratio { return ratio >= limit }
        return record.state.flaggedWatched > 0
    }

    /// Upstream's membership rule for a library record (without the external-tracker branches).
    private func isContinueWatchingMember(_ record: StremioLibraryItem, resume: StremioResumePoint?, limit: Double) -> Bool {
        let state = record.state
        let local = resume?.position ?? 0
        if record.removed, state.timeOffset <= 0, local <= 0 { return false }
        let finishedByRatio = (state.ratio ?? 0) >= limit
        if record.type == "movie", state.flaggedWatched > 0 || finishedByRatio { return false }
        if state.timeOffset > 0 { return true }
        if record.isSeries, let coordinates = record.episodeCoordinates, coordinates.season > 0, coordinates.episode > 0,
           state.flaggedWatched == 0 { return true }
        if state.flaggedWatched > 0 { return false }
        guard local > 0, let resume else { return false }
        if resume.duration > 0, resume.position / resume.duration >= limit { return false }
        return true
    }

    private func nextVideo(after record: StremioLibraryItem, in library: StremioLibraryMirror, isTold: Bool) -> StremioVideoRef? {
        guard let videos = library.videos[record.id], let current = record.state.videoID,
              let index = videos.firstIndex(where: { $0.id == current }) else { return nil }
        let watched = library.watched[record.id] ?? []
        let left = videos[(index + 1)...].filter { $0.season >= 1 && $0.isReleased && !watched.contains($0.id) }
        // With only filler left the show leaves this row, but nobody took it off: other devices keep their place.
        return left.first { !SkipFiller.skips($0.id) } ?? (isTold ? left.first : nil)
    }

    private func buildContinueWatching(_ library: StremioLibraryMirror, isTold: Bool = false, rule: ((StremioLibraryItem) -> Double)? = nil) -> [ContinueWatchingEntry] {
        let now = Date()
        var entries: [(at: Date, entry: ContinueWatchingEntry)] = []
        for record in library.items.values where !record.isDeleted && record.type != "other" && !record.id.hasPrefix("iptv:") {
            let state = record.state
            let resume = library.resume[state.videoID ?? record.id]
            let resumeDate = resume.map { Date(timeIntervalSince1970: $0.at) }
            // Real playback time first; `_mtime` only when nothing else exists, since maintenance moves it too.
            let playedAt = [state.lastWatchedDate, resumeDate].compactMap { $0 }.max()
            let at = playedAt ?? record.modified ?? .distantPast
            if let dismissed = library.dismissed[record.id], dismissed >= (playedAt ?? .distantPast).timeIntervalSince1970 * 1000 { continue }

            let limit = rule?(record) ?? library.finishedRatio(record)
            // Filler noted as up next, by an older Pier or before filler was skipped, gives way like one that was finished.
            let isPassed = !isTold && state.isQueued && resume == nil && state.videoID.map { video in SkipFiller.skips(video) && library.videos[record.id]?.contains { $0.id == video } == true } == true
            if isPassed || isFinishedSeriesCheckpoint(record, limit: limit) {
                guard now.timeIntervalSince(at) <= Self.upNextWindow, let next = nextVideo(after: record, in: library, isTold: isTold) else { continue }
                entries.append((at, ContinueWatchingEntry(item: record.mediaItem, episodeID: next.id, season: next.season, episode: next.number,
                                                           progress: 0, position: 0, duration: 0, lastWatched: playedAt, isUpNext: true)))
                continue
            }
            guard isContinueWatchingMember(record, resume: resume, limit: limit) else { continue }
            let noted = state.timeOffset > 0 && !state.isQueued
            let position = noted ? Double(state.timeOffset) / 1000 : (resume?.position ?? 0)
            let duration = noted ? Double(state.duration) / 1000 : (resume?.duration ?? 0)
            let coordinates = record.isSeries ? record.episodeCoordinates : nil
            entries.append((at, ContinueWatchingEntry(
                item: record.mediaItem, episodeID: record.isSeries && state.videoID != record.id ? state.videoID : nil,
                season: coordinates?.season, episode: coordinates?.episode,
                progress: duration > 0 ? min(1, max(0, position / duration)) : 0,
                position: position, duration: duration, lastWatched: playedAt, isUpNext: state.isQueued && resume == nil)))
        }
        return entries.sorted { $0.at > $1.at }.map(\.entry)
    }
}
