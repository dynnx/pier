import Foundation

/// Which episodes of an anime are filler, by the rules of every Pier app: what the episodes' own source marked wins;
/// otherwise MyAnimeList's list of this season, and only where it plainly is the same list. A wrong mark is worse than none.
enum EpisodeFiller {
    enum Mark: String { case filler = "Filler", recap = "Recap" }

    /// One row of MyAnimeList's episode list.
    struct Row: Codable, Hashable {
        var number: Int
        var day = ""
        var filler = false
        var recap = false
    }

    struct Book: Codable {
        /// Only the marked episodes.
        var rows: [Row] = []
        /// The last number of the list, 0 when MyAnimeList has none.
        var last = 0
        var until = Date.distantPast
    }

    /// An episode as the page shows it. `day` begins with "2026-12-27", or is nil.
    struct Own {
        var id: String
        var season: Int?
        var number: Int
        var day: String?
        var isMarked = false
    }

    static func marks(_ episodes: [Own], in book: Book, now: Date = Date()) -> [String: Mark] {
        // A special is never part of the story's own count.
        var own = episodes.filter { $0.season != 0 && $0.number > 0 }
        // An add-on can give every episode the day the season began. That is no day of its own.
        if own.count > 1, Set(own.map(\.day)).count == 1 { for i in own.indices { own[i].day = nil } }
        guard !own.isEmpty, book.last > 0, !own.contains(where: \.isMarked) else { return [:] }
        // Episodes without a day can be still to come, or simply have none: either count will do.
        let counts = [own.filter { date($0.day).map { $0 <= now } ?? false }, own.filter { date($0.day).map { $0 <= now } ?? true }]
            .map { $0.map(\.number).max() ?? 0 }
        guard counts.contains(where: { $0 > 0 && abs($0 - book.last) <= 2 }) else { return [:] }
        let rows = Dictionary(book.rows.map { ($0.number, $0) }, uniquingKeysWith: { first, _ in first })
        // The same number twice, as in a show with several seasons, can't be told apart by the number.
        let twice = Dictionary(grouping: own, by: \.number).filter { $1.count > 1 }.keys
        var found: [String: Mark] = [:]
        for episode in own where !twice.contains(episode.number) {
            guard let row = rows[episode.number], row.filler || row.recap else { continue }
            // Both days known and more than a few apart: another episode has this number there.
            if let here = date(episode.day), let there = date(row.day), abs(here.timeIntervalSince(there)) > 4 * 86_400 { continue }
            found[episode.id] = row.filler ? .filler : .recap
        }
        return found
    }

    private static func date(_ day: String?) -> Date? {
        guard let day, day.count >= 10 else { return nil }
        return try? Date(String(day.prefix(10)), strategy: .iso8601.year().month().day())
    }

    // MARK: The list

    typealias Page = (rows: [Row], more: Bool)

    /// Kept for weeks, for days while the show runs. Without a connection an older list still holds; nil when there is none.
    static func book(_ malID: Int, page: @escaping @Sendable (Int) async throws -> Page) async -> Book? { await Keeper.shared.book(malID, page) }

    static func ask(now: Date = Date(), page: @Sendable (Int) async throws -> Page) async throws -> Book {
        var book = Book(), newest = Date.distantPast
        for n in 1...12 {
            let found = try await page(n)
            for row in found.rows {
                book.last = max(book.last, row.number)
                newest = max(newest, date(row.day) ?? .distantPast)
                if row.filler || row.recap { book.rows.append(row) }
            }
            if !found.more { break }
        }
        let runs = book.last == 0 || now.timeIntervalSince(newest) < 60 * 86_400
        book.until = now.addingTimeInterval((runs ? 7 : 28) * 86_400)
        return book
    }

    private actor Keeper {
        static let shared = Keeper()
        private var asking: [Int: Task<Book?, Never>] = [:]
        private let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("AnimeFiller", isDirectory: true)

        func book(_ id: Int, _ page: @escaping @Sendable (Int) async throws -> Page) async -> Book? {
            let file = folder.appendingPathComponent("\(id).json")
            let kept = (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Book.self, from: $0) }
            if let kept, kept.until > Date() { return kept }
            if let running = asking[id] { return await running.value }
            let task = Task { () -> Book? in
                guard let book = try? await EpisodeFiller.ask(page: page) else { return kept }
                try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                try? JSONEncoder().encode(book).write(to: file, options: .atomic)
                return book
            }
            asking[id] = task
            let book = await task.value
            asking[id] = nil
            return book
        }
    }
}
