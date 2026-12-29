import SwiftUI

/// The first screen: the greeting is the language picker, and each greeting plays over a film made in its language.
struct SetupGreeting: View {
    let state: PierSetupState
    /// 1 on iPhone; larger on Apple TV.
    let unit: CGFloat
    let pick: (String) -> Void
    let skip: () -> Void

    @State private var shown = 0
    @State private var held: String?
    @State private var film = "en"
    @State private var entered = false

    private var greetings: [(code: String, hello: String, name: String)] { PierSetup.greetings }

    var body: some View {
        #if os(tvOS)
        page(top: 0)
        #else
        GeometryReader { page(top: $0.safeAreaInsets.top) }
        #endif
    }

    /// `top` is the height of the clock and the battery.
    private func page(top: CGFloat) -> some View {
        ZStack {
            Color.black
            SetupStill(film: PierSetup.film(film), points: 1200, named: false)
                .id(film)
                .opacity(0.5)
                .transition(.opacity)
                .animation(.easeInOut(duration: 0.9), value: film)
            RadialGradient(colors: [.black.opacity(0.15), .black.opacity(0.85)], center: UnitPoint(x: 0.5, y: 0.4), startRadius: 0, endRadius: 900 * unit)
            LinearGradient(colors: [.clear, .black], startPoint: .center, endPoint: .bottom)
            #if os(tvOS)
            VStack(spacing: 0) { words(clear: 20 * unit); goOn }.opacity(entered ? 1 : 0)
            #else
            // A phone too short for all of it scrolls the words, between "Skip setup" and the button to go on.
            ViewThatFits(in: .vertical) {
                VStack(spacing: 0) { words(clear: top + 44); goOn }
                VStack(spacing: 0) {
                    ScrollView { words(clear: 8) }.scrollBounceBehavior(.basedOnSize)
                    goOn
                }
                .padding(.top, top + 44)
            }
            .opacity(entered ? 1 : 0)
            #endif
        }
        .ignoresSafeArea()
        // After the picture's full-screen size, so the button stays clear of the clock and the battery.
        .overlay(alignment: .topTrailing) {
            #if !os(tvOS)
            // The room is inside the button, or only the words would take the finger.
            Button(action: skip) { Text("Skip setup").padding(.horizontal, 14).frame(minHeight: 44).contentShape(Rectangle()) }
                .font(.system(size: 14, weight: .medium)).foregroundStyle(.white.opacity(0.66))
                .padding(.trailing, 8)
            #endif
        }
        .task {
            withAnimation(.easeOut(duration: 1.1)) { entered = true }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1.8))
                guard held == nil else { continue }
                shown = (shown + 1) % greetings.count
                let code = greetings[shown].code
                if PierSetup.films.contains(where: { $0.lang == code }) { film = code }
            }
        }
        .onChange(of: held) { _, code in
            if let code, PierSetup.films.contains(where: { $0.lang == code }) { film = code }
        }
    }

    private func words(clear: CGFloat) -> some View {
        VStack(spacing: 0) {
            Spacer(minLength: clear)
            VStack(spacing: 14 * unit) {
                HStack(spacing: 12 * unit) {
                    Image(decorative: "HarborMark").renderingMode(.template).resizable().scaledToFit()
                        .frame(width: 58 * unit, height: 58 * unit)
                    Text(verbatim: "Pier").font(.system(size: 64 * unit, weight: .medium, design: .serif))
                }
                .foregroundStyle(.white)
                Text("Built for adventure!").font(.system(size: 12 * unit, weight: .medium)).tracking(4 * unit).textCase(.uppercase)
                    .foregroundStyle(.white.opacity(0.66))
            }
            .opacity(entered ? 1 : 0).offset(y: entered ? 0 : 14)
            Spacer(minLength: 20 * unit)
            VStack(spacing: 6 * unit) {
                Text(verbatim: line)
                    .font(.system(size: 30 * unit, weight: .semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 14 * unit).padding(.vertical, 3 * unit)
                    .background(SetupInk.backing.opacity(0.74), in: RoundedRectangle(cornerRadius: 8 * unit, style: .continuous))
                    .id(line)
                    .transition(.opacity)
                Text("Pick the one that feels like home")
                    .font(.system(size: 14 * unit, weight: .medium))
                    .foregroundStyle(Color(white: 0.9))
                    .padding(.horizontal, 9 * unit).padding(.vertical, 2 * unit)
                    .background(SetupInk.backing.opacity(0.67), in: RoundedRectangle(cornerRadius: 5 * unit, style: .continuous))
            }
            .animation(.easeOut(duration: 0.35), value: line)
            Spacer(minLength: 24 * unit)
            SublingFlow(lineSpacing: 8 * unit) {
                ForEach(greetings, id: \.code) { greeting in
                    GreetingButton(greeting: greeting, chosen: greeting.code == state.greeting, unit: unit,
                                   hold: { held = $0 ? greeting.code : (held == greeting.code ? nil : held) }) { choose(greeting.code) }
                        .layoutValue(key: SublingFlow.Gap.self, value: 8 * unit)
                }
            }
            .frame(maxWidth: 980 * unit)
            #if os(tvOS)
            .focusSection()
            #endif
        }
        .padding(.horizontal, 16 * unit)
    }

    private var goOn: some View {
        Button { choose(state.greeting) } label: {
            HStack(spacing: 8 * unit) {
                Text("Continue in \(greetings.first { $0.code == state.greeting }?.name ?? "English")")
                Image(systemName: "arrow.right")
            }
            .font(.system(size: 14 * unit, weight: .medium))
            .foregroundStyle(.white.opacity(0.72))
            .padding(.horizontal, 14 * unit).frame(minHeight: 40 * unit)
        }
        .buttonStyle(.plain)
        .padding(.top, 12 * unit)
        .padding(.bottom, 28 * unit)
    }

    private var line: String {
        if let held, let greeting = greetings.first(where: { $0.code == held }) { return greeting.hello }
        return greetings[shown].hello
    }

    private func choose(_ code: String) {
        state.pick(greeting: code)
        Task {
            try? await Task.sleep(for: .milliseconds(280))
            pick(code)
        }
    }
}

