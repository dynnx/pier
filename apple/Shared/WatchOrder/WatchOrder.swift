import Foundation

/// One part of a series of anime or films, in the row "Watch order". The rules are the computer's (`app/src/lib/watch-order.ts`).
struct WatchStep: Identifiable, Hashable {
    enum Kind: Hashable { case season, film, extra }
    var id: String
    var name: String
    var poster: String?
    var kind: Kind
    /// What the source calls an extra: "OVA", "ONA", "SPECIAL".
    var format = ""
    var year: Int?
    /// "2024-10-05", empty when nobody knows.
    var date = ""
    var episodes: Int?
    var isHere = false
    var isUpcoming = false
    /// Its last episode is out.
    var isOver = false
    var isAdult = false
    /// How many episodes came before it, counted from each earlier season on.
    var before: [Int] = []

    /// "12 episodes · 2024"
    var facts: String {
        let what: String? = switch kind {
        case .film: "Movie"
        case .extra: format.uppercased() == "SPECIAL" ? "Special" : format.replacingOccurrences(of: "_", with: " ").uppercased()
        case .season: episodes.map { "\($0) \($0 == 1 ? "episode" : "episodes")" }
        }
        return [what, isUpcoming ? "Not out yet" : year.map(String.init)].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

enum WatchOrder {
    static func kind(format: String?, isFilm: Bool = false) -> WatchStep.Kind {
        let format = (format ?? "").uppercased()
        if isFilm || format == "MOVIE" { return .film }
        return ["OVA", "ONA", "SPECIAL", "MUSIC", "TV_SHORT"].contains(format) ? .extra : .season
    }

    /// What is out by its day, then what is announced. No day known goes to the end of its part. 18+ parts stay out while those are hidden.
    static func byRelease(_ all: [WatchStep], hidesAdult: Bool) -> [WatchStep] {
        var seen = Set<String>()
        let once = all.filter { (!hidesAdult || !$0.isAdult || $0.isHere) && seen.insert($0.id).inserted }
        guard once.count > 1 else { return [] }
        func rank(_ step: WatchStep) -> (Int, String) { (step.isUpcoming ? 1 : 0, step.date.isEmpty ? "9999" : step.date) }
        var steps = once.enumerated().sorted { (rank($0.element).0, rank($0.element).1, $0.offset) < (rank($1.element).0, rank($1.element).1, $1.offset) }.map(\.element)
        var before: [Int] = []
        for at in steps.indices where steps[at].kind == .season {
            steps[at].before = before
            before = steps[at].episodes.map { count in count > 0 ? [count] + before.map { $0 + count } : [] } ?? []
        }
        return steps
    }

    // MARK: Story

    struct Day: Codable, Hashable, Sendable {
        var year: Int?, month: Int?, day: Int?
        /// Surely later: a year alone says nothing about the months of that year.
        func isLater(than other: Day?) -> Bool {
            for (a, b) in [(year, other?.year), (month, other?.month), (day, other?.day)] {
                guard let a, let b, a > 0, b > 0 else { return false }
                if a != b { return a > b }
            }
            return false
        }
        var text: String { year.map { String(format: "%04d-%02d-%02d", $0, month ?? 1, day ?? 1) } ?? "" }
    }

    /// The order the story happens in, from links "this one, then that one". Only where the links leave no choice, and only where it isn't
    /// the order the parts came out in anyway.
    static func story(links: [(Int, Int)], days: [Int: Day]) -> [Int]? {
        var next: [Int: Set<Int>] = [:], waits: [Int: Int] = [:]
        for (a, b) in links {
            if a == b { return nil }
            if waits[a] == nil { waits[a] = 0 }
            if next[a, default: []].insert(b).inserted { waits[b, default: 0] += 1 }
        }
        var order: [Int] = [], ready = waits.filter { $0.value == 0 }.map(\.key)
        while !ready.isEmpty {
            guard ready.count == 1 else { return nil }
            let id = ready[0]
            order.append(id)
            ready = []
            for then in next[id] ?? [] {
                waits[then]! -= 1
                if waits[then] == 0 { ready.append(then) }
            }
        }
        guard order.count > 1, order.count == waits.count else { return nil }
        for (at, a) in order.enumerated() { for b in order[(at + 1)...] where days[a]?.isLater(than: days[b]) == true { return order } }
        return nil
    }

    /// The seasons and films that came out after the open one.
    static func next(_ steps: [WatchStep]) -> [WatchStep] {
        guard let here = steps.firstIndex(where: \.isHere) else { return [] }
        return steps[(here + 1)...].filter { !$0.isUpcoming && $0.kind != .extra }
    }

    /// The steps in the order of the story, and those the story gives no place.
    static func inStory(_ steps: [WatchStep], _ story: [String]?) -> (story: [WatchStep], apart: [WatchStep])? {
        guard let story else { return nil }
        let told = story.compactMap { id in steps.first { $0.id == id } }
        return told.count > 1 ? (told, steps.filter { !story.contains($0.id) }) : nil
    }

    // MARK: Seen

    /// An entry numbers its own episodes from 1, but a tick is also kept under IMDb's number, which may go on from the season before: episode 1 is
    /// then 13 as well, and that is no second episode.
    static func seen(_ kept: Set<Int>, of step: WatchStep) -> Int {
        guard let episodes = step.episodes, episodes > 0 else { return kept.count }
        let own = kept.filter { $0 <= episodes }
        func real(_ off: Int) -> Set<Int> { own.filter { !kept.contains($0 - off) || kept.contains($0 + off) } }
        let shifted = own.isEmpty ? nil : step.before.first { off in real(off).allSatisfy { kept.contains($0 + off) } }
        return shifted.map { real($0).count } ?? own.count
    }

    /// The episode numbers of ticks like "kitsu:12:3" and "tt12:2:3". Specials don't count.
    static func numbers(_ videos: some Sequence<String>) -> Set<Int> {
        Set(videos.compactMap { video in
            guard let place = WatchedTicks.place(of: video), let read = WatchedTicks.read(place.key), let episode = Int(place.episode), episode > 0,
                  read.season != "0" || !read.title.hasPrefix("tt") else { return nil }
            return episode
        })
    }
}

/// Every part of an anime by AniList's links, a whole generation in one question.
struct AnimeParts: Codable {
    struct Part: Codable, Hashable {
        var id: Int
        var name: String
        var poster: String?
        var format: String?
        var episodes: Int?
        var year: Int?
        var day: WatchOrder.Day
        var isUpcoming: Bool
        var isOver: Bool
        var isAdult: Bool

        init?(_ json: [String: Any]) {
            guard let id = json["id"] as? Int, json["type"] as? String ?? "ANIME" == "ANIME" else { return nil }
            let title = json["title"] as? [String: Any] ?? [:], start = json["startDate"] as? [String: Any] ?? [:]
            guard let name = ["english", "romaji", "native"].lazy.compactMap({ title[$0] as? String }).map({ $0.trimmingCharacters(in: .whitespaces) }).first(where: { !$0.isEmpty }) else { return nil }
            self.id = id
            self.name = name
            let cover = json["coverImage"] as? [String: Any]
            poster = cover?["extraLarge"] as? String ?? cover?["large"] as? String
            format = json["format"] as? String
            episodes = json["episodes"] as? Int
            day = .init(year: start["year"] as? Int, month: start["month"] as? Int, day: start["day"] as? Int)
            year = json["seasonYear"] as? Int ?? day.year
            isUpcoming = json["status"] as? String == "NOT_YET_RELEASED"
            isOver = json["status"] as? String == "FINISHED"
            isAdult = json["isAdult"] as? Bool == true
        }
        func step(id: String, isHere: Bool) -> WatchStep {
            WatchStep(id: id, name: name, poster: poster, kind: WatchOrder.kind(format: format), format: format ?? "", year: year, date: day.text, episodes: episodes,
                      isHere: isHere, isUpcoming: isUpcoming, isOver: isOver, isAdult: isAdult)
        }
    }

    private(set) var parts: [Part] = []
    /// Nil as well when one part wasn't answered: that one may be what makes it another order.
    private(set) var story: [Int]?
    /// Every part was answered: worth keeping.
    private(set) var isWhole = false
    /// One of its seasons was told again as another anime.
    private(set) var isRetold = false

    private static let fields = "id type format episodes status seasonYear isAdult title { english romaji native } coverImage { extraLarge large } startDate { year month day }"
    static let query = """
        query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, type: ANIME) { \(fields)
          relations { edges { relationType(version: 2) node { \(fields) } } }
        } } }
        """
    private static let follows: Set<String> = ["SEQUEL", "PREQUEL", "PARENT", "SIDE_STORY"]
    static let mostParts = 40, mostSteps = 6

    /// `ask` sends `query` with these ids and gives the answer's "data".
    static func find(from root: Int, ask: ([Int]) async throws -> Data) async throws -> AnimeParts {
        var found: [Int: Part] = [:], order: [Int] = [], links: [(Int, Int)] = [], isRetold = false, known: Set<Int> = [root], answered = Set<Int>(), frontier = [root]
        for _ in 0..<mostSteps where !frontier.isEmpty && known.count <= mostParts {
            let asked = Array(frontier.prefix(50))
            let answer: Data
            do { answer = try await ask(asked) } catch { if found.isEmpty { throw error }; break }
            let data = (try? JSONSerialization.jsonObject(with: answer)) as? [String: Any]
            let media = (data?["Page"] as? [String: Any])?["media"] as? [[String: Any]] ?? []
            // AniList answers in its own order; the list must not change from one time to the next.
            let byId = Dictionary(media.compactMap { one in (one["id"] as? Int).map { ($0, one) } }, uniquingKeysWith: { a, _ in a })
            frontier = []
            for id in asked {
                guard let one = byId[id] else { continue }
                answered.insert(id)
                if found[id] == nil, let part = Part(one) { found[id] = part; order.append(id) }
                for edge in (one["relations"] as? [String: Any])?["edges"] as? [[String: Any]] ?? [] {
                    guard let how = edge["relationType"] as? String, let node = edge["node"] as? [String: Any], let other = node["id"] as? Int else { continue }
                    if how == "ALTERNATIVE", (node["type"] as? String ?? "ANIME") == "ANIME", let part = found[id], WatchOrder.kind(format: part.format) == .season { isRetold = true }
                    guard follows.contains(how) else { continue }
                    if how == "SEQUEL" { links.append((id, other)) }
                    if how == "PREQUEL" { links.append((other, id)) }
                    guard known.insert(other).inserted else { continue }
                    if let part = Part(node) { found[other] = part; order.append(other) }
                    frontier.append(other)
                }
            }
        }
        var out = AnimeParts()
        out.parts = order.compactMap { found[$0] }
        out.isRetold = isRetold
        if answered == known { out.isWhole = true; out.story = WatchOrder.story(links: links, days: found.mapValues(\.day)) }
        return out
    }
}

/// What a page knows of the series its anime belongs to.
struct AnimeOrder {
    var steps: [WatchStep] = []
    /// The ids in the order of the story, where that is another one.
    var story: [String]?
    /// Every part is known and none was told twice: a chapter named for a season can only mean this one.
    var isSure = false
}

extension AnimeParts {
    /// `kitsu` turns AniList numbers into the ids the add-ons know.
    func order(root: Int, openId: String, hidesAdult: Bool, kitsu: [Int: Int]) -> AnimeOrder {
        // Two parts that share one Kitsu entry would be the same row twice.
        let times = Dictionary(parts.compactMap { kitsu[$0.id] }.map { ($0, 1) }, uniquingKeysWith: +)
        func id(_ part: Int) -> String {
            if part == root { return openId }
            guard let number = kitsu[part], times[number] == 1 else { return "anilist:\(part)" }
            return "kitsu:\(number)"
        }
        let all = parts.map { $0.step(id: id($0.id), isHere: $0.id == root) }
        return AnimeOrder(steps: all.count > 1 ? WatchOrder.byRelease(all, hidesAdult: hidesAdult) : all, story: story?.map(id), isSure: isWhole && !isRetold)
    }
}
