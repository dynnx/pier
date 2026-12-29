import Foundation
import Security

/// Subling's GitHub sign-in (its word sync): kept in the Keychain, never in Subling's storage file, and shared with the
/// same person's other devices as `key|subling` (`{"token", "login"}`) in the sealed sync file, the same in every
/// Pier. Signing in to Subling on one device signs it in on the others that have the passphrase.
@MainActor
enum SublingSignIn {
    /// Subling's own key for it, `{"token", "login", "gistId", "auto"}` or `{"off": true}`, in its `local` storage area.
    static let storageKey = "syncConfig"

    enum Kept: Equatable {
        case value(String)
        case none
        /// The Keychain can't be read yet, such as before the first unlock after a restart.
        case unreadable
    }

    /// Each profile has its own. The first one keeps the plain name: what was saved before profiles had their own doesn't
    /// say whose it is, so it stays there and is never handed to anybody else.
    static func account(_ profile: ProfileSpace) -> String { profile.isFirst ? "sync.ios" : "sync.ios.\(profile.id)" }

    static func forget(_ profile: ProfileSpace) { _ = SublingSecrets.keychain.write(account(profile), nil) }

    private struct Config {
        var token: String?
        var login: String?
        var off: Bool
    }

    private static func config(_ text: String?) -> Config? {
        guard let text, let json = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return nil }
        let token = (json["token"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        return Config(token: token, login: json["login"] as? String, off: json["off"] as? Bool == true)
    }

    /// What a profile's Subling holds now: its running store when there is one, the Keychain otherwise.
    private static func held(_ profile: ProfileSpace, _ secrets: SublingSecrets) -> Kept {
        if let store = SublingRuntime.current?.store, store.space == profile {
            return store.text("local", storageKey).map(Kept.value) ?? .none
        }
        return secrets.read(account(profile))
    }

    /// As `key|subling` in the profile's sealed sync file. Not for the file of whoever signed in to Pier after its owner: with
    /// it their other devices would put their words on the first person's GitHub.
    static func shared(_ profile: ProfileSpace, secrets: SublingSecrets = .keychain, owners: SublingOwners? = nil) -> LinkValue? {
        let owners = owners ?? SublingOwners()
        guard case .value(let text) = held(profile, secrets), let held = config(text), let token = held.token, !held.off,
              !owners.isAnothers(token, login: held.login ?? "") else { return nil }
        owners.note(token)
        return .object(["token": .string(token), "login": .string(held.login ?? "")])
    }

    /// Another device's sign-in. Taken only where this profile has none and Subling wasn't turned off here; a sign-out never
    /// spreads. A profile that goes on with a copy of the words everybody shared isn't signed in by itself: that would put
    /// other people's words on this person's GitHub. They can still sign in from Subling's own settings.
    static func adopt(_ value: LinkValue, for profile: ProfileSpace, secrets: SublingSecrets = .keychain, owners: SublingOwners? = nil) {
        guard let token = value["token"]?.token, !SublingFiles.hasSharedWords(profile),
              !(owners ?? SublingOwners()).isAnothers(token, login: value["login"]?.text(100) ?? "") else { return }
        let mine: Config?
        switch held(profile, secrets) {
        case .unreadable: return
        case .none: mine = nil
        case .value(let text): mine = config(text)
        }
        guard mine?.token == nil, mine?.off != true else { return }
        if let runtime = SublingRuntime.current, runtime.store.space == profile {
            // Subling checks it with GitHub and syncs, as after its own sign-in.
            Task { _ = try? await runtime.send(["type": "sync.config.set", "token": token]) }
            return
        }
        let login = value["login"]?.text(100) ?? ""
        let made: [String: Any] = ["token": token, "login": login, "gistId": NSNull(), "auto": true]
        guard let data = try? JSONSerialization.data(withJSONObject: made), let text = String(data: data, encoding: .utf8) else { return }
        _ = secrets.write(account(profile), text)
    }
}

/// The Keychain items of Subling's sign-ins, by account name.
struct SublingSecrets {
    var read: (String) -> SublingSignIn.Kept
    /// Keeps the text, or forgets it with nil. False when it was refused.
    var write: (String, String?) -> Bool

    static let keychain = SublingSecrets(
        read: { account in
            var query = item(account)
            query[kSecReturnData as String] = true
            query[kSecMatchLimit as String] = kSecMatchLimitOne
            var found: CFTypeRef?
            switch SecItemCopyMatching(query as CFDictionary, &found) {
            case errSecSuccess:
                guard let data = found as? Data, let text = String(data: data, encoding: .utf8) else { return .none }
                return .value(text)
            case errSecItemNotFound: return .none
            default: return .unreadable
            }
        },
        write: { account, text in
            let item = item(account)
            guard let text else {
                let status = SecItemDelete(item as CFDictionary)
                return status == errSecSuccess || status == errSecItemNotFound
            }
            let data = Data(text.utf8)
            let update = SecItemUpdate(item as CFDictionary, [kSecValueData as String: data] as CFDictionary)
            if update == errSecSuccess { return true }
            guard update == errSecItemNotFound else { return false }
            var new = item
            new[kSecValueData as String] = data
            new[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            return SecItemAdd(new as CFDictionary, nil) == errSecSuccess
        })

    private static func item(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "harbor.subling", kSecAttrAccount as String: account]
    }
}

/// Where each profile's words, cards and Subling settings are.
@MainActor
enum SublingFiles {
    private static let name = "subling-storage.json"
    private static let splitKey = "harbor.subling.split", copyKey = "harbor.subling.sharedWords", laterKey = "harbor.subling.split.later"

