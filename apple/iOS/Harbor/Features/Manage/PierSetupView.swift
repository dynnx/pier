import SwiftUI

/// The pictures in setup load like the rest of Pier's artwork.
struct SetupArt<Placeholder: View>: View {
    let url: URL?
    var points: CGFloat = 400
    @ViewBuilder var placeholder: () -> Placeholder

    var body: some View {
        RemoteImage(url: url, maxPoints: points, placeholder: placeholder)
    }
}

/// First-launch setup in the Studio look: the welcome page (the language, then how to watch), then four chapters over a
/// live picture: signing in, bringing what you have, a few titles you love, and a summary. "Pier classic" keeps `OnboardingView`.
struct PierSetupView: View {
    private enum Chapter: Int, CaseIterable {
        case sync = 1, home, taste, ready
        var label: LocalizedStringKey {
            switch self {
            case .sync: "Everywhere"
            case .home: "Your Home"
            case .taste: "Taste"
            case .ready: "Ready"
            }
        }
    }

    private enum Sheet: String, Identifiable {
        case github, stremio, trackers, addons, tmdb, debrid
        var id: String { rawValue }
    }

    private let onFinish: () -> Void
    @State private var state = PierSetupState()
    @State private var greeted = false
    /// The welcome page is at "How do you want to watch?".
    @State private var asking = false
    /// Whoever uses Subling already starts at the language they learn, so going on keeps it.
    @State private var learning = AppSettings.shared.sublingEnabled
    /// The language to learn was picked here, not offered.
    @State private var hasChosen = false
    /// Chosen once when setup opens, and kept when someone comes back here.
    private let time: WelcomeTime
    /// What Subling is set to, which may be a language setup does not offer.
    private let learned: String
    @State private var chapter: Chapter = .sync
    @State private var seen: Chapter = .sync
    @State private var sheet: Sheet?
    @Bindable private var settings = AppSettings.shared
    @ReducedMotion private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    private var isLarge: Bool { typeSize.isAccessibilitySize }

    init(onFinish: @escaping () -> Void) {
        self.onFinish = onFinish
        var time = WelcomeTime(Date())
        #if DEBUG
        // `-debugWelcome night` or `day`, for screenshots.
        if let wanted = UserDefaults.standard.string(forKey: "debugWelcome") { time = wanted == "night" ? .night : .day }
        #endif
        self.time = time
        learned = SublingPairs.shared.target
        let state = PierSetupState()
        state.greeting = Welcome.start(saved: nil, device: Locale.preferredLanguages)
        state.keep(learning: AppSettings.shared.sublingEnabled)
        // An app closed halfway starts again in the language that was picked; what it was before still counts as "before".
        state.greeting = Welcome.start(saved: Self.pickedLanguage, device: [state.greeting])
        state.film = Welcome.guess(ui: state.greeting, learned: learned)
        _state = State(initialValue: state)
        #if DEBUG
        // `-debugSetupStep 1` to 4: a chapter straight away, for screenshots.
        if let step = Chapter(rawValue: UserDefaults.standard.integer(forKey: "debugSetupStep")) {
            _greeted = State(initialValue: true); _chapter = State(initialValue: step)
        }
        #endif
    }

    private var cloud: CloudSync { .shared }
    private var store: AddonStore { AddonStore.shared }

