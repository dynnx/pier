import Foundation

/// One series of Continue reading. Only for showing: every copy keeps its own place in the library.
struct ReadingCard {
    /// The place to go on at.
    var entry: MangaProgressEntry
    /// The AniList title it is known to be.
    var anilistID: Int?
    /// The newest place of each copy that is a series of its own but for its name.
    var heads: [MangaProgressEntry]
    /// Whether it stands for copies that only have their name in common, hidden ones too.
    var isJoined = false

    /// The copy read last may have come without a cover. Only the card borrows one, never the place itself.
    var cover: URL? { entry.cover ?? heads.lazy.compactMap(\.cover).first }
}

/// What is known of the titles the cards are made of.
struct ReadingNames {
    /// The AniList title a copy is matched to.
    var anilistID: (String) -> Int? = { _ in nil }
    /// The matches of all titles, also of those that aren't being read.
    var linked: [(id: String, anilistID: Int)] = []
    /// The main names of all AniList titles there are: read, followed, matched or on a list.
    var titles: [(anilistID: Int, title: String)] = []
    /// What the reader's own list has of an AniList title.
    var listed: (Int) -> AniListEntry? = { _ in nil }
    /// Whether a copy was hidden by the X of the card it was joined to, and not read since.
    var isHidden: (MangaProgressEntry) -> Bool = { _ in false }
    /// Whether the viewer said that a copy is not on AniList.
    var isNotListed: (String) -> Bool = { _ in false }
    /// Whether a title is a comic. Nil when nobody can say.
    var isComic: (String) -> Bool? = { _ in false }
}

@MainActor
extension ReadingCard {
    /// One card per series, newest first. Copies matched to one AniList title are one series. A copy nobody has matched joins by its
    /// main name only. A card too many is a small fault and a manga that is hidden a big one, so whatever is in doubt stays apart: another
    /// manga of that name, two titles of one source, comics and anything finished (BUG 992).
    static func cards(_ places: [MangaProgressEntry], _ names: ReadingNames) -> [ReadingCard] {
        var seen = Set<String>()
        var cards = places.sorted { $0.updatedAt > $1.updatedAt }.compactMap { entry -> ReadingCard? in
            let al = names.anilistID(entry.id)
            guard seen.insert(al.map { "a:\($0)" } ?? entry.id).inserted else { return nil }
            return ReadingCard(entry: entry, anilistID: al, heads: [entry])
        }
        var copies: [String: [Int]] = [:]
        for (i, card) in cards.enumerated() { copies[written(card.entry.title), default: []].append(i) }
        // Under a match, the older places count too: their names, their sources and whether they are finished.
        let known = Dictionary(grouping: places.compactMap { place in names.anilistID(place.id).map { (al: $0, place: place) } }) { $0.al }.mapValues { $0.map(\.place) }

        var main: [String: Set<Int>] = [:]
        for (al, places) in known { for place in places { main[written(place.title), default: []].insert(al) } }
        for one in names.titles { main[written(one.title), default: []].insert(one.anilistID) }
        let held = Dictionary(grouping: names.linked) { $0.anilistID }.mapValues { $0.map(\.id) }
        let owners = Dictionary(cards.enumerated().compactMap { i, card in card.anilistID.map { ($0, i) } }) { a, _ in a }

        // Copies by the card they would go on: that of the AniList title of their name, or the first of them.
        var groups: [Int: (al: Int?, loose: [Int])] = [:]
        for (name, all) in copies {
            let loose = all.filter { cards[$0].anilistID == nil && names.isComic(cards[$0].entry.id) == false }
            let titles = main[name] ?? []
            // A name of signs only says too little.
            guard !loose.isEmpty, titles.count < 2, !AniListEntry.key(cards[loose[0]].entry.title).isEmpty else { continue }
            // One AniList title can have copies under two names.
            groups[titles.first.flatMap { owners[$0] } ?? loose[0], default: (titles.first, [])].loose += loose
        }
        var gone = Set<Int>()
        for (first, group) in groups {
            let hasOwner = cards[first].anilistID != nil, al = group.al
            guard hasOwner || group.loose.count > 1 else { continue }
            let joined = group.loose.map { cards[$0].entry }, ofOwner = hasOwner ? al.flatMap { known[$0] } ?? [] : []
            guard !hasTwoInOneSource(joined.map(\.id)), !isElsewhere(joined.map(\.id), than: ofOwner.map(\.id) + (hasOwner ? al.flatMap { held[$0] } ?? [] : [])),
                  !ofOwner.contains(where: { names.isComic($0.id) == true }),
                  // Then it isn't the AniList title of that name.
                  al == nil || !joined.contains(where: { names.isNotListed($0.id) }) else { continue }
            let listed = al.flatMap(names.listed)
            guard !(ofOwner + joined).contains(where: { isFinished($0, listed) }) else { continue }
            cards[first].heads = (hasOwner ? [cards[first].entry] : []) + joined
            cards[first].isJoined = true
            gone.formUnion(group.loose.filter { $0 != first })
        }
        return cards.enumerated().compactMap { at, card in
            var card = card
            card.heads.removeAll(where: names.isHidden)
            guard !gone.contains(at), !card.heads.isEmpty else { return nil }
            card.entry = place(of: card.heads)
            return card
        }.sorted { $0.entry.updatedAt > $1.entry.updatedAt }
    }

