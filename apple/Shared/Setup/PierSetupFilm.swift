import AVFoundation
import SwiftUI

/// Subling's colours, the same as its player overlay and the Apple TV Subling line.
enum SetupInk {
    static let new = Color(red: 0x4e / 255, green: 0xa1 / 255, blue: 1)
    static let learning = Color(red: 1, green: 0xb0 / 255, blue: 0x2e / 255)
    static let known = Color(red: 0x30 / 255, green: 0xd1 / 255, blue: 0x58 / 255)
    static let blue = Color(red: 0x0a / 255, green: 0x84 / 255, blue: 1)
    static let card = Color(red: 0x1c / 255, green: 0x1c / 255, blue: 0x1e / 255)
    static let well = Color(red: 0x2c / 255, green: 0x2c / 255, blue: 0x2e / 255)
    static let quiet = Color(red: 0xae / 255, green: 0xae / 255, blue: 0xb2 / 255)
    static let faint = Color(red: 0x8e / 255, green: 0x8e / 255, blue: 0x93 / 255)
    static let backing = Color(red: 12 / 255, green: 12 / 255, blue: 14 / 255)

    static func underline(_ state: PierSetup.WordState) -> Color? {
        switch state {
        case .new: new
        case .learning: learning
        case .known: nil
        }
    }

    static func label(_ state: PierSetup.WordState) -> LocalizedStringKey {
        switch state {
        case .new: "New"
        case .learning: "Learning"
        case .known: "Known"
        }
    }
}

/// A film's still, or, while it can't load, a soft glow in the film's colour with its name.
struct SetupStill: View {
    let film: PierSetup.Film
    var points: CGFloat = 640
    var named = true
    /// Kept free above and below the name that stands in for a missing picture.
    var free: (top: CGFloat, bottom: CGFloat) = (10, 10)

    var body: some View {
        SetupArt(url: film.still, points: points) { SetupFallback(hue: film.hue, title: named ? film.title : nil, free: free) }
    }
}

struct SetupFallback: View {
    let hue: Double
    var title: String?
    var free: (top: CGFloat, bottom: CGFloat) = (10, 10)

    var body: some View {
        ZStack {
            LinearGradient(colors: [Color(hue: hue, saturation: 0.42, brightness: 0.30), Color(hue: hue, saturation: 0.5, brightness: 0.10)],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
            if let title {
                Text(title)
                    .font(.system(size: 120, weight: .medium, design: .serif))
                    .foregroundStyle(.white.opacity(0.5))
                    .lineLimit(2).multilineTextAlignment(.center)
                    .minimumScaleFactor(0.05)
                    .padding(.horizontal, 18).padding(.top, free.top).padding(.bottom, free.bottom)
            }
        }
        .accessibilityHidden(true)
    }
}

/// The film playing in setup: the still at 16:9 with a soft glow of its colours, three subtitle lines timed to the
/// progress bar, and, once learning is on, Subling's two backed lines with coloured words and a card per word.
struct SetupPlayer: View {
    let state: PierSetupState
    @State private var drift = false
    @State private var chipShown = false

