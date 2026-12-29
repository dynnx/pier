import Foundation

/// How much is left, written the same everywhere: "1h 10m left", "1h left", "45m left".
enum TimeLeft {
    static func text(minutes: Int) -> String {
        let hours = minutes / 60, rest = minutes % 60
        if hours == 0 { return "\(rest)m left" }
        return rest == 0 ? "\(hours)h left" : "\(hours)h \(rest)m left"
    }
    /// Nil below half a minute.
    static func text(seconds: Double) -> String? {
        guard seconds.isFinite else { return nil }
        let minutes = Int((seconds / 60).rounded())
        return minutes < 1 ? nil : text(minutes: minutes)
    }
}
