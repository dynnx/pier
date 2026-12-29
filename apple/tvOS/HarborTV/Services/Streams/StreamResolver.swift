import Foundation

enum StreamResolveError: LocalizedError, Sendable {
    /// Nothing on Apple TV can open this stream (bare torrent without debrid or server, YouTube id, web page).
    case unsupported(reason: String)
    /// The addon returned its "configure me" placeholder.
    case addonNotConfigured
    /// No configured debrid service holds the torrent yet.
    case notCached(services: [DebridService])
    case debrid(service: DebridService, failure: DebridFailure)
    /// The link answered with a stub far smaller than the stream promised.
    case invalidLink
    /// The torrent does not clearly contain the requested episode.
    case episodeNotFound
    case streamingServer(reason: String)
    /// The torrent could not be opened on this Apple TV.
    case torrent(reason: String)
    /// "Never play without debrid" is on and no service is linked.
    case onlyDebrid
    /// Ask first: nobody agreed yet that others in a torrent see the internet address here.
    case torrentNotice
    /// The same in a child's profile: only a grown-up can say yes (BUG 747).
    case torrentForGrownUp

    var errorDescription: String? {
        switch self {
        case .unsupported(let reason): return reason
        case .addonNotConfigured: return "This add-on needs to be configured before it can play"
        case .notCached(let services):
            return "Not cached on \(services.map(\.name).joined(separator: " or ")) yet. Pick a cached stream."
        case .debrid(let service, let failure): return "\(service.name): \(failure.errorDescription ?? failure.code)"
        case .invalidLink: return "The source returned a placeholder instead of the video"
        case .episodeNotFound: return "This torrent does not clearly contain the episode"
        case .streamingServer(let reason), .torrent(let reason): return reason
        case .onlyDebrid: return TorrentEngine.onlyDebridNote
        case .torrentForGrownUp: return NothingStarts.line
        case .torrentNotice: return TorrentEngine.notice + " Choose it from the title's list of sources to play it."
        }
    }
}

struct ResolvedStream: Sendable {
    enum Route: Hashable, Sendable {
        case direct
        case debrid(DebridService)
        case streamingServer
        case torrent
    }
    var request: PlaybackRequest
    var route: Route
    /// Name of the file being played, when known (for subtitle matching and the info panel).
    var filename: String?
    var filesize: Int64?
}

