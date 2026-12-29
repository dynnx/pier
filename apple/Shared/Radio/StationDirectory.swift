import Foundation

/// The open station directory at radio-browser.info: free, no key, public domain. Its rules, all kept here: ask for the list of servers and take any
/// of them, go on to the next when one fails, say which app is asking, and count a play only when a person presses Play.
actor StationDirectory {
    static let shared = StationDirectory()
    static let page = 60
    private static let root = "https://all.api.radio-browser.info", serversFor = 86_400.0, answerFor = 600.0, answersKept = 60
    private static let timeout = 6.0, timeoutInAll = 11.0, tries = 3
    private static let savedKey = "radio.servers"

    struct Search: Hashable, Sendable {
        var name = "", country = "", language = "", kind = ""
        var isEmpty: Bool { self == Search() }
    }
    struct Page: Sendable { var stations: [Station], more: Bool }
    struct Choice: Identifiable, Hashable, Sendable {
        /// What the directory wants back.
        var id: String
        var title: String
        var count: Int
    }
    struct Down: LocalizedError { var errorDescription: String? { "The list of stations isn't answering. Try again in a moment." } }

    typealias Ask = @Sendable (URL, Double) async throws -> Data
    private let ask: Ask, defaults: UserDefaults, now: @Sendable () -> Date
    private var servers: [String]?
    private var asking: Task<[String], Error>?
    private var answers: [String: (until: Date, task: Task<LinkValue, Error>)] = [:]

    init(defaults: UserDefaults = .standard, now: @escaping @Sendable () -> Date = { Date() }, ask: @escaping Ask = StationDirectory.web) {
        self.ask = ask; self.defaults = defaults; self.now = now
    }

    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.httpAdditionalHeaders = ["User-Agent": "Pier"]
        c.httpCookieStorage = nil
        return URLSession(configuration: c)
    }()
    static let web: Ask = { url, timeout in
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.setValue("Pier", forHTTPHeaderField: "User-Agent")
        let (data, answer) = try await session.data(for: request)
        guard (answer as? HTTPURLResponse)?.statusCode == 200, data.count <= 8 << 20 else { throw Down() }
        return data
    }

    // MARK: Servers

    private static func isServer(_ name: String) -> Bool { name.wholeMatch(of: #/[a-z0-9-]+\.api\.radio-browser\.info/#) != nil }

    private func findServers() async throws -> [String] {
        if servers == nil, let saved = defaults.dictionary(forKey: Self.savedKey), let at = saved["at"] as? Double, (0..<Self.serversFor).contains(now().timeIntervalSince1970 - at) {
            let list = (saved["list"] as? [String] ?? []).filter(Self.isServer)
            if !list.isEmpty { servers = list }
        }
        if let servers { return servers }
        if let asking { return try await asking.value }
        let task = Task { [ask] in
            let rows = LinkValue(data: try await ask(URL(string: Self.root + "/json/servers")!, Self.timeout))?.array ?? []
            let list = Set(rows.compactMap { $0["name"]?.string }.filter(Self.isServer)).shuffled()
            guard !list.isEmpty else { throw Down() }
            return list
        }
        asking = task
        defer { asking = nil }
        let list = try await task.value
        servers = list
        defaults.set(["at": now().timeIntervalSince1970, "list": list] as [String: Any], forKey: Self.savedKey)
        return list
    }

    /// The first server that answers. One that failed goes to the end for the rest of the visit.
    private func fromAnyServer(_ path: String) async throws -> LinkValue {
        let until = now().addingTimeInterval(Self.timeoutInAll), list = try await findServers()
        var failure: Error = Down(), hasFailed = false
        for name in list.prefix(Self.tries) {
            let left = until.timeIntervalSince(now())
            if hasFailed, left < 1 { break }
            do {
                guard let url = URL(string: "https://\(name)\(path)"), let value = LinkValue(data: try await ask(url, min(Self.timeout, max(left, 1)))) else { throw Down() }
                return value
            } catch {
                failure = error; hasFailed = true
                servers = (servers ?? list).filter { $0 != name } + [name]
            }
        }
        // They may all have moved: ask for the list again next time.
        servers = nil
        defaults.removeObject(forKey: Self.savedKey)
        throw failure
    }

    private func get(_ path: String) async throws -> LinkValue {
        if let held = answers[path], held.until > now() { return try await held.task.value }
        // Not stopped with whoever asked first: another page may wait for the same answer.
        let task = Task { try await fromAnyServer(path) }
        answers[path] = (now().addingTimeInterval(Self.answerFor), task)
        if answers.count > Self.answersKept, let oldest = answers.min(by: { $0.value.until < $1.value.until })?.key { answers[oldest] = nil }
        do { return try await task.value } catch {
            if answers[path]?.task == task { answers[path] = nil }
            throw error
        }
    }

    // MARK: Questions

    private static func stations(_ rows: [LinkValue]) -> [Station] {
        var seen = Set<String>()
        return rows.compactMap(Station.init(directory:)).filter { !$0.isAdult && seen.insert($0.id).inserted }
    }

    static func path(_ search: Search, page: Int) -> String {
        var query = [("hidebroken", "true"), ("order", "clickcount"), ("reverse", "true"), ("limit", String(Self.page)), ("offset", String(page * Self.page))]
        let name = String(search.name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(100))
        if !name.isEmpty { query.append(("name", name)) }
        if !search.country.isEmpty { query.append(("countrycode", search.country)) }
        if !search.language.isEmpty { query += [("language", search.language), ("languageExact", "true")] }
        if let kind = Station.kinds.first(where: { $0.id == search.kind }) { query.append(("tag", kind.find)) }
        let plain = CharacterSet.alphanumerics.intersection(.init(charactersIn: "\u{0}"..."\u{7f}")).union(.init(charactersIn: "-._~"))
        return "/json/stations/search?" + query.map { "\($0)=\($1.addingPercentEncoding(withAllowedCharacters: plain) ?? "")" }.joined(separator: "&")
    }

    /// The most played stations that fit, one page at a time.
    func search(_ search: Search, page: Int = 0) async throws -> Page {
        let rows = try await get(Self.path(search, page: page)).array ?? []
        return Page(stations: Self.stations(rows).filter(\.isPlayable), more: rows.count >= Self.page)
    }

    /// What the directory knows now of these stations. One that is missing is no longer in it.
    func stations(_ ids: [String]) async throws -> [Station] {
        let known = Set(ids.filter(Station.isID).map { $0.lowercased() }).sorted()
        var found: [Station] = []
        for at in stride(from: 0, to: known.count, by: 50) {
            found += Self.stations(try await get("/json/stations/byuuid?uuids=" + known[at..<min(at + 50, known.count)].joined(separator: ",")).array ?? [])
        }
        return found
    }

    private static let list = "?order=stationcount&reverse=true&hidebroken=true&limit=300"

    func countries(_ locale: Locale = .current) async throws -> [Choice] {
        var counts: [String: Int] = [:], order: [String] = []
        for row in try await get("/json/countries" + Self.list).array ?? [] {
            guard let id = row["iso_3166_1"]?.string, Station.isCountry(id) else { continue }
            let key = id.uppercased()
            if counts[key] == nil { order.append(key) }
            counts[key, default: 0] += Int(row["stationcount"]?.number ?? 0)
        }
        return order.map { Choice(id: $0, title: locale.localizedString(forRegionCode: $0) ?? $0, count: counts[$0] ?? 0) }
    }

    func languages(_ locale: Locale = .current) async throws -> [Choice] {
        var seen = Set<String>()
        return (try await get("/json/languages" + Self.list).array ?? []).compactMap { row in
            // People type languages by hand: only what is a real one, once.
            guard let id = row["name"]?.string?.trimmingCharacters(in: .whitespaces), !id.isEmpty, let iso = row["iso_639"]?.string?.lowercased(),
                  iso.wholeMatch(of: #/[a-z]{2,3}/#) != nil, seen.insert(iso).inserted else { return nil }
            let title = locale.localizedString(forLanguageCode: iso) ?? id
            return Choice(id: id, title: title.prefix(1).uppercased() + title.dropFirst(), count: Int(row["stationcount"]?.number ?? 0))
        }
    }

    /// Tells the directory that somebody listens, which is how it knows what is popular.
    func countPlay(_ id: String) async { if Station.isID(id) { _ = try? await fromAnyServer("/json/url/\(id)") } }
}
