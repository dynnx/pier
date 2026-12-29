import Foundation

/// Home's three rows that change by themselves, by the names every Pier gives them: hiding or moving one does it everywhere.
enum HomeMomentRow {
    static let finished = "because-you-finished", mood = "mood-now", moreMood = "mood-more"
    static let all = [finished, mood, moreMood]
    /// What they are called while there is nothing to say what for.
    static func usualTitle(_ id: String) -> String {
        switch id {
        case finished: "Because you finished it"
        case mood: "For this time of day"
        default: "More for this time of day"
        }
    }
    /// Fewer than this and the row isn't shown.
    static func fewest(_ id: String) -> Int { id == finished ? 4 : 5 }
}

/// When somebody opens Home, by the clock of their own device.
struct HomeMoment: Equatable {
    enum Time: String { case morning, afternoon, evening, late }
    var time: Time
    var isWeekend: Bool
    /// Turns the pages, so the same evening tomorrow shows other titles.
    var day: Int

    private static let nightEnds = 5
    init(_ now: Date, calendar: Calendar = .current) {
        let hour = calendar.component(.hour, from: now)
        // After midnight it is still the evening of the day before.
        let date = hour < Self.nightEnds ? calendar.date(byAdding: .day, value: -1, to: now) ?? now : now
        let isLate = hour < Self.nightEnds || hour >= 22
        time = isLate ? .late : hour < 11 ? .morning : hour < 17 ? .afternoon : .evening
        let week = calendar.component(.weekday, from: date)
        isWeekend = week == 1 || week == 7 || (week == 6 && (time == .evening || isLate))
        // As the computers write a day, so every Pier shows the same titles on it.
        var years = Calendar(identifier: .gregorian)
        years.timeZone = calendar.timeZone
        let parts = years.dateComponents([.year, .month, .day], from: date)
        day = (parts.year ?? 0) * 10_000 + (parts.month ?? 0) * 100 + (parts.day ?? 0)
    }
    init(time: Time, isWeekend: Bool, day: Int) { (self.time, self.isWeekend, self.day) = (time, isWeekend, day) }

    /// The two rows of a moment, the main one first.
    var moods: [HomeMood] {
        switch time {
        case .afternoon: [.family, .adventure]
        case .morning: [isWeekend ? .slow : .easy, .breakfast]
        case .evening: [isWeekend ? .movieNight : .tonight, .series]
        case .late: isWeekend ? [.upLate, .bed] : [.bed, .shortFilms]
        }
    }
    func mood(_ row: String) -> HomeMood { moods[row == HomeMomentRow.mood ? 0 : 1] }
}

/// What suits a moment. The words, kinds and lengths are the computer's (`app/src/lib/home-moods.ts`).
struct HomeMood: Equatable {
    var id: String
    var title: String
    var isFilm = true
    /// Any of these, by their names at Cinemeta.
    var genres: [String]
    var longest: Int?
    var shortest: Int?
    /// Only films rated for children too.
    var isFamily = false

    static let easy = HomeMood(id: "easy", title: "An easy start to the day", genres: ["Comedy", "Family"], longest: 110)
    static let slow = HomeMood(id: "slow", title: "A slow weekend morning", genres: ["Animation", "Family"], isFamily: true)
    static let breakfast = HomeMood(id: "breakfast", title: "Short episodes for breakfast", isFilm: false, genres: ["Comedy"], longest: 30)
    static let family = HomeMood(id: "family", title: "For the whole family", genres: ["Family", "Animation"], isFamily: true)
    static let adventure = HomeMood(id: "adventure", title: "An afternoon adventure", genres: ["Adventure"])
    static let tonight = HomeMood(id: "tonight", title: "Good films for tonight", genres: ["Drama", "Mystery"], longest: 130, shortest: 80)
    static let series = HomeMood(id: "series", title: "A series for the evening", isFilm: false, genres: ["Drama", "Mystery"])
    static let movieNight = HomeMood(id: "movie-night", title: "Movie night", genres: ["Adventure", "Drama"], shortest: 110)
    static let shortFilms = HomeMood(id: "short-films", title: "Shorter films for late", genres: ["Comedy", "Drama"], longest: 95, shortest: 60)
    static let bed = HomeMood(id: "bed", title: "Short episodes before bed", isFilm: false, genres: ["Comedy", "Animation"], longest: 30)
    static let upLate = HomeMood(id: "up-late", title: "Mysteries for a late night", genres: ["Mystery", "Thriller"], shortest: 80)

    static let pages = 3
    func page(_ day: Int) -> Int { 1 + day % Self.pages }

