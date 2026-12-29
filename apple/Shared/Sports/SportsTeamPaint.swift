import Foundation

/// A team's color on the Sports page, with the text that can be read on it. The same rules as the computers' team-colors.ts.
struct SportsTeamPaint: Hashable, Sendable {
    /// "e20520"
    var hex: String
    var hasWhiteText: Bool
    /// No usable color of its own: a quiet dark stands in.
    var isNeutral = false

    static let neutral = SportsTeamPaint(hex: "2b2e35", hasWhiteText: true, isNeutral: true)
    private static let readable = 4.5

    private init(hex: String, hasWhiteText: Bool, isNeutral: Bool = false) { self.hex = hex; self.hasWhiteText = hasWhiteText; self.isNeutral = isNeutral }
    init(_ hex: String) { self.init(hex: hex, hasWhiteText: Self.contrast(hex, "ffffff") >= Self.readable) }

    /// The first of these that says something about a team.
    static func team(_ colors: String...) -> SportsTeamPaint? { colors.lazy.compactMap(colored).first.map { SportsTeamPaint($0) } }

    /// Both teams' colors, or nil when neither has one and a photo should stand in.
    static func pair(home: SportsSide, away: SportsSide) -> (home: SportsTeamPaint, away: SportsTeamPaint)? {
        let homes = [home.color, home.altColor].compactMap(colored), aways = [away.color, away.altColor].compactMap(colored)
        guard let first = homes.first ?? aways.first else { return nil }
        guard let own = homes.first else { return (.neutral, SportsTeamPaint(first)) }
        return (SportsTeamPaint(own), aways.first { !tooClose($0, own) }.map { SportsTeamPaint($0) } ?? .neutral)
    }

    /// The same color, dark enough for white text once a photo is printed in it.
    var photoTone: String {
        let light = Self.luminance(hex), limit = 1.05 / Self.readable - 0.05
        guard light > limit else { return hex }
        return Self.channels(hex).map { String(format: "%02x", Self.encoded(Self.linear($0) * limit / light)) }.joined()
    }

    static func contrast(_ a: String, _ b: String) -> Double {
        let x = luminance(a), y = luminance(b)
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    /// Whether two colors would pass for one, weighed the way the eye does.
    static func tooClose(_ a: String, _ b: String) -> Bool {
        let x = channels(a), y = channels(b), red = (x[0] + y[0]) / 2
        let d = zip(x, y).map { ($0 - $1) * ($0 - $1) }
        return ((2 + red / 256) * d[0] + 4 * d[1] + (2 + (255 - red) / 256) * d[2]).squareRoot() < 110
    }

    /// Six digits, and not black, white or gray, which say nothing about a team.
    private static func colored(_ value: String) -> String? {
        let hex = value.trimmingCharacters(in: CharacterSet(charactersIn: "# ")).lowercased()
        guard hex.count == 6, hex.allSatisfy(\.isHexDigit) else { return nil }
        let parts = channels(hex)
        return parts.max()! - parts.min()! >= 40 ? hex : nil
    }
    private static func channels(_ hex: String) -> [Double] {
        let v = UInt32(hex, radix: 16) ?? 0
        return [Double((v >> 16) & 255), Double((v >> 8) & 255), Double(v & 255)]
    }
    private static func linear(_ value: Double) -> Double { let p = value / 255; return p <= 0.04045 ? p / 12.92 : pow((p + 0.055) / 1.055, 2.4) }
    private static func encoded(_ value: Double) -> Int { Int(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * pow(value, 1 / 2.4) - 0.055)) }
    private static func luminance(_ hex: String) -> Double { let c = channels(hex).map(linear); return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722 }
}
