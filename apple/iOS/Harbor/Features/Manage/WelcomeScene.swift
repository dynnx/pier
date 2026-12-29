import CoreText
import SwiftUI
import UIKit

// The two pictures of the welcome page: the boat and the pier from above by day, a word over the dark water by night.

/// The page's typeface. It has Latin letters only; the other scripts use the system's.
enum WelcomeFont {
    /// 400, 500 or 600, from the file itself: the files share one name, so asking by name would mix them up.
    @MainActor private static var files: [Int: CTFontDescriptor] = [:]

    @MainActor static func font(_ size: CGFloat, weight: Int = 500, for code: String) -> CTFont {
        if Welcome.hasOwnFont(code) {
            if files[weight] == nil, let url = Bundle.main.url(forResource: "switzer-\(weight)", withExtension: "woff2", subdirectory: "Pictures/fonts") {
                files[weight] = (CTFontManagerCreateFontDescriptorsFromURL(url as CFURL) as? [CTFontDescriptor])?.first
            }
            if let file = files[weight] { return CTFontCreateWithFontDescriptor(file, size, nil) }
        }
        return UIFont.systemFont(ofSize: size, weight: weight == 600 ? .semibold : weight == 500 ? .medium : .regular) as CTFont
    }

    /// Space between the letters, as a part of their size.
    static func tracking(_ code: String) -> CGFloat { Welcome.hasOwnFont(code) ? -0.04 : 0 }
}

/// A word as an outline with a letter size of 1: it begins at x 0 and stands on y 0.
struct WelcomeWord {
    var path = Path()
    /// From the first ink to the last.
    var wide: CGFloat = 1
    var name = ""

    @MainActor private static var made: [String: WelcomeWord] = [:]

    @MainActor static func of(_ text: String, code: String) -> WelcomeWord {
        let key = "\(code) \(text)"
        if let kept = made[key] { return kept }
        let size: CGFloat = 200
        let string = NSAttributedString(string: text, attributes: [
            NSAttributedString.Key(kCTFontAttributeName as String): WelcomeFont.font(size, for: code),
            NSAttributedString.Key(kCTKernAttributeName as String): WelcomeFont.tracking(code) * size,
        ])
        let outline = CGMutablePath()
        for run in CTLineGetGlyphRuns(CTLineCreateWithAttributedString(string)) as? [CTRun] ?? [] {
            let count = CTRunGetGlyphCount(run)
            guard count > 0, let value = (CTRunGetAttributes(run) as NSDictionary)[kCTFontAttributeName as String] else { continue }
            let font = value as! CTFont   // CoreText put it there itself
            var glyphs = [CGGlyph](repeating: 0, count: count), places = [CGPoint](repeating: .zero, count: count)
            CTRunGetGlyphs(run, CFRange(location: 0, length: 0), &glyphs)
            CTRunGetPositions(run, CFRange(location: 0, length: 0), &places)
            for (glyph, place) in zip(glyphs, places) {
                if let letter = CTFontCreatePathForGlyph(font, glyph, nil) { outline.addPath(letter, transform: CGAffineTransform(translationX: place.x, y: place.y)) }
            }
        }
        let box = outline.boundingBoxOfPath
        guard !box.isNull, box.width > 0 else { return WelcomeWord() }
        let word = WelcomeWord(path: Path(outline).applying(CGAffineTransform(a: 1 / size, b: 0, c: 0, d: -1 / size, tx: -box.minX / size, ty: 0)), wide: box.width / size, name: key)
        made[key] = word
        return word
    }

    func placed(x: CGFloat, baseline: CGFloat, size: CGFloat) -> Path { path.applying(CGAffineTransform(a: size, b: 0, c: 0, d: size, tx: x, ty: baseline)) }
}

/// The picture behind everything. `lit`: the night's word is on; by day the word stands with the buttons.
struct WelcomeScene: View {
    let time: WelcomeTime
    /// The language of the word.
    let code: String
    var lit = true
    let still: Bool
    /// The word is on from the start.
    var quick = false

