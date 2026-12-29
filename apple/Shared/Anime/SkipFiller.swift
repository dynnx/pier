import Foundation

/// "Skip filler episodes": which episode comes when Pier picks one. One the person picks always plays, and half-watched
/// filler is gone on with. The only source is the mark the episode lists show (EpisodeFiller): recaps and mixed episodes
/// aren't filler, and one that isn't known is an ordinary episode, so nothing ever waits for the marks.
/// `isOn` and `skips` are each app's own, next to its settings.
enum SkipFiller {
    /// The same name in every app.
    static let key = "skipFiller"

    /// What a list showed: `all` its episodes' ids, `filler` the marked ones. Kept, so Continue Watching knows after a start.
    /// True when that was news.
    @discardableResult
    static func learn(_ all: some Sequence<String>, filler: some Sequence<String>) -> Bool { Marks.shared.learn(Set(all), Set(filler)) }
    static func isFiller(_ id: String) -> Bool { Marks.shared.has(id) }

    /// Whether going from one episode to a later one leaves out nothing but filler. `ids` is the list in order. It is so whatever
    /// this device's own switch says: another device, or the host of a room, may skip.
    static func isJump(from: String, to: String, in ids: [String]) -> Bool {
        guard let a = ids.firstIndex(of: from), let b = ids.firstIndex(of: to), a < b else { return false }
        let between = ids[(a + 1)..<b]
        return between.allSatisfy(isFiller) && (!between.isEmpty || isFiller(from))
    }

    /// The number to go on with in a list whose ids end in the number: `number`, or the first one after it that isn't skipped.
    static func number(from number: Int, last: Int?, skips: (Int) -> Bool) -> Int {
        var n = number
        while skips(n), n < last ?? .max { n += 1 }
        return skips(n) ? number : n
    }

    private final class Marks: @unchecked Sendable {
        static let shared = Marks()
        private let lock = NSLock()
        private let file = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("SkipFiller.json")
        private lazy var ids: Set<String> = (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Set<String>.self, from: $0) } ?? []

        func has(_ id: String) -> Bool { lock.withLock { ids.contains(id) } }
        func learn(_ all: Set<String>, _ filler: Set<String>) -> Bool {
            lock.withLock {
                let new = ids.subtracting(all).union(filler)
                guard new != ids else { return false }
                ids = new
                try? JSONEncoder().encode(new).write(to: file, options: .atomic)
                return true
            }
        }
    }
}
