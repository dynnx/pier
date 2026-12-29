import Foundation

/// The ids of an M3U playlist's live channels. The parser numbers every entry by its place in the file, so one channel
/// added at the top gave all others a new id, and favourites, pins and planned recordings lost theirs. Here each gets
/// "<playlist>::<tvg-id>::<name>::#<n>", or "<playlist>::<name>::#<n>" without a tvg-id, counted only among channels that
/// have both the same: SD, HD and 4K often share one tvg-id, and one more of them must not move the others.
/// Xtream channels ("<playlist>::xt::<stream>") and movies and series keep the id they have.
enum IPTVChannelIDs {
    struct Numbered: Sendable {
        var channels: [IPTVChannel]
        /// Where each channel stood in the file, as its old id said; its place among the live channels when that isn't known.
        var places: [Int]
        /// False for a list that already had new ids: its places are not those of the file.
        var hasPlaces = false
        /// What the parser called each channel, which is what the old ids go by.
        var keys: [String]
    }

    /// What was saved under an old id. The name and address are there for favourites, history and planned shows.
    struct Saved: Hashable, Sendable {
        var name: String?
        var url: String?
    }

    /// `live`: the live channels of one playlist, in its order.
    static func number(_ live: [IPTVChannel]) -> Numbered {
        var counts: [String: Int] = [:]
        var out = Numbered(channels: live, places: Array(live.indices), keys: live.map { $0.tvgID ?? $0.name })
        for index in live.indices {
            guard let old = old(live[index].id) else { continue }
            let name = live[index].name, base = old.key == name || old.key == "ch" ? old.key : "\(old.key)::\(name)"
            let n = counts[base, default: 0] + 1
            counts[base] = n
            out.channels[index].id = "\(old.playlist)::\(base)::#\(n)"
            out.places[index] = old.place
            out.keys[index] = old.key
            out.hasPlaces = true
        }
        return out
    }

    /// The parts of an id with a place in the file, or nil for any other.
    static func old(_ id: String) -> (playlist: String, key: String, place: Int)? {
        guard let first = id.range(of: "::"), let last = id.range(of: "::", options: .backwards), first.upperBound <= last.lowerBound,
              let place = Int(id[last.upperBound...]), place >= 0 else { return nil }
        let key = String(id[first.upperBound..<last.lowerBound])
        // An Xtream stream's own number.
        if key == "xt" { return nil }
        // Without a name the parser made one from the place.
        return (String(id[..<first.lowerBound]), key == "ch-\(place)" ? "ch" : key, place)
    }

    /// The id each saved one has now, for those that need another and whose channel is still there. A new id needs one when it is
    /// gone from the list, or when its address is at another channel of the same name.
    /// `isSame`: `list` is the very list the old ids came from, out of the cache.
    static func renames(_ saved: [String: Saved], in list: Numbered, isSame: Bool) -> [String: String] {
        guard !saved.isEmpty else { return [:] }
        var byKey: [String: [Int]] = [:], byBase: [String: [Int]] = [:], byAddress: [String: [Int]] = [:]
        let wanted = saved.compactMap { id, saved in old(id).map { (id: id, saved: saved, key: $0.key, place: $0.place) } }
        let numbered = saved.compactMap { id, saved in base(id).map { (id: id, saved: saved, base: $0) } }
        let keys = Set(wanted.map(\.key)), bases = Set(numbered.map(\.base)), addresses = Set(saved.values.compactMap(\.url)).subtracting([""])
        for (index, channel) in list.channels.enumerated() {
            if keys.contains(list.keys[index]) { byKey[list.keys[index], default: []].append(index) }
            if !bases.isEmpty, let base = base(channel.id), bases.contains(base) { byBase[base, default: []].append(index) }
            if addresses.contains(channel.url) { byAddress[channel.url, default: []].append(index) }
        }
        var out: [String: String] = [:]
        for one in wanted {
            let same = byKey[one.key] ?? []
            func nearest(_ rows: [Int]) -> Int? {
                guard rows.count > 1 else { return rows.first }
                // Without the places of the file any of them would be a guess. The next download has them.
                return list.hasPlaces ? rows.min { (abs(list.places[$0] - one.place), $0) < (abs(list.places[$1] - one.place), $1) } : nil
            }
            let found: Int?
            if isSame, list.hasPlaces, let exact = same.first(where: { list.places[$0] == one.place }) {
                found = exact
            } else {
                let named = one.saved.name.map { name in same.filter { list.channels[$0].name == name } } ?? []
                let addressed = one.saved.url.flatMap { byAddress[$0] } ?? []
                if named.count == 1 { found = named[0] }
                else if let both = named.first(where: addressed.contains) { found = both }
                else if named.isEmpty, addressed.count == 1 { found = addressed[0] }
                // Several with its key and none with its name: which one it was can't be told.
                else if named.isEmpty, one.saved.name != nil, same.count > 1 { found = nil }
                else { found = nearest(named.isEmpty ? same : named) }
            }
            if let found { out[one.id] = list.channels[found].id }
        }
        for one in numbered {
            let same = byBase[one.base] ?? [], addressed = one.saved.url.flatMap { byAddress[$0] } ?? []
            let at = same.first { list.channels[$0].id == one.id }
            if let at, addressed.contains(at) { continue }
            let both = same.filter(addressed.contains)
            let found = both.count == 1 ? both[0] : at ?? (addressed.count == 1 ? addressed[0] : same.last)
            if let found, list.channels[found].id != one.id { out[one.id] = list.channels[found].id }
        }
        return out
    }

    static func isNumbered(_ id: String) -> Bool { base(id) != nil }

    /// A new id without its number.
    private static func base(_ id: String) -> String? {
        guard let first = id.range(of: "::"), let last = id.range(of: "::#", options: .backwards), first.upperBound <= last.lowerBound,
              Int(id[last.upperBound...]) != nil else { return nil }
        return String(id[first.upperBound..<last.lowerBound])
    }

    // MARK: Saved things under their new ids

    /// Renames each and keeps the first of two that have become the same.
    static func renamed<Item>(_ items: [Item], id: (Item) -> String, _ rename: (Item) -> Item) -> [Item] {
        var seen = Set<String>()
        return items.map(rename).filter { seen.insert(id($0)).inserted }
    }
    static func renamed(_ ids: [String], _ map: [String: String]) -> [String] { renamed(ids, id: { $0 }) { map[$0] ?? $0 } }
    /// The plays of two that have become the same count together.
    static func renamed(_ stats: [IPTVChannelStat], _ map: [String: String]) -> [IPTVChannelStat] {
        var out: [IPTVChannelStat] = [], place: [String: Int] = [:]
        for var stat in stats {
            stat.id = map[stat.id] ?? stat.id
            if let at = place[stat.id] {
                out[at].count += stat.count
                out[at].lastAt = max(out[at].lastAt, stat.lastAt)
            } else {
                place[stat.id] = out.count
                out.append(stat)
            }
        }
        return out
    }
    /// Keys that start with a channel's id: "<channel>|<start>" or "<channel>|<title>".
    static func renamed(key: String, _ map: [String: String]) -> String {
        // A channel's name can hold a "|" too.
        guard let bar = key.range(of: "|", options: .backwards), let new = map[String(key[..<bar.lowerBound])] else { return key }
        return new + key[bar.lowerBound...]
    }
    /// The channel in such a key.
    static func channel(inKey key: String) -> String? { key.range(of: "|", options: .backwards).map { String(key[..<$0.lowerBound]) } }
}
