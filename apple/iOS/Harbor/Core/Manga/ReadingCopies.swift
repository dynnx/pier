import Foundation

/// The copies of one manga that Continue Reading shows as one card: those with the same AniList entry, and those nobody
/// has matched yet that go by the same main title.
///
/// Only for showing: every copy keeps its own place in the store, and the other devices hear nothing of it. A card too many
/// is a small fault and a manga that is hidden a big one, so whatever is in doubt stays apart: another manga of that name,
/// two titles of one source, comics, and anything known to be finished.
@MainActor
enum ReadingCopies {
    /// A title as it is written, but for case, spaces and wide letters. Unlike `MangaTitleKey` it keeps vowel signs, "!!"
    /// beside "!!!" and "×××", which are all that tells some manga apart.
    static func written(_ title: String) -> String {
        if let held = names[title] { return held }
        if names.count > 20_000 { names = [:] }
        let name = plain(title)
        names[title] = name
        return name
    }
    /// The row is made again whenever something on Home changes, and a library can hold thousands of titles.
    private static var names: [String: String] = [:]

    private static func plain(_ title: String) -> String {
        var out = "", wide = String.UnicodeScalarView()
        func close() {
            out += String(wide).precomposedStringWithCompatibilityMapping
            wide = .init()
        }
        for c in title.unicodeScalars {
            if (0xFF00...0xFFEF).contains(c.value) { wide.append(c); continue }
            if !wide.isEmpty { close() }
            out.unicodeScalars.append(c)
        }
        close()
        let small = out.precomposedStringWithCanonicalMapping.lowercased()
        return String(String.UnicodeScalarView(small.unicodeScalars.filter { !$0.properties.isWhitespace && $0.value != 0xFEFF }))
    }

    struct Card {
        var anilistId: Int?
        /// The one to read on at first.
        var places: [MangaProgressEntry]
        /// Copies that belong on it and are hidden here. They say nothing of where to read on.
        var hidden: [MangaProgressEntry]
    }

    /// The saved places by card. `progress` as the store has it.
    static func cards(_ progress: [MangaProgressEntry]) -> [Card] {
        let tracking = MangaTracking.shared
        var cards: [[MangaProgressEntry]] = [], linked: [Int: Int] = [:]
        for p in progress {
            if let id = tracking.anilistId(p.id) {
                if let at = linked[id] { cards[at].append(p); continue }
                linked[id] = cards.count
            }
            cards.append([p])
        }
        joinByName(&cards, linked)
        let store = MangaStore.shared
        return cards.compactMap { all in
            let places = all.filter { !store.isOffRow($0) }
            guard !places.isEmpty else { return nil }
            return Card(anilistId: all.lazy.compactMap { tracking.anilistId($0.id) }.first, places: newestFirst(places),
                        hidden: places.count == all.count ? [] : all.filter(store.isOffRow))
        }
    }

    /// The place read last comes first. One without a chapter says nothing.
    private static func newestFirst(_ places: [MangaProgressEntry]) -> [MangaProgressEntry] {
        guard places.count > 1 else { return places }
        func says(_ p: MangaProgressEntry) -> Bool { !p.chapterId.isEmpty || p.chapterNumber != nil }
        return places.sorted { (says($0) ? 1 : 0, $0.updatedAt) > (says($1) ? 1 : 0, $1.updatedAt) }
    }

