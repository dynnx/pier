import CommonCrypto
import CryptoKit
import Foundation
import Observation
import OSLog
import Security
import UIKit

// The person's own Harbor account: GitHub. Settings, themes and profiles are kept in a secret gist of theirs, as one more
// device of the link in LinkSync.swift: the same values with the moment they changed, the same merge, the same book for each
// profile. Keys, passwords, PINs, sign-ins, addons and channel lists only go there sealed, in a box the person's sync
// passphrase opens (`CloudSeal`); without it a device gets everything else.
//
// This file is the same in Harbor for iPhone and Harbor for Apple TV. What differs between them is in CloudHome.swift.

// MARK: - The person

struct CloudAccount: Codable, Equatable, Sendable {
    var login: String
    var name: String?
    var picture: String?
    /// GitHub's own number for the account. It stays when somebody changes the name.
    var id: Int?

    /// Only from GitHub's own picture hosts.
    var pictureURL: URL? {
        guard let url = picture.flatMap(URL.init(string:)), url.scheme == "https", url.host?.hasSuffix(".githubusercontent.com") == true else { return nil }
        return url
    }
}

/// What to type at GitHub while signing in.
struct CloudCode: Equatable, Sendable {
    var device: String
    var user: String
    var address: URL
    var interval: Double
    var expires: Date
}

enum CloudError: LocalizedError, Equatable {
    case offline, signedOut, unreadable, gone, denied, expired, otherAccount
    case wait(Date)
    case refused(Int)

    var errorDescription: String? {
        switch self {
        case .offline: "GitHub can't be reached right now."
        case .signedOut: "GitHub has signed this device out. Sign in again; everything here stays as it is."
        case .unreadable: "The sync file on GitHub can't be read. Nothing was changed there."
        case .gone: "The sync file on GitHub is gone."
        case .denied: "GitHub didn't get your permission. Try again."
        case .expired: "That code has run out. Try again."
        case .otherAccount: "This is a different GitHub account. Sign in with the one these profiles came from."
        case .wait(let until): "GitHub asks Pier to wait until \(until.formatted(date: .omitted, time: .shortened))."
        case .refused(let status): "GitHub answered with an error (\(status)). Pier tries again later."
        }
    }
}

// MARK: - Talking to GitHub

struct CloudGitHub: Sendable {
    /// The app registered at GitHub. Public by design; to use another one, change it here.
    static let clientID = "Ov23liXl4XM0sgAVHMhk"
    static let signInPage = URL(string: "https://github.com/login/device")!

    private static let pageMax = 32 * 1024 * 1024, fileMax = 16 * 1024 * 1024, smallMax = 64 * 1024

    var web = "https://github.com", api = "https://api.github.com", files = "https://gist.githubusercontent.com/"
    var isPretend = false
    let clock = GitHubClock()

    #if DEBUG
    /// `-debugGitHub http://127.0.0.1:8787` talks to a pretend GitHub on this Mac instead of the real one.
    static let standard: CloudGitHub = UserDefaults.standard.string(forKey: "debugGitHub").flatMap(CloudGitHub.init(pretend:)) ?? CloudGitHub()

    init?(pretend base: String) {
        guard let url = URL(string: base), url.scheme == "http", ["127.0.0.1", "localhost"].contains(url.host) else { return nil }
        let root = "http://\(url.host!):\(url.port ?? 80)"
        (web, api, files, isPretend) = (root, root, root + "/raw/", true)
    }
    #else
    static let standard = CloudGitHub()
    #endif

    init() {}

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 25
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.waitsForConnectivity = false
        return URLSession(configuration: config)
    }()

    /// The token is for one host; nothing is followed to another.
    private final class StaysHere: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest) async -> URLRequest? { nil }
    }

    private func send(_ address: String, method: String = "GET", body: Data? = nil, form: Bool = false, token: String? = nil, limit: Int) async throws -> (status: Int, data: Data) {
        guard let url = URL(string: address) else { throw CloudError.unreadable }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body
        request.setValue("Harbor", forHTTPHeaderField: "User-Agent")
        request.setValue(address.hasPrefix(api + "/") && !form ? "application/vnd.github+json" : "application/json", forHTTPHeaderField: "Accept")
        if body != nil { request.setValue(form ? "application/x-www-form-urlencoded" : "application/json", forHTTPHeaderField: "Content-Type") }
        if let token, address.hasPrefix(api + "/") {
            request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
            request.setValue("2022-11-28", forHTTPHeaderField: "X-GitHub-Api-Version")
        }
        do {
            let (bytes, response) = try await Self.session.bytes(for: request, delegate: StaysHere())
            guard let http = response as? HTTPURLResponse else { throw CloudError.offline }
            if address.hasPrefix(api + "/") { clock.hear(http.value(forHTTPHeaderField: "Date")) }
            if address.hasPrefix(api + "/") {
                LinkClock.hear(date: http.value(forHTTPHeaderField: "date"), reset: http.value(forHTTPHeaderField: "x-ratelimit-reset"), now: Date().timeIntervalSince1970 * 1000)
            }
            if http.statusCode == 401, token != nil { throw CloudError.signedOut }
            if http.statusCode == 403 || http.statusCode == 429, let until = Self.waiting(http) { throw CloudError.wait(until) }
            guard http.expectedContentLength <= Int64(limit) else { throw CloudError.unreadable }
            var data = Data()
            data.reserveCapacity(max(0, Int(http.expectedContentLength)))
            for try await byte in bytes {
                data.append(byte)
                if data.count > limit { throw CloudError.unreadable }
            }
            return (http.statusCode, data)
        } catch let error as CloudError {
            throw error
        } catch {
            if Task.isCancelled || (error as? URLError)?.code == .cancelled { throw CancellationError() }
            throw CloudError.offline
        }
    }

    private static func waiting(_ http: HTTPURLResponse) -> Date? {
        func number(_ name: String) -> Double? { http.value(forHTTPHeaderField: name).flatMap(Double.init).flatMap { $0.isFinite ? $0 : nil } }
        let until = number("retry-after").map { Date().addingTimeInterval($0) } ?? number("x-ratelimit-reset").map { Date(timeIntervalSince1970: $0) }
        // A clock that is wrong must not stop this for days.
        return until.map { min(max($0, Date().addingTimeInterval(5)), Date().addingTimeInterval(2 * 3600)) }
    }

    private static func json(_ answer: (status: Int, data: Data)) throws -> [String: Any] {
        guard (200..<300).contains(answer.status) else { throw answer.status == 404 ? CloudError.gone : CloudError.refused(answer.status) }
        guard let json = try? JSONSerialization.jsonObject(with: answer.data) as? [String: Any] else { throw CloudError.refused(answer.status) }
        return json
    }
    private static func form(_ fields: KeyValuePairs<String, String>) -> Data {
        var parts = URLComponents()
        parts.queryItems = fields.map { URLQueryItem(name: $0.key, value: $0.value) }
        return Data((parts.percentEncodedQuery ?? "").utf8)
    }

    // MARK: Signing in

    func startSignIn() async throws -> CloudCode {
        let json = try Self.json(await send(web + "/login/device/code", method: "POST", body: Self.form(["client_id": Self.clientID, "scope": "gist"]), form: true, limit: Self.smallMax))
        guard let device = json["device_code"] as? String, let user = json["user_code"] as? String, !device.isEmpty, (4...20).contains(user.count) else { throw CloudError.refused(200) }
        let address = (json["verification_uri"] as? String).flatMap { $0.hasPrefix("https://github.com/") ? URL(string: $0) : nil }
        let interval = (json["interval"] as? NSNumber)?.doubleValue ?? 5, expires = (json["expires_in"] as? NSNumber)?.doubleValue ?? 900
        return CloudCode(device: device, user: user, address: address ?? Self.signInPage, interval: min(max(interval, 1), 60),
                         expires: Date().addingTimeInterval(min(max(expires, 30), 3600)))
    }

    enum Answer: Equatable { case token(String), notYet, slower }

    func askForToken(_ code: CloudCode) async throws -> Answer {
        let json = try Self.json(await send(web + "/login/oauth/access_token", method: "POST", body: Self.form([
            "client_id": Self.clientID, "device_code": code.device, "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
        ]), form: true, limit: Self.smallMax))
        if let token = json["access_token"] as? String, !token.isEmpty { return .token(token) }
        switch json["error"] as? String {
        case "authorization_pending": return .notYet
        case "slow_down": return .slower
        case "expired_token", "incorrect_device_code": throw CloudError.expired
        case "access_denied": throw CloudError.denied
        default: throw CloudError.refused(200)
        }
    }

    func account(_ token: String) async throws -> CloudAccount {
        let json = try Self.json(await send(api + "/user", token: token, limit: 256 * 1024))
        guard let login = json["login"] as? String, !login.isEmpty else { throw CloudError.refused(200) }
        return CloudAccount(login: String(login.prefix(60)), name: (json["name"] as? String).map { String($0.prefix(80)) }, picture: json["avatar_url"] as? String,
                            id: (json["id"] as? NSNumber)?.intValue)
    }

    // MARK: The gist

    /// The gist's files as GitHub lists them. Long ones are cut off there and have to be fetched on their own.
    struct Gist: Sendable {
        struct File: Sendable { var text: String?; var raw: String? }
        var id: String
        var files: [String: File]
        /// GitHub didn't list every file.
        var isPartial = false
    }

    private static func isID(_ id: String) -> Bool { (1...64).contains(id.utf8.count) && id.utf8.allSatisfy { (48...57).contains($0) || (97...122).contains($0) || (65...90).contains($0) } }

    /// The newest gist that holds Harbor's file.
    func find(_ token: String) async throws -> String? {
        var best: (made: String, id: String)?
        for page in 1...30 {
            let answer = try await send(api + "/gists?per_page=100&page=\(page)", token: token, limit: Self.pageMax)
            guard answer.status == 200, let list = try? JSONSerialization.jsonObject(with: answer.data) as? [[String: Any]] else { throw CloudError.refused(answer.status) }
            for gist in list {
                // A row that doesn't say what it holds may be the one looked for. Passed over, a second one would be made.
                guard let id = gist["id"] as? String, let files = gist["files"] as? [String: Any] else { throw CloudError.unreadable }
                guard Self.isID(id), files[CloudFile.rosterName] != nil else { continue }
                let made = gist["created_at"] as? String ?? ""
                if best == nil || (made, id) > best! { best = (made, id) }
            }
            if list.count < 100 { break }
        }
        return best?.id
    }

    func read(_ id: String, _ token: String) async throws -> Gist { try Self.gist(Self.json(await send(api + "/gists/" + id, token: token, limit: Self.pageMax))) }

    static func gist(_ json: [String: Any]) throws -> Gist {
        // An answer without its files is not an empty gist: taken for one, the files there would be written over.
        guard let id = json["id"] as? String, isID(id), let listed = json["files"] as? [String: Any] else { throw CloudError.unreadable }
        let files = listed.mapValues { row -> Gist.File in
            // Listed but not readable, which is not the same as missing.
            guard let row = row as? [String: Any] else { return Gist.File() }
            return Gist.File(text: row["truncated"] as? Bool == true ? nil : row["content"] as? String, raw: row["raw_url"] as? String)
        }
        return Gist(id: id, files: files, isPartial: json["truncated"] as? Bool == true)
    }

    /// One of the files, read whole. One that isn't there yet is empty; one that can't be understood stops everything.
    func file(_ name: String, in gist: Gist?) async throws -> CloudFile {
        guard let text = try await text(name, in: gist) else { return CloudFile() }
        return try CloudFile(Data(text.utf8))
    }

    /// A file as it is, nil when it isn't there.
    func text(_ name: String, in gist: Gist?) async throws -> String? {
        guard let held = gist?.files[name] else {
            if gist?.isPartial == true { throw CloudError.unreadable }
            return nil
        }
        if let text = held.text { return text }
        // Its address already lets whoever has it read the file, so the token stays here.
        guard let raw = held.raw, raw.hasPrefix(files) else { throw CloudError.unreadable }
        let answer = try await send(raw, limit: Self.fileMax)
        guard answer.status == 200 else { throw CloudError.refused(answer.status) }
        return String(decoding: answer.data, as: UTF8.self)
    }

    private static func body(_ files: [String: String], more: [String: LinkValue] = [:]) -> Data {
        LinkValue.object(more.merging(["files": .object(files.mapValues { .object(["content": .string($0)]) })]) { $1 }).data
    }
    /// The id of the new gist.
    func create(_ files: [String: String], _ token: String) async throws -> String {
        let body = Self.body(files, more: ["description": .string("Harbor sync"), "public": .bool(false)])
        let made = try Self.json(await send(api + "/gists", method: "POST", body: body, token: token, limit: Self.pageMax))
        guard let id = made["id"] as? String, Self.isID(id) else { throw CloudError.unreadable }
        return id
    }
    func write(_ id: String, _ files: [String: String], _ token: String) async throws {
        _ = try Self.json(await send(api + "/gists/" + id, method: "PATCH", body: Self.body(files), token: token, limit: Self.pageMax))
    }
}

// MARK: - A file

/// One file of the gist. Whatever is in it that this version doesn't know is kept as it is.
struct CloudFile: Equatable, Sendable {
    static let rosterName = "harbor-sync.json"
    static func profileName(_ id: String) -> String { "profile.\(id).json" }
    static func artName(_ id: String) -> String { "art.\(id).json" }
    static func ticksName(_ id: String) -> String { "watched.\(id).json" }
    static func ownName(_ id: String) -> String { "own.\(id).json" }

    private static let removalsKept = 90 * 86_400_000.0

    private var head: [String: LinkValue] = ["format": .string("harbor-sync"), "v": .number(1)]
    private(set) var items: [String: LinkValue] = [:]
    /// What is inside a sealed file: only there may keys be.
    private(set) var isSealed = false

    init(sealed: Bool = false) { isSealed = sealed }
    init(_ data: Data, sealed: Bool = false) throws {
        isSealed = sealed
        guard var object = LinkValue(data: data)?.object, object["format"]?.string == "harbor-sync",
              let version = object["v"]?.number, version <= 1, let items = object["items"]?.object else { throw CloudError.unreadable }
        object["items"] = nil
        head = object
        self.items = items
    }

    var text: String { String(decoding: LinkValue.object(head.merging(["items": .object(items)]) { $1 }).data, as: UTF8.self) }

    /// Nothing that belongs to the sealed part of the link, whatever happens elsewhere.
    static func mayLeave(_ key: String) -> Bool { !key.hasPrefix("key|") && !key.hasPrefix("live.list|") && key != "together" }
    private func holds(_ key: String) -> Bool { isSealed || Self.mayLeave(key) }

    private static func at(_ row: LinkValue) -> Double { row["at"]?.number ?? 0 }
    /// When each value last changed, also of those that can't be used here.
    var times: [String: Double] { items.mapValues(Self.at) }

    /// What can be merged here; the newest when there is more than a device keeps.
    @MainActor func readable(now: Double, max: Int = LinkSync.maxItems) -> [String: LinkItem] {
        var rows = items.filter { holds($0.key) }
        if rows.count > max {
            rows = Dictionary(uniqueKeysWithValues: rows.sorted { (Self.weight($0), $0.key) > (Self.weight($1), $1.key) }.prefix(max).map { ($0.key, $0.value) })
        }
        return LinkSync.items(.object(rows), now: now, max: max)
    }

    /// What is given up first when there are too many: what was watched, read, followed or taken off longest ago. A removal
    /// counts as much as a title of its time, or the title would come back from whoever still has it.
    private static func weight(_ row: (key: String, value: LinkValue)) -> Double {
        row.value["v"]?.isNull == true || LinkSync.isTitle(row.key) ? max(1, at(row.value)) : 1e15
    }

    /// The ticks here and the ones in the file, added up in both. Nothing is written by when a season last changed: what
    /// matters is the time of each episode.
    @MainActor mutating func join(_ ticks: WatchedTicks.Shelf, now: Double, max: Int = CloudLibrary.maxItems) -> WatchedTicks.Round {
        let round = WatchedTicks.round(items.mapValues { $0["v"] ?? .null }, ticks)
        for (key, news) in round.news {
            var row = items[key]?.object ?? [:]
            row["at"] = .number(news.at)
            row["v"] = news.value
            items[key] = .object(row)
        }
        if !round.stopped { take([:], now: now, max: max) }
        return round
    }

    /// How long it is as a file.
    var size: Int { text.utf8.count }
    mutating func put(_ key: String, _ row: LinkValue?) { items[key] = row }

