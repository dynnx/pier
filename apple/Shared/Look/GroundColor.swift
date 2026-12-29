import Foundation

/// The colours behind the pages, by the same recipe as the computers' `ground-color.ts`. Everything is worked out in OKLab:
/// lightness 0 to 1, then green to red and blue to yellow.
enum GroundColor {
    struct Lab: Equatable, Sendable {
        var l, a, b: Double
        init(_ l: Double, _ a: Double, _ b: Double) { (self.l, self.a, self.b) = (l, a, b) }
        var chroma: Double { hypot(a, b) }
        func mixed(_ to: Lab, _ part: Double) -> Lab { Lab(l + (to.l - l) * part, a + (to.a - a) * part, b + (to.b - b) * part) }
    }

    /// Red, green and blue from 0 to 1, as the screen has them.
    struct RGB: Equatable, Sendable {
        var r, g, b: Double
        init(_ r: Double, _ g: Double, _ b: Double) { (self.r, self.g, self.b) = (r, g, b) }
        init(hex: UInt32) { self.init(Double(hex >> 16 & 255) / 255, Double(hex >> 8 & 255) / 255, Double(hex & 255) / 255) }
        func over(_ under: RGB, _ alpha: Double) -> RGB { RGB(under.r + (r - under.r) * alpha, under.g + (g - under.g) * alpha, under.b + (b - under.b) * alpha) }

        var luminance: Double {
            func f(_ v: Double) -> Double { v <= 0.03928 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
            return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
        }
        func contrast(_ other: RGB) -> Double {
            let (x, y) = (luminance, other.luminance)
            return (max(x, y) + 0.05) / (min(x, y) + 0.05)
        }
    }

    private static func linear(_ v: Double) -> Double { v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
    private static func encoded(_ v: Double) -> Double { v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1 / 2.4) - 0.055 }
    private static func clamp(_ v: Double, _ low: Double, _ high: Double) -> Double { min(high, max(low, v)) }

    static func lab(_ c: RGB) -> Lab {
        let (r, g, b) = (linear(c.r), linear(c.g), linear(c.b))
        let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        let s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        return Lab(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
                   0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s)
    }

