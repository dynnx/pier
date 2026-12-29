import Foundation

/// A TV channel made from a person's own titles. What runs when is worked out from what is saved and the time alone, so every device with the
/// channel shows the same minute of the same title. The same sums as `app/src/lib/own-channels/schedule.ts`: change them together.
/// All times are UTC milliseconds.
struct OwnChannel: Codable, Hashable, Identifiable, Sendable {
    /// Short names: a channel travels between devices in one value of at most 64 KB.
    struct Item: Codable, Hashable, Sendable {
        /// Title, "movie" or "series", and name.
        var i: String, t: String, n: String
        /// Poster, left out when it can be told from the id.
        var p: String?
        /// Minutes. `g` is 1 when they are a guess.
        var m: Int
        var g: Int?
        /// Season and how many of its episodes there are.
        var e: [[Int]]?
        /// The episode this show goes on with, when the channel was changed while it ran.
        var o: Int?

        var isSeries: Bool { t == "series" }
        var episodes: Int { isSeries ? (e ?? []).reduce(0) { $0 + $1[1] } : 1 }
        func episode(_ index: Int) -> (season: Int, episode: Int) {
            var left = index
            for row in e ?? [] {
                if left < row[1] { return (row[0], left + 1) }
                left -= row[1]
            }
            return (1, 1)
        }
        var poster: String? { p ?? (i.wholeMatch(of: #/tt\d+/#) != nil ? "https://images.metahub.space/poster/medium/\(i)/img" : nil) }
    }
    /// From `since` on this is what runs, until a later one begins.
    struct Lineup: Codable, Hashable, Sendable {
        var since: Int
        /// "mixed" or "order".
        var order: String
        var items: [Item]
        /// Where in the order it starts, in minutes.
        var from: Int?
        /// When the titles were last looked up.
        var made: Int?
    }
    struct Source: Codable, Hashable, Sendable { var kind: String, list: String? = nil }

    var id: String
    var name: String
    var seed: Int
    /// What is watched on it counts as watched and goes to Continue Watching.
    var count: Bool
    var source: Source
    var seen: String?
    var lineups: [Lineup]
    /// When a person or a follow-up last changed it.
    var at: Int

    struct Slot: Hashable, Sendable {
        var start: Int, end: Int, item: Item, season: Int?, episode: Int?

        var episodeLabel: String { season.map { "S\($0) E\(episode ?? 1)" } ?? "" }
        var title: String { season == nil ? item.n : item.n + " · " + episodeLabel }
        var starts: Date { Date(timeIntervalSince1970: Double(start) / 1000) }
        var ends: Date { Date(timeIntervalSince1970: Double(end) / 1000) }
        func progress(at now: Date) -> Double { min(1, max(0, now.timeIntervalSince(starts) / max(1, ends.timeIntervalSince(starts)))) }
    }

    static let maxTitles = 100, maxChannels = 12
    private static let minute = 60_000, always = Int.min / 4

    /// Before the first one that is it too: the device that made it may have had a clock that runs ahead.
    func lineup(at time: Int) -> Lineup? { lineups.last { $0.since <= time } ?? lineups.first }

    func slots(from: Int, to: Int) -> [Slot] {
        var out: [Slot] = []
        for (index, lineup) in lineups.enumerated() {
            let until = index + 1 < lineups.count ? lineups[index + 1].since : Int.max
            Self.run(lineup, seed: seed, from: from, to: min(to, until), since: index == 0 ? Self.always : lineup.since) { slot, _ in
                out.append(slot)
                out[out.count - 1].end = min(slot.end, until)
                return true
            }
        }
        return out
    }
    func slot(at time: Int) -> Slot? { slots(from: time, to: time + 1).first }
    func slot(after slot: Slot) -> Slot? { self.slot(at: slot.end) }

    /// The slots of one lineup that touch `from`…`to`, as if no other one followed. `each` says whether to go on.
    private static func run(_ lineup: Lineup, seed: Int, from: Int, to: Int, since: Int, each: (Slot, Int) -> Bool) {
        let items = lineup.items.filter { $0.m > 0 && $0.episodes > 0 }
        let mixed = lineup.order == "mixed" ? Mixed(items, seed: seed) : nil
        let minutes = mixed?.minutes ?? items.reduce(0) { $0 + $1.m * $1.episodes }
        guard minutes > 0 else { return }
        let zero = lineup.since - (lineup.from ?? 0) * minute, length = minutes * minute, wanted = max(from, since)
        var round = (wanted - zero).floored(by: length)
        while true {
            var at = zero + round * length
            guard at < to else { return }
            if let mixed {
                for (item, nth) in mixed.round(round) {
                    let start = at
                    at += item.m * minute
                    if start >= to { return }
                    if at <= wanted { continue }
                    let count = item.episodes, index = (((item.o ?? 0) + nth) % count + count) % count
                    if !each(slot(item, start, index), index) { return }
                }
            } else {
                for item in items {
                    let long = item.m * minute, count = item.episodes
                    var nth = max(0, (wanted - at).floored(by: long))
                    while nth < count {
                        let start = at + nth * long
                        if start >= to { return }
                        if !each(slot(item, start, nth), nth) { return }
                        nth += 1
                    }
                    at += long * count
                }
            }
            round += 1
        }
    }
    private static func slot(_ item: Item, _ start: Int, _ nth: Int) -> Slot {
        let episode = item.isSeries ? item.episode(nth) : nil
        return Slot(start: start, end: start + item.m * minute, item: item, season: episode?.season, episode: episode?.episode)
    }

    /// The lineup for changed titles. It begins when what runs at `now` is over, and every show goes on with the episode after the last one it had.
    func carriedOver(_ now: Int, order: String, items next: [Item]) -> Lineup {
        guard let lineup = lineup(at: now), let slot = slot(at: now) else { return Lineup(since: now, order: order, items: next, made: now) }
        /// The episode each show would have had next.
        var goesOn: [String: Int] = [:], current: (item: Item, nth: Int)?
        Self.run(lineup, seed: seed, from: slot.start, to: slot.start + 1, since: Self.always) { current = ($0.item, $1); return false }
        if lineup.order == "mixed" {
            let mixed = Mixed(lineup.items.filter { $0.m > 0 && $0.episodes > 0 }, seed: seed), length = mixed.minutes * Self.minute
            let zero = lineup.since - (lineup.from ?? 0) * Self.minute, round = (slot.start - zero).floored(by: length)
            for show in mixed.shows { goesOn[show.i] = (show.o ?? 0) + round * mixed.parts }
            var at = zero + round * length
            for (item, _) in mixed.round(round) {
                if at > slot.start { break }
                if item.isSeries { goesOn[item.i, default: 0] += 1 }
                at += item.m * Self.minute
            }
        } else if let current, current.item.isSeries { goesOn[current.item.i] = current.nth + 1 }
        let items = next.map { was in
            var item = was
            item.o = nil
            let count = max(1, item.episodes), nth = ((goesOn[item.i] ?? 0) % count + count) % count
            if order == "mixed", item.isSeries, nth > 0 { item.o = nth }
            return item
        }
        var from = 0
        if order == "order", let current {
            var before = 0
            for item in items {
                if item.i == current.item.i { from = before + item.m * min(item.episodes, item.isSeries ? current.nth + 1 : 1) }
                before += item.m * item.episodes
            }
            if from >= before { from = 0 }
        }
        return Lineup(since: slot.end, order: order, items: items, from: from > 0 ? from : nil, made: now)
    }

    /// What a person made of it: it begins when the running title is over.
    func changed(_ now: Int, order: String, items: [Item]) -> OwnChannel {
        guard let current = lineup(at: now) else { return self }
        func plain(_ items: [Item]) -> [Item] { items.map { var item = $0; item.o = nil; item.p = nil; return item } }
        var new = self
        new.at = max(now, at + 1)
        if current.order == order, plain(current.items) == plain(items) {
            new.lineups = lineups.filter { $0.since <= current.since }
        } else {
            let next = carriedOver(now, order: order, items: items)
            new.lineups = lineups.filter { $0.since < next.since } + [next]
        }
        return new
    }

    /// Without what is long over, and small enough to go to the other devices: 24 KB, or 32 with what comes as well.
    func tidied(_ now: Int) -> OwnChannel {
        func size(_ value: some Encodable) -> Int { (try? JSONEncoder().encode(value).count) ?? 0 }
        var new = self
        if let i = lineups.lastIndex(where: { $0.since <= now }) { new.lineups = Array(lineups[i...]) }
        guard size(new.lineups) > 24 * 1024 else { return new }
        new.lineups = new.lineups.map { lineup in
            var lineup = lineup
            for i in lineup.items.indices { lineup.items[i].p = nil }
            while size(lineup.items) > 24 * 1024, lineup.items.count > 10 { lineup.items.removeLast(10) }
            return lineup
        }
        // Rather what comes starts now than that a title gets lost.
        while new.lineups.count > 1, size(new.lineups) > 32 * 1024 { new.lineups.removeFirst() }
        return new
    }

    /// Changes when a title comes or goes.
    static func mark(of ids: [String]) -> String {
        var mark: UInt32 = 5381
        for id in ids.sorted(by: { Array($0.utf16).lexicographicallyPrecedes(Array($1.utf16)) }) {
            for unit in Array(id.utf16) + [0] { mark = (mark &* 33) ^ UInt32(unit) }
        }
        return "\(ids.count)-" + String(mark, radix: 36)
    }
    static func newID() -> String { "c" + String(UInt32.random(in: 0...UInt32.max), radix: 36) + String(UInt32.random(in: 0...UInt32.max), radix: 36) }

    /// The rounds of a mixed channel: in each every film once, every show once in each part of it.
    private struct Mixed {
        let films: [Item], shows: [Item], parts: Int, minutes: Int, seed: UInt32

        init(_ items: [Item], seed: Int) {
            films = items.filter { !$0.isSeries }
            shows = items.filter(\.isSeries)
            parts = shows.isEmpty ? 1 : min(6, max(1, (films.count + shows.count - 1) / shows.count))
            minutes = films.reduce(0) { $0 + $1.m } + shows.reduce(0) { $0 + $1.m } * parts
            self.seed = UInt32(truncatingIfNeeded: seed)
        }

        private func plain(_ round: Int, _ part: Int, _ films: [Item]) -> [Item] {
            Self.shuffled(shows + films[(films.count * part / parts)..<(films.count * (part + 1) / parts)], Self.mix(seed, round, part))
        }
        func round(_ round: Int) -> [(item: Item, nth: Int)] {
            let mine = Self.shuffled(films, Self.mix(seed, round, 97))
            // Changing the first two places never touches the last of a part, so the one before can be worked out alone.
            var last = round > 0 ? plain(round - 1, parts - 1, Self.shuffled(films, Self.mix(seed, round - 1, 97))).last?.i : nil
            var out: [(Item, Int)] = []
            for part in 0..<parts {
                var items = plain(round, part, mine)
                if items.count > 2, items[0].i == last { items.swapAt(0, 1) }
                last = items.last?.i
                for item in items { out.append((item, round * parts + part)) }
            }
            return out
        }

        private static func mix(_ seed: UInt32, _ a: Int, _ b: Int) -> UInt32 {
            ((seed ^ (UInt32(truncatingIfNeeded: a + 1) &* 0x9e37_79b1)) &* 0x85eb_ca6b) ^ (UInt32(truncatingIfNeeded: b + 1) &* 0xc2b2_ae35)
        }
        /// Same order on every device (mulberry32).
        private static func shuffled(_ all: [Item], _ seed: UInt32) -> [Item] {
            var out = all, a = seed, i = all.count - 1
            while i > 0 {
                a = a &+ 0x6d2b_79f5
                var t = (a ^ (a >> 15)) &* (a | 1)
                t ^= t &+ ((t ^ (t >> 7)) &* (t | 61))
                out.swapAt(i, Int((UInt64(t ^ (t >> 14)) * UInt64(i + 1)) >> 32))
                i -= 1
            }
            return out
        }
    }
}

extension Int {
    /// Division that goes down, also below zero.
    fileprivate func floored(by n: Int) -> Int { self >= 0 ? self / n : -((n - 1 - self) / n) }
}

// MARK: - A title for a channel

extension OwnChannel.Item {
    /// `minutes`: how long the film or an episode is, when somebody says so. `seasons`: the season of every episode that is out. Nil for a show without any.
    init?(id: String, isMovie: Bool, name: String, poster: String?, minutes: Double?, seasons: [Int], isAnime: Bool) {
        let known = minutes.map { Int($0.rounded()) }.flatMap { (2...600).contains($0) ? $0 : nil }
        self.init(i: id, t: isMovie ? "movie" : "series", n: name.isEmpty ? id : name, m: known ?? (isMovie ? 110 : isAnime ? 24 : 45))
        if let poster, poster.hasPrefix("https://"), id.wholeMatch(of: #/tt\d+/#) == nil { p = poster }
        if known == nil { g = 1 }
        guard !isMovie else { return }
        e = Dictionary(grouping: seasons.filter { $0 > 0 }) { $0 }.map { [$0.key, $0.value.count] }.sorted { $0[0] < $1[0] }
        if e?.isEmpty != false { return nil }
    }
}

// MARK: - What is stored or came from another device

extension OwnChannel {
    /// Nil when it is no channel.
    init?(_ value: LinkValue) {
        guard let rows = value["lineups"]?.array, let id = value["id"]?.string, id.wholeMatch(of: #/[a-z0-9]{4,40}/#) != nil else { return nil }
        var lineups: [Lineup] = []
        for row in rows.suffix(4) {
            guard let since = Self.time(row["since"]), since > (lineups.last?.since ?? 0) else { continue }
            var items: [Item] = [], known: Set<String> = []
            for one in row["items"]?.array ?? [] where items.count < Self.maxTitles {
                if let item = Item(one), known.insert(item.i).inserted { items.append(item) }
            }
            lineups.append(Lineup(since: since, order: row["order"]?.string == "order" ? "order" : "mixed", items: items,
                                  from: Self.whole(row["from"], 1, 1_000_000_000), made: Self.time(row["made"])))
        }
        guard !lineups.isEmpty else { return nil }
        let list = value["source"]?["list"]?.text(200), source = switch value["source"]?["kind"]?.string {
        case "watchlist": Source(kind: "watchlist")
        case "favorites": Source(kind: "favorites")
        case "list" where list != nil: Source(kind: "list", list: list)
        default: Source(kind: "titles")
        }
        self.init(id: id, name: value["name"]?.text(60) ?? "TV", seed: Self.whole(value["seed"], 0, 0xffff_ffff) ?? 1, count: value["count"]?.bool == true,
                  source: source, seen: value["seen"]?.text(40), lineups: lineups, at: Self.time(value["at"]) ?? 1)
    }

    static func whole(_ value: LinkValue?, _ low: Int, _ high: Int) -> Int? {
        guard let n = value?.number, n == n.rounded(), n >= Double(low), n <= Double(high) else { return nil }
        return Int(n)
    }
    /// A moment within some thousand years: the sums below stay far from the largest number.
    private static func time(_ value: LinkValue?) -> Int? { whole(value, 1, 8_640_000_000_000_000) }
}

extension OwnChannel.Item {
    init?(_ value: LinkValue) {
        guard let id = value["i"]?.text(200), let kind = value["t"]?.string, kind == "movie" || kind == "series",
              let minutes = OwnChannel.whole(value["m"], 1, 600) else { return nil }
        self.init(i: id, t: kind, n: value["n"]?.text(200) ?? id, m: minutes)
        if let p = value["p"]?.string, p.count < 400, p.wholeMatch(of: #/https:\/\/[^\s"'()]+/#) != nil { self.p = p }
        if value["g"]?.number == 1 { g = 1 }
        guard kind == "series" else { return }
        var left = 5000, seasons: [[Int]] = []
        for row in (value["e"]?.array ?? []).prefix(80) {
            guard let row = row.array, row.count >= 2, left > 0, let season = OwnChannel.whole(row[0], 0, 10_000),
                  let count = OwnChannel.whole(row[1], 1, 5000) else { continue }
            seasons.append([season, min(left, count)])
            left -= count
        }
        guard !seasons.isEmpty else { return nil }
        e = seasons
        o = OwnChannel.whole(value["o"], 1, 5000)
    }
}
