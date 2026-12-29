import Foundation

/// Titles finished or set to not watched that a tracker couldn't be told about, such as on a plane. They go out once
/// there is a connection, the finished ones with the time they were really watched. Per title only the latest counts.
struct TrackerOutbox: Codable, Equatable {
    enum Service: String, Codable, CaseIterable {
        case trakt, simkl, aniList, myAnimeList
        /// Holds one number for a whole show, how far it was watched, instead of a tick for each episode.
        var countsUp: Bool { self == .aniList || self == .myAnimeList }
    }
    struct Item: Codable, Equatable {
        var service: Service
        var target: TrackerTarget
        var at: Date
        /// True for one set to not watched.
        var isUnwatched: Bool?
        /// Whose account it was. Nobody else's hears of it.
        var account: String?
    }

    /// A title put on Trakt's watchlist or taken off it here, until Trakt has heard of it. Per title only the latest counts.
    struct ListChange: Codable, Equatable {
        var id: String
        var imdb: String?
        var tmdb: Int?
        var isMovie: Bool
        var on: Bool
        var at: Date
        var account: String?

        init?(_ meta: MetaItem, on: Bool, at: Date = Date(), account: String?) {
            guard ["movie", "series", "anime"].contains(meta.type) else { return nil }
            let parts = meta.id.split(separator: ":").map(String.init), head = parts.first ?? ""
            if TrackerTarget.isImdb(head) { imdb = head }
            else if TrackerTarget.isImdb(meta.imdbId) { imdb = meta.imdbId }
            else if head == "tmdb", let n = parts.dropFirst().compactMap({ Int($0) }).first { tmdb = n }
            else { return nil }
            (id, isMovie, self.on, self.at, self.account) = (meta.id, meta.type == "movie", on, at, account?.lowercased())
        }

        /// The title of this row of Trakt's list.
        func isAbout(_ row: [String: Any]) -> Bool {
            guard (row["type"] as? String == "movie") == isMovie, let node = row[isMovie ? "movie" : "show"] as? [String: Any],
                  let ids = node["ids"] as? [String: Any] else { return false }
            if let imdb { return (ids["imdb"] as? String)?.lowercased() == imdb.lowercased() }
            return tmdb != nil && ids["tmdb"] as? Int == tmdb
        }
    }

    private(set) var items: [Item] = []
    /// Nil in what an earlier version wrote.
    private var lists: [ListChange]?
    var listChanges: [ListChange] { lists ?? [] }
    var isEmpty: Bool { items.isEmpty && listChanges.isEmpty }
    private static let key = "trackers.outbox"
    private static let limit = 400
    private static let keeps: TimeInterval = 90 * 86_400

    mutating func add(_ service: Service, _ target: TrackerTarget, at: Date, isUnwatched: Bool = false, account: String? = nil) {
        add(service, [target], at: at, isUnwatched: isUnwatched, account: account)
    }
    /// What was finished is only kept up to a number. A "not watched" always is: dropped, the title would stay watched there.
    mutating func add(_ service: Service, _ targets: [TrackerTarget], at: Date, isUnwatched: Bool, account: String?) {
        remove(service, keys: Set(targets.map(\.key)))
        items += targets.map { Item(service: service, target: $0, at: at, isUnwatched: isUnwatched ? true : nil, account: account?.lowercased()) }
        items.removeAll { at.timeIntervalSince($0.at) >= Self.keeps }
        var over = items.count { $0.service == service && $0.isUnwatched != true } - Self.limit
        items.removeAll { item in
            guard over > 0, item.service == service, item.isUnwatched != true else { return false }
            over -= 1
            return true
        }
    }

    mutating func add(_ change: ListChange) {
        let kept = listChanges.filter { $0.id != change.id && change.at.timeIntervalSince($0.at) < Self.keeps } + [change]
        lists = Array(kept.suffix(Self.limit))
    }
    /// Sent, or not wanted any more. One changed again meanwhile stays.
    mutating func sent(_ change: ListChange) { lists?.removeAll { $0 == change } }

    /// Watched again since.
    mutating func removeUnwatched(_ keys: Set<String>) { items.removeAll { $0.isUnwatched == true && keys.contains($0.target.key) } }
    /// Someone else may be signed in to the service now. A "not watched" that doesn't say whose it was isn't risked.
    mutating func keepOnly(_ service: Service, of account: String?) {
        guard let account = account?.lowercased() else { return }
        items.removeAll { $0.service == service && ($0.account.map { $0 != account } ?? ($0.isUnwatched == true)) }
        if service == .trakt { lists?.removeAll { $0.account.map { $0 != account } ?? !$0.on } }
    }

    /// Marked unwatched since, or signed out of the service (`keys` nil).
    mutating func remove(_ service: Service, keys: Set<String>? = nil) {
        items.removeAll { $0.service == service && (keys?.contains($0.target.key) ?? true) }
        if service == .trakt, keys == nil { lists = nil }
    }

    /// Sent. One that was finished again meanwhile stays. A list that counts up knows the episodes before it too, unless
    /// it said no: this one may belong to the next season there.
    mutating func sent(_ item: Item, isRefused: Bool = false) {
        items.removeAll { $0 == item || !isRefused && item.service.countsUp && $0.service == item.service && $0.account == item.account
            && $0.target.metaId == item.target.metaId && ($0.target.episode ?? 1) < (item.target.episode ?? 1) }
    }

    /// Oldest first, but the furthest episode first where only that one counts, so a show takes one request.
    var inTurn: [Item] {
        items.filter { !$0.service.countsUp } + items.filter { $0.service.countsUp }.enumerated().sorted { a, b in
            let one = a.element.target.episode ?? 1, two = b.element.target.episode ?? 1
            return one == two ? a.offset < b.offset : one > two
        }.map(\.element)
    }

