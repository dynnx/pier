import Foundation
import Observation

/// Optional Stremio account: pulls the account's addons and library, and mirrors progress back.
@MainActor
@Observable
final class StremioAccount {
    private(set) static var shared = StremioAccount()
    static func useActiveProfile() {
        // One that is still writing goes on. Coming back meanwhile, it is taken up again: two for one profile would
        // write over each other, and the older act could arrive last.
        for account in leaving + [shared] { account.save(); account.saveApart() }
        leaving = (leaving + [shared]).filter { !$0.senders.isEmpty }
        shared = leaving.first { $0.space.id == ProfileSpace.current.id } ?? StremioAccount()
    }
    private static var leaving: [StremioAccount] = []
    @ObservationIgnored private let space: ProfileSpace
    private static let api = "https://api.strem.io/api"

    private(set) var email: String?
    private(set) var isSyncing = false
    private(set) var lastSync: Date?
    var lastError: String?
    var syncLibrary: Bool { didSet { space.defaults.set(syncLibrary, forKey: "stremio.syncLibrary") } }

    @ObservationIgnored private var authKey: String?
    /// Whose sign-in Stremio refused. What that account said and what it still has to hear is kept until somebody signs in again.
    @ObservationIgnored private var refused: String? { didSet { space.defaults.set(refused, forKey: Self.refusedKey) } }
    private static let refusedKey = "stremio.refused"
    /// What is done here is for an account, if not right now then later.
    private var hasAccount: Bool { authKey != nil || refused != nil }
    /// The account's library items exactly as last read from it or taken by it. What still waits isn't in here.
    @ObservationIgnored private var rawItems: [String: [String: Any]] = [:]
    /// The titles this account had on its list when it last answered. Only one of these can be taken off there (BUG 112).
    @ObservationIgnored private var listed: Set<String> {
        didSet { changed(.listed) }
    }
    private static let listedKey = "stremio.listed"
    private static func isListed(_ item: [String: Any]) -> Bool { item["removed"] as? Bool != true && item["temp"] as? Bool != true }
    /// Done here and not yet taken by the account, by title and in order. Kept over a restart.
    @ObservationIgnored private var waiting: [String: [StremioChange]] {
        didSet { changed(.waiting) }
    }
    private static let pendingKey = "stremio.pending", waitingKey = "stremio.waiting"
    /// What came from this person's other devices while somebody else here uses the same account, by title. It counts here, on
    /// top of what the account says, until the account changes that; the account is never told.
    @ObservationIgnored private var apart: [String: StremioChange] {
        didSet {
            guard apart != oldValue, apartSaving == nil else { return }
            // Many can come at once.
            apartSaving = Task {
                try? await Task.sleep(for: .milliseconds(250))
                if !Task.isCancelled { saveApart() }
            }
        }
    }
    @ObservationIgnored private var apartSaving: Task<Void, Never>?
    private static let apartKey = "stremio.apart"
    private func saveApart() {
        guard let task = apartSaving else { return }
        task.cancel()
        apartSaving = nil
        space.defaults.set(apart.isEmpty ? nil : try? JSONEncoder().encode(apart), forKey: Self.apartKey)
    }
    /// One write per title at a time: each starts from the record as just read.
    @ObservationIgnored private var senders: [String: Task<Void, Never>] = [:]
    /// These get their turn when one of the others is done. Hundreds of requests at once would only time out.
    @ObservationIgnored private var turns: [String] = []
    private static let mostSenders = 8

