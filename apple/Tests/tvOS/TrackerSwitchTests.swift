import XCTest
@testable import Harbor

/// Somebody else is picked while something for the person before is under way (BUG 242, 243, 245, 262), and what Simkl took off
/// its list (BUG 244). Trakt and Simkl are stand-ins. MyAnimeList renews like Trakt and has no stand-in.
@MainActor
final class TrackerSwitchTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var before = "", mine: [String] = []

    override func setUp() async throws { before = settings.activeProfileID }
    override func tearDown() async throws {
        settings.switchProfile(to: before)
        for id in mine { settings.deleteProfile(id: id) }
        TraktLibraryCache.shared.clear()
    }
    private func add(_ name: String) -> String {
        let id = settings.addProfile(name: name).id
        mine.append(id)
        return id
    }
    private func session(_ name: String) -> TraktSession {
        TraktSession(accessToken: "\(name)-access", refreshToken: "\(name)-refresh", createdAt: Date().timeIntervalSince1970, expiresIn: 90 * 86400, username: name)
    }
    private nonisolated static func answer(_ status: Int, _ text: String = "{}") -> IntegrationResponse {
        IntegrationResponse(status: status, headers: [:], data: Data(text.utf8))
    }
    private nonisolated static let renewed = #"{"access_token": "new-access", "refresh_token": "new-refresh", "created_at": 1, "expires_in": 7776000}"#

    // MARK: Trakt's sign-in

    func testARenewalGoesToWhomItBelongs() async {
        let anna = add("Anna"), ben = add("Ben")
        settings.switchProfile(to: anna)
        settings.set(.traktSession, session("anna"), of: anna)
        let refresher = TraktRefresher { token in
            XCTAssertEqual(token, "anna-refresh")
            await MainActor.run { AppSettings.shared.switchProfile(to: ben) }
            return Self.answer(200, Self.renewed)
        }
        let got = await refresher.refresh()
        XCTAssertNil(got, "Ben must not ask with Anna's")
        XCTAssertEqual(settings.value(.traktSession, of: anna).refreshToken, "new-refresh")
        XCTAssertEqual(settings.value(.traktSession, of: anna).username, "anna")
        XCTAssertFalse(settings.value(.traktSession, of: ben).isConnected)
    }

    func testARefusalSignsOutOnlyWhoseItWas() async {
        let anna = add("Anna"), ben = add("Ben"), cara = add("Cara")
        settings.set(.traktSession, session("ben"), of: ben)
        settings.switchProfile(to: anna)
        settings.set(.traktSession, session("anna"), of: anna)
        let refresher = TraktRefresher { _ in
            AppSettings.shared.set(.traktSession, TraktSession(accessToken: "anna-access", refreshToken: "anna-later", createdAt: 1, expiresIn: 1, username: "anna"), of: anna)
            return Self.answer(401)
        }
        _ = await refresher.refresh()
        XCTAssertEqual(settings.value(.traktSession, of: anna).refreshToken, "anna-later", "signed in again meanwhile")
        let second = TraktRefresher { _ in
            await MainActor.run { AppSettings.shared.switchProfile(to: cara) }
            return Self.answer(401)
        }
        _ = await second.refresh()
        XCTAssertFalse(settings.value(.traktSession, of: anna).isConnected)
        XCTAssertEqual(settings.value(.traktSession, of: ben).refreshToken, "ben-refresh")
    }

    func testAnErrorOnTheWayEndsNoSignIn() async {
        let anna = add("Anna")
        settings.switchProfile(to: anna)
        settings.set(.traktSession, session("anna"), of: anna)
        for status in [429, 500, 503] {
            let refresher = TraktRefresher { _ in Self.answer(status) }
            let got = await refresher.refresh()
            XCTAssertNil(got)
        }
        XCTAssertEqual(settings.value(.traktSession, of: anna).refreshToken, "anna-refresh")
    }

    // MARK: The next person's library

    func testWhoIsPickedDuringASyncGetsOneToo() async {
        let anna = add("Anna")
        settings.switchProfile(to: anna)
        settings.set(.traktSession, session("anna"), of: anna)
        let library = TrackerLibrary()
        library.load()
        library.episodes = { _ in [] }
        var asked = 0
        library.askSimkl = { _ in }
        library.askTrakt = { _ in
            asked += 1
            guard asked == 1 else { return }
            // What picking somebody does: their file, then a sync, which is refused because this one still runs.
            library.load()
            await library.sync()
        }
        await library.sync()
        XCTAssertEqual(asked, 2)
        XCTAssertFalse(library.isSyncing)
        await library.sync()
        XCTAssertEqual(asked, 3, "nobody new: once each")
    }

    func testAnAnswerForThePersonBeforeIsNotKept() {
        let cache = TraktLibraryCache.shared
        cache.clear()
        let mark = cache.mark
        cache.clear()
        XCTAssertFalse(cache.set("watchlist", ["Anna's"], asked: mark))
        XCTAssertNil(cache.get("watchlist", maxAge: 60) as [String]?)
        XCTAssertTrue(cache.set("watchlist", ["Ben's"], asked: cache.mark))
        XCTAssertEqual(cache.get("watchlist", maxAge: 60) as [String]?, ["Ben's"])
    }

    // MARK: Simkl

    private var asked: [String] = []
    private func look(_ kept: inout TrackerLibrary.Kept, all: String, removed: String?, films: [String]) async throws {
        asked = []
        let gone = removed.map { #", "removed_from_list": "\#($0)""# } ?? ""
        let rows = films.map { #"{"status": "plantowatch", "added_to_watchlist_at": "2026-12-01T10:00:00Z", "movie": {"title": "\#($0)", "ids": {"imdb": "\#($0)"}}}"# }
        var calls: [String] = []
        try await TrackerLibrary.simkl(&kept) { path in
            calls.append(path)
            let text = path == "/sync/activities" ? #"{"all": "\#(all)", "movies": {"all": "\#(all)"\#(gone)}}"#
                : path.hasPrefix("/sync/playback") ? "[]" : #"{"movies": [\#(rows.joined(separator: ","))]}"#
            return try JSONDecoder().decode(JSONValue.self, from: Data(text.utf8))
        }
        asked = calls
    }
    private func ids(_ kept: TrackerLibrary.Kept) -> [String] { kept.simkl.flatMap(\.ids).filter { $0.hasPrefix("tt") }.sorted() }

    func testWhatIsTakenOffAtSimklGoesHereToo() async throws {
        var kept = TrackerLibrary.Kept()
        try await look(&kept, all: "2026-12-20T10:00:00Z", removed: "2026-12-10T10:00:00Z", films: ["tt0000001", "tt0000002"])
        XCTAssertEqual(ids(kept), ["tt0000001", "tt0000002"])
        XCTAssertFalse(asked[1].contains("date_from"))

        try await look(&kept, all: "2026-12-20T10:00:00Z", removed: "2026-12-10T10:00:00Z", films: [])
        XCTAssertEqual(asked, ["/sync/activities"], "nothing new: only the date")

        try await look(&kept, all: "2026-12-21T10:00:00Z", removed: "2026-12-10T10:00:00Z", films: ["tt0000003"])
        XCTAssertTrue(asked[1].contains("date_from"), "something new, nothing gone: only the new")
        XCTAssertEqual(ids(kept), ["tt0000001", "tt0000002", "tt0000003"])

        try await look(&kept, all: "2026-12-22T10:00:00Z", removed: "2026-12-22T10:00:00Z", films: ["tt0000002", "tt0000003"])
        XCTAssertFalse(asked[1].contains("date_from"))
        XCTAssertEqual(ids(kept), ["tt0000002", "tt0000003"])
    }

    func testALibraryFromBeforeIsReadWholeOnce() async throws {
        var kept = TrackerLibrary.Kept()
        try await look(&kept, all: "2026-12-20T10:00:00Z", removed: nil, films: ["tt0000001", "tt0000002"])
        kept.simklIsWhole = nil
        try await look(&kept, all: "2026-12-20T10:00:00Z", removed: nil, films: ["tt0000002"])
        XCTAssertEqual(ids(kept), ["tt0000002"])
        try await look(&kept, all: "2026-12-20T10:00:00Z", removed: nil, films: [])
        XCTAssertEqual(asked, ["/sync/activities"])
        // "Sync now"
        kept.simklStamp = nil
        try await look(&kept, all: "2026-12-20T10:00:00Z", removed: nil, films: [])
        XCTAssertEqual(ids(kept), [])
    }

    // MARK: Own servers

    func testTwoPeopleWithTheSameServerHaveAClientEach() throws {
        let anna = add("Anna"), ben = add("Ben")
        let server = OwnServer(id: "komga-test-262", kind: .komga, name: "Books", base: "http://127.0.0.1:9", username: nil, usesKey: true)
        for id in [anna, ben] { settings.set(.ownServers, [server], of: id) }
        settings.switchProfile(to: anna)
        let annas = try XCTUnwrap(OwnServers.client(server.id) as? KomgaClient)
        XCTAssertTrue(annas === OwnServers.client(server.id) as? KomgaClient)
        settings.switchProfile(to: ben)
        XCTAssertFalse(annas === (try XCTUnwrap(OwnServers.client(server.id) as? KomgaClient)))
        settings.switchProfile(to: anna)
        XCTAssertTrue(annas === OwnServers.client(server.id) as? KomgaClient)
    }
}
