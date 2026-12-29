import Foundation

/// What a source says of itself, in the words of its add-on. The same reading as `my-languages/spoken.ts` and `stream-voices.ts`.
struct SourceVoice: Codable, Hashable, Sendable {
    enum Kind: String, Codable, Hashable, Sendable {
        /// The original voices with subtitles, other voices, or both in one file.
        case sub, dub, dual
    }
    /// Those that are spoken, by their English names and with the region where it says so. Languages of subtitles don't count.
    var languages: [String] = []
    /// It says "Multi" or "Dual" without naming all of them.
    var isSeveral = false
    /// nil: it doesn't say, and then nothing may be claimed. Of anime more can be told, as its original language is known.
    var kind: Kind?
    var animeKind: Kind?
    /// Whether it is a source of an anime, once it stands in a list.
    var isAnime: Bool?

    /// "English", "English and others", "Several languages" for a row; empty when nothing is said.
    var label: String {
        let named = languages.map { LanguageBook.name($0) }
        if named.isEmpty { return isSeveral ? "Several languages" : "" }
        if named.count > 3 { return named.prefix(3).joined(separator: ", ") + " and others" }
        return named.joined(separator: ", ") + (isSeveral ? " and others" : "")
    }

    /// `said`: what the app's own parser found, which knows the title and leaves it out. `parse`: that parser, for a text.
    init(said: [String], text whole: String, parse: (String) -> [String]) {
        let isNothing = { (l: String) in l.isEmpty || l == "Multi" || l == "Unknown" }
        let named = said.filter { !isNothing($0) }
        guard !whole.isEmpty else {
            (languages, isSeveral) = (named, said.contains("Multi") && named.count < 2)
            return
        }
        let bare = Self.subsList.dropped(from: Self.without.dropped(from: whole))
        let spoken = Self.foreignSubs.dropped(from: Self.subsIn.dropped(from: bare))
        // A short word counts in capitals only, as releases write it.
        let text = Self.short.replaced(in: Self.withoutTitleWords(spoken)) { $0 == $0.uppercased() ? $0 : " " }
        let inWords = Set(parse(whole)), left = Set(parse(text))
        var seen = Set<String>()
        var heard = named.filter { !inWords.contains($0) || left.contains($0) }
        // Other ways to write a dub that the parser of releases doesn't know.
        for (language, isThere) in [("French", Self.french.matches(text)), ("Portuguese", Self.brazil.matches(text) || Self.portugal.matches(text)),
                                    ("Spanish", Self.latin.matches(text))] where isThere {
            let code = LanguageBook.code(language)
            if !heard.contains(where: { LanguageBook.base($0) == code }) { heard.append(language) }
        }
        languages = heard.flatMap { Self.region($0, text) }.filter { seen.insert($0).inserted }
        isSeveral = Self.several.matches(text) && languages.count < 2
        kind = Self.kind(said: named, whole: whole, text: bare, parse: parse, anime: false)
        animeKind = Self.kind(said: named, whole: whole, text: bare, parse: parse, anime: true)
        // "VF" and "Latino", short for a language without its name, are a dub as well.
        if animeKind == nil, Self.french.matches(text) || Self.brazil.matches(text) || Self.portugal.matches(text) || Self.latin.matches(text) { animeKind = .dub }
    }
    init() {}

    /// Without the languages that are only words of its title: "The Italian Job 2003", "French Kiss 1995".
    private static func withoutTitleWords(_ text: String) -> String {
        let named = beforeYear.replaced(in: text) { title in
            // "Ferry.HINDI.2024": in capitals inside a title that is not, it is a mark.
            languageName.replaced(in: title) { $0 == $0.uppercased() && title != title.uppercased() ? $0 : " " }
        }
        return inTitle.dropped(from: named, for: "$1$2")
    }