    var body: some View {
        ZStack {
            ThemeGround()
            if greeted {
                chapters.transition(.opacity)
            } else {
                WelcomePage(time: time, code: Binding { state.greeting } set: { pick($0) }, asking: $asking, learning: $learning,
                            target: Binding { state.film } set: { state.film = $0; hasChosen = true }, learned: learned.isEmpty ? nil : learned,
                            onNext: { state.learn = learning; withAnimation(.easeInOut(duration: 0.7)) { greeted = true } },
                            onSkip: { Welcome.skip(state, learned: learned); leave() })
                    .transition(.opacity)
            }
        }
        .preferredColorScheme(.dark)
        .tint(Color.ink)
        .sheet(item: $sheet) { sheet in
            NavigationStack { sheetContent(sheet).toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { self.sheet = nil } } } }
                .tint(Color.accent)
                .harborSheetBackground()
        }
    }

    @ViewBuilder
    private func sheetContent(_ sheet: Sheet) -> some View {
        switch sheet {
        case .github: HarborAccountView()
        case .stremio: AccountView().navigationTitle("Stremio").navigationBarTitleDisplayMode(.inline)
        case .trackers: TrackersSettingsView()
        case .addons: AddonsView(initialSegment: .discover).navigationBarTitleDisplayMode(.inline)
        case .debrid: DebridSettingsView()
        case .tmdb:
            Form { Section { TMDBKeyEditor(settings: settings) } footer: { Text("A free key from TMDB adds trending rows, cast, trailers and recommendations. It stays on this device.") } }
                .scrollContentBackground(.hidden)
                .navigationTitle("TMDB key").navigationBarTitleDisplayMode(.inline)
        }
    }

    // MARK: Layout

    private var chapters: some View {
        VStack(spacing: 0) {
            HStack(spacing: 4) {
                Image("HarborMark").renderingMode(.template).resizable().scaledToFit().frame(width: 24, height: 24)
                Text(verbatim: "Pier").font(.system(size: 26, weight: .medium, design: ThemeStore.shared.serif ? .serif : .default))
                Spacer()
                Button { Haptics.tap(); leave() } label: { Text("Skip setup").frame(minHeight: 44).contentShape(Rectangle()) }
                    .font(.studio(13, .medium)).foregroundStyle(Color.inkSubtle)
            }
            .foregroundStyle(Color.ink)
            .padding(.horizontal, 20)
            .frame(height: 52)
            GeometryReader { page in
                ScrollViewReader { scroller in
                ScrollView {
                    VStack(alignment: .leading, spacing: 22) {
                        // The largest text comes first, so the headline is read without scrolling; the picture follows it.
                        if !isLarge { framedStage(page.size.height) }
                        panel
                            .id(chapter)
                            .transition(.asymmetric(insertion: .opacity.combined(with: .offset(y: 10)), removal: .opacity))
                            .padding(.horizontal, 24)
                        if isLarge { framedStage(page.size.height) }
                    }
                    .id("top")
                    .padding(.bottom, 20)
                    .frame(maxWidth: 620)
                    .frame(maxWidth: .infinity)
                }
                .scrollBounceBehavior(.basedOnSize)
                .onChange(of: chapter) { withAnimation(.harbor(0.45)) { scroller.scrollTo("top", anchor: .top) } }
                }
            }
            footer
            bar
        }
    }

    private func framedStage(_ page: CGFloat) -> some View {
        stage
            .frame(height: max(250, min(page * 0.46, 420)))
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Color.white.opacity(0.06), lineWidth: 1))
            .padding(.horizontal, 14)
    }

    @ViewBuilder private var stage: some View {
        ZStack {
            Color.elevated
            switch chapter {
            case .sync: SetupDevices(state: state, signedIn: cloud.account != nil, here: "phone")
            case .home, .ready: SetupHomePreview(state: state, connected: connected, unit: 0.8)
            case .taste:
                ScrollView { SetupWall(state: state, minimum: 92, spacing: 10).padding(14).padding(.top, 34) }
                    .overlay(alignment: .topLeading) {
                        caption(state.loved.count >= 5 ? String(localized: "That's five. Tap one to swap it") : String(localized: "Tap the ones you love"))
                    }
            }
        }
        .id(chapter == .ready ? Chapter.home : chapter)
        .transition(.opacity)
    }

    private func caption(_ text: String) -> some View {
        Text(text).font(.studio(12)).foregroundStyle(Color.inkMuted)
            .padding(.horizontal, 12).padding(.vertical, 4).frame(minHeight: 28)
            .background(.black.opacity(0.6), in: Capsule())
            .padding(14)
    }

    private var bar: some View {
        HStack(spacing: 8) {
            ForEach(Chapter.allCases, id: \.self) { item in
                Button { go(item) } label: {
                    VStack(alignment: .leading, spacing: 8) {
                        Capsule().fill(item == chapter ? Color.ink : item.rawValue <= seen.rawValue ? Color.ink.opacity(0.45) : Color.white.opacity(0.1))
                            .frame(height: 3)
                        Text(verbatim: "0\(item.rawValue)").font(.studio(12).monospacedDigit())
                            .foregroundStyle(item == chapter ? Color.ink : item.rawValue <= seen.rawValue ? Color.inkSubtle : Color.white.opacity(0.3))
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    // The room above and below takes the finger too.
                    .padding(.top, 12).padding(.bottom, 8)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(item.rawValue > seen.rawValue || item == chapter)
                .accessibilityAddTraits(item == chapter ? .isSelected : [])
                .accessibilityLabel(Text(item.label))
            }
        }
        .padding(.horizontal, 24)
        .harborBarBackground()
    }

    private func go(_ target: Chapter) {
        Haptics.select()
        state.card = nil
        withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : .harbor(0.45)) {
            chapter = target
            if target.rawValue > seen.rawValue { seen = target }
        }
    }

    private func next() {
        if let after = Chapter(rawValue: chapter.rawValue + 1) { go(after) } else { finish() }
    }

    private func back() {
        if let before = Chapter(rawValue: chapter.rawValue - 1) { go(before) } else {
            withAnimation(.easeInOut(duration: 0.5)) { greeted = false }
        }
    }

    // MARK: Panels

    @ViewBuilder private var panel: some View {
        VStack(alignment: .leading, spacing: 22) {
            HStack(spacing: 10) {
                Text(verbatim: "0\(chapter.rawValue)").foregroundStyle(Color.ink).fontWeight(.semibold).monospacedDigit()
                Text(chapter.label)
            }
            .font(.studio(12, .medium)).tracking(1.6).textCase(.uppercase).foregroundStyle(Color.inkSubtle)
            switch chapter {
            case .sync: sync
            case .home: home
            case .taste: taste
            case .ready: ready
            }
        }
    }

    private func title(_ first: LocalizedStringKey, _ second: LocalizedStringKey? = nil) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(first).foregroundStyle(Color.ink)
            if let second { Text(second).foregroundStyle(Color.inkSubtle) }
        }
        // Already large: any bigger and it fills a small phone on its own.
        .font(isLarge ? .system(size: 42, weight: .semibold) : .studio(34, .semibold))
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, -10)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private func lead(_ text: String) -> some View {
        Text(text).font(.studio(Studio.bodySize)).foregroundStyle(Color.inkMuted).lineSpacing(3)
            .fixedSize(horizontal: false, vertical: true).padding(.top, -8)
    }

    private func fine(_ text: String) -> some View {
        Text(text).font(.studio(12.5)).foregroundStyle(Color.inkSubtle).fixedSize(horizontal: false, vertical: true)
    }

    /// Always on the screen, so nobody has to find out that the page scrolls to go on.
    private var footer: some View {
        Group {
            switch chapter {
            case .home: actions()
            case .sync: if cloud.account == nil { actions("Skip for now") } else { actions() }
            case .taste: actions(state.loved.isEmpty ? "Skip this" : "Continue")
            case .ready: actions("Enter Pier", action: finish)
            }
        }
        .padding(.horizontal, 24).padding(.top, 10)
        .frame(maxWidth: 620, alignment: .leading)
        .frame(maxWidth: .infinity)
        .harborBarBackground()
        .overlay(alignment: .top) { GroundPatch().mask { LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom) }.frame(height: 24).offset(y: -24).allowsHitTesting(false) }
    }

    private func actions(_ label: LocalizedStringKey = "Continue", action: (() -> Void)? = nil) -> some View {
        // Side by side, or one under the other when large text needs the width.
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 6) { actionButtons(label, action: action) }
            VStack(alignment: .leading, spacing: 4) { actionButtons(label, action: action) }
        }
    }

    @ViewBuilder private func actionButtons(_ label: LocalizedStringKey, action: (() -> Void)?) -> some View {
        Button { action?() ?? next() } label: {
            HStack(spacing: 8) { Text(label).lineLimit(1).minimumScaleFactor(0.7); Image(systemName: "arrow.right").font(.system(size: 13, weight: .bold)) }
                .font(.studio(15, .semibold))
                .foregroundStyle(Color.canvas)
                .padding(.horizontal, 26).frame(minHeight: 48)
                .background(Color.ink, in: Capsule())
        }
        .buttonStyle(.pressScale)
        Button(action: back) { Text("Back").padding(.horizontal, 16).frame(minHeight: 48).contentShape(Rectangle()) }
            .font(.studio(14, .medium)).foregroundStyle(Color.inkMuted)
    }

    @ViewBuilder private var sync: some View {
        title("Pause here.", "Finish anywhere.")
        if let account = cloud.account {
            lead(String(localized: "You're in. Watch the other screens pick up where you stopped."))
            HStack(spacing: 12) {
                RemoteImage(url: account.pictureURL, maxPoints: 80) { Circle().fill(Color.raised) }
                    .frame(width: 40, height: 40).clipShape(Circle())
                VStack(alignment: .leading, spacing: 1) {
                    Text(account.login).font(.studio(15, .medium)).foregroundStyle(Color.ink)
                    HStack(spacing: 6) { Circle().fill(SetupInk.known).frame(width: 6, height: 6); Text("Signed in with GitHub") }
                        .font(.studio(12.5)).foregroundStyle(Color.inkMuted)
                }
                Spacer()
                Button { sheet = .github } label: { Text("Switch").frame(minWidth: 44, minHeight: 44, alignment: .trailing).contentShape(Rectangle()) }
                    .font(.studio(13)).foregroundStyle(Color.inkSubtle)
                    .padding(.vertical, -2)   // no taller than the picture beside it
            }
        } else {
            // Shorter with the largest text, so the button below is whole on a small phone.
            lead(isLarge ? String(localized: "Your place on every screen.")
                 : state.learn ? String(localized: "Sign in and Pier keeps your place, your library and your words on every screen you own.")
                             : String(localized: "Sign in and Pier keeps your place and your library on every screen you own."))
            Button { sheet = .github } label: {
                let words = Group {
                    if cloud.code != nil || cloud.isStarting { ProgressView().tint(Color.canvas); Text("Waiting for GitHub…") } else {
                        Text("Sign in with")
                        Label("GitHub", systemImage: "person.badge.key.fill").fontWeight(.bold)
                    }
                }
                // Large text puts them above each other instead of breaking a word.
                ViewThatFits(in: .horizontal) { HStack(alignment: cloud.code != nil || cloud.isStarting ? .center : .firstTextBaseline, spacing: 10) { words }; VStack(spacing: 2) { words } }
                .font(.studio(15, .medium)).foregroundStyle(Color.canvas)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 20).padding(.vertical, 8)
                .frame(maxWidth: .infinity, minHeight: 52)
                .background(Color.ink, in: Capsule())
            }
            .buttonStyle(.pressScale)
            fine(String(localized: "Or skip it, and everything stays on this device."))
        }
    }

    private var connected: [String] {
        var out: [String] = []
        if StremioAccount.shared.isSignedIn { out.append("Stremio") }
        if TraktStore.shared.isConnected { out.append("Trakt") }
        if SimklStore.shared.isConnected { out.append("Simkl") }
        if AniListStore.shared.isConnected { out.append("AniList") }
        if MALStore.shared.isConnected { out.append("MyAnimeList") }
        return out
    }

    @ViewBuilder private var home: some View {
        title("Bring what", "you already have.")
        lead(String(localized: "Optional. Connect what you use and your history comes along."))
        VStack(spacing: 0) {
            sourceRow("Stremio", String(localized: "Continue Watching, library, add-ons"), "play.rectangle.fill", on: StremioAccount.shared.isSignedIn) { sheet = .stremio }
            sourceRow("Trakt", String(localized: "History, ratings, lists"), "checkmark.seal.fill", on: TraktStore.shared.isConnected) { sheet = .trackers }
            sourceRow("Simkl", String(localized: "Shows, movies and anime"), "list.bullet.rectangle.fill", on: SimklStore.shared.isConnected) { sheet = .trackers }
            sourceRow("AniList", String(localized: "Anime and manga"), "sparkles.tv.fill", on: AniListStore.shared.isConnected) { sheet = .trackers }
            sourceRow("MyAnimeList", String(localized: "Anime and manga"), "books.vertical.fill", on: MALStore.shared.isConnected) { sheet = .trackers }
        }
        VStack(alignment: .leading, spacing: 0) {
            Text("Where streams come from").font(.studio(11.5, .semibold)).tracking(1.1).textCase(.uppercase).foregroundStyle(Color.inkSubtle)
                .padding(.bottom, 4)
            sourceRow(String(localized: "Add-ons"), store.hasAnyStreamAddon ? String(localized: "You have a stream add-on, so titles can play.")
                                                    : String(localized: "Add the ones you trust and are allowed to use."),
                      "puzzlepiece.extension.fill", on: store.hasAnyStreamAddon, done: String(localized: "Added"), ask: String(localized: "Browse")) { sheet = .addons }
            sourceRow(String(localized: "TMDB key"), String(localized: "Free. Trending rows, cast and trailers."), "film.stack.fill",
                      on: settings.hasTMDB, done: String(localized: "Added"), ask: String(localized: "Add")) { sheet = .tmdb }
            sourceRow(String(localized: "Debrid"), String(localized: "A paid service that makes torrent streams start at once."), "bolt.fill",
                      on: DebridStore.shared.hasLinked, done: String(localized: "Linked"), ask: String(localized: "Link")) { sheet = .debrid }
        }
    }

    private func sourceRow(_ name: String, _ detail: String, _ symbol: String, on: Bool, done: String? = nil, ask: String? = nil, open: @escaping () -> Void) -> some View {
        // The largest text puts the button under the words, so that neither is broken.
        let layout = isLarge ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
        return layout {
            HStack(spacing: 12) {
                Image(systemName: symbol).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.inkMuted)
                    .frame(width: 30, height: 30).background(Color.raised, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 0) {
                    Text(name).font(.studio(14, .medium)).foregroundStyle(Color.ink)
                    Text(detail).font(.studio(12)).foregroundStyle(Color.inkSubtle).fixedSize(horizontal: false, vertical: true)
                }
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            Button(action: open) {
                Group {
                    if on {
                        Label(done ?? String(localized: "Connected"), systemImage: "checkmark").foregroundStyle(Color.inkMuted)
                            .padding(.horizontal, 6)
                    } else {
                        Text(ask ?? String(localized: "Connect")).padding(.horizontal, 14)
                            .overlay(Capsule().strokeBorder(Color.white.opacity(0.1), lineWidth: 1))
                    }
                }
                .lineLimit(1).fixedSize()
                .padding(.vertical, 6).frame(minHeight: 44).contentShape(Rectangle())
            }
            .padding(.leading, isLarge ? 42 : 0)
            .font(.studio(12.5, .medium)).foregroundStyle(Color.ink)
            .buttonStyle(.plain)
            .accessibilityLabel(Text(on ? "\(name), \(done ?? String(localized: "Connected"))" : "\(ask ?? String(localized: "Connect")) \(name)"))
        }
        // 8 to the words, of which the button takes 6.
        .padding(.vertical, 2)
        .overlay(alignment: .top) { Rectangle().fill(Color.white.opacity(0.06)).frame(height: 1) }
    }

    @ViewBuilder private var taste: some View {
        title("A few you", "love.")
        lead(String(localized: "Pick up to five from the wall. Pier uses them for your featured picks."))
        HStack(spacing: 8) {
            ForEach(0..<5, id: \.self) { index in
                let imdb = index < state.loved.count ? state.loved[index] : nil
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .strokeBorder(Color.white.opacity(imdb == nil ? 0.18 : 0), style: StrokeStyle(lineWidth: 1, dash: [4]))
                    .background { if let imdb { SetupArt(url: PierSetup.poster(imdb), points: 90) { Color.raised }.clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous)) } }
                    .aspectRatio(2 / 3, contentMode: .fit).frame(maxWidth: 56)
            }
        }
        .animation(.spring(response: 0.4, dampingFraction: 0.7), value: state.loved)
    }

    @ViewBuilder private var ready: some View {
        title("You're set.")
        lead(String(localized: "This is your Home. Change anything later in Settings."))
        VStack(alignment: .leading, spacing: 12) {
            summary("captions.bubble", String(localized: "Subtitles in \(PierSetup.name(state.greeting)), found for you."))
            if state.learn { summary("character.book.closed.fill", String(localized: "Subling on for anything in \(PierSetup.name(state.film)).")) }
            summary("laptopcomputer.and.iphone", cloud.account != nil ? String(localized: "Signed in. Your place follows you.")
                                                                      : String(localized: "On this device only. Sign in any time from Settings."))
            if !connected.isEmpty { summary("house", String(localized: "History from \(connected.formatted(.list(type: .and))).")) }
            if !state.loved.isEmpty { summary("heart", String(localized: "\(state.loved.count) favorites shaping your picks.")) }
        }
        VStack(alignment: .leading, spacing: 10) {
            Text("Theme").font(.studio(11.5, .semibold)).tracking(1.1).textCase(.uppercase).foregroundStyle(Color.inkSubtle)
            ScrollView(.horizontal) {
                HStack(alignment: .top, spacing: 10) {
                    ForEach(ThemePreset.offered) { preset in
                        ThemeSwatchCard(title: preset.title, palette: preset.palette, isSelected: ThemeStore.shared.activeID == preset.rawValue) {
                            Haptics.select()
                            withAnimation(.harbor()) { ThemeStore.shared.select(preset) }
                        }
                        .frame(width: isLarge ? 170 : 96)
                    }
                }
            }
            .scrollIndicators(.hidden)
        }
    }

    private func summary(_ symbol: String, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(Color.ink).frame(width: 18).accessibilityHidden(true)
            Text(text).font(.studio(14)).foregroundStyle(Color.inkMuted).fixedSize(horizontal: false, vertical: true)
        }
    }

    // MARK: Saving

    /// The language picked on the welcome page, kept until setup is over.
    private static let languageKey = "pierWelcomeLanguage"
    private static var pickedLanguage: String? { UserDefaults.standard.string(forKey: languageKey) }

    private func pick(_ language: String) {
        state.greeting = language
        UserDefaults.standard.set(language, forKey: Self.languageKey)
        state.film = Welcome.toLearn(after: state.film, ui: language, hasChosen: hasChosen, learned: learned)
    }

    /// What the welcome page asked. Whoever changed nothing keeps all they had.
    private func saveAnswers() {
        if state.greetingChanged { settings.subtitleLanguage = state.greeting }
        switch Welcome.subling(state, learned: learned) {
        case .keep: break
        case .off:
            settings.sublingEnabled = false
            SublingRuntime.shutdownIfIdle()
        case let .on(target, native):
            settings.sublingEnabled = true
            SublingLanguagesChoice.save(target: target, native: native)
        }
        UserDefaults.standard.removeObject(forKey: Self.languageKey)
    }

    /// "Skip setup": the answers given so far count.
    private func leave() {
        saveAnswers()
        onFinish()
    }

    private func finish() {
        saveAnswers()
        PierSetup.loved = state.loved
        Haptics.success()
        onFinish()
    }
}

