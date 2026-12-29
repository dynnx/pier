import Foundation

// An older version that is signed out of Stremio, or lost its library, says that everything on it was taken off. Nobody did
// that. Such a batch is held back: nothing is taken off here, nothing goes on to anyone's Stremio account, and nothing is
// sent back. Rules 11 to 13 of tools/parity/KEYS.md; LinkSync calls this from `look` and `merge`; app/src/lib/tv-link/held-batches.ts is the same for the desktop.

/// A removal that is held back.
struct LinkHold: Hashable {
    /// Its own time, as it was sent.
    var at: Double
    /// When it first and last came in here, by this device's clock.
    var seen: Double
    var last: Double

    static let lines = ["watchlist|", "watch|"]
    /// A batch about more titles than this is held, and a smaller one when it would empty a list.
    static let few = 3
    static let kept = 90 * 86_400_000.0
    /// While it still comes in after that it is still ignored, or it would win in the end. This long without it and it is forgotten.
    static let quiet = 30 * 86_400_000.0

    static func covers(_ key: String) -> Bool { lines.contains { key.hasPrefix($0) } }
    /// The title a key is about. Its place and its bookmark are one title.
    static func title(_ key: String) -> String { String(named(key).drop { $0 != "|" }.dropFirst()) }
    /// The same within its list: all episodes of a series are one place.
    static func named(_ key: String) -> String { key.hasPrefix("watch|") ? "watch|" + key.dropFirst(6).prefix(upTo: key.dropFirst(6).lastIndex(of: "|") ?? key.endIndex) : key }

    static func read(_ raw: LinkValue?) -> [String: LinkHold] {
        (raw?.object ?? [:]).compactMapValues { row in
            guard let at = row["at"]?.number, let seen = row["seen"]?.number else { return nil }
            return LinkHold(at: at, seen: seen, last: row["last"]?.number ?? seen)
        }
    }
    static func value(_ held: [String: LinkHold]) -> LinkValue {
        .object(held.mapValues { .object(["at": .number($0.at), "seen": .number($0.seen), "last": .number($0.last)]) })
    }

    /// When each title of the lists last had something there.
    private static func present(_ items: [String: LinkItem]) -> [String: Double] {
        items.reduce(into: [:]) { out, row in
            if covers(row.key), !row.value.v.isNull { out[named(row.key)] = max(out[named(row.key)] ?? 0, row.value.at) }
        }
    }

    /// What came in, without what is held back.
    @MainActor static func sift(_ incoming: [String: LinkItem], _ held: inout [String: LinkHold], _ book: LinkBook, now: Double) -> [String: LinkItem] {
        var out = incoming, batches: [Double: [String]] = [:]
        for (key, item) in incoming where covers(key) {
            guard item.v.isNull, !item.byHand else {
                // Somebody did something with it since, or says that it was meant.
                if let hold = held[key], item.told > hold.at || (item.v.isNull && item.told == hold.at) { held[key] = nil }
                continue
            }
            batches[item.told, default: []].append(key)
        }
        // What is here before this round: a title that comes in with it doesn't keep a list from being emptied.
        let here = batches.isEmpty ? [:] : present(book.items), later = here.merging(batches.isEmpty ? [:] : present(incoming)) { max($0, $1) }
        for (at, keys) in batches {
            let time = incoming[keys[0]]!.at
            // The next episode takes the place of the one before it: the title is still there, so that is no removal.
            let titles = Set(keys.filter { later[named($0)] != time }.map(title))
            let going = keys.filter { (later[named($0)] ?? 0) < time }, names = Set(going.map(named))
            let empties = lines.contains { line in
                let all = here.keys.filter { $0.hasPrefix(line) }
                return all.count > 1 && all.allSatisfy(names.contains)
            }
            let isBatch = titles.count > few || (titles.count > 1 && empties) || held.values.contains { $0.at == at }
            for key in keys where !isBatch || !names.contains(named(key)) {
                if let hold = held[key], hold.at < at { held[key] = nil }
            }
            guard isBatch else { continue }
            for key in going where (book.items[key]?.at ?? 0) < time {
                out[key] = nil
                if held[key]?.at != at { held[key] = LinkHold(at: at, seen: now, last: now) }
                // Written down once a day at most.
                else if abs(now - held[key]!.last) > 86_400_000 { held[key]!.last = now }
            }
        }
        for (key, hold) in held where now - hold.seen > kept && now - hold.last > quiet { held[key] = nil }
        return out
    }
}
