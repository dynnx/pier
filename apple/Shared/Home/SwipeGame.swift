import Foundation

/// Swipe to choose: two people answer the same titles, and the first one both said yes to is the match.
/// The same rules as the desktop's lib/swipe/deck.ts. No screen and no network in here.
struct SwipeGame: Equatable, Sendable {
    enum Person: Int, Sendable { case first, second
        var other: Person { self == .first ? .second : .first }
    }

    /// How a title is told apart: the same film can come from two lists under two ids.
    struct Card: Equatable, Sendable {
        var id: String
        var type: String
        var name: String
        var year: String?
        var hasPoster = true
    }

    static let size = 30
    /// Cards one person answers before handing over, so nobody waits long and nobody sees a yes.
    static let round = 5

    let ids: [String]
    private(set) var match: String?
    private var votes: [[String: Bool]] = [[:], [:]]

    init(ids: [String]) { self.ids = ids }

    /// The titles for one game: each once, each with a poster, in the order given.
    static func deck(_ cards: [Card], size: Int = size) -> [String] {
        var ids = Set<String>(), names = Set<String>(), deck: [String] = []
        for card in cards where deck.count < size {
            let name = card.name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard card.type == "movie" || card.type == "series", !card.id.isEmpty, !name.isEmpty, card.hasPoster,
                  !ids.contains(card.id), names.insert("\(card.type):\(name):\(card.year ?? "")").inserted else { continue }
            ids.insert(card.id)
            deck.append(card.id)
        }
        return deck
    }

    /// One from each list in turn, so films and shows are mixed.
    static func mixed<T>(_ a: [T], _ b: [T]) -> [T] {
        (0..<max(a.count, b.count)).flatMap { i in [i < a.count ? a[i] : nil, i < b.count ? b[i] : nil].compactMap { $0 } }
    }

    func answered(_ person: Person) -> Int { votes[person.rawValue].count }
    func next(_ person: Person) -> String? { match == nil ? ids.first { votes[person.rawValue][$0] == nil } : nil }

    /// Both went through everything and never agreed.
    var isOver: Bool { match == nil && next(.first) == nil && next(.second) == nil }

    /// Whoever ends a round also starts the next one, which halves how often the phone changes hands.
    var turn: Person {
        for (n, start) in stride(from: 0, to: ids.count, by: Self.round).enumerated() {
            let end = min(start + Self.round, ids.count), first: Person = n % 2 == 0 ? .first : .second
            if answered(first) < end { return first }
            if answered(first.other) < end { return first.other }
        }
        return .first
    }

    /// The first answer counts. Unknown titles, second answers and anything after a match do nothing.
    mutating func vote(_ person: Person, _ id: String, like: Bool) {
        guard match == nil, ids.contains(id), votes[person.rawValue][id] == nil else { return }
        votes[person.rawValue][id] = like
        if like, votes[person.other.rawValue][id] == true { match = id }
    }

    /// An earlier round is over: going back would hand the phone over again.
    func canUndo(_ person: Person) -> Bool { match == nil && answered(person) % Self.round > 0 }

    mutating func undo(_ person: Person) {
        guard canUndo(person), let last = ids.last(where: { votes[person.rawValue][$0] != nil }) else { return }
        votes[person.rawValue][last] = nil
    }
}
