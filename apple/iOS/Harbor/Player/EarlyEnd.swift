import Foundation

enum EarlyEnd {
    /// A long video that stopped at `spot`, well before the part that counts as finished, broke off. One that got that
    /// far, or a short clip, is taken as over.
    static func isBroken(at spot: Double, of duration: Double, finishedRatio: Double) -> Bool {
        duration > 120 && duration - spot > 30 && spot / duration < finishedRatio
    }

    /// A clip of seconds in place of something known to be far longer: "no access", "still downloading", "too many devices".
    /// It says nothing about what was watched. `expected` is what the title, its last play or its saved place tell.
    static func isNotice(duration: Double, expected: Double) -> Bool {
        duration > 0 && duration < 180 && expected >= duration * 3
    }
}
