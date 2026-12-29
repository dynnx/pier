import XCTest
@testable import Harbor

/// MyAnimeList's half of BUG 242: a renewal belongs to whom it was asked for, and nothing of one person is written to the next
/// one's list. Needs a stand-in for the way out: `MALAPI(ask:)` with (address, method, headers, body). Every name and key is made up.
@MainActor
final class Chat6MALTVTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var before = "", mine: [String] = []

    /// What went out, in order.
    private final class Log: @unchecked Sendable {
        private let lock = NSLock()
        private var rows: [(address: String, method: String, token: String)] = []
        func add(_ address: String, _ method: String, _ headers: [String: String]) {
            lock.withLock { rows.append((address, method, headers["Authorization"] ?? "")) }
        }
        var all: [(address: String, method: String, token: String)] { lock.withLock { rows } }
        var renewals: Int { all.filter { $0.address.contains("token") }.count }
    }

    override func setUp() async throws { before = settings.activeProfileID }
    override func tearDown() async throws {
        settings.switchProfile(to: before)
        for id in mine { settings.deleteProfile(id: id) }
    }
    private func add(_ name: String) -> String {
        let id = settings.addProfile(name: name).id
        mine.append(id)
        return id
    }
    private func session(_ name: String, expires: Date = Date(timeIntervalSinceNow: -60), own: Bool = false) -> MALSession {
        MALSession(accessToken: "\(name)-access", refreshToken: "\(name)-refresh", expiresAt: expires, username: name, clientID: "made-up", ownApp: own)
    }
    private nonisolated static func answer(_ status: Int, _ text: String = "{}") -> IntegrationResponse {
        IntegrationResponse(status: status, headers: [:], data: Data(text.utf8))
    }
    private nonisolated static let renewed = #"{"access_token": "new-access", "refresh_token": "new-refresh", "expires_in": 2592000}"#

    func testARenewalGoesToWhomItBelongs() async {
        for own in [false, true] {
            let anna = add("Anna"), ben = add("Ben"), log = Log()
            settings.switchProfile(to: anna)
            settings.set(.malSession, session("anna", own: own), of: anna)
            let api = MALAPI { address, method, headers, _ in
                log.add(address, method, headers)
                guard address.contains("token") else { return Self.answer(200) }
                await MainActor.run { AppSettings.shared.switchProfile(to: ben) }
                return Self.answer(200, Self.renewed)
            }
            _ = try? await api.request("/users/@me")
            XCTAssertEqual(log.renewals, 1)
            XCTAssertEqual(settings.value(.malSession, of: anna).refreshToken, "new-refresh", "the old one is used up")
            XCTAssertEqual(settings.value(.malSession, of: anna).username, "anna")
            XCTAssertFalse(settings.value(.malSession, of: ben).isConnected)
        }
    }

    func testARefusalSignsOutOnlyWhoseItWas() async {
        let anna = add("Anna"), ben = add("Ben")
        settings.set(.malSession, session("ben", expires: Date(timeIntervalSinceNow: 86400)), of: ben)
        settings.switchProfile(to: anna)
        settings.set(.malSession, session("anna"), of: anna)
        let api = MALAPI { address, _, _, _ in
            guard address.contains("token") else { return Self.answer(200) }
            await MainActor.run { AppSettings.shared.switchProfile(to: ben) }
            return Self.answer(401)
        }
        _ = try? await api.request("/users/@me")
        XCTAssertFalse(settings.value(.malSession, of: anna).isConnected)
        XCTAssertEqual(settings.value(.malSession, of: ben).refreshToken, "ben-refresh")
    }

    func testAnErrorOnTheWayEndsNoSignIn() async {
        let anna = add("Anna")
        settings.switchProfile(to: anna)
        settings.set(.malSession, session("anna"), of: anna)
        for status in [429, 500, 503] {
            let api = MALAPI { address, _, _, _ in Self.answer(address.contains("token") ? status : 200) }
            _ = try? await api.request("/users/@me")
            XCTAssertEqual(settings.value(.malSession, of: anna).refreshToken, "anna-refresh", "\(status)")
        }
    }

    /// Anna's episode is refused with 401 while Ben is picked: it must not be sent again with Ben's key.
    func testAChangeOfThePersonBeforeIsNotWrittenToTheNextOnesList() async {
        let anna = add("Anna"), ben = add("Ben"), log = Log(), later = Date(timeIntervalSinceNow: 86400)
        settings.set(.malSession, session("ben", expires: later), of: ben)
        settings.switchProfile(to: anna)
        settings.set(.malSession, session("anna", expires: later), of: anna)
        let api = MALAPI { address, method, headers, _ in
            log.add(address, method, headers)
            if address.contains("token") { return Self.answer(200, Self.renewed) }
            guard headers["Authorization"] == "Bearer anna-access" else { return Self.answer(200) }
            await MainActor.run { AppSettings.shared.switchProfile(to: ben) }
            return Self.answer(401)
        }
        try? await api.save(id: 1, progress: 7, status: "watching")
        let changes = log.all.filter { $0.method == "PATCH" }
        XCTAssertEqual(changes.first?.token, "Bearer anna-access")
        // Anna's own renewed key would be right as well; Ben's, renewed or not, never is.
        XCTAssertEqual(settings.value(.malSession, of: ben), session("ben", expires: settings.value(.malSession, of: ben).expiresAt), "Ben's sign-in isn't touched")
        XCTAssertEqual(settings.value(.malSession, of: ben).accessToken, "ben-access")
        if changes.count > 1 { XCTAssertEqual(settings.value(.malSession, of: anna).accessToken, "new-access", "sent again with somebody else's key") }
    }
}
