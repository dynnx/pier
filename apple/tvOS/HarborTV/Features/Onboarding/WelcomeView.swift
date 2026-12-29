import SwiftUI

/// The first page of setup, as on the computers: the pier from above by day, "Hello" over the dark water by night, and the
/// languages to choose from. Then, on the same picture, "How do you want to watch?".
struct WelcomeView: View {
    enum Step { case hello, question }
    private enum Focus: Hashable { case skip, start, row, all, just, learn, languages, back, list(String) }

    let time: WelcomeTime
    @Binding var code: String
    @Binding var step: Step
    @Binding var learning: Bool
    /// The language to learn.
    @Binding var language: String
    /// The one learned until now, when there is one.
    let learned: String?
    /// The answer is there: the next steps begin.
    let next: () -> Void
    let skip: () -> Void

    @State private var light: WelcomeLight
    /// The word on the picture. It changes a moment later, once the old one has gone out.
    @State private var word: WelcomeWord
    @State private var isLive = false
    @State private var isOpen = false
    @State private var isHere: Bool
    /// Steps along the row, which has no end.
    @State private var place = 0
    @State private var learnPlace = 0
    @State private var turned: TimeInterval?
    @FocusState private var focus: Focus?

    init(time: WelcomeTime, code: Binding<String>, step: Binding<Step>, learning: Binding<Bool>, language: Binding<String>, learned: String?,
         quick: Bool, next: @escaping () -> Void, skip: @escaping () -> Void) {
        self.time = time
        _code = code; _step = step; _learning = learning; _language = language
        self.learned = learned; self.next = next; self.skip = skip
        let still = Studio.reduceMotion
        _light = State(initialValue: WelcomeLight(time: time, still: still, quick: quick))
        _word = State(initialValue: WelcomeWord(code.wrappedValue))
        _isHere = State(initialValue: quick || still || time == .day)
        _place = State(initialValue: Welcome.order.firstIndex(of: code.wrappedValue) ?? 0)
        _learnPlace = State(initialValue: Welcome.toLearn(ui: code.wrappedValue, learned: learned).firstIndex(of: language.wrappedValue) ?? 0)
    }

    private var night: Bool { time == .night }
    private var words: WelcomeWords { .of(code) }
    private var mirrored: Bool { Welcome.isRightToLeft(code) }
    private var toLearn: [String] { Welcome.toLearn(ui: code, learned: learned) }
    private let edge: CGFloat = 84

    var body: some View {
        GeometryReader { page in
            let size = page.size, layout = Welcome.night(size, wide: word.wide, tallScript: Welcome.isTallScript(word.code))
            ZStack(alignment: .topLeading) {
                WelcomePicture(time: time, light: light, word: word, layout: layout, size: size, mirrored: mirrored, begun: isHere, isLive: $isLive)
                if night {
                    WelcomeWordPicture(light: light, word: word, size: layout.font, color: UIColor(red: 0.98, green: 0.949, blue: 0.886, alpha: 1), glows: !isLive)
                        .offset(x: size.width / 2 - (word.wide / 2 + WelcomeWord.side) * layout.font, y: layout.baseline - WelcomeWord.above * layout.font)
                        // A place on the picture, whatever way the page reads.
                        .environment(\.layoutDirection, .leftToRight)
                }
                controls(size).environment(\.layoutDirection, mirrored ? .rightToLeft : .leftToRight)
            }
            .frame(width: size.width, height: size.height, alignment: .topLeading)
        }
        .ignoresSafeArea()
        .background(night ? Color(red: 0.043, green: 0.086, blue: 0.149) : Color(red: 0.078, green: 0.314, blue: 0.361))
        .environment(\.locale, Locale(identifier: code))
        .onAppear {
            light.start()
            if step == .question { light.light(0, over: 0.01) }
            withAnimation(.easeInOut(duration: 0.7).delay(0.6)) { isHere = true }
        }
        .onDisappear { light.stop() }
        .task(id: step) {
            // The buttons are there a moment after the step.
            try? await Task.sleep(for: .milliseconds(60))
            focus = step == .hello ? .start : learning ? .learn : .just
        }
        .onExitCommand(perform: leave)
    }

