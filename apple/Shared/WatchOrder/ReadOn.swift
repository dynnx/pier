import Foundation

/// Where the manga goes on after a season's last episode, or nothing where that isn't known for sure. The rules are the computer's
/// (`app/src/lib/manga/read-on.ts`): MangaUpdates is written by hand, so anything unclear names no chapter.
enum ReadOn {
    /// What MangaUpdates says of a manga's anime.
    struct Info: Codable, Hashable {
        var animeStart: String?
        var animeEnd: String?
        var latest: Int?
        var isComplete = false
    }

    /// "Vol 7, Chap 60 (S1) / Vol 9, Chap 80 (S2)" by season, 0 for one without a number.
    private static func bySeason(_ line: String?) -> [Int: (chapter: Int, isMiddle: Bool)]? {
        var out: [Int: (chapter: Int, isMiddle: Bool)] = [:]
        for piece in (line ?? "").components(separatedBy: " / ") {
            guard let found = piece.trimmingCharacters(in: .whitespacesAndNewlines)
                .wholeMatch(of: #/(?:Vol\.? ([0-9]+),? )?Chap(?:\.|ter)? ([0-9]+)( Page [0-9]+)?(?: \((?:S|Season )([0-9]+)\))?/#.ignoresCase()),
                let chapter = Int(found.2), chapter < 100_000 else { return nil }
            let season = found.4.flatMap { Int($0) } ?? 0, volume = found.1.flatMap { Int($0) } ?? 1
            guard season < 1000, volume < 10_000 else { return nil }
            // So few for so many volumes: they begin again at 1 in each.
            if out[season] != nil || (volume > 1 && chapter < volume * 2) { return nil }
            out[season] = (chapter, found.3 != nil)
        }
        return out.isEmpty || (out[0] != nil && out.count > 1) ? nil : out
    }

    static func chapter(_ info: Info, after season: Int, isOnly: Bool) -> Int? {
        guard let ends = bySeason(info.animeEnd), let end = ends[season] ?? (isOnly && season == 1 ? ends[0] : nil) else { return nil }
        for (other, told) in ends where other > 0 && other != season && (other < season) != (told.chapter < end.chapter) { return nil }
        let starts = bySeason(info.animeStart)
        if starts?[season]?.chapter ?? 0 > end.chapter { return nil }
        let after = end.isMiddle ? end.chapter : end.chapter + 1
        // The next season starts there too, or somebody is wrong.
        let start = starts?[season + 1]?.chapter
        if let start, start != after, start != end.chapter { return nil }
        let next = start ?? after
        // An anime that told the whole manga leaves nothing to read on.
        return next <= info.latest ?? (info.isComplete ? 0 : next) ? next : nil
    }

    // MARK: Season

    private static let roman = ["II", "III", "IV", "V", "VI"]
    private static func isPart(_ name: String) -> Bool { name.contains(#/\b(?:part|cour|half|zenpen|kouhen|zenhan|kouhan)\b/#.ignoresCase()) }
    private static func isArc(_ name: String) -> Bool { name.contains(#/\barc\b|\bhen$/#.ignoresCase()) }

    /// The number in a name: 1 for none, nil where it can't be told.
    private static func named(_ name: String) -> Int? {
        if let said = name.firstMatch(of: #/\bseason ([0-9]{1,2})\b|\b([0-9]{1,2})(?:st|nd|rd|th) season\b/#.ignoresCase()) { return (said.1 ?? said.2).flatMap { Int($0) } }
        if name.contains(#/\bfinal\b|\bseason\b/#.ignoresCase()) { return nil }
        guard let last = name.trimmingCharacters(in: .whitespaces).firstMatch(of: #/ (?:([0-9])|(II|III|IV|V|VI))$/#) else { return 1 }
        if let digit = last.1 { return Int(digit).flatMap { $0 > 0 ? $0 : nil } }
        return last.2.flatMap { roman.firstIndex(of: String($0)) }.map { $0 + 2 }
    }

    /// Which season a part is, where its name says so without a doubt. `steps` are the parts in the order they came out.
    static func season(of step: WatchStep, in steps: [WatchStep]) -> Int? {
        guard step.kind == .season, !isArc(step.name), !isPart(step.name), let season = named(step.name) else { return nil }
        // Without a number it is the first one.
        if season == 1, steps.first(where: { $0.kind == .season })?.id != step.id { return nil }
        for other in steps where other.id != step.id && other.kind != .film {
            // "Season 2 Part 2" is the rest of season 2; a part that names no season may be of any.
            if isPart(other.name) {
                if (other.name.contains(#/\bseason\b/#.ignoresCase()) ? named(other.name) : season) == season { return nil }
            } else if season > 1, !isArc(other.name), named(other.name) == season { return nil }
        }
        return season
    }

    // MARK: MangaUpdates

    private static func plain(_ name: String) -> String {
        name.precomposedStringWithCompatibilityMapping.lowercased().replacing(#/[^\p{L}\p{N}]+/#, with: " ").trimmingCharacters(in: .whitespaces)
    }

    /// The one series with exactly this name; two of them, or none, is nothing.
    static func match(_ search: Data, title: String) -> Int? {
        let name = plain(title), json = (try? JSONSerialization.jsonObject(with: search)) as? [String: Any]
        guard !name.isEmpty else { return nil }
        let ids = (json?["results"] as? [[String: Any]] ?? []).compactMap { hit -> Int? in
            let record = hit["record"] as? [String: Any] ?? [:]
            guard !(record["type"] as? String ?? "").localizedCaseInsensitiveContains("novel"),
                  ([hit["hit_title"] as? String, record["title"] as? String] + (record["associated"] as? [[String: Any]] ?? []).map { $0["title"] as? String }).contains(where: { $0.map(plain) == name }) else { return nil }
            return record["series_id"] as? Int
        }
        return Set(ids).count == 1 ? ids[0] : nil
    }

    static func info(_ series: Data, title: String) -> Info? {
        guard let json = (try? JSONSerialization.jsonObject(with: series)) as? [String: Any], !(json["type"] as? String ?? "").localizedCaseInsensitiveContains("novel") else { return nil }
        let names = [json["title"] as? String] + (json["associated"] as? [[String: Any]] ?? []).map { $0["title"] as? String }
        guard names.contains(where: { $0.map(plain) == plain(title) }) else { return nil }
        let anime = json["anime"] as? [String: Any]
        return Info(animeStart: anime?["start"] as? String, animeEnd: anime?["end"] as? String, latest: json["latest_chapter"] as? Int, isComplete: json["completed"] as? Bool == true)
    }

    @MainActor private static var kept: [String: Info?] = [:]

    @MainActor private static func ask(_ title: String) async -> Info? {
        if let known = kept[title] { return known }
        var search = URLRequest(url: URL(string: "https://api.mangaupdates.com/v1/series/search")!, timeoutInterval: 8)
        search.httpMethod = "POST"
        search.setValue("application/json", forHTTPHeaderField: "Content-Type")
        search.httpBody = try? JSONSerialization.data(withJSONObject: ["search": title, "perpage": 6] as [String: Any])
        guard let (found, answer) = try? await URLSession.shared.data(for: search), (answer as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        guard let id = match(found, title: title) else { kept[title] = .some(nil); return nil }
        guard let (series, second) = try? await URLSession.shared.data(from: URL(string: "https://api.mangaupdates.com/v1/series/\(id)")!), (second as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        let info = info(series, title: title)
        kept[title] = .some(info)
        return info
    }

    /// The chapter after the part that is open, once every episode of it was watched and it is over.
    @MainActor static func chapter(after order: AnimeOrder, seen: Int, manga title: String) async -> Int? {
        let steps = order.steps
        guard order.isSure, let here = steps.first(where: \.isHere), here.isOver, let episodes = here.episodes, episodes > 0, seen >= episodes,
              let season = season(of: here, in: steps), let info = await ask(title) else { return nil }
        return chapter(info, after: season, isOnly: steps.filter { $0.kind == .season }.count == 1)
    }
}
