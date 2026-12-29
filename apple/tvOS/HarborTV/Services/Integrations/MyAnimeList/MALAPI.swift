import Foundation

/// A MyAnimeList session. Access tokens last about a month and are renewed with the refresh token;
/// an empty access token means "not connected".
struct MALSession: Codable, Hashable {
    var accessToken: String
    var refreshToken: String
    var expiresAt: Date
    var username: String
    /// The client the tokens were issued to; a refresh has to go through the same one.
    var clientID: String
    /// True when `clientID` is the viewer's own API app, which talks to MyAnimeList directly.
    var ownApp: Bool

    static let none = MALSession(accessToken: "", refreshToken: "", expiresAt: .distantPast, username: "", clientID: "", ownApp: false)
    var isConnected: Bool { !accessToken.isEmpty }
}

/// One entry of the viewer's MyAnimeList anime list.
struct MALEntry: Hashable {
    var watched: Int
    /// "watching", "completed", "on_hold", "dropped", "plan_to_watch"
    var status: String?
    var isRewatching: Bool
    /// Episode count of the entry; 0 while unknown.
    var total: Int
}

/// What a token request answered.
struct MALTokens {
    var access: String
    var refresh: String
    var expiresIn: Double
}

/// MyAnimeList REST access for the signed-in viewer, with a single token refresh at a time.
actor MALAPI {
    static let shared = MALAPI()

    static let base = "https://api.myanimelist.net/v2"
    static let authorizeBase = "https://myanimelist.net/v1/oauth2/authorize"
    static let tokenURL = "https://myanimelist.net/v1/oauth2/token"
    // Harbor's public MAL client, the one the desktop and iOS apps use. Its token exchange runs through Harbor's
    // service; a client id of the viewer's own (App Type "other", so no secret) exchanges with MyAnimeList directly.
    static let harborClientID = "8d7dac2f8cfd72abf79f59288bf6b0ed"
    static let harborTokenURL = "https://harborcommunity.site/api/mal/token"

    /// By profile: the next person's own must not wait for, or get, the one before.
    private var refreshing: [String: Task<MALSession?, Never>] = [:]
    /// What carries every request; the tests put their own here.
    typealias Ask = @Sendable (_ address: String, _ method: String, _ headers: [String: String], _ body: Data?) async throws -> IntegrationResponse
    static let send: Ask = { try await IntegrationHTTP.request($0, method: $1, headers: $2, rawBody: $3, timeout: 20) }
    private let ask: Ask
    init(ask: @escaping Ask = MALAPI.send) { self.ask = ask }

    // MARK: Session storage

    nonisolated static var session: MALSession? {
        let stored = AppSettings.shared[.malSession]
        return stored.isConnected ? stored : nil
    }

    /// `profile`: whose it is, when somebody else may be watching by now.
    nonisolated static func store(_ session: MALSession?, of profile: String? = nil) {
        let settings = AppSettings.shared
        settings.set(.malSession, session ?? .none, of: profile ?? settings.activeProfileID)
        guard profile == nil || profile == settings.activeProfileID else { return }
        NotificationCenter.default.post(name: .harborTrackersChanged, object: nil)
    }

    nonisolated static var ownClientID: String { AppSettings.shared[.malClientID].trimmingCharacters(in: .whitespacesAndNewlines) }

    // MARK: Tokens

    /// The authorize page for one attempt. MyAnimeList only supports the "plain" PKCE method,
    /// so the challenge is the verifier itself.
    nonisolated static func authorizeURL(clientID: String, verifier: String, state: String) -> String {
        authorizeBase + "?" + IntegrationHTTP.query([
            ("response_type", "code"), ("client_id", clientID), ("code_challenge", verifier),
            ("code_challenge_method", "plain"), ("state", state),
        ])
    }

    /// A token request: straight to MyAnimeList (form encoded) for the viewer's own app, through Harbor's service
    /// (JSON, which adds Harbor's client) otherwise.
    private nonisolated static func tokenRequest(own: Bool, clientID: String, fields: [(String, String)], ask: Ask = MALAPI.send) async throws -> IntegrationResponse {
        if own {
            let form = IntegrationHTTP.query([("client_id", clientID)] + fields)
            return try await ask(tokenURL, "POST", ["Content-Type": "application/x-www-form-urlencoded"], Data(form.utf8))
        }
        var body: [String: Any] = [:]
        for (name, value) in fields { body[name] = value }
        return try await ask(harborTokenURL, "POST", ["Content-Type": "application/json"], JSONSerialization.data(withJSONObject: body))
    }

    private nonisolated static func parseTokens(_ answer: IntegrationResponse) -> MALTokens? {
        let json = answer.json
        guard answer.isOK, let access = json["access_token"]?.string?.nilIfEmpty,
              let refresh = json["refresh_token"]?.string?.nilIfEmpty else { return nil }
        return MALTokens(access: access, refresh: refresh, expiresIn: json["expires_in"]?.double ?? 3600)
    }

    /// Trades an authorization code for tokens.
    nonisolated static func exchange(code: String, verifier: String, clientID: String, own: Bool) async throws -> MALTokens {
        let answer = try await tokenRequest(own: own, clientID: clientID, fields: [
            ("grant_type", "authorization_code"), ("code", code), ("code_verifier", verifier),
        ])
        guard let tokens = parseTokens(answer) else {
            throw AnimeListFailure(status: answer.status,
                                   message: "MyAnimeList rejected that code (\(answer.status)). Authorize again and enter the newest one.")
        }
        return tokens
    }

    /// The account name behind an access token.
    nonisolated static func username(token: String) async -> String? {
        guard let answer = try? await IntegrationHTTP.request(base + "/users/@me", headers: ["Authorization": "Bearer \(token)"], timeout: 20),
              answer.isOK else { return nil }
        return answer.json["name"]?.string?.nilIfEmpty
    }

    /// Renews the session of that profile, whoever is watching by then. Only a rejected refresh token ends the session;
    /// a 429, 5xx or network error leaves it for the next request to retry.
    private func refreshed(_ profile: String) async -> MALSession? {
        if let running = refreshing[profile] { return await running.value }
        let settings = AppSettings.shared, ask = ask
        let task = Task<MALSession?, Never> {
            let current = settings.value(.malSession, of: profile)
            guard current.isConnected else { return nil }
            guard let answer = try? await MALAPI.tokenRequest(own: current.ownApp, clientID: current.clientID, fields: [
                ("grant_type", "refresh_token"), ("refresh_token", current.refreshToken),
            ], ask: ask) else { return nil }
            // Still that profile's after a switch: the old token is used up (BUG 242).
            guard settings.profiles.contains(where: { $0.id == profile }), settings.value(.malSession, of: profile) == current else { return nil }
            guard let tokens = MALAPI.parseTokens(answer) else {
                if answer.status == 400 || answer.status == 401 { MALAPI.store(nil, of: profile) }
                return nil
            }
            var next = current
            next.accessToken = tokens.access
            next.refreshToken = tokens.refresh
            next.expiresAt = Date().addingTimeInterval(tokens.expiresIn)
            MALAPI.store(next, of: profile)
            return next
        }
        refreshing[profile] = task
        let out = await task.value
        refreshing[profile] = nil
        return out
    }

    // MARK: Requests

    /// One authenticated request; `form` is sent url-encoded. The token is renewed when it is about to expire
    /// and once more when MyAnimeList answers 401. All of it with the sign-in of one person, `profile` or who is watching now:
    /// somebody else picked meanwhile must not get the change into their list (BUG 242).
    func request(_ path: String, method: String = "GET", form: [(String, String)]? = nil, of profile: String? = nil) async throws -> JSONValue {
        let settings = AppSettings.shared, profile = profile ?? settings.activeProfileID
        var current = settings.value(.malSession, of: profile)
        guard current.isConnected else { throw AnimeListFailure(status: 0, message: "MyAnimeList is not connected.") }
        if current.expiresAt < Date().addingTimeInterval(60), let renewed = await refreshed(profile) { current = renewed }
        func go(_ token: String) async throws -> IntegrationResponse {
            guard settings.activeProfileID == profile else { throw AnimeListFailure(status: 0, message: "Somebody else is watching now.") }
            var headers = ["Authorization": "Bearer \(token)"]
            var payload: Data?
            if let form {
                headers["Content-Type"] = "application/x-www-form-urlencoded"
                payload = Data(IntegrationHTTP.query(form).utf8)
            }
            return try await ask(MALAPI.base + path, method, headers, payload)
        }
        var answer = try await go(current.accessToken)
        if answer.status == 401, let renewed = await refreshed(profile) { answer = try await go(renewed.accessToken) }
        guard answer.isOK else { throw AnimeListFailure(status: answer.status, message: PlainError.answer("MyAnimeList", answer.status)) }
        return answer.json
    }

    private nonisolated static func entry(node: JSONValue?, status: JSONValue?) -> MALEntry {
        MALEntry(watched: status?["num_episodes_watched"]?.int ?? 0, status: status?["status"]?.string,
                 isRewatching: status?["is_rewatching"]?.bool ?? false, total: node?["num_episodes"]?.int ?? 0)
    }

    /// The viewer's entry for one title and the title's episode count.
    func entry(id: Int) async throws -> MALEntry {
        let info = try await request("/anime/\(id)?fields=num_episodes,my_list_status")
        return MALAPI.entry(node: info, status: info["my_list_status"])
    }

    func save(id: Int, progress: Int, status: String, of profile: String? = nil) async throws {
        _ = try await request("/anime/\(id)/my_list_status", method: "PATCH",
                              form: [("status", status), ("num_watched_episodes", String(progress))], of: profile)
    }

    /// The viewer's whole anime list by MAL id, so a sync asks once instead of once per title.
    func list() async throws -> [Int: MALEntry] {
        let profile = AppSettings.shared.activeProfileID
        var out: [Int: MALEntry] = [:]
        var offset = 0
        while offset < 20_000 {
            let page = try await request("/users/@me/animelist?fields=list_status,num_episodes&limit=1000&nsfw=true&offset=\(offset)", of: profile)
            for row in page["data"]?.array ?? [] {
                guard let id = row["node"]?["id"]?.int else { continue }
                out[id] = MALAPI.entry(node: row["node"], status: row["list_status"])
            }
            guard page["paging"]?["next"]?.string?.nilIfEmpty != nil else { break }
            offset += 1000
        }
        return out
    }
}
