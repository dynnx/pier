import Foundation

/// What `HarborCast` needs to know about this Apple TV.
@MainActor
enum HarborCastHost {
    static var deviceID: String { RemoteServer.shared.identifier }
    static var deviceName: String { RemoteServer.shared.deviceName }
    static let blockedText = "Pier can't search your network. Allow it in Settings, Privacy & Security, Local Network."

    static func willUseNetwork() {}

    /// Titles only; keys and channel lists stay between this Apple TV and the iPhone.
    static func key(for peer: HarborPeer) -> String? { nil }

    // MARK: Tokens

    private static let account = "harbors"

    private static var tokens: [String: String] {
        SublingSecrets.keychain.read(account).flatMap { try? JSONDecoder().decode([String: String].self, from: Data($0.utf8)) } ?? [:]
    }
    private static func save(_ tokens: [String: String]) {
        let text = (try? JSONEncoder().encode(tokens)).flatMap { String(data: $0, encoding: .utf8) }
        SublingSecrets.keychain.write(account, tokens.isEmpty ? nil : text)
    }

    static func token(for id: String) -> String? { tokens[id] }

    static func keep(_ token: String, for peer: HarborPeer, host: String, port: Int, key: String?) {
        var all = tokens
        all[peer.id] = token
        save(all)
        moved(peer, host: host, port: port)
    }

    // MARK: Addresses

    private static let placesKey = "harborCast.places"

    /// Paired ones, where they were last time.
    static var places: [HarborPlace] {
        let all = UserDefaults.standard.data(forKey: placesKey).flatMap { try? JSONDecoder().decode([HarborPlace].self, from: $0) } ?? []
        let known = tokens
        return all.filter { known[$0.id] != nil }
    }

    static func moved(_ peer: HarborPeer, host: String, port: Int) {
        guard token(for: peer.id) != nil else { return }
        let place = HarborPlace(id: peer.id, name: peer.name, kind: peer.kind, host: host, port: port)
        guard !places.contains(place) else { return }
        UserDefaults.standard.set(try? JSONEncoder().encode(places.filter { $0.id != peer.id } + [place]), forKey: placesKey)
    }

    /// Which devices this one knows is up to a grown-up.
    static var canAdd: Bool { !AppSettings.shared.activeProfile.isKid }

    static func forget(_ id: String) {
        var all = tokens
        guard all.removeValue(forKey: id) != nil else { return }
        save(all)
    }
}

extension PlayerSession {
    /// What plays here, as another Harbor can look it up. Nil for live channels, files and what only one addon knows.
    var castTitle: HarborCastTitle? {
        guard !isLive, request.kind == .video, let item = request.item else { return nil }
        let isAnime = item.isAnimeID || item.type == .anime
        let ids = [isAnime ? item.kitsuID.map { "kitsu:\($0)" } : nil, item.imdbID, item.id, item.tmdbID.map { "tmdb:\($0)" }]
        return HarborCastTitle(type: item.type == .anime && request.episode == nil ? "movie" : item.type.rawValue, ids: ids, name: item.title,
                               poster: item.poster?.absoluteString, season: request.episode?.season, episode: request.episode?.number,
                               position: state.position)
    }

    /// Set when `castTitle` is nil.
    var castRefusal: HarborCastRefusal? {
        if castTitle != nil { return nil }
        return isLive ? .live : request.url.isFileURL ? .file : .unknown
    }

    var castJob: HarborCast.Job {
        let wasPaused = state.paused
        return HarborCast.Job(
            title: { [weak self] in self?.castTitle },
            pause: { [weak self] in self?.setPaused(true) },
            resume: { [weak self] in if !wasPaused { self?.setPaused(false) } },
            sent: { [weak self] peer in
                guard let self, !self.stopped else { return }
                RemoteOverlay.shared.show(notice: "Playing on \(peer.name)")
                self.close()
            })
    }
}