    @MainActor mutating func take(_ new: [String: LinkItem], now: Double, max: Int = LinkSync.maxItems) {
        for (key, item) in new where holds(key) && item.at > (items[key].map(Self.at) ?? 0) {
            items[key] = item.row
        }
        let today = LinkClock.known(now)
        for (key, row) in items where row["v"]?.isNull == true && today - Self.at(row) > Self.removalsKept { items[key] = nil }
        let over = items.count - max
        if over > 0 {
            for (key, _) in items.sorted(by: { (Self.weight($0), $0.key) < (Self.weight($1), $1.key) }).prefix(over) { items[key] = nil }
        }
    }
}

/// The files with the parts of a profile's long lists (`LongList`). They are read together, since a part can be in any of them.
struct LongFiles: Equatable, Sendable {
    static let count = 8, room = 900 * 1024
    static func name(_ id: String, _ n: Int) -> String { "lists.\(id).\(n).json" }

    private(set) var files: [Int: CloudFile] = [:]
    /// One couldn't be read, or isn't there although it was before. Long lists then wait for another round.
    var isUnsure = false

    init(_ files: [Int: CloudFile] = [:]) { self.files = files }

    /// What all of them say about each list, and the parts that nobody can read. Those are never written over.
    private func lists(_ allowed: (String) -> Bool, today: Double) -> (lists: [String: LongList], bad: [String: Set<Int>]) {
        var lists: [String: LongList] = [:], bad: [String: Set<Int>] = [:]
        for (_, file) in files.sorted(by: { $0.key < $1.key }) {
            for (key, row) in file.items {
                guard let (list, n) = LinkSync.part(key), allowed(list) else { continue }
                var part = LongList()
                if !part.read(row, n) { bad[list, default: []].insert(n) }
                lists[list, default: LongList()].join(part, today: today)
            }
        }
        return (lists, bad)
    }

    /// Lists that are left alone in this round, both ways.
    @MainActor func waiting(_ book: LinkBook) -> Set<String> {
        isUnsure ? Set(book.long.keys).union(files.values.flatMap { $0.items.keys.compactMap { LinkSync.part($0)?.list } }) : []
    }

    /// Takes in what is in the account.
    @MainActor func merge(_ book: LinkBook, _ table: LinkTable, _ incoming: [String: LinkItem], allowed: (String) -> Bool, now: Double) {
        let waiting = waiting(book), (lists, bad) = isUnsure ? ([:], [:]) : lists(allowed, today: LinkClock.real(now))
        LinkSync.merge(book, table, incoming.filter { !waiting.contains($0.key) }, from: "cloud", parts: lists, judges: { !isUnsure && bad[$0] == nil }, now: now)
    }

    /// Puts in what they lack of what is known here.
    @MainActor mutating func take(_ book: LinkBook, _ table: LinkTable, allowed: (String) -> Bool, now: Double) {
        guard !isUnsure else { return }
        let today = LinkClock.real(now), bad = lists(allowed, today: today).bad
        for (list, parts) in LinkSync.parts(book, table, allowed: allowed).sorted(by: { $0.key < $1.key }) {
            for n in 0..<LongList.parts where bad[list]?.contains(n) != true {
                let key = LinkSync.part(list, n), held = files.sorted { $0.key < $1.key }.compactMap { $0.value.items[key] }
                guard let parts else {
                    // The whole list was taken away.
                    let at = LinkSync.gone(book, list)
                    if today - at > LongList.kept { if !held.isEmpty { put(key, nil) } } else if held.contains(where: { $0["v"]?.isNull == false }) { put(key, LinkItem(at: at, v: .null).row) }
                    continue
                }
                guard let new = parts[n], held.count != 1 || held[0]["v"] != new.v else { continue }
                put(key, new.row)
            }
        }
        // Lists that were taken away long ago, also ones nobody here knows any more.
        for key in Set(files.values.flatMap(\.items.keys)) {
            guard let (list, _) = LinkSync.part(key), allowed(list) else { continue }
            let held = files.values.compactMap { $0.items[key] }
            if held.allSatisfy({ $0["v"]?.isNull == true && today - ($0["at"]?.number ?? 0) > LongList.kept }) { put(key, nil) }
        }
    }
    /// Into the file that has it, else the first with room, and out of every other one. Without room anywhere it stays as it was.
    private mutating func put(_ key: String, _ row: LinkValue?) {
        let homes = files.keys.filter { files[$0]!.items[key] != nil }.sorted()
        guard let row else { for n in homes { files[n]!.put(key, nil) }; return }
        let size = key.utf8.count + row.data.count + 4
        for n in homes.prefix(1) + (0..<Self.count).filter({ $0 != homes.first }) {
            var file = files[n] ?? CloudFile()
            guard file.size - (file.items[key].map { key.utf8.count + $0.data.count + 4 } ?? 0) + size <= Self.room else { continue }
            file.put(key, row)
            files[n] = file
            for other in homes where other != n { files[other]!.put(key, nil) }
            return
        }
    }

    /// What has to be written, by name.
    func news(since old: LongFiles, _ id: String) -> [String: String] {
        files.reduce(into: [:]) { out, row in if row.value != old.files[row.key] { out[Self.name(id, row.key)] = row.value.text } }
    }
}

// MARK: - The sealed files

/// Keys, sign-ins, PINs, addons and channel lists go to GitHub only inside a box the person's sync passphrase opens. The gist
/// is secret, not private: whoever has its address can read it, so nothing in these files may be readable without the
/// passphrase. The same in every Harbor (src/lib/cloud/seal.ts in the desktop app):
/// - the key: PBKDF2-HMAC-SHA256 of the passphrase (trimmed, NFC), `rounds` times, with a random salt, 32 bytes;
/// - a file: `{"format":"harbor-sealed","v":1,"kdf":"pbkdf2-sha256","rounds":…,"salt":…,"nonce":…,"box":…}`, base64,
///   `box` the AES-256-GCM ciphertext with its 16-byte tag after it, and `harbor-sealed|1|<file name>` as additional data,
///   so that one box can't pass for another; inside is an ordinary sync file;
/// - `sealed-key.json` holds the salt everyone uses, and a box of `harbor-sealed-check` that tells a right passphrase from a
///   wrong one. A device whose key doesn't open it any more (the passphrase was changed elsewhere) forgets its key.
/// Only the key is kept on a device, in the Keychain, never the passphrase.
struct CloudSeal: @unchecked Sendable {
    static let checkName = "sealed-key.json"
    static func fileName(_ id: String) -> String { "sealed.\(id).json" }
    static let standardRounds = 600_000
    static let shortest = 8
    private static let check = Data("harbor-sealed-check".utf8)

    let salt: Data
    let rounds: Int
    let key: SymmetricKey

    struct Envelope { var salt: Data; var rounds: Int; var nonce: Data; var box: Data }

    static func envelope(_ text: String) -> Envelope? {
        guard let v = LinkValue(data: Data(text.utf8)), v["format"]?.string == "harbor-sealed", v["v"]?.number == 1, v["kdf"]?.string == "pbkdf2-sha256",
              let rounds = v["rounds"]?.number, (100_000...10_000_000).contains(rounds), rounds == rounds.rounded(),
              let salt = v["salt"]?.string.flatMap({ Data(base64Encoded: $0) }), (16...64).contains(salt.count),
              let nonce = v["nonce"]?.string.flatMap({ Data(base64Encoded: $0) }), nonce.count == 12,
              let box = v["box"]?.string.flatMap({ Data(base64Encoded: $0) }), box.count >= 16 else { return nil }
        return Envelope(salt: salt, rounds: Int(rounds), nonce: nonce, box: box)
    }

    static func normalized(_ passphrase: String) -> String { passphrase.trimmingCharacters(in: .whitespacesAndNewlines).precomposedStringWithCanonicalMapping }

    /// Slow on purpose: never on the main thread.
    init?(passphrase: String, salt: Data, rounds: Int) {
        let words = Data(Self.normalized(passphrase).utf8)
        guard !words.isEmpty else { return nil }
        var out = [UInt8](repeating: 0, count: 32)
        let status = words.withUnsafeBytes { p in
            salt.withUnsafeBytes { s in
                CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), p.baseAddress!.assumingMemoryBound(to: CChar.self), words.count,
                                     s.baseAddress!.assumingMemoryBound(to: UInt8.self), salt.count, CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
                                     UInt32(rounds), &out, out.count)
            }
        }
        guard status == kCCSuccess else { return nil }
        (self.salt, self.rounds, key) = (salt, rounds, SymmetricKey(data: out))
    }

    static func newSalt() -> Data {
        var bytes = [UInt8](repeating: 0, count: 16)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return Data(bytes)
    }

    private static func about(_ name: String) -> Data { Data("harbor-sealed|1|\(name)".utf8) }

    func seal(_ plain: Data, name: String) -> String? {
        guard let box = try? AES.GCM.seal(plain, using: key, authenticating: Self.about(name)) else { return nil }
        return String(decoding: LinkValue.object([
            "format": .string("harbor-sealed"), "v": .number(1), "kdf": .string("pbkdf2-sha256"), "rounds": .number(Double(rounds)),
            "salt": .string(salt.base64EncodedString()), "nonce": .string(Data(box.nonce).base64EncodedString()),
            "box": .string((box.ciphertext + box.tag).base64EncodedString()),
        ]).data, as: UTF8.self) + "\n"
    }
    func open(_ text: String, name: String) -> Data? {
        guard let e = Self.envelope(text), e.salt == salt, e.rounds == rounds, let nonce = try? AES.GCM.Nonce(data: e.nonce),
              let box = try? AES.GCM.SealedBox(nonce: nonce, ciphertext: e.box.dropLast(16), tag: e.box.suffix(16)) else { return nil }
        return try? AES.GCM.open(box, using: key, authenticating: Self.about(name))
    }
    var checkText: String? { seal(Self.check, name: Self.checkName) }
    func opensCheck(_ text: String) -> Bool { open(text, name: Self.checkName) == Self.check }

    /// What this device keeps.
    var kept: Data {
        LinkValue.object(["salt": .string(salt.base64EncodedString()), "rounds": .number(Double(rounds)),
                          "key": .string(key.withUnsafeBytes { Data($0) }.base64EncodedString())]).data
    }
    init?(kept: Data) {
        guard let v = LinkValue(data: kept), let salt = v["salt"]?.string.flatMap({ Data(base64Encoded: $0) }), let rounds = v["rounds"]?.number,
              let key = v["key"]?.string.flatMap({ Data(base64Encoded: $0) }), key.count == 32 else { return nil }
        (self.salt, self.rounds, self.key) = (salt, Int(rounds), SymmetricKey(data: key))
    }
}

// MARK: - What an app gives

/// A profile as both apps know it.
struct CloudProfile: Equatable {
    /// Only known on this device.
    var id: String
    var name: String
    /// Index into the eight colours both apps offer.
    var color: Int
    /// An SF Symbol name or an emoji.
    var avatar: String
    /// A kid's age, nil for a grown-up.
    var age: Int?

    static let plainAvatar = "person.fill"
    static let colors = ["#f08033", "#5c9ef5", "#7ac775", "#bd94fa", "#f26b85", "#f5cc5c", "#59cccc", "#b8b8c2"]

    /// The nearest of the eight.
    static func color(_ hex: String?) -> Int? {
        func parts(_ hex: String) -> [Int]? {
            guard hex.hasPrefix("#"), hex.count == 7, let n = Int(hex.dropFirst(), radix: 16) else { return nil }
            return [n >> 16, n >> 8 & 255, n & 255]
        }
        guard let wanted = hex.flatMap(parts) else { return nil }
        func distance(_ i: Int) -> Int { zip(parts(colors[i])!, wanted).reduce(0) { $0 + ($1.0 - $1.1) * ($1.0 - $1.1) } }
        return colors.indices.min { distance($0) < distance($1) }
    }

    /// What this app shows for the avatar of another one: its own default when it has no such symbol, or it is a picture.
    @MainActor
    static func avatar(_ shared: String?) -> String {
        guard let shared, !shared.isEmpty else { return plainAvatar }
        if shared.hasPrefix("sf:") {
            let name = String(shared.dropFirst(3))
            return name.count <= 60 && UIImage(systemName: name) != nil ? name : plainAvatar
        }
        return shared.count <= 2 && shared.unicodeScalars.allSatisfy { !$0.isASCII } ? shared : plainAvatar
    }
    static func shared(_ avatar: String) -> LinkValue {
        avatar == plainAvatar ? .null : .string(avatar.unicodeScalars.allSatisfy(\.isASCII) ? "sf:" + avatar : avatar)
    }
}

/// Home rows that can be shared. An addon's row is named after its address, and that can hold a key, so those stay here.
enum CloudRows {
    static func isShared(_ id: String) -> Bool { !id.hasPrefix("addon") && !id.contains("://") && id.count <= 80 }
    /// The order that came in, with this device's own rows after the ones they followed.
    static func joined(_ new: [String], _ held: [String]) -> [String] {
        var out = new.filter(isShared)
        for (index, id) in held.enumerated() where !isShared(id) {
            let before = held[..<index].last { out.contains($0) }
            out.insert(id, at: before.flatMap { out.firstIndex(of: $0) }.map { $0 + 1 } ?? (index == 0 ? 0 : out.count))
        }
        return out
    }
    static func joined<V>(_ new: [String: V], _ held: [String: V]) -> [String: V] {
        new.filter { isShared($0.key) }.merging(held.filter { !isShared($0.key) }) { $1 }
    }
}

extension LinkValue {
    /// A key, token or PIN that came sealed: printable, no spaces, not absurdly long.
    var token: String? {
        guard let string, (1...8000).contains(string.utf8.count), string.unicodeScalars.allSatisfy({ (0x21...0x7e).contains($0.value) }) else { return nil }
        return string
    }
    /// Unix milliseconds as a date.
    var moment: Date? { number.flatMap { $0 > 0 && $0 < 1e14 ? Date(timeIntervalSince1970: $0 / 1000) : nil } }
}

/// Installed addons as `key|addon|<id>` in the sealed file: `{"url", "n": place, "off": true}`. The same in every app.
/// An addon's address can hold a key, so they only travel sealed. The addons every app has built in are left out.
enum CloudAddons {
    static let family = "key|addon|"

    struct Entry: Equatable {
        var url: String
        var off = false
    }

    /// Two 32-bit FNV-style hashes over the address's UTF-16 code units, as 16 hex characters.
    static func id(_ url: String) -> String {
        var a: UInt32 = 0x811c_9dc5, b: UInt32 = 0x1b87_3593
        for unit in url.utf16 {
            a = (a ^ UInt32(unit)) &* 16_777_619
            b = (b ^ UInt32(unit)) &* 2_246_822_507
        }
        return String(format: "%08x%08x", a, b)
    }

    /// The same addon, whichever way its address was written.
    static func same(_ a: String, _ b: String) -> Bool { plain(a) == plain(b) }
    private static func plain(_ url: String) -> String {
        var text = url.trimmingCharacters(in: .whitespaces).lowercased()
        if text.hasPrefix("stremio://") { text = "https://" + text.dropFirst(10) }
        if text.hasSuffix("/manifest.json") { text.removeLast(14) }
        while text.hasSuffix("/") { text.removeLast() }
        return text
    }

    static func isAddress(_ url: String) -> Bool {
        guard url.count <= 4000, let parts = URLComponents(string: url), let scheme = parts.scheme?.lowercased() else { return false }
        return ["http", "https", "stremio"].contains(scheme) && parts.host?.isEmpty == false
    }

    /// What the list says, built-ins left out. `n` counts only the addons that are sent.
    static func values(_ list: [Entry], builtIn: (String) -> Bool) -> [String: LinkValue] {
        var out: [String: LinkValue] = [:]
        for (place, entry) in list.filter({ !builtIn($0.url) && isAddress($0.url) }).enumerated() {
            var value: [String: LinkValue] = ["url": .string(entry.url), "n": .number(Double(place))]
            if entry.off { value["off"] = .bool(true) }
            out[family + id(entry.url)] = .object(value)
        }
        return out
    }

