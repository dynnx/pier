@testable import Harbor
import XCTest

/// Trakt's watchlist and Stremio's account against pretend ones, and playlists from a server on this Mac.
@MainActor
final class OfflineListTests: XCTestCase {
    @MainActor private final class Trakt {
        var list: [[String: Any]] = [], posts: [String] = [], isDown = false, readTakes = 0.0, refuses: Int?
        func row(_ id: String, listed: Date = Date().addingTimeInterval(-86_400)) -> [String: Any] {
            ["type": "movie", "listed_at": listed.ISO8601Format(), "movie": ["title": "Test film", "ids": ["imdb": id]] as [String: Any]]
        }
        func has(_ id: String) -> Bool { list.contains { (($0["movie"] as? [String: Any])?["ids"] as? [String: Any])?["imdb"] as? String == id } }
        func answer(_ path: String, _ method: String, _ body: Any?) async throws -> TrackerResponse {
            if isDown { throw TrackerError.unreachable }
            guard method == "POST" else {
                let now = path.hasPrefix("/sync/watchlist/") ? list : []
                if readTakes > 0, path.hasPrefix("/sync/watchlist/") { try await Task.sleep(for: .seconds(readTakes)) }
                return TrackerResponse(status: 200, json: now, headers: [:])
            }
            posts.append(path)
            if let refuses { return TrackerResponse(status: refuses, json: nil, headers: [:]) }
            let ids = ((body as? [String: Any])?["movies"] as? [[String: Any]] ?? []).compactMap { ($0["ids"] as? [String: Any])?["imdb"] as? String }
            for id in ids {
                list.removeAll { (($0["movie"] as? [String: Any])?["ids"] as? [String: Any])?["imdb"] as? String == id }
                if path == "/sync/watchlist" { list.append(row(id, listed: Date())) }
            }
            return TrackerResponse(status: 200, json: [String: Any](), headers: [:])
        }
    }
    private let service = Trakt(), film = MetaItem(id: "tt99\(Int.random(in: 100_000...999_999))", type: "movie", name: "Test film")
    private var trakt: TraktStore { .shared }
    private var store: LibraryStore { .shared }
    private func wait(_ done: @MainActor () -> Bool) async { for _ in 0..<150 where !done() { try? await Task.sleep(for: .milliseconds(20)) } }

    override func setUp() async throws {
        let service = service
        TraktStore.pretend = { try await service.answer($0, $1, $2) }
        trakt.adoptShared(.object(["accessToken": .string("pretend-access-0000"), "refreshToken": .string("pretend-refresh-0000"),
                                   "createdAt": .number(Date().timeIntervalSince1970), "expiresIn": .number(7_776_000), "username": .string("tester")]))
        XCTAssertTrue(trakt.isConnected)
        for _ in 0..<100 where trakt.isSyncing { try await Task.sleep(for: .milliseconds(50)) }
    }
    override func tearDown() async throws {
        trakt.signOut()
        TraktStore.pretend = nil
        if store.isInWatchlist(film.id) { store.toggleWatchlist(film) }
        store.removeFromHistory(film.id)
        store.flush()
    }

    /// An old or hand-made backup file holds only some parts. The rest here stays, sign-ins too (BUG 139).
    func testABackupFileWithOnlySomePartsTakesNothingAway() throws {
        store.toggleWatchlist(film)
        let addOns = AddonStore.shared.addons, language = AppSettings.shared.audioLanguage, key = AppSettings.shared.tmdbKey
        for part in ["\"settings\":{}", "\"library\":[]", "\"addons\":[]", "\"settings\":{\"seekStep\":\(AppSettings.shared.seekStep)},\"library\":[],\"addons\":[]"] {
            let file = "{\"app\":\"Harbor\",\"format\":1,\"exportedAt\":\"2026-01-01T00:00:00Z\",\(part)}"
            try HarborBackup.decode(Data(file.utf8)).apply()
            XCTAssertTrue(store.isInWatchlist(film.id), part)
            XCTAssertTrue(trakt.isConnected, part)
            XCTAssertEqual(AddonStore.shared.addons, addOns, part)
            XCTAssertEqual(AppSettings.shared.audioLanguage, language, part)
            XCTAssertEqual(AppSettings.shared.tmdbKey, key, part)
        }
    }

    // MARK: Trakt

