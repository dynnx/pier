import Foundation

/// Lines subtitles up with what is said. Pure: given the lines as shown and the words heard in the same stretch of
/// sound (both in video seconds), it finds how far off the lines are and whether they slowly drift (a subtitle timed
/// for another frame rate). `SoundTimeline` keeps what several checks found and gives the speed and delay to set.
///
/// The same method is in app/src/lib/subling/sound-match.ts (tested there with recorded word timings); keep both alike.
enum SoundMatch {
    struct Timed: Equatable { var text: String; var start: Double; var end: Double }
    struct Span: Equatable { var start: Double; var end: Double }
    /// A line as shown (`from`) and when it was heard (`to`).
    struct Point: Equatable { var from: Double; var to: Double; var weight: Double }
    struct Fit {
        enum Method { case words, talking }
        var method: Method
        /// Lines move by this much at `center`, and run `speed` times as fast as they are shown now.
        var shift: Double
        var center: Double
        var speed: Double
        var strength: Double
        var points: [Point]
    }
    /// Shown = speed × written + delay (mpv's sub-speed and sub-delay).
    struct Timing: Equatable {
        var speed: Double = 1
        var delay: Double = 0
        /// Players keep a few decimals: closer than this is the same.
        static func == (a: Timing, b: Timing) -> Bool { abs(a.speed - b.speed) < 1e-5 && abs(a.delay - b.delay) < 0.002 }
    }

    /// Common frame-rate mix-ups: a subtitle timed for one rate played at another.
    static let frameSpeeds: [Double] = [25 / 23.976, 23.976 / 25, 25 / 24, 24 / 25, 24 / 23.976, 23.976 / 24]
    static let smallestChange = 0.15
    private static let maxShift = 30.0, vote = 0.5, step = 0.1

    // MARK: Words

    /// Words worth matching: 3+ letters, or pairs of characters for Chinese, Japanese and Korean.
    static func pieces(_ text: String) -> [String] {
        let clean = text.replacingOccurrences(of: "<[^>]+>|\\{[^}]*\\}|\\[[^\\]]*\\]|\\([^)]*\\)", with: " ", options: .regularExpression)
            .precomposedStringWithCanonicalMapping.lowercased()
            .replacingOccurrences(of: "['’`]", with: "", options: .regularExpression)
        var out: [String] = []
        for part in clean.components(separatedBy: CharacterSet.alphanumerics.inverted) where !part.isEmpty {
            if part.unicodeScalars.contains(where: isCJK) {
                let chars = Array(part)
                if chars.count > 1 { for i in 0..<(chars.count - 1) { out.append(String(chars[i]) + String(chars[i + 1])) } }
            } else if part.count >= 3 {
                out.append(part)
            }
        }
        return out
    }

    private static func isCJK(_ s: Unicode.Scalar) -> Bool {
        switch s.value {
        case 0x3040...0x30FF, 0x3400...0x9FFF, 0xAC00...0xD7AF, 0xF900...0xFAFF: true
        default: false
        }
    }

    static func median(_ values: [Double]) -> Double {
        let sorted = values.sorted(), mid = sorted.count / 2
        guard !sorted.isEmpty else { return 0 }
        return sorted.count % 2 == 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
    }

    static func weightedMedian(_ values: [(value: Double, weight: Double)]) -> Double {
        let sorted = values.sorted { $0.value < $1.value }
        let total = sorted.reduce(0) { $0 + $1.weight }
        var seen = 0.0
        for v in sorted {
            seen += v.weight
            if seen >= total / 2 { return v.value }
        }
        return sorted.last?.value ?? 0
    }

    private struct Pair { var line: Int; var at: Double; var heard: Double; var first: Bool }

    private static func pairs(_ lines: [Timed], _ words: [Timed]) -> [Pair] {
        var said: [String: [Double]] = [:]
        for word in words {
            let parts = pieces(word.text), length = max(0.2, word.end - word.start)
            for (i, part) in parts.enumerated() { said[part, default: []].append(word.start + length * Double(i) / Double(max(1, parts.count))) }
        }
        var out: [Pair] = []
        for (index, line) in lines.enumerated() {
            let parts = pieces(line.text), total = Double(max(1, parts.reduce(0) { $0 + $1.count }))
            var before = 0
            for (place, part) in parts.enumerated() {
                // Speech fills most of a line's time; a word's place in the text says roughly when.
                let at = line.start + (line.end - line.start) * 0.85 * Double(before) / total
                before += part.count
                for heard in said[part] ?? [] where abs(heard - at) <= maxShift { out.append(Pair(line: index, at: at, heard: heard, first: place == 0)) }
            }
        }
        return out
    }

    private struct Vote { var shift: Double; var count: Int; var other: Int; var lines: Int; var inliers: [Pair] }

