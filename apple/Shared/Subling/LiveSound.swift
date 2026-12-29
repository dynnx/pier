import Foundation

/// Where the picture of a live channel is in the sound that is read for it. The two have clocks of their own: an MPEG
/// clock starts again after a day, and a channel can give every viewer other adverts. Pure; times in seconds.
struct LiveSoundPlace {
    /// How far ahead of the picture the sound is read.
    static let ahead = 75.0
    /// Where the clock of an MPEG stream starts again.
    static let wrap = 8_589_934_592.0 / 90_000

    /// What separates the picture's clock from the sound's.
    private(set) var shift = 0.0
    /// Where the picture is, in seconds of sound; nil while that isn't known.
    private(set) var now: Double?
    private var last: (time: Double, at: Date)?
    private var lostSince: Date?

    /// Looks again. `picture`: its place on its own clock; `isStill`: paused or short of data; `waiting`: seconds of video
    /// it has loaded. Returns up to where the sound may be read.
    mutating func follow(_ picture: Double, in clock: MadeClock, isStill: Bool, speed: Double, waiting: Double, at date: Date) -> Double {
        // The clocks differed for a while (an advert of its own for each viewer) and agree again.
        // A clock that started again counts on from 2^33 ticks for who was there before, and from 0 for who came later.
        if shift != 0 || lostSince != nil, let exact = [0, -Self.wrap, Self.wrap].first(where: { clock.sound(picture + $0, beyond: 5) != nil }), exact != shift {
            shift = exact
            last = nil
            now = nil
        }
        let time = picture + shift
        let passed = last.map { isStill ? 0 : date.timeIntervalSince($0.at) * speed } ?? 0
        if last == nil || isStill || abs(time - (last?.time ?? 0)) > 0.001 { last = (time, date) }
        // The clock can start again at an advert, so the nearest place counts.
        now = clock.sound(time, near: now.map { $0 + min(passed, 1) }, beyond: 30)
        let until = (now ?? max(0, clock.end - 10)) + Self.ahead
        if now != nil || clock.end == 0 { lostSince = nil; return until }
        // No such moment in the sound. The two clocks may simply differ: both ends are at the live edge, so the
        // picture is as far behind the end of the sound as it has data waiting.
        guard let since = lostSince else { lostSince = date; return until }
        if date.timeIntervalSince(since) > 6, let edge = clock.edge {
            shift += edge - waiting - time
            lostSince = nil
        }
        return until
    }
}

/// The picture of a channel always comes first: whether the second connection, which reads the sound, has to go.
struct LivePictureGuard {
    /// For an account that is known to allow one connection.
    static let onlyOne = "This channel's account has no connection to spare, and the picture needs it."
    static let gaveWay = "The picture stopped, so Subling stopped listening. This channel may allow only one connection at a time."

    private var hungrySince: Date?

    /// `opened`: when the sound's connection was there, and its container; nil before. `isHungry`: the picture waits for data.
    mutating func mustGo(opened: (at: Date, format: String)?, isPlaying: Bool, isHungry: Bool, at date: Date) -> Bool {
        // Just after the second connection, or on a channel that isn't made of small files, that connection is the
        // likely reason.
        let isLikely = opened.map { date.timeIntervalSince($0.at) < 20 || $0.format != "hls" } ?? false
        guard isPlaying else { return isLikely }
        guard isHungry else { hungrySince = nil; return false }
        guard let since = hungrySince else { hungrySince = date; return false }
        return date.timeIntervalSince(since) > 2 && isLikely
    }

    /// A channel made of small files whose sound broke off after a while of listening is worth another try.
    static func isWorthAnotherTry(opened: (at: Date, format: String)?, at date: Date) -> Bool {
        opened.map { $0.format == "hls" && date.timeIntervalSince($0.at) > 30 } ?? false
    }
}
