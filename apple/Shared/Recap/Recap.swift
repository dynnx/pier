import Foundation
import NaturalLanguage

/// "Catch me up": what somebody has seen of a show, told by the texts of the episodes they watched and of no other, as in
/// `recap/build.ts`. Nothing is made up, and nothing after the last episode seen is ever told.
struct Recap: Equatable, Sendable {
    struct Episode: Sendable {
        /// The show, or one entry of an anime.
        var entry = ""
        var season: Int, episode: Int
        /// As the show's page and its Resume button number it, when that is another number.
        var labelSeason: Int?, labelEpisode: Int?
        var absolute: Int?
        var name: String?, overview: String?, still: String?
        var isWatched: Bool
        /// The one the person goes on with.
        var isGoing = false
    }
    struct Place: Equatable, Sendable {
        var season: Int, episode: Int
        var absolute: Int?
        var label: String { "S\(season) E\(episode)" + (absolute.map { " (\($0))" } ?? "") }
    }
    struct Part: Equatable, Sendable, Identifiable {
        var place: Place, title: String?, still: String?, text: String
        var id: String { place.label }
    }
    /// The last episode seen.
    var upTo: Place
    var parts: [Part]

    /// Away for this long, a show's page offers to tell what happened, and the player asks when the show goes on.
    static let pageBreak: TimeInterval = 21 * 86_400, playerBreak: TimeInterval = 30 * 86_400
    static func isLongBreak(since last: Date?, _ length: TimeInterval, now: Date = Date()) -> Bool { last.map { now.timeIntervalSince($0) >= length } ?? false }

    /// "3 weeks ago", "4 months ago", "last year".
    static func ago(_ last: Date, now: Date = Date(), locale: Locale = .current) -> String {
        let days = Double(max(0, Int((now.timeIntervalSince(last) / 86_400).rounded())))
        var parts = DateComponents()
        if days < 14 { parts.day = -Int(days) } else if days < 60 { parts.weekOfMonth = -Int(days / 7) }
        else if days < 350 { parts.month = -Int((days / 30.5).rounded()) } else { parts.year = -max(1, Int(days / 365)) }
        let words = RelativeDateTimeFormatter()
        words.locale = locale
        words.dateTimeStyle = .named
        return words.localizedString(from: parts)
    }

    /// `going`: the episode the person goes on with; whoever starts again in season 1 hears nothing of season 3. `isStrict` (the player): nothing
    /// at all when that one isn't in the list, and it is never told even when it was seen before. The page tells it once it is finished.
    static func build(_ list: [Episode], going: ((Episode) -> Bool)? = nil, isStrict: Bool = false, showTexts: [String?] = [], showArt: [String?] = []) -> Recap? {
        // Specials stand outside the story: they have no place to stop at.
        let rows = list.filter { $0.season >= 1 && $0.labelSeason != 0 }
        var end = rows.count
        if let going {
            let at = rows.firstIndex(where: going)
            if at == nil, isStrict { return nil }
            if let at, isStrict || !rows[at].isWatched { end = at }
        }
        guard let stop = lastSeen(rows, end, isSure: isStrict && end < rows.count && end > 0 && rows[end - 1].isWatched), stop < rows.count - 1 else { return nil }
        func isTold(_ index: Int) -> Bool { index <= stop && rows[index].isWatched }

        // What also belongs to an episode that isn't told, to the whole show, or to several episodes at once says more than this person has seen.
        var shared = Set(showTexts.map(key)), names = Set<String>(), pictures = Set(showArt.map(pictureKey)), once = Set<String>()
        for (index, row) in rows.enumerated() {
            let text = key(row.overview)
            if !isTold(index) || !once.insert(text).inserted { shared.insert(text) }
            once.insert(text)
            guard !isTold(index) else { continue }
            names.insert(key(row.name))
            pictures.insert(pictureKey(row.still))
        }
        let whole: [(season: String, part: Part)] = rows.indices.compactMap { index in
            let row = rows[index]
            guard isTold(index), let text = row.overview?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty, !isPlaceholder(text), !shared.contains(key(text)) else { return nil }
            let title = row.name?.trimmingCharacters(in: .whitespacesAndNewlines)
            return ("\(row.entry):\(row.labelSeason ?? row.season)",
                    Part(place: place(row), title: title.flatMap { $0.isEmpty || isPlaceholder($0) || isGenericName($0) || names.contains(key($0)) ? nil : $0 },
                         still: row.still.flatMap { $0.isEmpty || pictures.contains(pictureKey($0)) ? nil : $0 }, text: text))
        }
        guard let last = whole.indices.last else { return nil }
        // The last few, and how the two seasons before ended.
        var picked = Set(max(0, whole.count - 4)..<whole.count), earlier = 0
        for index in stride(from: last - 1, through: 0, by: -1) where earlier < 2 && whole[index].season != whole[index + 1].season {
            picked.insert(index)
            earlier += 1
        }
        return Recap(upTo: place(rows[stop]), parts: picked.sorted().map { index in
            var part = whole[index].part
            part.text = sentences(part.text).prefix(index == last ? 4 : 2).joined(separator: " ")
            return part
        })
    }

