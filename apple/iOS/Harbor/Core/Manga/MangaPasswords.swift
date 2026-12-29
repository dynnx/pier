import Foundation

/// The passwords of the manga servers, each profile's own. They were shared once, under the server's id alone;
/// that entry is the first profile's now, and the others still read it until they have one of their own.
struct MangaPasswords {
    static let serversFile = "manga-servers.json"

    let space: ProfileSpace
    var read: (String) -> String? = MangaKeychain.get
    var write: (String, String?) -> Void = { if let value = $1 { MangaKeychain.set(value, for: $0) } else { MangaKeychain.remove($0) } }
    /// The other profiles that have a server in their list.
    var others: @MainActor (String) -> [ProfileSpace] = { server in
        ProfileStore.shared.profiles.map { ProfileSpace(id: $0.id) }.filter { !$0.isFirst && MangaPasswords.servers(of: $0).contains(server) }
    }

    static func servers(of space: ProfileSpace) -> [String] {
        (Storage.load([MangaServer].self, from: space.file(serversFile)) ?? []).map(\.id)
    }

    func get(_ server: String) -> String? { read(space.vault(server)) ?? read(server) }

    /// `nil` removes it, for this profile only.
    @MainActor func set(_ value: String?, for server: String) {
        if space.isFirst, let shared = read(server) {
            for other in others(server) where read(other.vault(server)) == nil { write(other.vault(server), shared) }
        }
        write(space.vault(server), value)
    }

    /// For a new profile that starts with this one's servers.
    @MainActor func copy(to new: ProfileSpace) {
        for server in Self.servers(of: space) { if let value = get(server) { write(new.vault(server), value) } }
    }

    /// The profile is deleted. Before its files, which say what there is.
    @MainActor func forgetAll() {
        for server in Self.servers(of: space) { write(space.vault(server), nil) }
    }
}