    func testTakenOffOfflineStaysOff() async {
        service.list = [service.row(film.id)]
        await trakt.sync()
        XCTAssertTrue(store.isInWatchlist(film.id))
        service.isDown = true
        store.toggleWatchlist(film)
        try? await Task.sleep(for: .milliseconds(200))
        service.isDown = false
        await trakt.sync()
        XCTAssertFalse(store.isInWatchlist(film.id), "Trakt put it back")
        XCTAssertFalse(service.has(film.id), "Trakt never heard")
    }
    func testPutOnOfflineReachesTrakt() async {
        service.isDown = true
        store.toggleWatchlist(film)
        try? await Task.sleep(for: .milliseconds(200))
        service.isDown = false
        TrackerHub.shared.sendWaiting()
        await wait { service.has(film.id) }
        XCTAssertTrue(service.has(film.id))
        XCTAssertTrue(store.isInWatchlist(film.id))
    }
    func testTakenOffWhileTheListIsRead() async {
        service.list = [service.row(film.id)]
        await trakt.sync()
        service.readTakes = 0.6
        let pull = Task { await trakt.sync() }
        try? await Task.sleep(for: .milliseconds(250))
        store.toggleWatchlist(film)
        await pull.value
        XCTAssertFalse(store.isInWatchlist(film.id), "the answer was from before that")
        XCTAssertFalse(service.has(film.id))
    }
    func testOnlineStillWorks() async {
        store.toggleWatchlist(film)
        await wait { service.has(film.id) }
        XCTAssertTrue(service.has(film.id))
        store.toggleWatchlist(film)
        await wait { !service.has(film.id) }
        XCTAssertFalse(service.has(film.id))
    }

    // MARK: Stremio

    private func signIn() { StremioAccount.shared.adoptShared(.object(["authKey": .string("pretend-key-000000"), "email": .string("test@example.com")]), syncs: false) }
    private func signedIn(after error: Error) async -> Bool {
        StremioAccount.pretend = { path, _ in if path == "logout" { return NSNull() }; throw error }
        signIn()
        await StremioAccount.shared.sync()
        let isIn = StremioAccount.shared.sharedSession != nil
        StremioAccount.shared.signOut()
        try? await Task.sleep(for: .milliseconds(100))
        StremioAccount.pretend = nil
        return isIn
    }
    func testOnlyALostSignInSignsOut() async {
        let other = await signedIn(after: StremioAccount.APIError(message: "Could not start a database session, try again later"))
        XCTAssertTrue(other)
        let network = await signedIn(after: URLError(.unknown, userInfo: [NSLocalizedDescriptionKey: "The session was interrupted."]))
        XCTAssertTrue(network)
        let lost = await signedIn(after: StremioAccount.APIError(message: "Session does not exist"))
        XCTAssertFalse(lost)
    }

    func testStremioDoesNotWaitForASlowAddon() async throws {
        let server = try await LocalServer { _ in try? await Task.sleep(for: .seconds(4)); return (500, "{}") }
        let slow = Addon(transportUrl: server.root + "/manifest.json", manifest: AddonManifest(id: "test.slow", name: "Slow"))
        for _ in 0..<300 where AddonStore.shared.isRefreshing { try await Task.sleep(for: .milliseconds(50)) }
        AddonStore.shared.add(slow)
        var asked: Date?
        StremioAccount.pretend = { path, _ in if path == "datastoreGet" { asked = asked ?? Date() }; return [Any]() }
        signIn()
        let start = Date()
        await AddonStore.refreshWithAccount()
        XCTAssertLessThan(try XCTUnwrap(asked).timeIntervalSince(start), 2)
        XCTAssertGreaterThan(Date().timeIntervalSince(start), 3, "the add-on was asked too")
        AddonStore.shared.remove(slow)
        StremioAccount.shared.signOut()
        try await Task.sleep(for: .milliseconds(100))
        StremioAccount.pretend = nil
        server.stop()
    }

    // MARK: Live playlists

    private var live: LiveTVStore { .shared }
    private func playlists(_ test: (LocalServer, String, LivePlaylistDraft) async throws -> Void) async throws {
        let server = try await LocalServer { request in
            if request.path == "/old.m3u" { try? await Task.sleep(for: .seconds(0.8)) }
            return (200, "#EXTM3U\n#EXTINF:-1,\(request.path)\nhttp://127.0.0.1/a.ts\n")
        }
        var draft = LivePlaylistDraft()
        draft.name = "Test " + UUID().uuidString
        draft.url = server.root + "/old.m3u"
        live.adopt(draft, as: nil)
        let id = try XCTUnwrap(live.playlists.first { $0.name == draft.name }?.id)
        try await Task.sleep(for: .milliseconds(250))
        XCTAssertTrue(live.loadingPlaylists.contains(id))
        draft.url = server.root + "/new.m3u"
        try await test(server, id, draft)
        await wait { !live.loadingPlaylists.contains(id) }
        XCTAssertEqual(live.loadedChannels(id)?.map(\.name), ["/new.m3u"])
        XCTAssertNil(live.playlistErrors[id])
        live.removePlaylist(id)
        server.stop()
    }
    func testChangedElsewhereWhileLoading() async throws { try await playlists { _, id, draft in live.adopt(draft, as: id) } }
    func testChangedByHandWhileLoading() async throws { try await playlists { _, id, draft in try await live.updatePlaylist(id, with: draft) } }
}