    private static func region(_ language: String, _ text: String) -> [String] {
        let code = LanguageBook.code(language)
        if code.hasPrefix("pt"), brazil.matches(text) { return portugal.matches(text) ? ["Portuguese", "Portuguese (Brazil)"] : ["Portuguese (Brazil)"] }
        if code == "es", latin.matches(text) { return spain.matches(text) ? ["Spanish", "Spanish (Latin America)"] : ["Spanish (Latin America)"] }
        return [language]
    }

    private static func kind(said: [String], whole: String, text: String, parse: (String) -> [String], anime: Bool) -> Kind? {
        let isDub = dub.matches(text), several = severalVoices.matches(text)
        if both.matches(text) || (several && (anime || isDub)) { return .dual }
        // The rarer languages count only where they are written out or shown as a flag ("Dan Da Dan").
        let left = Set(parse(subsIn.dropped(from: text))), low = text.lowercased(), hasFlag = flag.matches(text)
        let named = said.filter { left.contains($0) && ($0 == "Japanese" || $0 == "English" || hasFlag || low.contains($0.lowercased())) }
        let others = named.filter { $0 != "Japanese" }, hasBoth = named.count > others.count && !others.isEmpty
        if isDub { return hasBoth ? .dual : .dub }
        if !anime { return foreignSub.matches(text) ? .sub : nil }
        if hasBoth { return .dual }
        if named.count > others.count { return .sub }
        if sub.matches(text), !(!others.isEmpty && audio.matches(text)) { return .sub }
        // Anime made in China or Korea is spoken like that from the start.
        if !others.isEmpty { return others.contains { $0 == "Chinese" || $0 == "Korean" } ? nil : .dub }
        return withSubs.matches(text) ? .sub : nil
    }

    /// The same language; "close" when only its region is another one or isn't said.
    enum Match { case yes, close }
    static func speaks(_ languages: [String], _ wanted: String) -> Match? {
        let want = LanguageBook.code(wanted), codes = languages.map(LanguageBook.code)
        if codes.contains(want) { return .yes }
        let base = LanguageBook.base(want)
        return LanguageBook.isKnown(want) && codes.contains { LanguageBook.base($0) == base } ? .close : nil
    }

    // MARK: Words

