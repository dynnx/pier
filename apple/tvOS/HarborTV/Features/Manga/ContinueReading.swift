import SwiftUI

/// One card of Continue reading: a chapter open in Harbor, or the next one from AniList.
enum ReadingItem: Identifiable {
    case local(ReadingCard)
    case listed(AniListEntry)

    var id: String {
        switch self {
        case .local(let card): return "l:" + card.entry.id
        case .listed(let entry): return "a:\(entry.id)"
        }
    }

    /// The same title under both: the one read further wins, so nothing appears twice.
    @MainActor
    static func merge(_ cards: [ReadingCard], _ listed: [AniListEntry], isComic: (String) -> Bool? = { _ in false }) -> [ReadingItem] {
        var cards = cards
        var out: [(Date, ReadingItem)] = []
        for entry in listed {
            let at = cards.firstIndex { $0.anilistID == entry.id }
                ?? cards.firstIndex { $0.anilistID == nil && isComic($0.entry.id) != true && entry.matches(title: $0.entry.title) }
            if let at {
                let progress = Double(entry.progress)
                guard progress > ReadingCard.chapter(cards[at].entry) else { continue }
                // Another copy on the card may be further than AniList: then that is the place to go on at.
                if let further = cards[at].heads.filter({ ReadingCard.chapter($0) >= progress && ReadingCard.chapter($0) > 0 }).max(by: { $0.updatedAt < $1.updatedAt }) {
                    cards[at].entry = further
                    continue
                }
                cards.remove(at: at)
            }
            out.append((entry.updatedAt ?? .distantPast, .listed(entry)))
        }
        out += cards.map { ($0.entry.updatedAt, .local($0)) }
        return out.sorted { $0.0 > $1.0 }.map(\.1)
    }

    @MainActor
    static func current(_ side: ReadingSide? = nil) -> [ReadingItem] {
        let lists = AniListLibrary.shared, names = ReadingNames.current()
        // A series read from two sources is one card, at the place read last.
        let fits = side.map(Comics.sorter)
        let cards = ReadingCard.cards(MangaLibraryStore.shared.history.filter { fits?($0.id) ?? true }, names)
        return Array(merge(cards, lists.isOnShelves && side != .comics ? lists.continueReading : [], isComic: names.isComic)
            .prefix(MangaLibraryStore.continueReadingLimit))
    }

    /// Goes on in the reader, or on the title's page when that can't be told or done.
    @MainActor
    static func resume(_ entry: MangaProgressEntry, chapters ask: (String) async throws -> [MangaChapter] = { try await MangaCatalog.chapters($0) },
                       read: @MainActor (MangaReaderSession) -> Void = { MangaReaderWindow.shared.open($0) }, page: (MangaSummary) -> Void) async throws {
        let chapters = try? await ask(entry.id)
        try BookOpening.check()
        guard let chapters, let point = MangaLibraryStore.shared.resumePoint(for: entry.id, in: chapters), point.chapter.externalURL == nil, point.gap == nil else {
            return page(entry.summary)
        }
        read(MangaReaderSession(manga: entry.summary, chapters: chapters.filter { $0.externalURL == nil }, chapterID: point.chapter.id, page: point.page))
    }
}

/// The Continue reading rail, for Home and the Manga room. A title in progress opens straight in the reader.
struct ContinueReadingRow: View {
    var title = "Continue reading"
    /// Only manga or only comics; nil for both.
    var side: ReadingSide? = nil
    var onFocus: ((MangaSummary) -> Void)? = nil
    @State private var opening = BookOpening()
    @Environment(\.navigate) private var navigate

    var body: some View {
        let items = ReadingItem.current(side)
        if !items.isEmpty {
            CardRow(title: title, items: items, id: \.id) { item in
                switch item {
                case .local(let card): local(card)
                case .listed(let entry): listed(entry)
                }
            }
            .onDisappear { opening.cancel() }
        }
    }

    private func local(_ card: ReadingCard) -> some View {
        let entry = card.entry
        var shown = entry.summary
        shown.cover = card.cover
        let chapter = entry.chapterNumber.map { Comics.words("Ch. \($0)", Comics.isComic(entry.id)) } ?? entry.chapterLabel
        return MangaCoverCard(manga: shown, progress: entry.completed ? nil : entry.fraction,
                              badge: opening.id == entry.id ? "Opening…" : nil,
                              caption: entry.completed ? "\(chapter) · read" : "\(chapter) · \(entry.pageText)",
                              onFocus: onFocus, menu: {
            AnyView(Group {
                Button { navigate(.mangaTitle(entry.summary)) } label: { Label("Open title page", systemImage: "book") }
                Button(role: .destructive) { card.remove() } label: { Label("Remove from Continue reading", systemImage: "xmark") }
            })
        }) { opening.run(entry.id) { try await ReadingItem.resume(entry, page: { navigate(.mangaTitle($0)) }) } }
    }

    private func listed(_ entry: AniListEntry) -> some View {
        MangaCoverCard(manga: entry.summary, progress: entry.fraction, caption: "Chapter \(entry.nextNumber)", onFocus: onFocus, menu: {
            AnyView(Group {
                AniListMenu(entry: entry, navigate: navigate)
                Button(role: .destructive) { AniListLibrary.shared.hide(entry) } label: { Label("Remove from Continue reading", systemImage: "xmark") }
            })
        }) { navigate(.mangaListing(entry)) }
    }
}