    private static func vote(_ found: [Pair], speed: Double, center: Double) -> Vote? {
        guard !found.isEmpty else { return nil }
        let moved = found.map { ($0, $0.heard - (center + speed * ($0.at - center))) }.sorted { $0.1 < $1.1 }
        var tries: [(shift: Double, count: Int)] = []
        var low = 0, high = 0, shift = -maxShift
        while shift <= maxShift + 1e-9 {
            while low < moved.count, moved[low].1 < shift - vote { low += 1 }
            while high < moved.count, moved[high].1 <= shift + vote { high += 1 }
            tries.append((shift, high - low))
            shift += step
        }
        var best = tries[0]
        for t in tries where t.count > best.count { best = t }
        let top = tries.filter { $0.count == best.count && abs($0.shift - best.shift) <= 1 }
        let shift0 = median(top.map(\.shift))
        let other = tries.filter { abs($0.shift - shift0) > 2 }.map(\.count).max() ?? 0
        let near = moved.filter { abs($0.1 - shift0) < vote }
        let firsts = near.filter { $0.0.first }
        return Vote(shift: median((firsts.count >= 4 ? firsts : near).map(\.1)), count: near.count, other: other,
                    lines: Set(near.map(\.0.line)).count, inliers: near.map(\.0))
    }

    private static func clear(_ v: Vote?) -> Bool {
        guard let v else { return false }
        return v.count >= 8 && Double(v.count) >= Double(v.other) * 1.7 && v.lines >= 4
    }

    /// Same language: the same words are in the lines and in the speech.
    static func byWords(_ lines: [Timed], _ words: [Timed]) -> Fit? {
        guard lines.count >= 4, words.count >= 12 else { return nil }
        let found = pairs(lines, words)
        let center = median(lines.map(\.start))
        let plain = vote(found, speed: 1, center: center)
        var best: (speed: Double, v: Vote)? = clear(plain) ? (1, plain!) : nil
        for speed in frameSpeeds {
            guard let v = vote(found, speed: speed, center: center), clear(v) else { continue }
            // Another speed has to fit clearly better than none at all.
            let bar = Double(max(best?.v.count ?? 0, plain?.count ?? 0)) * 1.25
            if Double(v.count) >= bar { best = (speed, v) }
        }
        guard let (speed, v) = best else { return nil }
        var byLine: [Int: [Double]] = [:]
        for p in v.inliers { byLine[p.line, default: []].append(p.heard - (center + speed * (p.at - center))) }
        var points = byLine.sorted { $0.key < $1.key }.map { index, ds in
            let from = lines[index].start
            return Point(from: from, to: center + speed * (from - center) + median(ds), weight: 1)
        }
        // The first words set each line's own time where they were heard.
        for p in v.inliers where p.first {
            if let i = points.firstIndex(where: { $0.from == lines[p.line].start }) { points[i].to = p.heard }
        }
        return Fit(method: .words, shift: v.shift, center: center, speed: speed, strength: Double(v.count), points: points)
    }

    /// Another language: lines are up while someone talks and gone in the pauses. Gives a shift, never a speed.
    static func byTalking(_ lines: [Timed], _ talk: [Span], from: Double, to: Double) -> Fit? {
        guard lines.count >= 10, to - from >= 60, let firstLine = lines.first, let lastLine = lines.last else { return nil }
        let first = firstLine.start, last = lastLine.end
        guard last - first >= 45 else { return nil }
        var heard = [Double](repeating: 0, count: Int((to - from) / step) + 1)
        for span in talk {
            let a = max(0, Int((span.start - from) / step)), b = min(heard.count - 1, Int((max(span.end, span.start + 0.2) - from) / step))
            if a <= b { for i in a...b { heard[i] = 1 } }
        }
        var shown = [Double](repeating: 0, count: Int((last - first) / step) + 1)
        for line in lines {
            let a = max(0, Int((line.start - first) / step)), b = min(shown.count - 1, Int((line.end - first) / step))
            if a <= b { for i in a...b { shown[i] = 1 } }
        }
        func fit(_ shift: Double) -> Double {
            let offset = Int(((first + shift - from) / step).rounded())
            let low = max(0, -offset), high = min(shown.count, heard.count - offset)
            guard high - low >= Int(45 / step) else { return -1 }
            var n = 0.0, x = 0.0, y = 0.0, xy = 0.0
            for i in low..<high { n += 1; x += shown[i]; y += heard[i + offset]; xy += shown[i] * heard[i + offset] }
            let spread = (x * (n - x) * y * (n - y)).squareRoot()
            return spread > 0 ? (n * xy - x * y) / spread : -1
        }
        let tries = stride(from: -20.0, through: 20.0 + 1e-9, by: step).map { (shift: $0, fit: fit($0)) }
        guard let best = tries.max(by: { $0.fit < $1.fit }), best.fit >= 0.45 else { return nil }
        let other = tries.filter { abs($0.shift - best.shift) > 1.5 }.map(\.fit).max() ?? -1
        guard best.fit - other >= 0.12 else { return nil }
        let shift = (best.shift * 100).rounded() / 100
        return Fit(method: .talking, shift: shift, center: median(lines.map(\.start)), speed: 1, strength: best.fit,
                   points: lines.map { Point(from: $0.start, to: $0.start + shift, weight: 0.4) })
    }