    private static func place(_ row: Episode) -> Place {
        let episode = row.labelEpisode ?? row.episode
        return Place(season: row.labelSeason ?? row.season, episode: episode, absolute: row.absolute.flatMap { $0 > 0 && $0 != episode ? $0 : nil })
    }

    /// One single episode far ahead of the others is a slip of the finger, not the place in the story, unless that is just where the person goes on.
    private static func lastSeen(_ rows: [Episode], _ end: Int, isSure: Bool) -> Int? {
        guard let stop = rows[..<end].lastIndex(where: \.isWatched) else { return nil }
        guard !isSure, let before = rows[..<stop].lastIndex(where: \.isWatched), stop - before > 6 else { return stop }
        return before
    }

    private static func key(_ text: String?) -> String { (text ?? "").split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased() }
    /// The same picture in another size is the same picture.
    private static func pictureKey(_ url: String?) -> String {
        guard let url, !url.isEmpty else { return "" }
        let path = String(url.prefix { $0 != "?" && $0 != "#" })
        return path.contains("/t/p/") ? path.lastIndex(of: "/").map { String(path[$0...]) } ?? path : path
    }
    static func isPlaceholder(_ text: String) -> Bool {
        text.range(of: #"^(?:tba|tbd|tbc|n/?a|unknown|to be announced|to be determined)\b"#, options: [.regularExpression, .caseInsensitive]) != nil
    }
    /// "Episode 4", "Folge 4", "第4話": no name.
    static func isGenericName(_ text: String) -> Bool {
        text.range(of: "^(?:(?:\(episodeWords)|第)\\.?\\s*)?#?\\d+\\s*(?:話|话|集|화)?$", options: [.regularExpression, .caseInsensitive]) != nil
    }
    private static let episodeWords = "episode|ep|الحلقة|الحلقه|حلقة|حلقه|قسمت|اپیزود|قسط|серия|эпизод|серія|епізод|епизод|епизода|серыя|эпізод|επεισόδιο|एपिसोड|भाग|ตอน|פרק|에피소드|episodio|capítulo|capitulo|cap|épisode|folge|puntata|bölüm|bolum|odcinek|aflevering|avsnitt|tập"

    static func sentences(_ text: String) -> [String] {
        let flat = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let words = NLTokenizer(unit: .sentence)
        words.string = flat
        let found = words.tokens(for: flat.startIndex..<flat.endIndex).map { flat[$0].trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        return found.isEmpty && !flat.isEmpty ? [flat] : found
    }
}

/// A recap that is worth offering, and when its show was last watched.
struct RecapOffer: Equatable, Sendable {
    var recap: Recap, last: Date
    /// "Up to S1 E6 · 3 weeks ago".
    var note: String { "Up to \(recap.upTo.label) · \(Recap.ago(last))" }

    /// Off the main thread: a long-running show has thousands of episodes.
    static func make(_ rows: [Recap.Episode], last: Date?, away: TimeInterval, going: Int? = nil, isStrict: Bool = false,
                     showTexts: [String?] = [], showArt: [String?] = []) async -> RecapOffer? {
        guard let last, Recap.isLongBreak(since: last, away) else { return nil }
        return await Task.detached(priority: .utility) { () -> Recap? in
            var rows = rows
            var hasGoing = false
            if let going, rows.indices.contains(going) { (rows[going].isGoing, hasGoing) = (true, true) }
            if isStrict, !hasGoing { return nil }
            return Recap.build(rows, going: hasGoing ? { $0.isGoing } : nil, isStrict: isStrict, showTexts: showTexts, showArt: showArt)
        }.value.map { RecapOffer(recap: $0, last: last) }
    }
}