extension Welcome {
    /// The language to learn once the page speaks `ui`: what was picked stays unless it is that one, and what was only offered is worked out again.
    static func toLearn(after now: String, ui: String, hasChosen: Bool, learned: String) -> String {
        hasChosen && now != ui ? now : guess(ui: ui, learned: learned)
    }
    /// "Skip setup" on the first page: nothing was asked about Subling, so it stays as it was, the language too.
    @MainActor static func skip(_ state: PierSetupState, learned: String) {
        state.learn = state.learnBefore
        if state.learnBefore, !learned.isEmpty { state.film = learned }
    }
    /// The viewer's own language is the page's, also where setup has no lines in it.
    @MainActor static func subling(_ state: PierSetupState, learned: String) -> Subling {
        subling(learning: state.learn, language: state.film, wasOn: state.learnBefore, learned: learned, greetingChanged: state.greetingChanged, native: state.greeting)
    }
}

/// Writes the language being learned and the viewer's own into Subling's settings, where its pages and overlay read them.
enum SublingLanguagesChoice {
    /// The pair in use goes into the saved pairs too (Busuu style), unless `presets` says what they are.
    @MainActor static func save(target: String, native: String, presets: [SublingPairs.Pair]? = nil) {
        let running = SublingRuntime.isRunning
        let store = running ? SublingRuntime.shared.store : StorageStore()
        var settings = store.value("sync", "settings")?.objectValue ?? [:]
        settings["targetLang"] = .string(target)
        settings["nativeLang"] = .string(native)
        let pair = SublingPairs.Pair(target: target, native: native)
        var list = presets ?? SublingPairs.pairs(in: settings)
        if presets == nil, !list.contains(pair) { list.append(pair) }
        settings["langPresets"] = .array(list.map { .object(["target": .string($0.target), "native": .string($0.native)]) })
        guard let data = try? JSONValue.object(settings).data(), let text = String(data: data, encoding: .utf8) else { return }
        if running {
            SublingRuntime.shared.setStorage("sync", ["settings": text])
        } else {
            _ = store.set("sync", items: ["settings": text])
            store.save()
        }
        SublingPairs.shared.refresh()
    }
}