    private enum Part { case records, listed, waiting }
    @ObservationIgnored private var unsaved: Set<Part> = []
    @ObservationIgnored private var saving: Task<Void, Never>?
    @ObservationIgnored private var isTaking = false
    /// Each of these is written whole. With many titles on their way that is done a few times a second, not for every one of them.
    private func changed(_ part: Part) {
        unsaved.insert(part)
        guard isTaking || waiting.count > 20 else { return save() }
        guard saving == nil else { return }
        saving = Task {
            try? await Task.sleep(for: .milliseconds(250))
            if !Task.isCancelled { save() }
        }
    }
    func save() {
        saving?.cancel()
        saving = nil
        let parts = unsaved
        unsaved = []
        // Not for a profile that was deleted meanwhile.
        if parts.contains(.records), self === Self.shared || FileManager.default.fileExists(atPath: Storage.url(space.file("stremio-library.json")).path),
           let data = try? JSONSerialization.data(withJSONObject: Array(rawItems.values)) {
            try? data.write(to: Storage.url(space.file("stremio-library.json")), options: .atomic)
        }
        if parts.contains(.listed) { space.defaults.set(listed.sorted(), forKey: Self.listedKey) }
        if parts.contains(.waiting) {
            space.defaults.set(waiting.isEmpty ? nil : try? JSONEncoder().encode(waiting), forKey: Self.waitingKey)
            space.defaults.set(waiting.keys.sorted(), forKey: Self.pendingKey)
        }
    }
    /// Titles heard of or written since the read of the whole library began, whose record in that answer is older.
    @ObservationIgnored private var fresher: Set<String> = []
    /// The account's library arrived at least once. Until then a title that isn't known here isn't a new one.
    @ObservationIgnored private(set) var hasRead: Bool { didSet { space.defaults.set(hasRead, forKey: Self.readKey) } }
    private static let readKey = "stremio.hasRead"

    var isSignedIn: Bool { authKey != nil }

