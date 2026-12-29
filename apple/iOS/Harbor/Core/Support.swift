import Foundation
import os

/// JSON files in Application Support. Small, synchronous, good enough for app state.
enum Storage {
    static let directory: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("Harbor", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    static func url(_ name: String) -> URL { directory.appendingPathComponent(name) }

    static func load<T: Decodable>(_ type: T.Type, from name: String) -> T? {
        guard let data = try? Data(contentsOf: url(name)) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    /// False when the phone is full and nothing was written.
    @discardableResult static func save<T: Encodable>(_ value: T, to name: String) -> Bool { write(value, to: name).kept }
    /// `data`: what is in the file now, for `saveCopy`. Nil when nothing was written.
    static func write<T: Encodable>(_ value: T, to name: String) -> (kept: Bool, data: Data?) {
        // What is there couldn't be opened, so what is in memory isn't all of it.
        guard !isClosed(name) else { return (true, nil) }
        guard let data = try? JSONEncoder().encode(value) else { return (true, nil) }
        do { try data.write(to: url(name), options: .atomic) } catch { return (!isFull(error), nil) }
        return (true, data)
    }
    /// The copy `restore` goes back to. From the last start only, nothing done since then would come back, and of a first day nothing
    /// at all (BUG 788). Written after the file, so it never takes the room the file needs and is never the newer one of the two.
    /// Without room the older copy stays.
    static func saveCopy(_ data: Data?, of name: String) { try? data?.write(to: url(goodCopy(name)), options: .atomic) }

    static func isFull(_ error: any Error) -> Bool {
        let error = error as NSError
        if error.domain == NSCocoaErrorDomain, error.code == NSFileWriteOutOfSpaceError { return true }
        if error.domain == NSPOSIXErrorDomain, [ENOSPC, EDQUOT].contains(Int32(error.code)) { return true }
        return (error.userInfo[NSUnderlyingErrorKey] as? NSError).map(isFull) ?? false
    }

    static func remove(_ name: String) {
        try? FileManager.default.removeItem(at: url(name))
        try? FileManager.default.removeItem(at: url(goodCopy(name)))
        forgetLost(name)
        forgetClosed(name)
    }
}

/// Writes that take a while and leave the screen alone. Those of one file go one after another, and only the newest is written:
/// two at once could end with the older one on disk.
@MainActor
final class OrderedSaves {
    private var last: [String: (turn: Int, task: Task<Void, Never>)] = [:]
    private var turns = 0

    func save<T: Encodable & Sendable>(_ value: T, to name: String) { add(name) { Storage.save(value, to: name) } }

    /// Takes the file away, also when an earlier write is still on its way.
    func remove(_ name: String) {
        Storage.remove(name)
        if last[name] != nil { add(name) { Storage.remove(name) } }
    }

    private func add(_ name: String, _ work: @escaping @Sendable () -> Void) {
        turns += 1
        let turn = turns, before = last[name]?.task
        last[name] = (turn, Task.detached(priority: .utility) {
            await before?.value
            guard await self.isNewest(name, turn) else { return }
            work()
            await self.end(name, turn)
        })
    }
    private func isNewest(_ name: String, _ turn: Int) -> Bool { last[name]?.turn == turn }
    private func end(_ name: String, _ turn: Int) { if isNewest(name, turn) { last[name] = nil } }

    /// Until nothing is on its way.
    func finish() async { while let task = last.values.first?.task { await task.value } }
}

/// The library and its ticks, always both together and one save after another. Of the saves that still wait only the newest is written, so
/// an older one never lands on a newer one.
@MainActor
final class LibraryFiles {
    typealias Kept = (library: Bool, ticks: Bool)
    static let shared = LibraryFiles()
    private let line = DispatchQueue(label: "harbor.library", qos: .utility)
    private let newest = OSAllocatedUnfairLock(initialState: [String: Int]())
    private var turns = 0

    /// `then` isn't called when a newer save took its place.
    func save(_ entries: [String: LibraryEntry], _ ticks: LibraryTicks, in space: ProfileSpace, then: @escaping @MainActor (Kept) -> Void) {
        let turn = next(space), newest = newest
        line.async {
            guard newest.withLock({ $0[space.id] }) == turn else { return }
            let kept = Self.write(entries, ticks, in: space)
            DispatchQueue.main.async { MainActor.assumeIsolated { then(kept) } }
        }
    }
    /// Waits for the one under way.
    func saveNow(_ entries: [String: LibraryEntry], _ ticks: LibraryTicks, in space: ProfileSpace) -> Kept {
        _ = next(space)
        return line.sync { Self.write(entries, ticks, in: space) }
    }
    func finish() { line.sync {} }

    private func next(_ space: ProfileSpace) -> Int {
        turns += 1
        let turn = turns
        newest.withLock { $0[space.id] = turn }
        return turn
    }
    /// The files first, then their copies (BUG 788).
    nonisolated private static func write(_ entries: [String: LibraryEntry], _ ticks: LibraryTicks, in space: ProfileSpace) -> Kept {
        let file = space.file(LibraryStore.file), marks = space.file(LibraryTicks.file)
        let library = Storage.write(entries, to: file), ticked = Storage.write(ticks, to: marks)
        Storage.saveCopy(library.data, of: file)
        Storage.saveCopy(ticked.data, of: marks)
        return (library.kept, ticked.kept)
    }
}

/// Told over the picture, once for each title while Pier runs: the phone is full, so its place isn't kept.
@MainActor
enum UnsavedPlace {
    private static var waiting: [String: () -> Bool] = [:]
    private static var told: Set<String> = []

    /// `metaId`: the title whose place was kept or not. `again` tries once more and says if it is kept now.
    static func note(_ metaId: String, kept: Bool, again: @escaping () -> Bool = { false }) {
        if kept { waiting[metaId] = nil } else if !told.contains(metaId) { waiting[metaId] = again }
    }
    /// For the player that shows this title.
    static func takeNotice(_ metaId: String) -> String? {
        // There may be room again since the last save.
        guard let again = waiting.removeValue(forKey: metaId), !again() else { return nil }
        told.insert(metaId)
        return "Storage is full, so your place isn't being saved."
    }
}

extension Set {
    /// In if it wasn't, out if it was.
    mutating func toggle(_ member: Element) {
        if contains(member) { remove(member) } else { insert(member) }
    }
}

enum HTTPError: LocalizedError {
    case badURL
    case status(Int)
    case empty
    case addonError
    var errorDescription: String? {
        switch self {
        case .badURL: "That address isn't valid."
        case .status(let code): "The server answered with an error (\(code))."
        case .empty: "The server sent nothing back."
        case .addonError: "It answered with an error."
        }
    }
}

extension Error {
    /// What went wrong in words for people: never a code, a domain or a decoder's complaint. Pier's own errors already say it well.
    var plainWords: String {
        let thrown: any Error = self
        switch thrown {
        case let error as URLError:
            switch error.code {
            case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed, .internationalRoamingOff:
                return "You seem to be offline. Check your connection and try again."
            case .timedOut: return "It took too long to answer. Try again in a moment."
            case .cannotFindHost, .dnsLookupFailed, .cannotConnectToHost: return "The server can't be reached right now. Try again in a moment."
            case .secureConnectionFailed, .serverCertificateUntrusted, .serverCertificateHasBadDate, .serverCertificateHasUnknownRoot,
                 .serverCertificateNotYetValid, .appTransportSecurityRequiresSecureConnection:
                return "A secure connection couldn't be made."
            case .badURL, .unsupportedURL: return "That address isn't valid."
            default: return "The connection didn't work. Try again in a moment."
            }
        case HTTPError.status(let code):
            switch code {
            case 401, 403: return "The server refused access."
            case 404, 410: return "It isn't there any more."
            case 429: return "The server is busy. Try again in a minute."
            default: return "The server has a problem right now. Try again in a moment."
            }
        case is DecodingError: return "The server sent something Pier couldn't read. Try again in a moment."
        case let error as LocalizedError:
            return error.errorDescription ?? "Something went wrong. Try again in a moment."
        default:
            let error = thrown as NSError
            // The system's own sentences about files read well; the rest are codes.
            return error.domain == NSCocoaErrorDomain ? error.localizedDescription : "Something went wrong. Try again in a moment."
        }
    }
}

enum HTTP {
    static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 20
        c.timeoutIntervalForResource = 60
        c.requestCachePolicy = .useProtocolCachePolicy
        c.urlCache = URLCache(memoryCapacity: 24 << 20, diskCapacity: 200 << 20)
        c.httpMaximumConnectionsPerHost = 8
        return URLSession(configuration: c)
    }()

    static func data(_ url: URL, headers: [String: String] = [:], timeout: TimeInterval? = nil) async throws -> Data {
        var req = URLRequest(url: url)
        for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
        if let timeout { req.timeoutInterval = timeout }
        let (data, resp) = try await session.data(for: req)
        if let http = resp as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw HTTPError.status(http.statusCode)
        }
        return data
    }

