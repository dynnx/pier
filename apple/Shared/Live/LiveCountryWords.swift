import Foundation

/// How a country is read from the words of a playlist. Both apps' `LiveCountry` go by it.
extension LiveCountryTable {
    private static let separators = Set("|/:►▶▷»>[]{}()".unicodeScalars)
    private static let restLead = Set(" \t|/:►▶▷»>-–—".unicodeScalars)

    /// "US", "United States" or "🇺🇸".
    static func code(word: String) -> String? { named(word) ?? flag(word.trimmingCharacters(in: .whitespaces)) }

    private static func named(_ raw: String) -> String? {
        var key = String.UnicodeScalarView()
        for scalar in raw.uppercased().unicodeScalars where (scalar.value >= 65 && scalar.value <= 90) || (scalar.value >= 48 && scalar.value <= 57) {
            key.append(scalar)
        }
        return key.isEmpty ? nil : aliases[String(key)]
    }

    private static func flag(_ value: String) -> String? {
        var letters = ""
        for scalar in value.unicodeScalars.prefix(4) where scalar.value >= 0x1F1E6 && scalar.value <= 0x1F1FF {
            letters.unicodeScalars.append(Unicode.Scalar(65 + scalar.value - 0x1F1E6)!)
        }
        return letters.count >= 2 ? aliases[String(letters.prefix(2))] : nil
    }

    /// From a group's leading tag: "US | Sports", "🇬🇧 News", "DE: Kino".
    static func code(group: String?) -> String? {
        guard let group, !group.isEmpty else { return nil }
        if let code = flag(group) { return code }
        var candidates: [String] = []
        let segments = group.unicodeScalars.split(whereSeparator: separators.contains)
            .map { String(String.UnicodeScalarView($0)).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        if let first = segments.first {
            candidates.append(first)
            if let word = first.split(whereSeparator: \.isWhitespace).first { candidates.append(String(word)) }
        }
        if let word = group.split(whereSeparator: \.isWhitespace).first { candidates.append(String(word)) }
        return candidates.lazy.compactMap(named).first
    }

    /// "US | Sports" → "Sports". Groups without a recognised country tag come back trimmed.
    static func withoutTag(_ group: String) -> String {
        let trimmed = group.trimmingCharacters(in: .whitespaces), scalars = group.unicodeScalars
        if let index = scalars.firstIndex(where: separators.contains), case let head = String(scalars[..<index]), named(head) != nil || flag(head) != nil {
            let rest = scalars[scalars.index(after: index)...].drop(while: restLead.contains)
            let text = String(String.UnicodeScalarView(rest)).trimmingCharacters(in: .whitespaces)
            return text.isEmpty ? trimmed : text
        }
        if let space = trimmed.firstIndex(where: \.isWhitespace), named(String(trimmed[..<space])) != nil {
            let rest = trimmed[space...].trimmingCharacters(in: .whitespaces)
            if !rest.isEmpty { return rest }
        }
        return trimmed
    }
}