    private static let filmGenres = ["Comedy": 35, "Family": 10751, "Animation": 16, "Adventure": 12, "Drama": 18, "Mystery": 9648, "Thriller": 53]
    private static let showGenres = ["Comedy": 35, "Family": 10751, "Animation": 16, "Adventure": 10759, "Drama": 18, "Mystery": 9648]
    /// What TMDB is asked for. Only a kind and a length, nothing about the person.
    var tmdbQuery: [String: String] {
        let ids = isFilm ? Self.filmGenres : Self.showGenres
        // "|" means any of them.
        var query = ["with_genres": genres.compactMap { ids[$0] }.map(String.init).joined(separator: "|"), "vote_average.gte": "7",
                     "vote_count.gte": isFilm ? "800" : "300", "sort_by": "popularity.desc"]
        if let longest { query["with_runtime.lte"] = "\(longest)" }
        // TMDB keeps 0 for a length it does not know.
        if longest != nil || shortest != nil { query["with_runtime.gte"] = "\(shortest ?? 5)" }
        if isFamily { query["certification_country"] = "US"; query["certification.lte"] = "PG" }
        return query
    }
    /// Whether a title has the length the row promises. A length that is not known does not.
    func fits(minutes: Int?) -> Bool {
        guard longest != nil || shortest != nil else { return true }
        return minutes.map { $0 <= longest ?? .max && $0 >= shortest ?? 0 } ?? false
    }
    /// Cinemeta has no age ratings: a film for the family has to be called one.
    func fits(genres: [String]) -> Bool { !isFamily || (genres.contains("Family") && !genres.contains("Horror")) }

    /// "1h 28min", "28 min"
    static func minutes(_ words: String?) -> Int? {
        guard let words else { return nil }
        let hours = words.firstMatch(of: #/(?i)(\d+)\s*h/#).flatMap { Int($0.1) }, rest = words.firstMatch(of: #/(?i)(\d+)\s*m/#).flatMap { Int($0.1) }
        return hours == nil && rest == nil ? nil : (hours ?? 0) * 60 + (rest ?? 0)
    }
}

/// The moment Home was opened. It stays while somebody looks, and is read again only when Home opens after a while elsewhere.
struct HomeVisit {
    static let away: TimeInterval = 10 * 60
    private(set) var moment: HomeMoment
    private var leftAt: Date?
    init(_ now: Date = Date()) { moment = HomeMoment(now) }
    mutating func left(_ now: Date = Date()) { if leftAt == nil { leftAt = now } }
    /// Whether the moment is another one now.
    mutating func came(_ now: Date = Date()) -> Bool {
        defer { leftAt = nil }
        guard let leftAt, abs(now.timeIntervalSince(leftAt)) >= Self.away else { return false }
        let new = HomeMoment(now)
        defer { moment = new }
        return new != moment
    }
}

/// Something the person finished: a film, a show or a manga.
struct HomeFinished: Equatable {
    /// A show still has to be checked: its last place alone does not say every episode was seen.
    enum Kind: String { case film, show, manga }
    var kind: Kind
    var id: String
    var name: String
    var at: Date?
    var isAnime = false

    static let tried = 8, checked = 8

    /// "Dune: Part Two" and "dune part two" are the same title.
    static func key(_ name: String) -> String { String(name.lowercased().unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }.map(Character.init)) }
    static func key(_ kind: Kind, _ name: String) -> String { "\(kind.rawValue):\(key(name))" }

    /// What was finished, the newest first, each thing once and nothing that Continue Watching shows. Shows still need their check.
    static func things(_ all: [HomeFinished], open: Set<String>, now: Date = Date()) -> [HomeFinished] {
        var seen = Set<String>(), shows = 0
        // A clock that runs ahead must not keep one title at the front for good.
        func when(_ thing: HomeFinished) -> Date { thing.at.flatMap { $0 <= now.addingTimeInterval(86_400) ? $0 : nil } ?? .distantPast }
        return Array(all.enumerated().sorted { (when($0.element), $1.offset) > (when($1.element), $0.offset) }.map(\.element).filter { thing in
            let keys = ["\(thing.kind.rawValue)|\(thing.id)", key(thing.kind, thing.name)]
            guard !thing.name.isEmpty, !open.contains(thing.id), !open.contains(keys[1]), !keys.contains(where: seen.contains) else { return false }
            seen.formUnion(keys)
            if thing.kind == .show { shows += 1 }
            return thing.kind != .show || shows <= checked
        }.prefix(tried + checked))
    }

    /// Whether every episode that is out was seen. Nobody knows without a list.
    static func hasAll(_ released: [String], seen: (String) -> Bool) -> Bool { !released.isEmpty && released.allSatisfy(seen) }

    struct Title { var id: String, name: String, isFilm: Bool, otherIDs: [String] = [] }
    /// What is left to watch: each title once, and nothing the person has, saw or said no to.
    static func left<T>(_ titles: [T], own: Set<String>, limit: Int = 24, as title: (T) -> Title, leaveOut: (T) -> Bool = { _ in false }) -> [T] {
        var seen = own
        return Array(titles.filter { item in
            let t = title(item), name = key(t.name), keys = [t.id] + t.otherIDs + [key(t.isFilm ? .film : .show, name.isEmpty ? t.id : t.name)]
            guard !keys.contains(where: seen.contains), !leaveOut(item) else { return false }
            seen.formUnion(keys)
            return true
        }.prefix(limit))
    }
}
