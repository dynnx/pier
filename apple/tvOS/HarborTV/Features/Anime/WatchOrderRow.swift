import SwiftUI

extension AnimeAniList {
    /// The seasons, films and specials of a series in the order they came out, and in the order of the story where that is another one.
    static func watchOrder(kitsu entry: Int) async -> AnimeOrder {
        guard !ParentalGate.isActive, let root = await AnimeIDMapper.shared.anilist(kitsu: entry), let found = try? await parts(of: root) else { return AnimeOrder() }
        let ids = await withTaskGroup(of: (Int, Int?).self) { group in
            for part in found.parts where part.id != root { group.addTask { (part.id, await AnimeIDMapper.shared.kitsuID(for: "anilist:\(part.id)")) } }
            return await group.reduce(into: [Int: Int]()) { $0[$1.0] = $1.1 }
        }
        return found.order(root: root, openId: "kitsu:\(entry)", hidesAdult: AnimePolicy.hideAdult, kitsu: ids)
    }

    private static let wholes = AnimeMemoryCache<AnimeParts>(limit: 60)
    private static func parts(of root: Int) async throws -> AnimeParts {
        if let kept = wholes.get("\(root)") { return kept }
        let found = try await AnimeParts.find(from: root) { ids in
            try JSONEncoder().encode(await request(AnimeParts.query, ["ids": .array(ids.map { .number(Double($0)) })]))
        }
        if found.isWhole { wholes.set("\(root)", found, ttl: 6 * 3600) }
        return found
    }
}

extension WatchStep {
    /// The page it opens.
    var item: MediaItem {
        let item = MediaItem(id: id, type: .anime, title: name, poster: poster.flatMap(URL.init(string:)), year: year)
        AnimeFormatRegistry.mark(id, isMovie: kind == .film)
        return item
    }
    /// How many of it were seen, and whether that is all.
    @MainActor var seen: (count: Int, isAll: Bool) {
        let library = LibraryStore.shared, item = AnimeLibraryBridge.item(item)
        if kind == .film { let on = library.isWatched(item: item, episode: nil); return (on ? 1 : 0, on) }
        let count = WatchOrder.seen(WatchOrder.numbers(library.watchedVideoIDs(for: item).union(library.ticks.videos(of: id))), of: self)
        return (count, episodes.map { $0 > 0 && count >= $0 } ?? false)
    }
}

/// "Watch order" on the page of an anime, with what was seen. Nothing of it is saved.
struct WatchOrderRow: View {
    let steps: [WatchStep]
    var story: [String]? = nil
    @State private var byStory = false
    @Environment(\.theme) private var theme

    var body: some View {
        if steps.count > 1 {
            let told = WatchOrder.inStory(steps, story)
            VStack(alignment: .leading, spacing: Studio.on ? Studio.headerGap : 18) {
                RowHeader(title: "Watch order")
                if told != nil {
                    StudioSegments(options: [(false, "Release order"), (true, "Story order")], selection: $byStory).padding(.horizontal, Metrics.gutter)
                }
                if byStory, let told {
                    WatchOrderLine(steps: told.story, isNumbered: true)
                    if !told.apart.isEmpty {
                        Text("No fixed place in the story").font(.harborLabel).foregroundStyle(theme.inkMuted).padding(.horizontal, Metrics.gutter).padding(.top, 20)
                        WatchOrderLine(steps: told.apart, isNumbered: false)
                    }
                } else {
                    WatchOrderLine(steps: steps, isNumbered: true)
                }
            }
        }
    }
}

private struct WatchOrderLine: View {
    let steps: [WatchStep]
    let isNumbered: Bool
    @FocusState private var focus: String?
    @Environment(\.navigate) private var navigate

    var body: some View {
        let here = steps.first(where: \.isHere)?.id
        ScrollViewReader { reader in
            ScrollView(.horizontal) {
                HStack(alignment: .top, spacing: Metrics.cardSpacing) {
                    ForEach(Array(steps.enumerated()), id: \.element.id) { at, step in
                        WatchStepCard(step: step, number: isNumbered ? at + 1 : nil) { if !step.isHere { navigate(.detail(step.item)) } }
                            .focused($focus, equals: step.id).id(step.id)
                    }
                }
                .padding(.horizontal, Metrics.gutter).padding(.vertical, 34)
            }
            .scrollClipDisabled()
            .padding(.vertical, -34)
            // A long row opens where you are, and the remote lands there.
            .onAppear { if let here, let at = steps.firstIndex(where: \.isHere), at > 3 { reader.scrollTo(here, anchor: .center) } }
        }
        .focusSection()
        .defaultFocus($focus, here, priority: .userInitiated)
    }
}

private struct WatchStepCard: View {
    let step: WatchStep
    let number: Int?
    let action: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        let seen = step.seen, size = Metrics.posterSize
        let state = [step.isHere ? "You are here" : nil, !seen.isAll && seen.count > 0 ? step.episodes.map { "\(seen.count) of \($0) seen" } : nil].compactMap { $0 }
        VStack(alignment: .leading, spacing: 20) {
            Button(action: action) {
                Group {
                    if Studio.on { StudioArt(title: step.name, image: step.item.poster, size: size) } else {
                        RemoteImage(url: step.item.poster, maxPixel: size.height * 2) { PosterFallback(item: step.item) }.frame(width: size.width, height: size.height)
                    }
                }
                .overlay { if Studio.on { StudioCardMarks(watched: seen.isAll) } else { CardMarks(progress: nil, watched: seen.isAll, badge: nil, rating: nil) } }
            }
            .buttonStyle(StudioCardStyle())
            .accessibilityLabel(([number.map(String.init), step.name, step.facts, seen.isAll ? "Watched" : nil].compactMap { $0 } + state).joined(separator: ", "))
            VStack(alignment: .leading, spacing: 5) {
                (Text(number.map { "\($0)  " } ?? "").foregroundStyle(theme.inkSubtle) + Text(step.name).foregroundStyle(theme.ink)).font(.studio(22, .medium)).lineLimit(2)
                Text(step.facts).font(.studio(Studio.metaSize)).foregroundStyle(theme.inkMuted)
                ForEach(state, id: \.self) { Text($0).font(.studio(Studio.metaSize, .medium)).foregroundStyle(theme.ink) }
            }
            .frame(width: size.width, alignment: .leading)
            .accessibilityHidden(true)
        }
    }
}