    var body: some View { WelcomeMoving(time: time, code: code, lit: lit, still: still, quick: quick).id(still) }
}

private struct WelcomeMoving: View {
    let time: WelcomeTime
    let code: String
    let lit: Bool
    @State private var light: WelcomeLight
    /// The word that is shown: the next one comes once this one is out.
    @State private var shown: String
    /// The water moves; until then, and without a graphics chip that can, there is the baked picture.
    @State private var isLive = false
    @State private var isHere = false

    init(time: WelcomeTime, code: String, lit: Bool, still: Bool, quick: Bool) {
        (self.time, self.code, self.lit) = (time, code, lit)
        _light = State(initialValue: WelcomeLight(time: time, still: still, quick: quick))
        _shown = State(initialValue: code)
    }

    var body: some View {
        GeometryReader { page in
            if time == .day { WelcomeDay(size: page.size, light: light, isLive: $isLive).scaleEffect(x: Welcome.isRightToLeft(code) ? -1 : 1) }
            else { WelcomeNight(size: page.size, code: shown, light: light, begun: isHere, isLive: $isLive) }
        }
        .environment(\.layoutDirection, .leftToRight)
        .background(time == .day ? Color(pier: "14505c") : Color(pier: "0b1626"))
        .clipped()
        .accessibilityHidden(true)
        .allowsHitTesting(false)
        .onAppear {
            light.start()
            if !lit { light.light(0, over: 0.01) }
            isHere = true
        }
        .onDisappear { light.stop() }
        .onChange(of: code) { light.say { shown = code } }
        .onChange(of: lit) { light.light(lit ? 1 : 0, over: 0.35) }
    }
}

/// Follows the clock by itself, so only this is drawn again.
private struct WelcomeLit<Content: View>: View {
    let light: WelcomeLight
    @ViewBuilder let content: Content
    var body: some View { content.opacity(light.lit) }
}

private struct WelcomeBoat<Boat: View>: View {
    let light: WelcomeLight
    let height: CGFloat
    @ViewBuilder let boat: Boat
    var body: some View { boat.offset(x: light.bob * height * 0.169, y: light.bob * height * -0.986) }
}

/// The pictures were cut from one that is 2000 high; the scene hangs on the page's far edge.
private struct WelcomeDay: View {
    let size: CGSize
    let light: WelcomeLight
    @Binding var isLive: Bool

    var body: some View {
        ZStack(alignment: .topTrailing) {
            if let base = PierPictures.image("welcome/day", pixels: 2600) {
                Image(uiImage: base).resizable().scaledToFill().frame(width: size.width, height: size.height, alignment: .trailing).offset(x: aside).clipped()
            }
            LinearGradient(stops: [.init(color: Color(.sRGB, red: 0, green: 24 / 255, blue: 36 / 255, opacity: 0.42), location: 0), .init(color: .clear, location: 0.58)], startPoint: .leading, endPoint: .trailing)
                .mask(LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.75)], startPoint: .top, endPoint: .bottom))
            WelcomeWater(time: .day, light: light, word: WelcomeWord(), layout: Welcome.night(size, wide: 1, tallScript: false), size: size, mirrored: false, aside: aside, isLive: $isLive)
                .opacity(isLive ? 1 : 0).animation(light.still ? nil : .easeInOut(duration: 0.7), value: isLive)
            WelcomeBoat(light: light, height: size.height) { cut("welcome/day-boat", right: 930, top: 460, w: 380, h: 600) }.offset(x: aside)
            cut("welcome/day-pier", right: 400, top: 0, w: 720, h: 1560).offset(x: aside)
        }
        .frame(width: size.width, height: size.height, alignment: .topTrailing)
    }

    /// On an upright phone the scene moves over until the boat is whole and the words stand on open water.
    private var aside: CGFloat { size.width < size.height * 0.8 ? max(0, size.width * 0.36 - (size.width - size.height * 0.655)) : 0 }

    @ViewBuilder private func cut(_ name: String, right: CGFloat, top: CGFloat, w: CGFloat, h: CGFloat) -> some View {
        let k = size.height / 2000
        if let picture = PierPictures.image(name, pixels: 1600) {
            Image(uiImage: picture).resizable().frame(width: w * k, height: h * k).offset(x: -right * k, y: top * k)
                .frame(width: size.width, height: size.height, alignment: .topTrailing)
        }
    }
}

