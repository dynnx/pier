import Foundation

/// Country a group belongs to, read from its leading tag ("US | Sports", "🇬🇧 News", "DE: Kino").
struct LiveCountry: Hashable, Identifiable, Sendable {
    /// ISO 3166-1 alpha-2, or a regional bucket: LATINO, EXYU, ARABIC, NORDIC, AFRICA.
    var code: String
    var name: String
    /// Short label for a chip ("UK", "LAT").
    var short: String
    var count: Int = 0
    var id: String { code }

    /// Flag image for real countries (flagcdn, as upstream uses); nil for regional buckets.
    var flagURL: URL? {
        code.count == 2 ? URL(string: "https://flagcdn.com/w40/\(code.lowercased()).png") : nil
    }

    init(code: String, count: Int = 0) {
        self.code = code
        name = LiveCountryTable.names[code] ?? code
        short = LiveCountryTable.shorts[code] ?? code
        self.count = count
    }

    static func detect(group: String?) -> LiveCountry? { LiveCountryTable.code(group: group).map { LiveCountry(code: $0) } }

    static func detect(_ channel: LiveChannel) -> LiveCountry? {
        if let found = detect(group: channel.group) { return found }
        if let declared = channel.country,
           let first = declared.split(whereSeparator: { $0 == ";" || $0 == "," || $0.isWhitespace }).first,
           let code = LiveCountryTable.code(word: String(first)) {
            return LiveCountry(code: code)
        }
        return nil
    }

    /// "US | Sports" → "Sports". Groups without a recognised country tag come back trimmed.
    static func stripPrefix(_ group: String) -> String { LiveCountryTable.withoutTag(group) }

    /// Channels bucketed by country, and the countries by channel count (largest first).
    static func index(_ channels: [LiveChannel]) -> (byCountry: [String: [LiveChannel]], countries: [LiveCountry]) {
        var groupCache: [String: String?] = [:]
        var byCountry: [String: [LiveChannel]] = [:]
        for channel in channels {
            let key = channel.group
            var code: String?
            if let cached = groupCache[key] { code = cached } else {
                code = detect(group: channel.group)?.code
                groupCache[key] = code
            }
            if code == nil, channel.country != nil { code = detect(channel)?.code }
            guard let code else { continue }
            byCountry[code, default: []].append(channel)
        }
        let countries = byCountry.map { LiveCountry(code: $0.key, count: $0.value.count) }
            .sorted { $0.count != $1.count ? $0.count > $1.count : $0.code < $1.code }
        return (byCountry, countries)
    }
}
