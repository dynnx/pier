import Foundation

/// What a person set themselves and keeps in `own.<profile>.json`: of its kinds the Apple apps have the radio stations. The format and the examples every
/// app is tested against are in tools/parity (KEYS.md, examples/own.json); the rules are the computer's (`app/src/lib/tv-link/own-lines.ts`).
enum OwnLines {
    struct Last: Codable, Equatable {
        var at: Double
        /// Nil for one that was taken off.
        var v: LinkValue?
    }
    typealias Known = [String: Last]

    static func known(_ raw: [String: LinkValue]) -> Known {
        raw.compactMapValues { row in row["at"]?.number.map { Last(at: $0, v: row["v"].flatMap { $0.isNull ? nil : $0 }) } }
    }

    struct Round {
        /// What the file is missing.
        var news: [String: LinkItem] = [:]
        /// What to put here, or to take off (null), and the time it has in the file.
        var take: [String: LinkItem] = [:]
        /// Times of what is known after this round.
        var at: [String: Double] = [:]
        /// What was taken off here and the file does not say yet.
        var gone: [String: Double] = [:]
        /// The file would take away far more than a person does: nothing was taken or written.
        var stopped = false
    }

    private static func past(_ at: Double, _ held: Double) -> Double { min(LinkSync.latest, max(at, held + 1)) }

    /// Whether the file already says all that this device would send.
    private static func covers(_ theirs: LinkValue, _ own: LinkValue) -> Bool { (own.object ?? [:]).allSatisfy { (theirs[$0.key] ?? .null) == $0.value } }

    /// Adds up what the file and this device hold under one prefix. `known` is nil before the first round; `local` has the time of the last change, 0 when
    /// nobody knows it. With `timed`, other services write to the store too: a value older than what is known came from one of those and is not a choice.
    /// With `hold`, a round that would take off far too many goes on without those: they stay as they are here.
    static func round(_ prefix: String, _ file: [String: LinkItem], local: [String: LinkItem], known held: Known?, gone: [String: Double],
                      timed: Bool = false, hold: Bool = false) -> Round {
        let first = held == nil, known = held ?? [:]
        var round = Round(), lost: [String] = []
        for key in Set(file.keys).union(known.keys).union(local.keys).union(gone.keys) where key.hasPrefix(prefix) && key.count > prefix.count {
            let item = file[key], own = local[key], last = known[key]
            func send(_ at: Double, _ v: LinkValue) {
                round.at[key] = at
                round.news[key] = LinkItem(at: at, v: v.isNull ? .null : .object((item?.v.object ?? [:]).merging(v.object ?? [:]) { $1 }))
            }
            // One that is older than what was known was put back; what was known counts.
            let newer = item.map { $0.at > (last?.at ?? -1) } ?? false
            // Taken off here and set again, or chosen again, after what the file says. The value may be the one that is known.
            let again = max(first ? 0 : gone[key] ?? 0, timed ? own?.at ?? 0 : 0)

            if let own {
                let isSame = item.map { !$0.v.isNull && covers($0.v, own.v) } ?? false
                if isSame, let item {
                    let at = max(item.at, last?.at ?? 0)
                    round.at[key] = at
                    if item.at < at { send(at, own.v) }
                } else if let last, last.v == own.v {
                    round.at[key] = last.at
                    if item == nil || item!.at < last.at { send(last.at, own.v) } else if newer, again > item!.at { send(past(again, item!.at), own.v) } else if newer { round.take[key] = item }
                } else if let last, timed, own.at <= last.at {
                    if let item { round.take[key] = item }
                } else {
                    let at = last.map { past(own.at, $0.at) } ?? max(1, own.at)
                    // One nobody here knew about yet is never taken off by a file.
                    if let item, newer, item.at >= at, last != nil || !item.v.isNull { round.take[key] = item } else { send(past(at, item?.at ?? 0), own.v) }
                }
                if round.take[key]?.v.isNull == true { lost.append(key) }
                continue
            }

            let off = first ? nil : gone[key]
            if let item {
                if item.v.isNull { round.at[key] = item.at } else if let off, !(newer && item.at >= off) {
                    send(past(off, item.at), .null)
                    round.gone[key] = off
                } else if let last, last.v == nil, !newer { send(last.at, .null) } else { round.take[key] = item }
            } else if let off, let last, last.v != nil {
                send(past(off, last.at), .null)
                round.gone[key] = off
            }
            // Otherwise it was taken off before the file ever had it: nothing to tell.
        }
        if lost.count > 20, lost.count * 4 > local.count {
            guard hold else { return Round(gone: gone, stopped: true) }
            for key in lost { round.take[key] = nil; round.at[key] = known[key]?.at }
        }
        return round
    }
}
