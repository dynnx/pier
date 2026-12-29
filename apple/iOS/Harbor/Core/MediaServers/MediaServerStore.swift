import Foundation
import Observation

/// The user's home media servers: sign-in, browsing and playback with progress reported back.
@MainActor
@Observable
final class MediaServerStore: PlaybackReporting {
    static let shared = MediaServerStore()

    private static let fileName = "media-servers.json"
    /// `MediaRef.metaId` prefix that marks playback as coming from a media server.
    static let mediaPrefix = "mediaserver:"

    private(set) var connections: [MediaServerConnection] = []
    /// Bumped when playback ends, so open screens refresh watched state.
    private(set) var revision = 0
    /// The revision at which a title, or a show through its episode, was last played.
    @ObservationIgnored private var played: [String: Int] = [:]
    func wasPlayed(_ id: String, on connectionId: String, since revision: Int) -> Bool { played[connectionId + "/" + id, default: 0] > revision }

    private struct Session {
        var client: MediaServerClient
        var item: MediaServerItem
        var versionId: String
        var lastReport = Date.distantPast
    }

    @ObservationIgnored private var tokens: [String: String] = [:]
    @ObservationIgnored private var sessions: [String: Session] = [:]
    /// Whoever was receiving player progress before us (the library store).
    @ObservationIgnored private weak var downstream: PlaybackReporting?

    private init() {
        connections = Storage.restore([MediaServerConnection].self, from: Self.fileName) ?? []
    }
    /// The file couldn't be opened before.
    func openAgain() {
        guard Storage.isClosed(Self.fileName) else { return }
        connections = Storage.restore([MediaServerConnection].self, from: Self.fileName) ?? []
        tokens = [:]
    }

    // MARK: Connections

    func connection(_ id: String) -> MediaServerConnection? { connections.first { $0.id == id } }

    private func token(for connection: MediaServerConnection) -> String? {
        if let t = tokens[connection.id] { return t }
        let t = MediaServerKeychain.get(connection.id)
        tokens[connection.id] = t
        return t
    }

    func client(for connection: MediaServerConnection) throws -> MediaServerClient {
        guard let token = token(for: connection) else { throw MediaServerError.missingToken }
        return MediaServerClient(connection, token: token)
    }

    /// Signs in and saves the server. `secret` is the password (Jellyfin / Emby) or the X-Plex-Token;
    /// only the resulting access token is kept, in the Keychain.
    @discardableResult
    func add(provider: MediaServerProvider, address: String, username: String, secret: String) async throws -> MediaServerConnection {
        let (origin, auth) = try await MediaServerClient.signIn(provider: provider, address: address, username: username, secret: secret)
        let host = URL(string: origin)?.host ?? origin
        let connection = MediaServerConnection(id: UUID().uuidString, provider: provider,
                                               name: auth.serverName?.nilIfEmpty ?? host, origin: origin,
                                               userId: auth.userId, userName: auth.userName)
        guard MediaServerKeychain.set(auth.token, for: connection.id) else { throw MediaServerError.missingToken }
        tokens[connection.id] = auth.token
        // Signing in to the same server again replaces the old entry.
        for old in connections where old.origin == origin && old.provider == provider && old.userId == auth.userId {
            remove(old.id)
        }
        connections.append(connection)
        save()
        return connection
    }

    func remove(_ id: String) {
        MediaServerKeychain.remove(id)
        tokens[id] = nil
        connections.removeAll { $0.id == id }
        sessions = sessions.filter { $0.value.client.connectionId != id }
        save()
    }

    private func save() { Storage.save(connections, to: Self.fileName) }

    // MARK: Playback

    /// Under a film's name in the player. A child isn't told which server it comes from (BUG 757).
    static func filmLine(year: Int?, from connection: MediaServerConnection) -> String? {
        [year.map(String.init), KidsGate.isActive ? nil : "\(connection.provider.name) · \(connection.name)"].compactMap { $0 }.joined(separator: " · ").nilIfEmpty
    }