    /// The list after what came in, and the addons to install first. Built-ins keep their places and are never touched.
    static func applied(_ changes: [String: LinkValue], to list: [Entry], builtIn: (String) -> Bool) -> (list: [Entry], missing: [Entry]) {
        var list = list, places: [String: Double] = [:], missing: [Entry] = []
        for (key, value) in changes where key.hasPrefix(family) {
            let id = String(key.dropFirst(family.count))
            if value.isNull {
                list.removeAll { !builtIn($0.url) && Self.id($0.url) == id }
                continue
            }
            guard let url = value["url"]?.string, isAddress(url), Self.id(url) == id, !builtIn(url) else { continue }
            let off = value["off"]?.bool == true
            if let n = value["n"]?.number, n >= 0, n < 10_000 { places[url] = n }
            if let i = list.firstIndex(where: { Self.id($0.url) == id || same($0.url, url) }) {
                list[i].off = off
                if let n = places[url] { places[list[i].url] = n }
            } else {
                missing.append(Entry(url: url, off: off))
            }
        }
        // The addons that are sent go back into their own slots, in the order that came in.
        let slots = list.indices.filter { !builtIn(list[$0].url) }
        let sorted = slots.enumerated().sorted { a, b in
            let (x, y) = (places[list[a.element].url] ?? Double(a.offset), places[list[b.element].url] ?? Double(b.offset))
            return x != y ? x < y : (places[list[a.element].url] != nil) != (places[list[b.element].url] != nil) ? places[list[a.element].url] != nil : a.offset < b.offset
        }.map { list[$0.element] }
        for (slot, entry) in zip(slots, sorted) { list[slot] = entry }
        return (list, missing)
    }
}

/// How Home is arranged, the same in every app, as keys under `key|home|` in the sealed file. Each app names its rows its own way,
/// so these name them one way for all: the desktop's names for Harbor's own rows, `addon:<manifest id>:<type>:<catalog id>` for an
/// addon's. Every row's switches are keys of their own (`key|home|hidden|<row>`, `name|`, `top|`, `shown|`) and the order is one
/// more (`key|home|order`), so two devices that change different rows at the same moment both keep their change.
/// The desktop's `src/lib/cloud/home-layout.ts` does exactly the same, down to the order of every list: the same value must come
/// out of every app, or two of them would pass it back and forth forever.
enum CloudLayout {
    static let family = "key|home|", orderKey = "key|home|order"
    private static let hiddenKind = "hidden|", nameKind = "name|", shownKind = "shown|"
    /// `true` for a numbered Top 10, `false` for a Top 10 turned back into an ordinary row.
    private static let topKind = "top|"
    private static let maxRows = 500, maxKnown = 1000, maxID = 200, maxName = 200

    /// Rows by their shared names. The lists other than `order` are sets, kept sorted.
    struct Shared: Equatable {
        var order: [String] = []
        var hidden: [String] = []
        var names: [String: String] = [:]
        /// Shown as a numbered Top 10.
        var ranked: [String] = []
        /// A Top 10 turned back into an ordinary row.
        var plain: [String] = []
        /// Rows that wait switched off until someone switches them on.
        var shown: [String] = []
    }

    /// UTF-16 code units, as JavaScript sorts.
    private static func before(_ a: String, _ b: String) -> Bool { a.utf16.lexicographicallyPrecedes(b.utf16) }
    /// An address can hold a key, so nothing that looks like one leaves.
    private static func sendable(_ id: String) -> Bool { !id.isEmpty && id.utf16.count <= maxID && !id.contains("://") }
    private static func unique(_ ids: [String]) -> [String] {
        var seen = Set<String>()
        return ids.filter { seen.insert($0).inserted }
    }
    private static func asSet(_ ids: [String]) -> [String] { Array(unique(ids.filter(sendable)).sorted(by: before).prefix(maxRows)) }
    /// The order's rows first, then the others heard of before, as long as there is room.
    static func knownOf(_ order: [String], _ more: [String]) -> [String] {
        let now = unique(order.filter(sendable)).sorted(by: before), held = Set(now)
        let rest = unique(more.filter(sendable)).filter { !held.contains($0) }.sorted(by: before)
        return Array((now + rest).prefix(maxKnown)).sorted(by: before)
    }
    private static func names(_ entries: [(String, String)]) -> [String: String] {
        var out: [String: String] = [:]
        for (id, name) in entries.sorted(by: { before($0.0, $1.0) }) {
            if out.count >= maxRows { break }
            guard sendable(id), out[id] == nil, !name.isEmpty, name.utf16.count <= maxName else { continue }
            out[id] = name
        }
        return out
    }

    private static func esc(_ part: String) -> String { part.replacingOccurrences(of: "%", with: "%25").replacingOccurrences(of: ":", with: "%3A") }
    /// An addon catalog's row, by what it is rather than where it is fetched from.
    static func addonRow(_ manifest: String, _ type: String, _ catalog: String) -> String { "addon:\(esc(manifest)):\(esc(type)):\(esc(catalog))" }

    /// This device's rows under their shared names. `name` gives nil for a row that can't leave.
    static func share(_ local: Shared, name: (String) -> String?) -> Shared {
        func ids(_ list: [String]) -> [String] { list.compactMap(name).filter(sendable) }
        var named: [(String, String)] = [], seen = Set<String>()
        for id in local.names.keys.sorted(by: before) {
            if let shared = name(id), seen.insert(shared).inserted, let title = local.names[id] { named.append((shared, title)) }
        }
        return Shared(order: Array(unique(ids(local.order)).prefix(maxRows)), hidden: asSet(ids(local.hidden)), names: names(named),
                      ranked: asSet(ids(local.ranked)), plain: asSet(ids(local.plain)), shown: asSet(ids(local.shown)))
    }

    /// The keys for a Home. `known` goes with the order: the rows the order has ever held here.
    static func items(_ home: Shared, known: [String]) -> [String: LinkValue] {
        func list(_ ids: [String]) -> LinkValue { .array(ids.map(LinkValue.string)) }
        var out: [String: LinkValue] = [:]
        if !home.order.isEmpty || !known.isEmpty { out[orderKey] = .object(["order": list(home.order), "known": list(known)]) }
        for id in home.hidden { out[family + hiddenKind + id] = .bool(true) }
        for (id, title) in home.names { out[family + nameKind + id] = .string(title) }
        for id in home.plain { out[family + topKind + id] = .bool(false) }
        for id in home.ranked { out[family + topKind + id] = .bool(true) }
        for id in home.shown { out[family + shownKind + id] = .bool(true) }
        return out
    }

    /// The row a key is about, and which of its switches.
    private static func row(_ key: String) -> (kind: String, id: String)? {
        guard key.hasPrefix(family) else { return nil }
        let rest = key.dropFirst(family.count)
        guard let cut = rest.firstIndex(of: "|") else { return nil }
        let id = String(rest[rest.index(after: cut)...])
        return sendable(id) ? (String(rest[...cut]), id) : nil
    }

    private static func list(_ value: LinkValue?) -> [String] { (value?.array ?? []).compactMap(\.string).filter(sendable) }

    /// `next`, with the rows of `held` it never heard of after the ones they followed.
    private static func joined(_ next: [String], _ held: [String], keep: (String) -> Bool) -> [String] {
        var out = unique(next)
        for (index, id) in held.enumerated() where keep(id) && !out.contains(id) {
            let before = held[..<index].last { out.contains($0) }
            out.insert(id, at: before.flatMap { out.firstIndex(of: $0) }.map { $0 + 1 } ?? (index == 0 ? 0 : out.count))
        }
        return Array(out.prefix(maxRows))
    }

    /// `held` with what changed elsewhere, and the rows the order has now heard of.
    static func take(_ changes: [String: LinkValue], held: Shared, known: [String]) -> (home: Shared, known: [String]) {
        var order = held.order, heardOf = known
        var hidden = Set(held.hidden), ranked = Set(held.ranked), plain = Set(held.plain), shown = Set(held.shown), names = held.names
        func flag(_ set: inout Set<String>, _ id: String, _ value: LinkValue) {
            if value == .bool(true) { set.insert(id) } else if value.isNull { set.remove(id) }
        }
        for key in changes.keys.sorted(by: before) {
            guard let value = changes[key] else { continue }
            if key == orderKey {
                let came = value.object ?? [:]
                let next = Array(unique(list(came["order"])).prefix(maxRows)), theirs = list(came["known"])
                // A row the other device never heard of keeps its place here.
                let heard = Set(theirs + next)
                order = joined(next, order) { !heard.contains($0) }
                heardOf = theirs + heardOf
                continue
            }
            guard let (kind, id) = row(key) else { continue }
            switch kind {
            case hiddenKind: flag(&hidden, id, value)
            case shownKind: flag(&shown, id, value)
            case nameKind:
                if value.isNull { names[id] = nil } else if let title = value.string, !title.isEmpty, title.utf16.count <= maxName { names[id] = title }
            case topKind:
                if value.bool != nil || value.isNull {
                    ranked.remove(id)
                    plain.remove(id)
                }
                if value == .bool(true) { ranked.insert(id) }
                if value == .bool(false) { plain.insert(id) }
            default: break
            }
        }
        let home = Shared(order: order, hidden: asSet(Array(hidden)), names: Self.names(names.map { ($0.key, $0.value) }), ranked: asSet(Array(ranked)),
                          plain: asSet(plain.filter { !ranked.contains($0) }), shown: asSet(Array(shown)))
        return (home, knownOf(order, heardOf))
    }

    /// Shared rows under this device's names. `name` gives nil for a row that has no place here.
    static func local(_ home: Shared, name: (String) -> String?) -> Shared {
        func ids(_ list: [String]) -> [String] { unique(list.compactMap(name)) }
        var names: [String: String] = [:]
        for id in home.names.keys.sorted(by: before) {
            if let own = name(id), names[own] == nil, let title = home.names[id] { names[own] = title }
        }
        return Shared(order: ids(home.order), hidden: ids(home.hidden), names: names, ranked: ids(home.ranked), plain: ids(home.plain), shown: ids(home.shown))
    }

    /// An installed addon, as far as its rows go.
    struct Addon {
        var url: String
        var manifest: String
        var catalogs: [(type: String, id: String)]
    }

    /// The names one app gives its rows, both ways.
    struct Names {
        var out: [String: String] = [:]
        var back: [String: String] = [:]
        /// This app's own name for a row of Harbor's own, to the shared one.
        var aliases: [String: String] = [:]
        private var reverse: [String: String] { Dictionary(aliases.map { ($1, $0) }) { a, _ in a } }

        init(_ addons: [Addon], aliases: [String: String], own: (Addon, String, String) -> String) {
            self.aliases = aliases
            for addon in addons {
                for catalog in addon.catalogs {
                    let mine = own(addon, catalog.type, catalog.id), shared = CloudLayout.addonRow(addon.manifest, catalog.type, catalog.id)
                    if out[mine] == nil { out[mine] = shared }
                    if back[shared] == nil { back[shared] = mine }
                }
            }
        }
        func shared(_ id: String) -> String? { out[id] ?? aliases[id] ?? (id.contains("://") ? nil : id) }
        /// A shared name that is this app's own name for another row is no row at all here.
        func own(_ id: String) -> String? { back[id] ?? reverse[id] ?? (aliases[id] != nil ? nil : id) }
    }

    /// The iPhone's rows: Harbor's own under some names of their own, an addon's as `addon-<address>|<type>/<catalog id>`.
    static func phone(_ addons: [Addon]) -> Names {
        Names(addons, aliases: ["tmdb-trending": "top10", "tmdb-top-movies": "tmdb-top-rated-movies", "tmdb-top-tv": "tmdb-top-rated-tv",
                                "cm-popular-movies": "cm-popular", "cm-popular-series": "cm-trending-tv", "cm-s-drama": "cm-drama-tv",
                                "cm-s-comedy": "cm-comedy-tv", "cm-s-crime": "cm-crime-tv"].merging(animeAliases) { a, _ in a }) { addon, type, id in
            "addon-\(addon.url)|\(type)/\(id)"
        }
    }
    /// The Apple TV's rows: the desktop's names, an addon's as `addon:<address without /manifest.json>|<type>|<catalog id>`.
    static func tv(_ addons: [Addon]) -> Names {
        Names(addons, aliases: animeAliases) { addon, type, id in
            let base = addon.url.hasSuffix("/manifest.json") ? String(addon.url.dropLast("/manifest.json".count)) : addon.url
            return "addon:\(base)|\(type)|\(id)"
        }
    }
    private static let animeAliases = ["a-tmdb-crunchyroll": "tmdb-anime-crunchyroll", "a-tmdb-netflix": "tmdb-anime-netflix",
                                       "a-tmdb-manga": "tmdb-anime-manga", "a-tmdb-long": "tmdb-anime-long"]

    /// What a device keeps for the shared Home: the rows its order has heard of, and the parts it has no use for itself.
    struct Carry: Codable, Equatable {
        var known: [String] = []
        var shown: [String] = []
        var plain: [String] = []
        init(known: [String] = [], shown: [String] = [], plain: [String] = []) { (self.known, self.shown, self.plain) = (known, shown, plain) }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            func list(_ key: CodingKeys) -> [String] { (try? c.decodeIfPresent([String].self, forKey: key)) ?? [] }
            self.init(known: list(.known), shown: list(.shown), plain: list(.plain))
        }
    }

    /// The line for one app. `rows` gives its own rows, with what it has no use for taken from `carry`; `apply` takes them back.
    /// An empty Home gives no keys at all.
    @MainActor
    static func line(names: @escaping () -> Names?, rows: @escaping (Carry) -> Shared, apply: @escaping (Shared) -> Void,
                     carry: @escaping () -> Carry, keep: @escaping (Carry) -> Void) -> LinkLine {
        var line = LinkLine(key: family, read: {
            guard let names = names() else { return nil }
            let carry = carry(), home = share(rows(carry), name: names.shared)
            // Rows taken out of the order are still rows this device has heard of.
            let known = knownOf(home.order, carry.known)
            if known != carry.known { keep(Carry(known: known, shown: carry.shown, plain: carry.plain)) }
            return items(home, known: known)
        }, write: { changes in
            guard let names = names() else { return }
            let carry = carry(), home = share(rows(carry), name: names.shared)
            let next = take(changes, held: home, known: knownOf(home.order, carry.known))
            let kept = Carry(known: next.known, shown: next.home.shown, plain: next.home.plain)
            if kept != carry { keep(kept) }
            apply(local(next.home, name: names.own))
        })
        // An addon row whose addon isn't installed here can't be read back, which says nothing.
        line.away = { key in
            guard let (_, id) = row(key), id.hasPrefix("addon:") else { return false }
            return names()?.back[id] == nil
        }
        return line
    }
}

@MainActor
protocol CloudHome: AnyObject {
    var profiles: [CloudProfile] { get }
    /// The profile that was there first. It is the same person on every device.
    var firstID: String { get }
    var activeID: String { get }
    /// The ages a kids profile can have here.
    var ages: [Int] { get }
    var firstCanBeKid: Bool { get }
    /// Whether this device asks who's watching when Pier opens.
    var asksWho: Bool { get set }
    /// A new profile with the settings a new one starts with. Its id, or nil when it can't be made.
    func add(_ profile: CloudProfile) -> String?
    /// `locked`: its PIN is on another device. That is saved before the profile is: closed in between, it would stand open until the
    /// next sync, and then count as one that was in use here (BUG 738).
    func add(_ profile: CloudProfile, locked: Bool) -> String?
    func update(_ profile: CloudProfile)
    func remove(_ id: String)
    /// True while this one stays here although another device removed it (BUG 547).
    func keepsRemoved(_ id: String) -> Bool

    // A child's profile that another device removed or loosened (BUG 603). An app without these does it at once, as before.
    /// How other devices name this one.
    var deviceName: String { get }
    /// Whether this one is a child's by what counts here, not by what only waits here.
    func countsAsChild(_ profile: CloudProfile) -> Bool
    /// A grown-up's PIN keeps this child in here.
    func keepsChild(_ id: String) -> Bool
    /// This device has a PIN for that grown-up.
    func holdsPin(of id: String) -> Bool
    /// `isAllowed`: looser limits that hold now, because a grown-up's PIN stands behind them.
    func update(_ profile: CloudProfile, isAllowed: Bool)

    // A profile whose PIN is on another device arrives locked (BUG 547, part B). An app without these opens it, as before.
    /// This device can check its PIN itself. For a child's: a grown-up's that keeps the child in. The PIN of a grown-up's profile that
    /// arrived locked is no proof: it was set here before anybody was let in.
    func checksPin(of id: String) -> Bool
    func isArrivedLocked(_ id: String) -> Bool
    /// `wasHere`: it was in use here before it was joined to the one in the account.
    func lockArrived(_ id: String, wasHere: Bool)
    func unlockArrived(_ id: String)
    /// A grown-up's that is locked now only because what sync remembered here couldn't be read. Until somebody was let into it no PIN
    /// can be checked, and yet those that wait for one don't open. Said before the lock.
    func waitsAfterLoss(for id: String)
    /// Signed out: what was in use here before belongs to this device again.
    func unlockOwn()
    /// Tells this PIN of a grown-up's profile from every other one, also from the same digits set again. Nil without a PIN that counts.
    func pinStamp(of id: String) -> String?

