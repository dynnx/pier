import Foundation

/// Which title of an own channel plays, and from where. The same as `app/src/lib/own-channels/tune.ts`.
struct OwnTune: Hashable, Sendable {
    var channel: String
    var name: String
    /// When its programme starts: that tells which one it is.
    var slot: Int
    /// Where to start, in milliseconds. Without it: at the minute that runs now.
    var at: Int?
    /// Watching it counts as watched.
    var count: Bool
    /// How many titles in a row had nothing that plays.
    var failed = 0

    /// Up to here behind, the next title still starts at its beginning.
    private static let late = 10 * 60_000
    private static let maxFails = 8

    init(_ channel: OwnChannel, _ slot: OwnChannel.Slot, at: Int? = nil) {
        (self.channel, name, self.slot, self.at, count) = (channel.id, channel.name, slot.start, at, channel.count)
    }
    /// Tuning in.
    init?(_ channel: OwnChannel, now: Int, fromStart: Bool = false) {
        guard let slot = channel.slot(at: now) else { return nil }
        self.init(channel, slot, at: fromStart ? 0 : nil)
    }

    /// Worked out when the video opens: finding a source can take a minute.
    func start(_ now: Int) -> Int { max(0, at ?? now - slot) }

    /// What follows it. `failed`: nothing played it, so the next one starts at once.
    func next(on channel: OwnChannel?, now: Int, failed: Bool = false) -> OwnTune? {
        guard let channel else { return nil }
        var tune: OwnTune
        if let next = channel.slot(at: slot).flatMap({ channel.slot(after: $0) }), failed || now - next.start <= Self.late {
            tune = OwnTune(channel, next, at: 0)
        } else {
            guard let live = channel.slot(at: now) else { return nil }
            tune = OwnTune(channel, live)
        }
        if failed { tune.failed = self.failed + 1 }
        return tune
    }

    /// Everything on it was tried, or so much in a row that another would not play either.
    func givesUp(on channel: OwnChannel) -> Bool {
        failed + 1 >= min(Self.maxFails, (channel.lineup(at: slot)?.items ?? []).reduce(0) { $0 + $1.episodes })
    }

    /// It is shorter than was thought, and its minute lies behind the end. In seconds.
    static func endedAtOnce(duration: Double, start: Double) -> Bool { duration > 0 && start > 0 && start >= duration - 30 }
}
