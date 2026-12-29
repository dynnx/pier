import XCTest

/// BUG 988: what Trakt, Simkl, AniList and MyAnimeList hear of a film goes to whoever watched it, also when somebody else
/// takes over before it is on its way. What decides that and what waits in line are the app's own code.
@MainActor
final class WhoseAccountTests: XCTestCase {
    private let hub = TrackerHub.shared
    private static var run = 0

    override func setUp() async throws {
        Self.run += 1
        Net.seen = []; Net.wait = [:]; Net.isDown = false
        People.signedIn = ["mum", "dad"]
        for who in ["mum", "dad", "kid"] { space(who).defaults.removePersistentDomain(forName: space(who).suite) }
        open("mum")
    }
    override func tearDown() async throws {
        for who in ["mum", "dad", "kid"] { space(who).defaults.removePersistentDomain(forName: space(who).suite) }
    }
    private func space(_ who: String) -> ProfileSpace { ProfileSpace(id: who) }
    /// As `ProfileStore.reopenStores` does: everybody's stores are new ones, all at once.
    private func open(_ who: String) {
        ProfileSpace.current = space(who)
        TraktStore.useActiveProfile(); SimklStore.useActiveProfile(); AniListStore.useActiveProfile(); MALStore.useActiveProfile()
    }
    private func rest(_ seconds: Double = 0.2) async { try? await Task.sleep(for: .seconds(seconds)) }
    /// Its own title each time: what was said about one is remembered.
    private func film(_ n: Int = 1) -> MediaRef { let id = "tt\(Self.run)00\(n)"; return MediaRef(metaId: id, type: "movie", videoId: id, name: "Film") }
    private func episode(_ n: Int) -> MediaRef { let id = "tt\(Self.run)500"; return MediaRef(metaId: id, type: "series", videoId: "\(id):1:\(n)", name: "Show", season: 1, episode: n) }
    private func anime(_ n: Int) -> MediaRef { let id = "kitsu:\(Self.run)7"; return MediaRef(metaId: id, type: "series", videoId: "\(id):\(n)", name: "Anime", season: 1, episode: n, isAnime: true) }
    private func start(_ media: MediaRef) { hub.playbackProgress(media: media, position: 600, duration: 6000) }
    private func stop(_ media: MediaRef, finished: Bool = false) { hub.playbackStopped(media: media, position: finished ? 6000 : 900, duration: 6000, finished: finished) }
    private func heard(_ who: String) -> [String] { Net.seen.filter { $0.hasPrefix(who + " ") }.map { String($0.dropFirst(who.count + 1)) } }

    // MARK: Somebody else takes over

    /// To another grown-up with accounts, to a child, and to somebody without any: the same to them all.
    func testTheStopGoesToWhoWatched() async {
        for next in ["dad", "kid"] {
            for media in [film(next.count), episode(next.count), episode(next == "kid" ? 11 : 12)] {
                open("mum"); start(media); await rest(); Net.seen = []
                stop(media); open(next); await rest()
                XCTAssertEqual(Net.seen.sorted(), ["mum simkl pause", "mum trakt pause"], "\(next) \(media.videoId)")
            }
        }
        People.signedIn = ["mum"]
        open("mum"); start(film(9)); await rest(); Net.seen = []
        stop(film(9)); open("dad"); await rest()
        XCTAssertEqual(Net.seen.sorted(), ["mum simkl pause", "mum trakt pause"], "the next one has no account")
    }

    func testAStartAndAPauseToo() async {
        start(film()); open("dad"); await rest()
        XCTAssertEqual(Net.seen.sorted(), ["mum simkl start", "mum trakt start"])
        open("mum"); hub.playbackStopped(media: film(), position: 0, duration: 6000); start(film(2)); await rest(); Net.seen = []
        hub.playbackPaused(media: film(2), position: 700, duration: 6000); open("dad"); await rest()
        XCTAssertEqual(Net.seen.sorted(), ["mum simkl pause", "mum trakt pause"])
    }

    /// Nothing was heard of a film for a while, and somebody else is watching by then.
    func testThePauseAfterSilence() async {
        start(film()); await rest(); Net.seen = []
        open("dad"); await rest(14)
        XCTAssertEqual(Net.seen.sorted(), ["mum simkl pause", "mum trakt pause"])
    }