    // A profile that no grown-up's PIN stood behind asks for one here before it opens the first time (BUG 882).
    /// `isProven`: it was made with the PIN of a grown-up who has one here too.
    func add(_ profile: CloudProfile, locked: Bool, isProven: Bool) -> String?
    /// Nobody has said yes to it here yet, so it stands for no grown-up.
    func isUnproven(_ id: String) -> Bool
    /// All that ask now, and those that may open after the wait.
    var unproven: [String] { get }
    func prove(_ ids: [String])

    /// Nobody has been chosen yet, or the stores are still on their way to the next person.
    var isSettling: Bool { get }
    /// The open profile's choices, after a fresh look at the stores. Nil for a kid.
    func openChoices() -> (book: LinkBook, table: LinkTable, allowed: (String) -> Bool)?
    /// Writes the book down. `news` when something came in.
    func closeChoices(news: Bool)
    /// The open profile's keys, sign-ins, PINs, addons and channel lists, for the sealed file. Nil for a kid.
    func openSealed() -> (book: LinkBook, table: LinkTable)?
    func closeSealed(news: Bool)
    /// The open profile's manga. Nil for a kid, and wherever it isn't shared.
    func openLibrary() -> (any LibraryShelf)?
    /// What the open profile has ticked as watched. Nil while that isn't known: a store that can't be read or isn't filled yet
    /// is never an empty one. Everything until `closeTicks` happens at once.
    func openTicks() -> WatchedTicks.Shelf?
    /// The same with what other devices ticked and unticked.
    func closeTicks(_ ticks: WatchedTicks.Shelf)
    /// The open profile's radio stations. Nil while they can't be read, and for a kid.
    func openStations() -> StationBook?
    /// False when they could not be kept: then nothing is written on GitHub either.
    func closeStations(_ stations: StationBook) -> Bool
}
extension CloudHome {
    func add(_ profile: CloudProfile, locked: Bool) -> String? { add(profile) }
    func keepsRemoved(_ id: String) -> Bool { false }
    var deviceName: String { "" }
    func countsAsChild(_ profile: CloudProfile) -> Bool { profile.age != nil }
    func keepsChild(_ id: String) -> Bool { false }
    func holdsPin(of id: String) -> Bool { false }
    func update(_ profile: CloudProfile, isAllowed: Bool) { update(profile) }
    func checksPin(of id: String) -> Bool { false }
    func isArrivedLocked(_ id: String) -> Bool { false }
    func pinStamp(of id: String) -> String? { nil }
    func add(_ profile: CloudProfile, locked: Bool, isProven: Bool) -> String? { add(profile, locked: locked) }
    func isUnproven(_ id: String) -> Bool { false }
    var unproven: [String] { [] }
    func prove(_ ids: [String]) {}
    func lockArrived(_ id: String, wasHere: Bool) {}
    func unlockArrived(_ id: String) {}
    func waitsAfterLoss(for id: String) {}
    func unlockOwn() {}
    func openLibrary() -> (any LibraryShelf)? { nil }
    func openTicks() -> WatchedTicks.Shelf? { nil }
    func closeTicks(_ ticks: WatchedTicks.Shelf) {}
    func openStations() -> StationBook? { nil }
    func closeStations(_ stations: StationBook) -> Bool { false }
}

/// Where this device remembers things: the token in the Keychain, the rest in the settings. Neither is in a backup.
struct CloudKeeper {
    var load: () -> Data?
    var save: (Data) -> Void
    var token: () -> String?
    var setToken: (String?) -> Void
    /// The key that opens the sealed files, never the passphrase.
    var sealKey: () -> Data? = { nil }
    var setSealKey: (Data?) -> Void = { _ in }

    static func device(_ github: CloudGitHub) -> CloudKeeper {
        // A pretend GitHub never gets the real token, nor the other way round.
        let name = github.isPretend ? "harbor.cloud.pretend" : "harbor.cloud"
        func item(_ account: String) -> [CFString: Any] { [kSecClass: kSecClassGenericPassword, kSecAttrService: "io.github.dynnx.harbor.github", kSecAttrAccount: account] }
        func get(_ account: String) -> Data? {
            var query = item(account)
            query[kSecReturnData] = true
            query[kSecMatchLimit] = kSecMatchLimitOne
            var found: CFTypeRef?
            guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess else { return nil }
            return found as? Data
        }
        func set(_ account: String, _ data: Data?) {
            SecItemDelete(item(account) as CFDictionary)
            guard let data else { return }
            var new = item(account)
            new[kSecValueData] = data
            new[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            SecItemAdd(new as CFDictionary, nil)
        }
        return CloudKeeper(load: { UserDefaults.standard.data(forKey: name) }, save: { UserDefaults.standard.set($0, forKey: name) },
                           token: { get(name).flatMap { String(data: $0, encoding: .utf8) } }, setToken: { set(name, $0.map { Data($0.utf8) }) },
                           sealKey: { get(name + ".seal") }, setSealKey: { set(name + ".seal", $0) })
    }
}

// MARK: - Keeping in sync

@Observable
@MainActor
final class CloudSync {
    private(set) var account: CloudAccount?
    /// The code to enter at GitHub, while that is awaited.
    private(set) var code: CloudCode?
    private(set) var isStarting = false
    private(set) var isSyncing = false
    private(set) var syncedAt: Date?
    /// GitHub no longer takes the token.
    private(set) var needsSignIn = false
    /// One sentence on what went wrong, if it is worth saying.
    private(set) var problem: String?

    var isSignedIn: Bool { account != nil && !needsSignIn }

    /// The sync passphrase on this device.
    enum SealState: Equatable {
        /// Not entered here: keys, sign-ins, PINs and addons stay on this device.
        case locked
        /// The one entered doesn't open what is on GitHub.
        case wrong
        /// It was changed on another device; this one needs the new one.
        case changed
        case ready
    }
    private(set) var sealState: SealState = .locked
    private(set) var isUnlocking = false
    var isSealReady: Bool { seal != nil }

    /// What is remembered on this device. No token, and nobody's choices.
    private struct State: Codable {
        var account: CloudAccount?
        /// Who was signed in last, also after signing out, so that nobody is made twice when they come back.
        var lastLogin: String?
        var lastID: Int?
        /// By the account's number, then by this device's profile id: the grown-ups' profiles that were open here in that account.
        var visits: [String: [String: Visit]]?
        var gist: String?
        /// This device's profile ids and the shared ones.
        var map: [String: String] = [:]
        /// Deleted here and not told yet.
        var removed: [String] = []
        /// The first profile was deleted on this device. The others keep it.
        var leftMain = false
        var roster: Data?
        /// Profiles a backup changed since the last look: when it was made, and how they looked then.
        var restored: [String: Restored]?
        /// The newest "use on all my devices" this device gave or followed.
        var asked: Double?
        /// By shared id. What another device did to a child's profile and nobody has answered here.
        var asking: [String: Asked]?
        /// The last `by|` of each child that was done here. It counts once.
        var dealt: [String: String]?
        /// Children changed here since the last look: the shared id of the grown-up whose PIN was given, or empty.
        var granted: [String: String]?
        /// Profiles made here since the last look, by this device's id: the same.
        var made: [String: String]?
        /// Which account the ones came from that a grown-up has to say yes to, by this device's id.
        var cameFrom: [String: Owner]?
        /// PINs set elsewhere: the ones seen, and the ones still to be said.
        var pinsSeen: [String: String]?
        var pinNews: [PinNews]?
        /// By the shared id of whose lock it is: what this device asked for, and the waits it started, to open a profile here.
        var unlockAsks: [String: Sought]?
        var unlockWaits: [String: Sought]?
        /// Which account the locked profiles here came from.
        var lockedBy: Owner?
        /// GitHub's time at the last whole round, and whether this device was signed out since.
        var heard: Double?
        var wasAway: Bool?
        /// By shared id: which files with parts of long lists there were (`LongFiles`).
        var lists: [String: ListFiles]?
        var syncedAt: Date?
        var wait: Date?
        /// What was kept here once couldn't be read, so whether anyone signed in isn't known. Until the next whole round.
        var wasUnreadable: Bool?
    }

    private struct Restored: Codable { var at: Double; var looks: String }
    /// In one gist. A file that isn't listed any more may only be late: it is made anew after three rounds without it, over a day.
    private struct ListFiles: Codable {
        struct Miss: Codable { var rounds = 0, since: Double }
        var gist: String, seen: Set<Int> = [], missed: [Int: Miss] = [:]
    }
    private struct Asked: Codable { var change: ChildChange, from: String? }
    /// Which profile of the account it was, and the PIN it had here.
    private struct Visit: Codable, Equatable { var shared: String, pin: String }
    /// `id` of the asking or the wait, and whom it lets in: the profile here, and what the account called it then.
    /// `late`: how long this device was signed out during the wait. That time doesn't count.
    private struct Sought: Codable { var id: String, person: String, opens: UnlockTarget, late: Double? = nil
        /// Who else may open after it.
        var also: [String: UnlockTarget]? = nil
        /// Somebody signed in anew to start it.
        var isNew: Bool? = nil
    }
    private struct Owner: Codable, Equatable { var id: Int?, login: String? }

    /// To be asked in a grown-up's profile, one at a time.
    private(set) var questions: [ChildQuestion] = []
    /// To be said there, once.
    private(set) var pinNews: [PinNews] = []

    /// To be asked in a grown-up's profile: another device wants to open one whose PIN is here.
    private(set) var unlockQuestions: [UnlockQuestion] = []
    /// To be said there at every start until the day is over.
    private(set) var unlockNotices: [UnlockNotice] = []
    /// Some device keeps sealed data in the account, so a sync passphrase exists.
    private(set) var hasPassphrase = false
    /// `ProfileLocks.writesLocks`. Tests turn it on.
    @ObservationIgnored var writesLocks: Bool
    @ObservationIgnored private var arrivals: [(id: String, wasHere: Bool)] = []
    @ObservationIgnored private var roundsDone = 0
    @ObservationIgnored private var seenNotices: Set<String> = []

    @ObservationIgnored private let github: CloudGitHub
    @ObservationIgnored private let keeper: CloudKeeper
    @ObservationIgnored private unowned let home: CloudHome
    @ObservationIgnored private var state: State
    @ObservationIgnored private var token: String?
    @ObservationIgnored private var roster: LinkBook
    @ObservationIgnored private var table = LinkTable([])
    @ObservationIgnored private var mainIsOurs = false
    @ObservationIgnored private var signingIn: Task<Void, Never>?
    @ObservationIgnored private var running: Task<Void, Never>?
    @ObservationIgnored private var planned: (task: Task<Void, Never>, at: Date)?
    @ObservationIgnored private var rounds: Task<Void, Never>?
    @ObservationIgnored private var again = false
    @ObservationIgnored private var active = false
    @ObservationIgnored private var watched = false
    @ObservationIgnored private var lookedAt: Date?
    @ObservationIgnored private var seal: CloudSeal?

    private static let family = "profile|", main = "main", maxProfiles = 20
    private static let askKey = "device|askWho"

    init(_ home: CloudHome, github: CloudGitHub = .standard, keeper: CloudKeeper? = nil) {
        self.home = home
        self.github = github
        self.keeper = keeper ?? .device(github)
        let saved = self.keeper.load()
        state = saved.flatMap { try? JSONDecoder().decode(State.self, from: $0) } ?? State(wasUnreadable: saved == nil ? nil : true)
        roster = LinkBook(data: state.roster, now: LinkSync.now)
        token = state.account == nil ? nil : self.keeper.token()
        // The Keychain outlives the app; a fresh install starts signed out.
        if state.account == nil { self.keeper.setToken(nil) }
        account = state.account
        syncedAt = state.syncedAt
        needsSignIn = state.account != nil && token == nil
        seal = state.account == nil ? nil : self.keeper.sealKey().flatMap(CloudSeal.init(kept:))
        if state.account == nil { self.keeper.setSealKey(nil) }
        sealState = seal == nil ? .locked : .ready
        writesLocks = ProfileLocks.writesLocks
        table = LinkTable([LinkLine(key: Self.family, read: { [unowned self] in cards() }, write: { [unowned self] in place($0) },
                                    when: { [unowned self] in $0 == Self.family + Self.main && mainIsOurs ? LinkSync.now : restoredAt($0) },
                                    isDated: true, retry: true, away: { [unowned self] in !state.removed.contains(String($0.dropFirst(Self.family.count))) })])
        // Not at once: the app's own side may ask for this very object while it is being made.
        Task { [weak self] in self?.noteQuestions() }
    }

    private func save() {
        state.roster = LinkValue.object(["items": LinkSync.value(roster.items), "marks": .object(roster.marks.mapValues(LinkValue.string)),
                                         "lines": .array(roster.lines.sorted().map(LinkValue.string))]).data
        if let data = try? JSONEncoder().encode(state) { keeper.save(data) }
    }

    // MARK: Who's watching, on every device

    /// The other devices ask who's watching, or don't, as this one does. Each follows it once;
    /// a change made on a device afterwards stays there.
    func askEverywhere() {
        guard isSignedIn else { return }
        let at = max(LinkSync.now, max(roster.items[Self.askKey]?.at ?? 0, state.asked ?? 0) + 1)
        roster.items[Self.askKey] = LinkItem(at: at, v: .bool(home.asksWho))
        state.asked = at
        save()
        sync(asked: true)
    }
    private func followAskEverywhere() {
        guard let told = roster.items[Self.askKey], told.at > state.asked ?? 0 else { return }
        state.asked = told.at
        if let asks = told.v.bool, asks != home.asksWho { home.asksWho = asks }
    }

    // MARK: Signing in and out

    /// `person`: a grown-up shows with it that the account is theirs, also where it is signed in already. Only the one the profiles
    /// came from counts.
    func signIn(for person: String? = nil) {
        forgetNewSignIn()
        guard signingIn == nil else { return }
        problem = nil
        isStarting = true
        signingIn = Task {
            do {
                var code = try await github.startSignIn()
                try Task.checkCancellation()
                self.code = code
                isStarting = false
                var token: String?
                while token == nil {
                    try await Task.sleep(for: .seconds(code.interval))
                    guard code.expires > Date() else { throw CloudError.expired }
                    do {
                        switch try await github.askForToken(code) {
                        case .token(let given): token = given
                        case .notYet: break
                        case .slower: code.interval += 5
                        }
                    } catch let error as CloudError where Self.passes(error) {
                        // The phone was in GitHub's page, or the Wi-Fi blinked. The code is still good.
                        try await Task.sleep(for: .seconds(5))
                    }
                }
                let account = try await self.person(token!)
                try Task.checkCancellation()
                // Before anything is read or kept. The token is let go.
                guard mayTake(account), person.map({ isHome(account, of: $0) }) ?? true else { throw CloudError.otherAccount }
                take(account, token!)
                newSignIn = person
                signingIn = nil
            } catch is CancellationError {
            } catch {
                guard !Task.isCancelled else { return }
                problem = error.sharedWords
                keepsProblem = person != nil
                (code, isStarting, signingIn) = (nil, false, nil)
            }
        }
    }

    private static func passes(_ error: CloudError) -> Bool {
        switch error {
        case .offline, .refused(500...599), .refused(429), .wait: true
        default: false
        }
    }
    /// Whose token it is. The code is used up by now, so this is worth more than one try.
    private func person(_ token: String) async throws -> CloudAccount {
        for _ in 1...3 {
            do { return try await github.account(token) } catch let error as CloudError where Self.passes(error) {
                try await Task.sleep(for: .seconds(2))
            }
        }
        return try await github.account(token)
    }

    func cancelSignIn() {
        signingIn?.cancel()
        (code, isStarting, signingIn) = (nil, false, nil)
    }

    /// For whom somebody has just signed in anew. Good for one start of the 24 hours, while the page is open.
    private(set) var newSignIn: String?
    func forgetNewSignIn() { (newSignIn, keepsProblem) = (nil, false) }
    /// Why that sign-in didn't count. A round that ends meanwhile doesn't wipe it away: coming back from GitHub's page starts one.
    private var keepsProblem = false
    /// Whoever only holds this device can't start these 24 hours.
    func needsNewSignIn(for person: String) -> Bool { true }
    /// The account `person` came from, and no other one than is signed in here.
    private func isHome(_ new: CloudAccount, of person: String) -> Bool {
        func isSame(_ held: Owner) -> Bool { if let id = held.id { new.id == id } else { held.login.map { $0.lowercased() == new.login.lowercased() } ?? false } }
        if let account = state.account, !isSame(Owner(id: account.id, login: account.login)) { return false }
        // After what was kept here was lost, not known until it was found in an account again.
        if home.isUnproven(person), state.cameFrom?[person] == nil { return false }
        return isSame(state.cameFrom?[person] ?? Owner(id: state.lastID ?? state.account?.id, login: state.lastLogin ?? state.account?.login))
    }

