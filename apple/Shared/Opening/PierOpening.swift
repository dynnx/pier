import SwiftUI

/// What Pier shows while it starts: the logo on the dark, and the waves running under it. The same lines and times as the
/// computers' start screen (index.html). It never waits for anything longer than `limit`.
struct PierOpening: View {
    var scale: CGFloat = 1
    var background = Color(red: 0.063, green: 0.067, blue: 0.075)
    @Environment(\.accessibilityReduceMotion) private var isStill
    @State private var start = Date()

    /// Long enough to be seen, short enough not to be waited for.
    static let least = 1.1, limit = 2.2
    /// A test's own app begins at once.
    static let isWanted = NSClassFromString("XCTestCase") == nil

    var body: some View {
        ZStack {
            background
            ZStack {
                Image(decorative: "HarborMark").renderingMode(.template).resizable().scaledToFit().frame(height: 96 * scale).offset(y: -3 * scale)
                TimelineView(.animation(paused: isStill)) { time in
                    let at = isStill ? 0.6 : time.date.timeIntervalSince(start)
                    Canvas { context, _ in
                        context.scaleBy(x: scale, y: scale)
                        for wave in PierWaves.all { wave.draw(in: context, at: at) }
                    }
                }
                .frame(width: PierWaves.side * scale, height: PierWaves.side * scale).offset(y: -3.3 * scale)
            }
            .foregroundStyle(Color(white: 0.96))
        }
        .ignoresSafeArea()
        .accessibilityElement(children: .ignore).accessibilityLabel("Pier")
    }
}

/// One of the three waves: the same line, seen through a window that runs along it from the right.
struct PierWaves {
    static let side: CGFloat = 175.66
    static let turn = 2.0333
    var x: CGFloat, y: CGFloat
    /// When the front has crossed, and the end after it, as parts of a turn.
    var front: Double, end: Double

    static let all = [
        PierWaves(x: -91.93, y: 156.28, front: 0.541, end: 0.5738),
        PierWaves(x: -91.93, y: 142.55, front: 0.7869, end: 0.8197),
        PierWaves(x: -43.9, y: 149.42, front: 0.9508, end: 0.9836),
    ]
    private static let size = CGSize(width: 279.95, height: 6.56), endStarts = 0.1311
    private static let ease = UnitCurve.bezier(startControlPoint: UnitPoint(x: 0.333, y: 0), endControlPoint: UnitPoint(x: 0.667, y: 1))

    /// The part of the line that is seen, from 0 at its left to 1.
    func seen(at time: Double) -> ClosedRange<Double> {
        let turn = (time / Self.turn).truncatingRemainder(dividingBy: 1), now = turn < 0 ? turn + 1 : turn
        let gone = Self.ease.value(at: min(1, now / front)), left = Self.ease.value(at: min(1, max(0, (now - Self.endStarts) / (end - Self.endStarts))))
        let low = 1 - gone, high = 1 - left
        return low ... max(low, high)
    }

    func draw(in context: GraphicsContext, at time: Double) {
        let seen = seen(at: time)
        guard seen.upperBound - seen.lowerBound > 0.001 else { return }
        var one = context
        one.translateBy(x: x, y: y)
        one.clip(to: Path(CGRect(x: seen.lowerBound * Self.size.width, y: -2, width: (seen.upperBound - seen.lowerBound) * Self.size.width, height: Self.size.height + 4)))
        one.stroke(Self.line, with: .foreground, style: StrokeStyle(lineWidth: 33 * Self.size.width / 6827, lineCap: .round))
    }

    private static let line: Path = {
        let points: [(Double, Double)] = [
            (1890, 377), (1890, 377), (1635, 274), (1498, 276), (1362, 278), (1249, 388), (1112, 387), (955, 386), (820, 271), (663, 271), (518, 271), (399, 387), (254, 387),
            (90, 387), (-54, 271), (-219, 271), (-360, 271), (-476, 387), (-617, 387), (-769, 387), (-897, 271), (-1048, 271), (-1192, 271), (-1312, 387), (-1456, 387),
            (-1626, 387), (-1776, 271), (-1946, 271), (-2085, 271), (-2199, 387), (-2338, 387), (-2480, 387), (-2597, 271), (-2739, 271), (-2859, 271), (-2949, 387), (-3069, 387),
            (-3194, 387), (-3290, 271), (-3415, 271), (-3520, 271), (-3591, 387), (-3696, 387), (-3818, 387), (-3910, 271), (-4032, 271), (-4140, 271), (-4215, 387), (-4323, 387),
            (-4441, 387), (-4548, 271), (-4646, 271), (-4744, 271), (-4937, 382), (-4937, 382),
        ]
        let k = size.width / 6827, at = points.map { CGPoint(x: ($0.0 + 4937) * k, y: ($0.1 - 250) * k) }
        var path = Path()
        path.move(to: at[0])
        for i in stride(from: 1, to: at.count - 2, by: 3) { path.addCurve(to: at[i + 2], control1: at[i], control2: at[i + 1]) }
        return path
    }()
}