    var body: some View {
        GeometryReader { geo in
            let inset = max(10, geo.size.width * 0.026)
            let width = max(0, min(geo.size.width - inset * 2, (geo.size.height - inset * 2) * 16 / 9))
            let height = width * 9 / 16
            ZStack {
                Color(red: 0.02, green: 0.024, blue: 0.024)
                SetupStill(film: state.current, points: 300, named: false)
                    .id(state.film)
                    .scaleEffect(1.3)
                    .blur(radius: max(24, width * 0.08))
                    .saturation(1.4)
                    .opacity(0.42)
                    .transition(.opacity)
                screen(width: width, height: height)
                    .frame(width: width, height: height)
                    .clipShape(RoundedRectangle(cornerRadius: width * 0.018, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: width * 0.018, style: .continuous).strokeBorder(.white.opacity(0.06), lineWidth: 1))
                    .shadow(color: .black.opacity(0.7), radius: width * 0.05, y: width * 0.03)
            }
            .frame(width: geo.size.width, height: geo.size.height)
            .clipped()
            .overlay(alignment: .bottom) {
                if let card = state.card {
                    // Above the line, and small enough to fit what is left of the stage over it.
                    // The card is about 380 points tall at unit 1; when even the smallest size does not fit
                    // above the line, it moves down over the line instead of leaving the stage.
                    let ideal = (geo.size.height - height) / 2 + height * 0.36
                    let unit = max(0.8, min(max(1, width / 560), (geo.size.height - ideal - 12) / 380))
                    let below = max(8, min(ideal, geo.size.height - 380 * unit - 12))
                    SetupWordCard(state: state, line: card.line, token: card.token, unit: unit)
                        .padding(.bottom, below)
                        .transition(.opacity.combined(with: .offset(y: 6)))
                }
            }
        }
        .animation(.easeInOut(duration: 0.6), value: state.film)
        .animation(.easeOut(duration: 0.16), value: state.card?.token)
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(100))
                state.tick(0.1)
            }
        }
        .onChange(of: state.chip) {
            withAnimation(.easeOut(duration: 0.18)) { chipShown = true }
            Task {
                try? await Task.sleep(for: .seconds(2.6))
                withAnimation(.easeOut(duration: 0.18)) { chipShown = false }
            }
        }
        .onAppear {
            guard !UIAccessibility.isReduceMotionEnabled else { return }
            withAnimation(.easeInOut(duration: 30).repeatForever(autoreverses: true)) { drift = true }
        }
        .accessibilityElement(children: .contain)
    }

    private func screen(width: CGFloat, height: CGFloat) -> some View {
        let film = state.current
        let size = min(max(width * 0.036, 13), 44)
        let edge = width * 0.035
        return ZStack {
            Color.black
            // Without its picture the name stands between the small title and the subtitles, also when those are two lines.
            SetupStill(film: film, points: width, free: (height * 0.18, height * 0.46))
                .id(state.film)
                .scaleEffect(drift ? 1.07 : 1.01)
                .transition(.opacity)
            LinearGradient(stops: [.init(color: .black.opacity(0.45), location: 0), .init(color: .clear, location: 0.22),
                                   .init(color: .clear, location: 0.68), .init(color: .black.opacity(0.55), location: 1)],
                           startPoint: .top, endPoint: .bottom)
            VStack(alignment: .leading, spacing: 2) {
                Text(film.title).font(.system(size: size * 0.62, weight: .semibold))
                Text(verbatim: "\(film.year) · \(PierSetup.name(film.lang))").font(.system(size: size * 0.5)).opacity(0.7)
            }
            .foregroundStyle(.white)
            .shadow(color: .black.opacity(0.5), radius: 6)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(.leading, edge).padding(.top, edge * 0.8)
            if state.learn {
                Image(systemName: "character.book.closed.fill")
                    .font(.system(size: size * 0.5, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(width: size * 1.1, height: size * 1.1)
                    .background(Color(white: 0.11).opacity(0.74), in: Circle())
                    .overlay(Circle().strokeBorder(.white.opacity(0.1), lineWidth: 1))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
                    .padding(edge * 0.6)
                    .transition(.opacity)
                    .accessibilityLabel("Subling is on")
            }
            if chipShown, state.learn {
                VStack(spacing: 2) {
                    Text(PierSetup.name(film.lang)).font(.system(size: size * 0.55, weight: .semibold))
                    Text(chipLine).font(.system(size: size * 0.45)).foregroundStyle(SetupInk.quiet)
                }
                .foregroundStyle(Color(white: 0.95))
                .padding(.horizontal, size * 0.6).padding(.vertical, size * 0.3)
                .background(SetupInk.card.opacity(0.9), in: RoundedRectangle(cornerRadius: size * 0.5, style: .continuous))
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .padding(.top, edge * 0.5)
                .transition(.opacity.combined(with: .offset(y: -4)))
            }
            SetupSubtitles(state: state, size: size, width: width * 0.88)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                .padding(.bottom, height * 0.13)
            controls(size: size, edge: edge)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                .padding(.horizontal, edge).padding(.bottom, edge * 0.55)
        }
    }

    private var chipLine: String {
        #if os(tvOS)
        String(localized: "\(PierSetup.name(state.native)) underneath · choose any word")
        #else
        String(localized: "\(PierSetup.name(state.native)) underneath · tap any word")
        #endif
    }

    private func controls(size: CGFloat, edge: CGFloat) -> some View {
        HStack(spacing: size * 0.45) {
            Image(systemName: state.playing ? "pause.fill" : "play.fill").font(.system(size: size * 0.48))
            Text(Self.clock(state.position))
            GeometryReader { bar in
                Capsule().fill(.white.opacity(0.22))
                    .overlay(alignment: .leading) {
                        Capsule().fill(.white).frame(width: bar.size.width * min(1, state.position / max(1, state.length)))
                    }
            }
            .frame(height: max(2, size * 0.1))
            Text(Self.clock(state.length))
        }
        .font(.system(size: size * 0.4, weight: .medium).monospacedDigit())
        .foregroundStyle(.white.opacity(0.78))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(state.playing ? Text("Playing") : Text("Paused"))
    }

    static func clock(_ seconds: Double) -> String {
        let s = Int(seconds.rounded())
        return String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60)
    }
}