    private var hasLocks: Bool { home.profiles.contains { home.isArrivedLocked($0.id) } }
    /// While a profile is locked, only the account it came from may sign in: in another one the lock would mean nothing.
    /// By its number, for the name can change. Where no number was kept, by the name.
    private func mayTake(_ new: CloudAccount) -> Bool {
        guard hasLocks else { return true }
        let held = state.lockedBy ?? Owner(id: state.lastID ?? state.account?.id, login: state.lastLogin ?? state.account?.login)
        if let id = held.id { return new.id == id }
        return held.login.map { $0.lowercased() == new.login.lowercased() } ?? false
    }

    private func take(_ new: CloudAccount, _ token: String) {
        // They only come from an account, so this device was in one, and what it knew of that is gone.
        if state.lastID == nil, state.lastLogin == nil, home.profiles.contains(where: { home.isUnproven($0.id) }) { state.wasUnreadable = true }
        // Someone else's profiles are not these.
        let isSame = if hasLocks { true } else if let last = state.lastID, let id = new.id { last == id } else { state.lastLogin.map { $0 == new.login.lowercased() } ?? true }
        if !isSame { forgetPlaces() }
        state.lockedBy = hasLocks ? Owner(id: new.id, login: new.login) : nil
        // A new sign-in while it is signed in, as for another one's wait, takes no time from those that run.
        if state.unlockWaits?.isEmpty == false, !isSignedIn { state.wasAway = true }
        state.lastID = new.id ?? (isSame ? state.lastID : nil)
        keeper.setToken(token)
        self.token = token
        state.account = new
        state.lastLogin = new.login.lowercased()
        state.wait = nil
        (account, needsSignIn, code, isStarting) = (new, false, nil, false)
        lookedAt = nil
        save()
        watch()
        plan(after: 3)
    }

    /// Everything stays on this device, and on GitHub.
    func signOut() {
        cancelSignIn()
        running?.cancel()
        planned?.task.cancel()
        (running, planned) = (nil, nil)
        keeper.setToken(nil)
        token = nil
        forgetSeal(.locked)
        state.account = nil
        state.syncedAt = nil
        (account, syncedAt, problem, needsSignIn, isSyncing) = (nil, nil, nil, false, false)
        (unlockQuestions, unlockNotices, hasPassphrase) = ([], [], false)
        let shut = state.map.keys.filter(home.isArrivedLocked)
        home.unlockOwn()
        // Whoever signs in again meets the lock again: it arrives once more.
        for id in shut where !home.isArrivedLocked(id) { state.map[id] = nil }
        save()
    }

    private func forgetPlaces() {
        (state.gist, state.map, state.removed, state.leftMain) = (nil, [:], [], false)
        state.restored = nil
        state.made = nil
        (state.asking, state.dealt, state.granted, state.pinsSeen, state.pinNews) = (nil, nil, nil, nil, nil)
        (state.unlockAsks, state.unlockWaits, state.lists) = (nil, nil, nil)
        home.unlockOwn()
        roster = LinkBook()
        noteQuestions()
        forgetSeal(.locked)
    }

    // MARK: The sync passphrase

    /// Checks the passphrase against what is on GitHub, or makes it the one when there is none yet.
    func unlock(_ passphrase: String) {
        let words = CloudSeal.normalized(passphrase)
        guard isSignedIn, !isUnlocking, words.count >= CloudSeal.shortest else { return }
        isUnlocking = true
        problem = nil
        // That was about the words before. Without internet nobody knows about these (BUG 910).
        if sealState == .wrong { sealState = .locked }
        Task {
            defer { isUnlocking = false }
            do {
                guard let token, let login = state.account?.login else { throw CloudError.signedOut }
                var gist = try await open(token)
                if gist == nil {
                    try await firstRound(login)
                    gist = try await open(token)
                }
                guard let gist, state.account?.login == login else { throw CloudError.unreadable }
                if let held = try await github.text(CloudSeal.checkName, in: gist) {
                    guard let envelope = CloudSeal.envelope(held) else { throw CloudError.unreadable }
                    let salt = envelope.salt, rounds = envelope.rounds
                    let made = await Task.detached { CloudSeal(passphrase: words, salt: salt, rounds: rounds) }.value
                    guard let made, made.opensCheck(held) else { sealState = .wrong; return }
                    take(made)
                } else {
                    let made = await Task.detached { CloudSeal(passphrase: words, salt: CloudSeal.newSalt(), rounds: CloudSeal.standardRounds) }.value
                    guard let made, let text = made.checkText else { throw CloudError.unreadable }
                    try await github.write(gist.id, [CloudSeal.checkName: text], token)
                    take(made)
                }
            } catch is CancellationError {
            } catch {
                failed(error as? CloudError ?? .offline, asked: true)
            }
        }
    }
    /// A new passphrase for the account. Other devices forget the old key and ask for the new one; what only the old
    /// passphrase could open is written over with what this device has.
    func startOver(_ passphrase: String) {
        let words = CloudSeal.normalized(passphrase)
        guard isSignedIn, !isUnlocking, words.count >= CloudSeal.shortest else { return }
        isUnlocking = true
        problem = nil
        Task {
            defer { isUnlocking = false }
            do {
                guard let token, let login = state.account?.login else { throw CloudError.signedOut }
                var gist = try await open(token)
                if gist == nil {
                    try await firstRound(login)
                    gist = try await open(token)
                }
                guard let gist, state.account?.login == login else { throw CloudError.unreadable }
                let made = await Task.detached { CloudSeal(passphrase: words, salt: CloudSeal.newSalt(), rounds: CloudSeal.standardRounds) }.value
                guard let made, let text = made.checkText else { throw CloudError.unreadable }
                try await github.write(gist.id, [CloudSeal.checkName: text], token)
                take(made)
            } catch is CancellationError {
            } catch {
                failed(error as? CloudError ?? .offline, asked: true)
            }
        }
    }
    /// The first round makes the gist. Only ever one round at a time: two would each make one.
    private func firstRound(_ login: String) async throws {
        while running != nil { await running?.value }
        guard isSignedIn, state.account?.login == login else { throw CancellationError() }
        if state.gist != nil { return }
        sync(asked: true)
        await running?.value
        // What went wrong has been said already.
        if state.gist == nil { throw CancellationError() }
    }
    private func take(_ made: CloudSeal) {
        seal = made
        keeper.setSealKey(made.kept)
        sealState = .ready
        plan(after: 0.5)
    }
    /// Keys, sign-ins and the rest stay on this device from now on, and keep going nowhere.
    func lock() { forgetSeal(.locked) }
    private func forgetSeal(_ why: SealState) {
        seal = nil
        keeper.setSealKey(nil)
        sealState = why
    }

    // MARK: When