    /// Menu goes back one step. On the first page the system has it, which leaves Pier.
    private var leave: (() -> Void)? {
        if isOpen { return { close(nil) } }
        return step == .question ? { back() } : nil
    }

    // MARK: Controls

    @ViewBuilder private func controls(_ size: CGSize) -> some View {
        ZStack {
            VStack(spacing: 0) {
                HStack {
                    HStack(spacing: 13) {
                        Image(decorative: "HarborMark").renderingMode(.template).resizable().scaledToFit().frame(width: 36, height: 36)
                        Text(verbatim: "Pier").font(.system(size: 36, weight: .semibold)).tracking(-0.7)
                    }
                    .foregroundStyle(.white)
                    .accessibilityElement(children: .combine)
                    Spacer()
                    Button(words.skip, action: skip).buttonStyle(WelcomeQuietButton(filled: !night)).focused($focus, equals: .skip)
                }
                .padding(.horizontal, edge).padding(.top, 60)
                .focusSection()
                Spacer(minLength: 0)
                if step == .hello { hello(size).transition(.opacity) } else { question(size).transition(.opacity) }
            }
            .opacity(isOpen || !isHere ? 0 : 1)
            .disabled(isOpen)
            if isOpen { list.transition(.opacity) }
        }
        .foregroundStyle(.white)
    }