    /// The first profile keeps the file everybody used to share.
    static func url(for profile: ProfileSpace) -> URL {
        guard profile.isFirst else { return Storage.url(profile.file(name)) }
        // Subling's words, cards and settings stay apart from Harbor's own files.
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let folder = support.appendingPathComponent("Subling", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder.appendingPathComponent(name)
    }

    /// This profile started with a copy of the words everybody shared.
    static func hasSharedWords(_ profile: ProfileSpace) -> Bool { profile.defaults.bool(forKey: copyKey) }

    /// All profiles used one file. Nobody can tell whose words are in it, so nobody loses any: the first profile keeps it as
    /// it is, and the others that were here then go on with a copy, without the sign-in. False when it has to be tried again.
    @discardableResult
    static func splitOnce(profiles: [ProfileSpace]? = nil, marks: UserDefaults = .standard, shared: URL? = nil) -> Bool {
        guard !marks.bool(forKey: splitKey) else { return true }
        let from = shared ?? url(for: ProfileSpace(id: ProfileSpace.firstID))
        if FileManager.default.fileExists(atPath: from.path) {
            guard let raw = try? Data(contentsOf: from) else { return false } // before the first unlock
            if let saved = try? JSONDecoder().decode([String: [String: String]].self, from: raw) {
                let (copy, hasWords) = copy(saved), late = marks.stringArray(forKey: laterKey) ?? []
                for profile in profiles ?? ProfileStore.shared.profiles.map({ ProfileSpace(id: $0.id) }) where !profile.isFirst && !late.contains(profile.id) {
                    let to = url(for: profile)
                    guard !FileManager.default.fileExists(atPath: to.path) else { continue }
                    guard let out = try? JSONEncoder().encode(copy),
                          (try? out.write(to: to, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])) != nil else { return false }
                    if hasWords { profile.defaults.set(true, forKey: copyKey) }
                }
            }
        }
        marks.set(true, forKey: splitKey)
        marks.removeObject(forKey: laterKey)
        return true
    }
    /// Before a profile is added, made here or on another device: it never used the shared words, so it gets no copy of them,
    /// also when the split has to wait.
    @discardableResult
    static func splitBefore(_ new: ProfileSpace, profiles: [ProfileSpace]? = nil, marks: UserDefaults = .standard, shared: URL? = nil) -> Bool {
        if splitOnce(profiles: profiles, marks: marks, shared: shared) { return true }
        marks.set((marks.stringArray(forKey: laterKey) ?? []) + [new.id], forKey: laterKey)
        return false
    }

    /// A new profile starts with the Subling settings of whoever is watching, as with the rest of the settings, and no words.
    static func start(_ profile: ProfileSpace, from: ProfileSpace) {
        guard splitBefore(profile) else { return }
        let running = SublingRuntime.current?.store
        let store = running?.space == from ? running! : StorageStore(space: from)
        guard let settings = store.text("sync", "settings") else { return }
        let new = StorageStore(space: profile)
        _ = new.set("sync", items: ["settings": settings])
        new.save()
    }

    /// What another profile goes on with. Left out are the sign-in and what belongs to it, cards waiting for the first
    /// person's Anki, and what was removed: the first sync with another account would remove it there too.
    static func copy(_ saved: [String: [String: String]]) -> (values: [String: [String: String]], hasWords: Bool) {
        func object(_ text: String?) -> [String: Any]? {
            text.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
        }
        func text(_ object: [String: Any]) -> String? {
            (try? JSONSerialization.data(withJSONObject: object)).flatMap { String(data: $0, encoding: .utf8) }
        }
        var out = saved, local = saved["local"] ?? [:], hasWords = false
        for key in [SublingSignIn.storageKey, "syncState", "syncSettingsTs", "ankiQueue"] { local[key] = nil }
        for key in ["deck", "bookmarks"] {
            guard let all = object(local[key]) else { continue }
            let live = all.filter { ($0.value as? [String: Any])?["deleted"] as? Bool != true }
            if live.count != all.count { local[key] = text(live) }
            if !live.isEmpty { hasWords = true }
        }
        for key in Array(local.keys) where key.hasPrefix("wt:") {
            let words = object(local["w:" + key.dropFirst(3)]) ?? [:]
            guard let times = object(local[key]) else { continue }
            let live = times.filter { words[$0.key] != nil }
            if live.count != times.count { local[key] = text(live) }
        }
        if local.contains(where: { $0.key.hasPrefix("w:") && object($0.value)?.isEmpty == false }) { hasWords = true }
        out["local"] = local
        return (out, hasWords)
    }
}
