import Foundation

/// A radio station as the open directory at radio-browser.info knows it. The rules are the computer's (`app/src/lib/live-radio/stations.ts`).
struct Station: Codable, Equatable, Hashable, Identifiable, Sendable {
    /// The directory's own id, the same on every device.
    var id: String
    var name: String
    /// Empty for a favorite from another device until the directory was asked.
    var url = ""
    var logo = ""
    /// Two letters, or empty.
    var country = ""
    var language = ""
    var tags: [String] = []
    /// False for a kind of sound Apple's player has no way to read.
    var isPlayable = true
    /// When it was made a favorite, or last played.
    var at: Double = 0

    struct Kind: Identifiable, Hashable, Sendable { var id, find, title: String }
    /// What the page offers as kinds. `find` is what the directory is asked for.
    static let kinds: [Kind] = [
        .init(id: "pop", find: "pop", title: "Pop"),
        .init(id: "rock", find: "rock", title: "Rock"),
        .init(id: "jazz", find: "jazz", title: "Jazz"),
        .init(id: "classical", find: "classical", title: "Classical"),
        .init(id: "news", find: "news", title: "News"),
        .init(id: "talk", find: "talk", title: "Talk"),
        .init(id: "sports", find: "sport", title: "Sports"),
        .init(id: "dance", find: "dance", title: "Dance"),
        .init(id: "electronic", find: "electronic", title: "Electronic"),
        .init(id: "hiphop", find: "hip", title: "Hip-hop"),
        .init(id: "country", find: "country", title: "Country music"),
        .init(id: "eighties", find: "80s", title: "80s"),
        .init(id: "nineties", find: "90s", title: "90s"),
        .init(id: "oldies", find: "oldies", title: "Oldies"),
        .init(id: "chill", find: "chill", title: "Chill"),
        .init(id: "ambient", find: "ambient", title: "Ambient"),
        .init(id: "metal", find: "metal", title: "Metal"),
        .init(id: "folk", find: "folk", title: "Folk"),
        .init(id: "latin", find: "latin", title: "Latin"),
        .init(id: "reggae", find: "reggae", title: "Reggae"),
        .init(id: "blues", find: "blues", title: "Blues"),
        .init(id: "soul", find: "soul", title: "Soul"),
        .init(id: "children", find: "children", title: "For children"),
    ]

