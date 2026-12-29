import Foundation

/// Finished titles on their way to Trakt, Simkl, AniList and MyAnimeList. One goes in before it is sent and leaves when the
/// service has it, so an answer that never came, a closed app or a dead connection loses nothing. Kept per profile.
struct TrackerOutbox: Codable, Equatable {
    enum Service: String, Codable, CaseIterable {
        case trakt, simkl, aniList, mal
        /// These keep one number per title: how far the viewer is.
        var isList: Bool { self == .aniList || self == .mal }
    }

    /// Enough of a title to name it to a service later.
    struct Title: Codable, Equatable {
        var id: String
        var type: MediaType
        var name: String
        var year: Int?
        var imdb: String?
        var tmdb: Int?
        var kitsu: Int?
        var mal: Int?
        var video: String?
        var season: Int?
        var number: Int?

        init(_ item: MediaItem, _ episode: Episode?) {
            id = item.id; type = item.type; name = item.title; year = item.year
            imdb = item.imdbID; tmdb = item.tmdbID; kitsu = item.kitsuID; mal = item.malID
            video = episode?.id; season = episode?.season; number = episode?.number
        }

        var item: MediaItem {
            MediaItem(id: id, type: type, title: name, year: year, imdbID: imdb, tmdbID: tmdb, kitsuID: kitsu, malID: mal)
        }
        var episode: Episode? {
            guard let video, let season, let number else { return nil }
            return Episode(id: video, title: "", season: season, number: number)
        }
        /// Told by the show's own season and number, which have to be looked up first.
        var isLookedUp: Bool { item.isAnimeID && number != nil }
        func isSame(as other: Title) -> Bool { id == other.id && season == other.season && number == other.number }
    }

    struct Item: Codable, Equatable {
        var service: Service
        /// The account it was watched for. Another person's account never gets it.
        var owner: String?
        var title: Title
        /// When it was really watched.
        var at: Date
        /// Ticked by hand, which counts even with scrobbling off.
        var byHand = false
        /// Times the service didn't know the title.
        var misses = 0
    }

    /// What came of telling a service.
    enum Answer: Equatable {
        case done
        /// The service wasn't reached or is having trouble.
        case later
        /// Saying it again would only be refused again.
        case refused
        /// No name for the title at this service.
        case unknown
        /// The place that knows the title's number wasn't reached. The service itself may be fine, and this wasn't a try.
        case unreached

        init(_ error: Error) { self = TrackerOutbox.canRetry(error) ? .later : .refused }
    }

    private(set) var items: [Item] = []

    init(items: [Item] = []) { self.items = items }

    /// Settings have little room on tvOS.
    static let limit = 200
    static let keeps: TimeInterval = 90 * 86_400
    static let maxMisses = 10

    mutating func add(_ new: Item, now: Date = Date()) {
        if new.service.isList, let held = items.first(where: { $0.service == new.service && $0.owner == new.owner && $0.title.id == new.title.id }) {
            if (held.title.number ?? 0) > (new.title.number ?? 0) { return }
            items.removeAll { $0 == held }
        }
        items.removeAll { $0.service == new.service && $0.owner == new.owner && $0.title.isSame(as: new.title) }
        items.append(new)
        items = Array(items.filter { now.timeIntervalSince($0.at) < Self.keeps }.suffix(Self.limit))
    }

    mutating func settle(_ item: Item, _ answer: Answer) {
        guard let place = items.firstIndex(of: item) else { return }
        switch answer {
        case .done, .refused: items.remove(at: place)
        case .later, .unreached: break
        case .unknown:
            items[place].misses += 1
            if items[place].misses >= Self.maxMisses { items.remove(at: place) }
        }
    }

    /// Marked unwatched. No episode: the whole title.
    mutating func takeBack(_ title: Title) {
        items.removeAll { $0.title.id == title.id && (title.number == nil || $0.title.isSame(as: title)) }
    }

    /// Signed out.
    mutating func forget(_ service: Service) { items.removeAll { $0.service == service } }

