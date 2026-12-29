import SwiftUI

/// First-launch setup: welcome, optional Stremio sign-in, optional TMDB key, then sources.
/// Every step after the first can be skipped. Calls `onFinish` when done; the shell records that.
struct OnboardingView: View {
    private enum Step: Int, CaseIterable {
        case welcome, stremio, tmdb, sources, debrid, look

        /// The welcome page comes before the steps and isn't one of them.
        static let numbered = allCases.filter { $0 != .welcome }
    }

    private let onFinish: () -> Void
    @State private var step: Step = .welcome
    @State private var forward = true
    @State private var showStore = false
    @State private var showAddURL = false
    @State private var showDebrid = false
    @Bindable private var settings = AppSettings.shared
    @ReducedMotion private var reduceMotion
    @ScaledMetric(relativeTo: .largeTitle) private var headline: CGFloat = 34

    private var account: StremioAccount { StremioAccount.shared }
    private var store: AddonStore { AddonStore.shared }

    init(onFinish: @escaping () -> Void) { self.onFinish = onFinish }

    var body: some View {
        VStack(spacing: 0) {
            topBar
            ZStack {
                page
                    .id(step)
                    .transition(transition)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { bottomBar }
        .background(backdrop.ignoresSafeArea())
        .tint(Color.accent)
        .preferredColorScheme(ThemeStore.shared.colorScheme)
        .sheet(isPresented: $showDebrid) {
            NavigationStack {
                DebridSettingsView()
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showDebrid = false } } }
            }
            .tint(Color.accent).harborSheetBackground()
        }
        .sheet(isPresented: $showStore) {
            NavigationStack {
                AddonsView(initialSegment: .discover)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) { Button("Done") { showStore = false } }
                    }
            }
            .tint(Color.accent)
        }
        .sheet(isPresented: $showAddURL) { AddonURLSheet() }
    }

    /// Titles are large already; past this size their words would break in the middle.
    private static let largestTitle = DynamicTypeSize.accessibility1

    private var backdrop: some View {
        ZStack(alignment: .top) {
            Color.canvas
            if !Studio.wins(.settings) {
                RadialGradient(colors: [Color.harborGold.opacity(0.16), .clear], center: .top, startRadius: 0, endRadius: 420)
                    .frame(height: 420)
                    .accessibilityHidden(true)
            }
        }
    }

    private var transition: AnyTransition {
        if reduceMotion { return .opacity }
        return .asymmetric(
            insertion: .move(edge: forward ? .trailing : .leading).combined(with: .opacity),
            removal: .move(edge: forward ? .leading : .trailing).combined(with: .opacity))
    }

    private func go(to target: Step) {
        guard target != step else { return }
        forward = target.rawValue > step.rawValue
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        Haptics.select()
        withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : .harbor(0.45)) { step = target }
    }

    private func advance() {
        if let next = Step(rawValue: step.rawValue + 1) { go(to: next) } else { Haptics.success(); onFinish() }
    }

    // MARK: Chrome

    private var topBar: some View {
        HStack(spacing: 8) {
            if let previous = Step(rawValue: step.rawValue - 1) {
                Button { go(to: previous) } label: {
                    Image(systemName: "chevron.backward")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Color.ink)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("Back")
                .frame(maxWidth: .infinity, alignment: .leading)
                HStack(spacing: 7) {
                    ForEach(Step.numbered, id: \.rawValue) { s in
                        Capsule()
                            .fill(s == step ? Color.accent : Color.raised)
                            .frame(width: s == step ? 22 : 7, height: 7)
                    }
                }
                .fixedSize()
                .animation(reduceMotion ? nil : .harbor(0.35), value: step)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(place)
                Button { Haptics.tap(); onFinish() } label: { Text("Skip setup").frame(minHeight: 44).contentShape(Rectangle()) }
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Color.inkMuted)
                    .lineLimit(1).minimumScaleFactor(0.7)
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
        }
        .transition(.opacity)
        .padding(.horizontal, 12)
        .frame(height: 52)
        // A bar can't grow with the largest sizes without pushing the page away.
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }

    /// "Step 2 of 5"
    private var place: String { "Step \(step.rawValue) of \(Step.numbered.count)" }

    private var stepDone: Bool {
        switch step {
        case .welcome: true
        case .stremio: account.isSignedIn
        case .tmdb: settings.hasTMDB
        case .sources: store.hasAnyStreamAddon
        case .debrid: DebridStore.shared.hasLinked
        case .look: true
        }
    }

    private var primaryTitle: String {
        switch step {
        case .welcome: "Get started"
        case .stremio: account.isSignedIn ? "Continue" : "Continue without an account"
        case .tmdb: settings.hasTMDB ? "Continue" : "Skip for now"
        case .sources: store.hasAnyStreamAddon ? "Continue" : "Skip for now"
        case .debrid: DebridStore.shared.hasLinked ? "Continue" : "Skip for now"
        case .look: store.hasAnyStreamAddon ? "Start watching" : "Finish and browse"
        }
    }

    private var bottomBar: some View {
        Button { advance() } label: { Text(primaryTitle).multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.8) }
            .buttonStyle(AccentButtonStyle(quiet: !stepDone))
            // Always on screen, so it may not take over the page at the largest sizes.
            .dynamicTypeSize(...DynamicTypeSize.accessibility2)
            .padding(.horizontal, 20)
            .padding(.top, 10)
            .padding(.bottom, 10)
            .frame(maxWidth: 520)
            .frame(maxWidth: .infinity)
            .background(Color.canvas.opacity(Studio.wins(.settings) ? 1 : 0.94))
    }

    // MARK: Pages

    @ViewBuilder
    private var page: some View {
        switch step {
        case .welcome: welcome
        case .stremio: stremio
        case .tmdb: tmdb
        case .sources: sources
        case .debrid: debrid
        case .look: look
        }
    }

    private var debrid: some View {
        pageScroll {
            heading("Link a debrid service",
                    "A paid service of your choice that makes torrent streams start at once. Without one, this device plays torrents itself.")
            VStack(alignment: .leading, spacing: 10) {
                if DebridStore.shared.hasLinked {
                    ForEach(DebridStore.shared.linked) { StatusLine(kind: .success, text: "\($0.name) is linked.") }
                } else {
                    StatusLine(kind: .info, text: "Works with \(DebridService.allCases.map(\.name).formatted(.list(type: .or))).")
                }
            }
            .padding(16).frame(maxWidth: .infinity, alignment: .leading).settingsPanel()
            Button { showDebrid = true } label: { Label(DebridStore.shared.hasLinked ? "Change debrid services" : "Link a service", systemImage: "bolt.circle") }
                .buttonStyle(AccentButtonStyle(quiet: DebridStore.shared.hasLinked))
            Text("Keys stay in this device's Keychain and go only to the service they belong to.")
                .font(.footnote).foregroundStyle(Color.inkSubtle).fixedSize(horizontal: false, vertical: true)
        }
    }

    private var look: some View {
        pageScroll {
            heading("Pick a theme", "You can change it later in Settings, under Appearance.")
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 96), spacing: 10, alignment: .top)], alignment: .leading, spacing: 10) {
                ForEach(ThemePreset.offered) { preset in
                    ThemeSwatchCard(title: preset.title, palette: preset.palette, isSelected: ThemeStore.shared.activeID == preset.rawValue) {
                        Haptics.select()
                        withAnimation(.harbor()) { ThemeStore.shared.select(preset) }
                    }
                }
            }
        }
    }

    private func pageScroll<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) { content() }
                .padding(.horizontal, 24)
                .padding(.top, 12)
                .padding(.bottom, 24)
                .frame(maxWidth: 520)
                .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .scrollBounceBehavior(.basedOnSize)
    }

    @ViewBuilder
    private func heading(_ title: String, _ body: String) -> some View {
        if Studio.wins(.settings) {
            VStack(spacing: 10) {
                Text(place).font(.studio(Studio.metaSize, .medium)).foregroundStyle(Color.inkSubtle)
                Text(title).font(.studio(28, .semibold)).foregroundStyle(Color.ink)
                    .dynamicTypeSize(...Self.largestTitle)
                    .accessibilityAddTraits(.isHeader)
                Text(body).font(.studio(Studio.bodySize)).foregroundStyle(Color.inkMuted)
            }
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity)
            .padding(.top, 16).padding(.bottom, 8)
        } else {
            classicHeading(place, title, body)
        }
    }

    private func classicHeading(_ eyebrow: String, _ title: String, _ body: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(eyebrow.uppercased())
                .font(.caption.weight(.semibold)).tracking(1.2).foregroundStyle(Color.harborGold)
            Text(title)
                .font(.display(headline, weight: .medium)).foregroundStyle(Color.ink)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Text(body)
                .font(.body).foregroundStyle(Color.inkMuted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var welcome: some View {
        GeometryReader { geo in
            ScrollView {
                VStack(spacing: 22) {
                    Image("HarborMark")
                        .renderingMode(.template)
                        .resizable()
                        .scaledToFit()
                        .frame(width: Studio.wins(.settings) ? 64 : 96, height: Studio.wins(.settings) ? 64 : 96)
                        .foregroundStyle(Studio.wins(.settings) ? Color.ink : Color.harborGold)
                        .accessibilityHidden(true)
                    VStack(spacing: 12) {
                        Text("Welcome aboard")
                            .font(Studio.wins(.settings) ? .studio(34, .semibold) : .display(headline + 6, weight: .medium)).foregroundStyle(Color.ink)
                            .multilineTextAlignment(.center)
                            .accessibilityAddTraits(.isHeader)
                            .dynamicTypeSize(...Self.largestTitle)
                            .fixedSize(horizontal: false, vertical: true)
                        Text("One place for everything you watch. Pier has no movies or shows of its own: you add the sources, and it keeps your place.")
                            .font(Studio.wins(.settings) ? .studio(Studio.bodySize) : .body).foregroundStyle(Color.inkMuted)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    VStack(alignment: .leading, spacing: Studio.wins(.settings) ? 16 : 12) {
                        point("person.crop.circle", "Bring your Stremio account, or don't")
                        point("film", "Add a free TMDB key for trailers and cast")
                        point("puzzlepiece.extension", "Choose the add-ons you trust")
                        point("bolt", "Link a debrid service")
                        point("paintpalette", "Pick a theme")
                    }
                    .modifier(WelcomePoints())
                    Text("You can skip any step.")
                        .font(.footnote).foregroundStyle(Color.inkSubtle)
                }
                .padding(.horizontal, 28)
                .padding(.vertical, 24)
                .frame(maxWidth: 520)
                .frame(maxWidth: .infinity, minHeight: geo.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
    }

    private func point(_ symbol: String, _ text: String) -> some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).foregroundStyle(Studio.wins(.settings) ? Color.inkMuted : Color.accent).frame(width: 26)
                .accessibilityHidden(true)
            Text(text).font(.subheadline).foregroundStyle(Color.ink)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var stremio: some View {
        pageScroll {
            heading("Bring your Stremio account",
                    "Your add-ons and library come along. Everything works without an account too.")
            if account.isSignedIn {
                VStack(alignment: .leading, spacing: 10) {
                    StatusLine(kind: .success, text: "Signed in as \(account.email ?? "your Stremio account").")
                    if account.isSyncing {
                        HStack(spacing: 8) {
                            ProgressView()
                            Text("Importing your add-ons and library…").font(.footnote).foregroundStyle(Color.inkMuted)
                        }
                    } else if let error = account.lastError {
                        StatusLine(kind: .failure, text: "You're signed in, but your library didn't arrive. \(error) You can sync again in Settings.")
                    } else {
                        Text("\(store.addons.count) add-ons are ready.").font(.footnote).foregroundStyle(Color.inkMuted)
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .settingsPanel()
            } else {
                StremioSignInForm()
                Text("Your password goes to Stremio once, over HTTPS, and is never stored. Pier keeps only the session key, in the Keychain.")
                    .font(.footnote).foregroundStyle(Color.inkSubtle)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var tmdb: some View {
        pageScroll {
            heading("Add a TMDB key",
                    "A free key from TMDB adds trending rows, cast, trailers and recommendations.")
            TMDBKeyEditor(settings: settings)
                .padding(.horizontal, 14).padding(.vertical, 8)
                .settingsPanel()
            VStack(alignment: .leading, spacing: 10) {
                if Studio.wins(.settings) {
                    Text("How to get one").font(.studio(17, .semibold)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                } else {
                    Text("HOW TO GET ONE").font(.caption.weight(.semibold)).tracking(0.6).foregroundStyle(Color.inkSubtle)
                }
                numbered(1, "Create a free account at themoviedb.org.")
                numbered(2, "Open Settings, then API, and request a key for personal use.")
                numbered(3, "Copy the API key and paste it above.")
                Link(destination: URL(string: "https://www.themoviedb.org/settings/api")!) {
                    Label("Open themoviedb.org", systemImage: "arrow.up.right")
                        .font(.subheadline.weight(.semibold))
                        .frame(minHeight: 44)
                }
            }
            Text("The key stays on this device and is sent only to TMDB. You can add or change it later in Settings.")
                .font(.footnote).foregroundStyle(Color.inkSubtle)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func numbered(_ n: Int, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text("\(n)").font(Studio.wins(.settings) ? .studio(Studio.metaSize, .medium) : .footnote.weight(.bold)).foregroundStyle(Studio.wins(.settings) ? Color.inkSubtle : Color.accent).frame(width: 16)
            Text(text).font(.subheadline).foregroundStyle(Color.inkMuted)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }

    private var sources: some View {
        pageScroll {
            heading("Add your sources",
                    "Add-ons from other people bring the streams and subtitles. Add the ones you trust and are allowed to use.")

            VStack(alignment: .leading, spacing: 8) {
                StatusLine(kind: .success,
                           text: "\(store.addons.count) \(store.addons.count == 1 ? "add-on" : "add-ons") installed, including Pier's built-in catalog.")
                StatusLine(kind: store.hasAnyStreamAddon ? .success : .info,
                           text: store.hasAnyStreamAddon ? "You have a stream add-on, so titles can play."
                               : "No stream add-on yet. You can browse and track, but nothing will play until you add one.")
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .settingsPanel()

            VStack(spacing: 10) {
                Button { showStore = true } label: {
                    Label("Browse the add-on store", systemImage: "square.grid.2x2")
                }
                .buttonStyle(AccentButtonStyle(quiet: Studio.wins(.settings) && store.hasAnyStreamAddon))
                Button { showAddURL = true } label: {
                    Label("Paste an add-on URL", systemImage: "link")
                }
                .buttonStyle(AccentButtonStyle(quiet: true))
            }

            if Studio.wins(.settings) { StudioAddonNote() } else { ThirdPartyNotice() }
            Text("You can change these later in Settings, under Add-ons.")
                .font(.footnote).foregroundStyle(Color.inkSubtle)
        }
    }
}

/// The welcome page's four points: on a flat card in Studio, straight on the page in the classic look.
private struct WelcomePoints: ViewModifier {
    func body(content: Content) -> some View {
        if Studio.wins(.settings) {
            content.padding(18).frame(maxWidth: .infinity, alignment: .leading).studioGroup()
        } else {
            content.padding(.top, 4)
        }
    }
}
