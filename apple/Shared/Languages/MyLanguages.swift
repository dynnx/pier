import Foundation

/// "Languages I understand" and the lists for sound and subtitles that go by it until somebody sets them by hand, as in
/// `my-languages/setting.ts`. Codes, best first.
enum MyLanguages {
    /// Sound: their languages, and Japanese after them, for anime.
    static func audio(for mine: [String]) -> [String] {
        mine.isEmpty || mine.contains { LanguageBook.isSame($0, "ja") } ? mine : mine + ["ja"]
    }

    /// What a title is played in, best first. The Japanese behind their languages is there for anime: where something was made in another
    /// language, a Japanese dub never takes the place of the sound it came with.
    static func heard(_ audio: [String], _ mine: [String], original: String?) -> [String] {
        guard let original, !LanguageBook.isSame(original, "ja"), !mine.contains(where: { LanguageBook.isSame($0, "ja") }), same(audio, self.audio(for: mine)) else { return audio }
        return mine
    }

    static func same(_ a: [String], _ b: [String]) -> Bool { a.map(LanguageBook.code) == b.map(LanguageBook.code) }
    /// Whether the sound goes by the languages somebody understands, or by a list of its own.
    static func audioFollows(_ audio: [String], _ mine: [String]) -> Bool { audio.isEmpty || same(audio, mine) || same(audio, self.audio(for: mine)) }
    /// The languages to hear, best first: the list for sound where somebody has set one by hand, and theirs after it. English and
    /// Japanese is how the computers come, so nobody chose that.
    static func sound(_ audio: [String], _ mine: [String]) -> [String] {
        if mine.isEmpty || audioFollows(audio, mine) || same(audio, ["en", "ja"]) { return mine }
        return audio + mine.filter { one in !audio.contains { LanguageBook.isSame($0, one) } }
    }
    static func subtitlesFollow(_ subtitles: [String], _ mine: [String]) -> Bool { !subtitles.isEmpty && same(subtitles, mine) }

    /// A list as the computers keep it, by English names, and back. A name this version doesn't know stays as it is, so it
    /// isn't lost for the device it came from.
    static func names(_ codes: [String]) -> [String] { codes.map(LanguageBook.englishName) }
    static func codes(_ names: [String]) -> [String] {
        var seen = Set<String>()
        return names.map { LanguageBook.isKnown($0) ? LanguageBook.code($0) : $0 }.filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    /// Two or three small letters, as every version takes them in `pref|audioLanguages`. A region goes, or the older ones
    /// would refuse the whole list.
    static func short(_ codes: [String]) -> [String] {
        var seen = Set<String>()
        return codes.map(LanguageBook.base).filter { (2...3).contains($0.count) && seen.insert($0).inserted }
    }
    /// What came in that way, with the regions this device knew: the same short list is no change.
    static func long(_ short: [String], had: [String]) -> [String] {
        if self.short(had) == short { return had }
        return short.map { code in had.first { LanguageBook.base($0) == code } ?? code }
    }

    static func summary(_ codes: [String]) -> String {
        switch codes.count {
        case 0: "Any"
        case 1, 2: codes.map { LanguageBook.name($0) }.joined(separator: ", ")
        default: "\(LanguageBook.name(codes[0])) +\(codes.count - 1)"
        }
    }
}