    static func rgb(_ c: Lab) -> RGB {
        func cube(_ v: Double) -> Double { v * v * v }
        let l = cube(c.l + 0.3963377774 * c.a + 0.2158037573 * c.b), m = cube(c.l - 0.1055613458 * c.a - 0.0638541728 * c.b)
        let s = cube(c.l - 0.0894841775 * c.a - 1.291485548 * c.b)
        func out(_ v: Double) -> Double { encoded(clamp(v, 0, 1)) }
        return RGB(out(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), out(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
                   out(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s))
    }

    // MARK: The theme's own light

    /// How a theme bends the recipe: how much stronger its hue is in the light, and what is added to the light's two hue numbers.
    struct Tune: Equatable, Sendable {
        var tint = 1.5
        var warm = (a: 0.0, b: 0.0)
        static func == (x: Tune, y: Tune) -> Bool { x.tint == y.tint && x.warm == y.warm }

        /// By the name the computers give the theme, or this app.
        static func of(_ theme: String) -> Tune {
            switch theme {
            // Neutral and a little warm: a charcoal, not a blue one.
            case "studio", "studio-grey": Tune(tint: 0.5, warm: (0.0025, 0.0085))
            case "nord": Tune(tint: 1.12)
            // Black lends no hue of its own.
            case "crunch", "crunchy": Tune(warm: (0.006, 0.012))
            default: Tune()
            }
        }
    }

    /// The light at the top left, the theme's own colour in the middle, and the deep corner at the bottom right.
    struct Tones: Equatable, Sendable {
        var isLight: Bool
        var hi, mid, lo: Lab
        /// The lightest (in a light theme: the darkest) the ground may get, for the quiet text on it.
        var limit: Double?
    }

    static func tones(_ canvas: Lab, _ tune: Tune = Tune(), limit: Double? = nil) -> Tones {
        let isLight = canvas.l > 0.6
        // Black has nothing to lift, so its light starts from a grey of its own. The corner is deep, but short of black where the theme isn't.
        let lift = isLight ? min(0.99, canvas.l + 0.105) : max(canvas.l + 0.105, 0.23), fall = isLight ? canvas.l * 0.925 : max(canvas.l * 0.62, min(canvas.l, 0.14))
        // In a light theme the brighter tone has little room for colour, and the shadow carries it.
        let k = isLight ? 0.8 : tune.tint, deep = isLight ? 1.6 : min(tune.tint, 1.3)
        return Tones(isLight: isLight,
                     hi: Lab(isLight ? lift : limit.map { clamp(lift, canvas.l, max($0, canvas.l)) } ?? lift, canvas.a * k + tune.warm.a, canvas.b * k + tune.warm.b),
                     mid: canvas,
                     lo: Lab(isLight ? limit.map { clamp(fall, min($0, canvas.l), canvas.l) } ?? fall : fall,
                             canvas.a * deep + tune.warm.a / 3, canvas.b * deep + tune.warm.b / 3), limit: limit)
    }

    /// Two pools of light, the one in front last: how wide and high, and where their middle is, in parts of the screen.
    private static let pools: [(size: (Double, Double), at: (Double, Double), stops: [(at: Double, alpha: Double)])] = [
        ((0.6, 0.62), (1, 0.34), [(0, 0.38), (0.5, 0.14), (1, 0)]),
        ((0.88, 1.18), (0.1, -0.12), [(0, 1), (0.24, 0.74), (0.48, 0.4), (0.72, 0.13), (1, 0)]),
    ]
    private static let turn = 158 * Double.pi / 180

    private static func alpha(_ stops: [(at: Double, alpha: Double)], _ at: Double) -> Double {
        for (from, to) in zip(stops, stops.dropFirst()) where at <= to.at { return from.alpha + (to.alpha - from.alpha) * (at - from.at) / (to.at - from.at) }
        return 0
    }

    /// The theme's light at a place on the screen, 0 to 1 both ways. `shape` is the screen's width by its height.
    static func themeLight(_ t: Tones, x: Double, y: Double, shape: Double = 16 / 9) -> Lab {
        let (dx, dy) = (sin(turn), -cos(turn))
        let along = 0.5 + ((x - 0.5) * shape * dx + (y - 0.5) * dy) / (abs(dx) * shape + abs(dy))
        var out = t.mid.mixed(t.lo, clamp((along - 0.5) / 0.5, 0, 1))
        for pool in pools { out = out.mixed(t.hi, alpha(pool.stops, hypot((x - pool.at.0) / pool.size.0, (y - pool.at.1) / pool.size.1))) }
        return out
    }

    // MARK: The light of a title's own picture

    /// The size a picture is brought to first.
    static let small = (width: 48, height: 27)

    /// A green room is not wanted: greens go quiet or lean to the sea, and dark yellow leans to amber.
    static func kindHue(_ c: Lab) -> Lab {
        guard c.chroma >= 0.004 else { return c }
        var hue = atan2(c.b, c.a) * 180 / .pi, strength = 1.0
        if hue < 0 { hue += 360 }
        switch hue {
        case 72..<100: hue = 68 + (hue - 72) * 0.2
        case 100..<150: strength = 0.3
        case 150..<200: (hue, strength) = (205 + (hue - 150) * 0.4, 0.85)
        default: return c
        }
        return Lab(c.l, c.chroma * strength * cos(hue * .pi / 180), c.chroma * strength * sin(hue * .pi / 180))
    }

    /// Three passes of a moving average each way come out as soft as a real blur.
    private static func blurred(_ field: [Lab], radius: Int) -> [Lab] {
        let (w, h) = small
        var from = field
        for pass in 0..<6 {
            let across = pass % 2 == 0, (n, lines) = across ? (w, h) : (h, w)
            var to = from
            for line in 0..<lines {
                func at(_ i: Int) -> Int { let i = min(n - 1, max(0, i)); return across ? line * w + i : i * w + line }
                for i in 0..<n {
                    var sum = Lab(0, 0, 0)
                    for k in -radius...radius { let v = from[at(i + k)]; sum = Lab(sum.l + v.l, sum.a + v.a, sum.b + v.b) }
                    let share = 1 / Double(radius * 2 + 1)
                    to[at(i)] = Lab(sum.l * share, sum.a * share, sum.b * share)
                }
            }
            from = to
        }
        return from
    }

    /// Dots of red, green, blue and nothing for the whole screen. With a `picture` (`small` in size, four numbers a dot) its colours
    /// where it has them, over the theme's own light; without one that light alone. Nothing in it is see-through.
    static func paint(_ t: Tones, picture: [UInt8]? = nil, width: Int, height: Int, shape: Double) -> [UInt8] {
        let (w, h) = small
        var near: [Lab] = [], low = 1.0, high = 0.0, strongest = 0.0
        if let picture, picture.count >= w * h * 4 {
            let dots = (0..<w * h).map { i in kindHue(lab(RGB(Double(picture[i * 4]) / 255, Double(picture[i * 4 + 1]) / 255, Double(picture[i * 4 + 2]) / 255))) }
            near = zip(blurred(dots, radius: 3), blurred(dots, radius: 8)).map { $0.mixed($1, 0.4) }
            for dot in near { (low, high, strongest) = (min(low, dot.l), max(high, dot.l), max(strongest, dot.chroma)) }
        }
        let top = t.isLight ? 0.042 : 0.078
        // A pale picture is helped along; one without colour stays without.
        let boost = clamp(top * 0.95 / max(strongest, 0.001), t.isLight ? 0.6 : 1, 1.8), span = max(high - low, 0.12)
        let (dark, bright) = t.isLight ? (t.lo.l, min(t.hi.l, 0.975)) : (t.mid.l * 0.9, t.hi.l + 0.012)
        var out = [UInt8](repeating: 255, count: width * height * 4)
        for y in 0..<height {
            let v = (Double(y) + 0.5) / Double(height), fy = clamp(v * Double(h) - 0.5, 0, Double(h - 1)), y0 = min(Int(fy), h - 2), ty = fy - Double(y0)
            let weight = 0.95 - 0.29 * v * v * (3 - 2 * v)
            for x in 0..<width {
                let u = (Double(x) + 0.5) / Double(width)
                var c = themeLight(t, x: u, y: v, shape: shape)
                if !near.isEmpty {
                    let fx = clamp(u * Double(w) - 0.5, 0, Double(w - 1)), x0 = min(Int(fx), w - 2), tx = fx - Double(x0), p = y0 * w + x0
                    var own = near[p].mixed(near[p + 1], tx).mixed(near[p + w].mixed(near[p + w + 1], tx), ty)
                    own = Lab(own.l, own.a * boost, own.b * boost)
                    // Orange and yellow turn to mud sooner than red and blue do.
                    let most = top * (1 - 0.28 * clamp(own.b / max(own.chroma, 0.001), 0, 1)), lit = dark + (bright - dark) * clamp((own.l - low) / span, 0, 1)
                    // The darker, the less colour: a deep tone at full strength looks like ink.
                    let room = t.isLight ? most : most * clamp(0.25 + lit * 2.2, 0, 1), keep = own.chroma > room ? room / own.chroma : 1
                    c = c.mixed(Lab(lit, own.a * keep, own.b * keep), weight)
                    if let limit = t.limit { c.l = t.isLight ? max(c.l, limit) : min(c.l, limit) }
                }
                let rgb = rgb(c)
                // A hair of unevenness, always the same: soft light would show as steps otherwise.
                let mix = (UInt32(truncatingIfNeeded: x + 1) &* 374_761_393 ^ UInt32(truncatingIfNeeded: y) &* 668_265_263) &* 1_274_126_177
                let noise = Double(mix) / 4_294_967_296 - 0.5, i = (y * width + x) * 4
                out[i] = UInt8(clamp((rgb.r * 255 + noise).rounded(), 0, 255))
                out[i + 1] = UInt8(clamp((rgb.g * 255 + noise).rounded(), 0, 255))
                out[i + 2] = UInt8(clamp((rgb.b * 255 + noise).rounded(), 0, 255))
            }
        }
        return out
    }

    // MARK: Text that can be read on it

    /// What the quiet text keeps against its ground: the muted ink, and the subtle one.
    static let floors = (muted: 4.5, subtle: 3.0)

    /// How light (in a light theme: how dark) a ground may get before the quiet text on it reads worse than `floors`, or than it
    /// does on the theme's flat colour where that is less.
    static func limit(canvas: RGB, muted: RGB, subtle: RGB) -> Double {
        let isLight = lab(canvas).l > 0.6
        let inks = [(muted, min(floors.muted, muted.contrast(canvas))), (subtle, min(floors.subtle, subtle.contrast(canvas)))]
        var l = isLight ? 1.0 : 0.0
        while (0...1).contains(l) {
            let grey = encoded(l * l * l), on = RGB(grey, grey, grey)
            guard inks.allSatisfy({ $0.0.contrast(on) >= $0.1 }) else { break }
            l += isLight ? -0.005 : 0.005
        }
        return clamp(l + (isLight ? 0.005 : -0.005), 0, 1)
    }

    /// The quiet ink of one of our own themes, moved towards the normal text only as far as the brightest and the deepest part of
    /// the theme's light ask for.
    static func readable(_ quiet: RGB, ink: RGB, on grounds: [RGB], floor: Double) -> RGB {
        var part = 0.0
        while part < 1, grounds.contains(where: { ink.over(quiet, part).contrast($0) < floor }) { part += 0.05 }
        return ink.over(quiet, min(part, 1))
    }
}
