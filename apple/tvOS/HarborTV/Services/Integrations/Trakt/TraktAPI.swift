import Foundation

/// Trakt REST access: request signing, the one-shot 401 refresh and the one-shot 429 retry.
/// Tokens are exchanged through Harbor's proxy, exactly as the desktop app does (it holds the client secret).
enum TraktAPI {
    static let base = "https://api.trakt.tv"
    static let apiVersion = "2"
    static let clientID = "wL17DxIVWSRSKgCXLJGnRvwT2c8vUcqUtxSo5u4Mt7Q"
    static let tokenProxy = "https://harborcommunity.site/api/trakt/token"
    static let deviceTokenProxy = "https://harborcommunity.site/api/trakt/device-token"

    struct Failure: LocalizedError {
        var status: Int
        var body: String
        var retryAt: Date?
        var errorDescription: String? { PlainError.answer("Trakt", status) }
    }

    // MARK: Session storage

    static var session: TraktSession? {
        let stored = AppSettings.shared[.traktSession]
        return stored.isConnected ? stored : nil
    }

    /// `profile`: whose it is, when somebody else may be watching by now.
    static func store(_ session: TraktSession?, of profile: String? = nil) {
        let settings = AppSettings.shared
        settings.set(.traktSession, session ?? .none, of: profile ?? settings.activeProfileID)
        guard profile == nil || profile == settings.activeProfileID else { return }
        NotificationCenter.default.post(name: .harborTrackersChanged, object: nil)
    }

    // MARK: Requests

    private static func headers(authed: Bool) -> [String: String] {
        var out = ["Content-Type": "application/json", "trakt-api-version": apiVersion, "trakt-api-key": clientID]
        if authed, let session { out["Authorization"] = "Bearer \(session.accessToken)" }
        return out
    }

    private static func send(_ path: String, method: String, body: [String: Any]?, authed: Bool) async throws -> IntegrationResponse {
        try await IntegrationHTTP.request(base + path, method: method, headers: headers(authed: authed), body: body)
    }

    /// Performs a request and returns the answer with its headers (pagination, Retry-After). Throws `Failure` on an error status.
    static func response(_ path: String, method: String = "GET", body: [String: Any]? = nil, authed: Bool = true) async throws -> IntegrationResponse {
        let profile = AppSettings.shared.activeProfileID
        let owner = authed ? session : nil
        // A write started for one account must not finish on another after a profile switch or a new sign-in.
        func assertCurrent() throws {
            guard authed, let owner else { return }
            guard AppSettings.shared.activeProfileID == profile, let current = session,
                  owner.username != nil ? current.username == owner.username : current.refreshToken == owner.refreshToken || current.createdAt >= owner.createdAt
            else { throw Failure(status: 0, body: "Trakt account changed") }
        }
        var answer = try await send(path, method: method, body: body, authed: authed)
        if answer.status == 401, authed {
            try assertCurrent()
            if await TraktRefresher.shared.refresh() != nil {
                try assertCurrent()
                answer = try await send(path, method: method, body: body, authed: authed)
            }
        }
        if answer.status == 429 {
            try await Task.sleep(nanoseconds: UInt64(IntegrationHTTP.retryDelay(answer.headers["retry-after"]) * 1_000_000_000))
            try assertCurrent()
            answer = try await send(path, method: method, body: body, authed: authed)
        }
        guard answer.isOK else {
            throw Failure(status: answer.status, body: String(answer.text.prefix(200)), retryAt: IntegrationHTTP.retryAt(answer.headers["retry-after"]))
        }
        return answer
    }

    static func json(_ path: String, method: String = "GET", body: [String: Any]? = nil, authed: Bool = true) async throws -> JSONValue {
        try await response(path, method: method, body: body, authed: authed).json
    }

    /// A list endpoint that answers `[]` when it fails, as upstream's readers do.
    static func list(_ path: String, authed: Bool = true) async -> [JSONValue] {
        (try? await rows(path, authed: authed)) ?? []
    }

    /// The same where a failure must not look like an empty list.
    static func rows(_ path: String, authed: Bool = true) async throws -> [JSONValue] {
        try await json(path, authed: authed).array ?? []
    }

    // MARK: Device-code flow

