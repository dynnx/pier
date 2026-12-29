import SwiftUI

/// The pictures in setup load like the rest of Pier's artwork.
struct SetupArt<Placeholder: View>: View {
    let url: URL?
    var points: CGFloat = 400
    @ViewBuilder var placeholder: () -> Placeholder

    var body: some View {
        RemoteImage(url: url, maxPixel: points * 2, contentMode: .fill, placeholder: placeholder)
    }
}

/// Who sees setup. An update never brings it back, and on a child's profile it waits for a grown-up.
enum SetupGate {
    static func shows(done: Bool, isKid: Bool) -> Bool { FirstPage.of(isKid: isKid, hasOnboarded: done) == .setup }
}

/// First-launch setup in the Studio look, at ten feet: the welcome page with its question, then the other chapters with
/// the controls on the left and a live picture on the right. "Pier classic" keeps `OnboardingView`.
struct PierSetupView: View {
    private enum Chapter: Int, CaseIterable {
        case watch = 1, sync, home, taste, ready
        var label: LocalizedStringKey {
            switch self {
            case .watch: "Watching"
            case .sync: "Everywhere"
            case .home: "Your Home"
            case .taste: "Taste"
            case .ready: "Ready"
            }
        }
    }

    /// The existing setup pages, opened from "Your Home" and "Ready" so their real work stays.
    private enum Cover: String, Identifiable {
        case stremio, tmdb, debrid, theme
        var id: String { rawValue }
    }

    private enum Focus: Hashable { case primary, transparency, source(String) }

    let finish: () -> Void
    @Environment(\.theme) private var theme
    @State private var state = PierSetupState()
    /// The first chapter is the welcome page and its question; the bar begins to show after it.
    @State private var greeted = false
    @State private var step = WelcomeView.Step.hello
    /// Chosen once, and kept when somebody comes back here.
    @State private var time: WelcomeTime
    @State private var hasSeen = false
    /// The language to learn. One that Pier has no film for stays, when it was learned before.
    @State private var language: String
    @State private var chapter: Chapter = .sync
    @State private var cover: Cover?
    @State private var drafts = OnboardingDrafts()
    @FocusState private var focus: Focus?

    init(finish: @escaping () -> Void) {
        self.finish = finish
        let state = PierSetupState(), settings = AppSettings.shared
        state.keep(learning: settings[.sublingAvailable])
        _state = State(initialValue: state)
        let learned = settings[.sublingAvailable] ? settings[.sublingTarget] : nil
        self.learned = learned
        _language = State(initialValue: Welcome.guess(ui: state.greeting, learned: learned))
        let hour = ProcessInfo.processInfo.environment["HARBOR_SETUP_HOUR"].flatMap { Int($0) }
        _time = State(initialValue: hour.map { WelcomeTime(hour: $0) } ?? WelcomeTime(Date()))
    }

    private let learned: String?

    private var cloud: CloudSync { .shared }
    private var settings: AppSettings { .shared }

    var body: some View {
        ZStack {
            Color(red: 0.035, green: 0.04, blue: 0.04).ignoresSafeArea()
            if greeted, chapter == .home || chapter == .ready, LivingColor.isOn(theme) { LivingBackdrop().ignoresSafeArea().transition(.opacity) }
            if greeted {
                chapters.transition(.opacity)
            } else {
                WelcomeView(time: time, code: Binding(get: { state.greeting }, set: { state.pick(greeting: $0) }), step: $step, learning: $state.learn, language: $language,
                            learned: learned, quick: hasSeen, next: begin, skip: skip)
                    .transition(.opacity)
            }
        }
        .preferredColorScheme(.dark)
        .fullScreenCover(item: $cover) { cover in
            Group {
                switch cover {
                case .stremio: OnboardingStremioStep(drafts: drafts, next: close, skipAll: close)
                case .tmdb: OnboardingTMDBStep(drafts: drafts, next: close, skipAll: close)
                case .debrid: OnboardingDebridStep(drafts: drafts, next: close, skipAll: close)
                case .theme: OnboardingThemeStep(next: close, skipAll: close)
                }
            }
            .padding(.horizontal, Metrics.gutter + 20)
            .padding(.vertical, 64)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(theme.background)
            .onExitCommand(perform: close)
        }
    }

