import Foundation

/// Whose debrid keys are in the Keychain. Each profile has its own, so the sealed sync can't hand one person's key to
/// another. A kid's profile, which syncs nothing and links nothing, plays with those of the first profile, or when that has
/// none, of the first grown-up who has.
@MainActor
enum DebridKeys {
    struct Vault {
        var get: (String) -> String? = { Keychain.get($0) }
        var set: (String?, String) -> Void = { Keychain.set($0, for: $1) }
        var isOutOfReach: (String) -> Bool = { Keychain.isOutOfReach($0) }
    }

    static func name(_ service: DebridService) -> String { "debrid.\(service.rawValue)" }
    /// The key's name in the sealed sync, the same in every Pier.
    static func shared(_ service: DebridService) -> String {
        let name = switch service {
        case .realDebrid: "realdebrid"
        case .torBox: "torbox"
        case .allDebrid: "alldebrid"
        case .premiumize: "premiumize"
        case .debridLink: "debridlink"
        }
        return "key|debrid|" + name
    }

    static func space(of profile: ProfileSpace, isKid: Bool, among people: [Profile] = [], vault: Vault = Vault()) -> ProfileSpace {
        guard isKid else { return profile }
        let first = ProfileSpace(id: ProfileSpace.firstID)
        func hasKey(_ space: ProfileSpace) -> Bool { DebridService.allCases.contains { vault.get(space.vault(name($0)))?.isEmpty == false } }
        return ([first] + people.filter { !$0.isKid }.map { ProfileSpace(id: $0.id) }).first(where: hasKey) ?? first
    }

    /// A new profile starts with the keys of whoever is watching, as with the addons.
    static func copy(from: ProfileSpace, to: ProfileSpace, vault: Vault = Vault()) {
        for service in DebridService.allCases { if let key = vault.get(from.vault(name(service))) { vault.set(key, to.vault(name(service))) } }
    }
    static func forget(_ space: ProfileSpace, vault: Vault = Vault()) {
        for service in DebridService.allCases { vault.set(nil, space.vault(name(service))) }
    }

    private static let splitKey = "harbor.debrid.split"

    /// Before, everyone on the phone shared one set of keys. Everyone goes on with it, except who had another one when
    /// they last synced: theirs was written over by somebody else's, and it comes back out of their own sealed file.
    /// `comesBack`: whether that file or a paired screen can still give it back to a profile.
    static func splitOnce(_ profiles: [Profile], active: String, marks: UserDefaults = .standard, vault: Vault = Vault(), comesBack: (String) -> Bool) {
        guard !marks.bool(forKey: splitKey) else { return }
        let held = DebridService.allCases.filter { vault.get(name($0)) != nil }
        guard !DebridService.allCases.contains(where: { vault.isOutOfReach(name($0)) }) else { return }
        // The first profile's names are the ones everybody used, so it comes last.
        let grownUps = held.isEmpty ? [] : profiles.filter { !$0.isKid }
        for profile in grownUps.filter({ $0.id != ProfileSpace.firstID }) + grownUps.filter({ $0.id == ProfileSpace.firstID }) {
            let space = ProfileSpace(id: profile.id), bookName = space.vault("link.vaultBook")
            let book = LinkBook(data: vault.get(bookName).map { Data($0.utf8) }, now: LinkSync.now)
            for service in held {
                guard let key = vault.get(name(service)) else { continue }
                let shared = shared(service), stamp = LinkValue.string(LinkSyncTable.stamp(LinkValue.string(key).data))
                let isTheirs = profile.id == active || book.items[shared] == nil || book.marks[shared] == String(decoding: stamp.data, as: UTF8.self) || !comesBack(profile.id)
                if !isTheirs { book.forget(shared) }
                if isTheirs != space.isFirst { vault.set(isTheirs ? key : nil, space.vault(name(service))) }
            }
            if let data = book.takeChanges() { vault.set(String(decoding: data, as: UTF8.self), bookName) }
        }
        marks.set(true, forKey: splitKey)
    }
}