    init(_ space: ProfileSpace = .current) {
        self.space = space
        authKey = Keychain.get(space.vault("stremio.authKey"))
        email = space.defaults.string(forKey: "stremio.email")
        refused = authKey == nil ? space.defaults.string(forKey: Self.refusedKey) : nil
        syncLibrary = space.defaults.object(forKey: "stremio.syncLibrary") as? Bool ?? true
        lastSync = space.defaults.object(forKey: "stremio.lastSync") as? Date
        listed = Set(space.defaults.stringArray(forKey: Self.listedKey) ?? [])
        let known = space.defaults.data(forKey: Self.waitingKey).flatMap { try? JSONDecoder().decode([String: [StremioChange]].self, from: $0) } ?? [:]
        // An earlier version only kept which titles, not what was done.
        waiting = (space.defaults.stringArray(forKey: Self.pendingKey) ?? []).reduce(into: known) { if $0[$1] == nil { $0[$1] = [] } }
        hasRead = space.defaults.bool(forKey: Self.readKey)
        apart = space.defaults.data(forKey: Self.apartKey).flatMap { try? JSONDecoder().decode([String: StremioChange].self, from: $0) } ?? [:]
        if let data = try? Data(contentsOf: Storage.url(space.file("stremio-library.json"))),
           let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
            for item in arr { if let id = item["_id"] as? String { rawItems[id] = item } }
        }
    }

    struct APIError: LocalizedError {
        let message: String
        var code: Int?
        var errorDescription: String? { message }
        /// Stremio no longer knows this sign-in. Other trouble that only mentions a session is no reason to sign out.
        var isSignedOut: Bool { code == 1 || message.trimmingCharacters(in: .whitespaces).lowercased() == "session does not exist" }
    }

    #if DEBUG
    /// For tests: answers in Stremio's place.
    static var pretend: ((String, [String: Any]) async throws -> Any)?
    #endif

    private func call(_ path: String, _ body: [String: Any]) async throws -> Any {
        #if DEBUG
        if let pretend = Self.pretend {
            // Through JSON, as from the network: numbers there are of no fixed kind.
            return try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: try await pretend(path, body), options: .fragmentsAllowed), options: .fragmentsAllowed)
        }
        #endif
        guard let url = URL(string: "\(Self.api)/\(path)") else { throw HTTPError.badURL }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        req.timeoutInterval = 25
        let (data, _) = try await HTTP.session.data(for: req)
        guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw APIError(message: "Stremio sent an unexpected response.")
        }
        if let err = json["error"] as? [String: Any] {
            throw APIError(message: (err["message"] as? String) ?? "Stremio rejected the request.", code: err["code"] as? Int)
        }
        return json["result"] ?? NSNull()
    }

    // MARK: Session

    func signIn(email: String, password: String) async throws {
        let result = try await call("login", ["type": "Login", "email": email, "password": password, "facebook": false])
        guard let dict = result as? [String: Any], let key = dict["authKey"] as? String else {
            throw APIError(message: "Sign-in failed. Check your email and password.")
        }
        let userEmail = (dict["user"] as? [String: Any])?["email"] as? String ?? email
        if !Self.isSame(self.email ?? refused, userEmail) { forgetLibrary() }
        refused = nil
        authKey = key
        Keychain.set(key, for: space.vault("stremio.authKey"))
        self.email = userEmail
        space.defaults.set(userEmail, forKey: "stremio.email")
        AddonStore.shared.forgetRemoved()
        await sync()
    }

    /// The sign-in as `key|stremio` in the sealed sync file. The password never leaves; only the session key does.
    var sharedSession: LinkValue? {
        guard let authKey else { return nil }
        return .object(email.map { ["authKey": .string(authKey), "email": .string($0)] } ?? ["authKey": .string(authKey)])
    }
    func adoptShared(_ value: LinkValue, syncs: Bool = true) {
        guard let key = value["authKey"]?.token, key != authKey else { return }
        if !Self.isSame(email ?? refused, value["email"]?.text(200)) { forgetLibrary() }
        refused = nil
        authKey = key
        Keychain.set(key, for: space.vault("stremio.authKey"))
        email = value["email"]?.text(200)
        if let email { space.defaults.set(email, forKey: "stremio.email") } else { space.defaults.removeObject(forKey: "stremio.email") }
        if syncs { Task { await sync() } }
    }

    static func isSame(_ held: String?, _ new: String?) -> Bool {
        guard let held, let new else { return false }
        return held.trimmingCharacters(in: .whitespaces).lowercased() == new.trimmingCharacters(in: .whitespaces).lowercased()
    }
    /// What one account said, and what it still has to be told, is no business of another one's.
    private func forgetLibrary() {
        rawItems = [:]; listed = []; lastSync = nil; waiting = [:]; hasRead = false; apart = [:]
        space.defaults.removeObject(forKey: "stremio.lastSync")
        Storage.remove(space.file("stremio-library.json"))
    }
    var hasWaiting: Bool { !waiting.isEmpty }

    /// `byHand`: the person asked for it. Only then it stays, and Stremio is told: that ends this very sign-in, so not when
    /// the person's other devices were given it. Without it the sign-in is simply no good any more.
    func signOut(byHand: Bool = false) {
        let key = authKey
        authKey = nil; email = nil; refused = nil
        forgetLibrary()
        Keychain.set(nil, for: space.vault("stremio.authKey"))
        space.defaults.removeObject(forKey: "stremio.email")
        guard byHand else { return }
        let isShared = LinkCenter.shared.signedOut("key|stremio")
        if let key, !isShared { Task { _ = try? await call("logout", ["type": "Logout", "authKey": key]) } }
    }

    /// Stremio no longer takes the sign-in, and nobody here asked for that. The same account goes on where it was.
    private func wasRefused() {
        guard let email else { return signOut() }
        authKey = nil; self.email = nil; refused = email
        Keychain.set(nil, for: space.vault("stremio.authKey"))
        space.defaults.removeObject(forKey: "stremio.email")
    }

    // MARK: Sync

    static func isStale(_ last: Date?, now: Date = Date()) -> Bool { last.map { !(0..<600).contains(now.timeIntervalSince($0)) } ?? true }
    /// Launching syncs by itself; before that there is nothing to catch up with.
    private static var hasStarted = false
    /// For coming back to the app: what was watched elsewhere meanwhile. Not while something plays.
    func syncIfStale() {
        guard Self.hasStarted, PlayerPresenter.shared.current == nil, hasWaiting || Self.isStale(lastSync) else { return }
        Task { await sync() }
    }

    /// The same once the player is gone: coming back to one that stood paused reads nothing. A moment later, so that it has
    /// noted its own place first.
    static func playerClosed(after wait: Duration = .seconds(1)) async {
        try? await Task.sleep(for: wait)
        guard !OfflineMode.shared.isOn, isStale(shared.lastSync) else { return }
        shared.syncIfStale()
    }

    /// Pulls addons and library from the account and merges them into the local stores.
    func sync() async {
        Self.hasStarted = true
        guard let key = authKey, !isSyncing else { return }
        isSyncing = true
        lastError = nil
        defer {
            isSyncing = false
            // Another account came in meanwhile; it hasn't been asked yet.
            if let authKey, authKey != key, self === Self.shared { Task { await sync() } }
        }
        do {
            // Addons
            let addonResult = try await call("addonCollectionGet", ["type": "AddonCollectionGet", "authKey": key, "update": true])
            guard self === Self.shared, key == authKey else { return }     // someone else is watching now
            if let dict = addonResult as? [String: Any], let list = dict["addons"],
               let data = try? JSONSerialization.data(withJSONObject: list),
               let addons = try? JSONDecoder().decode([FailableBox<Addon>].self, from: data) {
                AddonStore.shared.merge(accountAddons: addons.compactMap(\.value), isShared: isShared)
            }
            // Library
            if syncLibrary {
                fresher = []
                let result = try await call("datastoreGet", ["authKey": key, "collection": "libraryItem", "ids": [], "all": true])
                guard self === Self.shared, key == authKey else { return }
                // Nothing at all, for an account that surely had something, is no answer.
                if let items = result as? [[String: Any]], !items.isEmpty || hasRead || !rawItems.values.contains(where: WatchSyncRules.wasThere) {
                    if !hasRead {
                        // An earlier version's own record of a title that never arrived. That title is still new.
                        let there = Set(items.compactMap { $0["_id"] as? String })
                        rawItems = rawItems.filter { there.contains($0.key) || WatchSyncRules.wasThere($0.value) }
                    }
                    hasRead = true
                    take(items.filter { !(($0["_id"] as? String).map(fresher.contains) ?? false) })
                    for id in waiting.keys.sorted() { deliver(id) }
                }
            }
            lastSync = Date()
            space.defaults.set(lastSync, forKey: "stremio.lastSync")
        } catch {
            guard key == authKey else { return }
            lastError = error.plainWords
            if (error as? APIError)?.isSignedOut == true { wasRefused() }
        }
    }

    /// Keeps the account's records and tells the library what changed there, with what still waits here on top.
    private func take(_ items: [[String: Any]]) {
        // What somebody ends or takes off in a shared account isn't told. What was done here right before that is this person's own,
        // and their other devices have to hear of it first (BUG 825).
        if isShared { LinkCenter.shared.lookNow() }
        isTaking = true
        defer {
            isTaking = false
            if waiting.count <= 20 { save() }
        }
        let before = rawItems
        var seen: [[String: Any]] = [], takenOff: [String: Date] = [:], newer: Set<String> = [], ended: [WatchSyncRules.Ended] = []
        var onList = listed
        for item in items {
            guard let id = item["_id"] as? String, WatchSyncRules.isAnswer(item, over: before[id]) else { continue }
            rawItems[id] = item
            if Self.isListed(item) { onList.insert(id) } else { onList.remove(id) }
            // Says nothing about the title, nor about the place in it.
            if Self.isAnimeRepair(item) { continue }
            var shown = item, ours = [before[id]]
            for n in (waiting[id] ?? []).indices {
                guard let change = waiting[id]?[n] else { break }
                // That has to move too, before anything is cleared.
                if change.movedTo != nil, StremioChange.isNews(item, over: ours) {
                    if let put = change.since?.first?.put(into: shown, held: before[id]) {
                        shown = put.item
                        if put.isOver { newer.insert(id) }
                    }
                    continue
                }
                ours.append(change.put(into: ours.last ?? nil, held: before[id], answer: before[id]).item)
                let put = change.put(into: shown, held: before[id], answer: item)
                shown = put.item
                // Something newer was watched elsewhere. Settled now: the next look finds that record known.
                if put.isOver { waiting[id]?[n] = change.withoutPlace; newer.insert(id) }
            }
            if let kept = apart[id] {
                let isChanged = before[id].map { Self.isListed($0) != Self.isListed(item) } ?? false
                let left = isChanged ? kept.left(list: false, place: true) : kept
                if let put = left?.put(into: shown, held: before[id], answer: item) {
                    shown = put.item
                    if put.isOver { newer.insert(id) }
                    apart[id] = put.isOver ? left?.left(list: true, place: false) : left
                } else { apart[id] = nil }
            }
            seen.append(shown)
            if !isShared, let place = StremioChange.moved(item, since: before[id]) { LibraryStore.shared.was(at: place, in: id) }
            // With the account's own time, not that of what waits here.
            if shown["removed"] as? Bool == true, let (id, at) = self.takenOff(item, before: before) { takenOff[id] = at }
            // Ended in the account itself, and still so with what waits here.
            let here = LibraryStore.shared.entry(id)?.progress, begun = here?.upNext == false ? here?.videoId : nil
            guard WatchSyncRules.ended(shown, before: before, begun: begun) != nil,
                  var end = WatchSyncRules.ended(item, before: before, begun: begun) else { continue }
            // Set to not watched here after that. It may be this device's own write, whose answer was lost.
            let at = ((item["state"] as? [String: Any])?["lastWatched"] as? String).flatMap(DateParsing.parse) ?? end.at
            if let off = LibraryStore.shared.entry(id)?.unticked?[end.videoId], off >= at { (end.finished, end.needsList) = (false, false) }
            ended.append(end)
        }
        listed = onList
        // One the answer leaves out stays known: the account never drops a title, it marks it as removed.
        changed(.records)
        let remote = seen.compactMap(Self.entry(from:))
        let times = remote.flatMap { e in e.watched.map { ($0, e.lastWatched ?? .distantPast) } }
        LibraryStore.shared.merge(remote: remote, watchedAt: Dictionary(times) { max($0, $1) }, takenOff: takenOff,
                                  ended: ended, newer: newer, isShared: isShared)
        for end in ended where end.needsList { Task { await askList(end) } }
    }

    /// Over a season's end or a gap only the show's episode list knows what comes next. Without an answer nothing is marked.
    func askList(_ end: WatchSyncRules.Ended, lookUp: (String, String) async -> MetaItem? = { await AddonStore.shared.meta(type: $0, id: $1) }) async {
        guard let key = authKey, let next = end.next, let type = LibraryStore.shared.entry(end.id)?.type else { return }
        guard let list = await lookUp(type, end.id) else { return }
        if !WatchSyncRules.isNext(next, after: end.videoId, in: list) { await AnimeFiller.learn(list) }
        guard WatchSyncRules.isNext(next, after: end.videoId, in: list), self === Self.shared, key == authKey else { return }
        // Set to not watched here meanwhile, or after that.
        if let off = LibraryStore.shared.entry(end.id)?.unticked?[end.videoId], off >= end.at { return }
        var end = end
        (end.finished, end.next) = (true, nil)
        LibraryStore.shared.merge(remote: [], watchedAt: [:], ended: [end], isShared: isShared)
    }

    /// The desktop's repair of wrong anime entries: a film or show with an anime's episode. Nobody took it off.
    private static func isAnimeRepair(_ item: [String: Any]) -> Bool {
        let video = (item["state"] as? [String: Any])?["video_id"] as? String ?? ""
        return item["removed"] as? Bool == true && (item["_id"] as? String)?.hasPrefix("tt") == true
            && ["kitsu:", "mal:", "anilist:", "anidb:"].contains(where: video.hasPrefix)
    }

    /// A title that was in the library when last seen and was taken out of it somewhere else since, and when: long ago if the
    /// account doesn't say.
    private func takenOff(_ item: [String: Any], before: [String: [String: Any]]) -> (String, Date)? {
        guard let id = item["_id"] as? String, item["removed"] as? Bool == true, listed.contains(id), let last = before[id] else { return nil }
        guard let at = (item["_mtime"] as? String).flatMap(DateParsing.parse), at.timeIntervalSince1970 > 86_400 else { return (id, .distantPast) }
        if let then = (last["_mtime"] as? String).flatMap(DateParsing.parse), at <= then { return nil }
        return (id, min(at, Date()))
    }

    private static func entry(from item: [String: Any]) -> LibraryEntry? {
        guard let id = item["_id"] as? String, let type = item["type"] as? String, let name = item["name"] as? String,
              type == "movie" || type == "series" || type == "anime" else { return nil }
        let removed = item["removed"] as? Bool ?? false
        let temp = item["temp"] as? Bool ?? false
        let state = item["state"] as? [String: Any] ?? [:]
        let offset = (state["timeOffset"] as? Double ?? 0) / 1000
        let duration = (state["duration"] as? Double ?? 0) / 1000
        let lastWatched = (state["lastWatched"] as? String).flatMap(DateParsing.parse)
        let mtime = (item["_mtime"] as? String).flatMap(DateParsing.parse) ?? Date()
        let inList = !removed && !temp
        let isSeen = isSeenFilm(id, type, state) && !(removed && !temp)
        guard inList || offset > 0 || isSeen else { return nil }
        var e = LibraryEntry(id: id, type: type, name: name)
        e.poster = item["poster"] as? String
        e.inWatchlist = inList
        e.addedAt = (item["_ctime"] as? String).flatMap(DateParsing.parse) ?? mtime
        e.lastWatched = lastWatched
        if offset > 0, duration > 0, let videoId = state["video_id"] as? String, !videoId.isEmpty {
            let (season, episode) = WatchSyncRules.episode(videoId)
            let p = WatchProgress(videoId: videoId, position: offset, duration: duration, season: season,
                                  episode: episode, episodeTitle: nil, updatedAt: lastWatched ?? mtime)
            if !LibraryStore.wasFinished(p) {
                e.progress = p
                e.positions[videoId] = p
            } else {
                e.watched.insert(videoId)
            }
        }
        if isSeen { e.watched.insert(id) }
        return e
    }

    /// A film that is marked as watched there, with or without a place, as the desktop app reads it. Anime under its own numbers
    /// goes by its episodes.
    private static func isSeenFilm(_ id: String, _ type: String, _ state: [String: Any]) -> Bool {
        type == "movie" && !["kitsu:", "mal:", "anilist:", "anidb:"].contains(where: id.hasPrefix)
            && ["flaggedWatched", "timesWatched"].contains { ((state[$0] as? NSNumber)?.doubleValue ?? 0) > 0 }
    }

    /// Mirrors what was just done with a title to the account. What doesn't get through waits.
    /// `at`: when it happened, if that wasn't just now. `arrived`: it was done on another device of this person. `isPlay`: watched here.
    func pushLibraryItem(metaId: String, _ act: StremioChange.Act = .played, at: Date? = nil, isLate: Bool = false, arrived: Bool = false, isPlay: Bool = false) {
        guard hasAccount, syncLibrary, var e = LibraryStore.shared.entry(metaId), e.type == "movie" || e.type == "series" else { return }
        if arrived, isShared {
            let change = StremioChange(e, act, at: at ?? Date(), isLate: true)
            apart[metaId] = apart[metaId]?.followed(by: change) ?? change
            // What the account, or another device, still has under the number doesn't bring it back here.
            if act != .played, act != .listed || !e.inWatchlist {
                for number in LibraryStore.shared.numbers(of: e) where apart[number] != nil || rawItems[number].flatMap(Self.entry) != nil {
                    apart[number] = apart[number]?.followed(by: change.under(number)) ?? change.under(number)
                }
            }
            return
        }
        let kept = apart[metaId], numbers = apart.isEmpty ? [] : LibraryStore.shared.numbers(of: e)
        if act != .listed {
            // Only what was done here goes out, not what arrived along with it.
            for kept in [kept].compactMap({ $0 }) + numbers.compactMap({ apart[$0]?.under(metaId) }) {
                if kept.changesList { e.inWatchlist = false }
                if kept.isAt(e.progress) { e.progress = nil }
            }
        }
        var change = StremioChange(e, act, at: at ?? Date(), isLate: isLate)
        // This person's place is kept here only: the one in the account is the other one's, whatever is marked or cleared here (BUG 884).
        let isTheirs = !isPlay && change.leaves(soon(metaId), kept: kept?.place, act: act, isShared: isShared)
        if let kept {
            // Its own place went on, and the account isn't told where.
            let isMoved = change.settles(kept.place), own = isTheirs && isMoved ? kept.followed(by: change) : kept
            apart[metaId] = own.left(list: act != .listed, place: isTheirs || !(isPlay || isMoved))
        }
        if isTheirs { (change.place, change.lastWatched) = (nil, nil) }
        // One of the person's other devices took the place away: an older app may have put it under the number too.
        let isDropped: Bool = if arrived, case .ended = act { true } else { false }
        if act.takesOff(e) || isDropped { lookAgain(e, act, change) }
        // Refused as older than a removal, but it is this device's own place too: the account has it, so there is nothing to tell.
        // Each write is read again and refused again, so it went out over and over (BUG 938).
        if isDropped || isTheirs, hasAll(of: change) { return }
        push(change)
    }
    /// Whether the account's record, with what is already on its way there, stays the same with this in it.
    private func hasAll(of change: StremioChange) -> Bool {
        guard rawItems[change.id] != nil, let soon = soon(change.id) else { return false }
        return (change.put(into: soon, held: soon).item as NSDictionary) == (soon as NSDictionary)
    }
    /// The account's record as it will be with what is on its way there. Nil while it isn't known; without one it is empty.
    private func soon(_ id: String) -> [String: Any]? {
        guard let held = rawItems[id] else { return hasRead ? ["state": [String: Any]()] : nil }
        return (waiting[id] ?? []).reduce(held) { $1.put(into: $0, held: held, answer: held).item }
    }
    /// Whether the account has the title at this episode. With somebody else on the same account that place may be theirs.
    func isAt(_ id: String, _ video: String) -> Bool {
        guard hasAccount, syncLibrary, !isShared, let state = soon(id)?["state"] as? [String: Any] else { return false }
        return state["video_id"] as? String == video && ((state["timeOffset"] as? NSNumber)?.doubleValue ?? 0) > 0
    }
    /// Whether the account, as it was last seen or written, is at this episode of a title.
    func wasTold(_ id: String, _ video: String) -> Bool { (rawItems[id]?["state"] as? [String: Any])?["video_id"] as? String == video }
    /// A device that hasn't heard that the title moved may still have written under the number. What is taken off now has to win
    /// over that too.
    private func lookAgain(_ e: LibraryEntry, _ act: StremioChange.Act, _ change: StremioChange) {
        guard !e.id.hasPrefix("tmdb:") else { return }
        for number in LibraryStore.shared.numbers(of: e) {
            if let kept = apart[number] {
                // It stays there for the other person. Only what is taken off goes under the number too, with what had arrived for it.
                let there = change.under(number)
                apart[number] = kept.left(list: act != .listed, place: !there.settles(kept.place))
                if rawItems[number] != nil, waiting[number]?.last?.movedTo == nil { push(there) }
                continue
            }
            guard rawItems[number] != nil else { continue }
            var old = e
            old.id = number
            move(old, to: e.id)
        }
    }
    /// Whether somebody else on this device uses the same account.
    var isShared: Bool {
        guard hasAccount else { return false }
        return ProfileStore.shared.profiles.contains { profile in
            guard profile.id != space.id else { return false }
            let other = ProfileSpace(id: profile.id), otherKey = Keychain.get(other.vault("stremio.authKey"))
            return Self.isSame(other.defaults.string(forKey: "stremio.email") ?? (otherKey == nil ? other.defaults.string(forKey: Self.refusedKey) : nil), email ?? refused)
                || authKey != nil && otherKey == authKey
        }
    }
    func isApart(_ id: String) -> Bool { apart[id] != nil }
    private func push(_ change: StremioChange) {
        if senders[change.id] == nil, let last = waiting[change.id]?.last {
            waiting[change.id] = [last.followed(by: change)]
        } else {
            waiting[change.id, default: []].append(change)
        }
        for (old, queue) in waiting where queue.last?.movedTo == change.id { waiting[old]?[queue.count - 1].add(change) }
        deliver(change.id)
    }

    /// What the account has of a title, with what still waits here.
    /// `here`: as it counts on this device.
    func copy(of id: String, here: Bool = false) -> LibraryEntry? {
        guard hasAccount, syncLibrary else { return nil }
        let held = rawItems[id]
        let changes = (waiting[id] ?? []) + (here && held != nil ? [apart[id]].compactMap { $0 } : [])
        return changes.reduce(held) { $1.put(into: $0, held: held, answer: held).item }.flatMap(Self.entry)
    }
    /// The title is kept under `own` now. What has to be told about that comes first: the old record is cleared after it.
    func move(_ e: LibraryEntry, to own: String) {
        guard hasAccount, syncLibrary, waiting[e.id]?.last?.movedTo == nil else { return }
        // A film and a show may have the same number.
        if let type = rawItems[e.id]?["type"] as? String, (type == "movie") != (e.type == "movie") { return }
        // Of these the account isn't told.
        if let type = LibraryStore.shared.entry(own)?.type, type != "movie", type != "series" { return }
        push(StremioChange(e, .moved(to: own), at: Date()))
    }

    private func deliver(_ id: String) {
        guard let key = authKey, senders[id] == nil else { return }
        guard senders.count < Self.mostSenders else {
            if !turns.contains(id) { turns.append(id) }
            return
        }
        senders[id] = Task {
            await send(id, key: key)
            senders[id] = nil
            if waiting[id] == nil { for (old, queue) in waiting where queue.first?.movedTo == id { deliver(old) } }
            while senders.count < Self.mostSenders, !turns.isEmpty { deliver(turns.removeFirst()) }
        }
    }

    private func finishFirst(_ id: String) {
        let left = (waiting[id] ?? []).dropFirst()
        waiting[id] = left.isEmpty ? nil : Array(left)
    }

    /// Reads the title, puts in the one thing that was done, and writes it back; then the next. Without an answer that can
    /// be built on nothing is written, and it is tried again with the next sync.
    private func send(_ id: String, key: String) async {
        // "Not known yet" isn't "new".
        if !hasRead, self === Self.shared { await sync() }
        while hasRead, key == authKey, syncLibrary, let queue = waiting[id] {
            guard let change = queue.first else {
                guard self === Self.shared else { break }
                waiting[id] = LibraryStore.shared.entry(id).map {
                    let act: StremioChange.Act = $0.hiddenFromContinue ? .hidden : .played
                    var change = StremioChange($0, act, at: $0.lastTouched, isLate: true)
                    if change.leaves(rawItems[id], kept: apart[id]?.place, act: act, isShared: isShared) { (change.place, change.lastWatched) = (nil, nil) }
                    return [change]
                }
                continue
            }
            if let own = change.movedTo, waiting[own] != nil { break }
            guard let answer = try? await call("datastoreGet", ["authKey": key, "collection": "libraryItem", "ids": [id], "all": false]) as? [[String: Any]],
                  key == authKey else { break }
            let held = rawItems[id], now = answer.first { $0["_id"] as? String == id }
            if let now { guard WatchSyncRules.isAnswer(now, over: held) else { break } } else if held != nil { break }
            if now == nil, change.movedTo != nil { finishFirst(id); continue }
            let isNews = change.movedTo != nil && now.map { StremioChange.isNews($0, over: [held]) } ?? false
            var (item, isOver) = change.put(into: now, held: held)
            let isHere = self === Self.shared
            if let now, isHere {
                fresher.insert(id)
                take([now])
            }
            // What was new there is in the library now, and on its way to the account under the other id.
            if isNews { if isHere { continue } else { break } }
            if isOver || change.movedTo != nil, let now, (item as NSDictionary) == (now as NSDictionary) {
                finishFirst(id)
                continue
            }
            item["_mtime"] = StremioChange.time(max(Date(), now.flatMap(WatchSyncRules.changed)?.addingTimeInterval(0.001) ?? .distantPast))
            guard (try? await call("datastorePut", ["authKey": key, "collection": "libraryItem", "changes": [item]])) != nil, key == authKey else { break }
            if !isHere, let held {
                // Somebody else is watching: what other devices did is still to be told, only this act is known.
                item = change.put(into: held, held: held).item
                item["_mtime"] = held["_mtime"]
            }
            rawItems[id] = item
            fresher.insert(id)
            // Not for a profile that was deleted meanwhile.
            if isHere || FileManager.default.fileExists(atPath: Storage.url(space.file("stremio-library.json")).path) {
                changed(.records)
                // The account took it, so that is what it has now.
                if Self.isListed(item) { listed.insert(id) } else { listed.remove(id) }
            }
            finishFirst(id)
        }
        // Several that wait go as one.
        if key == authKey, let queue = waiting[id], let first = queue.first {
            var left = queue.dropFirst().reduce(first) { $0.followed(by: $1) }
            left.isLate = left.movedTo == nil
            waiting[id] = [left]
        }
    }
}