    private func low<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: night ? .center : .leading, spacing: 0, content: content)
            .frame(maxWidth: .infinity, alignment: night ? .center : .leading)
            .padding(.bottom, 58)
    }

    private func hello(_ size: CGSize) -> some View {
        low {
            if !night {
                let font = min(280, 0.27 * size.height, (size.width * 0.6 - edge) / word.wide)
                WelcomeWordPicture(light: light, word: word, size: font, color: UIColor(red: 0.97, green: 0.973, blue: 0.976, alpha: 1), glows: false)
                    .padding(.horizontal, edge - WelcomeWord.side * font)
                    .padding(.top, -0.5 * font).padding(.bottom, 46 - (WelcomeWord.below - 0.24) * font)
                    // The old word doesn't jump to the other side on its way out.
                    .opacity(Welcome.isRightToLeft(word.code) == mirrored ? 1 : 0)
            }
            Button(words.goOn) { go() }
                .buttonStyle(WelcomePill(night: night, isMain: true))
                .focused($focus, equals: .start)
                .onMoveCommand { move($0) }
                .padding(.horizontal, night ? 0 : edge)
            row(Welcome.order, at: place, name: Welcome.nativeName, label: words.all, focused: .row, action: go) { move($0) }
            Button(words.all) { open() }
                .buttonStyle(WelcomeQuietButton(filled: false))
                .focused($focus, equals: .all)
                .padding(.horizontal, night ? 0 : edge - 24)
        }
    }

    private func question(_ size: CGSize) -> some View {
        let wide = WelcomeWord.width(words.question, code)
        // One line, larger than on a computer: it is read from the sofa.
        let font = min(94, (night ? 0.84 : 0.56) * size.width / max(wide, 0.1))
        return low {
            Text(words.question)
                .font(.system(size: font, weight: .medium)).tracking(Welcome.hasOwnFont(code) ? -0.04 * font : 0).lineLimit(1)
                .foregroundStyle(night ? Color(red: 0.98, green: 0.949, blue: 0.886) : Color(red: 0.97, green: 0.973, blue: 0.976))
                .fixedSize()
                .padding(.horizontal, night ? 0 : edge).padding(.bottom, 42)
                .accessibilityAddTraits(.isHeader)
            HStack(spacing: 22) {
                Button(words.just) { if counts { learning = false; next() } }
                    .buttonStyle(WelcomePill(night: night, isMain: focus == .just || (!learning && focus != .learn)))
                    .focused($focus, equals: .just)
                Button(learning ? words.with(Welcome.name(language, in: code)) : words.learn) { learn() }
                    .buttonStyle(WelcomePill(night: night, isMain: focus == .learn || (learning && focus != .just)))
                    .focused($focus, equals: .learn)
            }
            .padding(.horizontal, night ? 0 : edge)
            .focusSection()
            // The languages' room is kept, so nothing moves when they come.
            Group {
                if learning {
                    row(toLearn, at: learnPlace, name: { Welcome.name($0, in: code, alone: true) }, label: words.toLearn, focused: .languages, action: { next() }) { direction in
                        guard let by = along(direction) else { return }
                        learnPlace += by
                        language = at(learnPlace, in: toLearn)
                    }
                    .transition(.opacity)
                } else { Color.clear.frame(height: WelcomeRow.height).padding(.top, WelcomeRow.gap) }
            }
            Button(words.back) { back() }
                .buttonStyle(WelcomeQuietButton(filled: false))
                .focused($focus, equals: .back)
                .padding(.horizontal, night ? 0 : edge - 24)
        }
    }

    /// The line of names is one thing to the remote: left and right turn it, a press goes on with the name that is lit.
    private func row(_ codes: [String], at place: Int, name: @escaping (String) -> String, label: String, focused: Focus,
                     action: @escaping () -> Void, move: @escaping (MoveCommandDirection) -> Void) -> some View {
        Button(action: action) {
            WelcomeRow(codes: codes, place: place, name: name, centered: night, edge: edge)
        }
        .buttonStyle(WelcomeBare())
        .focused($focus, equals: focused)
        .onMoveCommand(perform: move)
        .accessibilityLabel(Text(label))
        .accessibilityValue(Text(name(at(place, in: codes))))
        .padding(.top, WelcomeRow.gap)
    }

    private var list: some View {
        ZStack {
            (night ? Color(red: 0.016, green: 0.031, blue: 0.078) : Color(red: 0.012, green: 0.118, blue: 0.149)).opacity(0.86)
            LazyVGrid(columns: Array(repeating: GridItem(.fixed(390), spacing: 32), count: 4), spacing: 26) {
                ForEach(Welcome.order, id: \.self) { item in
                    Button { close(item) } label: {
                        VStack(spacing: 5) {
                            Text(Welcome.nativeName(item)).font(.system(size: 40, weight: item == code ? .semibold : .medium))
                            Text(Welcome.name(item, in: code, alone: true)).font(.system(size: 23)).opacity(0.72)
                        }
                        .lineLimit(1).minimumScaleFactor(0.7)
                        .frame(maxWidth: .infinity).frame(height: 128)
                    }
                    .buttonStyle(WelcomeListButton(picked: item == code))
                    .focused($focus, equals: .list(item))
                    .accessibilityAddTraits(item == code ? .isSelected : [])
                }
            }
            .padding(.horizontal, edge)
        }
        .focusSection()
    }

    // MARK: Actions

    private var ease: Animation? { light.still ? nil : .easeInOut(duration: 0.3) }
    private var counts: Bool { Welcome.counts(tap: ProcessInfo.processInfo.systemUptime, after: turned) }
    private func at(_ place: Int, in codes: [String]) -> String { codes[((place % codes.count) + codes.count) % codes.count] }

    private func along(_ direction: MoveCommandDirection) -> Int? {
        switch direction { case .left: mirrored ? 1 : -1; case .right: mirrored ? -1 : 1; default: nil }
    }

    /// Right goes on along the languages also while the page turns round for Arabic, or two of them would lead to each other.
    private func move(_ direction: MoveCommandDirection) {
        guard direction == .left || direction == .right else { return }
        place += direction == .right ? 1 : -1
        pick(at(place, in: Welcome.order))
    }

    private func pick(_ new: String) {
        guard new != code else { return }
        code = new
        // Nobody learns the language they read.
        if !toLearn.contains(language) { language = Welcome.guess(ui: new, learned: learned) }
        light.say { word = WelcomeWord(code) }
    }

    private func go() {
        learnPlace = toLearn.firstIndex(of: language) ?? 0
        light.light(0, over: 0.35)
        withAnimation(ease) { step = .question }
    }

    private func back() {
        light.light(1, over: 0.35)
        withAnimation(ease) { step = .hello }
    }

    private func learn() {
        guard counts else { return }
        if learning { return next() }
        turned = ProcessInfo.processInfo.systemUptime
        withAnimation(ease) { learning = true }
    }

    private func open() {
        light.light(0, over: 0.25)
        withAnimation(ease) { isOpen = true }
        Task { try? await Task.sleep(for: .milliseconds(60)); focus = .list(code) }
    }

    private func close(_ picked: String?) {
        if let picked, picked != code {
            // The shorter way round.
            let count = Welcome.order.count, from = ((place % count) + count) % count, to = Welcome.order.firstIndex(of: picked) ?? 0
            let by = ((to - from) % count + count) % count
            place += by > count / 2 ? by - count : by
            pick(picked)
        }
        light.light(1, over: 0.35)
        withAnimation(ease) { isOpen = false }
        Task { try? await Task.sleep(for: .milliseconds(60)); focus = picked == nil ? .all : .start }
    }
}

