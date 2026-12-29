import Foundation
import Observation

/// A profile's Stremio sign-in. An empty `authKey` means signed out, so the setting never has to be optional.
struct StremioSession: Codable, Hashable {
    var authKey: String
    var user: StremioUser
    /// Stremio doesn't take the key any more. The sign-in stays for whose library this is; nothing is sent with it.
    var isRejected: Bool?

    static let signedOut = StremioSession(authKey: "", user: StremioUser(id: "", email: ""))
    var isValid: Bool { !authKey.isEmpty }
}

extension SettingKey where Value == StremioSession {
    /// Per profile, like upstream's `harbor.auth.<profile>`.
    static let stremioSession = SettingKey("stremio.session", default: StremioSession.signedOut)
}

extension Notification.Name {
    /// Posted right after a profile's Stremio session is written (sign in, sign out, key refresh).
    /// `AddonStore` and `LibraryStore` listen to this one; UI can rely on `.harborSourcesChanged`.
    static let stremioSessionChanged = Notification.Name("harbor.stremio.sessionChanged")
}

/// The active profile's Stremio account.
@MainActor
@Observable
final class StremioAccount {
    static let shared = StremioAccount()

    private(set) var isWorking = false

    private init() {}

    /// Read straight from settings so a profile switch is reflected without any reload step.
    var session: StremioSession? {
        held.flatMap { $0.isRejected == true ? nil : $0 }
    }
    private var held: StremioSession? {
        let stored = AppSettings.shared[.stremioSession]
        return stored.isValid ? stored : nil
    }
    /// Has to sign in again: until then nothing goes to or comes from Stremio, and everything here stays.
    var isRejected: Bool { held?.isRejected == true }
    /// Whose library and add-ons are here, also while the key is rejected.
    var owner: StremioUser? { held?.user }
    var isSignedIn: Bool { session != nil }
    var authKey: String? { session?.authKey }
    var user: StremioUser? { session?.user }
    /// Whether somebody else on this TV uses the same account.
    var isShared: Bool {
        guard let session = held else { return false }
        func email(_ session: StremioSession) -> String { session.user.email.trimmingCharacters(in: .whitespaces).lowercased() }
        let settings = AppSettings.shared, mine = email(session)
        return settings.profiles.contains {
            let other = settings.value(.stremioSession, of: $0.id)
            guard $0.id != settings.activeProfileID, !other.authKey.isEmpty else { return false }
            // Two sign-ins to one account have different keys.
            if !session.user.id.isEmpty, other.user.id == session.user.id { return true }
            return other.authKey == session.authKey || (!mine.isEmpty && email(other) == mine)
        }
    }
    var email: String? { session?.user.email.nilIfEmpty }
    var avatarURL: URL? { session?.user.avatarURL }

    func signIn(email: String, password: String) async throws {
        let trimmed = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !password.isEmpty else {
            throw StremioAPI.Failure(message: "Enter your Stremio email and password.")
        }
        isWorking = true
        defer { isWorking = false }
        let profile = AppSettings.shared.activeProfileID
        let result = try await StremioAPI.login(email: trimmed, password: password)
        guard AppSettings.shared.activeProfileID == profile else {
            throw StremioAPI.Failure(message: "The active profile changed while signing in. Try again.")
        }
        store(StremioSession(authKey: result.authKey, user: result.user))
    }

    /// Signs in with an auth key obtained elsewhere (the account is fetched to validate it).
    func signIn(authKey: String) async throws {
        let key = authKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !key.isEmpty else { throw StremioAPI.Failure(message: "The auth key is empty.") }
        isWorking = true
        defer { isWorking = false }
        let profile = AppSettings.shared.activeProfileID
        let user = try await StremioAPI.getUser(authKey: key)
        guard AppSettings.shared.activeProfileID == profile else {
            throw StremioAPI.Failure(message: "The active profile changed while signing in. Try again.")
        }
        store(StremioSession(authKey: key, user: user))
    }

    func signOut() {
        guard let current = held else { return }
        store(.signedOut)
        // Stremio ends this very sign-in, which the person's other devices use too once it was shared with them.
        guard !RemoteSync.shared.signedOut("key|stremio") else { return }
        Task.detached { try? await StremioAPI.logout(authKey: current.authKey) }
    }

    /// Re-reads the account (name, avatar). After a rejected key the person is asked to sign in again.
    func refreshUser(read: (String) async throws -> StremioUser = { try await StremioAPI.getUser(authKey: $0) }) async {
        guard let current = session else { return }
        let profile = AppSettings.shared.activeProfileID
        do {
            let user = try await read(current.authKey)
            guard AppSettings.shared.activeProfileID == profile, session?.authKey == current.authKey, user != current.user else { return }
            AppSettings.shared[.stremioSession] = StremioSession(authKey: current.authKey, user: user)
            LibraryStore.shared.accountAnswered(before: current.user, now: user)
        } catch let failure as StremioAPI.Failure {
            // Only an explicit answer from the API invalidates the session; a network error must not sign anyone out.
            if Self.isRejection(failure), AppSettings.shared.activeProfileID == profile, session?.authKey == current.authKey {
                store(StremioSession(authKey: current.authKey, user: current.user, isRejected: true))
            }
        } catch {}
    }

    static func isRejection(_ error: Error) -> Bool {
        guard let text = (error as? StremioAPI.Failure)?.message.lowercased() else { return false }
        return text.contains("session") || text.contains("auth")
    }

    // MARK: Sealed sync (`key|stremio`)

    var sharedSession: LinkValue? {
        guard let session else { return nil }
        return .object(email.map { ["authKey": .string(session.authKey), "email": .string($0)] } ?? ["authKey": .string(session.authKey)])
    }
    /// A sign-in from another device. The account is read again to check the key and fill in the name.
    func adoptShared(_ value: LinkValue) {
        guard let key = value["authKey"]?.token, key != held?.authKey else { return }
        let sent = value["email"]?.text(200) ?? ""
        // A new key for the account that is here already: its library stays.
        let isSame = owner?.email.nilIfEmpty.map { $0.caseInsensitiveCompare(sent) == .orderedSame } ?? false
        store(StremioSession(authKey: key, user: isSame ? owner ?? StremioUser(id: "", email: sent) : StremioUser(id: "", email: sent)))
        Task { await refreshUser() }
    }

    private func store(_ session: StremioSession) {
        AppSettings.shared[.stremioSession] = session
        NotificationCenter.default.post(name: .stremioSessionChanged, object: nil)
        NotificationCenter.default.post(name: .harborSourcesChanged, object: nil)
    }
}
