import Foundation

/// Where an address leads in the end, asked one step at a time so that a sign-in stays with its own site (HeaderRules).
/// For what can't go through HeaderRelay: a download that runs while the app sleeps, and AirPlay, where the TV fetches the film itself.
struct LastAddress {
    var url: URL
    /// What may go along to `url`.
    var headers: [String: String]
    /// A sign-in was left behind on the way.
    var leftSignIn: Bool
    var status: Int
    var mime: String

    var plays: Bool { (200 ..< 300).contains(status) && !mime.hasPrefix("text/html") && mime != "application/json" }
    var isList: Bool { mime.contains("mpegurl") || mime.contains("dash+xml") || url.absoluteString.lowercased().contains(".m3u8") }

    enum Problem: LocalizedError {
        case leadsNowhere
        var errorDescription: String? { "The address leads nowhere." }
    }

    static func line(patient: Bool = false, cellular: Bool = true, wide: Int? = nil) -> URLSession {
        let setup = URLSessionConfiguration.ephemeral
        setup.httpCookieStorage = nil
        setup.httpShouldSetCookies = false
        setup.urlCredentialStorage = nil
        setup.urlCache = nil
        setup.waitsForConnectivity = patient
        setup.allowsCellularAccess = cellular
        setup.allowsExpensiveNetworkAccess = cellular
        setup.timeoutIntervalForRequest = patient ? 60 : 10
        if let wide { setup.httpMaximumConnectionsPerHost = wide }
        return URLSession(configuration: setup, delegate: NoRedirects(), delegateQueue: nil)
    }

    /// `patient` waits for a connection. Without it there is an answer or an error within a few seconds.
    static func find(_ start: URL, headers given: [String: String], patient: Bool = false, cellular: Bool = true, over shared: URLSession? = nil) async throws -> LastAddress {
        let session = shared ?? line(patient: patient, cellular: cellular)
        defer { if shared == nil { session.invalidateAndCancel() } }

        var headers: HeaderRules.Headers = given.filter { $0.key.lowercased() != "range" }.map { (name: $0.key.lowercased() == "referrer" ? "Referer" : $0.key, value: $0.value) }
        var url = start, left = false
        for _ in 0 ... HeaderRules.maxRedirects {
            // It came with the address, so it is that site's own.
            let own = HeaderRules.takeSignIn(from: url)
            if let sign = own.authorization { headers = HeaderRules.setting("Authorization", sign, in: headers) }
            var request = URLRequest(url: own.url)
            for header in headers { request.setValue(header.value, forHTTPHeaderField: header.name) }
            request.setValue("bytes=0-0", forHTTPHeaderField: "Range")
            request.httpShouldHandleCookies = false
            // Only the start of the answer: a site that ignores the range would send the whole film.
            let (bytes, response) = try await session.bytes(for: request)
            // A short answer is read to its end, so the next of many questions finds the line still open.
            if shared != nil, 0 ... 1024 ~= response.expectedContentLength { for try await _ in bytes {} } else { bytes.task.cancel() }
            guard let response = response as? HTTPURLResponse else { throw Problem.leadsNowhere }
            guard [301, 302, 303, 307, 308].contains(response.statusCode), let place = response.value(forHTTPHeaderField: "Location") else {
                return LastAddress(url: own.url, headers: Dictionary(headers.map { ($0.name, $0.value) }) { $1 }, leftSignIn: left,
                                   status: response.statusCode, mime: response.mimeType?.lowercased() ?? "")
            }
            guard let next = HeaderRules.target(place, from: own.url) else { throw Problem.leadsNowhere }
            if !HeaderRules.keepsHeaders(from: own.url, to: next), headers.contains(where: { !HeaderRules.isHarmless($0.name) }) { left = true }
            headers = HeaderRules.carry(headers, from: own.url, to: next)
            url = next
        }
        throw Problem.leadsNowhere
    }
}