private struct WelcomeNight: View {
    let size: CGSize
    let code: String
    let light: WelcomeLight
    /// The page is there: the lamps come on, the far one first.
    let begun: Bool
    @Binding var isLive: Bool

    var body: some View {
        let word = WelcomeWord.of(Welcome.hello(code), code: code)
        let place = Welcome.night(size, wide: word.wide, tallScript: Welcome.isTallScript(code))
        let letters = word.placed(x: (size.width - word.wide * place.font) / 2, baseline: place.baseline, size: place.font)
        let mirrored = Welcome.isRightToLeft(code), wordEnd = place.pierStart + word.wide * place.font + 3.4 * place.unit
        ZStack(alignment: .topLeading) {
            Group {
                if let base = PierPictures.image("welcome/night", pixels: 2600) {
                    let tall = size.width / max(size.height, 1) < 0.8
                    Image(uiImage: base).resizable().scaledToFill()
                        .frame(width: size.width, height: size.height * (tall ? 1.0435 : 1)).clipped()
                        .offset(y: tall ? -size.height * 0.0435 : 0)
                }
                if !isLive { WelcomeEcho(path: pier(place), color: Color(pier: "101520").opacity(0.45), place: place, still: light.still) }
            }
            .scaleEffect(x: mirrored ? -1 : 1)
            if !isLive {
                WelcomeLit(light: light) { WelcomeEcho(path: letters, color: Color(pier: "faf2e2"), place: place, still: light.still) }
                .mask(LinearGradient(stops: [.init(color: .clear, location: 0.48), .init(color: .black.opacity(0.6), location: 0.56), .init(color: .clear, location: 0.88)], startPoint: .top, endPoint: .bottom))
            }
            WelcomeWater(time: .night, light: light, word: word, layout: place, size: size, mirrored: mirrored, isLive: $isLive)
                .scaleEffect(x: mirrored ? -1 : 1)
                .opacity(isLive ? 1 : 0).animation(light.still ? nil : .easeInOut(duration: 0.7), value: isLive)
            Canvas { canvas, _ in
                canvas.fill(pier(place), with: .color(Color(pier: "151a1c")))
                for x in place.lamps {
                    canvas.fill(Path(CGRect(x: x - place.unit * 0.028, y: place.deck - place.unit * 1.75, width: place.unit * 0.056, height: place.unit * 1.75)), with: .color(Color(pier: "181d20")))
                }
            }
            .scaleEffect(x: mirrored ? -1 : 1)
            ZStack(alignment: .topLeading) {
                ForEach(Array(place.lamps.enumerated()), id: \.offset) { index, x in
                    let halo = place.unit * 0.835, dot = place.unit * 0.17
                    ZStack {
                        Circle().fill(RadialGradient(stops: [.init(color: Color(pier: "ffc887").opacity(0.34), location: 0), .init(color: Color(pier: "ffbe78").opacity(0.09), location: 0.4), .init(color: .clear, location: 0.7)], center: .center, startRadius: 0, endRadius: halo))
                        Circle().fill(Color(pier: "fff3dd")).frame(width: dot, height: dot)
                    }
                    .frame(width: halo * 2, height: halo * 2)
                    .offset(x: x - halo, y: place.deck - place.unit * 1.78 - halo)
                    .opacity(begun || light.still ? 1 : 0)
                    .animation(light.still ? nil : .easeInOut(duration: 0.31).delay(Double(8 - index) * 0.056), value: begun)
                }
            }
            .frame(width: size.width, height: size.height, alignment: .topLeading)
            .scaleEffect(x: mirrored ? -1 : 1)
            // The word's light on the boards.
            WelcomeLit(light: light) {
            LinearGradient(stops: [.init(color: Color(pier: "706758").opacity(0.55), location: 0), .init(color: Color(pier: "706758"), location: 0.14), .init(color: Color(pier: "706758"), location: 0.55), .init(color: Color(pier: "706758").opacity(0), location: 1)], startPoint: .leading, endPoint: .trailing)
                .frame(width: max(1, wordEnd + 6 * place.unit - place.pierStart), height: max(1, place.unit * 0.05))
                .offset(x: place.pierStart, y: place.deck)
                .frame(width: size.width, height: size.height, alignment: .topLeading)
                .scaleEffect(x: mirrored ? -1 : 1)
            // The moving water brings the word's light in the air along.
            letters.fill(Color(pier: "faf2e2"))
                .shadow(color: Color(pier: "ffd6a0").opacity(isLive ? 0 : 0.34), radius: place.font * 0.05)
                .shadow(color: Color(pier: "ffcd96").opacity(isLive ? 0 : 0.3), radius: place.font * 0.21)
            }
        }
        .frame(width: size.width, height: size.height, alignment: .topLeading)
    }