    static func json<T: Decodable>(_ type: T.Type, _ url: URL, headers: [String: String] = [:],
                                   timeout: TimeInterval? = nil) async throws -> T {
        let d = try await data(url, headers: headers, timeout: timeout)
        return try JSONDecoder().decode(type, from: d)
    }

    static func json<T: Decodable>(_ type: T.Type, _ string: String, timeout: TimeInterval? = nil) async throws -> T {
        guard let url = URL(string: string) else { throw HTTPError.badURL }
        return try await json(type, url, timeout: timeout)
    }

    static func postJSON<T: Decodable>(_ type: T.Type, _ url: URL, body: [String: Any]) async throws -> T {
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, resp) = try await session.data(for: req)
        if let http = resp as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw HTTPError.status(http.statusCode)
        }
        return try JSONDecoder().decode(type, from: data)
    }
}

extension String {
    /// Percent-encodes a value for use as one Stremio path segment.
    var stremioPathEncoded: String {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        return addingPercentEncoding(withAllowedCharacters: allowed) ?? self
    }
    var nilIfEmpty: String? { isEmpty ? nil : self }
}

extension Double {
    /// "1:02:03" / "4:05".
    var clockString: String {
        guard isFinite, self >= 0 else { return "0:00" }
        let t = Int(self.rounded())
        let h = t / 3600, m = (t % 3600) / 60, s = t % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }
}

extension Int64 {
    /// "14.2 GB" / "850 MB".
    var byteString: String {
        let gb = Double(self) / 1_073_741_824
        if gb >= 1 { return String(format: gb >= 10 ? "%.0f GB" : "%.1f GB", gb) }
        return String(format: "%.0f MB", Double(self) / 1_048_576)
    }
}