    /// Words first; the talking when the words don't settle it.
    static func fit(lines: [Timed], words: [Timed], from: Double, to: Double) -> Fit? {
        let shown = lines.filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && $0.end > $0.start }.sorted { $0.start < $1.start }
        return byWords(shown, words) ?? byTalking(shown, words.map { Span(start: $0.start, end: max($0.end, $0.start + 0.2)) }, from: from, to: to)
    }
}

/// What several checks found, in the subtitle's own times, so each new check refines the last. `applied` is the timing
/// set on the player now.
struct SoundTimeline {
    typealias Timing = SoundMatch.Timing
    var applied = Timing()
    private var points: [(written: Double, heard: Double, weight: Double)] = []
    private var speeds: Set<Double> = []
    private(set) var checks = 0

    /// Older points (in the film) count half as much after this: a cut in the film can move the lines.
    private static let halfLife = 20 * 60.0, fitWithin = 0.4, minScore = 3.0, freeSpeedSpan = 15 * 60.0

    init(_ start: Timing = Timing()) { applied = start }

    mutating func reset(_ start: Timing = Timing()) { self = SoundTimeline(start) }

    /// A window's result, measured while `applied` was set.
    mutating func add(_ fit: SoundMatch.Fit) {
        for p in fit.points { points.append(((p.from - applied.delay) / applied.speed, p.to, p.weight)) }
        if abs(fit.speed - 1) > 1e-6 { speeds.insert(fit.speed * applied.speed) }
        checks += 1
    }

    /// The timing to set for watching around `now` (video seconds); nil: keep what is set.
    func solve(now: Double) -> Timing? {
        guard !points.isEmpty else { return nil }
        let cur = applied, nowWritten = (now - cur.delay) / cur.speed
        let pts = points.map { (written: $0.written, heard: $0.heard, weight: $0.weight * pow(0.5, abs($0.written - nowWritten) / Self.halfLife)) }
        var candidates: [Double] = [cur.speed, 1] + speeds.sorted()
        let written = pts.map(\.written)
        if let lo = written.min(), let hi = written.max(), hi - lo >= Self.freeSpeedSpan, let free = Self.slope(pts), free > 0.95, free < 1.05 {
            candidates.append(free)
        }
        func score(_ speed: Double) -> (speed: Double, delay: Double, total: Double) {
            let delay = SoundMatch.weightedMedian(pts.map { ($0.heard - speed * $0.written, $0.weight) })
            let total = pts.reduce(0) { $0 + (abs($1.heard - (speed * $1.written + delay)) < Self.fitWithin ? $1.weight : 0) }
            return (speed, delay, total)
        }
        var best = score(cur.speed)
        for speed in candidates {
            let s = score(speed)
            if s.total > best.total * 1.15 { best = s }
        }
        guard best.total >= Self.minScore else { return nil }
        let fits = pts.filter { abs($0.heard - (best.speed * $0.written + best.delay)) < Self.fitWithin }
        let delay = SoundMatch.weightedMedian(fits.map { ($0.heard - best.speed * $0.written, $0.weight) })
        let next = Timing(speed: best.speed, delay: (delay * 1000).rounded() / 1000)
        let change = abs(next.speed * nowWritten + next.delay - now)
        let later = abs(next.speed * (nowWritten + 600) + next.delay - (cur.speed * (nowWritten + 600) + cur.delay))
        return change < SoundMatch.smallestChange && later < SoundMatch.smallestChange ? nil : next
    }

    private static func slope(_ pts: [(written: Double, heard: Double, weight: Double)]) -> Double? {
        let w = pts.reduce(0) { $0 + $1.weight }
        guard w > 0 else { return nil }
        let mx = pts.reduce(0) { $0 + $1.weight * $1.written } / w, my = pts.reduce(0) { $0 + $1.weight * $1.heard } / w
        let sxy = pts.reduce(0) { $0 + $1.weight * ($1.written - mx) * ($1.heard - my) }
        let sxx = pts.reduce(0) { $0 + $1.weight * ($1.written - mx) * ($1.written - mx) }
        return sxx > 0 ? sxy / sxx : nil
    }
}
