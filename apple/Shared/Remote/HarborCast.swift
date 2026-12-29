import Foundation
import Network
import Observation

// Moves what plays here to Harbor on another device at home. One file for both apps (apple/Shared);
// what differs per device is in HarborCastHost, in each app.
//
// It uses the link the iPhone remote uses: `_harbor-link._tcp`, /remote/v1, a four digit code once, then a token.

/// Harbor on another device, as found on the network.
struct HarborPeer: Identifiable, Equatable {
    var id: String
    var name: String
    /// "googletv", "mac", "browser" or "iphone"; an Apple TV was first and says nothing.
    var kind: String?
    var endpoint: NWEndpoint
    /// Not announced on the network: it answered at an address known from before, or typed in.
    var isByAddress = false

    var brand: String {
        // A computer's answer at its address doesn't say what it is.
        if isByAddress, kind == nil { return "Pier" }
        return switch kind {
        case "googletv": "Google TV"
        case "mac": "Computer"
        #if !os(tvOS)
        case "browser": "Browser"
        #endif
        case "iphone": "iPhone"
        default: "Apple TV"
        }
    }
    var symbol: String {
        if isByAddress, kind == nil { return "display" }
        return switch kind {
        case "googletv": "tv"
        #if os(tvOS)
        case "mac": "desktopcomputer"
        #else
        case "mac", "browser": "desktopcomputer"
        #endif
        case "iphone": "iphone"
        default: "appletv"
        }
    }
}

/// What the other Harbor is told to play. Never an address, a source or a login: it looks the title up itself.
struct HarborCastTitle: Equatable {
    var type: String
    var id: String
    var name: String
    var poster: String?
    var videoId: String?
    var position: Double = 0

    /// Nil when another Harbor couldn't look the title up, as with a file or one addon's own id.
    init?(type: String, ids: [String?], name: String, poster: String?, season: Int?, episode: Int?, position: Double) {
        guard let id = ids.compactMap({ $0 }).first(where: Self.isKnown) else { return nil }
        let isAnime = Self.animePrefixes.contains { id.hasPrefix($0) }
        if episode == nil, !isAnime, type != "movie" { return nil }
        self.id = id
        self.name = name
        self.type = isAnime ? "anime" : episode == nil ? "movie" : "series"
        self.poster = Self.publicPicture(poster)
        videoId = episode.map { isAnime ? "\(id):\($0)" : "\(id):\(season ?? 1):\($0)" }
        self.position = position.isFinite ? max(0, position.rounded(.down)) : 0
    }

    private static let animePrefixes = ["kitsu:", "mal:", "anilist:", "anidb:"]

    private static func isKnown(_ id: String) -> Bool {
        id.range(of: #"^(tt\d+|tmdb:((movie|tv|series):)?\d+|(kitsu|mal|anilist|anidb):\d+)$"#, options: .regularExpression) != nil
    }

    private static let pictureHosts: Set<String> = [
        "image.tmdb.org", "images.metahub.space", "episodes.metahub.space", "live.metahub.space", "cdn.myanimelist.net",
        "s4.anilist.co", "media.kitsu.app", "media.kitsu.io", "artworks.thetvdb.com", "assets.fanart.tv", "i.ytimg.com",
    ]

    /// Rated posters and media servers put a key in the address, so only a plain one from a well-known host goes along.
    static func publicPicture(_ text: String?) -> String? {
        guard let text, var parts = URLComponents(string: text), parts.user == nil, parts.password == nil, parts.port == nil,
              let host = parts.host?.lowercased(), pictureHosts.contains(host) else { return nil }
        parts.scheme = "https"
        parts.query = nil
        parts.fragment = nil
        return parts.string
    }

    var body: [String: Any] {
        var out: [String: Any] = ["type": type, "id": id, "name": name]
        if let poster { out["poster"] = poster }
        if let videoId { out["videoId"] = videoId }
        if position > 0 { out["position"] = position }
        return out
    }
}

@Observable
@MainActor
final class HarborCast {
    static let shared = HarborCast()

    enum Stage: Equatable {
        case list
        case contacting(HarborPeer), code(HarborPeer), checking(HarborPeer), sending(HarborPeer)

        var peer: HarborPeer? {
            switch self {
            case .list: nil
            case .contacting(let peer), .code(let peer), .checking(let peer), .sending(let peer): peer
            }
        }
        var isBusy: Bool {
            switch self {
            case .list, .code: false
            default: true
            }
        }
    }

    /// The player that gives the title away.
    struct Job {
        /// Asked when it is sent, so the position is the one of that moment.
        var title: () -> HarborCastTitle?
        var pause: () -> Void
        var resume: () -> Void
        /// It plays over there now, so it ends here.
        var sent: (HarborPeer) -> Void
    }

