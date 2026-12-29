import SwiftUI

/// The first page of setup: hello in the phone's own language and the others to choose from, then "How do you want to
/// watch?" on the same picture. By day the pier from above, by night the word over the dark water.
struct WelcomePage: View {
    let time: WelcomeTime
    @Binding var code: String
    @Binding var asking: Bool
    @Binding var learning: Bool
    /// The language to learn.
    @Binding var target: String
    /// What Subling is set to now, which may be a language the row does not have.
    let learned: String?
    let onNext: () -> Void
    let onSkip: () -> Void

    @State var listed = false
    /// Another language was picked, so the word doesn't warm up again when the picture turns round.
    @State private var hasPicked = false
    /// When "I'm learning a language" became "Continue with …".
    @State private var turned: TimeInterval?
    @ReducedMotion private var still
    @Environment(\.dynamicTypeSize) private var typeSize

    private var isNight: Bool { time == .night }
    private var words: WelcomeWords { .of(code) }
    private var isMirrored: Bool { Welcome.isRightToLeft(code) }
    /// Letters grow with the phone's text size, as far as a page that does not scroll has room.
    private var grow: CGFloat {
        let scaled = UIFontMetrics.default.scaledValue(for: 17, compatibleWith: UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(typeSize))) / 17
        return min(max(scaled, 0.9), 1.5)
    }

    var body: some View {
        GeometryReader { inside in
            let edge = inside.safeAreaInsets
            let page = CGSize(width: inside.size.width + edge.leading + edge.trailing, height: inside.size.height + edge.top + edge.bottom)
            let isPhone = page.width <= 700
            ZStack {
                WelcomeScene(time: time, code: code, lit: !asking && !listed, still: still, quick: hasPicked).id(isMirrored).transition(.opacity).ignoresSafeArea()
                VStack(spacing: 0) {
                    top(isPhone)
                    Spacer(minLength: 8)
                    Group { if asking { question(page, isPhone) } else { hello(page, isPhone) } }
                        .transition(.opacity)
                        .padding(.bottom, max(0, min(60, max(30, 0.052 * page.height)) - edge.bottom))
                }
                .opacity(listed ? 0 : 1).accessibilityHidden(listed)
                if listed { list(isPhone).transition(.opacity) }
            }
            // The words are the only thing that turns round for Arabic; the app itself stays as it is.
            .environment(\.layoutDirection, isMirrored ? .rightToLeft : .leftToRight)
        }
        .preferredColorScheme(.dark)
        .statusBarHidden(false)
    }

    // MARK: Parts

    private func text(_ string: String, _ size: CGFloat, _ weight: Int = 400, in language: String? = nil) -> Text {
        let language = language ?? code
        return Text(verbatim: string).font(Font(WelcomeFont.font(size * grow, weight: weight, for: language)))
    }

    private func side(_ isPhone: Bool) -> CGFloat { isPhone ? 24 : isNight ? 44 : 56 }

    private func top(_ isPhone: Bool) -> some View {
        HStack(spacing: 9) {
            Image(decorative: "HarborMark").renderingMode(.template).resizable().scaledToFit().frame(width: 23, height: 23)
            Text(verbatim: "Pier").font(Font(WelcomeFont.font(23, weight: 600, for: "en"))).tracking(-0.46).fixedSize()
            Spacer(minLength: 12)
            Button { Haptics.tap(); onSkip() } label: {
                text(words.skip, 15).lineLimit(1).minimumScaleFactor(0.7)
                    .foregroundStyle(isNight ? Color(pier: "c9d2d6") : .white)
                    .padding(.horizontal, isNight ? 0 : 16).frame(minHeight: 40)
                    .background { if !isNight { Capsule().fill(Color(pier: "02262e").opacity(0.62)) } }
                    .frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, side(isPhone)).padding(.top, 8)
    }

    /// Everything stands in the middle by night, and at the start of the line by day.
    private var alignment: HorizontalAlignment { isNight ? .center : .leading }

    @ViewBuilder private func hello(_ page: CGSize, _ isPhone: Bool) -> some View {
        VStack(alignment: alignment, spacing: 0) {
            if isNight {
                // The scene draws the word.
                Color.clear.frame(height: 0).accessibilityElement().accessibilityLabel(Text(verbatim: Welcome.hello(code))).accessibilityAddTraits(.isHeader)
            } else {
                let word = WelcomeWord.of(Welcome.hello(code), code: code), size = Welcome.dayWordSize(page, wide: word.wide)
                word.placed(x: 0, baseline: 0.86 * size, size: size).fill(Color(pier: "f7f8f9"))
                    .frame(width: word.wide * size, height: 1.14 * size)
                    .shadow(color: Color(pier: "02262e").opacity(page.width < page.height * 1.2 ? 0.75 : 0), radius: size * 0.12)
                    // The outline itself never turns round.
                    .environment(\.layoutDirection, .leftToRight)
                    .padding(.bottom, page.height < 460 ? 10 : 22)
                    .padding(.horizontal, side(isPhone))
                    .accessibilityElement().accessibilityLabel(Text(verbatim: Welcome.hello(code))).accessibilityAddTraits(.isHeader)
            }
            pill(words.goOn, isFirst: true, isWide: isPhone) { withAnimation(.easeInOut(duration: 0.35)) { asking = true } }
                .padding(.horizontal, side(isPhone))
            if page.height >= 460 {
                WelcomeLanguageRow(codes: Welcome.order, picked: code, name: { Welcome.nativeName($0) }, language: { $0 }, isCentered: isNight, isMirrored: isMirrored, still: still, grow: grow, inset: side(isPhone), pick: pick)
                    .padding(.top, min(30, max(18, 0.03 * page.height)))
            }
            small(words.all) { withAnimation(.easeInOut(duration: 0.25)) { listed = true } }.padding(.horizontal, side(isPhone))
        }
        .frame(maxWidth: .infinity, alignment: isNight ? .center : .leading)
    }

    private func question(_ page: CGSize, _ isPhone: Bool) -> some View {
        let wide = WelcomeWord.of(words.question, code: code).wide, size = Welcome.questionSize(page, wide: wide, time: time)
        let ui = code
        return VStack(alignment: alignment, spacing: 0) {
            Text(verbatim: words.question).font(Font(WelcomeFont.font(page.height < 460 ? size : max(size, min(size * grow, 34)), weight: 500, for: code))).tracking(WelcomeFont.tracking(code) * size)
                .foregroundStyle(Color(pier: isNight ? "faf2e2" : "f7f8f9"))
                .multilineTextAlignment(isNight ? .center : .leading).fixedSize(horizontal: false, vertical: true)
                .shadow(color: Color(pier: "02262e").opacity(!isNight && page.width < page.height * 1.2 ? 0.75 : 0), radius: size * 0.12)
                .accessibilityAddTraits(.isHeader)
                .padding(.horizontal, side(isPhone)).padding(.bottom, min(34, max(page.height < 460 ? 14 : 22, 0.036 * page.height)))
            // Next to each other on a small phone on its side too: below each other, "Back" had no room with large text.
            let layout = isPhone && page.height >= 460 ? AnyLayout(VStackLayout(spacing: 12)) : AnyLayout(HStackLayout(spacing: 12))
            layout {
                pill(words.just, isFirst: !learning, isWide: isPhone) {
                    guard Welcome.counts(tap: Date.timeIntervalSinceReferenceDate, after: turned) else { return }
                    learning = false
                    onNext()
                }
                pill(learning ? words.with(Welcome.name(target, in: ui)) : words.learn, isFirst: learning, isWide: isPhone) {
                    let now = Date.timeIntervalSinceReferenceDate
                    guard Welcome.counts(tap: now, after: turned) else { return }
                    if learning { onNext(); return }
                    turned = now
                    withAnimation(.easeInOut(duration: still ? 0.01 : 0.25)) { learning = true }
                }
            }
            .padding(.horizontal, side(isPhone))
            // The languages keep their room, so nothing moves when they come. A page this low has only that much to give once they are there.
            if page.height >= 460 || learning {
                Group {
                    if learning {
                        WelcomeLanguageRow(codes: Welcome.toLearn(ui: ui, learned: learned), picked: target, name: { Welcome.name($0, in: ui, alone: true) }, language: { _ in ui },
                                           isCentered: isNight, isMirrored: isMirrored, still: still, grow: grow, inset: side(isPhone)) { target = $0 }
                            .accessibilityElement(children: .contain).accessibilityLabel(Text(verbatim: words.toLearn))
                            .transition(.opacity)
                    } else { Color.clear }
                }
                .frame(height: 48 * max(1, grow))
                .padding(.top, page.height < 460 ? 4 : min(30, max(18, 0.03 * page.height)))
            }
            small(words.back) { withAnimation(.easeInOut(duration: 0.35)) { asking = false; turned = nil } }.padding(.horizontal, side(isPhone))
        }
        .frame(maxWidth: .infinity, alignment: isNight ? .center : .leading)
    }

    private func pill(_ title: String, isFirst: Bool, isWide: Bool, action: @escaping () -> Void) -> some View {
        Button { Haptics.tap(); action() } label: {
            text(title, 17, 600).multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.75)
                .foregroundStyle(isFirst ? Color(pier: "0b0d10") : .white)
                .padding(.horizontal, isWide ? 20 : 30).padding(.vertical, 8)
                .frame(maxWidth: isWide ? .infinity : nil, minHeight: 52)
                .background(isFirst ? Color(pier: isNight ? "fbf6ec" : "ffffff") : isNight ? .white.opacity(0.14) : Color(pier: "02262e").opacity(0.62), in: RoundedRectangle(cornerRadius: 30, style: .continuous))
        }
        .buttonStyle(.pressScale)
    }

    private func small(_ title: String, action: @escaping () -> Void) -> some View {
        Button { Haptics.tap(); action() } label: {
            text(title, 14.5).foregroundStyle(quiet).frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var quiet: Color { Color(pier: isNight ? "a9b6bb" : "d5e6e6") }

    private func pick(_ to: String) {
        guard to != code else { return }
        hasPicked = true
        withAnimation(.easeInOut(duration: still ? 0.01 : 0.35)) { code = to }
    }

    /// Every language at once, each by its own name.
    private func list(_ isPhone: Bool) -> some View {
        ZStack {
            (isNight ? Color(pier: "040814").opacity(0.8) : Color(pier: "031e26").opacity(0.86)).ignoresSafeArea()
                .onTapGesture { withAnimation(.easeInOut(duration: 0.25)) { listed = false } }
                .accessibilityLabel(Text(verbatim: words.back)).accessibilityAddTraits(.isButton)
            GeometryReader { room in
            ScrollView {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 20), count: isPhone ? (grow > 1.35 ? 1 : 2) : 4), spacing: isPhone ? 6 : 12) {
                    ForEach(Welcome.order, id: \.self) { item in
                        Button {
                            Haptics.select()
                            withAnimation(.easeInOut(duration: 0.25)) { listed = false }
                            pick(item)
                        } label: {
                            VStack(spacing: 2) {
                                text(Welcome.nativeName(item), 21, item == code ? 600 : 500, in: item).foregroundStyle(item == code ? .white : Color(pier: isNight ? "c3cdd1" : "cfdfe0"))
                                if item != "en" { text(Welcome.name(item, in: "en", alone: true), 14, in: "en").foregroundStyle(Color(pier: isNight ? "9aa8ad" : "a5bfc1")) }
                            }
                            .lineLimit(1).minimumScaleFactor(0.7)
                            .frame(maxWidth: .infinity, minHeight: 66).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(item == code ? .isSelected : [])
                    }
                }
                .padding(.horizontal, 24).padding(.vertical, 24)
                // In the middle where there is room, and scrolled to where there isn't.
                .frame(minHeight: room.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
            }
        }
        .accessibilityAction(.escape) { listed = false }
    }
}

/// Languages next to each other: the picked one in the middle by night, at the start by day.
private struct WelcomeLanguageRow: View {
    let codes: [String]
    let picked: String
    let name: (String) -> String
    /// Whose letters the name has.
    let language: (String) -> String
    let isCentered: Bool
    let isMirrored: Bool
    let still: Bool
    let grow: CGFloat
    /// Where the page's other words begin; a language has 19 of it around it already.
    let inset: CGFloat
    let pick: (String) -> Void
    /// Laid out around the first pick, and left like that, so nothing jumps under the finger.
    @State private var shown: [String] = []

    var body: some View {
        ScrollViewReader { scroller in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 0) {
                    ForEach(shown.isEmpty ? Welcome.row(codes, picked: picked, centered: isCentered) : shown, id: \.self) { code in
                        Button { Haptics.select(); pick(code) } label: {
                            Text(verbatim: name(code)).font(Font(WelcomeFont.font(18 * grow, weight: code == picked ? 600 : 400, for: language(code))))
                                .foregroundStyle(code == picked ? .white : Color(pier: isCentered ? "a9b6bb" : "d5e6e6"))
                                .fixedSize().padding(.horizontal, 19).frame(height: 48 * max(1, grow)).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(code == picked ? .isSelected : [])
                        .id(code)
                    }
                }
            }
            .contentMargins(.horizontal, max(0, inset - 19), for: .scrollContent)
            .mask(LinearGradient(stops: isCentered ? [.init(color: .clear, location: 0), .init(color: .black, location: 0.16), .init(color: .black, location: 0.84), .init(color: .clear, location: 1)]
                                                   : [.init(color: .black, location: 0.84), .init(color: .clear, location: 1)],
                                 startPoint: .leading, endPoint: .trailing))
            .onAppear {
                if shown.isEmpty { shown = Welcome.row(codes, picked: picked, centered: isCentered) }
                // After the row is laid out.
                DispatchQueue.main.async { scroller.scrollTo(picked, anchor: anchor) }
            }
            .onChange(of: picked) { withAnimation(still ? nil : .easeInOut(duration: 0.35)) { scroller.scrollTo(picked, anchor: anchor) } }
        }
        .frame(height: 48 * max(1, grow))
    }

    private var anchor: UnitPoint { isCentered ? .center : isMirrored ? .trailing : .leading }
}
