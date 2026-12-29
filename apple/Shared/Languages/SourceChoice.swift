import Foundation

/// What is picked over a list of sources: torrents or online streams, and one language. Only for this list, never saved.
struct SourceChoice: Equatable, Sendable {
    var kind = SourceKind.all
    /// A code; nil is any.
    var language: String?

    var isSet: Bool { kind != .all || language != nil }

    func holds(_ origin: SourceOrigin, _ voice: SourceVoice, _ wish: LanguageWish, torrentsOff: Bool = false) -> Bool {
        guard kind.holds(origin, torrentsOff: torrentsOff) else { return false }
        guard let language else { return true }
        var one = wish
        one.only = language
        return one.fit(voice).fit == .mine
    }

    struct Found: Identifiable, Equatable, Sendable {
        var code: String
        var count: Int
        var id: String { code }
    }
    /// The languages over a list: their own first, whether they are there or not, then what else was found, the most often first.
    static func found(_ voices: [SourceVoice], _ wish: LanguageWish) -> (mine: [Found], others: [Found]) {
        var seen: [String] = [], codes = Set<String>()
        for voice in voices {
            for code in voice.languages.map(LanguageBook.code) where LanguageBook.isKnown(code) && codes.insert(code).inserted { seen.append(code) }
        }
        func count(_ code: String) -> Found { Found(code: code, count: voices.filter { SourceChoice(language: code).holds(.online, $0, wish) }.count) }
        let mine = wish.mine.map(LanguageBook.code).filter(LanguageBook.isKnown)
        let others = seen.filter { !mine.contains($0) }.map(count)
        return (mine.map(count), others.enumerated().sorted { ($1.element.count, $0.offset) < ($0.element.count, $1.offset) }.map(\.element))
    }
}