private struct GreetingButton: View {
    let greeting: (code: String, hello: String, name: String)
    let chosen: Bool
    let unit: CGFloat
    let hold: (Bool) -> Void
    let action: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        Button(action: action) {
            VStack(spacing: 1 * unit) {
                Text(verbatim: greeting.hello).font(.system(size: 15 * unit, weight: .semibold))
                Text(verbatim: greeting.name).font(.system(size: 11 * unit))
                    .foregroundStyle(chosen || focused ? Color(white: 0.33) : SetupInk.faint)
            }
            .foregroundStyle(chosen || focused ? Color(white: 0.05) : .white)
            .frame(minWidth: 92 * unit, minHeight: 52 * unit)
            .padding(.horizontal, 12 * unit)
            .background(chosen || focused ? Color(white: 0.96) : SetupInk.card.opacity(0.72),
                        in: RoundedRectangle(cornerRadius: 12 * unit, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12 * unit, style: .continuous).strokeBorder(.white.opacity(chosen || focused ? 0 : 0.07), lineWidth: 1))
            .scaleEffect(focused ? 1.08 : 1)
            .animation(.easeOut(duration: 0.15), value: focused)
        }
        .buttonStyle(SetupFlatButtonStyle())
        .focused($focused)
        .onChange(of: focused) { _, now in hold(now) }
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}

/// No system lift or highlight: the button draws its own.
struct SetupFlatButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.scaleEffect(configuration.isPressed ? 0.97 : 1).animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

// MARK: - Everywhere

/// The picked film on every screen, in step: locked while not signed in, handed between the screens once signed in.
struct SetupDevices: View {
    let state: PierSetupState
    let signedIn: Bool
    /// The screen setup is running on: "tv" or "phone".
    let here: String
    @State private var onTV = false
    @State private var progress = 0.43