    static func canRetry(_ error: Error) -> Bool {
        let status: Int
        switch error {
        case let error as TraktAPI.Failure: status = error.status
        case let error as SimklAPI.Failure: status = error.status
        case let error as AnimeListFailure: status = error.status
        default: return true
        }
        // 0: no session just then. 401: signed out by the service. 412: Simkl refused this app for a while.
        return [0, 401, 408, 412, 429].contains(status) || status >= 500
    }
}

extension SettingKey where Value == TrackerOutbox {
    static let trackerOutbox = SettingKey("trackers.outbox", default: TrackerOutbox())
}

/// Sends finished titles, and those that are still waiting.
@MainActor
final class TrackerSender {
    static let shared = TrackerSender()
    typealias Item = TrackerOutbox.Item
    typealias Answer = TrackerOutbox.Answer

    /// How a waiting title reaches its service; the tests put their own here.
    var tell: @MainActor (Item) async -> Answer = TrackerSender.tellService
    var takeBack: @MainActor (Item) async -> Void = TrackerSender.takeBackFromService
    /// The account signed in to a service, or nil when it takes nothing now.
    var account: @MainActor (TrackerOutbox.Service, _ byHand: Bool) -> Account? = TrackerSender.signedIn
    /// Trakt and Simkl take one change a second, AniList 30 requests a minute.
    var pause: (TrackerOutbox.Service) -> Duration = { $0.isList ? .seconds(2) : .seconds(1.1) }

    struct Account: Equatable { var name: String? }

    /// Titles whose first request is still out, and the waiting one that is being sent.
    private var onTheirWay: [Item] = []
    private var sending: Item?
    /// What was finished and marked unwatched since the first of those went, in order. The newest counts. No service: for all.
    private var wishes: [(title: TrackerOutbox.Title, service: TrackerOutbox.Service?, at: Date?)] = []
    /// An anime episode has two names: the entry's own, as it is played, and the show's, as Trakt has it.
    private var names: [(entry: TrackerOutbox.Title, show: TrackerOutbox.Title)] = []
    private var isSending = false
    /// The last change on its way per service and title. The next one about the same title waits for it, so a tick and an untick
    /// right after each other arrive in the order they were made.
    private var turns: [String: (id: UUID, done: Task<Void, Never>)] = [:]

    /// The turn is taken now, not when the returned task starts.
    private func inTurn<T: Sendable>(_ service: TrackerOutbox.Service, _ title: TrackerOutbox.Title, _ work: @escaping @MainActor () async -> T) -> Task<T, Never> {
        let key = service.rawValue + "|" + title.id, id = UUID()
        let ids = Set([title.id] + names.filter { $0.entry.id == title.id }.map(\.show.id) + names.filter { $0.show.id == title.id }.map(\.entry.id))
        let before = ids.compactMap { turns[service.rawValue + "|" + $0]?.done }
        let task = Task {
            for one in before { await one.value }
            return await work()
        }
        turns[key] = (id, Task {
            _ = await task.value
            if turns[key]?.id == id { turns[key] = nil }
        })
        return task
    }

    /// `work` uses the account that is signed in when its turn comes. With another profile open by then nothing is sent (BUG 987).
    private static func forWhomItIs<T>(else nothing: T, _ work: @escaping @MainActor () async -> T) -> @MainActor () async -> T {
        let profile = AppSettings.shared.activeProfileID
        return { AppSettings.shared.activeProfileID == profile ? await work() : nothing }
    }