// MARK: - The picture

private struct WelcomePicture: View {
    let time: WelcomeTime
    let light: WelcomeLight
    let word: WelcomeWord
    let layout: Welcome.Night
    let size: CGSize
    let mirrored: Bool
    let begun: Bool
    @Binding var isLive: Bool

    static func image(_ name: String) -> UIImage { Bundle.main.url(forResource: name, withExtension: "webp").flatMap { UIImage(contentsOfFile: $0.path) } ?? UIImage() }

    var body: some View {
        ZStack(alignment: .topLeading) {
            Image(uiImage: Self.image(time == .night ? "welcome-night" : "welcome-day")).resizable().scaledToFill()
                .frame(width: size.width, height: size.height, alignment: time == .night ? .center : .trailing).clipped()
            if time == .night {
                WelcomeEcho(light: light, word: word, layout: layout, size: size, mirrored: mirrored).opacity(isLive ? 0 : 1)
            } else {
                LinearGradient(colors: [Color(red: 0, green: 0.094, blue: 0.141).opacity(0.42), .clear], startPoint: .leading, endPoint: UnitPoint(x: 0.58, y: 0.5))
                    .mask(LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.75)], startPoint: .top, endPoint: .bottom))
            }
            WelcomeWater(time: time, light: light, word: word, layout: layout, mirrored: mirrored, isLive: $isLive)
                .frame(width: size.width, height: size.height)
                .opacity(isLive ? 1 : 0)
                .animation(light.still ? nil : .easeInOut(duration: 0.7), value: isLive)
            if time == .night { WelcomePier(light: light, layout: layout, size: size, wide: word.wide, begun: begun) } else { boats }
        }
        .frame(width: size.width, height: size.height, alignment: .topLeading)
        .environment(\.layoutDirection, .leftToRight)
        .scaleEffect(x: mirrored ? -1 : 1)
        .accessibilityHidden(true)
    }

    /// Cut from a picture 2000 high that hangs on the far edge.
    private func cut(_ name: String, right: CGFloat, top: CGFloat, w: CGFloat, h: CGFloat) -> some View {
        let one = size.height / 2000
        return Image(uiImage: Self.image(name)).resizable().frame(width: w * one, height: h * one)
            .offset(x: size.width - (right + w) * one, y: top * one)
    }
    private var boats: some View {
        ZStack(alignment: .topLeading) {
            WelcomeBoat(light: light, height: size.height) { cut("welcome-day-boat", right: 930, top: 460, w: 380, h: 600) }
            cut("welcome-day-pier", right: 400, top: 0, w: 720, h: 1560)
        }
    }
}

private struct WelcomeBoat<Boat: View>: View {
    let light: WelcomeLight
    let height: CGFloat
    @ViewBuilder let boat: Boat
    var body: some View { boat.offset(x: light.bob * height * 0.169, y: light.bob * height * -0.986) }
}

/// The word, lit by the clock.
private struct WelcomeWordPicture: View {
    let light: WelcomeLight
    let word: WelcomeWord
    let size: CGFloat
    let color: UIColor
    let glows: Bool
    @State private var kept: (key: String, image: UIImage)?

    private var key: String { "\(word.code)|\(size)|\(glows)" }

