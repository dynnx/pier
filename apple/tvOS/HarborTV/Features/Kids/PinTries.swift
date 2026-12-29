import CryptoKit
import Darwin
import SwiftUI

/// Wrong PINs, counted the same way in every Pier app: five free tries, then a wait that grows with each one that follows.
/// The tries belong to the PIN itself, so every pad that asks for it shares them, a restart keeps them, and a new PIN starts clean.
@MainActor
enum PinTries {
    /// Time that nobody can move: seconds since this Apple TV was started, sleep included, and which start that was. The clock on
    /// the wall could be set forward to end a wait.
    struct Moment: Codable, Equatable {
        var boot: String, up: TimeInterval

        static var now: Moment { Moment(boot: thisBoot, up: Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1e9) }
        private static let thisBoot: String = {
            var size = 0
            guard sysctlbyname("kern.bootsessionuuid", nil, &size, nil, 0) == 0, size > 1 else { return "" }
            var text = [CChar](repeating: 0, count: size)
            return sysctlbyname("kern.bootsessionuuid", &text, &size, nil, 0) == 0 ? String(cString: text) : ""
        }()

        /// How long ago that was, for certain: after a restart of the Apple TV only the time since then is.
        func since(_ then: Moment) -> TimeInterval { boot == then.boot && up >= then.up ? up - then.up : up }
    }

    private struct Tries: Codable { var wrong: Int, at: Moment }
    static let key = "harbor.pin.tries"
    private static let free = 5, waits: [TimeInterval] = [30, 60, 120, 300, 900], forget: TimeInterval = 24 * 3600

    private static func read() -> [String: Tries] {
        UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([String: Tries].self, from: $0) } ?? [:]
    }

    private static func write(_ tries: Tries?, for pin: String, now: Moment) {
        var all = read().filter { now.since($0.value.at) <= forget }
        all[name(pin)] = tries
        UserDefaults.standard.set(try? JSONEncoder().encode(all), forKey: key)
    }

    /// Only so that no PIN is spelled out here too.
    private static func name(_ pin: String) -> String { SHA256.hash(data: Data("pier-pin-\(pin)".utf8)).prefix(6).map { String(format: "%02x", $0) }.joined() }

    /// Seconds until one of these PINs may be tried again.
    static func wait(_ pins: Set<String>, now: Moment = .now) -> TimeInterval {
        let all = read()
        return pins.map { pin in
            guard let tries = all[name(pin)], tries.wrong >= free else { return 0 }
            return max(0, waits[min(tries.wrong - free, waits.count - 1)] - now.since(tries.at))
        }.min() ?? 0
    }

    /// Whether one of these PINs was typed. None is right while it has a wait.
    static func match(_ typed: String, _ pins: Set<String>, now: Moment = .now) -> Bool {
        let open = pins.filter { wait([$0], now: now) == 0 }
        if open.contains(typed) {
            write(nil, for: typed, now: now)
            GrownUpPin.wasGiven(typed)
            return true
        }
        for pin in open {
            let before = read()[name(pin)].flatMap { now.since($0.at) <= forget ? $0.wrong : nil } ?? 0
            write(Tries(wrong: before + 1, at: now), for: pin, now: now)
        }
        return false
    }

    static func message(_ wait: TimeInterval) -> String {
        let left = Int(wait.rounded(.up))
        return "Too many wrong PINs. Try again in \(left / 60):\(String(format: "%02d", left % 60))."
    }
}

extension View {
    /// Keeps `left` at the seconds these PINs still have to wait, from the moment the pad opens. The digits are off meanwhile, so
    /// the remote rests on `cancel`; afterwards it goes back to `digit`.
    func pinWait<Key: Hashable>(_ pins: Set<String>, left: Binding<TimeInterval>, focus: FocusState<Key?>.Binding, cancel: Key, digit: Key) -> some View {
        onAppear { left.wrappedValue = PinTries.wait(pins) }
            .task(id: left.wrappedValue > 0) {
                guard left.wrappedValue > 0 else { return }
                focus.wrappedValue = cancel
                while left.wrappedValue > 0 {
                    try? await Task.sleep(for: .milliseconds(250))
                    if Task.isCancelled { return }
                    left.wrappedValue = PinTries.wait(pins)
                }
            }
            .onChange(of: left.wrappedValue > 0) { _, waits in
                guard !waits else { return }
                Task { @MainActor in
                    // The digits have to be on again first.
                    try? await Task.sleep(for: .milliseconds(100))
                    focus.wrappedValue = digit
                }
            }
    }
}