    /// The boards, the beam under them and the posts.
    private func pier(_ place: Welcome.Night) -> Path {
        func x(_ value: CGFloat) -> CGFloat { place.pierStart + value * place.unit }
        func y(_ value: CGFloat) -> CGFloat { place.horizon + (1.35 - value) * place.unit }
        let end = (size.width - place.pierStart) / place.unit + 1, deck: CGFloat = 1.62
        guard end > 0 else { return Path() }
        var path = Path()
        for (top, bottom) in [(deck, deck - 0.2), (deck - 0.39, deck - 0.45)] { path.addRect(CGRect(x: x(0), y: y(top), width: end * place.unit, height: (top - bottom) * place.unit)) }
        var at = 0
        while 0.35 + CGFloat(at) * 2.6 < end {
            // A little crooked and never quite as thick as the next one, always in the same way.
            let lean = [0.31, -0.22, 0.08, -0.4, 0.18, -0.05, 0.44, -0.3][at % 8], half = 0.062 + 0.025 * [0.2, 0.9, 0.5, 0.1, 0.7][at % 5]
            func middle(_ height: CGFloat) -> CGFloat { 0.35 + CGFloat(at) * 2.6 + lean * (0.3 + 0.1 * (height - deck)) }
            let top = middle(deck - 0.1), foot = middle(0)
            path.addLines([CGPoint(x: x(top - half), y: y(deck - 0.1)), CGPoint(x: x(top + half), y: y(deck - 0.1)), CGPoint(x: x(foot + half), y: y(0)), CGPoint(x: x(foot - half), y: y(0))])
            path.closeSubpath()
            at += 1
        }
        return path
    }
}

/// Something mirrored in the water, in strips that drift past each other.
private struct WelcomeEcho: View {
    let path: Path
    let color: Color
    let place: Welcome.Night
    let still: Bool

    var body: some View {
        let echo = path.applying(CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: 2 * place.water))
        TimelineView(.animation(minimumInterval: 1 / 24, paused: still)) { moment in
            Canvas { canvas, size in
                let t = still ? 0 : moment.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 3600)
                let box = echo.boundingRect, step = max(0.8, place.unit * 0.03)
                var y = max(place.water, box.minY)
                while y < min(box.maxY, size.height) {
                    // Wider waves nearer to the shore.
                    let near = (y - place.water) / place.unit, reach = place.unit * (0.03 + 0.05 * near)
                    let shift = reach * (0.65 * sin(near * 9.5 / (1 + near * 0.12) - t * 1.3) + 0.35 * sin(near * 21 + t * 0.9))
                    var strip = canvas
                    strip.clip(to: Path(CGRect(x: 0, y: y, width: size.width, height: step + 0.2)))
                    strip.translateBy(x: shift, y: 0)
                    strip.opacity = 0.62 + 0.38 * sin(near * 17 + 0.8 * sin(near * 5) + t * 0.7)
                    strip.fill(echo, with: .color(color))
                    y += step
                }
            }
        }
    }
}