    var body: some View {
        GeometryReader { geo in
            let width = min(geo.size.width * 0.92, (geo.size.height - 70) * 1.75)
            let height = width * 9.2 / 16
            let u = width / 100
            ZStack(alignment: .topLeading) {
                screen(kind: "tv", label: here == "tv" ? String(localized: "This Apple TV") : String(localized: "Living room TV"), u: u) {
                    filmScreen(active: onTV || !signedIn && here == "tv", u: u)
                }
                .frame(width: 66 * u, height: 66 * u * 9 / 16)
                .offset(x: 26 * u)
                screen(kind: "laptop", label: String(localized: "Mac"), u: u) { filmScreen(active: signedIn && !onTV, u: u) }
                    .frame(width: 44 * u, height: 44 * u * 10 / 16)
                    .offset(x: 2 * u, y: 0.44 * height)
                screen(kind: "phone", label: here == "phone" ? String(localized: "This iPhone") : String(localized: "iPhone"), u: u) { phoneScreen(u: u) }
                    .frame(width: 15.5 * u, height: 15.5 * u * 19 / 9)
                    .offset(x: 78 * u, y: 0.40 * height)
            }
            .frame(width: width, height: height, alignment: .topLeading)
            .position(x: geo.size.width / 2, y: geo.size.height * 0.5 + 10)
        }
        .background(RadialGradient(colors: [Color(red: 0.11, green: 0.13, blue: 0.19), .clear], center: UnitPoint(x: 0.55, y: 0.45), startRadius: 0, endRadius: 600))
        .overlay(alignment: .topLeading) { caption.padding(18) }
        .task(id: signedIn) {
            onTV = signedIn
            while signedIn, !Task.isCancelled {
                try? await Task.sleep(for: .seconds(3.6))
                withAnimation(.easeInOut(duration: 0.6)) { onTV.toggle() }
                progress = min(0.98, progress + 0.001)
            }
        }
    }

    private var caption: some View {
        let at = SetupPlayer.clock(progress * state.length)
        return HStack(spacing: 8) {
            Circle().fill(signedIn ? SetupInk.known : SetupInk.faint).frame(width: 6, height: 6)
            Text(signedIn ? (onTV ? String(localized: "Picked up on the TV at \(at)") : String(localized: "Back on this screen at \(at)"))
                          : String(localized: "Only on this device for now"))
        }
        .font(.system(size: 12, weight: .regular))
        .foregroundStyle(.white.opacity(0.7))
        .padding(.horizontal, 12).frame(height: 30)
        .background(.black.opacity(0.55), in: Capsule())
        .contentTransition(.opacity)
    }

    private func locked(_ kind: String) -> Bool { !signedIn && kind != (here == "tv" ? "tv" : "phone") }

    @ViewBuilder
    private func screen<Content: View>(kind: String, label: String, u: CGFloat, @ViewBuilder content: () -> Content) -> some View {
        let radius = kind == "phone" ? 2.4 * u : 0.6 * u
        VStack(spacing: 1.4 * u) {
            content()
                .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
                .padding(kind == "phone" ? 0.55 * u : 0.7 * u)
                .background(Color(white: 0.03), in: RoundedRectangle(cornerRadius: radius + 0.5 * u, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: radius + 0.5 * u, style: .continuous).strokeBorder(Color(white: 0.17), lineWidth: kind == "tv" ? 0 : 1))
                .shadow(color: .black.opacity(0.8), radius: 3 * u, y: 2 * u)
                .grayscale(locked(kind) ? 1 : 0)
                .brightness(locked(kind) ? -0.45 : 0)
                .overlay {
                    if locked(kind) {
                        Text("Not signed in").font(.system(size: max(8, 1.2 * u), weight: .semibold)).foregroundStyle(.white.opacity(0.7))
                            .padding(.horizontal, 1 * u).padding(.vertical, 0.6 * u)
                            .background(Color.black.opacity(0.85), in: Capsule())
                    }
                }
            Text(label).font(.system(size: max(10, 1.3 * u))).foregroundStyle(.white.opacity(0.6)).lineLimit(1).fixedSize()
                // Between the Mac and the phone, which both stand in front of the TV.
                .offset(x: kind == "tv" ? 4.5 * u : 0)
        }
        .animation(.easeInOut(duration: 0.6), value: signedIn)
    }