    /// Builds a direct-play request for a movie or episode. `siblings` are the show's episodes in
    /// order, used to chain into the next one.
    func playbackRequest(for item: MediaServerItem, siblings: [MediaServerItem] = []) async throws -> PlaybackRequest {
        // A child gets what is known to suit their age, wherever it was started. An episode carries its show's number.
        let title = MetaItem(id: item.imdbId ?? Self.mediaPrefix + item.connectionId + ":" + (item.seriesId ?? item.id), type: item.kind == .movie ? "movie" : "series", name: item.title)
        if KidsGate.isActive, await KidsGate.answer(for: title) != .fits { throw MediaServerError.notForChildren }
        guard let connection = connection(item.connectionId) else { throw MediaServerError.missingToken }
        let client = try client(for: connection)
        // Lists don't carry file details or fresh progress; ask for the item itself.
        var full = (try? await client.item(item.id)) ?? item
        // Left meanwhile: the server isn't told that anything started.
        try Task.checkCancellation()
        full.seriesId = full.seriesId ?? item.seriesId
        full.seriesTitle = item.seriesTitle ?? full.seriesTitle
        full.imdbId = item.kind == .episode ? item.imdbId : (full.imdbId ?? item.imdbId)
        guard let version = full.versions.first, let url = client.streamURL(item: full, version: version) else {
            throw MediaServerError.noPlayableVersion
        }

        let metaId = Self.mediaPrefix + connection.id + ":" + full.id
        var req = PlaybackRequest(url: url, headers: client.playbackHeaders, title: full.seriesTitle ?? full.title)
        if full.kind == .episode {
            req.subtitle = [full.episodeTag, full.title].compactMap { $0 }.joined(separator: " — ").nilIfEmpty
        } else {
            req.subtitle = Self.filmLine(year: full.year, from: connection)
        }
        // Jellyfin and Emby serve artwork without sign-in; Plex artwork needs the token, so it is skipped here.
        let publicArt = connection.provider != .plex
        if publicArt { req.artwork = (full.backdropPath ?? full.posterPath).flatMap(client.url) }
        if AppSettings.shared.resumePlayback, !full.played, full.positionMs > 15_000, full.fraction < max(0.95, LibraryStore.finishedRatio) {
            req.resumeAt = full.positionMs / 1000
        }
        req.media = MediaRef(metaId: metaId, type: full.kind == .episode ? "series" : "movie", videoId: metaId,
                             name: full.seriesTitle ?? full.title,
                             poster: publicArt ? full.posterPath.flatMap(client.url)?.absoluteString : nil,
                             background: nil, season: full.season, episode: full.episode,
                             episodeTitle: full.kind == .episode ? full.title : nil, imdbId: full.imdbId)
        if publicArt {
            req.externalSubtitles = version.subtitles.compactMap { s in
                guard let u = client.url(s.path) else { return nil }
                return SubtitleTrack(id: "server-\(s.id)", url: u.absoluteString, lang: s.language ?? "und", label: s.title)
            }
        }
        if let i = siblings.firstIndex(where: { $0.id == item.id }), i + 1 < siblings.count {
            let next = siblings[i + 1]
            req.nextEpisode = { try await MediaServerStore.shared.playbackRequest(for: next, siblings: siblings) }
        }

        installReporter()
        sessions[metaId] = Session(client: client, item: full, versionId: version.id)
        let startMs = (req.resumeAt ?? 0) * 1000
        Task { await client.reportStart(item: full, versionId: version.id, positionMs: startMs) }
        return req
    }

    // MARK: Progress (PlaybackReporting)

    /// Puts this store in front of the app's progress reporter. Server playback is reported to the
    /// server; everything else is passed straight through.
    private func installReporter() {
        let presenter = PlayerPresenter.shared
        guard presenter.reporter !== self else { return }
        downstream = presenter.reporter
        presenter.reporter = self
    }

    func playbackProgress(media: MediaRef, position: Double, duration: Double) {
        guard media.metaId.hasPrefix(Self.mediaPrefix) else {
            downstream?.playbackProgress(media: media, position: position, duration: duration)
            return
        }
        guard var session = sessions[media.metaId], Date().timeIntervalSince(session.lastReport) >= 10 else { return }
        session.lastReport = Date()
        sessions[media.metaId] = session
        let s = session
        Task { await s.client.reportProgress(item: s.item, versionId: s.versionId, positionMs: position * 1000, durationMs: duration * 1000) }
    }

    func playbackEnded(media: MediaRef, position: Double, duration: Double, finished: Bool) {
        guard media.metaId.hasPrefix(Self.mediaPrefix) else {
            downstream?.playbackEnded(media: media, position: position, duration: duration, finished: finished)
            return
        }
        guard let s = sessions.removeValue(forKey: media.metaId) else { return }
        let done = finished || (duration > 0 && position / duration >= LibraryStore.finishedRatio)
        Task {
            await s.client.reportProgress(item: s.item, versionId: s.versionId, positionMs: position * 1000,
                                          durationMs: duration * 1000, stopped: true)
            if done { await s.client.setWatched(item: s.item, watched: true) }
            for id in [s.item.id, s.item.seriesId].compactMap({ $0 }) { played[s.client.connectionId + "/" + id] = revision + 1 }
            revision += 1
        }
    }
}