    /// The next person watches the very same one, and finishes it too.
    func testTheSameFilmRightAfter() async {
        start(film()); await rest()
        open("dad"); start(film()); await rest()
        XCTAssertEqual(heard("dad").sorted(), ["simkl start", "trakt start"])
        XCTAssertEqual(heard("mum").sorted(), ["simkl pause", "simkl start", "trakt pause", "trakt start"])
        stop(film(), finished: true); await rest()
        open("mum"); start(film()); stop(film(), finished: true); await rest()
        for who in ["mum", "dad"] { XCTAssertEqual(heard(who).filter { $0.hasSuffix("stop") }.sorted(), ["simkl stop", "trakt stop"], who) }
    }

    // MARK: Finished ones, in line and waiting

    func testFinishedOnesInLineGoToWhoWatched() async {
        Net.wait = ["trakt": 0.1, "simkl": 0.1, "aniList": 0.1, "mal": 0.1]
        for n in 1...3 { stop(episode(n), finished: true); stop(anime(n), finished: true) }
        open("dad"); await rest(2)
        XCTAssertEqual(heard("dad"), [])
        XCTAssertEqual(heard("mum").filter { $0 == "trakt stop" }.count, 3)
        XCTAssertEqual(heard("mum").filter { $0.hasPrefix("aniList") }, ["aniList 1", "aniList 2", "aniList 3"])
        XCTAssertEqual(heard("mum").filter { $0.hasPrefix("mal") }, ["mal 1", "mal 2", "mal 3"])
    }

    /// What the next person watches isn't held back by it, on any of the four.
    func testLaterEpisodesOfTheNextPersonArrive() async {
        Net.wait = ["trakt": 0.2, "simkl": 0.2, "aniList": 0.2, "mal": 0.2]
        start(episode(1)); stop(episode(1), finished: true); start(anime(1)); stop(anime(1), finished: true)
        open("dad")
        for n in 2...5 { for media in [episode(n), anime(n)] { start(media); await rest(0.02); stop(media, finished: true) } }
        await rest(3)
        XCTAssertEqual(heard("dad").filter { $0 == "trakt stop" }.count, 4)
        XCTAssertEqual(heard("dad").filter { $0 == "simkl stop" }.count, 8)
        XCTAssertEqual(heard("dad").filter { $0.hasPrefix("aniList") }, (2...5).map { "aniList \($0)" })
        XCTAssertEqual(heard("dad").filter { $0.hasPrefix("mal") }, (2...5).map { "mal \($0)" })
        XCTAssertEqual(heard("mum").filter { $0.hasSuffix(" stop") }.count, 3)
    }

    /// No connection as it was sent: kept for who watched, and sent by nobody else.
    func testOnesThatFailedWaitForWhoWatched() async {
        Net.isDown = true
        stop(episode(1), finished: true); stop(anime(1), finished: true)
        open("dad"); await rest()
        XCTAssertEqual(TrackerOutbox.read(space("mum")).items.map(\.service.rawValue).sorted(), ["aniList", "myAnimeList", "simkl", "simkl", "trakt"])
        XCTAssertTrue(TrackerOutbox.read(space("dad")).isEmpty)
        Net.isDown = false; Net.seen = []
        hub.sendWaiting(); await rest(0.5)
        XCTAssertEqual(Net.seen, [])
        open("mum"); hub.sendWaiting(); await rest(6.5)
        XCTAssertEqual(Set(Net.seen.map { $0.prefix(4) }), ["mum "])
        XCTAssertEqual(Net.seen.count, 5); XCTAssertTrue(TrackerOutbox.read(space("mum")).isEmpty)
    }

    /// Somebody takes over while what waited is being sent: the rest still goes to its own account, and theirs goes out too.
    func testBothOutboxesAreSent() async {
        for (who, n) in [("mum", 1), ("dad", 5)] {
            TrackerOutbox.update(space(who)) { box in for i in n..<n + 3 { box.add(.trakt, TrackerTarget(media: self.episode(i))!, at: Date(), account: who) } }
        }
        hub.sendWaiting(); await rest(0.3)
        open("dad"); hub.sendWaiting(); await rest(5)
        for who in ["mum", "dad"] {
            XCTAssertEqual(heard(who).count, 3, who)
            XCTAssertTrue(TrackerOutbox.read(space(who)).isEmpty, who)
        }
    }

    /// Without a switch it is as it was.
    func testNobodyElse() async {
        start(film()); start(film()); await rest(); stop(film()); await rest()
        XCTAssertEqual(Net.seen.sorted(), ["mum simkl pause", "mum simkl start", "mum trakt pause", "mum trakt start"])
        start(film(2)); start(film(3)); await rest()
        XCTAssertEqual(Net.seen.filter { $0.hasSuffix("trakt pause") }.count, 2, "another one takes its place")
    }
}