    func appDidBecomeActive() {
        active = true
        guard account != nil else { return }
        watch()
        plan(after: 3)
        rounds?.cancel()
        rounds = Task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(15 * 60))
                if !Task.isCancelled { plan(after: 0) }
            }
        }
    }

    /// What was changed last is sent before the system stops the app.
    func appDidEnterBackground() {
        active = false
        rounds?.cancel()
        planned?.task.cancel()
        planned = nil
        guard isSignedIn, !isWaiting else { return }
        var id = UIBackgroundTaskIdentifier.invalid
        func end() { if id != .invalid { UIApplication.shared.endBackgroundTask(id); id = .invalid } }
        id = UIApplication.shared.beginBackgroundTask { end() }
        sync()
        Task {
            await running?.value
            end()
        }
    }

    /// A choice was changed here.
    func changed() { if !isReading { plan(after: 20) } }
    /// Something that can wait a little: a page read is a change too, and the whole library goes along with it.
    func changedLibrary() { if !isReading { plan(after: 180) } }
    /// What a round finds itself goes along with it.
    @ObservationIgnored private var isReading = false
    private func openChoices() -> (book: LinkBook, table: LinkTable, allowed: (String) -> Bool)? {
        isReading = true
        defer { isReading = false }
        return home.openChoices()
    }

    /// Someone else is watching.
    func profileChanged() {
        tied = [:]
        guard account != nil else { return }
        sweep()
        save()
        planned?.task.cancel()
        planned = nil
        plan(after: 3)
    }

    /// A profile was deleted here, by hand. Only then it goes everywhere; one that is merely missing comes back.
    func profileDeleted(_ id: String) {
        guard let shared = state.map.removeValue(forKey: id) else { return }
        if shared == Self.main { state.leftMain = true } else { state.removed.append(shared) }
        save()
        noteProfiles()
    }

    private var isWaiting: Bool { state.wait.map { $0 > Date() } ?? false }

    private func plan(after seconds: Double) {
        guard active, isSignedIn else { return }
        let at = max(Date().addingTimeInterval(seconds), state.wait ?? .distantPast)
        if let planned, planned.at <= at { return }
        planned?.task.cancel()
        planned = (Task {
            try? await Task.sleep(for: .seconds(max(0, at.timeIntervalSinceNow)))
            guard !Task.isCancelled else { return }
            planned = nil
            sync()
        }, at)
    }

    private func watch() {
        guard !watched else { return }
        watched = true
        withObservationTracking { _ = home.profiles } onChange: {
            Task { @MainActor [weak self] in
                guard let self else { return }
                watched = false
                watch()
                noteProfiles()
            }
        }
    }

    /// Notes the moment a profile was changed. The first time waits for what GitHub has.
    private func noteProfiles() {
        guard account != nil, roster.lines.contains(Self.family) else { return }
        let before = roster.items
        lookAtProfiles(now: LinkSync.now)
        state.removed = []
        if roster.items != before || home.profiles.contains(where: { state.map[$0.id] == nil }) { changed() }
        save()
    }

    /// `asked`: by hand, so also say when GitHub can't be reached.
    func sync(asked: Bool = false) {
        guard isSignedIn else { return }
        if running != nil { again = true; return }
        isSyncing = true
        if asked { (problem, keepsProblem) = (nil, false) }
        running = Task {
            var pass = 0
            repeat {
                again = false
                pass += 1
                do {
                    try await round()
                    if !keepsProblem { problem = nil }
                } catch is CancellationError {
                    // Signed out in the middle of a round without the round being stopped: the next one can still start.
                    guard !Task.isCancelled else { return }
                } catch {
                    guard !Task.isCancelled else { return }
                    failed(error as? CloudError ?? .offline, asked: asked)
                }
            } while again && pass < 3 && isSignedIn && !isWaiting && !Task.isCancelled
            guard !Task.isCancelled else { return }
            running = nil
            isSyncing = false
            if again { again = false; plan(after: 5) }
            if isWaiting { plan(after: 0) }
            if owes { waitForPerson() }
        }
    }

    private func failed(_ error: CloudError, asked: Bool) {
        switch error {
        case .signedOut:
            needsSignIn = true
            token = nil
            keeper.setToken(nil)
            problem = nil
        case .wait(let until):
            state.wait = until
            save()
            problem = asked ? error.sharedWords : nil
        case .offline, .gone: if !keepsProblem { problem = asked ? error.sharedWords : nil }
        default: problem = error.sharedWords
        }
    }

    /// The choices of whoever is about to be picked are still to be fetched.
    @ObservationIgnored private var owes = false
    private func waitForPerson() {
        Task {
            while owes, active, isSignedIn, running == nil {
                try? await Task.sleep(for: .seconds(2))
                if !home.isSettling { plan(after: 0.5); return }
            }
        }
    }

    /// GitHub's value counts where both have one from the same moment.
    private func yield(_ book: LinkBook, _ table: LinkTable, to incoming: [String: LinkItem]) { LinkSync.yield(book, table, to: incoming, tied: &tied) }
    @ObservationIgnored private var tied: [String: Int] = [:]

    // MARK: One round

    private static let log = Logger(subsystem: "io.github.dynnx.harbor", category: "sync")

    func round() async throws {
        guard let token, let login = state.account?.login else { throw CloudError.signedOut }
        if let until = state.wait, until > Date() { throw CloudError.wait(until) }
        func check() throws { if Task.isCancelled || state.account?.login != login || self.token != token { throw CancellationError() } }

        // Signed in before Pier kept the number. Without it everything goes on as before.
        if state.account?.id == nil, let id = try? await github.account(token).id {
            try check()
            state.account?.id = id
            account = state.account
            state.lastID = id
            save()
        }
        try check()
        var gist = try await open(token)
        try check()
        if let id = gist?.id, gist?.files[CloudFile.rosterName] == nil {
            // Not Harbor's any more.
            state.gist = nil
            gist = try await find(token)
            try check()
            if gist?.id == id { throw CloudError.unreadable }
        }

        // Who there is
        let people = try await github.file(CloudFile.rosterName, in: gist)
        try check()
        var changes: [String: String] = [:]
        let now = LinkSync.now
        mergeProfiles(people.readable(now: now), now: now)
        followAskEverywhere()
        tellLocks()
        noteUnlocks()
        hasPassphrase = gist?.files[CloudSeal.checkName] != nil
        var newPeople = people
        newPeople.take(roster.items, now: now)
        if newPeople != people || gist == nil { changes[CloudFile.rosterName] = newPeople.text }
        save()

        // What the one who is watching chose
        let person = home.activeID
        var written: () -> Void = {}
        // Long lists: their parts, and the short form for older versions, which waits until the parts are there.
        var parts: [String: String] = [:], short: (name: String, file: CloudFile, items: [String: LinkItem], wrote: () -> Void)?
        owes = home.isSettling
        // Nothing of its own is fetched while it is locked here.
        let isShut = home.isArrivedLocked(person)
        if !owes, !isShut, let shared = state.map[person], Self.isSharedID(shared), home.profiles.first(where: { $0.id == person })?.age == nil {
            let name = CloudFile.profileName(shared), artName = CloudFile.artName(shared)
            let mine = try await github.file(name, in: gist), art = try await github.file(artName, in: gist)
            var library: [LibraryTitle.List: CloudFile] = [:]
            for list in LibraryTitle.List.allCases { library[list] = try await github.file(CloudLibrary.name(list, shared), in: gist) }
            var ticks = try await github.file(CloudFile.ticksName(shared), in: gist)
            var own = try await github.file(CloudFile.ownName(shared), in: gist)
            let long = try await longFiles(shared, in: gist)
            try check()
            if home.activeID != person || home.isSettling {
                again = true
            } else if let choices = openChoices() {
                let now = LinkSync.now, before = choices.book.items, longBefore = choices.book.longNews
                let incoming = mine.readable(now: now).merging(art.readable(now: now)) { a, b in a.at >= b.at ? a : b }.filter { choices.allowed($0.key) }
                yield(choices.book, choices.table, to: incoming)
                long.merge(choices.book, choices.table, incoming, allowed: choices.allowed, now: now)
                let waiting = long.waiting(choices.book)
                var newLong = long, shortItems: [String: LinkItem] = [:]
                newLong.take(choices.book, choices.table, allowed: choices.allowed, now: now)
                parts = newLong.news(since: long, shared)
                var theirs = mine.times.merging(art.times, uniquingKeysWith: max)
                var newMine = mine, newArt = art, more = true
                while more {
                    let picked = LinkSync.pick(choices.book, choices.table, theirs: theirs) { CloudFile.mayLeave($0) && choices.allowed($0) && !waiting.contains($0) }
                    let ofLong = picked.items.filter { choices.book.long[$0.key] != nil }, others = picked.items.filter { ofLong[$0.key] == nil }
                    shortItems.merge(ofLong) { $1 }
                    newMine.take(others.filter { !$0.key.hasPrefix("theme.art|") }, now: now)
                    newArt.take(picked.items.filter { $0.key.hasPrefix("theme.art|") }, now: now)
                    for (key, item) in picked.items { theirs[key] = item.at }
                    let earlier = written
                    written = { earlier(); LinkSync.wrote(others, to: "cloud", choices.book, choices.table) }
                    more = picked.more && !picked.items.isEmpty
                }
                LinkSync.letGo(choices.book)
                home.closeChoices(news: choices.book.items != before || choices.book.longNews != longBefore)
                if !shortItems.isEmpty { short = (name, newMine, shortItems, { LinkSync.wrote(shortItems, to: "cloud", choices.book, choices.table) }) }
                if newMine != mine { changes[name] = newMine.text }
                if newArt != art { changes[artName] = newArt.text }
                if let shelf = home.openLibrary() {
                    let held = library
                    isReading = true
                    CloudLibrary.merge(shelf, &library, now: now)
                    isReading = false
                    for (list, file) in library where file != held[list] { changes[CloudLibrary.name(list, shared)] = file.text }
                }
                if let here = home.openTicks() {
                    let held = ticks, joined = ticks.join(here, now: now)
                    if joined.stopped {
                        Self.log.error("Watched ticks: the file would untick far more than a person does, so nothing was taken")
                    } else {
                        isReading = true
                        home.closeTicks(joined.local)
                        isReading = false
                        if ticks != held { changes[CloudFile.ticksName(shared)] = ticks.text }
                    }
                }
                if let here = home.openStations() {
                    let held = own
                    var joined = here
                    let news = joined.round(own.readable(now: now, max: CloudLibrary.maxItems))
                    isReading = true
                    let isKept = joined == here || home.closeStations(joined)
                    isReading = false
                    if isKept, !news.isEmpty {
                        own.take(news, now: now, max: CloudLibrary.maxItems)
                        if own != held { changes[CloudFile.ownName(shared)] = own.text }
                    }
                }
            }
        }

        // Keys, sign-ins, PINs and addons, sealed
        if let seal, !owes, !isShut, home.activeID == person, !home.isSettling, let shared = state.map[person], Self.isSharedID(shared) {
            try await sealedRound(seal, person, shared, gist, into: &changes)
            try check()
        }

        if let id = gist?.id {
            var isThere = true
            if !parts.isEmpty {
                try await github.write(id, parts, token)
                try check()
                let now = try await github.read(id, token)
                for (name, text) in parts { if try await github.text(name, in: now) != text { isThere = false } }
                try check()
            }
            if var short {
                if isThere {
                    short.file.take(short.items, now: LinkSync.now)
                    changes[short.name] = short.file.text
                    let earlier = written
                    written = { earlier(); short.wrote() }
                } else { changed() }
            }
            if !changes.isEmpty { try await github.write(id, changes, token) }
        } else {
            let id = try await github.create(changes.merging(parts) { $1 }, token)
            try check()
            state.gist = id
            // Another device may have made one at the same moment; the next round looks and everyone takes the newest.
            lookedAt = nil
            changed()
        }
        written()
        try check()
        state.syncedAt = Date()
        state.wait = nil
        syncedAt = state.syncedAt
        roundsDone += 1
        countAway()
        rememberVisit()
        save()
    }

    /// The files with the parts of long lists, as far as there are any.
    private func longFiles(_ shared: String, in gist: CloudGitHub.Gist?) async throws -> LongFiles {
        guard let gist else { return LongFiles() }
        var held = state.lists?[shared].flatMap { $0.gist == gist.id ? $0 : nil } ?? ListFiles(gist: gist.id), files: [Int: CloudFile] = [:], isUnsure = gist.isPartial
        for n in 0..<LongFiles.count {
            let name = LongFiles.name(shared, n)
            if gist.files[name] != nil {
                held.seen.insert(n)
                held.missed[n] = nil
                do { files[n] = try await github.file(name, in: gist) } catch CloudError.wait(let until) { throw CloudError.wait(until) } catch {
                    if Task.isCancelled { throw error }
                    isUnsure = true
                }
            } else if held.seen.contains(n), !gist.isPartial {
                let now = LinkSync.now
                var miss = held.missed[n] ?? .init(since: now)
                miss.rounds += 1
                held.missed[n] = miss
                if miss.rounds > 3, now - miss.since >= 86_400_000 { held.seen.remove(n); held.missed[n] = nil } else { isUnsure = true }
            }
        }
        if !held.seen.isEmpty || state.lists?[shared] != nil { state.lists = (state.lists ?? [:]).merging([shared: held]) { $1 } }
        var out = LongFiles(files)
        out.isUnsure = isUnsure
        return out
    }

    /// The open profile's sealed file. Nothing is written over that this key can't open.
    private func sealedRound(_ seal: CloudSeal, _ person: String, _ shared: String, _ gist: CloudGitHub.Gist?, into changes: inout [String: String]) async throws {
        if let held = try await github.text(CloudSeal.checkName, in: gist) {
            guard seal.opensCheck(held) else {
                forgetSeal(.changed)
                return
            }
        } else if let text = seal.checkText {
            // Nobody has one yet, or it was taken away: this one counts.
            changes[CloudSeal.checkName] = text
        }
        let name = CloudSeal.fileName(shared)
        var file = CloudFile(sealed: true)
        // A box from before the passphrase was changed can't be opened by anyone with the new one: it is written over.
        if let text = try await github.text(name, in: gist), CloudSeal.envelope(text).map({ $0.salt == seal.salt && $0.rounds == seal.rounds }) ?? true {
            guard let plain = seal.open(text, name: name), let opened = try? CloudFile(plain, sealed: true) else {
                problem = "A sealed file on GitHub can't be opened with this passphrase, so it was left alone."
                return
            }
            file = opened
        }
        // The file was fetched meanwhile. Someone else's keys and sign-ins must not go into it, nor these into their stores.
        guard home.activeID == person, !home.isSettling else {
            again = true
            return
        }
        guard let sealed = home.openSealed() else { return }
        let now = LinkSync.now, before = sealed.book.items
        let incoming = file.readable(now: now).filter { sealed.table.owner($0.key) != nil }
        yield(sealed.book, sealed.table, to: incoming)
        LinkSync.merge(sealed.book, sealed.table, incoming, now: now)
        var theirs = file.times, next = file, more = true
        while more {
            let picked = LinkSync.pick(sealed.book, sealed.table, theirs: theirs) { sealed.table.owner($0) != nil }
            next.take(picked.items, now: now)
            for (key, item) in picked.items { theirs[key] = item.at }
            more = picked.more && !picked.items.isEmpty
        }
        home.closeSealed(news: sealed.book.items != before)
        if next != file, let text = seal.seal(Data(next.text.utf8), name: name) { changes[name] = text }
    }

    /// Whether the person's sealed data holds a PIN for one of the profiles here, also one that isn't open. It only reads.
    enum HeldPin: Equatable { case none, unknown, pin(String) }
    func heldPin(of person: String) async -> HeldPin {
        // Nobody ever signed in on this device, so there is no such data.
        if state.account == nil, state.lastLogin == nil { return state.wasUnreadable == true ? .unknown : .none }
        guard isSignedIn, let token, let login = state.account?.login, let shared = state.map[person], Self.isSharedID(shared) else { return .unknown }
        do {
            guard let gist = try await find(token) else { return .unknown }
            let check = try await github.text(CloudSeal.checkName, in: gist), name = CloudSeal.fileName(shared), text = try await github.text(name, in: gist)
            guard state.account?.login == login, self.token == token else { return .unknown }
            return Self.heldPin(check: check, text: text, name: name, seal: seal)
        } catch { return .unknown }
    }
    /// "None" only when all there is could be read. Anything odd is "unknown".
    static func heldPin(check: String?, text: String?, name: String, seal: CloudSeal?) -> HeldPin {
        // Never sealed anything.
        if check == nil, text == nil { return .none }
        guard let seal, check.map(seal.opensCheck) ?? true else { return .unknown }
        guard let text else { return .none }
        guard let plain = seal.open(text, name: name), let file = try? CloudFile(plain, sealed: true) else { return .unknown }
        guard let row = file.items["key|pin"] else { return .none }
        guard let value = row["v"] else { return .unknown }
        return value.isNull ? .none : value.string.flatMap { $0.isEmpty ? nil : .pin($0) } ?? .unknown
    }

    private func open(_ token: String) async throws -> CloudGitHub.Gist? {
        guard let id = state.gist, let lookedAt, Date().timeIntervalSince(lookedAt) < 6 * 3600 else { return try await find(token) }
        do { return try await github.read(id, token) } catch CloudError.gone { return try await find(token) }
    }
    private func find(_ token: String) async throws -> CloudGitHub.Gist? {
        let known = state.gist, id = try await github.find(token)
        if id == nil, let known {
            // The list says there is none. The one used until now is asked itself before another is made.
            do {
                let gist = try await github.read(known, token)
                if gist.files[CloudFile.rosterName] == nil, gist.isPartial { throw CloudError.unreadable }
                if gist.files[CloudFile.rosterName] != nil { lookedAt = Date(); return gist }
            } catch CloudError.gone {}
        }
        lookedAt = Date()
        state.gist = id
        guard let id else { return nil }
        return try await github.read(id, token)
    }

    // MARK: Profiles

    static func isSharedID(_ id: String) -> Bool { (1...64).contains(id.utf8.count) && id.utf8.allSatisfy { (97...122).contains($0) || (48...57).contains($0) || $0 == 45 } }

    /// Names that only say nobody has chosen one.
    nonisolated static func isPlaceholder(_ name: String?) -> Bool {
        let name = plain(name)
        return ["", "me", "primary", "profile 1", "guest"].contains(name) || name.hasPrefix("guest ")
    }
    nonisolated private static func plain(_ name: String?) -> String { (name ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }

    /// How a shared profile looks in this app.
    private func shown(_ value: LinkValue, _ shared: String) -> CloudProfile {
        let age = value["kid"]?["age"]?.number.map { wanted in home.ages.last { Double($0) <= wanted } ?? home.ages[0] } ?? (value["kid"]?.object != nil ? home.ages[0] : nil)
        return CloudProfile(id: "", name: value["name"]?.text(40) ?? "Profile", color: CloudProfile.color(value["color"]?.string) ?? 0,
                            avatar: CloudProfile.avatar(value["avatar"]?.string), age: shared == Self.main && !home.firstCanBeKid ? nil : age)
    }

    /// Whether this device knows of a change to a profile, here or elsewhere, that is newer than a backup.
    func knowsNewer(_ id: String, than made: Date) -> Bool {
        state.map[id].flatMap { roster.items[Self.family + $0]?.at }.map { $0 >= made.timeIntervalSince1970 * 1000 } ?? false
    }
    /// A backup changed this profile. That counts from when the backup was made, so it never beats a newer choice from elsewhere.
    func restored(_ id: String, at made: Date) {
        guard let shared = state.map[id], roster.items[Self.family + shared] != nil, let looks = looks(id) else { return }
        state.restored = (state.restored ?? [:]).merging([id: Restored(at: (made.timeIntervalSince1970 * 1000).rounded(), looks: looks)]) { $1 }
        save()
    }
    /// Nil once somebody changed it by hand after that.
    private func restoredAt(_ key: String) -> Double? {
        guard let id = state.map.first(where: { Self.family + $0.value == key })?.key, let held = state.restored?[id] else { return nil }
        return looks(id) == held.looks ? held.at : nil
    }
    private func looks(_ id: String) -> String? {
        home.profiles.first { $0.id == id }.map { [$0.name, "\($0.color)", $0.avatar, "\($0.age ?? -1)"].joined(separator: "|") }
    }

    /// The profiles here as they are shared. What this app can't show of one is left as it was.
    private func cards() -> LinkLine.Values {
        var out: LinkLine.Values = [:]
        for (place, profile) in home.profiles.enumerated() {
            guard let shared = state.map[profile.id] else { continue }
            let key = Self.family + shared, held = roster.items[key]?.v
            // Until it is answered, nothing about this one is sent: any change would write the whole card.
            if state.asking?[shared] != nil {
                if held?.object != nil { out[key] = held }
                continue
            }
            // Removed on another device and still here for now: that is no news for the others.
            if held?.isNull == true, shared != Self.main, profile.id != home.activeID || roster.marks[key] == nil { continue }
            out[key] = card(profile, at: place, shared, held)
        }
        return out
    }
    private func card(_ profile: CloudProfile, at place: Int, _ shared: String, _ held: LinkValue?) -> LinkValue {
        var card = held?.object ?? [:]
        let shown = held?.object == nil ? nil : shown(held!, shared)
        if shown?.name != profile.name { card["name"] = .string(String(profile.name.prefix(40))) }
        if shown?.color != profile.color { card["color"] = .string(CloudProfile.colors[profile.color]) }
        if shown?.avatar != profile.avatar { card["avatar"] = CloudProfile.shared(profile.avatar) }
        if shown == nil || shown?.age != profile.age {
            card["kid"] = profile.age.map { .object((card["kid"]?.object ?? [:]).merging(["age": .number(Double($0))]) { $1 }) } ?? .null
        }
        if card["main"] == nil { card["main"] = .bool(shared == Self.main) }
        if card["n"] == nil { card["n"] = .number(Double(place)) }
        return .object(card)
    }

    private func mergeProfiles(_ incoming: [String: LinkItem], now: Double) {
        // Nobody can take the first profile away.
        let incoming = incoming.filter { !($0.key == Self.family + Self.main && $0.value.v.isNull) }
        let locals = home.profiles, first = !roster.lines.contains(Self.family)
        state.map = state.map.filter { row in locals.contains { $0.id == row.key } }
        mainIsOurs = false
        // Forgotten in the account after 90 days without an answer: it stays, and is told as if it were new.
        state.asking = state.asking?.filter { row in roster.items[Self.family + row.key] != nil && (state.map.values.contains(row.key) || state.removed.contains(row.key)) }
        var new = Set<String>()
        for profile in locals where state.map[profile.id] == nil {
            let taken = Set(state.map.values)
            var shared = UUID().uuidString.lowercased()
            let isChild = home.countsAsChild(profile)
            if profile.id == home.firstID, !state.leftMain, !taken.contains(Self.main), joinsMain(profile, isChild, incoming[Self.family + Self.main]?.v) {
                shared = Self.main
                let theirs = incoming[Self.family + Self.main]?.v
                mainIsOurs = theirs != nil && Self.isPlaceholder(theirs?["name"]?.string) && !Self.isPlaceholder(profile.name)
            } else if let match = incoming.filter({ key, item in
                let id = String(key.dropFirst(Self.family.count))
                return key.hasPrefix(Self.family) && id != Self.main && !taken.contains(id) && Self.plain(item.v["name"]?.string) == Self.plain(profile.name)
                    && (item.v["kid"]?.object != nil) == isChild && Self.isSharedID(id)
            }).min(by: { $0.key < $1.key }) {
                shared = String(match.key.dropFirst(Self.family.count))
            }
            // What is there already is how this profile looks from now on.
            if first, !(shared == Self.main && mainIsOurs), let theirs = incoming[Self.family + shared] { roster.items[Self.family + shared] = theirs }
            state.map[profile.id] = shared
            if incoming[Self.family + shared]?.v.object != nil {
                arrivals.append((profile.id, true))
                noteOrigin(profile.id)
            } else { new.insert(shared) }
        }
        lookAtProfiles(now: now, new: new)
        (state.removed, state.restored) = ([], nil)
        yield(roster, table, to: incoming)
        LinkSync.merge(roster, table, incoming, now: now)
        sweep()
        notePins(isFirst: first)
        noteQuestions()
    }
    /// The first profile is the same person everywhere, unless one is a child's and the other isn't.
    private func joinsMain(_ profile: CloudProfile, _ isChild: Bool, _ theirs: LinkValue?) -> Bool {
        guard home.firstCanBeKid else { return true }
        let isTheirs = theirs?["kid"]?.object != nil
        return isChild ? isTheirs && Self.plain(theirs?["name"]?.string) == Self.plain(profile.name) : !isTheirs
    }

    // MARK: A child's profile that another device removed or loosened (BUG 603)

    /// To be called with every change to a child's age, to whether it is a child's, and before one is deleted.
    /// `grownUp`: the profile here whose PIN was given for it. Nil without one, or with one that is too new to count.
    func childChanges(_ id: String, with grownUp: String?) {
        guard let shared = state.map[id] else {
            // Not in the account yet: whoever stands behind it now counts, not who made it.
            // Looked up first: Swift stops the app when `state` is read while it is being written.
            let who = grownUp.flatMap { state.map[$0] }
            if state.made?[id] != nil { state.made?[id] = who; save() }
            return
        }
        state.granted = (state.granted ?? [:]).merging([shared: grownUp.flatMap { state.map[$0] } ?? ""]) { $1 }
        save()
    }
    /// To be called with every profile made here by hand. `grownUp`: as above.
    func profileMade(_ id: String, with grownUp: String?) {
        guard let grownUp, let who = state.map[grownUp] else { return }
        state.made = (state.made ?? [:]).merging([id: who]) { $1 }
        save()
    }
    /// Use what the other device did, after a grown-up's PIN.
    func use(_ question: ChildQuestion, with grownUp: String?) {
        guard let shared = state.map[question.id], let asked = state.asking?.removeValue(forKey: shared), let item = roster.items[Self.family + shared] else { return }
        write(ChildMark(from: home.deviceName, change: asked.change, isAllowed: true, who: grownUp.flatMap { state.map[$0] }), shared, now: LinkSync.now)
        roster.marks[Self.family + shared] = nil
        if asked.change == .gone {
            state.map[question.id] = nil
            save()
            home.remove(question.id)
        } else {
            if var profile = home.profiles.first(where: { $0.id == question.id }) {
                profile.age = shown(item.v, shared).age
                home.update(profile, isAllowed: true)
            }
            save()
        }
        noteQuestions()
        changed()
    }
    /// Keep it as it is here, and so everywhere. That only makes things stricter, so it takes no PIN.
    func keep(_ question: ChildQuestion) {
        guard let shared = state.map[question.id], state.asking?.removeValue(forKey: shared) != nil,
              let place = home.profiles.firstIndex(where: { $0.id == question.id }) else { return }
        let key = Self.family + shared
        if let item = roster.items[key] {
            // One more than what it answers: a later change made elsewhere is still the newer one.
            let card = card(home.profiles[place], at: place, shared, item.v)
            roster.items[key] = LinkItem(at: item.at + 1, v: card)
            roster.marks[key] = nil
            if let change = ChildChange(card: card) { write(ChildMark(from: home.deviceName, change: change, isAllowed: true, who: nil), shared, now: LinkSync.now) }
        }
        save()
        noteQuestions()
        changed()
    }

    private func mark(_ shared: String, for change: ChildChange) -> ChildMark? {
        ChildMark(roster.items[ChildMark.family + shared]?.v).flatMap { $0.change == change ? $0 : nil }
    }
    private func write(_ mark: ChildMark, _ shared: String, now: Double) {
        let key = ChildMark.family + shared
        roster.items[key] = LinkItem(at: max(now, (roster.items[key]?.at ?? 0) + 1), v: mark.value)
        deal(mark, shared)
    }
    private func deal(_ mark: ChildMark?, _ shared: String) {
        if let mark { state.dealt = (state.dealt ?? [:]).merging([shared: mark.id]) { $1 } }
    }

    /// A grown-up whose PIN is here too allowed it. One who isn't known to be a grown-up here proves nothing.
    private func stands(behind mark: ChildMark) -> Bool {
        guard mark.isAllowed, let who = state.map.first(where: { $0.value == mark.who })?.key else { return false }
        return home.holdsPin(of: who) && !home.isUnproven(who)
    }

    /// Whether a change from another device is done here. If not, it is asked. `age`: the new one as this app has it.
    private func takes(_ change: ChildChange, age: Int?, _ id: String, _ shared: String) -> Bool {
        let mark = mark(shared, for: change)
        guard let here = home.profiles.first(where: { $0.id == id }), home.countsAsChild(here), let limit = here.age,
              change == .gone || age.map({ $0 > limit }) ?? true, home.keepsChild(id) else {
            state.asking?[shared] = nil
            return true
        }
        if let mark, mark.isAllowed, state.dealt?[shared] != mark.id,
           stands(behind: mark) {
            state.asking?[shared] = nil
            return true
        }
        state.asking = (state.asking ?? [:]).merging([shared: Asked(change: change, from: mark?.from)]) { $1 }
        return false
    }

    /// What was changed here since the last look. What was done to a child is told with whether a grown-up's PIN stood behind it.
    /// `new`: the ones that have just got their shared id and that the account doesn't have yet.
    private func lookAtProfiles(now: Double, new: Set<String> = []) {
        let before = roster.items
        LinkSync.look(roster, table, now: now)
        func note(_ shared: String, _ change: ChildChange, at: Double) {
            let made = state.map.first { $0.value == shared }.flatMap { state.made?[$0.key] }
            let who = (state.granted?[shared] ?? made).flatMap { $0.isEmpty ? nil : $0 }
            write(ChildMark(from: home.deviceName, change: change, isAllowed: who != nil, who: who), shared, now: at)
        }
        for (key, item) in roster.items where key.hasPrefix(Self.family) && item != before[key] {
            let was = ChildChange(card: before[key]?.v)
            if let change = ChildChange(card: item.v), change != was,
               change.isChild || was?.isChild == true || new.contains(String(key.dropFirst(Self.family.count))) { note(String(key.dropFirst(Self.family.count)), change, at: item.at) }
        }
        // Removed here too while it was still asked.
        for shared in state.removed {
            if state.asking?[shared]?.change == .gone, state.granted?[shared]?.isEmpty == false { note(shared, .gone, at: now) }
            state.asking?[shared] = nil
        }
        state.granted = nil
        state.cameFrom = state.cameFrom?.filter { home.isUnproven($0.key) }
        state.made = state.made?.filter { row in state.map[row.key] == nil && home.profiles.contains { $0.id == row.key } }
        // The account forgets a removal after 90 days, and so what was said about it.
        let today = LinkClock.known(now)
        for (key, item) in roster.items where key.hasPrefix(ChildMark.family) && !item.v.isNull && today - item.at > 90 * 86_400_000 {
            if roster.items[Self.family + key.dropFirst(ChildMark.family.count)] == nil { roster.items[key] = LinkItem(at: now, v: .null) }
        }
    }
    private func noteQuestions() {
        questions = home.profiles.compactMap { profile in
            state.map[profile.id].flatMap { state.asking?[$0] }.map { ChildQuestion(id: profile.id, name: profile.name, change: $0.change, from: $0.from, age: profile.age) }
        }
        pinNews = state.pinNews ?? []
    }

    /// Somebody set a first PIN for a grown-up here, by hand.
    func pinWasSet(for id: String) {
        guard isSignedIn, let shared = state.map[id] else { return }
        let key = PinNews.family + shared, new = UUID().uuidString.lowercased()
        roster.items[key] = LinkItem(at: max(LinkSync.now, (roster.items[key]?.at ?? 0) + 1), v: .object(["id": .string(new), "from": .string(String(home.deviceName.prefix(40)))]))
        state.pinsSeen = (state.pinsSeen ?? [:]).merging([shared: new]) { $1 }
        save()
        changed()
    }
    /// It was read.
    func noted(_ news: PinNews) {
        state.pinNews?.removeAll { $0.id == news.id }
        save()
        noteQuestions()
    }
    /// `isFirst`: this device just joined, so what is there already is no news.
    private func notePins(isFirst: Bool) {
        for (key, item) in roster.items where key.hasPrefix(PinNews.family) {
            let shared = String(key.dropFirst(PinNews.family.count))
            guard let id = item.v["id"]?.string, state.pinsSeen?[shared] != id else { continue }
            state.pinsSeen = (state.pinsSeen ?? [:]).merging([shared: id]) { $1 }
            guard !isFirst, let whose = state.map.first(where: { $0.value == shared })?.key, let profile = home.profiles.first(where: { $0.id == whose }),
                  home.profiles.contains(where: home.countsAsChild) else { continue }
            let from = item.v["from"]?.text(40)
            state.pinNews = (state.pinNews ?? []) + [PinNews(id: id, name: profile.name, from: from?.isEmpty == false ? from : nil)]
        }
    }

    /// Puts profiles that came in, or changed, into the app.
    private func place(_ changes: LinkLine.Values) {
        for (key, value) in changes.sorted(by: { ($0.value["n"]?.number ?? 0, $0.key) < ($1.value["n"]?.number ?? 0, $1.key) }) {
            let shared = String(key.dropFirst(Self.family.count))
            let id = state.map.first { $0.value == shared }?.key
            guard value.object != nil else {
                if value.isNull, let id { take(away: id, shared) }
                continue
            }
            var profile = shown(value, shared)
            if let id {
                profile.id = id
                guard let here = home.profiles.first(where: { $0.id == id }), let change = ChildChange(card: value) else { continue }
                let isAllowed = takes(change, age: profile.age, id, shared)
                // The name and the picture still come in.
                if !isAllowed { profile.age = here.age }
                if here != profile { home.update(profile, isAllowed: isAllowed) }
                if isAllowed { deal(mark(shared, for: change), shared) }
            } else if Self.isSharedID(shared), !(shared == Self.main && state.leftMain), home.profiles.count < Self.maxProfiles,
                      let id = home.add(profile, locked: lock(shared)?.hasPin == true,
                                        isProven: ChildChange(card: value).flatMap { mark(shared, for: $0) }.map(stands) ?? false) {
                state.map[id] = shared
                noteOrigin(id)
                arrivals.append((id, false))
                deal(ChildChange(card: value).flatMap { mark(shared, for: $0) }, shared)
            }
        }
    }

    /// Which account one came from that has to be asked about. The first one it was seen in.
    private func noteOrigin(_ id: String) {
        guard home.isUnproven(id), let account = state.account else { return }
        state.cameFrom = (state.cameFrom ?? [:]).merging([id: Owner(id: account.id, login: account.login)]) { held, _ in held }
    }

    /// Whether another device removed this profile, which is still here.
    func isRemovedElsewhere(_ id: String) -> Bool { state.map[id].flatMap { roster.items[Self.family + $0]?.v.isNull } ?? false }
    /// Removed on another device. The one that is open goes at the next switch.
    private func take(away id: String, _ shared: String) {
        guard shared != Self.main else { return }
        guard takes(.gone, age: nil, id, shared) else { return roster.marks[Self.family + shared] = nil }
        guard id != home.activeID, home.profiles.count > 1 else { return }
        guard !home.keepsRemoved(id) else { return roster.marks[Self.family + shared] = nil }
        deal(mark(shared, for: .gone), shared)
        state.map[id] = nil
        roster.marks[Self.family + shared] = nil
        home.remove(id)
    }
    /// Whether it still has to be asked. Only the limits: the name and the picture came in with the card, and may have been changed here since.
    private func askAgain(_ value: LinkValue, _ id: String, _ shared: String) {
        guard var profile = home.profiles.first(where: { $0.id == id }), let change = ChildChange(card: value) else { return }
        let age = shown(value, shared).age
        guard takes(change, age: age, id, shared) else { return }
        if profile.age != age {
            profile.age = age
            home.update(profile, isAllowed: true)
        }
        deal(mark(shared, for: change), shared)
    }
    private func sweep() {
        for (id, shared) in state.map {
            let key = Self.family + shared
            guard let value = roster.items[key]?.v else { continue }
            if value.isNull { take(away: id, shared) } else if state.asking?[shared] != nil { askAgain(value, id, shared) }
        }
        lockArrivals()
    }

    // MARK: A profile whose PIN is on another device (BUG 547, part B)

    private func lock(_ shared: String) -> ProfileLock? {
        guard let lock = ProfileLock(roster.items[ProfileLocks.lock + shared]?.v), lock.hasPin, lock.isChilds else {
            return ProfileLock(roster.items[ProfileLocks.lock + shared]?.v)
        }
        // A child who grew up has no PIN because of that. What counts is what it is here, for a looser limit may still be asked about.
        let here = state.map.first { $0.value == shared }.flatMap { row in home.profiles.first { $0.id == row.key } }
        let isChild = here.map(home.countsAsChild) ?? (roster.items[Self.family + shared]?.v["kid"]?.object != nil)
        return isChild ? lock : ProfileLock(hasPin: false)
    }
    private func put(_ value: LinkValue, _ family: String, _ shared: String) {
        roster.items[family + shared] = ProfileLocks.item(value, after: roster.items[family + shared], now: LinkSync.now)
    }

    /// Only one that arrives is locked. What is already in use here stays open.
    private func lockArrivals() {
        // The grown-ups first: a PIN that one of them has here counts for the children only while that one isn't locked. It never counts
        // for the grown-up: whoever holds this device may have set it a minute ago.
        func isChild(_ id: String) -> Bool { home.profiles.contains { $0.id == id && home.countsAsChild($0) } }
        for one in arrivals.filter({ !isChild($0.id) }) + arrivals.filter({ isChild($0.id) }) {
            guard let shared = state.map[one.id], lock(shared)?.hasPin == true, !(isChild(one.id) && home.checksPin(of: one.id)) else { continue }
            if one.wasHere, !isChild(one.id), wasOpen(one.id, shared) { continue }
            if one.wasHere, !isChild(one.id), state.wasUnreadable == true { home.waitsAfterLoss(for: one.id) }
            home.lockArrived(one.id, wasHere: one.wasHere)
        }
        arrivals = []
        for (id, shared) in state.map where home.isArrivedLocked(id) {
            // Its PIN was taken off where it was. One that can't be read opens nothing. Or a grown-up's PIN is here already, and that
            // one keeps the child in: asked every time, for Pier may have been closed right after the child was saved.
            let isKept = isChild(id) && home.checksPin(of: id)
            if isKept || lock(shared)?.hasPin == false { home.unlockArrived(id); endWaits(id) }
        }
        if !hasLocks { state.lockedBy = nil } else if state.lockedBy?.id == nil, let account = state.account { state.lockedBy = Owner(id: account.id, login: account.login) }
    }
    /// It was open here when this device was last in this account, with the very PIN it has now: back from another account, it stays so.
    private func wasOpen(_ id: String, _ shared: String) -> Bool {
        guard let number = state.account?.id, let held = state.visits?["\(number)"]?[id], let pin = home.pinStamp(of: id) else { return false }
        return held == Visit(shared: shared, pin: pin)
    }
    /// The waits stood still while this device was signed out. When that began isn't known, so all since the last whole round goes.
    private func countAway() {
        guard let now = github.clock.now else { return }
        if state.wasAway == true, let heard = state.heard {
            state.unlockWaits = state.unlockWaits?.mapValues { var wait = $0; wait.late = (wait.late ?? 0) + max(0, now - heard); return wait }
        }
        (state.heard, state.wasAway) = (now, nil)
    }
    /// Written only here, after a whole round, and never for one that is locked.
    private func rememberVisit() {
        guard let number = state.account?.id, arrivals.isEmpty else { return }
        var held: [String: Visit] = [:]
        for profile in home.profiles where !home.countsAsChild(profile) && !home.isArrivedLocked(profile.id) {
            if let shared = state.map[profile.id], let pin = home.pinStamp(of: profile.id) { held[profile.id] = Visit(shared: shared, pin: pin) }
        }
        state.visits = (state.visits ?? [:]).merging(["\(number)": held]) { $1 }
        state.wasUnreadable = nil
    }

    /// Whoever can check a PIN says that there is one. Who has none says nothing: it may be somewhere else.
    private func tellLocks() {
        guard writesLocks else { return }
        for profile in home.profiles {
            guard let shared = state.map[profile.id], home.checksPin(of: profile.id), lock(shared)?.hasPin != true else { continue }
            put(ProfileLock(hasPin: true, isChilds: home.countsAsChild(profile)).value, ProfileLocks.lock, shared)
        }
    }
    /// A PIN was taken off here, with that PIN.
    func pinWasRemoved(for id: String) {
        guard writesLocks, isSignedIn, home.profiles.contains(where: { $0.id == id }) else { return }
        // With the last grown-up's PIN goes what kept the children in. Another grown-up may have one on another device.
        let isLast = !roster.items.keys.contains { key in
            guard key.hasPrefix(ProfileLocks.lock) else { return false }
            let shared = String(key.dropFirst(ProfileLocks.lock.count))
            guard shared != state.map[id], let card = roster.items[Self.family + shared]?.v, card.object != nil, card["kid"]?.object == nil else { return false }
            return lock(shared)?.hasPin == true
        }
        for profile in home.profiles where profile.id == id || isLast && home.countsAsChild(profile) {
            guard let shared = state.map[profile.id], !home.checksPin(of: profile.id), !home.isArrivedLocked(profile.id), lock(shared)?.hasPin == true else { continue }
            put(ProfileLock(hasPin: false).value, ProfileLocks.lock, shared)
        }
        save()
        changed()
    }
    /// This grown-up's PIN is on another device and none is here, though the profile is in use.
    func hasPinElsewhere(_ id: String) -> Bool {
        guard isSignedIn, let shared = state.map[id] else { return false }
        return lock(shared)?.hasPin == true && !home.holdsPin(of: id) && !home.isArrivedLocked(id)
    }

    /// There is no recovery code for this profile yet.
    func needsCode(_ id: String) -> Bool {
        guard writesLocks, isSignedIn, let shared = state.map[id], home.checksPin(of: id) else { return false }
        return lock(shared).map { $0.hasPin && $0.code == nil } ?? false
    }
    /// What a grown-up's page offers. Whoever said "Not now" to the first code makes one here. Nil when there is nothing to make it for.
    func codeButton(_ id: String) -> String? {
        if needsCode(id) { return "Make a recovery code" }
        guard writesLocks, isSignedIn, home.checksPin(of: id), recoveryCode(of: id) != nil else { return nil }
        return "Make a new recovery code"
    }
    /// A code was written down. It is good for the children's profiles too, but never replaces another grown-up's there.
    func keep(_ code: RecoveryCode, for id: String) {
        guard writesLocks, isSignedIn, home.checksPin(of: id) else { return }
        let before = home.profiles.contains { $0.id == id && !home.countsAsChild($0) } ? recoveryCode(of: id) : nil
        for profile in home.profiles where profile.id == id || home.countsAsChild(profile) {
            guard let shared = state.map[profile.id], home.checksPin(of: profile.id) else { continue }
            if home.countsAsChild(profile), let held = lock(shared)?.code, held != before { continue }
            put(ProfileLock(hasPin: true, code: code, isChilds: home.countsAsChild(profile)).value, ProfileLocks.lock, shared)
        }
        save()
        changed()
    }
    func recoveryCode(of id: String) -> RecoveryCode? { state.map[id].flatMap(lock)?.code }

    /// How the account calls a profile that is here. Nil while it has no card there, or another name than here.
    private func target(_ id: String) -> UnlockTarget? {
        guard let shared = state.map[id], let profile = home.profiles.first(where: { $0.id == id }), let card = roster.items[Self.family + shared]?.v["name"],
              let name = card.text(40), LinkValue.string(profile.name).text(40) == name else { return nil }
        return UnlockTarget(id: shared, name: card.string)
    }
    /// This device's own name for whom something is for. Nil when that profile isn't here, or is called something else.
    private func name(of opens: UnlockTarget?) -> String? {
        guard let opens, let id = state.map.first(where: { $0.value == opens.id })?.key, target(id) == opens else { return nil }
        return home.profiles.first { $0.id == id }?.name
    }

    // The device that has the PIN

    private func whom(_ ask: UnlockAsk, _ shared: String, isKid: Bool) -> UnlockQuestion.Whom {
        if ask.opens == nil, !ask.isUnclear { return .unsaid(leavesChild: isKid) }
        return name(of: ask.opens).map { .named($0, leavesChild: ask.opens?.id != shared) } ?? .unknown
    }
    /// Leaving a child's profile takes any grown-up's PIN, but never lets anybody into one that has a PIN this device doesn't know.
    private func mayAllow(_ ask: UnlockAsk) -> Bool {
        guard let opens = ask.opens, lock(opens.id)?.hasPin == true, let id = state.map.first(where: { $0.value == opens.id })?.key else { return true }
        return home.checksPin(of: id)
    }
    private func noteUnlocks() {
        guard let now = github.clock.now else { return }
        var questions: [UnlockQuestion] = [], notices: [UnlockNotice] = []
        for (key, item) in roster.items {
            if key.hasPrefix(ProfileLocks.ask), let ask = UnlockAsk(item.v), ask.state == .asked, ask.counts(at: now) {
                let shared = String(key.dropFirst(ProfileLocks.ask.count))
                guard state.unlockAsks?[shared]?.id != ask.id, let id = state.map.first(where: { $0.value == shared })?.key, home.checksPin(of: id),
                      let profile = home.profiles.first(where: { $0.id == id }), mayAllow(ask) else { continue }
                questions.append(UnlockQuestion(id: ask.id, profile: id, whom: whom(ask, shared, isKid: home.countsAsChild(profile)), from: ask.from))
            } else if key.hasPrefix(ProfileLocks.wait), let wait = UnlockWait(item.v), wait.state == .running, !seenNotices.contains(wait.id) {
                let shared = String(key.dropFirst(ProfileLocks.wait.count))
                // This device's own is told here too: a grown-up may be the next to use it.
                let mine = state.unlockWaits?[shared].flatMap { $0.id == wait.id ? $0 : nil }
                guard let card = roster.items[Self.family + shared]?.v, card.object != nil else { continue }
                // Here the time signed out is known, and the page says the same day. This round's own is only counted at its end.
                let ends = wait.ends + (mine.map { ($0.late ?? 0) + (state.wasAway == true ? max(0, now - (state.heard ?? now)) : 0) } ?? 0)
                notices.append(UnlockNotice(id: wait.id, profile: shared, name: shown(card, shared).name, from: wait.from,
                                            ends: Date(timeIntervalSince1970: ends / 1000), isOver: now >= ends, opens: name(of: wait.opens), also: wait.also.compactMap(name)))
            }
        }
        unlockQuestions = questions.sorted { $0.id < $1.id }
        unlockNotices = notices.sorted { $0.id < $1.id }
    }
    /// `allows`: after its PIN was given here. It counts for whom the question named, as long as that is still so.
    func answer(_ question: UnlockQuestion, allows: Bool) {
        guard question.canAnswer else { return }
        unlockQuestions.removeAll { $0 == question }
        guard let shared = state.map[question.profile], home.checksPin(of: question.profile), let now = github.clock.now,
              let owner = home.profiles.first(where: { $0.id == question.profile }),
              var ask = UnlockAsk(roster.items[ProfileLocks.ask + shared]?.v), ask.id == question.id, ask.state == .asked, ask.counts(at: now), mayAllow(ask),
              !allows || whom(ask, shared, isKid: home.countsAsChild(owner)) == question.whom else { return }
        ask.state = allows ? .yes : .no
        put(ask.value, ProfileLocks.ask, shared)
        save()
        sync()
    }
    /// Read. It is said again at the next start.
    func noted(_ notice: UnlockNotice) {
        seenNotices.insert(notice.id)
        unlockNotices.removeAll { $0.id == notice.id }
    }
    func stop(_ notice: UnlockNotice) {
        noted(notice)
        guard var wait = UnlockWait(roster.items[ProfileLocks.wait + notice.profile]?.v), wait.id == notice.id, wait.state == .running else { return }
        wait.state = .stopped
        put(wait.value, ProfileLocks.wait, notice.profile)
        save()
        sync()
    }

    // The device where it is locked

    /// A whole round that began after this was called. False when GitHub couldn't be reached.
    private func looksAgain() async -> Bool {
        while running != nil { await running?.value }
        guard isSignedIn, !isWaiting else { return false }
        let done = roundsDone
        sync()
        await running?.value
        return roundsDone > done
    }
    private func ends(_ wait: UnlockWait) -> Date { Date(timeIntervalSince1970: wait.ends / 1000) }

    /// The yes, or the day that is over, is for whom this device asked for, and that profile is still here under that name.
    private func isMeant(_ mine: Sought, _ opens: UnlockTarget?) -> Bool { opens == mine.opens && target(mine.person) == mine.opens }

    /// Asks the devices that have the PIN of `id` to let `person` in here. It counts for ten minutes.
    func askToOpen(_ id: String, for person: String) async -> UnlockStep {
        guard await looksAgain(), let now = github.clock.now, let shared = state.map[id], let opens = target(person) else { return .offline }
        let ask = UnlockAsk(from: home.deviceName, at: now, opens: opens)
        put(ask.value, ProfileLocks.ask, shared)
        state.unlockAsks = (state.unlockAsks ?? [:]).merging([shared: Sought(id: ask.id, person: person, opens: opens)]) { $1 }
        save()
        return await looksAgain() ? .waiting : .offline
    }
    func answerToAsking(_ id: String, for person: String) async -> UnlockStep {
        guard await looksAgain(), let now = github.clock.now, let shared = state.map[id] else { return .offline }
        guard let mine = state.unlockAsks?[shared], mine.person == person,
              var ask = UnlockAsk(roster.items[ProfileLocks.ask + shared]?.v), ask.id == mine.id, ask.counts(at: now) else { return .over }
        if ask.state == .no { return .refused }
        guard isMeant(mine, ask.opens) else { return drop(\.unlockAsks, shared) }
        switch ask.state {
        case .asked: return .waiting
        case .no: return .refused
        // Written here and perhaps never sent. The round before this showed that it is in the account.
        case .used: break
        case .yes:
            ask.state = .used
            put(ask.value, ProfileLocks.ask, shared)
            save()
            // Used up in the account first, then it opens.
            guard await looksAgain() else { return .offline }
            guard let held = UnlockAsk(roster.items[ProfileLocks.ask + shared]?.v), held.id == mine.id, held.state == .used else { return .over }
            // That round may have brought another name, or taken the profile away.
            guard isMeant(mine, held.opens) else { return drop(\.unlockAsks, shared) }
        }
        _ = drop(\.unlockAsks, shared)
        return .open
    }
    /// It opens nothing any more: the next try is a new one.
    private func drop(_ list: WritableKeyPath<State, [String: Sought]?>, _ shared: String) -> UnlockStep {
        state[keyPath: list]?[shared] = nil
        save()
        return .over
    }

    /// The last way in, or how far it is.
    /// `named`: those the page lists. Only they open with `person`. Nil is all that ask now.
    /// `isHere`: whether whoever looked is still there (BUG 906). If not, a day that is over stays theirs and opens at the next look.
    func waitToOpen(_ id: String, for person: String, starts: Bool, with named: [String]? = nil, isHere: () -> Bool = { true }) async -> UnlockStep {
        // Begun for another one that waited at the same time. One that is over, as after a stop, is let go: it would keep this one from ever starting.
        if home.unproven.contains(person), state.unlockWaits?.values.contains(where: { $0.person == person }) != true,
           let held = oldest(where: { $0.also?[person] != nil }), target(person) == held.also?[person], let theirs = state.map[held.person] {
            let step = await waitToOpen(held.person, for: held.person, starts: false)
            guard starts, step == .over else { return step }
            _ = drop(\.unlockWaits, theirs)
        }
        guard await looksAgain(), let now = github.clock.now, let shared = state.map[id] else { return .offline }
        var held = UnlockWait(roster.items[ProfileLocks.wait + shared]?.v)
        // One this device began to let somebody else in is like another device's.
        let mine = state.unlockWaits?[shared].flatMap { $0.person == person && $0.id == held?.id && ($0.isNew == true || !home.unproven.contains(person)) ? $0 : nil }
        if let late = mine?.late, held?.state == .running { held?.at += late }
        if var held, let mine {
            if held.opens(mine.id, at: now) {
                guard isMeant(mine, held.opens) else { return drop(\.unlockWaits, shared) }
                // One that only waits for a grown-up's yes opens as it is. Another grown-up's needs a PIN now. Until that is set the wait isn't used up, is still told, and can be stopped.
                if !home.checksPin(of: person), !home.unproven.contains(person), home.profiles.contains(where: { $0.id == person && !home.countsAsChild($0) }) { return .open }
                held.state = .done
                put(held.value, ProfileLocks.wait, shared)
                save()
                guard await looksAgain() else { return .offline }
                guard let sent = UnlockWait(roster.items[ProfileLocks.wait + shared]?.v), sent.id == mine.id else { return .over }
                held = sent
            }
            // A stop that came in at the same moment counts.
            if held.state == .done {
                let isMeant = isMeant(mine, held.opens)
                if isMeant, !home.unproven.contains(person), !isHere() { return .open }
                if isMeant { home.prove((home.unproven.contains(person) ? [person] : []) + (mine.also ?? [:]).filter { target($0.key) == $0.value }.map(\.key)) }
                _ = drop(\.unlockWaits, shared)
                return isMeant ? .open : .over
            }
        }
        if let held, !UnlockWait.mayStart(after: held, at: now) {
            return held.state == .stopped ? .stopped(until: ends(held)) : .runs(until: ends(held), from: mine != nil ? nil : held.from ?? "Another device")
        }
        guard starts, !needsNewSignIn(for: person) || newSignIn == person else { return .over }
        guard let opens = target(person) else { return .offline }
        newSignIn = nil
        // All that were named open together, but none that is in a wait already, or in one that was stopped less than a day ago.
        let isNew = needsNewSignIn(for: person), others = home.unproven.contains(person) ? home.unproven.filter { $0 != person && named?.contains($0) != false && !hasWait($0, at: now) }.compactMap { id in target(id).map { (id, $0) } } : []
        let wait = UnlockWait(from: home.deviceName, at: now, opens: opens, also: others.map(\.1))
        put(wait.value, ProfileLocks.wait, shared)
        // What they were in before is over: from now on this is the one they are in.
        for one in others.map(\.0) {
            state.unlockWaits = state.unlockWaits?.filter { $0.value.person != one }.mapValues { var held = $0; held.also?[one] = nil; return held }
        }
        state.unlockWaits = (state.unlockWaits ?? [:]).merging([shared: Sought(id: wait.id, person: person, opens: opens, also: others.isEmpty ? nil : Dictionary(uniqueKeysWithValues: others), isNew: isNew ? true : nil)]) { $1 }
        save()
        return await looksAgain() ? .runs(until: ends(wait), from: nil) : .offline
    }
    /// How many of `named`, those the page speaks of, open together with `person`: in the wait that runs, or in a new one (BUG 941).
    func openTogether(with person: String, named: [String]) -> Int {
        if let held = oldest(where: { ($0.person == person || $0.also?[person] != nil) && isOn($0, for: person, at: github.clock.now ?? 0) }) {
            return 1 + Set([held.person] + (held.also ?? [:]).keys).filter { $0 != person && named.contains($0) && home.unproven.contains($0) }.count
        }
        guard home.unproven.contains(person) else { return 1 }
        return 1 + home.unproven.filter { $0 != person && named.contains($0) && !hasWait($0, at: github.clock.now ?? 0) }.count
    }
    /// The one of this device's waits that began first.
    private func oldest(where fits: (Sought) -> Bool) -> Sought? {
        (state.unlockWaits ?? [:]).filter { fits($0.value) }.min { (began($0.key), $0.key) < (began($1.key), $1.key) }?.value
    }
    private func began(_ shared: String) -> Double { UnlockWait(roster.items[ProfileLocks.wait + shared]?.v)?.at ?? .infinity }
    /// Whether this wait still lets `person` in, or was stopped and nothing can begin for it yet.
    private func isOn(_ mine: Sought, for person: String, at now: Double) -> Bool {
        guard let shared = state.unlockWaits?.first(where: { $0.value.id == mine.id })?.key, let held = UnlockWait(roster.items[ProfileLocks.wait + shared]?.v), held.id == mine.id else { return false }
        return switch held.state {
        case .running: target(person) == (mine.person == person ? mine.opens : mine.also?[person])
        case .stopped: !UnlockWait.mayStart(after: held, at: now)
        case .done: false
        }
    }
    /// Another one's wait doesn't take `person` along: it is in one already, or a grown-up stopped its own less than a day after that began.
    private func hasWait(_ person: String, at now: Double) -> Bool {
        if let shared = state.map[person], let held = UnlockWait(roster.items[ProfileLocks.wait + shared]?.v), held.state == .stopped, !UnlockWait.mayStart(after: held, at: now) { return true }
        return state.unlockWaits?.values.contains { ($0.person == person || $0.also?[person] != nil) && isOn($0, for: person, at: now) } == true
    }
    /// It was let in and has its PIN: a wait for it is used up, and what is its own can come now.
    func wasUnlocked(_ id: String) {
        endWaits(id)
        save()
        plan(after: 0.5)
    }
    private func endWaits(_ id: String) {
        for (shared, mine) in state.unlockWaits ?? [:] where mine.person == id || shared == state.map[id] {
            if var wait = UnlockWait(roster.items[ProfileLocks.wait + shared]?.v), wait.id == mine.id, wait.state == .running {
                wait.state = .done
                put(wait.value, ProfileLocks.wait, shared)
            }
            state.unlockWaits?[shared] = nil
        }
    }
}