    var body: some View {
        Group {
            if let kept, kept.key == key { Image(uiImage: kept.image) } else { Color.clear }
        }
        .frame(width: (word.wide + WelcomeWord.side * 2) * size, height: (WelcomeWord.above + WelcomeWord.below) * size)
        .opacity(light.lit)
        .task(id: key) { kept = (key, word.picture(size, color: color, glows: glows)) }
        .accessibilityElement()
        .accessibilityLabel(Text(word.text))
        .accessibilityAddTraits(.isHeader)
    }
}

/// The word in the water, for when it doesn't move.
private struct WelcomeEcho: View {
    let light: WelcomeLight
    let word: WelcomeWord
    let layout: Welcome.Night
    let size: CGSize
    let mirrored: Bool

    var body: some View {
        Image(uiImage: word.picture(layout.font, color: UIColor(red: 0.98, green: 0.949, blue: 0.886, alpha: 1), glows: false))
            .scaleEffect(x: mirrored ? -1 : 1, y: -1)
            .offset(x: size.width / 2 - (word.wide / 2 + WelcomeWord.side) * layout.font, y: 2 * layout.water - layout.baseline - WelcomeWord.below * layout.font)
            .frame(width: size.width, height: size.height, alignment: .topLeading)
            .mask(LinearGradient(stops: [.init(color: .clear, location: 0.48), .init(color: .black.opacity(0.6), location: 0.56), .init(color: .clear, location: 0.88)], startPoint: .top, endPoint: .bottom))
            .blur(radius: 2)
            .opacity(light.lit * 0.6)
    }
}

/// The pier by night with its lamps, as sharp as the screen. The water mirrors the same drawing.
private struct WelcomePier: View {
    let light: WelcomeLight
    let layout: Welcome.Night
    let size: CGSize
    let wide: CGFloat
    let begun: Bool

    /// `h()` of the shader, so the posts stand where the water mirrors them.
    private static func hash(_ px: Float, _ py: Float) -> CGFloat {
        func fract(_ x: Float) -> Float { x - x.rounded(.down) }
        var x = fract(px * 123.34), y = fract(py * 456.21)
        let add = x * (x + 45.32) + y * (y + 45.32)
        x += add; y += add
        return CGFloat(fract(x * y))
    }

    private var path: Path {
        let unit = layout.unit, deck: CGFloat = 1.62
        func X(_ x: CGFloat) -> CGFloat { layout.pierStart + x * unit }
        func Y(_ y: CGFloat) -> CGFloat { layout.horizon + (1.35 - y) * unit }
        let end = (size.width - layout.pierStart) / unit + 1
        return Path { p in
            for (top, bottom) in [(deck, deck - 0.2), (deck - 0.39, deck - 0.45)] {
                p.addRect(CGRect(x: X(0), y: Y(top), width: X(end) - X(0), height: Y(bottom) - Y(top)))
            }
            for at in 0 ..< max(0, Int((end - 0.35) / 2.6) + 1) {
                let lean = Self.hash(Float(at), 3) - 0.5, half = 0.062 + 0.025 * Self.hash(Float(at), 8)
                func middle(_ y: CGFloat) -> CGFloat { 0.35 + CGFloat(at) * 2.6 + lean * (0.3 + 0.1 * (y - deck)) }
                let top = middle(deck - 0.1), foot = middle(0)
                p.move(to: CGPoint(x: X(top - half), y: Y(deck - 0.1)))
                p.addLine(to: CGPoint(x: X(top + half), y: Y(deck - 0.1)))
                p.addLine(to: CGPoint(x: X(foot + half), y: Y(0)))
                p.addLine(to: CGPoint(x: X(foot - half), y: Y(0)))
                p.closeSubpath()
            }
        }
    }

