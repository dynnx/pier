import SwiftUI

extension WatchStep {
    /// A film of a collection. TMDB gives its day, or nothing when it isn't known yet.
    init(film meta: MetaItem, open: Set<String>, now: Date = Date()) {
        let day = meta.released.map { String($0.prefix(10)) } ?? ""
        self.init(id: meta.id, name: meta.name, poster: meta.poster, kind: .film, year: meta.yearInt, date: day, isHere: open.contains(meta.id),
                  isUpcoming: day.isEmpty || day > now.formatted(.iso8601.year().month().day()))
    }
    /// How many of it were seen, and whether that is all.
    @MainActor func seen(_ otherIds: [String] = []) -> (count: Int, isAll: Bool) {
        let library = LibraryStore.shared, ids = [id, library.held(meta).id] + otherIds
        if kind == .film { let on = ids.contains { library.isWatched(metaId: $0, videoId: $0) }; return (on ? 1 : 0, on) }
        let videos = ids.reduce(into: Set<String>()) { $0.formUnion((library.entry($1)?.watched ?? []).union(library.ticks.videos(of: $1))) }
        let count = WatchOrder.seen(WatchOrder.numbers(videos), of: self)
        return (count, episodes.map { $0 > 0 && count >= $0 } ?? false)
    }
    /// The page it opens.
    var meta: MetaItem { MetaItem(id: id, type: kind == .film ? "movie" : "series", name: name, poster: poster, releaseInfo: year.map(String.init)) }
}

extension AniListStore {
    /// Every part of the series an anime belongs to, for "Watch order".
    func parts(of id: Int) async throws -> AnimeParts {
        let key = "anime-order-\(id)"
        if let kept = AnimeDiskCache.load(AnimeParts.self, key, maxAge: 3 * 86_400) { return kept }
        let found = try await AnimeParts.find(from: id) { ids in
            try JSONSerialization.data(withJSONObject: await self.query(AnimeParts.query, ["ids": ids]))
        }
        if found.isWhole { AnimeDiskCache.save(found, key) }
        return found
    }

    /// The seasons, films and specials of the series in the order they came out, and in the order of the story where that is another one.
    func watchOrder(of id: Int, openId: String) async -> AnimeOrder {
        guard !KidsGate.isActive, let found = try? await parts(of: id) else { return AnimeOrder() }
        let kitsu = await AnimeKitsuMap.shared.kitsuIDs("anilist", found.parts.map(\.id))
        return found.order(root: id, openId: openId, hidesAdult: !ParentalStore.shared.allowsAdult, kitsu: kitsu)
    }
}

/// Its row on the page. Nothing of it is saved.
struct WatchOrderRow: View {
    let title: String
    let steps: [WatchStep]
    var story: [String]? = nil
    /// More ids of the title that is open.
    var otherIds: [String] = []
    @State private var byStory = false

    var body: some View {
        if steps.count > 1 {
            let told = WatchOrder.inStory(steps, story)
            VStack(alignment: .leading, spacing: Studio.headerGap) {
                SectionHeader(title: title)
                if told != nil { choice }
                if byStory, let told {
                    line(told.story, isNumbered: true)
                    if !told.apart.isEmpty {
                        Text("No fixed place in the story").font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted).padding(.horizontal, Spacing.page).padding(.top, 10)
                        line(told.apart, isNumbered: false)
                    }
                } else {
                    line(steps, isNumbered: true)
                }
            }
        }
    }

    private var choice: some View {
        HStack(spacing: 22) {
            ForEach([false, true], id: \.self) { on in
                Button { byStory = on; Haptics.select() } label: {
                    Text(on ? "Story order" : "Release order").font(.studio(Studio.labelSize, byStory == on ? .semibold : .regular))
                        .foregroundStyle(byStory == on ? Color.ink : Color.inkSubtle).frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(byStory == on ? .isSelected : [])
            }
        }
        .padding(.horizontal, Spacing.page).padding(.vertical, -8)
    }

    private func line(_ steps: [WatchStep], isNumbered: Bool) -> some View {
        ScrollViewReader { reader in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 12) {
                    ForEach(Array(steps.enumerated()), id: \.element.id) { at, step in
                        WatchStepCard(step: step, number: isNumbered ? at + 1 : nil, otherIds: step.isHere ? otherIds : []).id(step.id)
                    }
                }
                .padding(.horizontal, Spacing.page)
            }
            .scrollClipDisabled()
            // A long row opens where you are.
            .onAppear { if let here = steps.firstIndex(where: \.isHere), here > 1 { reader.scrollTo(steps[here].id, anchor: .center) } }
        }
        .id(isNumbered && byStory)
    }
}

private struct WatchStepCard: View {
    let step: WatchStep
    let number: Int?
    let otherIds: [String]
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let seen = step.seen(otherIds), width: CGFloat = typeSize.isAccessibilitySize ? Studio.largePoster : 118
        let state = [step.isHere ? "You are here" : nil, !seen.isAll && seen.count > 0 ? step.episodes.map { "\(seen.count) of \($0) seen" } : nil].compactMap { $0 }
        let card = VStack(alignment: .leading, spacing: 8) {
            PosterImage(meta: step.meta, showRating: false).frame(width: width, height: width * 1.5)
                .overlay(alignment: .topTrailing) {
                    if seen.isAll {
                        Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(.white).frame(width: 24, height: 24)
                            .background(.black.opacity(0.62), in: RoundedRectangle(cornerRadius: 6, style: .continuous)).padding(6)
                    }
                }
                .overlay { if step.isHere { RoundedRectangle(cornerRadius: Radius.art, style: .continuous).strokeBorder(Color.ink, lineWidth: 2) } }
            VStack(alignment: .leading, spacing: 3) {
                (Text(number.map { "\($0)  " } ?? "").foregroundStyle(Color.inkSubtle) + Text(step.name).foregroundStyle(Color.ink))
                    .font(.studio(Studio.metaSize, .medium)).lineLimit(2)
                Text(step.facts).foregroundStyle(Color.inkSubtle)
                ForEach(state, id: \.self) { Text($0).fontWeight(.medium).foregroundStyle(Color.ink) }
            }
            .font(.studio(12)).multilineTextAlignment(.leading)
        }
        .frame(width: width, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(([number.map(String.init), step.name, step.facts, seen.isAll ? "Watched" : nil].compactMap { $0 } + state).joined(separator: ", "))
        if step.isHere {
            card
        } else {
            NavigationLink(value: step.meta) { card }.buttonStyle(.pressScale).metaContextMenu(step.meta)
        }
    }
}