/// The subtitle on the film: only the viewer's line by default; with learning on, Subling's two backed lines.
struct SetupSubtitles: View {
    let state: PierSetupState
    let size: CGFloat
    let width: CGFloat

    var body: some View {
        Group {
            if let line = state.shownLine {
                if state.learn { learning(line) } else { plain(line) }
            }
        }
        .frame(maxWidth: width)
        .animation(.easeOut(duration: 0.25), value: state.shownLine)
    }

    private func plain(_ line: Int) -> some View {
        Text(PierSetup.line(state.native, line))
            .font(.system(size: size, weight: .semibold))
            .foregroundStyle(.white)
            .multilineTextAlignment(.center)
            .shadow(color: .black, radius: 1.5)
            .shadow(color: .black.opacity(0.9), radius: 4)
            .shadow(color: .black.opacity(0.5), radius: 10)
            .transition(.opacity)
            .id("p\(state.film)\(line)")
    }

    private func learning(_ line: Int) -> some View {
        let tokens = PierSetup.tokens(state.film, line: line)
        let readings = tokens.contains { $0.pieces.contains { $0.ruby != nil } }
        return VStack(spacing: size * 0.26) {
            SublingFlow(lineSpacing: size * 0.2) {
                ForEach(tokens) { token in
                    let next = tokens.first { $0.id == token.id + 1 }
                    SetupWord(state: state, line: line, token: token, tokens: tokens, size: size, readings: readings)
                        .layoutValue(key: SublingFlow.Gap.self, value: next?.spaced == true ? size * 0.26 : 0)
                }
            }
            .padding(.horizontal, size * 0.48).padding(.top, size * 0.1).padding(.bottom, size * 0.12)
            .background(SetupInk.backing.opacity(0.74), in: RoundedRectangle(cornerRadius: size * 0.28, style: .continuous))
            Text(PierSetup.line(state.native, line))
                .font(.system(size: max(11, size * 0.72), weight: .medium))
                .foregroundStyle(Color(red: 0.9, green: 0.9, blue: 0.92))
                .multilineTextAlignment(.center)
                .padding(.horizontal, size * 0.55).padding(.top, size * 0.1).padding(.bottom, size * 0.12)
                .background(SetupInk.backing.opacity(0.67), in: RoundedRectangle(cornerRadius: size * 0.3, style: .continuous))
        }
        .transition(.opacity)
        .id("l\(state.film)\(line)")
    }
}

/// One word of Subling's line: pronunciation over it for Japanese and Chinese, a coloured underline while it is new or
/// being learned, and its card when tapped (clicked on Apple TV).
private struct SetupWord: View {
    let state: PierSetupState
    let line: Int
    let token: PierSetup.Token
    let tokens: [PierSetup.Token]
    let size: CGFloat
    let readings: Bool

    var body: some View {
        if token.isWord {
            #if os(tvOS)
            Button(action: open) { SetupWordFace(face: face, size: size, open: isOpen) }
                .buttonStyle(SetupWordButtonStyle())
                .onFocusChange { state.hovering = $0 }
            #else
            face
                .padding(.horizontal, size * 0.06)
                .background(isOpen ? Color.white.opacity(0.2) : .clear, in: RoundedRectangle(cornerRadius: size * 0.18, style: .continuous))
                .contentShape(Rectangle())
                .onTapGesture(perform: open)
                .accessibilityAddTraits(isOpen ? [.isButton, .isSelected] : .isButton)
                .accessibilityHint("Shows what it means")
            #endif
        } else {
            face
        }
    }

    private var isOpen: Bool { state.card?.line == line && state.card?.token == token.id }

    private func open() {
        state.card = isOpen ? nil : (line: line, token: token.id)
    }

    private var face: some View {
        let underline = token.isWord ? SetupInk.underline(state.state(of: token, wordIndex: PierSetupState.wordIndex(tokens, token))) : nil
        return HStack(alignment: .bottom, spacing: 0) {
            ForEach(Array(token.pieces.enumerated()), id: \.offset) { _, piece in
                VStack(spacing: 0) {
                    if readings {
                        Text(piece.ruby ?? " ")
                            .font(.system(size: size * 0.48, weight: .medium))
                            .foregroundStyle(.white.opacity(0.86))
                            .fixedSize()
                    }
                    Text(piece.base).font(.system(size: size, weight: .semibold)).foregroundStyle(.white).fixedSize()
                }
            }
        }
        .overlay(alignment: .bottom) {
            if let underline {
                Rectangle().fill(underline).frame(height: max(1.5, size * 0.09)).offset(y: size * 0.12)
            }
        }
        .shadow(color: .black.opacity(0.55), radius: 1, y: 1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(token.plain)
    }
}

#if os(tvOS)
private struct SetupWordFace<Face: View>: View {
    let face: Face
    let size: CGFloat
    let open: Bool
    @Environment(\.isFocused) private var focused

