import Foundation

/// The language a title was made in: a release that says nothing about its language is spoken like that. TMDB knows it, and
/// Wikidata where there is no key (`providers/original-language.ts`). Asked once while the app runs.
enum OriginalLanguage {
    #if DEBUG
    /// For tests: answers in the web's place.
    nonisolated(unsafe) static var pretend: ((URL) -> Any?)?
    #endif
    private static let lock = NSLock()
    nonisolated(unsafe) private static var known: [String: String] = [:]
    /// Nobody said so just now: every episode would wait for the same answer.
    nonisolated(unsafe) private static var missed: [String: Date] = [:]

    /// As far as it was found out already.
    static func found(_ id: String) -> String? { lock.withLock { known[id] } }

    /// `id`: what the title is called here ("tt123", "tmdb:55"). nil when nobody says so, and then it is asked again after ten minutes.
    static func find(_ id: String, imdb: String?, isSeries: Bool, tmdbKey: String) async -> String? {
        if let kept = found(id) { return kept }
        if lock.withLock({ missed[id].map { Date().timeIntervalSince($0) < 600 } ?? false }) { return nil }
        let imdb = imdb ?? (id.hasPrefix("tt") ? String(id.prefix { $0 != ":" }) : nil)
        var code: String?
        if !tmdbKey.isEmpty { code = await fromTMDB(id, imdb, isSeries, tmdbKey) }
        if code == nil, let imdb, imdb.range(of: #"^tt\d+$"#, options: .regularExpression) != nil { code = await fromWikidata(imdb) }
        guard let code = code.map(LanguageBook.code), LanguageBook.isKnown(code) else {
            if !Task.isCancelled { lock.withLock { if missed.count > 500 { missed = [:] }; missed[id] = Date() } }
            return nil
        }
        lock.withLock {
            if known.count > 500 { known = [:] }
            known[id] = code
        }
        return code
    }

    private static func fromTMDB(_ id: String, _ imdb: String?, _ isSeries: Bool, _ key: String) async -> String? {
        let base = "https://api.themoviedb.org/3"
        if id.hasPrefix("tmdb:") {
            let parts = id.split(separator: ":").map(String.init)
            guard let number = parts.dropFirst().first(where: { Int($0) != nil }) else { return nil }
            let isShow = parts[1] == "tv" || parts[1] == "series" || (parts[1] == number && isSeries)
            return said((await json("\(base)/\(isShow ? "tv" : "movie")/\(number)", key: key) as? [String: Any])?["original_language"])
        }
        guard let imdb, let found = await json("\(base)/find/\(imdb)?external_source=imdb_id", key: key) as? [String: Any] else { return nil }
        let lists = isSeries ? ["tv_results", "movie_results"] : ["movie_results", "tv_results"]
        return lists.compactMap { said((found[$0] as? [[String: Any]])?.first?["original_language"]) }.first
    }

    /// Several original languages have no single answer.
    private static func fromWikidata(_ imdb: String) async -> String? {
        let query = "SELECT ?iso1 ?iso3 WHERE { ?title wdt:P345 \"\(imdb)\" . ?title wdt:P364 ?lang . OPTIONAL { ?lang wdt:P218 ?iso1 . } OPTIONAL { ?lang wdt:P220 ?iso3 . } } LIMIT 10"
        var address = URLComponents(string: "https://query.wikidata.org/sparql")!
        address.queryItems = [URLQueryItem(name: "query", value: query), URLQueryItem(name: "format", value: "json")]
        guard let url = address.url?.absoluteString, let answer = await json(url) as? [String: Any],
              let rows = (answer["results"] as? [String: Any])?["bindings"] as? [[String: Any]] else { return nil }
        let codes = Set(rows.compactMap { row in
            ["iso1", "iso3"].compactMap { said((row[$0] as? [String: Any])?["value"]) }.first.map(LanguageBook.code)
        }.filter(LanguageBook.isKnown))
        return codes.count == 1 ? codes.first : nil
    }

    private static func said(_ value: Any?) -> String? { (value as? String).flatMap { $0.isEmpty ? nil : $0 } }

    private static func json(_ address: String, key: String? = nil) async -> Any? {
        guard var parts = URLComponents(string: address) else { return nil }
        if let key, key.count <= 40 { parts.queryItems = (parts.queryItems ?? []) + [URLQueryItem(name: "api_key", value: key)] }
        guard let url = parts.url else { return nil }
        #if DEBUG
        if let pretend { return pretend(url) }
        #endif
        var request = URLRequest(url: url, timeoutInterval: 4)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("Pier", forHTTPHeaderField: "User-Agent")
        if let key, key.count > 40 { request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization") }
        guard let (data, response) = try? await URLSession.shared.data(for: request), (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONSerialization.jsonObject(with: data)
    }
}
