import Foundation

// Episodes and films ticked as watched, the same on every device of a Pier account. One value holds a whole season, with
// a time for each episode, so two devices that tick different episodes both keep what they ticked.
//
// The format is in tools/parity/KEYS.md, and every app runs the examples in tools/parity/examples/seen.json.

enum WatchedTicks {
    static let prefix = "seen|"
    /// Episode number, then the second it was ticked, or minus the second it was unticked.
    typealias Ticks = [String: Double]
    typealias Shelf = [String: Ticks]

    /// A film's one entry, and the season of an anime, which counts on its own.
    private static let none = "0"
    /// In milliseconds this is the last time the sync format can hold.
    private static let lastSecond = 4_503_599_627_370.0
    /// The time a tick gets when nobody noted one: any real change is newer.
    static let unknown = 1.0

    // MARK: Where a tick is kept

    /// Digits written the one way every app writes them, "01" as "1".
    private static func number(_ text: Substring) -> String? {
        guard (1...5).contains(text.utf8.count), text.utf8.allSatisfy({ (48...57).contains($0) }) else { return nil }
        return Int(text).map(String.init)
    }
    private static func isTitle(_ parts: ArraySlice<Substring>) -> Bool {
        func digits(_ text: Substring) -> Bool { !text.isEmpty && text.utf8.allSatisfy { (48...57).contains($0) } }
        guard let first = parts.first else { return false }
        if parts.count == 1 { return first.hasPrefix("tt") && digits(first.dropFirst(2)) }
        return parts.count == 2 && ["kitsu", "mal", "anilist", "anidb"].contains(first) && digits(parts[parts.startIndex + 1])
    }

    /// Where a video is kept: `tt1:2:3` in `seen|tt1|2`, `kitsu:9:4` in `seen|kitsu:9|0`, a film in `seen|<title>`.
    /// Nil for an id that stays on this device.
    static func place(of video: String) -> (key: String, episode: String)? {
        let parts = video.split(separator: ":", omittingEmptySubsequences: false)
        if isTitle(parts[...]) { return (prefix + video, none) }
        guard parts.count == 3, let episode = number(parts[2]) else { return nil }
        if isTitle(parts[..<1]), let season = number(parts[1]) { return ("\(prefix)\(parts[0])|\(season)", episode) }
        return isTitle(parts[..<2]) ? ("\(prefix)\(parts[0]):\(parts[1])|\(none)", episode) : nil
    }

    /// The title and season of a key, nil for one only a newer version knows.
    static func read(_ key: String) -> (title: String, season: String?)? {
        guard key.hasPrefix(prefix) else { return nil }
        let parts = key.dropFirst(prefix.count).split(separator: "|", omittingEmptySubsequences: false)
        guard let title = parts.first, parts.count <= 2, isTitle(title.split(separator: ":", omittingEmptySubsequences: false)[...]) else { return nil }
        guard parts.count == 2 else { return (String(title), nil) }
        return number(parts[1]) == nil ? nil : (String(title), String(parts[1]))
    }

    /// The id an episode or film goes by in the apps.
    static func video(_ key: String, _ episode: String) -> String? {
        guard let (title, season) = read(key) else { return nil }
        guard let season else { return title }
        return title.hasPrefix("tt") ? "\(title):\(season):\(episode)" : "\(title):\(episode)"
    }

    // MARK: Joining

    /// What can be read of a value. Nothing for `null`: no device clears a season by leaving it out.
    static func ticks(_ value: LinkValue?) -> Ticks {
        (value?["e"]?.object ?? [:]).reduce(into: [:]) { out, row in
            guard let time = row.value.number, time != 0, time.rounded() == time, abs(time) <= lastSecond, number(row.key[...]) == row.key else { return }
            out[row.key] = time
        }
    }

    /// Per episode the later one counts. In the same second, watched wins.
    static func join(_ a: Ticks, _ b: Ticks) -> Ticks {
        a.merging(b) { x, y in abs(x) == abs(y) ? max(x, y) : abs(x) > abs(y) ? x : y }
    }

    /// The time a change made here gets: always later than what it replaces, also when that came from a clock that runs ahead.
    static func changed(from held: Double?, now: Double) -> Double {
        min(lastSecond, max((now / 1000).rounded(.down), abs(held ?? 0) + 1))
    }

    /// What the store on this device says, with a time for each. Only `unticked`, which a person did, unticks: an episode that is
    /// merely missing keeps what was known. On the very first round nobody knows when the ticks were made, so any real change
    /// elsewhere is newer.
    static func stamped(_ known: Shelf, watched: some Sequence<String>, unticked: some Sequence<String>, now: Double, first: Bool) -> Shelf {
        var out = known
        func put(_ video: String, _ on: Bool) {
            guard let place = place(of: video) else { return }
            let held = out[place.key]?[place.episode]
            if let held, (held > 0) == on { return }
            let time = first ? unknown : changed(from: held, now: now)
            out[place.key, default: [:]][place.episode] = on ? time : -time
        }
        for video in unticked { put(video, false) }
        for video in watched { put(video, true) }
        return out
    }

    struct Round {
        /// What the file is missing, by key: when it changed, in milliseconds, and the value.
        var news: [String: (at: Double, value: LinkValue)] = [:]
        var local: Shelf
        /// The file would untick far more than a person does: nothing was taken or written.
        var stopped = false
    }

    /// Adds up the ticks in the file and the ones here. `file` holds the value of each key.
    static func round(_ file: [String: LinkValue], _ local: Shelf) -> Round {
        var joined = local
        for (key, value) in file where read(key) != nil {
            let theirs = ticks(value)
            if !theirs.isEmpty { joined[key] = join(local[key] ?? [:], theirs) }
        }
        if losesTooMuch(local, joined) { return Round(local: local, stopped: true) }
        var out = Round(local: joined)
        for (key, ticks) in joined where !ticks.isEmpty {
            let held = file[key]?.object ?? [:]
            var value = held
            value["e"] = .object((held["e"]?.object ?? [:]).merging(ticks.mapValues(LinkValue.number)) { $1 })
            if value != held { out.news[key] = ((ticks.values.map(abs).max() ?? 0) * 1000, .object(value)) }
        }
        return out
    }

    /// More than 20 titles and more than a quarter of them. Titles unticked in the same second are one thing the person did.
    static func losesTooMuch(_ before: Shelf, _ after: Shelf) -> Bool {
        var titles = Set<String>(), lost: [String: Set<Double>] = [:]
        for (key, ticks) in before {
            let title = read(key)?.title ?? key
            for (episode, time) in ticks where time > 0 {
                titles.insert(title)
                if let now = after[key]?[episode], now < 0 { lost[title, default: []].insert(now) }
            }
        }
        let acts = Set(lost.map { title, times in times.count == 1 ? "at \(times.first!)" : title })
        return acts.count > 20 && lost.count * 4 > titles.count
    }
}