    var body: some View {
        face
            .padding(.horizontal, size * 0.08)
            .background(focused || open ? Color.white.opacity(focused ? 0.32 : 0.2) : .clear,
                        in: RoundedRectangle(cornerRadius: size * 0.18, style: .continuous))
            .scaleEffect(focused ? 1.06 : 1)
            .animation(.easeOut(duration: 0.12), value: focused)
    }
}

/// Words draw their own highlight; the system's lift would hide the line.
private struct SetupWordButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { configuration.label.opacity(configuration.isPressed ? 0.8 : 1) }
}

private extension View {
    func onFocusChange(_ change: @escaping (Bool) -> Void) -> some View { modifier(FocusWatch(change: change)) }
}

private struct FocusWatch: ViewModifier {
    let change: (Bool) -> Void
    @FocusState private var focused: Bool
    func body(content: Content) -> some View {
        content.focused($focused).onChange(of: focused) { _, now in change(now) }
    }
}
#endif

/// The empty room around a small button that also takes the finger, up to Apple's smallest of 44 points. The label gets it
/// with `reach`, and the button gives it back to the layout with `giveBack`, so nothing moves or looks different.
enum SetupReach {
    /// `above` and `below` are the most there is on that side.
    static func room(width: CGFloat = 44, height: CGFloat, above: CGFloat = .infinity, below: CGFloat = .infinity) -> EdgeInsets {
        #if os(tvOS)
        return EdgeInsets()   // no finger to help
        #else
        let wide = max(0, 44 - width) / 2, high = max(0, 44 - height)
        let down = min(max(high / 2, high - above), below)
        return EdgeInsets(top: high - down, leading: wide, bottom: down, trailing: wide)
        #endif
    }
}

extension View {
    func reach(_ room: EdgeInsets) -> some View { padding(room).contentShape(Rectangle()) }
    func giveBack(_ room: EdgeInsets) -> some View {
        padding(EdgeInsets(top: -room.top, leading: -room.leading, bottom: -room.bottom, trailing: -room.trailing))
    }
}

/// Subling's word card: the word and its reading, what it means in this line, how well it is known, and Add to Cards.
/// The film waits while it is open.
struct SetupWordCard: View {
    let state: PierSetupState
    let line: Int
    let token: Int
    let unit: CGFloat
    #if os(tvOS)
    @FocusState private var focus: PierSetup.WordState?
    #endif

    private static let voice = AVSpeechSynthesizer()

