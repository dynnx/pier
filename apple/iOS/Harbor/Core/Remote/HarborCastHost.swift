import Foundation
import Security
import UIKit

/// What `HarborCast` needs to know about this iPhone. Screens it is paired with for the remote need no second code, and one
/// paired from the player is in the remote too.
@MainActor
enum HarborCastHost {
    static var deviceID: String { TVRemoteStore.shared.deviceId }
    static var deviceName: String { UIDevice.current.name }
    static let blockedText = "Pier can't search your network. Allow it in Settings, Privacy & Security, Local Network."

    static func willUseNetwork() { HarborReceiver.shared.networkWasUsed() }

    /// Shown to a screen so the two can be kept in sync later. Phones only take titles.
    static func key(for peer: HarborPeer) -> String? { peer.kind == "iphone" ? nil : LinkCenter.identityText }

    static func token(for id: String) -> String? { TVRemoteStore.shared.targets.first { $0.id == id }?.token ?? phones[id] }

    /// Paired screens, where they were last time.
    static var places: [HarborPlace] {
        TVRemoteStore.shared.targets.map { HarborPlace(id: $0.id, name: $0.name, kind: $0.kind, host: $0.host, port: $0.port) }
    }

    static func moved(_ peer: HarborPeer, host: String, port: Int) { TVRemoteStore.shared.moved(peer.id, host: host, port: port) }

    /// Which devices this one knows is up to a grown-up.
    static var canAdd: Bool { ProfileStore.shared.kid == nil }

    static func keep(_ token: String, for peer: HarborPeer, host: String, port: Int, key: String?) {
        if peer.kind == "iphone" {
            var all = phones
            all[peer.id] = token
            phones = all
        } else {
            TVRemoteStore.shared.adopt(TVRemoteTarget(id: peer.id, name: peer.name, host: host, port: port, token: token, kind: peer.kind,
                                                      key: LinkVaultBox.publicKey(key) == nil ? nil : key, profile: ProfileSpace.current.id))
        }
    }

    static func forget(_ id: String) {
        if let screen = TVRemoteStore.shared.targets.first(where: { $0.id == id }) {
            TVRemoteStore.shared.forgetRejected(screen)
        }
        var all = phones
        if all.removeValue(forKey: id) != nil { phones = all }
    }

    // MARK: Other iPhones

    private static let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                               kSecAttrService as String: "io.github.dynnx.harbor.cast", kSecAttrAccount as String: "phones"]

    private static var phones: [String: String] {
        get {
            var wanted = query
            wanted[kSecReturnData as String] = true
            var out: AnyObject?
            guard SecItemCopyMatching(wanted as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return [:] }
            return (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
        }
        set {
            SecItemDelete(query as CFDictionary)
            guard !newValue.isEmpty, let data = try? JSONEncoder().encode(newValue) else { return }
            var add = query
            add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            SecItemAdd(add as CFDictionary, nil)
        }
    }
}

extension PlayerViewModel {
    /// What plays here, as another Harbor can look it up. Nil for live channels, files and what only one addon knows, and
    /// for a child whose videos stay on this phone. Nor from a channel of one's own that doesn't count as watched: the other
    /// device would note it.
    var castTitle: HarborCastTitle? {
        guard !isLive, let media, !KidsGate.staysHere, request.own?.count != false else { return nil }
        return HarborCastTitle(type: media.type == "anime" && !media.isEpisode ? "movie" : media.type,
                               ids: media.isAnime ? [media.metaId, media.imdbId] : [media.imdbId, media.metaId],
                               name: media.name, poster: media.poster, season: media.season, episode: media.episode, position: position)
    }

    /// Set when `castTitle` is nil.
    var castRefusal: HarborCastRefusal? {
        if castTitle != nil { return nil }
        return isLive ? .live : currentURL.isFileURL ? .file : .unknown
    }

    var castJob: HarborCast.Job {
        let wasPaused = isPaused
        return HarborCast.Job(
            title: { [weak self] in self?.castTitle },
            pause: { [weak self] in self?.pause() },
            resume: { [weak self] in if !wasPaused { self?.play() } },
            sent: { [weak self] peer in
                Haptics.success()
                HarborReceiverOverlay.shared.show(notice: "Playing on \(peer.name)")
                guard let self, PlayerViewModel.current === self else { return }
                self.close()
                PlayerPresenter.shared.dismiss()
            })
    }
}