    /// What `HarborCast` needs from the network, so tests can stand in for it.
    @MainActor
    struct Network {
        /// Listens for announced Piers until the returned closure is called. `blocked` is called when this device may not search.
        var browse: @MainActor (_ hear: @escaping @MainActor ([HarborPeer]) -> Void, _ blocked: @escaping @MainActor () -> Void) -> () -> Void
        var info: (_ host: String, _ port: Int) async -> HarborAddress.Info?
        var places: @MainActor () -> [HarborPlace]
        var wait: (_ seconds: Double) async -> Void
    }

    /// Announced ones first in line: one that is also known by its address is listed once, as it was announced.
    var peers: [HarborPeer] {
        (nearby + answering.filter { one in !nearby.contains { $0.id == one.id } })
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }
    private var nearby: [HarborPeer] = []
    /// Known by address, and answering there right now.
    private var answering: [HarborPeer] = []
    /// True for the first seconds of a search, before "nothing found" would be fair.
    private(set) var looking = false
    private(set) var stage = Stage.list
    var problem: String?

    /// What "Add by address" holds.
    var typed = ""
    private(set) var isAdding = false
    private(set) var addProblem: String?

    @ObservationIgnored private let network: Network
    @ObservationIgnored private var stopBrowsing: (() -> Void)?
    @ObservationIgnored private var round = 0
    @ObservationIgnored private var heard: Set<String> = []
    @ObservationIgnored private var searchTask: Task<Void, Never>?
    @ObservationIgnored private var addTask: Task<Void, Never>?
    /// Typed in while this list is open. A paired one is remembered by `HarborCastHost`.
    @ObservationIgnored private var added: [HarborPlace] = []
    @ObservationIgnored private var job: Job?
    @ObservationIgnored private var address: (host: String, port: Int)?
    @ObservationIgnored private var turn = 0

    init(_ network: Network = .live) { self.network = network }

    // MARK: Finding

    /// From the list's `onAppear`.
    func begin() {
        addProblem = nil
        // Closed and opened again while a title is on its way: its answer still counts, or it would play here and there.
        if !stage.isBusy {
            stage = .list
            problem = nil
            turn += 1
        }
        guard searchTask == nil else { return }
        searchAgain()
    }

    /// The question gets lost on some Wi-Fi, so it is asked a few times. Afterwards only the known addresses are looked at,
    /// for one that wakes up or goes to sleep while the list is open.
    func searchAgain() {
        searchTask?.cancel()
        problem = nil
        looking = true
        heard = []
        searchTask = Task { [weak self, network] in
            for pause in [3.0, 4, 5] {
                self?.askAround()
                async let known: Void? = self?.askKnown()
                await network.wait(pause)
                _ = await known
                guard !Task.isCancelled else { return }
            }
            self?.closeSearch()
            while !Task.isCancelled {
                await network.wait(10)
                guard !Task.isCancelled else { return }
                await self?.askKnown()
            }
        }
    }

    /// What an earlier search found and this one didn't is gone. One lost answer out of three doesn't count.
    private func closeSearch() {
        looking = false
        nearby.removeAll { !heard.contains($0.id) }
    }

    private func askAround() {
        stopBrowsing?()
        round += 1
        var listed: Set<String> = []
        let round = round
        // What the last question found stays, so the list doesn't blink; a listener takes away only what it saw leave.
        stopBrowsing = network.browse({ [weak self] found in
            guard let self, self.round == round else { return }
            var seen: Set<String> = [HarborCastHost.deviceID]
            if problem == HarborCastHost.blockedText { problem = nil }
            let now = found.filter { !$0.id.isEmpty && seen.insert($0.id).inserted }, ids = Set(now.map(\.id))
            nearby = nearby.filter { !ids.contains($0.id) && !listed.contains($0.id) } + now
            listed = ids
            heard.formUnion(ids)
        }, { [weak self] in
            guard let self, self.round == round else { return }
            nearby = []
            looking = false
            problem = HarborCastHost.blockedText
        })
    }

    /// Who answers at the known addresses. Another Pier may live there by now, or a second one on the same computer: only the
    /// same id counts.
    private func askKnown() async {
        // A typed address first: it is newer than the remembered one.
        let places = added + network.places()
        let info = network.info
        let answers = await withTaskGroup(of: (Int, HarborAddress.Info?).self) { group in
            for (index, place) in places.enumerated() { group.addTask { (index, await info(place.host, place.port)) } }
            return await group.reduce(into: [Int: HarborAddress.Info]()) { $0[$1.0] = $1.1 }
        }
        guard !Task.isCancelled else { return }
        var seen: Set<String> = [HarborCastHost.deviceID]
        // One typed in while the others were asked stays, also when its old address was among them.
        let late = added.filter { !places.contains($0) }.map(\.id)
        let new = answering.filter { late.contains($0.id) }
        seen.formUnion(late)
        answering = places.enumerated().compactMap { index, place in
            guard let answer = answers[index], answer.id == place.id, seen.insert(place.id).inserted else { return nil }
            return Self.peer(place, answer)
        } + new
    }