    var body: some View {
        let unit = layout.unit, rim = wide * layout.font + 3.4 * unit + 6 * unit, gold = Color(red: 112 / 255, green: 103 / 255, blue: 88 / 255)
        ZStack(alignment: .topLeading) {
            path.fill(Color(red: 21 / 255, green: 26 / 255, blue: 28 / 255))
            WelcomeLit(light: light) {
                LinearGradient(stops: [.init(color: gold.opacity(0.55), location: 0), .init(color: gold, location: 0.14), .init(color: gold, location: 0.55), .init(color: gold.opacity(0), location: 1)], startPoint: .leading, endPoint: .trailing)
                    .frame(width: rim, height: max(2, unit * 0.05))
                    .offset(x: layout.pierStart, y: layout.deck)
            }
            ForEach(Array(layout.lamps.enumerated()), id: \.offset) { index, x in
                Rectangle().fill(Color(red: 24 / 255, green: 29 / 255, blue: 32 / 255)).frame(width: unit * 0.056, height: unit * 1.75).offset(x: x - unit * 0.028, y: layout.deck - unit * 1.75)
                ZStack {
                    RadialGradient(stops: [.init(color: Color(red: 1, green: 0.784, blue: 0.53).opacity(0.34), location: 0), .init(color: Color(red: 1, green: 0.745, blue: 0.47).opacity(0.09), location: 0.4), .init(color: .clear, location: 0.7)],
                                   center: .center, startRadius: 0, endRadius: unit * 0.835)
                        .frame(width: unit * 1.67, height: unit * 1.67)
                    Circle().fill(Color(red: 1, green: 0.953, blue: 0.867)).frame(width: unit * 0.17, height: unit * 0.17)
                }
                .offset(x: x - unit * 0.835, y: layout.deck - unit * 1.78 - unit * 0.835)
                .opacity(begun || light.still ? 1 : 0)
                .animation(light.still ? nil : .easeInOut(duration: 0.31).delay(Double(8 - index) * 0.056), value: begun)
            }
        }
    }
}

private struct WelcomeLit<C: View>: View {
    let light: WelcomeLight
    @ViewBuilder let content: C
    var body: some View { content.opacity(light.lit) }
}

// MARK: - Buttons

/// The endless line of names. The lit one stands in the middle, or first, and the others slide along.
private struct WelcomeRow: View {
    let codes: [String]
    let place: Int
    let name: (String) -> String
    let centered: Bool
    let edge: CGFloat
    static let height: CGFloat = 76, gap: CGFloat = 26
    private static let room: CGFloat = 29
    @Environment(\.isFocused) private var focused
    @Environment(\.layoutDirection) private var direction

    private struct Item: Identifiable { let id: Int, name: String, x: CGFloat, wide: CGFloat }

    private var items: [Item] {
        let count = codes.count, before = centered ? (count + 1) / 2 - 1 : 0
        func text(_ at: Int) -> String { name(codes[((at % count) + count) % count]) }
        func wide(_ at: Int) -> CGFloat {
            ceil((text(at) as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: 29, weight: at == place ? .semibold : .regular)]).width) + Self.room * 2
        }
        var out: [Item] = [], x = centered ? -wide(place) / 2 : 0
        for at in place ..< place + count - before { out.append(Item(id: at, name: text(at), x: x, wide: wide(at))); x += wide(at) }
        x = centered ? -wide(place) / 2 : 0
        for at in stride(from: place - 1, through: place - before, by: -1) { x -= wide(at); out.append(Item(id: at, name: text(at), x: x, wide: wide(at))) }
        return out
    }

    var body: some View {
        GeometryReader { page in
            let turned = direction == .rightToLeft, start = centered ? page.size.width / 2 : edge - Self.room
            ForEach(items) { item in
                let lit = item.id == place
                Text(item.name).font(.system(size: 29, weight: lit ? .semibold : .regular)).lineLimit(1).fixedSize()
                    .foregroundStyle(lit ? .white : centered ? Color(red: 0.663, green: 0.714, blue: 0.733) : Color(red: 0.835, green: 0.902, blue: 0.902))
                    .frame(width: item.wide, height: 60)
                    .background { if lit { Capsule().fill(.white.opacity(focused ? 0.16 : 0)).overlay(Capsule().strokeBorder(.white, lineWidth: focused ? 4 : 0)) } }
                    .position(x: turned ? page.size.width - (start + item.x + item.wide / 2) : start + item.x + item.wide / 2, y: Self.height / 2)
                    .transition(.opacity)
            }
            .animation(Studio.reduceMotion ? nil : .timingCurve(0.2, 0.8, 0.2, 1, duration: 0.45), value: place)
            .animation(.easeOut(duration: 0.15), value: focused)
            .environment(\.layoutDirection, .leftToRight)
        }
        .frame(maxWidth: .infinity).frame(height: Self.height)
        .mask(LinearGradient(stops: centered ? [.init(color: .clear, location: 0.03), .init(color: .black, location: 0.18), .init(color: .black, location: 0.82), .init(color: .clear, location: 0.97)]
                                             : [.init(color: .black, location: 0.8), .init(color: .clear, location: 0.96)], startPoint: .leading, endPoint: .trailing))
        .contentShape(Rectangle())
    }
}