/// Subling's languages as Pier sees them, kept up to date so the sync line notices a change made in
/// Subling's own pages: the pair in use and the saved pairs (`langPresets`), the same in every Pier app.
@Observable
@MainActor
final class SublingPairs {
    static let shared = SublingPairs()

    struct Pair: Hashable { var target: String; var native: String }

    /// Empty until a language was chosen in Subling.
    private(set) var target = ""
    private(set) var native = ""
    private(set) var presets: [Pair] = []
    @ObservationIgnored private weak var watched: StorageStore?

    private init() { refresh() }

    static func pairs(in settings: [String: JSONValue]) -> [Pair] {
        var list: [Pair] = []
        for item in (settings["langPresets"]?.arrayValue ?? []).prefix(50) {
            guard let o = item.objectValue, let t = o["target"]?.stringValue, let n = o["native"]?.stringValue,
                  isCode(t), isCode(n) else { continue }
            let pair = Pair(target: t, native: n)
            if !list.contains(pair) { list.append(pair) }
        }
        return list
    }

    static func isCode(_ c: String) -> Bool { (2...12).contains(c.count) && c.allSatisfy { $0.isASCII && ($0.isLetter || $0 == "-") } }

    /// Reads Subling's settings again, and follows its storage while its runtime is up.
    func refresh() {
        let running = SublingRuntime.isRunning
        let store = running ? SublingRuntime.shared.store : StorageStore()
        if running, watched !== store {
            watched = store
            store.observers.append { area, keys in
                guard area == "sync", keys.contains("settings") else { return }
                MainActor.assumeIsolated { SublingPairs.shared.refresh() }
            }
        }
        let settings = store.value("sync", "settings")?.objectValue ?? [:]
        let t = settings["targetLang"]?.stringValue ?? "", n = settings["nativeLang"]?.stringValue ?? ""
        let list = Self.pairs(in: settings)
        if target != t { target = t }
        if native != n { native = n }
        if presets != list { presets = list }
    }
}