/// Turns a ranked stream into something the player can open.
enum StreamResolver {
    private static let minimumVideoBytes: Int64 = 80 * 1_048_576
    private static let trackerURL = StreamRx(#"^(udp|https?|wss?)://"#)

    static func resolve(_ stream: RankedStream, item: MediaItem, episode: Episode?) async throws -> PlaybackRequest {
        try await resolveDetailed(stream, item: item, episode: episode).request
    }

    enum TorrentWay { case debrid, server, own }

    /// The one way to play a torrent. A linked debrid service is never passed by, unless the viewer said so for this video.
    static func way(debrid: Bool, server: Bool, own: Bool, withoutDebrid: Bool, onlyDebrid: Bool, isChild: Bool = false) -> TorrentWay? {
        // That yes is a grown-up's (BUG 747).
        if debrid, !withoutDebrid || onlyDebrid || isChild { return .debrid }
        if onlyDebrid { return nil }
        return server ? .server : own ? .own : nil
    }

    /// - Parameters:
    ///   - episodes: the show's episodes in play order, carried into the request for next/previous.
    ///   - withoutDebrid: the viewer pressed "Play without debrid" for this video.
    static func resolveDetailed(_ stream: RankedStream, item: MediaItem, episode: Episode?, episodes: [Episode] = [],
                                withoutDebrid: Bool = false, preferences: StreamPreferences = .current()) async throws -> ResolvedStream {
        let offer = stream.offer
        let hintedName = offer.behaviorHints?.filename?.nilIfEmpty

        func finish(_ url: URL, headers: [String: String], route: ResolvedStream.Route, filename: String?, filesize: Int64?) -> ResolvedStream {
            var request = PlaybackRequest(url: url, title: item.title)
            request.headers = headers
            request.subtitle = episode.map { "\($0.code) · \($0.title)" }
            request.item = item
            request.episode = episode
            request.episodes = episodes
            request.externalSubtitles = offer.subtitles ?? []
            request.sourceLabel = sourceLabel(stream, route: route)
            request.bingeGroup = offer.behaviorHints?.bingeGroup
            switch route {
            case .debrid: DebridHealth.remember(url)
            // An add-on with the viewer's debrid key in it gives the service's link itself.
            case .direct where !preferences.activeDebrids.isEmpty && stream.facts.cached.values.contains(true): DebridHealth.remember(url)
            default: break
            }
            let name = filename?.nilIfEmpty ?? stream.filename
            StreamResolvedFiles.shared.remember(name, for: request.id)
            #if DEBUG
            print("[Stream] \(item.title) \(episode?.code ?? "") plays by \(route): \(name ?? "")")
            #endif
            return ResolvedStream(request: request, route: route, filename: name, filesize: filesize)
        }

        if let raw = offer.url?.trimmingCharacters(in: .whitespaces), !raw.isEmpty {
            if raw == "#" { throw StreamResolveError.addonNotConfigured }
            let lower = raw.lowercased()
            if lower.hasPrefix("http://") || lower.hasPrefix("https://"), let url = URL(string: raw) ?? encodedURL(raw) {
                return finish(url, headers: offer.requestHeaders, route: .direct, filename: nil, filesize: offer.behaviorHints?.videoSize)
            }
            if offer.infoHash == nil { throw StreamResolveError.unsupported(reason: "This kind of link can't be opened on Apple TV") }
        }

        guard let hash = offer.infoHash?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !hash.isEmpty else {
            throw StreamResolveError.unsupported(reason: stream.playability.reason
                ?? StreamPipeline.playability(offer, seeders: stream.facts.seeders, preferences).reason ?? "No playable source")
        }

        let seriesRequest = episode != nil || item.type.isEpisodic
        let hint = episode.map { StreamEpisodeHint(season: $0.season, episode: $0.number) }
        let expectedSize = offer.behaviorHints?.videoSize ?? (seriesRequest ? nil : stream.facts.size)
        let clients = preferences.debridClients

        switch way(debrid: !clients.isEmpty, server: preferences.remoteServerURL != nil && !preferences.torrentsDisabled,
                   own: preferences.torrentEngine && !preferences.torrentsDisabled,
                   withoutDebrid: withoutDebrid, onlyDebrid: preferences.neverWithoutDebrid, isChild: preferences.isForChild) {
        case .debrid:
            var failures: [(service: DebridService, failure: DebridFailure)] = []
            // Services known to hold the torrent go first.
            let ordered = clients.filter { stream.facts.cached[$0.service] == true } + clients.filter { stream.facts.cached[$0.service] != true }
            for client in ordered {
                try Task.checkCancellation()
                do {
                    let link = try await client.link(DebridFileRequest(hash: hash, fileIdx: offer.fileIdx, fileName: hintedName,
                                                                       hint: hint, seriesRequest: seriesRequest))
                    guard isPlausible(link.filesize, expected: expectedSize) else {
                        failures.append((client.service, DebridFailure("stub-or-error-video")))
                        continue
                    }
                    await DebridNotice.show(Dictionary(failures.filter { $0.failure.isAccountProblem }.map { ($0.service, $0.failure) }) { a, _ in a })
                    return finish(link.url, headers: [:], route: .debrid(client.service), filename: link.filename, filesize: link.filesize)
                } catch let failure as DebridFailure {
                    failures.append((client.service, failure))
                }
            }
            var (kind, detail) = DebridStop.kind(of: failures)
            if kind == .offline {
                if let outage = await DebridHealth.outage(preferences) {
                    kind = outage
                } else {
                    // It answers after all, so only this torrent didn't work.
                    kind = .failed
                    detail = failures.first.map { "\($0.service.name): \(DebridFailure("link-failure").errorDescription ?? "")." }
                }
                try Task.checkCancellation()
            }
            throw DebridStop(kind: kind, detail: detail, canGoWithout: kind != .noInternet && preferences.canGoWithoutDebrid)

        case .server:
            guard let base = preferences.remoteServerURL else { break }
            // The same question as on this Apple TV: others see who fetches it there too (BUG 783).
            if let missing = preferences.missingYes(byHand: withoutDebrid && !clients.isEmpty) { throw missing }
            let served = try await StreamingServer(base: base).stream(hash: hash, offer: offer, hint: hint, seriesRequest: seriesRequest)
            return finish(served.url, headers: [:], route: .streamingServer, filename: served.filename, filesize: served.filesize)

        case .own:
            // Someone with debrid just read the note on the card.
            if let missing = preferences.missingYes(byHand: withoutDebrid && !clients.isEmpty) { throw missing }
            let served = try await TorrentEngine.shared.open(hash: hash, offer: offer, hint: hint, seriesRequest: seriesRequest)
            let resolved = finish(served.url, headers: [:], route: .torrent, filename: served.filename, filesize: served.filesize)
            await TorrentEngine.shared.hold(served.ticket, for: resolved.request.id)
            return resolved

        case nil:
            if preferences.neverWithoutDebrid, !preferences.torrentsDisabled { throw StreamResolveError.onlyDebrid }
        }
        throw StreamResolveError.unsupported(reason: StreamPipeline.playability(offer, seeders: stream.facts.seeders, preferences).reason
            ?? StreamPipeline.torrentReason(preferences))
    }

    /// The file name of a request this resolver produced (PlaybackRequest has no field for it).
    static func filename(for request: PlaybackRequest) -> String? {
        StreamResolvedFiles.shared.name(for: request.id)
    }

    /// Debrid services answer a dead or misfiled torrent with a small notice video; refuse those.
    static func isPlausible(_ filesize: Int64?, expected: Int64?) -> Bool {
        guard let filesize, filesize > 0 else { return true }
        if filesize < minimumVideoBytes && (expected == nil || (expected ?? 0) > minimumVideoBytes) { return false }
        if let expected, expected > 100 * 1_048_576, Double(filesize) < Double(expected) * 0.4 { return false }
        return true
    }

    private static func encodedURL(_ raw: String) -> URL? {
        raw.addingPercentEncoding(withAllowedCharacters: .urlFragmentAllowed.union(.init(charactersIn: "%#"))).flatMap(URL.init(string:))
    }

    private static func sourceLabel(_ stream: RankedStream, route: ResolvedStream.Route) -> String {
        var parts = [stream.titleLine, stream.addon.name]
        if case .debrid(let service) = route { parts.append(service.name) }
        if route == .streamingServer { parts.append("Streaming server") }
        if route == .torrent { parts.append("Torrent") }
        if let size = stream.facts.size { parts.append(StreamFormat.bytes(size)) }
        return parts.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    static func trackers(from sources: [String]?) -> [String] {
        (sources ?? []).compactMap { source in
            if source.hasPrefix("tracker:") { return String(source.dropFirst(8)) }
            if source.hasPrefix("dht:") { return nil }
            return trackerURL.test(source) ? source : nil
        }
    }
}

/// Says once for each service that its account was refused, when something else played instead.
@MainActor
enum DebridNotice {
    private static var said: [DebridService: String] = [:]

    static func show(_ refused: [DebridService: DebridFailure]) {
        guard !ParentalGate.isActive else { return }
        for (service, failure) in refused where said[service] != failure.code {
            said[service] = failure.code
            InAppBanners.shared.show(InAppBanner(id: "debrid-\(service.rawValue)", symbol: "key", title: "\(service.name) was skipped",
                                                 message: "\(failure.errorDescription ?? failure.code). Check it in Settings."))
        }
    }
}

/// File names of recently resolved requests, kept in memory only.
final class StreamResolvedFiles: @unchecked Sendable {
    static let shared = StreamResolvedFiles()
    private let lock = NSLock()
    private var names: [UUID: String] = [:]
    private var order: [UUID] = []

    func remember(_ name: String?, for id: UUID) {
        guard let name, !name.isEmpty else { return }
        lock.lock(); defer { lock.unlock() }
        names[id] = name
        order.append(id)
        if order.count > 24 { names[order.removeFirst()] = nil }
    }

    func name(for id: UUID) -> String? {
        lock.lock(); defer { lock.unlock() }
        return names[id]
    }
}

/// A Stremio streaming server on the user's network (`server.js`, port 11470), which plays torrents for
/// the Apple TV.
struct StreamingServer: Sendable {
    let base: String

    struct Served: Sendable {
        var url: URL
        var filename: String?
        var filesize: Int64?
    }

    /// True when a streaming server answers at the address.
    func isReachable() async -> Bool {
        (try? await HTTP.data("\(base)/settings", timeout: 5)) != nil
    }

    func stream(hash: String, offer: StreamOffer, hint: StreamEpisodeHint?, seriesRequest: Bool) async throws -> Served {
        let trackers = StreamResolver.trackers(from: offer.sources)
        let guess: JSONValue = hint.map { .object(["season": .number(Double($0.season)), "episode": .number(Double($0.episode))]) } ?? .object([:])
        let body: JSONValue = .object([
            "torrent": .object(["infoHash": .string(hash)]),
            "peerSearch": .object(["sources": .array((["dht:\(hash)"] + trackers).map { .string($0) }),
                                   "min": .number(40), "max": .number(200)]),
            "guessFileIdx": guess,
        ])
        let created: JSONValue
        do {
            created = try await HTTP.sendJSON(JSONValue.self, "\(base)/\(hash)/create", json: body, timeout: 15)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw StreamResolveError.streamingServer(reason: "The streaming server did not answer. Check its address in settings.")
        }
        guard let raw = created["files"]?.array ?? created["torrent"]?["files"]?.array, !raw.isEmpty else {
            throw StreamResolveError.streamingServer(reason: "The streaming server could not load this torrent")
        }
        let files = raw.enumerated().map { position, f -> (idx: Int, entry: StreamFilePicker.Entry) in
            let path = (f["path"]?.string?.nilIfEmpty ?? f["name"]?.string ?? "").replacingOccurrences(of: "\\", with: "/")
            let size = Int64(f["length"]?.double ?? f["size"]?.double ?? 0)
            return (f["idx"]?.int ?? position, StreamFilePicker.Entry(id: nil, path: path, size: size))
        }

        let hintedName = offer.behaviorHints?.filename?.nilIfEmpty
        let chosen: Int
        switch StreamFilePicker.pick(files.map(\.entry), fileIdx: offer.fileIdx, hint: hint, fileName: hintedName,
                                     seriesRequest: seriesRequest, isVideo: StreamFilePicker.isServerVideo) {
        case .success(let index): chosen = index
        case .failure(.noVideoFile): throw StreamResolveError.streamingServer(reason: "This torrent has no video file")
        case .failure: throw StreamResolveError.episodeNotFound
        }
        let file = files[chosen]
        let name = file.entry.path.split(separator: "/").last.map(String.init)

        var query = trackers.map { ("tr", $0) }
        if let filename = hintedName ?? name { query.append(("f", filename)) }
        let suffix = query.isEmpty ? "" : "?" + DebridTransport.query(query)
        guard let url = URL(string: "\(base)/\(hash)/\(file.idx)\(suffix)") else {
            throw StreamResolveError.streamingServer(reason: "The streaming server address is not valid")
        }
        return Served(url: url, filename: name, filesize: file.entry.size > 0 ? file.entry.size : nil)
    }
}