// MARK: What that code asks of the rest of Pier

enum People { nonisolated(unsafe) static var signedIn: Set<String> = [] }
struct ProfileSpace: Equatable, Sendable {
    nonisolated(unsafe) static var current = ProfileSpace(id: "mum")
    let id: String
    var suite: String { "pier.mac-tests.\(ProcessInfo.processInfo.processIdentifier).\(id)" }
    var defaults: UserDefaults { UserDefaults(suiteName: suite)! }
}
struct MetaItem { var id: String, type: String, name: String; var imdbId: String? }
enum Storage { static func load<T: Decodable>(_ type: T.Type, from file: String) -> T? { nil }; static func save<T: Encodable>(_ value: T, to file: String) {} }
enum Keychain { static func get(_ name: String) -> String? { nil }; static func set(_ value: String?, for name: String) {} }

/// The four services: who heard what.
@MainActor enum Net {
    static var seen: [String] = [], wait: [String: Double] = [:], isDown = false
    static func tell(_ who: String, _ service: String, _ what: String) async throws {
        if let wait = wait[service] { try await Task.sleep(for: .seconds(wait)) } else { await Task.yield() }
        if isDown { throw TrackerError.unreachable }
        seen.append("\(who) \(service) \(what)")
    }
}
/// One person's account. It knows whose it is from when it was made, as the app's do.
@MainActor class Account {
    let who = ProfileSpace.current.id
    var isConnected: Bool { People.signedIn.contains(who) }
    var username: String? { who }
    let scrobbleEnabled = true, syncEnabled = true, syncWatchlist = true
    enum ScrobbleAction: String { case start, pause, stop }
    func syncIfStale() async {}
}
@MainActor final class TraktStore: Account {
    private(set) static var shared = TraktStore()
    static func useActiveProfile() { shared = TraktStore() }
    enum ScrobbleOutcome { case recorded, alreadyRecorded, failed }
    func canTrack(_ t: TrackerTarget) -> Bool { t.animeId == nil }
    func scrobble(_ action: ScrobbleAction, target: TrackerTarget, progress: Double) async -> ScrobbleOutcome {
        guard isConnected else { return .failed }
        do { try await Net.tell(who, "trakt", action.rawValue); return .recorded } catch { return .failed }
    }
    func sendWatched(_ watched: Bool, targets: [TrackerTarget], at: Date) async throws -> Bool { try await Net.tell(who, "trakt", "history"); return true }
    func changeWatchlist(_ on: Bool, meta: MetaItem) {}
    func sendWatchlist() async {}
}
@MainActor final class SimklStore: Account {
    private(set) static var shared = SimklStore()
    static func useActiveProfile() { shared = SimklStore() }
    func canTrack(_ t: TrackerTarget) -> Bool { true }
    @discardableResult func scrobble(_ action: ScrobbleAction, target: TrackerTarget, progress: Double) async -> Bool {
        guard isConnected else { return false }
        do { try await Net.tell(who, "simkl", action.rawValue); return true } catch { return false }
    }
    func sendWatched(_ watched: Bool, targets: [TrackerTarget], at: Date) async throws -> Bool { try await Net.tell(who, "simkl", "history"); return true }
}
@MainActor class AnimeAccount: Account {
    class var name: String { "" }
    func canTrack(_ t: TrackerTarget) -> Bool { t.animeId != nil }
    func sendWatched(target: TrackerTarget, episode: Int) async throws -> Bool { try await Net.tell(who, Self.name, "\(episode)"); return true }
    func markWatched(target: TrackerTarget, episode: Int) async -> Bool { (try? await sendWatched(target: target, episode: episode)) ?? false }
}
@MainActor final class AniListStore: AnimeAccount {
    private(set) static var shared = AniListStore()
    static func useActiveProfile() { shared = AniListStore() }
    override class var name: String { "aniList" }
}
@MainActor final class MALStore: AnimeAccount {
    private(set) static var shared = MALStore()
    static func useActiveProfile() { shared = MALStore() }
    override class var name: String { "mal" }
}
@MainActor final class AniListLibrary { static let shared = AniListLibrary(); func refreshIfStale() async {} }
@MainActor final class LibraryStore {
    static let shared = LibraryStore()
    struct Entry { var meta: MetaItem, lastWatched: Date?, watched: Set<String> }
    let entries: [String: Entry] = [:]
}