    var body: some View {
        let tokens = PierSetup.tokens(state.film, line: line)
        if let word = tokens.first(where: { $0.id == token }) {
            let index = PierSetupState.wordIndex(tokens, word)
            let now = state.state(of: word, wordIndex: index)
            let listen = SetupReach.room(width: 30 * unit, height: 30 * unit)
            // The two rows of buttons share the 8 points between them.
            let choice = SetupReach.room(height: 26 * unit, below: 4 * unit), add = SetupReach.room(height: 30 * unit, above: 4 * unit)
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .center, spacing: 8 * unit) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(word.plain).font(.system(size: 22 * unit, weight: .bold))
                        if let reading = word.reading {
                            Text(reading).font(.system(size: 14 * unit)).foregroundStyle(SetupInk.quiet)
                        }
                    }
                    Spacer(minLength: 0)
                    Button { say(word) } label: {
                        Image(systemName: "speaker.wave.2").font(.system(size: 17 * unit)).foregroundStyle(SetupInk.blue)
                            .frame(width: 30 * unit, height: 30 * unit)
                            .reach(listen)
                    }
                    .buttonStyle(.plain)
                    .giveBack(listen)
                    .accessibilityLabel("Listen")
                }
                .padding(.leading, 14 * unit).padding(.trailing, 10 * unit).padding(.vertical, 9 * unit)
                Rectangle().fill(.white.opacity(0.08)).frame(height: 1)
                VStack(alignment: .leading, spacing: 2 * unit) {
                    Text("Translation").font(.system(size: 11 * unit, weight: .semibold)).textCase(.uppercase).foregroundStyle(SetupInk.faint)
                    Text(word.gloss ?? "").font(.system(size: 15 * unit))
                    Text(context(tokens, word)).font(.system(size: 12.5 * unit)).foregroundStyle(SetupInk.quiet).padding(.top, 6 * unit)
                }
                .padding(.horizontal, 14 * unit).padding(.vertical, 8 * unit)
                Rectangle().fill(.white.opacity(0.08)).frame(height: 1)
                VStack(spacing: 6 * unit) {
                    HStack(spacing: 2 * unit) {
                        ForEach(PierSetup.WordState.allCases, id: \.self) { option in
                            Button { state.set(option, for: word) } label: {
                                Text(SetupInk.label(option))
                                    .font(.system(size: 12 * unit, weight: .medium))
                                    .foregroundStyle(option == now ? .white : SetupInk.quiet)
                                    .frame(maxWidth: .infinity, minHeight: 26 * unit)
                                    .background(option == now ? Color(white: 0.34) : .clear, in: RoundedRectangle(cornerRadius: 6 * unit, style: .continuous))
                                    .overlay(alignment: .bottom) {
                                        if option == now {
                                            Rectangle().fill(option == .known ? SetupInk.known : SetupInk.underline(option) ?? .clear).frame(height: 2 * unit)
                                        }
                                    }
                                    .clipShape(RoundedRectangle(cornerRadius: 6 * unit, style: .continuous))
                                    .reach(choice)
                            }
                            .buttonStyle(SetupCardButtonStyle())
                            .giveBack(choice)
                            .accessibilityAddTraits(option == now ? .isSelected : [])
                            #if os(tvOS)
                            .focused($focus, equals: option)
                            #endif
                        }
                    }
                    .padding(2 * unit)
                    .background(SetupInk.well, in: RoundedRectangle(cornerRadius: 8 * unit, style: .continuous))
                    let saved = state.isSaved(word)
                    Button { if !saved { state.save(word, wordIndex: index) } } label: {
                        Text(saved ? "Saved to Cards" : "Add to Cards")
                            .font(.system(size: 12.5 * unit, weight: .semibold))
                            .foregroundStyle(saved ? SetupInk.known : .white)
                            .frame(maxWidth: .infinity, minHeight: 30 * unit)
                            .background(saved ? SetupInk.known.opacity(0.16) : SetupInk.blue, in: RoundedRectangle(cornerRadius: 8 * unit, style: .continuous))
                            .reach(add)
                    }
                    .buttonStyle(SetupCardButtonStyle())
                    .giveBack(add)
                }
                .padding(.horizontal, 10 * unit).padding(.top, 6 * unit).padding(.bottom, 10 * unit)
            }
            .foregroundStyle(Color(red: 0.95, green: 0.95, blue: 0.97))
            .frame(width: 270 * unit)
            .background(SetupInk.card, in: RoundedRectangle(cornerRadius: 14 * unit, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14 * unit, style: .continuous).strokeBorder(.white.opacity(0.1), lineWidth: 1))
            .shadow(color: .black.opacity(0.45), radius: 16 * unit, y: 12 * unit)
            #if os(tvOS)
            .focusSection()
            .defaultFocus($focus, now)
            .onExitCommand { state.card = nil }
            .task {
                try? await Task.sleep(for: .milliseconds(60))
                focus = now
            }
            #endif
        }
    }

    private func context(_ tokens: [PierSetup.Token], _ word: PierSetup.Token) -> AttributedString {
        var out = AttributedString()
        for token in tokens {
            if token.spaced { out += AttributedString(" ") }
            var piece = AttributedString(token.plain)
            if token.id == word.id {
                piece.foregroundColor = Color(red: 0.95, green: 0.95, blue: 0.97)
                piece.inlinePresentationIntent = .stronglyEmphasized
            }
            out += piece
        }
        return out
    }

    private func say(_ word: PierSetup.Token) {
        let speech = AVSpeechUtterance(string: word.plain)
        speech.voice = AVSpeechSynthesisVoice(language: state.film == "zh" ? "zh-CN" : state.film)
        Self.voice.stopSpeaking(at: .immediate)
        Self.voice.speak(speech)
    }
}

/// The card's own buttons: flat, with a light ring when the remote is on them.
private struct SetupCardButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { SetupCardButton(configuration: configuration) }
}

private struct SetupCardButton: View {
    let configuration: ButtonStyle.Configuration
    @Environment(\.isFocused) private var focused

    var body: some View {
        configuration.label
            .overlay { if focused { RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(.white.opacity(0.8), lineWidth: 2) } }
            .scaleEffect(configuration.isPressed ? 0.97 : focused ? 1.04 : 1)
            .animation(.easeOut(duration: 0.12), value: focused)
    }
}
