@testable import Harbor
import XCTest

/// What waits for Trakt's watchlist.
@MainActor
final class WatchlistOutboxTests: XCTestCase {
    private typealias Change = TrackerOutbox.ListChange
    private let film = MetaItem(id: "tt9912345", type: "movie", name: "Test film")

    func testOnlyTheLatestCounts() throws {
        var box = TrackerOutbox()
        box.add(try XCTUnwrap(Change(film, on: true, account: "Tester")))
        let off = try XCTUnwrap(Change(film, on: false, account: "Tester"))
        box.add(off)
        XCTAssertEqual(box.listChanges, [off])
        box.keepOnly(.trakt, of: "tester")
        XCTAssertEqual(box.listChanges.count, 1)
        box.keepOnly(.simkl, of: "other")
        XCTAssertEqual(box.listChanges.count, 1)
        box.keepOnly(.trakt, of: "other")
        XCTAssertTrue(box.isEmpty, "someone else's list")
    }
    func testOldFilesStillLoad() throws {
        let box = try JSONDecoder().decode(TrackerOutbox.self, from: Data(#"{"items":[]}"#.utf8))
        XCTAssertTrue(box.isEmpty)
    }
    func testTheSameTitle() throws {
        let tmdb = try XCTUnwrap(Change(MetaItem(id: "tmdb:movie:12", type: "movie", name: "Film"), on: false, account: nil))
        XCTAssertTrue(tmdb.isAbout(["type": "movie", "movie": ["ids": ["tmdb": 12, "imdb": "tt1"]]]))
        XCTAssertFalse(tmdb.isAbout(["type": "show", "show": ["ids": ["tmdb": 12]]]), "a show with the same number")
        XCTAssertNil(Change(MetaItem(id: "kitsu:1", type: "series", name: "Show"), on: true, account: nil))
    }

    /// Taken off here an hour ago without a connection, put on again elsewhere since, or refused.
    private func send(listed: Date?, status: Int = 200) async throws -> (posts: [String], waits: Int) {
        let trakt = TraktStore.shared, space = ProfileSpace.current
        var posts: [String] = []
        TraktStore.pretend = { path, method, _ in
            guard method == "POST" else {
                let rows: [[String: Any]] = listed.map { [["type": "movie", "listed_at": $0.ISO8601Format(), "movie": ["title": "Test film", "ids": ["imdb": "tt9912345"]]]] } ?? []
                return TrackerResponse(status: 200, json: rows, headers: [:])
            }
            posts.append(path)
            return TrackerResponse(status: status, json: nil, headers: [:])
        }
        trakt.adoptShared(.object(["accessToken": .string("pretend-access-0001"), "refreshToken": .string("pretend-refresh-0001"),
                                   "createdAt": .number(Date().timeIntervalSince1970), "expiresIn": .number(7_776_000), "username": .string("tester")]))
        let change = try XCTUnwrap(Change(film, on: false, at: Date().addingTimeInterval(-3600), account: "tester"))
        TrackerOutbox.update(space) { $0.add(change) }
        await trakt.sendWatchlist()
        let waits = TrackerOutbox.read(space).listChanges.count
        trakt.signOut()
        TraktStore.pretend = nil
        XCTAssertTrue(TrackerOutbox.read(space).listChanges.isEmpty, "signed out")
        return (posts, waits)
    }
    func testPutOnAgainElsewhereSince() async throws {
        let sent = try await send(listed: Date().addingTimeInterval(-600))
        XCTAssertEqual(sent.posts, [])
        XCTAssertEqual(sent.waits, 0)
    }
    func testStillListedFromBefore() async throws {
        let sent = try await send(listed: Date().addingTimeInterval(-86_400))
        XCTAssertEqual(sent.posts, ["/sync/watchlist/remove"])
        XCTAssertEqual(sent.waits, 0)
    }
    func testARefusalIsFinalAndTroubleIsNot() async throws {
        let refused = try await send(listed: nil, status: 420), trouble = try await send(listed: nil, status: 503)
        XCTAssertEqual(refused.waits, 0)
        XCTAssertEqual(trouble.waits, 1)
    }
}
