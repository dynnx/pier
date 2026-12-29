import Foundation

/// The one name every Pier app knows a book by, in the sync file only: `gutenberg:1342`. Each app keeps its own ids and
/// translates them here. A book that can't be named for certain is not told to anybody (tools/parity/KEYS.md, "books").
enum BookNames {
    enum Library: String, CaseIterable, Sendable { case gutenberg, archive, unglue, openlibrary, anilist, ln }

    /// `plugin` is an LNReader add-on's id in its own list, without anything this app puts in front.
    static func shared(_ library: Library, item: String, plugin: String? = nil) -> String? {
        let name: String
        switch library {
        case .gutenberg, .unglue, .anilist:
            guard isNumber(item) else { return nil }
            name = item
        case .archive:
            guard matches(item, "[A-Za-z0-9._-]+") else { return nil }
            name = item
        case .openlibrary:
            let work = item.hasPrefix("/works/") ? String(item.dropFirst(7)) : item
            guard matches(work, "OL[0-9]+W") else { return nil }
            name = work
        case .ln:
            guard let plugin, matches(plugin, "[A-Za-z0-9._-]+"), isPath(item) else { return nil }
            name = plugin + ":" + item
        }
        let whole = library.rawValue + ":" + name
        return whole.count <= 200 ? whole : nil
    }

    /// The parts of a shared name, or nil when it isn't one: what comes from another device is checked the same way.
    static func parts(_ name: String) -> (library: Library, plugin: String?, item: String)? {
        guard let colon = name.firstIndex(of: ":"), let library = Library(rawValue: String(name[..<colon])) else { return nil }
        var item = String(name[name.index(after: colon)...]), plugin: String?
        if library == .ln {
            guard let next = item.firstIndex(of: ":") else { return nil }
            plugin = String(item[..<next])
            item = String(item[item.index(after: next)...])
        }
        return shared(library, item: item, plugin: plugin) == name ? (library, plugin, item) : nil
    }

    /// How far a book was read, of the whole book, and when.
    struct Place: Equatable, Sendable { var fraction, at: Double }
    /// The newer place wins, and in the same moment the one here. A book never jumps back to its start by itself.
    static func newer(_ incoming: Place, than held: Place?) -> Place? {
        guard incoming.fraction > 0, incoming.fraction <= 1 else { return held }
        guard let held else { return incoming }
        return incoming.at > held.at ? incoming : held
    }

    private static func isNumber(_ text: String) -> Bool { matches(text, "[1-9][0-9]*") }
    private static func matches(_ text: String, _ pattern: String) -> Bool { text.range(of: "\\A(?:\(pattern))\\z", options: .regularExpression) != nil }

    /// A path inside the add-on's own site. One that names a site, or carries something like a sign-in, stays here.
    private static func isPath(_ text: String) -> Bool {
        guard !text.isEmpty, !text.contains("|"), !text.hasPrefix("//") else { return false }
        let small = text.lowercased()
        guard !small.contains("://"), !small.contains("%3a%2f%2f") else { return false }
        let secret = ["key", "token", "auth", "pass", "secret", "session", "sig"]
        // Everything after the first "?" or "#", and what follows a ";" too: some sites put parameters there.
        let asked = small.split(whereSeparator: { "?#;".contains($0) }).dropFirst().joined(separator: "&")
        return !asked.split(separator: "&").contains { part in
            let name = part.prefix { $0 != "=" }
            let plain = String(name).removingPercentEncoding ?? String(name)
            return secret.contains { plain.contains($0) }
        }
    }
}