    private func filmScreen(active: Bool, u: CGFloat) -> some View {
        SetupStill(film: state.current, points: 500, named: false)
            .overlay { LinearGradient(colors: [.clear, .black.opacity(0.6)], startPoint: .center, endPoint: .bottom) }
            .overlay(alignment: .bottomLeading) {
                VStack(alignment: .leading, spacing: 0.8 * u) {
                    if active || signedIn {
                        HStack(spacing: 0.4 * u) {
                            if active { Image(systemName: "play.fill") }
                            Text(active ? String(localized: "Playing") : String(localized: "Paused · \(SetupPlayer.clock(progress * state.length))"))
                        }
                        .font(.system(size: max(8, 1.15 * u), weight: .semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 0.7 * u).padding(.vertical, 0.4 * u)
                        .background(.black.opacity(0.55), in: Capsule())
                    }
                    Capsule().fill(.white.opacity(0.25)).frame(height: max(2, 0.2 * u))
                        .overlay(alignment: .leading) { GeometryReader { Capsule().fill(.white).frame(width: $0.size.width * progress) } }
                }
                .padding(1.2 * u)
            }
            .clipped()
    }

    @ViewBuilder
    private func phoneScreen(u: CGFloat) -> some View {
        if state.learn, let word = state.cardWord {
            VStack(spacing: 1 * u) {
                Text("Cards · 3 due").font(.system(size: max(7, 1 * u), weight: .semibold)).textCase(.uppercase).foregroundStyle(SetupInk.faint).lineLimit(1).minimumScaleFactor(0.6)
                Text(word.plain).font(.system(size: 2.4 * u, weight: .bold)).foregroundStyle(.white).minimumScaleFactor(0.4).lineLimit(1)
                Text(word.gloss ?? "").font(.system(size: max(8, 1.15 * u))).foregroundStyle(SetupInk.quiet).blur(radius: onTV ? 0 : 4)
                Text("Show answer").font(.system(size: max(7, 1 * u), weight: .semibold)).foregroundStyle(.white)
                    .padding(.horizontal, 1 * u).padding(.vertical, 0.5 * u).background(SetupInk.blue, in: Capsule())
                    .padding(.top, 1 * u)
            }
            .padding(1.4 * u)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(SetupInk.card)
        } else {
            SetupStill(film: state.current, points: 300, named: false)
        }
    }
}

// MARK: - Taste

/// The wall of posters: tap the ones you love, up to five.
struct SetupWall: View {
    let state: PierSetupState
    let minimum: CGFloat
    let spacing: CGFloat

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: minimum), spacing: spacing)], spacing: spacing) {
            ForEach(PierSetup.wall, id: \.imdb) { title in
                let loved = state.loved.contains(title.imdb)
                Button { withAnimation(.spring(response: 0.3, dampingFraction: 0.7)) { state.love(title.imdb) } } label: {
                    WallPoster(imdb: title.imdb, loved: loved, dim: !state.loved.isEmpty && !loved, radius: spacing * 0.85)
                }
                .buttonStyle(SetupFlatButtonStyle())
                .accessibilityAddTraits(loved ? .isSelected : [])
            }
        }
    }
}

/// A poster of the wall, or, while there is no picture, its name on a plain colour.
struct SetupWallArt: View {
    let imdb: String
    let points: CGFloat

    var body: some View {
        SetupArt(url: PierSetup.poster(imdb), points: points) { fallback }
    }

    private var fallback: some View {
        GeometryReader { geo in
            let name = PierSetup.wallNames[imdb] ?? "", longest = name.split(separator: " ").map(\.count).max() ?? 1, room = geo.size.width * 0.86
            LinearGradient(colors: [Color(hue: 0.6, saturation: 0.42, brightness: 0.34), Color(hue: 0.6, saturation: 0.5, brightness: 0.18)],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
                .overlay(alignment: .bottomLeading) {
                    // Small enough for its longest word, so none is cut in two.
                    Text(verbatim: name).font(.system(size: min(geo.size.width * 0.14, room / (CGFloat(longest) * 0.6)), weight: .semibold))
                        .foregroundStyle(.white.opacity(0.92)).multilineTextAlignment(.leading)
                        .frame(width: room, alignment: .leading)
                        .padding(geo.size.width * 0.07)
                }
        }
        .accessibilityHidden(true)
    }
}

private struct WallPoster: View {
    let imdb: String
    let loved: Bool
    let dim: Bool
    let radius: CGFloat
    @Environment(\.isFocused) private var focused

