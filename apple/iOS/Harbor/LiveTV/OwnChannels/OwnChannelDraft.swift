import Foundation

/// What a person filled in for a channel, and the channel it becomes.
@MainActor
struct OwnChannelDraft {
    var id: String?
    var name: String
    var source: OwnChannel.Source
    /// The titles somebody chose. A list and the watchlist say theirs when the channel is saved.
    var chosen: [MetaItem]
    var isMixed: Bool
    var counts: Bool

    init(_ channel: OwnChannel?) {
        let last = channel?.lineups.last
        id = channel?.id
        name = channel?.name ?? ""
        source = channel?.source ?? .init(kind: "titles")
        chosen = last?.items.map(\.meta) ?? []
        isMixed = last?.order != "order"
        counts = channel?.count ?? false
    }

    /// Made on the computer from something the iPhone doesn't have, such as favourites: its titles stay as they are.
    var isForeign: Bool { !["titles", "watchlist"].contains(source.kind) && list == nil }
    private var list: UserList? { source.kind == "list" ? ListsStore.shared.lists.first { $0.id.lowercased() == source.list?.lowercased() } : nil }

    /// Everything it would play; only films and shows can.
    var titles: [MetaItem] {
        let all = switch source.kind {
        case "watchlist": LibraryStore.shared.watchlist.map { MetaItem(id: $0.id, type: $0.type, name: $0.name, poster: $0.poster, background: $0.background) }
        case "list" where list != nil: list?.items.map(\.meta) ?? []
        default: chosen
        }
        var seen = Set<String>()
        return Array(all.filter { ["movie", "series"].contains($0.type) && seen.insert($0.id).inserted }.prefix(OwnChannel.maxTitles))
    }

    enum Problem: LocalizedError {
        case nothing, full
        var errorDescription: String? {
            switch self {
            case .nothing: "Nothing could be found out about these titles. Check your connection and try again."
            case .full: "You can have up to \(OwnChannel.maxChannels) channels."
            }
        }
    }

    typealias LookUp = @MainActor (MetaItem) async -> MetaItem?

    /// The channel, and the names of the titles that had to stay out.
    func channel(was: OwnChannel?, now: () -> Int = { OwnChannelStore.now }, look: @escaping LookUp = { await AddonStore.shared.meta(type: $0.type, id: $0.id) },
                 done: (Int) -> Void = { _ in }) async throws -> (channel: OwnChannel, left: [String]) {
        var titles = titles
        let known = Dictionary((was?.lineups.last?.items ?? []).map { ($0.i, $0) }) { a, _ in a }
        var left: [String] = []
        if KidsGate.isActive {
            let fits = Set(try await KidsGate.sifted(titles, age: KidsGate.age, key: TMDB.key).map(\.id))
            left = titles.filter { !fits.contains($0.id) }.map(\.name)
            titles.removeAll { !fits.contains($0.id) }
        }
        var items: [OwnChannel.Item?] = titles.map { known[$0.id] }, count = items.filter { $0 != nil }.count
        done(count)
        await withTaskGroup(of: (Int, OwnChannel.Item?).self) { group in
            var waiting = items.indices.filter { items[$0] == nil }.makeIterator()
            func ask() { if let i = waiting.next() { let title = titles[i]; group.addTask { @MainActor in (i, Self.item(title, await look(title))) } } }
            for _ in 0..<3 { ask() }
            for await (i, item) in group {
                items[i] = item
                count += 1
                done(count)
                if Task.isCancelled { group.cancelAll() } else { ask() }
            }
        }
        try Task.checkCancellation()
        left += zip(titles, items).filter { $0.1 == nil }.map(\.0.name)
        let found = items.compactMap { $0 }
        guard !found.isEmpty else { throw Problem.nothing }
        let at = now(), order = isMixed ? "mixed" : "order"
        var new = was?.changed(at, order: order, items: found)
            ?? OwnChannel(id: OwnChannel.newID(), name: "", seed: Int(UInt32.random(in: 0...UInt32.max)), count: false, source: source, seen: nil,
                          lineups: [.init(since: at, order: order, items: found, from: nil, made: at)], at: at)
        new.name = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        new.count = counts
        new.source = source
        // What the list held, so that the computer can tell when it changes.
        new.seen = source.kind == "titles" ? nil : isForeign ? was?.seen : OwnChannel.mark(of: titles.map(\.id))
        return (new, left)
    }

    static func item(_ title: MetaItem, _ meta: MetaItem?) -> OwnChannel.Item? {
        let meta = meta ?? title
        return OwnChannel.Item(id: title.id, isMovie: title.isMovie, name: title.name.isEmpty ? meta.name : title.name, poster: title.poster ?? meta.poster,
                               minutes: DownloadChoice.toldMinutes(meta), seasons: (meta.videos ?? []).filter { meta.isOut($0) }.compactMap(\.season),
                               isAnime: AddonStore.isAnimeId(title.id))
    }
}