    static func isID(_ id: String) -> Bool { id.wholeMatch(of: #/[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}/#) != nil }

    /// Without letters that aren't seen, and those that turn the text around.
    static func text(_ value: String?, _ max: Int) -> String {
        guard let value else { return "" }
        let seen = String(String.UnicodeScalarView(value.unicodeScalars.map { [.control, .format].contains($0.properties.generalCategory) ? " " : $0 }))
        let tidy = seen.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard tidy.utf16.count > max else { return tidy }
        // Never half a letter.
        var end = tidy.startIndex, count = 0
        while end < tidy.endIndex, count + tidy[end].utf16.count <= max { count += tidy[end].utf16.count; end = tidy.index(after: end) }
        return tidy[..<end].trimmingCharacters(in: .whitespaces)
    }

    /// Anybody may add a station, so an address may only lead to the internet, never into the home.
    static func address(_ value: String?) -> String {
        guard let value = value?.trimmingCharacters(in: .whitespacesAndNewlines), value.utf16.count <= 2000, let url = URL(string: value),
              ["http", "https"].contains(url.scheme?.lowercased()), let host = url.host(percentEncoded: false)?.lowercased(), !host.isEmpty,
              ForeignWeb.isPublic(host: host), !host.trimmingCharacters(in: ["."]).hasSuffix(".box") else { return "" }
        return url.absoluteString
    }

    static func tags(_ raw: [String]) -> [String] {
        var seen = Set<String>()
        return Array(raw.map { text($0, 40).lowercased() }.filter { !$0.isEmpty && !$0.contains("://") && seen.insert($0).inserted }.prefix(12))
    }

    /// One line of the directory's answer. Nil when it can't be played or named.
    init?(directory row: LinkValue) {
        guard let id = row["stationuuid"]?.string, Self.isID(id) else { return nil }
        let name = Self.text(row["name"]?.string, 120), first = Self.address(row["url_resolved"]?.string)
        let url = first.isEmpty ? Self.address(row["url"]?.string) : first
        guard !name.isEmpty, !url.isEmpty else { return nil }
        let logo = Self.address(row["favicon"]?.string), country = row["countrycode"]?.string ?? ""
        self.id = id.lowercased()
        self.name = name
        self.url = url
        // A picture over plain http would tell anybody on the way what is looked at.
        self.logo = logo.lowercased().hasPrefix("https:") ? logo : ""
        self.country = Self.isCountry(country) ? country.uppercased() : ""
        language = Self.text(row["language"]?.string, 60).components(separatedBy: ",")[0]
        tags = Self.tags((row["tags"]?.string ?? "").components(separatedBy: ","))
        let codec = (row["codec"]?.string ?? "").uppercased()
        isPlayable = !["OGG", "OPUS", "FLAC", "WMA"].contains(where: codec.contains)
    }

    static func isCountry(_ text: String) -> Bool { text.utf8.count == 2 && text.utf8.allSatisfy { (65...90).contains($0 & 0xDF) && $0 > 64 } }

    init(id: String, name: String, url: String = "", logo: String = "", country: String = "", language: String = "", tags: [String] = [], at: Double = 0) {
        self.id = id; self.name = name; self.url = url; self.logo = logo; self.country = country; self.language = language; self.tags = tags; self.at = at
    }

    /// From what is kept here: one that makes no sense costs only itself.
    init?(kept row: LinkValue) {
        guard let id = row["id"]?.string, Self.isID(id), let name = row["name"]?.string, !name.isEmpty else { return nil }
        self.init(id: id.lowercased(), name: name, url: Self.address(row["url"]?.string), logo: Self.address(row["logo"]?.string),
                  country: row["country"]?.string ?? "", language: row["language"]?.string ?? "",
                  tags: (row["tags"]?.array ?? []).compactMap(\.string), at: row["at"]?.number ?? 0)
        isPlayable = row["isPlayable"]?.bool ?? true
    }

    // MARK: For whom

    private static func plain(_ word: String) -> String {
        String(String.UnicodeScalarView(word.decomposedStringWithCanonicalMapping.unicodeScalars.filter {
            ![.nonspacingMark, .spacingMark, .enclosingMark].contains($0.properties.generalCategory)
        })).lowercased()
    }
    private static func rule(_ pattern: String) -> NSRegularExpression { try! NSRegularExpression(pattern: pattern) }
    /// Whole words, or beginnings of words when they end in "*", in any alphabet.
    private static func words(_ list: String) -> NSRegularExpression {
        let any = plain(list).components(separatedBy: ",").map { $0.trimmingCharacters(in: .whitespaces) }.joined(separator: "|").replacingOccurrences(of: "*", with: "\\p{L}*")
        return rule("(?<![\\p{L}\\p{N}])(?:\(any))(?![\\p{L}\\p{N}])")
    }
    private static func hits(_ rule: NSRegularExpression, _ text: String) -> Bool { rule.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil }

    private static let eighteen = rule("(^|[^\\p{L}\\p{N}])(18\\s?\\+|\\+\\s?18)")
    private static let porn = words("""
        porn*, порн*, xxx, erotic*, erotik*, erotiq*, эрот*, hentai, nsfw, bdsm, fetish*, adults? only, only adults
        """)
    /// Only as a tag: names of bands and places have it too.
    private static let sex: Set<String> = ["sex", "sexo", "sexe", "sesso", "секс", "adult", "adults", "adulto", "adultos"]
    private static let adult = words("""
        sex*, секс*, explicit, uncensored, adults?, cannabis, weed, stoner, fuck*, shit*, bitch*
        """)
    /// What plays for grown-ups in the sense of calm: no reason to keep it from anybody.
    private static let calm = rule("\\badult (contemporary|hits|alternative|album|standards|pop|rock)\\b")
    /// Somebody talks, so nobody can say what will be talked about.
    private static let talk = words("""
        news*, talk*, politi*, polit*, полит*, debat*, comedy, comedia, humor*, humour*, podcast*, opinion*, crime, call-?in, speech, spoken, \
        info, infos, informa*, noticia*, nachricht*, actualit*, notizi*, новост*, wiadomosc*, haber*, hablad*, current affairs, interview*, \
        entrevista*, election*, eleccion*, wahl*, npr, public radio, community radio, sport*, deport*, esport*, спорт*, football, futbol*, \
        futebol*, fussball, soccer, baseball, basketball, hockey, relig*, sermon*, preach*, church*, bible*, bibli*, quran*, koran*, prayer*, \
        conspir*, horror
        """)
    private static let music = words("""
        music*, musi[ck]*, musiq*, muzi*, muzy*, музык*, pop, k-?pop, j-?pop, rock*, jazz*, classical, classic, klassi*, clasic*, классик*, \
        dance, electro*, techno, house, trance, edm, metal, punk, indie, alternative, hip-? ?hop, r&b, rnb, funk, oldies, chill*, ambient, \
        folk*, latin*, salsa, reggae, blues, soul, country, piano, guitar, opera, instrumental, soundtracks?, lounge, disco, swing, hits, \
        top 40, charts?, christmas, [4-9]0s, 00s, 2000s, kids?, child*, kinder*, infantil, enfants?, lullab*, family
        """)
    /// Languages without spaces between words.
    private static let musicAnywhere = rule("音乐|音樂|音楽|음악")

    /// Marked as made for grown-ups only: kept out for everybody.
    var isAdult: Bool {
        ([name] + tags).map(Self.plain).enumerated().contains { Self.hits(Self.porn, $1) || Self.hits(Self.eighteen, $1) || ($0 > 0 && Self.sex.contains($1)) }
    }

    /// The rule for a child's profile: only stations that say they play music or are made for children, and say nothing of talk, news, sports or
    /// anything for grown-ups. The directory has no ages, so a station that says nothing about itself is not shown.
    var suitsChild: Bool {
        guard !isAdult else { return false }
        let all = ([name] + tags).map { word -> String in
            let word = Self.plain(word)
            return Self.calm.stringByReplacingMatches(in: word, range: NSRange(word.startIndex..., in: word), withTemplate: "$1")
        }
        if all.contains(where: { Self.hits(Self.adult, $0) || Self.hits(Self.talk, $0) }) { return false }
        // Asked in the marked form: taking the marks off pulls 음악 apart.
        return all.dropFirst().contains { Self.hits(Self.music, $0) || Self.hits(Self.musicAnywhere, $0.precomposedStringWithCanonicalMapping) }
    }

    /// The station's country in the reader's own words, or what else says where it is from.
    func place(_ locale: Locale = .current) -> String {
        country.isEmpty ? tags.first.map { $0.prefix(1).uppercased() + $0.dropFirst() } ?? "" : locale.localizedString(forRegionCode: country) ?? country
    }

    // MARK: Between a person's devices

    /// A favorite as it travels. Where it plays never does: the directory is asked for that.
    var line: LinkValue? { Self.line(name: name, country: country, language: language, tags: tags) }
    private static func line(name: String, country: String, language: String, tags: [String]) -> LinkValue? {
        let name = text(name, 120), country = text(country, 2)
        guard !name.isEmpty else { return nil }
        return .object(["name": .string(name), "country": .string(isCountry(country) ? country.uppercased() : ""), "language": .string(text(language, 60)),
                        "tags": .array(tags.map { text($0, 40) }.filter { !$0.isEmpty }.prefix(12).map(LinkValue.string))])
    }
    /// What another device sent, made tidy.
    static func line(_ value: LinkValue) -> LinkValue? {
        line(name: value["name"]?.string ?? "", country: value["country"]?.string ?? "", language: value["language"]?.string ?? "", tags: (value["tags"]?.array ?? []).compactMap(\.string))
    }
}