    private static func peer(_ place: HarborPlace, _ info: HarborAddress.Info) -> HarborPeer? {
        guard let port = NWEndpoint.Port(rawValue: UInt16(clamping: place.port)) else { return nil }
        return HarborPeer(id: place.id, name: info.name, kind: info.kind ?? place.kind,
                          endpoint: .hostPort(host: NWEndpoint.Host(place.host), port: port), isByAddress: true)
    }

    /// "Add by address": puts the Pier that answers there in the list. Choosing it then asks for its code, as with any other.
    func addTyped() {
        guard !isAdding, !typed.isEmpty else { return }
        isAdding = true
        addProblem = nil
        let text = typed
        addTask = Task {
            let answer = await HarborAddress.find(text, ask: network.info)
            guard !Task.isCancelled else { return }
            isAdding = false
            switch answer {
            case .failure(let failure): addProblem = failure.words
            case .success(let place) where place.id == HarborCastHost.deviceID: addProblem = "That is this \(CastHere.name)."
            case .success(var place):
                // A computer's answer doesn't say what it is; the pairing does.
                place.kind = place.kind ?? network.places().first { $0.id == place.id }?.kind
                added.removeAll { $0.id == place.id }
                added.insert(place, at: 0)
                let info = HarborAddress.Info(app: "HarborTV", id: place.id, name: place.name, kind: place.kind)
                answering.removeAll { $0.id == place.id }
                if let peer = Self.peer(place, info) { answering.append(peer) }
                if typed == text { typed = "" }
            }
        }
    }

    /// From the list's `onDisappear`. A title on its way still arrives.
    func end() {
        searchTask?.cancel()
        searchTask = nil
        addTask?.cancel()
        isAdding = false
        stopBrowsing?()
        stopBrowsing = nil
        round += 1
        looking = false
        nearby = []
        answering = []
        added = []
        addProblem = nil
        if !stage.isBusy { back() }
    }

    func isPaired(_ peer: HarborPeer) -> Bool { HarborCastHost.token(for: peer.id) != nil }

    // MARK: Sending

    func pick(_ peer: HarborPeer, _ job: Job) {
        guard !stage.isBusy else { return }
        self.job = job
        problem = nil
        turn += 1
        let turn = turn
        stage = .contacting(peer)
        Task {
            let known = (added + network.places()).filter { $0.id == peer.id }
            var found = peer.isByAddress ? nil : await HarborAddress.resolve(peer.endpoint)
            // By address, also when it was announced but can't be reached that way. The address may have gone to another device
            // since, and a token must not go there.
            for place in known where found == nil {
                if await network.info(place.host, place.port)?.id == peer.id { found = (place.host, place.port) }
            }
            guard let found else { return fail(peer, .off, turn) }
            // Forgotten over there it asks for a code, and has to stay in the list for that.
            if let place = known.first, turn == self.turn, !added.contains(where: { $0.id == peer.id }) {
                added.append(HarborPlace(id: peer.id, name: peer.name, kind: peer.kind ?? place.kind, host: found.host, port: found.port))
            }
            guard turn == self.turn else { return }
            address = found
            if let token = HarborCastHost.token(for: peer.id) { await send(peer, token, turn) } else { await askCode(peer, nil, turn) }
        }
    }

    func submit(code: String) {
        guard case .code(let peer) = stage, let address else { return }
        problem = nil
        turn += 1
        let turn = turn
        stage = .checking(peer)
        Task {
            var body: [String: Any] = ["deviceId": HarborCastHost.deviceID, "code": code]
            body["key"] = HarborCastHost.key(for: peer)
            let answer = await Self.post(address, "/pair/finish", body)
            // The other one knows this device now, so its token is worth keeping even if the list was closed.
            if answer.problem == nil, let token = answer.body["token"] as? String, !token.isEmpty {
                HarborCastHost.keep(token, for: peer, host: address.host, port: address.port, key: answer.body["key"] as? String)
                guard turn == self.turn else { return }
                return await send(peer, token, turn)
            }
            fail(peer, answer.problem ?? .off, turn)
        }
    }

    /// Back to the list.
    func back() {
        turn += 1
        stage = .list
        problem = nil
        job = nil
    }

    private func askCode(_ peer: HarborPeer, _ why: String?, _ turn: Int) async {
        guard let address else { return }
        let answer = await Self.post(address, "/pair/start", ["deviceId": HarborCastHost.deviceID, "deviceName": HarborCastHost.deviceName])
        guard turn == self.turn else { return }
        if let found = answer.problem { return fail(peer, found, turn) }
        stage = .code(peer)
        problem = why
    }

