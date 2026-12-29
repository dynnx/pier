import Foundation

/// Wrong PINs, counted the same way in every Pier app: five free tries, then a wait that grows with each one that follows.
/// The tries belong to the PIN itself, so every place that asks for it shares them, a restart keeps them, and a new PIN starts clean.
@MainActor
enum PinTries {
    /// The clock on the wall could be set forward to end a wait.
    typealias Moment = SteadyMoment

    private struct Tries: Codable { var wrong: Int, at: Moment }
    private static let key = "harbor.pin.tries", free = 5, waits: [TimeInterval] = [30, 60, 120, 300, 900], forget: TimeInterval = 24 * 3600

    private static func read() -> [String: Tries] {
        UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([String: Tries].self, from: $0) } ?? [:]
    }

    private static func write(_ tries: Tries?, for record: String, now: Moment) {
        var all = read().filter { now.since($0.value.at) <= forget }
        all[String(record.suffix(12))] = tries
        UserDefaults.standard.set(try? JSONEncoder().encode(all), forKey: key)
    }

    private static func wait(after wrong: Int) -> TimeInterval { wrong < free ? 0 : waits[min(wrong - free, waits.count - 1)] }

    /// Seconds until this PIN may be tried again.
    static func wait(_ record: String, now: Moment = .now) -> TimeInterval {
        guard let tries = read()[String(record.suffix(12))], tries.wrong >= free else { return 0 }
        return max(0, wait(after: tries.wrong) - now.since(tries.at))
    }

    /// Seconds until one of these PINs may be tried again.
    static func wait(_ records: [String], now: Moment = .now) -> TimeInterval { records.map { wait($0, now: now) }.min() ?? 0 }

    /// The one of these PINs that was typed. None is right while it has a wait.
    static func match(_ pin: String, _ records: [String], now: Moment = .now) -> String? {
        let open = records.filter { wait($0, now: now) == 0 }
        if let right = open.first(where: { ParentalStore.matches(pin, record: $0) }) {
            write(nil, for: right, now: now)
            return right
        }
        for record in open {
            let before = read()[String(record.suffix(12))].flatMap { now.since($0.at) <= forget ? $0.wrong : nil } ?? 0
            write(Tries(wrong: before + 1, at: now), for: record, now: now)
        }
        return nil
    }

    /// For something else than a PIN that is tried, such as a recovery code.
    static func note(isRight: Bool, _ record: String, now: Moment = .now) {
        let before = read()[String(record.suffix(12))].flatMap { now.since($0.at) <= forget ? $0.wrong : nil } ?? 0
        write(isRight ? nil : Tries(wrong: before + 1, at: now), for: record, now: now)
    }

    static func message(_ wait: TimeInterval) -> String {
        let left = Int(wait.rounded(.up))
        return "Too many wrong PINs. Try again in \(left / 60):\(String(format: "%02d", left % 60))."
    }
}