    var body: some View {
        Color(white: 0.16)
            .overlay { SetupWallArt(imdb: imdb, points: 300) }
            .aspectRatio(2 / 3, contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            // Towards the page behind it, so a dark tile never turns black.
            .opacity(dim && !focused ? 0.62 : 1)
            .overlay(alignment: .topTrailing) {
                Image(systemName: "heart.fill").font(.system(size: radius * 1.3)).foregroundStyle(Color(white: 0.05))
                    .frame(width: radius * 3, height: radius * 3)
                    .background(Color(white: 0.96), in: Circle())
                    .padding(radius * 0.8)
                    .scaleEffect(loved ? 1 : 0.01)
                    .opacity(loved ? 1 : 0)
            }
            .overlay {
                #if os(tvOS)
                // The frame says where the focus is and nothing else. Chosen is the heart.
                if focused { RoundedRectangle(cornerRadius: radius + 9, style: .continuous).strokeBorder(Color(white: 0.96), lineWidth: 5).padding(-9) }
                #else
                RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(Color(white: 0.96), lineWidth: loved ? 3 : 0)
                #endif
            }
            .scaleEffect(focused ? 1.04 : 1)
            .animation(.easeOut(duration: 0.15), value: focused)
            .accessibilityLabel(Text(verbatim: PierSetup.wallNames[imdb] ?? "Poster"))
    }
}

// MARK: - Home preview

/// A small Home that fills in as setup goes: Continue Watching from what was connected, "Because you loved these"
/// from the wall, "Watch and learn" while learning is on.
struct SetupHomePreview: View {
    let state: PierSetupState
    /// Names of what was connected (Stremio, Trakt…).
    let connected: [String]
    let unit: CGFloat
    /// The page behind it shows through.
    var isSeeThrough = false
    /// The film on top, which gives a see-through page its colors.
    static let art = URL(string: "https://images.metahub.space/background/medium/tt15239678/img")

    var body: some View {
        GeometryReader { geo in
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 18 * unit) {
                hero
                VStack(alignment: .leading, spacing: 18 * unit) {
                    continueRow
                    if !state.loved.isEmpty { lovedRow }
                    if state.learn { learnRow }
                }
                .padding(.leading, 18 * unit)
                .padding(.top, -26 * unit)
            }
            .padding(.bottom, 20 * unit)
            // The rows run on past the edge, as on Home; they never widen the page.
            .frame(width: geo.size.width, alignment: .leading)
            .clipped()
        }
        .scrollDisabled(true)
        .scrollIndicators(.hidden)
        .background(Color(red: 0.043, green: 0.05, blue: 0.05).opacity(isSeeThrough ? 0 : 1))
        .animation(.spring(response: 0.45, dampingFraction: 0.85), value: state.loved)
        .animation(.spring(response: 0.45, dampingFraction: 0.85), value: state.learn)
        .animation(.spring(response: 0.45, dampingFraction: 0.85), value: connected)
        }
    }

    private var hero: some View {
        Color.black
            .overlay { SetupArt(url: Self.art, points: 700) { SetupFallback(hue: 0.08) } }
            .overlay {
                LinearGradient(stops: [.init(color: .clear, location: 0.45), .init(color: Color(red: 0.043, green: 0.05, blue: 0.05), location: 1)], startPoint: .top, endPoint: .bottom)
                    .opacity(isSeeThrough ? 0 : 1)
            }
            // The picture melts into whatever is behind the page.
            .mask { LinearGradient(stops: [.init(color: .black, location: 0.45), .init(color: .black.opacity(isSeeThrough ? 0 : 1), location: 1)], startPoint: .top, endPoint: .bottom) }
            .overlay(alignment: .bottomLeading) {
                VStack(alignment: .leading, spacing: 6 * unit) {
                    Text(verbatim: "Dune: Part Two").font(.system(size: 20 * unit, weight: .bold)).foregroundStyle(.white)
                    HStack(spacing: 6 * unit) { Image(systemName: "play.fill"); Text("Play") }
                        .font(.system(size: 12 * unit, weight: .semibold)).foregroundStyle(.black)
                        .padding(.horizontal, 14 * unit).frame(height: 30 * unit)
                        .background(Color(white: 0.96), in: Capsule())
                }
                .padding(.leading, 18 * unit).padding(.bottom, 34 * unit)
            }
            .frame(height: 190 * unit)
            .clipped()
    }