/// What a TV gets for AirPlay. It fetches the video by itself, so HeaderRelay can't help there.
///
/// A sign-in on the person's own TV is fine, on another site it is not. So a video that stays on its site is handed over with
/// everything it came with. One that leads elsewhere is handed over without the sign-in, if it plays that way. nil: neither.
enum TVAddress {
    typealias Given = (url: URL, headers: [String: String])

    /// Questions at a time. A long film in several qualities has thousands of pieces, and all of them are asked.
    private static let wide = 32

    static func find(_ url: URL, headers: [String: String]) async -> Given? {
        let session = LastAddress.line(wide: wide)
        defer { session.invalidateAndCancel() }
        guard let seen = await look(url, headers, session) else { return nil }
        if !seen.leaves {
            let plain = bare(headers, of: url)
            guard !seen.pieces.isEmpty, plain != headers else { return (url, headers) }
            // Any piece of a playlist can be sent on to another site, also the last. Without the sign-in nothing can go along,
            // so that comes first, if the site then gives the same list and its pieces, from the end: a sample stops early.
            // Too many to ask them all is no harm here.
            if let open = await look(url, plain, session), open.plays, !open.leaves, open.pieces.count >= seen.pieces.count,
               await ask(open.pieces.reversed(), session, within: .seconds(15), isFine: { (200 ..< 300).contains($0.status) }) != false { return (url, plain) }
            // Otherwise every piece has to stay. A piece that is gone gives nothing away. A site that is too busy to say where it
            // leads might, and so might what isn't known in time.
            let stays = await ask(seen.pieces, session, within: .seconds(90)) { !$0.leftSignIn && ((200 ..< 300).contains($0.status) || [404, 410, 416].contains($0.status)) }
            return stays == true ? (url, headers) : nil
        }
        var tries: [Given] = []
        if seen.last.leftSignIn { tries.append((seen.last.url, seen.last.headers)) }
        tries.append((url, bare(headers, of: url)))
        for given in tries {
            if let seen = await look(given.url, given.headers, session), seen.plays, !seen.leaves { return given }
        }
        return nil
    }

    private struct Seen {
        var last: LastAddress
        /// Something private would reach another site.
        var leaves: Bool
        var plays: Bool
        /// All of a playlist's, with what the TV would send along.
        var pieces: [Given] = []
    }

    /// Whether the answer for every piece is fine. nil: not all of them answered in time.
    private static func ask(_ pieces: [Given], _ session: URLSession, within limit: Duration, isFine: @escaping @Sendable (LastAddress) -> Bool) async -> Bool? {
        let end = ContinuousClock.now + limit
        return await withTaskGroup(of: Bool.self) { group in
            var rest = pieces.makeIterator()
            func next() {
                guard let piece = rest.next() else { return }
                group.addTask {
                    for wait in [0, 1, 2, 4] {
                        try? await Task.sleep(for: .seconds(wait))
                        guard !Task.isCancelled else { return false }
                        // So many questions can be too many at once: a busy site is asked again.
                        if let found = try? await LastAddress.find(piece.url, headers: piece.headers, over: session), !isBusy(found) { return isFine(found) }
                    }
                    return false
                }
            }
            group.addTask {
                try? await Task.sleep(until: end)
                return true
            }
            for _ in 0 ..< wide { next() }
            var left = pieces.count
            while left > 0, let isFine = await group.next() {
                guard isFine, ContinuousClock.now < end else { group.cancelAll(); return isFine ? nil : false }
                left -= 1
                next()
            }
            group.cancelAll()
            return true
        }
    }
    private static func isBusy(_ found: LastAddress) -> Bool { found.status == 429 || found.status >= 500 }

    /// The headers any site may get: the harmless ones, and the name of the site the video belongs to.
    private static func bare(_ headers: [String: String], of url: URL) -> [String: String] {
        carry(headers, from: url, to: URL(string: "https://another.invalid/")!)
    }
    private static func carry(_ headers: [String: String], from: URL, to: URL) -> [String: String] {
        Dictionary(HeaderRules.carry(headers.map { (name: $0.key, value: $0.value) }, from: from, to: to).map { ($0.name, $0.value) }) { $1 }
    }