    static func requestDeviceCode() async throws -> TraktDeviceCode {
        let answer = try await IntegrationHTTP.request(base + "/oauth/device/code", method: "POST",
                                                       headers: ["Content-Type": "application/json"], body: ["client_id": clientID])
        guard answer.isOK else { throw Failure(status: answer.status, body: "device-code request failed") }
        let json = answer.json
        guard let device = json["device_code"]?.string, let user = json["user_code"]?.string else {
            throw HTTP.Failure.decoding("Trakt device code")
        }
        return TraktDeviceCode(deviceCode: device, userCode: user,
                               verificationURL: json["verification_url"]?.string ?? "https://trakt.tv/activate",
                               expiresIn: json["expires_in"]?.double ?? 600, pollInterval: json["interval"]?.double ?? 5)
    }

    enum PollResult {
        case authorized(TraktSession), pending, slowDown, expired, denied, failed(String)
    }

    static func pollDeviceToken(_ deviceCode: String) async -> PollResult {
        do {
            let answer = try await IntegrationHTTP.request(deviceTokenProxy, method: "POST",
                                                           headers: ["Content-Type": "application/json"], body: ["code": deviceCode])
            switch answer.status {
            case 200:
                guard let session = sessionFromToken(answer.json, username: nil) else { return .failed(PlainError.unreadable) }
                return .authorized(session)
            case 400: return .pending
            case 429: return .slowDown
            case 410: return .expired
            case 418: return .denied
            default: return .failed(PlainError.answer("Trakt", answer.status))
            }
        } catch {
            return .failed(error.plainMessage)
        }
    }

    static func sessionFromToken(_ json: JSONValue, username: String?) -> TraktSession? {
        guard let access = json["access_token"]?.string, let refresh = json["refresh_token"]?.string else { return nil }
        return TraktSession(accessToken: access, refreshToken: refresh,
                            createdAt: json["created_at"]?.double ?? Date().timeIntervalSince1970,
                            expiresIn: json["expires_in"]?.double ?? 0, username: username)
    }

    static func fetchUsername(_ session: TraktSession) async -> String? {
        let headers = ["Content-Type": "application/json", "trakt-api-version": apiVersion, "trakt-api-key": clientID,
                       "Authorization": "Bearer \(session.accessToken)"]
        guard let answer = try? await IntegrationHTTP.request(base + "/users/me", headers: headers), answer.isOK else { return nil }
        return answer.json["username"]?.string
    }
}

/// Serialises token refreshes so concurrent 401s share one exchange (refresh tokens rotate on every use).
actor TraktRefresher {
    static let shared = TraktRefresher()
    /// By profile: the next person's own must not wait for, or get, the one before.
    private var inflight: [String: Task<TraktSession?, Never>] = [:]
    /// What carries the request; the tests put their own here.
    typealias Ask = @Sendable (_ refreshToken: String) async throws -> IntegrationResponse
    private let ask: Ask
    init(ask: @escaping Ask = {
        // The proxy only accepts a Content-Type header.
        try await IntegrationHTTP.request(TraktAPI.tokenProxy, method: "POST", headers: ["Content-Type": "application/json"],
                                          body: ["refresh_token": $0, "grant_type": "refresh_token"])
    }) { self.ask = ask }

    /// The renewed session, unless somebody else is watching by then.
    func refresh() async -> TraktSession? {
        let profile = AppSettings.shared.activeProfileID
        if let running = inflight[profile] { return await running.value }
        let ask = ask
        let task = Task { await Self.exchange(profile, ask) }
        inflight[profile] = task
        let result = await task.value
        inflight[profile] = nil
        return result
    }

    private static func exchange(_ profile: String, _ ask: Ask) async -> TraktSession? {
        let settings = AppSettings.shared, current = settings.value(.traktSession, of: profile)
        guard current.isConnected else { return nil }
        guard let answer = try? await ask(current.refreshToken) else {
            // A transport failure says nothing about the grant, so the stored session stays.
            return nil
        }
        // The refresh belongs to the session it started with; a new sign-in wins. After a profile switch it is still that
        // profile's: Trakt took the old token back, so without the new one that person would be signed out (BUG 242).
        guard settings.profiles.contains(where: { $0.id == profile }), settings.value(.traktSession, of: profile) == current else { return nil }
        guard answer.isOK else {
            // Only Trakt's own refusal ends the connection; a proxy hiccup or rate limit keeps the refresh token.
            if [400, 401, 403].contains(answer.status) { TraktAPI.store(nil, of: profile) }
            return nil
        }
        guard let next = TraktAPI.sessionFromToken(answer.json, username: current.username) else { return nil }
        TraktAPI.store(next, of: profile)
        return settings.activeProfileID == profile ? next : nil
    }
}