    private func rowTitle(_ title: Text, from: String? = nil) -> some View {
        HStack(spacing: 7 * unit) {
            title.font(.system(size: 13 * unit, weight: .semibold)).foregroundStyle(.white)
            if let from { Text(from).font(.system(size: 11.5 * unit)).foregroundStyle(SetupInk.faint) }
        }
    }

    @ViewBuilder private var continueRow: some View {
        VStack(alignment: .leading, spacing: 8 * unit) {
            rowTitle(Text("Continue Watching"), from: connected.isEmpty ? nil : String(localized: "from \(connected.formatted(.list(type: .and)))"))
            if connected.isEmpty {
                HStack(spacing: 8 * unit) {
                    ForEach(0..<4, id: \.self) { _ in
                        RoundedRectangle(cornerRadius: 6 * unit).strokeBorder(.white.opacity(0.14), style: StrokeStyle(lineWidth: 1, dash: [4 * unit]))
                            .frame(width: 132 * unit, height: 74 * unit)
                    }
                }
                Text("Connect something, or just start watching.").font(.system(size: 12 * unit)).foregroundStyle(SetupInk.faint)
            } else {
                HStack(spacing: 8 * unit) {
                    ForEach(Array(PierSetup.wall.dropFirst(connected.count * 2).prefix(5).enumerated()), id: \.offset) { index, title in
                        Color(white: 0.16)
                            .overlay { SetupArt(url: URL(string: "https://images.metahub.space/background/medium/\(title.imdb)/img"), points: 260) { SetupFallback(hue: 0.6) } }
                            .overlay(alignment: .bottom) {
                                Capsule().fill(.white.opacity(0.25)).frame(height: 3 * unit)
                                    .overlay(alignment: .leading) { GeometryReader { Capsule().fill(.white).frame(width: $0.size.width * [0.62, 0.18, 0.85, 0.4, 0.3][index]) } }
                                    .padding(6 * unit)
                            }
                            .frame(width: 132 * unit, height: 74 * unit)
                            .clipShape(RoundedRectangle(cornerRadius: 6 * unit, style: .continuous))
                    }
                }
                .transition(.opacity.combined(with: .offset(y: 10)))
            }
        }
    }

    private var lovedRow: some View {
        VStack(alignment: .leading, spacing: 8 * unit) {
            rowTitle(Text("Because you loved these"))
            HStack(spacing: 8 * unit) {
                ForEach(PierSetup.wall.filter { !state.loved.contains($0.imdb) && $0.imdb != "tt15239678" }.prefix(7), id: \.imdb) { title in
                    Color(white: 0.16)
                        .overlay { SetupArt(url: PierSetup.poster(title.imdb), points: 160) { SetupFallback(hue: 0.6) } }
                        .frame(width: 78 * unit, height: 117 * unit)
                        .clipShape(RoundedRectangle(cornerRadius: 6 * unit, style: .continuous))
                }
            }
        }
        .transition(.opacity.combined(with: .offset(y: 10)))
    }

    private var learnRow: some View {
        VStack(alignment: .leading, spacing: 8 * unit) {
            rowTitle(Text("Watch and learn"))
            HStack(spacing: 8 * unit) {
                ForEach(state.films) { film in
                    SetupStill(film: film, points: 260)
                        .frame(width: 132 * unit, height: 74 * unit)
                        .overlay(alignment: .topLeading) {
                            Text(PierSetup.name(film.lang)).font(.system(size: 9 * unit, weight: .semibold)).foregroundStyle(.white)
                                .padding(.horizontal, 5 * unit).padding(.vertical, 3 * unit)
                                .background(SetupInk.card.opacity(0.85), in: RoundedRectangle(cornerRadius: 4 * unit))
                                .padding(5 * unit)
                        }
                        .clipShape(RoundedRectangle(cornerRadius: 6 * unit, style: .continuous))
                }
            }
        }
        .transition(.opacity.combined(with: .offset(y: 10)))
    }
}