    /// Qualities, languages and subtitles together.
    private static let mostLists = 40

    /// Follows the address, and in a playlist the lists it names and the first pieces of each.
    private static func look(_ url: URL, _ headers: [String: String], _ session: URLSession, isInside: Bool = false) async -> Seen? {
        var found = try? await LastAddress.find(url, headers: headers, over: session)
        if found == nil { found = try? await LastAddress.find(url, headers: headers, over: session) }
        guard let last = found else { return nil }
        let isBare = bare(headers, of: url) == headers
        var seen = Seen(last: last, leaves: last.leftSignIn && !isBare, plays: last.plays)
        guard seen.plays, last.isList || url.absoluteString.lowercased().contains(".m3u8") else { return seen }
        guard let text = await list(last, session) else { return nil }
        guard !text.isEmpty else { return seen }

        var inside: [URL] = []
        _ = PlaylistRewriter.rewrite(text, .hls, base: last.url, file: { address in
            if let next = URL(string: address), !inside.contains(next) { inside.append(next) }
            return address
        }, folder: { $0 })
        if !isBare, inside.contains(where: { !HeaderRules.keepsHeaders(from: last.url, to: $0) }) { seen.leaves = true }
        let holdsLists = text.contains("#EXT-X-STREAM-INF"), isMaster = holdsLists && !isInside
        // What isn't read may lead anywhere.
        if !isBare, isMaster ? inside.count > mostLists : holdsLists { seen.leaves = true }
        let parts = await withTaskGroup(of: Seen?.self) { group in
            for next in inside.prefix(isMaster ? mostLists : 3) {
                let headers = carry(last.headers, from: last.url, to: next)
                group.addTask {
                    if isMaster { return await look(next, headers, session, isInside: true) }
                    // Pieces are often served as something else, so only the status counts.
                    guard let piece = try? await LastAddress.find(next, headers: headers, over: session) else { return nil }
                    return Seen(last: piece, leaves: piece.leftSignIn && !isBare, plays: (200 ..< 300).contains(piece.status))
                }
            }
            return await group.reduce(into: [Seen?]()) { $0.append($1) }
        }
        if parts.contains(where: { $0?.leaves == true }) { seen.leaves = true }
        if !isBare, isMaster, parts.contains(where: { $0.map { isBusy($0.last) } ?? true }) { seen.leaves = true }
        seen.pieces = isMaster ? parts.flatMap { $0?.pieces ?? [] } : inside.map { ($0, carry(last.headers, from: last.url, to: $0)) }
        // One quality that is gone doesn't stop the others.
        if !parts.isEmpty { seen.plays = isMaster ? parts.contains { $0?.plays == true } : parts.allSatisfy { $0?.plays == true } }
        return seen
    }

    /// The text of a playlist. Empty when it is none, nil when it can't be read.
    private static func list(_ last: LastAddress, _ session: URLSession) async -> String? {
        var request = URLRequest(url: last.url)
        for (name, value) in last.headers { request.setValue(value, forHTTPHeaderField: name) }
        guard let (bytes, response) = try? await session.bytes(for: request) else { return nil }
        defer { bytes.task.cancel() }
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        var data = Data()
        do {
            for try await byte in bytes {
                data.append(byte)
                if data.count == 512, case .some(.some(.hls)) = PlaylistRewriter.kind(of: data, ended: true) {} else if data.count == 512 { return "" }
                if data.count > 4 << 20 { return nil }
            }
        } catch { return nil }
        guard case .some(.some(.hls)) = PlaylistRewriter.kind(of: data, ended: true) else { return "" }
        return String(decoding: data, as: UTF8.self)
    }
}

/// The proposed next request would still hold every header, so none is made: the redirect comes in as the answer.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}