    private func close() { cover = nil }

    /// The question has its answer. Whatever stood in later steps stays there.
    private func begin() {
        if let film = Welcome.film(ofSubling: language) { state.pick(film: film) }
        hasSeen = true
        focus = nil
        move { greeted = true }
    }

    /// Skipping keeps everything, but for a language that was picked on the first page.
    private func skip() {
        if state.greetingChanged { settings[.subtitleLanguages] = [state.greeting] }
        finish()
    }

    private func move(_ change: @escaping () -> Void) {
        if settings[.reduceMotion] { change() } else { withAnimation(.easeInOut(duration: 0.45), change) }
    }

    // MARK: Layout

    private var chapters: some View {
        VStack(spacing: 0) {
            HStack(spacing: 50) {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 14) {
                        Image(decorative: "HarborMark").renderingMode(.template).resizable().scaledToFit().frame(width: 40, height: 40)
                        Text(verbatim: "Pier").font(.system(size: 44, weight: .medium, design: .serif))
                    }
                    .foregroundStyle(.white)
                    .padding(.bottom, 8)
                    ScrollView(.vertical) {
                        panel
                            .id(chapter)
                            .transition(.opacity)
                            .padding(.horizontal, 30).padding(.vertical, 16)
                    }
                    .scrollIndicators(.hidden)
                    .padding(.horizontal, -30)
                    .focusSection()
                }
                .frame(width: 700, alignment: .topLeading)
                stage
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(.white.opacity(0.06), lineWidth: 1))
                    .focusSection()
            }
            .frame(maxHeight: .infinity)
            bar.padding(.top, 24)
        }
        .padding(.horizontal, 80).padding(.top, 60).padding(.bottom, 50)
        .onExitCommand(perform: state.card != nil ? { state.card = nil } : back)
        .task(id: chapter) {
            try? await Task.sleep(for: .milliseconds(80))
            if focus == nil { focus = .primary }
        }
    }

    @ViewBuilder private var stage: some View {
        ZStack {
            Color(white: 0.06).opacity(LivingColor.isOn(theme) && (chapter == .home || chapter == .ready) ? 0 : 1)
            switch chapter {
            case .watch: EmptyView()
            case .sync: SetupDevices(state: state, signedIn: cloud.account != nil, here: "tv")
            case .home, .ready: SetupHomePreview(state: state, connected: connected, unit: 1.5, isSeeThrough: LivingColor.isOn(theme)).focusable(false)
                .modifier(LendsLivingColor(url: SetupHomePreview.art))
            case .taste:
                VStack(alignment: .leading, spacing: 0) {
                    // A line of its own: no tile ever scrolls under it.
                    Text(state.loved.count >= 5 ? String(localized: "That's five. Choose one to swap it") : String(localized: "Choose the ones you love"))
                        .font(.system(size: 24)).foregroundStyle(.white.opacity(0.75))
                        .padding(.horizontal, 40).padding(.top, 28).padding(.bottom, 12)
                    ScrollView {
                        SetupWall(state: state, minimum: 170, spacing: 22).padding(.horizontal, 40).padding(.top, 20).padding(.bottom, 40)
                    }
                }
            }
        }
        .id(chapter == .ready ? Chapter.home : chapter)
        .transition(.opacity)
    }

    private var bar: some View {
        HStack(spacing: 18) {
            ForEach(Chapter.allCases, id: \.self) { item in
                VStack(alignment: .leading, spacing: 12) {
                    Capsule().fill(item == chapter ? Color.white : item.rawValue < chapter.rawValue ? Color.white.opacity(0.45) : Color.white.opacity(0.12))
                        .frame(height: 5)
                    HStack(spacing: 10) {
                        Text(verbatim: "0\(item.rawValue)").monospacedDigit().fontWeight(.semibold)
                        Text(item.label)
                    }
                    .font(.system(size: 21))
                    .foregroundStyle(item == chapter ? Color.white : Color.white.opacity(item.rawValue < chapter.rawValue ? 0.55 : 0.3))
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("Step \(chapter.rawValue) of \(Chapter.allCases.count)"))
    }

    private func go(_ target: Chapter) {
        state.card = nil
        state.hovering = false
        focus = nil
        move { chapter = target }
    }

    private func next() {
        if let after = Chapter(rawValue: chapter.rawValue + 1) { go(after) } else { save() }
    }

    private func back() {
        if let before = Chapter(rawValue: chapter.rawValue - 1), before != .watch { go(before) } else { move { step = .question; greeted = false } }
    }

    // MARK: Panels

    @ViewBuilder private var panel: some View {
        VStack(alignment: .leading, spacing: chapter == .home ? 12 : 16) {
            HStack(spacing: 14) {
                Text(verbatim: "0\(chapter.rawValue)").foregroundStyle(.white).fontWeight(.semibold).monospacedDigit()
                Text(chapter.label)
            }
            .font(.system(size: 21, weight: .medium)).tracking(2.5).textCase(.uppercase).foregroundStyle(.white.opacity(0.5))
            switch chapter {
            case .watch: EmptyView()
            case .sync: sync
            case .home: home
            case .taste: taste
            case .ready: ready
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func title(_ first: LocalizedStringKey, _ second: LocalizedStringKey? = nil) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(first).foregroundStyle(.white)
            if let second { Text(second).foregroundStyle(.white.opacity(0.45)) }
        }
        .font(.system(size: 48, weight: .semibold))
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private func lead(_ text: String) -> some View {
        Text(text).font(.system(size: 24)).foregroundStyle(.white.opacity(0.68)).lineSpacing(2)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func fine(_ text: String) -> some View {
        Text(text).font(.system(size: 22)).foregroundStyle(.white.opacity(0.5)).fixedSize(horizontal: false, vertical: true)
    }

    private func actions(_ label: LocalizedStringKey = "Continue", action: (() -> Void)? = nil) -> some View {
        HStack(spacing: 20) {
            Button { action?() ?? next() } label: {
                HStack(spacing: 12) { Text(label); Image(systemName: "arrow.right") }
            }
            .buttonStyle(.studio(.primary, size: .regular))
            .focused($focus, equals: .primary)
            Button("Back", action: back).buttonStyle(.studio(.quiet, size: .regular))
        }
        .padding(.top, chapter == .home ? 2 : 8)
    }

    @ViewBuilder private var sync: some View {
        title("Pause here.", "Finish anywhere.")
        if let account = cloud.account {
            lead(String(localized: "You're in. Watch the screens on the right pick up where you stopped."))
            HStack(spacing: 18) {
                SetupArt(url: account.pictureURL, points: 80) { Circle().fill(.white.opacity(0.1)) }
                    .frame(width: 64, height: 64).clipShape(Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text(account.login).font(.system(size: 27, weight: .medium)).foregroundStyle(.white)
                    Text("Signed in with GitHub").font(.system(size: 21)).foregroundStyle(.white.opacity(0.55))
                }
            }
            actions()
        } else if let code = cloud.code {
            SettingsDeviceCodePanel(service: "GitHub", code: code.user, address: code.address.absoluteString, qr: code.address.absoluteString) { cloud.cancelSignIn() }
            actions("Skip for now")
        } else {
            lead(state.learn ? String(localized: "Sign in and Pier keeps your place, your library and your words on every screen you own.")
                             : String(localized: "Sign in and Pier keeps your place and your library on every screen you own."))
            if let problem = cloud.problem { fine(problem) }
            HStack(spacing: 20) {
                Button { cloud.signIn() } label: {
                    HStack(spacing: 12) {
                        if cloud.isStarting { ProgressView() }
                        Text("Sign in with GitHub")
                    }
                }
                .buttonStyle(.studio(.primary, size: .regular))
                .focused($focus, equals: .primary)
                Button("Skip for now", action: next).buttonStyle(.studio(.secondary, size: .regular))
            }
            fine(String(localized: "You confirm with a code on your phone. Or skip it, and everything stays on this Apple TV."))
        }
    }

    private var connected: [String] {
        var out: [String] = []
        if StremioAccount.shared.isSignedIn { out.append("Stremio") }
        if TraktService.shared.isConnected { out.append("Trakt") }
        if SimklService.shared.isConnected { out.append("Simkl") }
        if AniListService.shared.isConnected { out.append("AniList") }
        if MALService.shared.isConnected { out.append("MyAnimeList") }
        return out
    }

    @ViewBuilder private var home: some View {
        title("Bring what", "you already have.")
        lead(String(localized: "Optional. Connect what you use and your history comes along."))
        VStack(spacing: 10) {
            source("Stremio", String(localized: "Continue Watching, library, add-ons"), on: StremioAccount.shared.isSignedIn) { cover = .stremio }
            source(String(localized: "TMDB key"), String(localized: "Free. Trending rows, cast and trailers."), on: settings[.tmdbKey].nilIfEmpty != nil) { cover = .tmdb }
            source(String(localized: "Debrid"), String(localized: "A paid service that makes torrent streams start at once."), on: DebridAccounts.shared.hasAny) { cover = .debrid }
        }
        if canBeTransparent {
            Button { withAnimation(settings[.reduceMotion] ? nil : .easeInOut(duration: 0.6)) { settings[.livingColor].toggle() } } label: { TransparencyRow(on: settings[.livingColor]) }
                .buttonStyle(SetupFlatButtonStyle())
                .focused($focus, equals: .transparency)
                .accessibilityValue(settings[.livingColor] ? Text("On") : Text("Off"))
        }
        fine(String(localized: "Trakt, Simkl, AniList and MyAnimeList connect in Settings."))
        actions()
    }

    /// Where Settings has it too: a light theme or one with a picture keeps its own background.
    private var canBeTransparent: Bool { Studio.on && !settings[.pureBlack] && !theme.isLight && theme.artID == nil }

    private func source(_ name: String, _ detail: String, on: Bool, open: @escaping () -> Void) -> some View {
        Button(action: open) {
            SourceRow(name: name, detail: detail, on: on)
        }
        .buttonStyle(SetupFlatButtonStyle())
        .focused($focus, equals: .source(name))
    }

    @ViewBuilder private var taste: some View {
        title("A few you", "love.")
        lead(String(localized: "Pick up to five from the wall. Pier uses them for your featured picks."))
        HStack(spacing: 14) {
            ForEach(0..<5, id: \.self) { index in
                let imdb = index < state.loved.count ? state.loved[index] : nil
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(.white.opacity(imdb == nil ? 0.2 : 0), style: StrokeStyle(lineWidth: 2, dash: [6]))
                    .background {
                        if let imdb { SetupWallArt(imdb: imdb, points: 120).clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous)) }
                    }
                    .frame(width: 112, height: 168)
            }
        }
        .animation(.spring(response: 0.4, dampingFraction: 0.7), value: state.loved)
        actions(state.loved.isEmpty ? "Skip this" : "Continue")
    }

    @ViewBuilder private var ready: some View {
        title("You're set.")
        lead(String(localized: "This is your Home. Change anything later in Settings."))
        VStack(alignment: .leading, spacing: 18) {
            summary("captions.bubble", String(localized: "Subtitles in \(PierSetup.name(state.native)), found for you."))
            if state.learn { summary("character.book.closed.fill", String(localized: "Subling on for anything in \(PierSetup.name(language)).")) }
            summary("tv.and.mediabox", cloud.account != nil ? String(localized: "Signed in. Your place follows you.")
                                                           : String(localized: "On this Apple TV only. Sign in any time from Settings."))
            if !connected.isEmpty { summary("house", String(localized: "History from \(connected.formatted(.list(type: .and))).")) }
            if !state.loved.isEmpty { summary("heart", String(localized: "\(state.loved.count) favorites shaping your picks.")) }
        }
        HStack(spacing: 20) {
            Button { save() } label: { HStack(spacing: 12) { Text("Enter Pier"); Image(systemName: "arrow.right") } }
                .buttonStyle(.studio(.primary, size: .regular))
                .focused($focus, equals: .primary)
            Button("Theme") { cover = .theme }.buttonStyle(.studio(.secondary, size: .regular))
            Button("Back", action: back).buttonStyle(.studio(.quiet, size: .regular))
        }
        .padding(.top, 8)
    }

    private func summary(_ symbol: String, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 18) {
            Image(systemName: symbol).font(.system(size: 24)).foregroundStyle(.white).frame(width: 32).accessibilityHidden(true)
            Text(text).font(.system(size: 25)).foregroundStyle(.white.opacity(0.7)).fixedSize(horizontal: false, vertical: true)
        }
    }

    // MARK: Saving

    private func save() {
        let settings = AppSettings.shared
        if state.greetingChanged { settings[.subtitleLanguages] = [state.greeting] }
        switch Welcome.subling(learning: state.learn, language: language, wasOn: learned != nil, learned: learned ?? "", greetingChanged: state.greetingChanged, native: state.native) {
        case .keep: break
        case .off: settings[.sublingAvailable] = false
        case .on(let target, let native):
            settings[.sublingAvailable] = true
            settings[.sublingOn] = true
            settings[.sublingTarget] = target
            settings[.sublingNative] = native
        }
        PierSetup.loved = state.loved
        finish()
    }
}

private struct SourceRow: View {
    let name: String
    let detail: String
    let on: Bool
    @Environment(\.isFocused) private var focused

    var body: some View {
        HStack(spacing: 20) {
            VStack(alignment: .leading, spacing: 3) {
                Text(name).font(.system(size: 27, weight: .medium)).foregroundStyle(.white)
                Text(detail).font(.system(size: 21)).foregroundStyle(.white.opacity(0.5)).fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if on {
                Label("Connected", systemImage: "checkmark").font(.system(size: 21, weight: .medium)).foregroundStyle(SetupInk.known)
            } else {
                Text("Connect").font(.system(size: 21, weight: .medium)).foregroundStyle(.white)
                    .padding(.horizontal, 22).frame(height: 46)
                    .overlay(Capsule().strokeBorder(.white.opacity(0.2), lineWidth: 2))
            }
        }
        .padding(.horizontal, 24).padding(.vertical, 10)
        .background(focused ? Color.white.opacity(0.14) : Color.white.opacity(0.04), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .scaleEffect(focused ? 1.03 : 1)
        .animation(.easeOut(duration: 0.15), value: focused)
    }
}

private struct TransparencyRow: View {
    let on: Bool
    @Environment(\.isFocused) private var focused

    var body: some View {
        HStack(spacing: 20) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Transparency").font(.system(size: 27, weight: .medium)).foregroundStyle(.white)
                Text("The colors of what you watch show through behind the page.").font(.system(size: 21)).foregroundStyle(.white.opacity(0.6)).fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Capsule().fill(on ? Color.white : Color.white.opacity(0.16)).frame(width: 70, height: 40)
                .overlay(alignment: on ? .trailing : .leading) { Circle().fill(on ? Color(white: 0.09) : .white).frame(width: 32, height: 32).padding(4) }
        }
        .padding(.horizontal, 24).padding(.vertical, 10)
        .background(focused ? Color.white.opacity(0.14) : Color.white.opacity(0.04), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .scaleEffect(focused ? 1.03 : 1)
        .animation(.easeOut(duration: 0.15), value: focused)
        .animation(.easeOut(duration: 0.2), value: on)
    }
}