// MARK: - Whose Subling sign-in it is

/// Which account signed in to Pier a Subling sign-in was used with. After somebody else signs in, it is never given to theirs,
/// nor taken from it. Subling's own token isn't kept in here, only what tells it apart.
@MainActor
struct SublingOwners {
    static let key = "harbor.subling.owners"
    var defaults = UserDefaults.standard
    /// Who is signed in to Pier now.
    var pier: @MainActor () -> String? = { CloudSync.shared.account?.login }

    private static func name(_ token: String) -> String { SHA256.hash(data: Data(token.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined() }
    private static func isSame(_ a: String, _ b: String) -> Bool { a.lowercased() == b.lowercased() }
    private var held: [String: String] { defaults.dictionary(forKey: Self.key) as? [String: String] ?? [:] }

    /// Another person's than who is signed in now. `login`: the GitHub account Subling itself uses.
    func isAnothers(_ token: String, login: String) -> Bool {
        guard let owner = held[Self.name(token)], let pier = pier() else { return false }
        return !Self.isSame(owner, pier) && !Self.isSame(login, pier)
    }
    func note(_ token: String) {
        let name = Self.name(token)
        guard let pier = pier(), held[name].map({ Self.isSame($0, pier) }) != true else { return }
        defaults.set(held.merging([name: pier]) { $1 }, forKey: Self.key)
    }
}