    private static let language = "arabic|chinese|english|eng|en|french|fre|fr|german|ger|de|hindi|hin|indonesian|italian|ita|it|japanese|jpn|jp|korean|polish|portuguese|por|pt(?:-br)?|russian|rus|spanish|spa|es|turkish|vietnamese"
    private static let subs = "sub(?:s|bed|titled|titles?)?"
    private static let subbed = "vostfr|vosta?|legendado|subtitulado|omu"
    /// Not there at all, so it may not count as there.
    private static let without = Pattern.word(#"(?:no|not|non|without|w/o)[\s._-]*(?:english[\s._-]*)?(?:dub(?:s|bed)?|"# + subs + ")")
    /// "Subs: English, Spanish" or a speech bubble: what follows it is written, not spoken.
    private static let subsList = Pattern(#"(?:(?<![\p{L}\d])(?:sub(?:s|titles?)?|legendas?)\s*[:：]|legendas(?![\p{L}])|💬)[^\n|]*"#)
    /// "English Subs", "Sub English": that language is the one of the subtitles. "ITA SUB ENG" is heard in the first and read in the
    /// second; "ENG SUB GERMAN DUB" the other way.
    private static let subsIn = Pattern(#"(?<![\p{L}\d])(?:(?:"# + language + #")[\s._-]*(?="# + subs + #"(?![\p{L}\d])(?![\s._-]+(?:"# + language
                                        + #")(?![\p{L}\d])(?![\s._-]*(?:dub|audio|sub))))|(?<=(?<!\p{L})"# + subs
                                        + #"[\s._(-]{0,4})(?:"# + language + #")(?![\p{L}\d])(?![\s._-]*(?:dub|audio)))"#)
    private static let foreignSubs = Pattern.word(subbed)
    private static let foreignSub = foreignSubs
    private static let both = Pattern.word(#"(?:dual|multi)[\s._-]*audio|sub(?:bed)?\s*(?:and|&|\+|/|\|)\s*dub(?:bed)?|dub(?:bed)?\s*(?:and|&|\+|/|\|)\s*sub(?:bed)?|german[\s._-]+dl"#)
    private static let severalVoices = Pattern(#"(?<![\p{L}\d])(?:dual(?!!)|multi)(?![\p{L}\d]|[\s._-]*(?:(?:lang(?:uage)?|eng(?:lish)?)[\s._-]*)?(?:[em][\s._-]?)?sub|[\s._-]*vost)"#)
    private static let several = Pattern(#"(?<![\p{L}\d])(?:dual(?!!)|multi)(?![\p{L}\d]|[\s._-]*sub)"#)
    private static let dub = Pattern.word("(?:(?:" + language + #")[\s._-]*)?dub(?:s|bed)?|dublado|doblad[oa]|synchronisiert|truefrench|vff|vfq"#)
    private static let sub = Pattern.word(#"(?:(?:soft|hard|multi|eng|english)[\s._-]*)?(?<![\s._\[(-][em][\s._-])"# + subs + "|" + subbed)
    private static let withSubs = Pattern.word(#"[em][\s._-]?subs?"#)
    private static let audio = Pattern.word("audio")
    private static let flag = Pattern("[\u{1F1E6}-\u{1F1FF}]{2}")
    /// "Iron Man", "Dan", "Tel": words of a title that are also short for a language.
    private static let short = Pattern.word("man|dan|rom|lat|fin|nor|ron|pol|tel|tam|chi|spa|por|tha|ara|hun|fra|ces|dut|heb")
    private static let french = Pattern(#"(?<![\p{L}\d])(?:VF[IOQF2]?|TRUEFRENCH)(?![\p{L}\d])"#, capitals: true)
    private static let names = "arabic|chinese|czech|danish|dutch|english|finnish|french|german|greek|hebrew|hindi|hungarian|italian|japanese|korean|norwegian|polish|portuguese|romanian|russian|spanish|swedish|tamil|telugu|thai|turkish|ukrainian|vietnamese"
    private static let languageName = Pattern.word(names)
    /// A name of a language that goes on as a title does.
    private static let inTitle = Pattern(#"(?m)(^|[/\]]|(?<![\p{L}\d])(?:the|a|an))([\s._]*)(?:"# + names + #")(?=[\s._]+(?!(?:"# + names
                                         + #"|dub|sub|audio|version|server|dual|multi|with|and|web|blu|hd|uhd|hdr|cam|remux|season|episode)\w*(?!\p{L}))\p{L}{3,})"#)
    private static let beforeYear = Pattern(#"(?m)^([^\n:|\[\]]*?)(?=[\s._(]+(?:19|20)\d\d(?![\dp]))"#)
    private static let brazil = Pattern(#"(?<![\p{L}\d])(?:pt[\s._-]?br|dublado|brazil(?:ian)?|brasil(?:eiro)?)(?![\p{L}\d])|🇧🇷"#)
    private static let portugal = Pattern(#"(?<![\p{L}\d])pt[\s._-]?pt(?![\p{L}\d])|🇵🇹"#)
    private static let latin = Pattern(#"(?<![\p{L}\d])(?:latino|latam|es[\s._-]?(?:419|mx|la))(?![\p{L}\d])|🇲🇽|🇦🇷|🇨🇴|🇨🇱|🇵🇪"#)
    private static let spain = Pattern(#"(?<![\p{L}\d])(?:castellano|castilian|es[\s._-]?es)(?![\p{L}\d])|🇪🇸"#)
}

/// Who is watching what: everything the order of sources depends on (`my-languages/choose.ts`).
struct LanguageWish: Hashable, Sendable {
    /// The languages somebody understands, best first; codes or names.
    var mine: [String] = []
    /// What a title was made in. Anime is Japanese unless it says so.
    var original: String?
    var isAnime = false
    /// Chosen for this one title, before everything else.
    var only: String?
    /// The voices it goes on in, for anime (`MainVoice`).
    var voice: SourceVoice.Kind?

    enum Fit: Hashable, Sendable {
        /// In a language of theirs; "Multi" or nothing said; the original sound, to be read along; spoken over in another one.
        case mine, unsure, original, foreign
    }

    /// Nothing is asked for, so nothing moves.
    var isEmpty: Bool { mine.isEmpty && only == nil && (voice == nil || !isAnime) }
    var originalLanguage: String? {
        if let original, LanguageBook.isKnown(original) { return original }
        return isAnime ? "ja" : nil
    }

    /// What a source is to them, and how far down their list its language stands.
    func fit(_ voice: SourceVoice) -> (fit: Fit, at: Double) {
        let wanted = only.map { [$0] } ?? mine
        for (at, language) in wanted.enumerated() {
            if let how = SourceVoice.speaks(voice.languages, language) { return (.mine, Double(at) + (how == .yes ? 0 : 0.5)) }
        }
        // Nothing said: a release without a word for it has the voices the title was made with.
        if voice.languages.isEmpty, !voice.isSeveral {
            guard !isDub(voice), let original = originalLanguage else { return (.unsure, 0) }
            let at = wanted.firstIndex { SourceVoice.speaks([original], $0) != nil }
            return at.map { (.mine, Double($0)) } ?? (.original, 0)
        }
        // "Multi, French" may hold it, but nobody has seen it: after all that surely do.
        if voice.isSeveral { return (.unsure, voice.languages.isEmpty ? 0 : 1) }
        if let original = originalLanguage, SourceVoice.speaks(voice.languages, original) != nil { return (.original, 0) }
        return (.foreign, 0)
    }
    private func isDub(_ voice: SourceVoice) -> Bool { (isAnime ? voice.animeKind : voice.kind) == .dub }

    /// A better picture never beats a language they understand.
    func place(_ voice: SourceVoice) -> Double {
        if isEmpty { return 0 }
        guard keepsVoice(voice) else { return 30 + (fit(voice).fit == .foreign ? 40 : 0) }
        if mine.isEmpty, only == nil { return 0 }
        let (fit, at) = fit(voice)
        if isAnime, only == nil, self.voice != .dub || fit == .mine {
            // Anime starts with the voices it was made with as readily as with their own language.
            let hasOriginal = originalLanguage.map { SourceVoice.speaks(voice.languages, $0) != nil } == true
                || (voice.languages.isEmpty && !voice.isSeveral && !isDub(voice)) || voice.isSeveral
            if hasOriginal || fit == .mine { return 0 }
        }
        switch fit {
        case .mine: return at
        // Spoken over, only not in which language: the original is better.
        // A dub was asked for, and one that doesn't name its language is nearly always one for the people who share it.
        case .unsure where self.voice == .dub && voice.languages.isEmpty && isDub(voice): return 10
        case .unsure: return voice.languages.isEmpty && !voice.isSeveral && isDub(voice) ? 45 : 20 + at
        case .original: return 40
        case .foreign: return 60
        }
    }

    /// Good enough to start with, without waiting for what others may still find.
    func isGoodEnough(_ voice: SourceVoice) -> Bool { isEmpty || place(voice) < 20 || (keepsVoice(voice) && voice.languages.isEmpty && !voice.isSeveral && !isDub(voice)) }
    /// In a language of theirs or the original sound; not another dub, or one that may only have it.
    func isUnderstood(_ voice: SourceVoice) -> Bool { isGoodEnough(voice) || (keepsVoice(voice) && only == nil && fit(voice).fit == .original) }
    /// Stands under "Other languages".
    func isOther(_ voice: SourceVoice) -> Bool { !isEmpty && place(voice) >= 60 }
}
