import Foundation

/// mpv has one list of headers for everything it opens, so a subtitle from another site would be asked for with the
/// film's sign-in. Such a subtitle is therefore opened with the list empty. The film has its own copy by then, but a
/// subtitle from the film's own site needs the list, so the two kinds take turns.
struct MPVSubtitleTurns {
    struct Request {
        var token: UInt64
        var args: [String]
        var withHeaders: Bool
    }

    /// Whether the list has to be filled right now.
    private(set) var withHeaders = true
    private var running: Set<UInt64> = []
    private var waiting: [Request] = []

    /// Returns what may start now.
    mutating func ask(_ request: Request) -> [Request] {
        waiting.append(request)
        return advance()
    }

    mutating func finished(_ token: UInt64) -> [Request] {
        running.remove(token) == nil ? [] : advance()
    }

    /// Another file is being loaded. Returns what never got its turn.
    mutating func reset() -> [Request] {
        defer { self = MPVSubtitleTurns() }
        return waiting
    }

    private mutating func advance() -> [Request] {
        if running.isEmpty { withHeaders = waiting.first?.withHeaders ?? true }
        let ready = waiting.filter { $0.withHeaders == withHeaders }
        waiting.removeAll { $0.withHeaders == withHeaders }
        running.formUnion(ready.map(\.token))
        return ready
    }
}
