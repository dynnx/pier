import Foundation
import Observation

/// Watches the manga being read or followed for chapters that came out since. tvOS runs nothing in the background for an
/// app like this, so it looks when the Manga room is opened.
@MainActor
@Observable
final class MangaUpdates {
    static let shared = MangaUpdates()

    struct Update: Codable, Identifiable, Hashable {
        var manga: MangaSummary
        /// The newest chapter there was before.
        var base: Double
        var chapters: [MangaChapter]
        var foundAt: Date
        var id: String { manga.id }
    }

    private struct Saved: Codable { var known: [String: Double] = [:]; var updates: [Update] = []; var checkedAt: Date?
        /// The chapter language each mark was set in; a title from before this was kept has none.
        var languages: [String: String]?
        /// Titles already asked in a look that was cut short, and when that began.
        var asked: Set<String>?
        var askedSince: Date?
    }
    private var saved = Saved()
    private(set) var isChecking = false
    @ObservationIgnored private var observer: NSObjectProtocol?

    private static let every: TimeInterval = 3 * 3600
    private var file: String { AppSettings.shared.profileFile("manga-updates") }

    private init() {
        saved = DiskCache.data.load(Saved.self, file) ?? Saved()
        observer = NotificationCenter.default.addObserver(forName: .harborProfileChanged, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                self.saved = DiskCache.data.load(Saved.self, self.file) ?? Saved()
            }
        }
    }

    var checkedAt: Date? { saved.checkedAt }

    /// Titles with new chapters still to read, newest find first.
    var unread: [Update] {
        guard !saved.updates.isEmpty else { return [] }
        let ids = Set(watched.map(\.id)), library = MangaLibraryStore.shared
        return saved.updates.compactMap { update in
            guard ids.contains(update.id) else { return nil }
            var update = update
            update.chapters = update.chapters.filter { !library.isRead($0, in: update.id) }
            return update.chapters.isEmpty ? nil : update
        }
        .sorted { $0.foundAt > $1.foundAt }
    }

    /// One source per series: where it was last read, else where it was followed.
    private var watched: [MangaSummary] {
        let library = MangaLibraryStore.shared, tracking = MangaTracking.shared
        // The free comics are old and complete.
        let sources = Set(MangaCatalog.sources.map(\.id)).subtracting([FreeComicsProvider.sourceID]), recent = Date().addingTimeInterval(-150 * 86_400)
        var seen = Set<String>()
        return (library.history.filter { $0.updatedAt > recent }.map(\.summary) + library.follows)
            .filter { sources.contains($0.sourceID) && seen.insert(tracking.series($0.id)).inserted }
    }

    func dismiss(_ update: Update) {
        saved.updates.removeAll { $0.id == update.id }
        save()
    }

    func checkIfStale() async {
        if let at = saved.checkedAt, Date().timeIntervalSince(at) < Self.every { return }
        await check()
    }

    /// Asks each title's source for its chapters. A title seen for the first time only sets the mark to measure from.
    func check() async {
        await check(Array(watched.prefix(60))) { try? await MangaCatalog.chapters($0.id, refresh: true) }
    }

    /// It ends when its page is left. The next look goes on with the titles that weren't asked yet.
    func check(_ all: [MangaSummary], ask: @escaping @Sendable (MangaSummary) async -> [MangaChapter]?) async {
        guard !isChecking, !all.isEmpty else { return }
        let file = file
        if saved.askedSince.map({ !(0..<Self.every).contains(Date().timeIntervalSince($0)) }) ?? true { (saved.asked, saved.askedSince) = (nil, Date()) }
        let titles = all.filter { saved.asked?.contains($0.id) != true }
        isChecking = true
        defer { isChecking = false }
        var answered = saved.asked?.count ?? 0
        for start in stride(from: 0, to: titles.count, by: 4) {
            guard !Task.isCancelled else { break }
            var asked = Set<String>()
            await withTaskGroup(of: (MangaSummary, [MangaChapter]?).self) { group in
                for manga in titles[start..<min(start + 4, titles.count)] {
                    group.addTask { (manga, await ask(manga)) }
                }
                for await (manga, chapters) in group {
                    if chapters != nil || !Task.isCancelled { asked.insert(manga.id) }
                    guard let chapters, !chapters.isEmpty, file == self.file else { continue }
                    answered += 1
                    take(manga, chapters)
                }
            }
            guard file == self.file else { return }
            if answered > 0 { saved.asked = (saved.asked ?? []).union(asked) }
        }
        guard answered > 0, file == self.file else { return }   // offline: try again soon
        if titles.allSatisfy({ saved.asked?.contains($0.id) == true }) { (saved.asked, saved.askedSince, saved.checkedAt) = (nil, nil, Date()) }
        save()
    }

    private func take(_ manga: MangaSummary, _ chapters: [MangaChapter]) {
        guard let newest = chapters.compactMap(\.sortNumber).max() else { return }
        let language = Self.language(of: chapters), measured = saved.languages?[manga.id] ?? ""
        saved.languages = (saved.languages ?? [:]).merging([manga.id: language]) { $1 }
        // Another language counts its own chapters: it may be far ahead of the last one, or behind it. A mixed list only
        // starts over when what is left of it ends sooner.
        if measured != language, !language.isEmpty, !measured.isEmpty || newest < saved.known[manga.id] ?? 0 {
            saved.known[manga.id] = nil
            saved.updates.removeAll { $0.id == manga.id }
        }
        guard let before = saved.known[manga.id] else { saved.known[manga.id] = newest; return }
        // The first list with other languages in it: theirs were there all along, so only the one it was measured in has news.
        let chapters = language.isEmpty && !measured.isEmpty ? chapters.filter { $0.language == measured } : chapters
        let latest = chapters.compactMap(\.sortNumber).max() ?? before
        saved.known[manga.id] = max(newest, before)
        guard latest > before else { return }
        let old = saved.updates.first { $0.id == manga.id }, told = Set(old?.chapters.compactMap(\.sortNumber) ?? [])
        // Several groups can release the same chapter.
        var seen = Set<Double>()
        let fresh = chapters.filter { chapter in chapter.sortNumber.map { ($0 > before || told.contains($0)) && seen.insert($0).inserted } ?? false }
        saved.updates.removeAll { $0.id == manga.id }
        saved.updates.insert(Update(manga: manga, base: old?.base ?? before, chapters: Array(fresh.suffix(60)), foundAt: Date()), at: 0)
        saved.updates = Array(saved.updates.prefix(60))
    }

    /// The one language of a list; empty for a source that mixes them or doesn't say.
    private static func language(of chapters: [MangaChapter]) -> String {
        guard let one = chapters.first?.language, chapters.allSatisfy({ $0.language == one }) else { return "" }
        return one
    }

    private func save() { DiskCache.data.save(file, saved) }

    #if DEBUG
    func found(_ id: String) -> [MangaChapter] { saved.updates.first { $0.id == id }?.chapters ?? [] }
    /// `HARBOR_MANGA_NEWS=2`: pretends the last two chapters of every title came out since the previous check.
    func debugForget(_ count: Int) async {
        for manga in watched {
            let numbers = Set(((try? await MangaCatalog.chapters(manga.id)) ?? []).compactMap(\.sortNumber)).sorted()
            if numbers.count > count { saved.known[manga.id] = numbers[numbers.count - count - 1] }
        }
        saved.updates = []
        saved.checkedAt = nil
    }
    #endif
}
