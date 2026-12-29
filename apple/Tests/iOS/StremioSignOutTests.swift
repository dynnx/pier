@testable import Harbor
import XCTest

/// Signing out of Stremio here. Its "logout" ends the sign-in itself, for every device that was given it.
@MainActor
final class StremioSignOutTests: XCTestCase {
    @MainActor private final class Asked { var paths: [String] = [] }
    private let asked = Asked()
    private var account: StremioAccount { .shared }

    private func signIn() {
        account.adoptShared(.object(["authKey": .string("pretend-key-" + UUID().uuidString), "email": .string("test@example.com")]), syncs: false)
    }
    private func logouts() async -> Int {
        try? await Task.sleep(for: .milliseconds(100))
        return asked.paths.filter { $0 == "logout" }.count
    }

    override func setUp() async throws {
        try XCTSkipIf(account.isSignedIn, "Somebody's own account is signed in here.")
        let asked = asked
        StremioAccount.pretend = { path, _ in
            asked.paths.append(path)
            if path == "addonCollectionGet" { throw StremioAccount.APIError(message: "Session does not exist") }
            return NSNull()
        }
    }
    override func tearDown() async throws {
        account.signOut()
        StremioAccount.pretend = nil
    }

    func testASharedSignInGoesOnElsewhere() async {
        signIn()
        _ = LinkCenter.shared.openSealedForCloud()      // as when it is kept the same with other devices
        account.signOut(byHand: true)
        XCTAssertFalse(account.isSignedIn)
        let count = await logouts()
        XCTAssertEqual(count, 0)
    }
    /// Refused by Stremio: it is no good here, and nobody asked for it to be ended.
    func testARefusedSignInIsOnlyDroppedHere() async {
        signIn()
        await account.sync()
        XCTAssertFalse(account.isSignedIn)
        let count = await logouts()
        XCTAssertEqual(count, 0)
    }

    // MARK: Refused by Stremio, and signed in again

    @MainActor private final class Server {
        var isRefusing = false, isUnreachable = false, items: [String: [String: Any]] = [:]
        func answer(_ path: String, _ body: [String: Any]) throws -> Any {
            if isRefusing { throw StremioAccount.APIError(message: "Session does not exist") }
            if isUnreachable { throw URLError(.notConnectedToInternet) }
            if path == "datastoreGet" { return body["all"] as? Bool == true ? Array(items.values) : (body["ids"] as? [String] ?? []).compactMap { items[$0] } }
            if path == "datastorePut" { for item in body["changes"] as? [[String: Any]] ?? [] { items[item["_id"] as! String] = item } }
            return NSNull()
        }
        func isListed(_ id: String) -> Bool { items[id].map { $0["removed"] as? Bool != true && $0["temp"] as? Bool != true } ?? false }
    }
    private func film(_ id: String) -> MetaItem { MetaItem(id: id, type: "movie", name: "Test " + id) }
    private func rest() async { for _ in 0..<100 where account.hasWaiting { try? await Task.sleep(for: .milliseconds(20)) } }
    /// A person of their own, signed in, with one film that the account has too.
    private func refused(_ run: (Server) async -> Void) async {
        let before = ProfileStore.shared.activeID, made = ProfileStore.shared.add(Profile(id: "", name: "Test refused")).id, server = Server()
        ProfileStore.shared.switchTo(made)
        StremioAccount.pretend = { try server.answer($0, $1) }
        signIn()
        await account.sync()
        LibraryStore.shared.toggleWatchlist(film("tt9801"))
        await rest()
        XCTAssertTrue(server.isListed("tt9801"))
        // Two things that can't be sent, and then the sign-in is no good any more.
        server.isUnreachable = true
        LibraryStore.shared.toggleWatchlist(film("tt9801"))
        LibraryStore.shared.toggleWatchlist(film("tt9802"))
        try? await Task.sleep(for: .milliseconds(100))
        (server.isUnreachable, server.isRefusing) = (false, true)
        await account.sync()
        XCTAssertFalse(account.isSignedIn)
        XCTAssertNil(account.email)
        server.isRefusing = false
        await run(server)
        account.signOut()
        ProfileStore.shared.switchTo(before)
        ProfileStore.shared.delete(made)
    }

    func testWhatWaitedIsSentAfterSigningInAgain() async {
        await refused { server in
            // Closed and opened meanwhile, and something more was done.
            StremioAccount.useActiveProfile()
            LibraryStore.shared.toggleWatchlist(film("tt9803"))
            signIn()
            await account.sync()
            await rest()
            XCTAssertFalse(server.isListed("tt9801"))
            XCTAssertTrue(server.isListed("tt9802"))
            XCTAssertTrue(server.isListed("tt9803"))
            XCTAssertEqual(LibraryStore.shared.watchlist.map(\.id).sorted(), ["tt9802", "tt9803"])
        }
    }
    func testAnotherAccountIsNotToldOfIt() async {
        await refused { server in
            server.items = [:]
            account.adoptShared(.object(["authKey": .string("pretend-key-other"), "email": .string("other@example.com")]), syncs: false)
            XCTAssertFalse(account.hasWaiting)
            await account.sync()
            await rest()
            XCTAssertTrue(server.items.isEmpty)
        }
    }
    func testSigningOutByHandForgetsIt() async {
        await refused { server in
            signIn()
            account.signOut(byHand: true)
            XCTAssertFalse(account.hasWaiting)
            signIn()
            await account.sync()
            await rest()
            XCTAssertTrue(server.isListed("tt9801"))
            XCTAssertFalse(server.isListed("tt9802"))
        }
    }
}