private struct WelcomeBare: ButtonStyle { func makeBody(configuration: Configuration) -> some View { configuration.label } }

/// The one white pill, and the quiet ones beside it.
private struct WelcomePill: ButtonStyle {
    let night: Bool, isMain: Bool
    func makeBody(configuration: Configuration) -> some View { Look(configuration: configuration, night: night, isMain: isMain) }

    private struct Look: View {
        let configuration: ButtonStyle.Configuration
        let night: Bool, isMain: Bool
        @Environment(\.isFocused) private var focused
        var body: some View {
            configuration.label
                .font(.system(size: 29, weight: .semibold)).lineLimit(1).fixedSize()
                .foregroundStyle(isMain ? Color(red: 0.043, green: 0.051, blue: 0.063) : .white)
                .padding(.horizontal, 46).frame(height: 80)
                .background(isMain ? (night ? Color(red: 0.984, green: 0.965, blue: 0.925) : .white) : night ? .white.opacity(0.14) : Color(red: 0.008, green: 0.149, blue: 0.18).opacity(0.62), in: Capsule())
                .modifier(WelcomeRing(focused: focused, pressed: configuration.isPressed))
        }
    }
}

private struct WelcomeQuietButton: ButtonStyle {
    let filled: Bool
    func makeBody(configuration: Configuration) -> some View { Look(configuration: configuration, filled: filled) }

    private struct Look: View {
        let configuration: ButtonStyle.Configuration
        let filled: Bool
        @Environment(\.isFocused) private var focused
        var body: some View {
            configuration.label
                .font(.system(size: 25, weight: focused ? .semibold : .regular)).lineLimit(1).fixedSize()
                .foregroundStyle(focused ? Color(red: 0.043, green: 0.051, blue: 0.063) : filled ? .white : Color(red: 0.82, green: 0.87, blue: 0.88))
                .padding(.horizontal, 26).frame(height: 58)
                .background(focused ? .white : filled ? Color(red: 0.008, green: 0.149, blue: 0.18).opacity(0.62) : .clear, in: Capsule())
                .scaleEffect(configuration.isPressed ? 0.97 : 1)
                .animation(.easeOut(duration: 0.15), value: focused)
        }
    }
}

private struct WelcomeListButton: ButtonStyle {
    let picked: Bool
    func makeBody(configuration: Configuration) -> some View { Look(configuration: configuration, picked: picked) }

    private struct Look: View {
        let configuration: ButtonStyle.Configuration
        let picked: Bool
        @Environment(\.isFocused) private var focused
        var body: some View {
            configuration.label
                .foregroundStyle(focused ? Color(red: 0.043, green: 0.051, blue: 0.063) : picked ? .white : Color(red: 0.78, green: 0.84, blue: 0.85))
                .background(focused ? .white : picked ? .white.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                .scaleEffect(focused && !Studio.reduceMotion ? 1.04 : 1)
                .animation(.easeOut(duration: 0.15), value: focused)
        }
    }
}

private struct WelcomeRing: ViewModifier {
    let focused: Bool, pressed: Bool
    func body(content: Content) -> some View {
        content
            .overlay { Capsule().strokeBorder(.white, lineWidth: 4).padding(-10).opacity(focused ? 1 : 0) }
            .scaleEffect(pressed ? 0.98 : focused && !Studio.reduceMotion ? 1.04 : 1)
            .animation(.easeOut(duration: 0.15), value: focused)
    }
}