    /// Takes the card off the row. Only the copy it shows is deleted, on every device, as the X of that copy alone always did: another one
    /// may be finished on a computer, which this Apple TV isn't told. The others are hidden here until they are read again, or the next
    /// one would come up in its stead, and so is AniList's word on the title. Read chapters stay ticked.
    func remove(_ given: [AniListEntry]? = nil) {
        let lists = given ?? AniListLibrary.shared.manga, library = MangaLibraryStore.shared, tracking = MangaTracking.shared
        if isJoined {
            let others = Set(heads.map { tracking.series($0.id) }).subtracting([tracking.series(entry.id)])
            let places = library.history.filter { others.contains(tracking.series($0.id)) }
            library.removeFromHistory(entry.id)
            Self.hide(places)
        } else {
            library.removeFromHistory(entry.id)
        }
        // AniList's card goes by the main name only if nobody has matched any copy: a matched title may not be on the list, and another
        // manga of that name be on it.
        let known = isJoined ? anilistID : tracking.anilistID(entry.id), name = Self.written(entry.title)
        let hidden = lists.first { one in
            if let known { return one.id == known }
            return isJoined && Self.written(one.title) == name
        }
        if let hidden { AniListLibrary.shared.hide(hidden) }
    }
    private static func hide(_ places: [MangaProgressEntry]) {
        let now = Date().timeIntervalSince1970
        var hidden = AppSettings.shared[.mangaHiddenCopies]
        // The clock of the device it was read on may be ahead.
        for place in places { hidden[place.id] = max(now, place.updatedAt.timeIntervalSince1970) }
        // Those that are gone or were read again need no word.
        let last = Dictionary(MangaLibraryStore.shared.history.map { ($0.id, $0.updatedAt.timeIntervalSince1970) }) { a, _ in a }
        hidden = hidden.filter { id, at in last[id].map { $0 <= at } ?? false }
        if hidden.count > 300 { hidden = Dictionary(uniqueKeysWithValues: hidden.sorted { $0.value > $1.value }.prefix(300).map { ($0.key, $0.value) }) }
        if hidden != AppSettings.shared[.mangaHiddenCopies] { AppSettings.shared[.mangaHiddenCopies] = hidden }
    }

    /// The place read last. One without a chapter says nothing.
    private static func place(of heads: [MangaProgressEntry]) -> MangaProgressEntry {
        let sorted = heads.sorted { $0.updatedAt > $1.updatedAt }
        return sorted.first { !$0.chapterID.isEmpty || $0.chapterNumber != nil } ?? sorted[0]
    }

    /// What this Apple TV knows to be finished. It isn't told of the marks of other devices, only that a chapter was read to its end, and
    /// that isn't enough: another one may come next week.
    private static func isFinished(_ entry: MangaProgressEntry, _ listed: AniListEntry?) -> Bool {
        guard let listed else { return false }
        if listed.status == .completed { return true }
        guard entry.completed, listed.mediaStatus == "FINISHED", let total = listed.total, total > 0 else { return false }
        return chapter(entry) >= Double(total)
    }
    /// The series that are read to their end, as far as this Apple TV knows, each at the place read last.
    static func finished() -> [(anilistID: Int, place: MangaProgressEntry)] {
        let names = ReadingNames.current()
        return cards(MangaLibraryStore.shared.history, names).compactMap { card in
            guard let id = card.anilistID, names.isComic(card.entry.id) != true, isFinished(card.entry, names.listed(id)) else { return nil }
            return (id, card.entry)
        }
    }