    /// Worth another try later: the service wasn't reached or is having trouble. A refusal would only be refused again.
    static func canRetry(_ error: Error) -> Bool {
        if error is URLError || error is CancellationError { return true }
        guard let error = error as? TrackerError else { return false }
        if case .unreachable = error { return true }
        return error.status.map { $0 == 429 || $0 >= 500 } ?? false
    }

    static func read(_ space: ProfileSpace) -> TrackerOutbox {
        space.defaults.data(forKey: key).flatMap { try? JSONDecoder().decode(Self.self, from: $0) } ?? TrackerOutbox()
    }

    @MainActor static func update(_ space: ProfileSpace, _ change: (inout TrackerOutbox) -> Void) {
        var box = read(space)
        let before = box
        change(&box)
        guard box != before else { return }
        if box.isEmpty { space.defaults.removeObject(forKey: key) } else { space.defaults.set(try? JSONEncoder().encode(box), forKey: key) }
    }
}

/// Sends what waits in the outbox, and remembers what was last said about each title while a request is on its way.
@MainActor
final class TrackerSender {
    private var marks: [String: (at: Date, watched: Bool)] = [:]
    /// Whose outboxes are being sent. The next person's doesn't wait for the last one's to be done.
    private var sending: Set<String> = []
    /// One request to a service at a time, so what was done last also arrives last.
    private var last: [TrackerOutbox.Service: Task<Void, Never>] = [:]

    private static func name(_ key: String, _ space: ProfileSpace) -> String { space.id + "|" + key }

    /// Watched, or marked unwatched, just now.
    func note(_ keys: some Sequence<String>, watched: Bool, in space: ProfileSpace, at: Date = Date()) {
        for key in keys { marks[Self.name(key, space)] = (at, watched) }
    }
    /// Marked unwatched since then, and not watched again.
    func isTakenBack(_ key: String, since: Date, in space: ProfileSpace) -> Bool {
        marks[Self.name(key, space)].map { !$0.watched && $0.at >= since } ?? false
    }

    /// Waits for what was asked of this service before.
    private func inOrder<T: Sendable>(_ service: TrackerOutbox.Service, _ work: @escaping @MainActor () async -> T) -> Task<T, Never> {
        let before = last[service]
        let task = Task { @MainActor in
            await before?.value
            return await work()
        }
        last[service] = Task { _ = await task.value }
        return task
    }

    /// Tells a service right away. Kept for later when it can't be reached. `isAccount`: still the one this was meant for.
    @discardableResult
    func tell(_ service: TrackerOutbox.Service, _ watched: Bool, _ targets: [TrackerTarget], at: Date, in space: ProfileSpace, account: String?,
              isAccount: @escaping @MainActor () -> Bool, send: @escaping @MainActor ([TrackerTarget]) async throws -> Void) -> Task<Void, Never> {
        // Noted before it is sent: the app may close, and until it has arrived the service still says "watched".
        if !watched { TrackerOutbox.update(space) { $0.add(service, targets, at: at, isUnwatched: true, account: account) } }
        return inOrder(service) { [self] in
            guard isAccount() else { return }
            if watched {
                let targets = targets.filter { !isTakenBack($0.key, since: at, in: space) }
                guard !targets.isEmpty else { return }
                do { try await send(targets) } catch {
                    guard TrackerOutbox.canRetry(error), isAccount() else { return }
                    TrackerOutbox.update(space) { box in
                        for t in targets where !isTakenBack(t.key, since: at, in: space) { box.add(service, t, at: at, account: account) }
                    }
                }
            } else {
                let keys = Set(targets.map(\.key))
                let items = TrackerOutbox.read(space).items.filter { $0.service == service && $0.isUnwatched == true && keys.contains($0.target.key) }
                guard !items.isEmpty else { return }
                do { try await send(items.map(\.target)) } catch { if TrackerOutbox.canRetry(error) || !isAccount() { return } }
                TrackerOutbox.update(space) { box in items.forEach { box.sent($0) } }
            }
        }
    }

    /// Oldest first. `watched` sends one as it says, also a "not watched". `unwatched` is for a title that was marked
    /// unwatched while it was being sent as watched: the service may have taken the two in the wrong order.
    func send(_ space: ProfileSpace, canSend: @escaping @MainActor (TrackerOutbox.Item) -> Bool, pause: Duration = .seconds(1.1),
              watched: @escaping @MainActor (TrackerOutbox.Item) async throws -> Void, unwatched: @escaping @MainActor (TrackerOutbox.Item) async -> Void) async {
        guard sending.insert(space.id).inserted else { return }
        defer { sending.remove(space.id) }
        var down: Set<TrackerOutbox.Service> = []
        for item in TrackerOutbox.read(space).inTurn where !down.contains(item.service) {
            // Marked unwatched, finished again or signed out since the first one went.
            let end: (isDown: Bool, isRefused: Bool)? = await inOrder(item.service) { [self] in
                guard canSend(item), TrackerOutbox.read(space).items.contains(item) else { return nil }
                let start = Date()
                var isDown = false, isRefused = false
                do { try await watched(item) } catch { isDown = TrackerOutbox.canRetry(error); isRefused = !isDown }
                if item.isUnwatched != true, isTakenBack(item.target.key, since: start, in: space) { await unwatched(item) }
                return (isDown, isRefused)
            }.value
            guard let end else { continue }
            if end.isDown { down.insert(item.service); continue }
            TrackerOutbox.update(space) { $0.sent(item, isRefused: end.isRefused) }
            // Trakt takes one change a second.
            try? await Task.sleep(for: pause)
        }
    }
}