    private static func joinByName(_ cards: inout [[MangaProgressEntry]], _ linked: [Int: Int]) {
        guard linked.count < cards.count else { return }
        let tracking = MangaTracking.shared, listed = AniListLibrary.shared.manga
        // The cards of copies nobody has matched, by their title.
        var loose: [String: [Int]] = [:]
        for (at, card) in cards.enumerated() where tracking.anilistId(card[0].id) == nil { loose[written(card[0].title), default: []].append(at) }

        // The AniList entries that go by one of those titles. Their other names count for nothing here.
        var named: [String: Set<Int>] = [:]
        func learn(_ title: String?, _ id: Int) {
            guard let name = title.map(written), loose[name] != nil else { return }
            named[name, default: []].insert(id)
        }
        for (id, at) in linked { for p in cards[at] { learn(p.title, id) } }
        for link in tracking.links.values { if let id = link.anilistId { learn(link.title, id) } }
        for f in MangaStore.shared.favorites { if let id = tracking.anilistId(f.id) { learn(f.title, id) } }
        for e in listed { learn(e.title, e.id) }

        /// Copies that would be one card: under a matched one, which can have a name of its own from each source, or by themselves.
        struct Group { var entry: Int?, copies: [Int] = [] }
        var groups: [String: Group] = [:]
        for (name, all) in loose {
            let ids = named[name] ?? [], own = ids.first.flatMap { linked[$0] }
            guard ids.count < 2, own != nil || all.count > 1, !MangaTitleKey.of(cards[all[0]][0].title).isEmpty else { continue }
            let copies = all.filter { isComic(cards[$0][0]) == false }
            // Somebody said of one of them that it isn't the AniList title of that name.
            guard ids.isEmpty || !copies.contains(where: { tracking.links[cards[$0][0].id]?.isNotListed == true }) else { continue }
            groups[own == nil ? name : "\n\(ids.first!)", default: Group(entry: ids.first)].copies += copies
        }

        var gone: Set<Int> = []
        for group in groups.values where !group.copies.isEmpty {
            let own = group.entry.flatMap { linked[$0] }, held = own.map { cards[$0] } ?? [], copies = group.copies.map { cards[$0][0] }
            guard own != nil || copies.count > 1, !held.contains(where: { isComic($0) == true }) else { continue }
            // Two titles of one source are two manga, whatever they are called.
            let known = own == nil ? [] : tracking.links.filter { $0.value.anilistId == group.entry }.map(\.key) + held.map(\.id)
            guard !twoInOneSource(copies.map(\.id), beside: known) else { continue }
            let all = held + copies
            guard !all.contains(where: { isFinished($0, group.entry) }) else { continue }
            let first = own ?? group.copies[0]
            cards[first] = all
            gone.formUnion(group.copies.filter { $0 != first })
        }
        if !gone.isEmpty { cards = cards.enumerated().filter { !gone.contains($0.offset) }.map(\.element) }
    }

    private static func source(_ id: String) -> String? {
        TVMangaLink.needsSource(id) ? nil : SuwayomiID.decodeManga(id)?.sourceId
    }

    private static func twoInOneSource(_ copies: [String], beside known: [String]) -> Bool {
        var held: [String: Set<String>] = [:]
        for id in known { if let source = source(id) { held[source, default: []].insert(id) } }
        for id in Set(copies) {
            // Nobody can tell where it is from.
            guard let source = source(id) else { return true }
            guard held[source]?.contains(id) != true else { continue }
            guard held[source] == nil else { return true }
            held[source] = [id]
        }
        return false
    }

    /// Nil when nobody can say: a server that holds both, or a source that is gone and doesn't tell by its name.
    static func isComic(_ p: MangaProgressEntry) -> Bool? {
        guard let source = source(p.id) ?? p.sourceId?.nilIfEmpty, let holds = Comics.shared.holdsForSure(source), holds != .both else { return nil }
        return holds == .comics
    }

    /// Only what this phone knows. The other apps mark a title finished themselves and never tell of it: a chapter read to its end can be
    /// the newest of a manga that goes on.
    private static func isFinished(_ p: MangaProgressEntry, _ anilistId: Int?) -> Bool {
        guard let e = anilistId.flatMap({ AniListLibrary.shared.entry($0, .manga) }) else { return false }
        if e.status == .completed { return true }
        guard p.completed == true, let n = number(p), let total = e.total, total > 0 else { return false }
        return ["FINISHED", "CANCELLED"].contains(e.mediaStatus) && n >= Double(total)
    }

    /// The series that are read to their end, as far as this phone knows, each at the place read last.
    static func finished(_ progress: [MangaProgressEntry]) -> [(anilistId: Int, place: MangaProgressEntry)] {
        cards(progress).compactMap { card in
            guard let id = card.anilistId, let place = card.places.first, isComic(place) != true, isFinished(place, id) else { return nil }
            return (id, place)
        }
    }

    static func number(_ p: MangaProgressEntry) -> Double? { p.chapterNumber.flatMap(Double.init) }
}