    /// The same episode under its show's name.
    func isSame(_ item: MediaItem, _ episode: Episode, _ show: MediaItem, _ there: Episode) {
        let new = (entry: TrackerOutbox.Title(item, episode), show: TrackerOutbox.Title(show, there))
        names.removeAll { $0.entry.isSame(as: new.entry) }
        names = Array(names.suffix(100)) + [new]
    }
    /// Whether `title`, or the whole show when it has no number, is what `other` is about, under either name.
    private func isAbout(_ title: TrackerOutbox.Title, _ other: TrackerOutbox.Title) -> Bool {
        let own = [title] + names.filter { $0.entry.isSame(as: title) }.map(\.show)
        let its = [other] + names.filter { $0.entry.isSame(as: other) }.map(\.show)
        return own.contains { a in its.contains { a.id == $0.id && (a.number == nil || a.isSame(as: $0)) } }
    }
    /// It was marked unwatched after it went, and not finished again since.
    private func isTakenBack(_ entry: Item) -> Bool {
        guard let own = wishes.lastIndex(where: { $0.service == entry.service && $0.at == entry.at && $0.title == entry.title }) else { return false }
        let last = wishes[(own + 1)...].last { ($0.service ?? entry.service) == entry.service && isAbout($0.title, entry.title) }
        return last.map { $0.at == nil } ?? false
    }

    /// Takes a title off a service's history, after what was sent about it before.
    @discardableResult
    func remove(_ item: MediaItem, _ episode: Episode?, from service: TrackerOutbox.Service, _ work: @escaping @MainActor () async -> Void) -> Task<Void, Never> {
        inTurn(service, .init(item, episode), Self.forWhomItIs(else: (), work))
    }

    private var box: TrackerOutbox {
        get { AppSettings.shared[.trackerOutbox] }
        set { if newValue != AppSettings.shared[.trackerOutbox] { AppSettings.shared[.trackerOutbox] = newValue } }
    }

    /// A title was finished: `first` tells the service now, and the outbox does if that fails. `isOver` is called when that was
    /// tried, also when somebody else was watching by then and nothing was sent.
    @discardableResult
    func finished(_ item: MediaItem, _ episode: Episode?, for service: TrackerOutbox.Service, byHand: Bool = false, at: Date = Date(),
                  isOver: @escaping @MainActor () -> Void = {}, first: @escaping () async -> Answer) -> Task<Void, Never>? {
        guard let account = account(service, byHand) else { return nil }
        let entry = Item(service: service, owner: account.name, title: .init(item, episode), at: at, byHand: byHand)
        box.add(entry)
        onTheirWay.append(entry)
        wishes.append((entry.title, service, at))
        let profile = AppSettings.shared.activeProfileID
        let tell = Self.forWhomItIs(else: Answer.later, first)
        let turn = inTurn(service, entry.title) {
            defer { isOver() }
            return await tell()
        }
        return Task {
            let answer = await turn.value
            onTheirWay.removeAll { $0 == entry }
            guard await settle(entry, answer, profile: profile), answer == .done else { return }
            await sendWaiting()     // The connection works, so the rest can go too.
        }
    }

    /// Marked unwatched on this TV.
    func unwatched(_ item: MediaItem, _ episode: Episode?) {
        let title = TrackerOutbox.Title(item, episode)
        if !onTheirWay.isEmpty || sending != nil { wishes.append((title, nil, nil)) }
        var new = box
        new.takeBack(title)
        for entry in new.items where isAbout(title, entry.title) { new.takeBack(entry.title) }
        box = new
    }
    func signedOut(_ service: TrackerOutbox.Service) { box.forget(service) }

    /// Oldest first; a service that can't be reached is left alone until the next time.
    func sendWaiting() async {
        guard !isSending, !box.items.isEmpty else { return }
        isSending = true
        defer { isSending = false }
        let profile = AppSettings.shared.activeProfileID
        var down: Set<TrackerOutbox.Service> = [], canLookUp = true
        for entry in box.items where !down.contains(entry.service) {
            // One lookup that isn't answered is enough for now.
            if !canLookUp, entry.service == .trakt, entry.title.isLookedUp { continue }
            guard AppSettings.shared.activeProfileID == profile else { return }
            // Marked unwatched, finished again or signed out since the first one went.
            guard box.items.contains(entry), !onTheirWay.contains(entry), belongs(entry) else { continue }
            sending = entry
            wishes.append((entry.title, entry.service, entry.at))
            let answer = await inTurn(entry.service, entry.title, Self.forWhomItIs(else: .later) { await self.tell(entry) }).value
            sending = nil
            guard await settle(entry, answer, profile: profile) else { return }
            if answer == .unreached { canLookUp = false }
            if answer == .later { down.insert(entry.service) }
            try? await Task.sleep(for: pause(entry.service))
        }
    }

