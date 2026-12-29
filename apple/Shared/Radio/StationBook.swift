import Foundation

/// A person's radio stations as they are kept: favorites, which travel, and what was played last, which doesn't.
struct StationBook: Codable, Equatable {
    static let prefix = "radio|"
    static let recentsKept = 24
    private static let goneKept = 2000

    private(set) var favorites: [Station] = []
    private(set) var recents: [Station] = []
    /// What somebody took off here and the file on GitHub does not say yet.
    private(set) var gone: [String: Double] = [:]
    /// What the file said last. Nil before the first round.
    private(set) var known: OwnLines.Known?

    init() {}
    init(from decoder: Decoder) throws {
        let value = try LinkValue(from: decoder)
        guard let rows = value["favorites"]?.array else { throw DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "no favorites")) }
        favorites = rows.compactMap(Station.init(kept:))
        recents = (value["recents"]?.array ?? []).compactMap(Station.init(kept:))
        gone = (value["gone"]?.object ?? [:]).compactMapValues(\.number)
        known = value["known"]?.object.map(OwnLines.known)
    }

    func isFavorite(_ id: String) -> Bool { favorites.contains { $0.id == id } }
    func station(_ id: String) -> Station? { favorites.first { $0.id == id } ?? recents.first { $0.id == id } }

    mutating func toggle(_ station: Station, now: Double) {
        if isFavorite(station.id) {
            favorites.removeAll { $0.id == station.id }
            gone[station.id] = now
            if gone.count > Self.goneKept { gone = Dictionary(uniqueKeysWithValues: gone.sorted { $0.value > $1.value }.prefix(Self.goneKept).map { ($0.key, $0.value) }) }
        } else {
            var station = station
            station.at = now
            favorites.insert(station, at: 0)
        }
    }

    mutating func remember(_ station: Station, now: Double) {
        var station = station
        station.at = now
        recents = Array(([station] + recents.filter { $0.id != station.id }).prefix(Self.recentsKept))
    }
    mutating func forgetRecents() { recents = [] }

    /// Where the directory says that the saved stations are now: a stream moves now and then. The rest stays as it was saved, or two devices would keep
    /// telling each other a new name.
    mutating func refresh(_ fresh: [Station]) {
        let now = Dictionary(fresh.map { ($0.id, $0) }) { a, _ in a }
        func moved(_ held: Station) -> Station {
            guard let new = now[held.id] else { return held }
            var held = held
            held.url = new.url
            held.isPlayable = new.isPlayable
            if !new.logo.isEmpty { held.logo = new.logo }
            return held
        }
        favorites = favorites.map(moved)
        recents = recents.map(moved)
    }

    /// Adds up the favorites here and the ones in the file; gives what the file is missing.
    mutating func round(_ file: [String: LinkItem]) -> [String: LinkItem] {
        let p = Self.prefix
        let local = Dictionary(favorites.compactMap { one in one.line.map { (p + one.id, LinkItem(at: one.at, v: $0)) } }) { a, _ in a }
        let mine = Dictionary(uniqueKeysWithValues: gone.map { (p + $0.key, $0.value) })
        var round = OwnLines.round(p, file, local: local, known: known, gone: mine)
        if round.stopped { round = OwnLines.round(p, file, local: local, known: known, gone: mine, hold: true) }

        var held = Dictionary(favorites.map { ($0.id, $0) }) { a, _ in a }
        for (key, item) in round.take {
            let id = String(key.dropFirst(p.count))
            if item.v.isNull { held[id] = nil; continue }
            guard Station.isID(id), id == id.lowercased(), let line = Station.line(item.v) else { continue }
            let old = held[id]
            var new = Station(id: id, name: line["name"]?.string ?? "", url: old?.url ?? "", logo: old?.logo ?? "", country: line["country"]?.string ?? "",
                              language: line["language"]?.string ?? "", tags: (line["tags"]?.array ?? []).compactMap(\.string), at: item.at)
            new.isPlayable = old?.isPlayable ?? true
            held[id] = new
        }
        if !round.take.isEmpty { favorites = held.values.sorted { ($0.at, $1.id) > ($1.at, $0.id) } }

        var next: OwnLines.Known = [:]
        for (key, at) in round.at.merging(round.take.mapValues(\.at), uniquingKeysWith: { $1 }) {
            let said = (round.news[key] ?? file[key])?.v
            if let now = held[String(key.dropFirst(p.count))]?.line { next[key] = .init(at: at, v: now) } else if said?.isNull == true { next[key] = .init(at: at, v: nil) }
        }
        known = next
        gone = Dictionary(uniqueKeysWithValues: round.gone.map { (String($0.key.dropFirst(p.count)), $0.value) })
        return round.news
    }
}