    private func send(_ peer: HarborPeer, _ token: String, _ turn: Int) async {
        guard let address, let job else { return }
        guard let title = job.title() else { return fail(peer, .told("“\(peer.name)” can't look this title up."), turn) }
        stage = .sending(peer)
        job.pause()
        let answer = await Self.post(address, "/open", title.body, token: token)
        guard turn == self.turn else { return }
        guard let found = answer.problem else {
            HarborCastHost.moved(peer, host: address.host, port: address.port)
            self.job = nil
            stage = .list
            return job.sent(peer)
        }
        job.resume()
        if found == .pair {
            // Forgotten over there.
            HarborCastHost.forget(peer.id)
            stage = .contacting(peer)
            return await askCode(peer, found.text(peer.name), turn)
        }
        fail(peer, found, turn)
    }

    private func fail(_ peer: HarborPeer, _ found: Problem, _ turn: Int) {
        guard turn == self.turn else { return }
        stage = found == .wrongCode ? .code(peer) : .list
        problem = found.text(peer.name)
    }

    // MARK: The calls

    enum Problem: Equatable {
        case off, pair, wrongCode, expired, busy, slowDown
        case told(String)

        func text(_ name: String) -> String {
            switch self {
            case .off: "\(name) isn't answering. Check that Pier is open there."
            case .pair: "\(name) asks for a new code."
            case .wrongCode: "That code doesn't match."
            case .expired: "That code ran out. Choose \(name) again for a new one."
            case .busy: "Another device is being paired with \(name) right now. Try again in a moment."
            case .slowDown: "Too many tries. Wait a moment, then try again."
            case .told(let message): message
            }
        }
    }

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.waitsForConnectivity = false
        config.urlCache = nil
        return URLSession(configuration: config, delegate: HarborAddress.NoRedirects(), delegateQueue: nil)
    }()

    private static func post(_ to: (host: String, port: Int), _ path: String, _ body: [String: Any],
                             token: String? = nil) async -> (body: [String: Any], problem: Problem?) {
        guard let url = URL(string: "http://\(to.host):\(to.port)/remote/v1\(path)"),
              let data = try? JSONSerialization.data(withJSONObject: body) else { return ([:], .off) }
        var request = URLRequest(url: url, timeoutInterval: 8)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        request.httpBody = data
        guard let (reply, response) = try? await session.data(for: request), let status = (response as? HTTPURLResponse)?.statusCode else {
            return ([:], .off)
        }
        let answer = (try? JSONSerialization.jsonObject(with: reply)) as? [String: Any] ?? [:]
        if (200..<300).contains(status) { return (answer, nil) }
        switch answer["error"] as? String {
        case "wrong-code": return (answer, .wrongCode)
        case "expired": return (answer, .expired)
        case "busy": return (answer, .busy)
        case "slow-down": return (answer, .slowDown)
        default: break
        }
        if status == 401 { return (answer, .pair) }
        let message = (answer["message"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).prefix(200) ?? ""
        return (answer, message.isEmpty ? .off : .told(String(message)))
    }
}

@MainActor
extension HarborCast.Network {
    static let live = HarborCast.Network(browse: { hear, blocked in
        HarborCastHost.willUseNetwork()
        let browser = NWBrowser(for: .bonjourWithTXTRecord(type: "_harbor-link._tcp", domain: nil), using: .tcp)
        browser.stateUpdateHandler = { state in
            MainActor.assumeIsolated {
                switch state {
                case .waiting, .failed: blocked()
                default: break
                }
            }
        }
        browser.browseResultsChangedHandler = { results, _ in
            MainActor.assumeIsolated {
                hear(results.compactMap { result in
                    guard case .service(let service, _, _, _) = result.endpoint, case .bonjour(let record) = result.metadata,
                          let id = record["id"] else { return nil }
                    return HarborPeer(id: id, name: String((record["name"] ?? service).prefix(60)), kind: record["kind"], endpoint: result.endpoint)
                })
            }
        }
        browser.start(queue: .main)
        return {
            browser.stateUpdateHandler = nil
            browser.browseResultsChangedHandler = nil
            browser.cancel()
        }
    }, info: { await HarborAddress.info($0, $1) }, places: { HarborCastHost.places }, wait: { try? await Task.sleep(for: .seconds($0)) })
}

/// Why what plays here can't go on in another Pier, said in place of the list.
enum HarborCastRefusal {
    case live, file, unknown

    var words: String {
        switch self {
        case .live: "A live channel can't be moved to another Pier. Open the channel there."
        case .file: "This plays from a file on this \(CastHere.name), so another Pier can't find it."
        case .unknown: "Pier only knows this title from where you opened it, so another Pier can't look it up."
        }
    }
}