    static func chapter(_ entry: MangaProgressEntry) -> Double { entry.chapterNumber.flatMap(Double.init) ?? 0 }

    // MARK: Sources

    /// The source a copy is in and its id there. A server is as many sources as it has extensions.
    private static func copy(_ id: String) -> (source: String, manga: String)? {
        guard let routed = MangaID.route(id), !routed.server.isEmpty else { return nil }
        guard let parts = MangaID.decodeManga(routed.local) else { return (routed.server, routed.local) }
        return (MangaID.qualify(routed.server, parts.source), parts.manga)
    }
    private static func bySource(_ ids: [String]) -> [String: Set<String>] {
        ids.compactMap(copy).reduce(into: [:]) { $0[$1.source, default: []].insert($1.manga) }
    }
    /// Two titles of one source are two manga, whatever they are called.
    private static func hasTwoInOneSource(_ ids: [String]) -> Bool { bySource(ids).values.contains { $0.count > 1 } }
    /// Whether a source that is known to have the title under one id has one of these under another.
    private static func isElsewhere(_ ids: [String], than known: [String]) -> Bool {
        let held = bySource(known)
        return ids.compactMap(copy).contains { held[$0.source]?.contains($0.manga) == false }
    }

    // MARK: Names

    /// A name as it is written, but for case, spaces and wide letters. Unlike `AniListEntry.key` it keeps vowel signs, "!!" beside "!!!"
    /// and "×××", which are all that tells some manga apart.
    static func written(_ title: String) -> String {
        if let held = names[title] { return held }
        let name = write(title)
        if names.count > 20_000 { names = [:] }
        names[title] = name
        return name
    }
    /// The row is made again with every change, from thousands of titles.
    private static var names: [String: String] = [:]
    private static func write(_ title: String) -> String {
        var out = "", wide = String.UnicodeScalarView()
        func close() {
            if !wide.isEmpty { out += String(wide).precomposedStringWithCompatibilityMapping; wide = .init() }
        }
        for scalar in title.unicodeScalars {
            if (0xFF00...0xFFEF).contains(scalar.value) { wide.append(scalar) } else { close(); out.unicodeScalars.append(scalar) }
        }
        close()
        let small = out.precomposedStringWithCanonicalMapping.lowercased()
        return String(String.UnicodeScalarView(small.unicodeScalars.filter { !$0.properties.isWhitespace && $0.value != 0xFEFF }))
    }
}

extension ReadingNames {
    /// What this Apple TV knows of the open profile's titles.
    @MainActor
    static func current(_ given: [AniListEntry]? = nil) -> ReadingNames {
        let library = MangaLibraryStore.shared, tracking = MangaTracking.shared, lists = given ?? AniListLibrary.shared.manga
        let linked = tracking.links.compactMap { id, link in link.anilistID.map { (id: id, anilistID: $0) } }
        let hidden = AppSettings.shared[.mangaHiddenCopies]
        let listed = Dictionary(lists.map { ($0.id, $0) }) { a, _ in a }
        return ReadingNames(
            anilistID: { tracking.anilistID($0) },
            linked: linked,
            titles: lists.map { ($0.id, $0.title) } + linked.compactMap { one in tracking.links[one.id]?.title.map { (one.anilistID, $0) } }
                + library.follows.compactMap { one in tracking.anilistID(one.id).map { ($0, one.title) } },
            listed: { listed[$0] },
            isHidden: { entry in hidden[entry.id].map { entry.updatedAt.timeIntervalSince1970 <= $0 } ?? false },
            isNotListed: { tracking.links[$0].map { $0.chosen && $0.anilistID == nil } ?? false },
            isComic: Comics.knower())
    }
}

extension SettingKey where Value == [String: Double] {
    /// The copies hidden with the X of a card they were joined to, and when (seconds). Only for this Apple TV: never told, never in a backup.
    static let mangaHiddenCopies = SettingKey("manga.hiddenCopies", default: [:])
}