    /// An account whose name wasn't known yet is still the same one: signing out empties the outbox.
    private func belongs(_ entry: Item) -> Bool {
        account(entry.service, entry.byHand).map { entry.owner == nil || $0.name == entry.owner } ?? false
    }

    /// False when another profile is on: what was sent for the first one then stays noted, and is looked up before it goes again.
    private func settle(_ entry: Item, _ answer: Answer, profile: String) async -> Bool {
        let wasTakenBack = isTakenBack(entry)
        if onTheirWay.isEmpty, sending == nil { wishes = [] }
        guard AppSettings.shared.activeProfileID == profile else { return false }
        // Another account signed in meanwhile, so the request was dropped on the way.
        guard belongs(entry) else { return true }
        box.settle(entry, answer)
        if wasTakenBack, answer == .done {
            await inTurn(entry.service, entry.title) { await self.takeBack(entry) }.value
        }
        return true
    }

    // MARK: The services

    static func signedIn(_ service: TrackerOutbox.Service, byHand: Bool) -> Account? {
        let settings = AppSettings.shared
        switch service {
        case .trakt: return TraktAPI.session.flatMap { byHand || settings[.traktScrobbleEnabled] ? Account(name: $0.username) : nil }
        case .simkl: return SimklAPI.session.flatMap { settings[.simklScrobbleEnabled] ? Account(name: $0.username) : nil }
        case .aniList: return AniListAPI.session.flatMap { settings[.aniListSyncEnabled] ? Account(name: String($0.userID)) : nil }
        case .mal: return MALAPI.session.flatMap { settings[.malSyncEnabled] ? Account(name: $0.username) : nil }
        }
    }

    static func tellService(_ entry: Item) async -> Answer {
        let item = entry.title.item, episode = entry.title.episode
        switch entry.service {
        case .trakt: return await TraktService.shared.record(item, episode: episode, at: entry.at)
        case .simkl:
            do { return try await SimklService.shared.record(item, episode: episode, at: entry.at) ? .done : .refused } catch { return Answer(error) }
        case .aniList:
            guard let target = AnimeListTarget(item: item, episode: episode) else { return .refused }
            return await AniListService.shared.markWatched(target).answer
        case .mal:
            guard let target = AnimeListTarget(item: item, episode: episode) else { return .refused }
            return await MALService.shared.markWatched(target).answer
        }
    }

    /// It was marked unwatched while it was being sent. The lists never go down by themselves, so they are left as they are.
    /// Simkl isn't told about a film: it would take it out of the person's library altogether, watchlist entry included,
    /// and nobody was asked about that. The film can come back from Simkl for it.
    static func takeBackFromService(_ entry: Item) async { await takeBackFromService(entry, remove: removeFromService) }

    /// `remove` is what calls the service; the tests put their own here.
    static func takeBackFromService(_ entry: Item, remove: (TrackerOutbox.Service, MediaItem, [Episode]) async -> Void) async {
        let episodes = entry.title.episode.map { [$0] } ?? []
        switch entry.service {
        case .trakt: await remove(.trakt, entry.title.item, episodes)
        case .simkl:
            guard entry.title.type != .movie, !episodes.isEmpty else { return }
            await remove(.simkl, entry.title.item, episodes)
        case .aniList, .mal: break
        }
    }

    private static func removeFromService(_ service: TrackerOutbox.Service, _ item: MediaItem, _ episodes: [Episode]) async {
        switch service {
        case .trakt: await TraktService.shared.removeFromHistory(item, episodes: episodes)
        case .simkl: await SimklService.shared.removeFromHistory(item, episodes: episodes)
        case .aniList, .mal: break
        }
    }
}
