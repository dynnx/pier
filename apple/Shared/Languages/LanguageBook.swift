import Foundation

/// Every language Pier knows: the code it is kept by here, the English name the computers keep it by, and how to find it by
/// typing. The same list, in the same order, as `subtitles/language.ts`, so a choice means the same on every device.
enum LanguageBook {
    static let codes: [String] = table.map(\.0)

    /// "pt-BR", "por", "Portuguese (Brazil)", "brazilian" → "pt-br". What nobody knows comes back in lower case.
    static func code(_ input: String?) -> String {
        let raw = (input ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if raw.isEmpty { return "" }
        if let known = special[raw] { return known }
        if raw.utf8.count == 2, raw.utf8.allSatisfy({ (97...122).contains($0) }) { return raw }
        if let known = threeLetters[raw] ?? byName[raw] { return known }
        let parts = raw.split(whereSeparator: { $0 == "-" || $0 == "_" }).map(String.init)
        guard parts.count > 1, let head = parts.first else { return raw }
        let base = head.utf8.count == 2 ? head : threeLetters[head] ?? byName[head]
        if base == "es", latinRegions.contains(parts[1]) { return "es-419" }
        if base == "pt", parts[1] == "br" { return "pt-br" }
        // "zh-Hant", "en-GB": the language counts.
        return base ?? raw
    }

    static func isKnown(_ input: String?) -> Bool { names[code(input)] != nil }
    /// "German". What nobody knows stays as it was written.
    static func englishName(_ input: String) -> String { names[code(input)] ?? input }
    /// "German" on a phone in English, "Allemand" on one in French.
    static func name(_ input: String, in locale: Locale = .current) -> String {
        let code = code(input)
        guard let english = names[code] else { return input.count <= 3 ? input.uppercased() : input }
        return isEnglish(locale) ? english : said(code, by: locale) ?? english
    }
    /// What its speakers call it: "Deutsch".
    static func own(_ input: String) -> String { said(code(input), by: Locale(identifier: code(input))) ?? "" }
    static func isSame(_ a: String, _ b: String) -> Bool { code(a) == code(b) }
    /// The language without its region: "pt-br" → "pt".
    static func base(_ input: String) -> String { code(input).split(separator: "-").first.map(String.init) ?? "" }

    // MARK: Finding one

    struct Entry: Identifiable, Hashable {
        let code: String
        /// In the language the device is in, and what its speakers call it.
        let name, own: String
        fileprivate let main, keys: [String]
        var id: String { code }
    }

    static func entries(in locale: Locale = .current) -> [Entry] {
        lock.lock()
        defer { lock.unlock() }
        if let kept = made[locale.identifier] { return kept }
        let list = table.map { code, english in entry(code, english, locale) }
        made[locale.identifier] = list
        return list
    }

    private static func entry(_ code: String, _ english: String, _ locale: Locale) -> Entry {
        let own = said(code, by: Locale(identifier: code)) ?? english
        let name = isEnglish(locale) ? english : said(code, by: locale) ?? english
        let main = [name, own, english].map(plain)
        let more = [said(code, by: Locale(identifier: "en")) ?? "", code] + (also[code] ?? []) + (code.contains("-") ? [base(code)] : [])
        var seen = Set<String>()
        return Entry(code: code, name: name, own: own, main: main, keys: (main + more.map(plain)).filter { !$0.isEmpty && seen.insert($0).inserted })
    }

    /// The languages that answer to what was typed, best first; all of them when nothing was.
    static func find(_ text: String, in list: [Entry]) -> [Entry] {
        let typed = plain(text)
        guard !typed.isEmpty else { return list }
        let known = isKnown(typed) ? code(typed) : ""
        let all = list.enumerated().compactMap { at, entry in fit(entry, typed, known).map { (entry, at: at, fit: $0) } }
        // "hin" stands inside "Chinese" too; that only counts when no name begins with it.
        let begins = all.contains { $0.fit < 5 }
        return all.filter { !begins || $0.fit < 5 }.sorted { ($0.fit, $0.at) < ($1.fit, $1.at) }.map(\.0)
    }

    /// Lower is better, nil is not at all.
    private static func fit(_ entry: Entry, _ typed: String, _ known: String) -> Int? {
        if entry.main.contains(typed) { return 0 }
        if entry.code == known { return 1 }
        if entry.main.contains(where: { $0.hasPrefix(typed) }) { return 2 }
        if entry.keys.contains(where: { $0.count > 2 && $0.hasPrefix(typed) }) { return 3 }
        if entry.keys.contains(where: { key in
            key.split(whereSeparator: { $0.isWhitespace || "()/,-".contains($0) }).contains { $0.count > 2 && $0.hasPrefix(typed) }
        }) { return 4 }
        return typed.count > 2 && entry.keys.contains { $0.contains(typed) } ? 5 : nil
    }

    /// Lower case and without accents, so that "turkce" finds Türkçe and "espanol" finds español.
    static func plain(_ text: String) -> String {
        var out = String.UnicodeScalarView()
        for scalar in text.lowercased().decomposedStringWithCompatibilityMapping.unicodeScalars {
            switch scalar.properties.generalCategory {
            case .nonspacingMark, .spacingMark, .enclosingMark: continue
            default: break
            }
            switch scalar {
            case "ı": out.append("i")
            case "ł": out.append("l")
            case "ø": out.append("o")
            case "ß": out.append(contentsOf: "ss".unicodeScalars)
            case "أ", "إ", "آ", "ٱ": out.append("ا")
            case "ى": out.append("ي")
            default: out.append(scalar)
            }
        }
        return String(out).split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    // MARK: Tables

    private static func isEnglish(_ locale: Locale) -> Bool { locale.language.languageCode?.identifier ?? "en" == "en" }
    private static func said(_ code: String, by locale: Locale) -> String? {
        guard let name = locale.localizedString(forIdentifier: code), !name.isEmpty, name.lowercased() != code else { return nil }
        return name.prefix(1).uppercased(with: locale) + name.dropFirst()
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var made: [String: [Entry]] = [:]

    private static let table: [(String, String)] = [
        ("en", "English"), ("es", "Spanish"), ("es-419", "Spanish (Latin America)"), ("fr", "French"), ("de", "German"), ("it", "Italian"),
        ("ja", "Japanese"), ("ko", "Korean"), ("zh", "Chinese"), ("ru", "Russian"), ("pt", "Portuguese"), ("pt-br", "Portuguese (Brazil)"),
        ("ar", "Arabic"), ("hi", "Hindi"), ("th", "Thai"), ("vi", "Vietnamese"), ("tr", "Turkish"), ("pl", "Polish"), ("nl", "Dutch"),
        ("sv", "Swedish"), ("no", "Norwegian"), ("da", "Danish"), ("fi", "Finnish"), ("he", "Hebrew"), ("id", "Indonesian"), ("cs", "Czech"),
        ("el", "Greek"), ("hu", "Hungarian"), ("ro", "Romanian"), ("uk", "Ukrainian"), ("ta", "Tamil"), ("te", "Telugu"), ("ml", "Malayalam"),
        ("kn", "Kannada"), ("bn", "Bengali"), ("mr", "Marathi"), ("gu", "Gujarati"), ("pa", "Punjabi"), ("ur", "Urdu"), ("or", "Odia"),
        ("as", "Assamese"), ("ne", "Nepali"), ("si", "Sinhala"), ("ms", "Malay"), ("tl", "Filipino"), ("my", "Burmese"), ("km", "Khmer"),
        ("lo", "Lao"), ("fa", "Persian"), ("ps", "Pashto"), ("ku", "Kurdish"), ("az", "Azerbaijani"), ("ka", "Georgian"), ("hy", "Armenian"),
        ("kk", "Kazakh"), ("uz", "Uzbek"), ("bg", "Bulgarian"), ("sr", "Serbian"), ("hr", "Croatian"), ("bs", "Bosnian"), ("sk", "Slovak"),
        ("sl", "Slovenian"), ("lt", "Lithuanian"), ("lv", "Latvian"), ("et", "Estonian"), ("is", "Icelandic"), ("ga", "Irish"), ("ca", "Catalan"),
        ("eu", "Basque"), ("gl", "Galician"), ("cy", "Welsh"), ("mt", "Maltese"), ("sq", "Albanian"), ("mk", "Macedonian"), ("be", "Belarusian"),
        ("sw", "Swahili"), ("am", "Amharic"), ("af", "Afrikaans"), ("ha", "Hausa"), ("yo", "Yoruba"), ("ig", "Igbo"), ("zu", "Zulu"),
    ]
    private static let names = Dictionary(uniqueKeysWithValues: table)

    private static let threeLetters: [String: String] = {
        let text = """
            eng:en enm:en fre:fr fra:fr ger:de deu:de spa:es ita:it jpn:ja kor:ko rus:ru por:pt chi:zh zho:zh ara:ar hin:hi tha:th vie:vi tur:tr \
            pol:pl dut:nl nld:nl swe:sv nor:no nob:no nno:no dan:da fin:fi heb:he ind:id ces:cs cze:cs ell:el gre:el hun:hu rum:ro ron:ro ukr:uk \
            tam:ta tel:te mal:ml kan:kn ben:bn mar:mr guj:gu pan:pa urd:ur ori:or ory:or asm:as nep:ne sin:si msa:ms may:ms fil:tl tgl:tl mya:my \
            bur:my khm:km lao:lo fas:fa per:fa pus:ps kur:ku aze:az kat:ka geo:ka hye:hy arm:hy kaz:kk uzb:uz bul:bg srp:sr hrv:hr bos:bs slk:sk \
            slo:sk slv:sl lit:lt lav:lv est:et isl:is ice:is gle:ga cat:ca eus:eu baq:eu glg:gl cym:cy wel:cy mlt:mt sqi:sq alb:sq mkd:mk mac:mk \
            bel:be swa:sw amh:am afr:af hau:ha yor:yo ibo:ig zul:zu
            """
        return Dictionary(uniqueKeysWithValues: text.split(whereSeparator: \.isWhitespace).map { pair in
            let parts = pair.split(separator: ":").map(String.init)
            return (parts[0], parts[1])
        })
    }()

    private static let special: [String: String] = {
        var map = ["in": "id", "iw": "he", "jp": "ja", "nb": "no", "nn": "no", "tagalog": "tl"]
        for word in ["es-419", "es-la", "lat", "latam", "latino", "latin american spanish", "spanish (latin america)", "spanish latin america",
                     "español latino", "espanol latino", "español latinoamericano"] { map[word] = "es-419" }
        for word in ["pt-br", "pt_br", "pob", "por-br", "brazilian", "brazilian portuguese", "portuguese (brazil)", "portuguese brazil",
                     "português (brasil)", "portugues (brasil)", "português brasil", "portugues brasil"] { map[word] = "pt-br" }
        return map
    }()
    private static let latinRegions: Set<String> = ["mx", "ar", "co", "cl", "pe", "ve", "ec", "gt", "cu", "bo", "do", "hn", "py", "sv", "ni", "cr", "pa", "uy", "pr", "419"]

    private static let byName: [String: String] = {
        var map = Dictionary(uniqueKeysWithValues: table.map { ($0.1.lowercased(), $0.0) })
        for (name, code) in ["mandarin": "zh", "cantonese": "zh", "العربية": "ar", "عربي": "ar", "русский": "ru", "español": "es", "castellano": "es",
                             "français": "fr", "deutsch": "de", "português": "pt", "italiano": "it", "türkçe": "tr", "polski": "pl", "日本語": "ja",
                             "한국어": "ko", "中文": "zh", "हिन्दी": "hi", "bahasa": "id", "tiếng việt": "vi", "עברית": "he", "فارسی": "fa",
                             "українська": "uk", "nederlands": "nl", "svenska": "sv"] {
            map[name] = code
            map[plain(name)] = code
        }
        return map
    }()

    /// Written the way people type them, where that is another script than the name's own.
    private static let also: [String: [String]] = [
        "ja": ["nihongo", "にほんご", "ニホンゴ"],
        "zh": ["zhongwen", "putonghua", "mandarin", "cantonese", "汉语", "漢語", "普通话", "國語"],
        "ko": ["hangugeo", "hanguk", "한국말", "조선말"],
        "ru": ["russkiy", "russkij"], "hi": ["hindee"], "ar": ["arabi", "alarabiya", "عربي"], "el": ["ellinika"], "he": ["ivrit"],
        "fa": ["farsi"], "th": ["phasa thai"], "uk": ["ukrainska"], "es": ["castellano", "castilian"],
        "es-419": ["latino", "latam", "mexico", "méxico", "argentina", "español latino"],
        "pt-br": ["brasil", "brazilian", "brasileiro", "dublado"], "tl": ["filipino", "pilipino", "tagalog"],
    ]
}
