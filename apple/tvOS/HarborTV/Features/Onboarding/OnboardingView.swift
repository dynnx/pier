import SwiftUI

enum OnboardingStep: Int, CaseIterable {
    case welcome, stremio, tmdb, debrid, theme, done

    /// The steps that ask for something; the welcome and the last page have no number.
    static let numbered: [OnboardingStep] = [.stremio, .tmdb, .debrid, .theme]

    /// "Step 2 of 4".
    var place: String? {
        Self.numbered.firstIndex(of: self).map { "Step \($0 + 1) of \(Self.numbered.count)" }
    }

    var headline: String {
        switch self {
        case .welcome: return "Welcome to Pier"
        case .stremio: return "Bring in your library"
        case .tmdb: return "Connect TMDB"
        case .debrid: return "Add a debrid service"
        case .theme: return "Pick a theme"
        case .done: return "You are set up"
        }
    }

    var summary: String {
        switch self {
        case .welcome: return "Movies, shows, anime, manga and live TV from the add-ons and services you choose. Setup takes a couple of minutes and every step can be skipped."
        case .stremio: return "Sign in with your Stremio account for what you were watching, your watchlist and your add-ons."
        case .tmdb: return "Free, two minutes. Unlocks Trending, In Theaters, Top Rated and a row for every service."
        case .debrid: return "Torrents play without one. With a debrid key they start faster, and other people in a torrent don't see your internet address."
        case .theme: return "You can change it any time in Settings."
        case .done: return "Saved on this Apple TV. Everything here can be changed in Settings."
        }
    }
}

/// What was typed or chosen in setup, kept when a step is left and opened again.
@Observable @MainActor
final class OnboardingDrafts {
    var email = ""
    var password = ""
    var tmdb: String?
    var service: DebridService?
    var debrid: [DebridService: String] = [:]
}

/// First-run setup: welcome, then optional steps, each of which can be skipped. Never blocks.
struct OnboardingView: View {
    let finish: () -> Void

    @Environment(\.theme) private var theme
    @State private var step: OnboardingStep = .welcome
    @State private var drafts = OnboardingDrafts()

    init(finish: @escaping () -> Void) { self.finish = finish }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 18) {
                Image(decorative: "HarborMark").renderingMode(.template).resizable().scaledToFit()
                    .frame(width: 46, height: 46).foregroundStyle(theme.addonGoodInk)
                Text("Pier").font(.harborRowTitle).foregroundStyle(theme.ink)
                Spacer()
                if let place = step.place {
                    HStack(spacing: 24) {
                        Text(place).font(.harborCaption).foregroundStyle(theme.inkMuted).monospacedDigit()
                        HStack(spacing: 10) {
                            ForEach(OnboardingStep.numbered, id: \.self) { item in
                                Capsule().fill(item == step ? theme.addonGoodInk : (item.rawValue < step.rawValue ? theme.inkMuted : theme.raised))
                                    .frame(width: item == step ? 44 : 14, height: 8)
                            }
                        }
                        .accessibilityHidden(true)
                    }
                }
            }
            .frame(height: 46)
            .padding(.bottom, 44)

            Group {
                switch step {
                case .welcome: OnboardingWelcomeStep(next: advance, skipAll: finish)
                case .stremio: OnboardingStremioStep(drafts: drafts, next: advance, skipAll: finish)
                case .tmdb: OnboardingTMDBStep(drafts: drafts, next: advance, skipAll: finish)
                case .debrid: OnboardingDebridStep(drafts: drafts, next: advance, skipAll: finish)
                case .theme: OnboardingThemeStep(next: advance, skipAll: finish)
                case .done: OnboardingDoneStep(finish: finish)
                }
            }
            .id(step)
            .transition(.opacity)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .padding(.horizontal, Metrics.gutter + 20)
        .padding(.vertical, 64)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onExitCommand(perform: step == .welcome ? nil : { back() })
    }

    private func move(to target: OnboardingStep) {
        if AppSettings.shared[.reduceMotion] {
            step = target
        } else {
            withAnimation(Studio.on ? .studio(0.26) : .easeInOut(duration: 0.3)) { step = target }
        }
    }

    private func advance() {
        if let next = OnboardingStep(rawValue: step.rawValue + 1) { move(to: next) } else { finish() }
    }

    private func back() {
        if let previous = OnboardingStep(rawValue: step.rawValue - 1) { move(to: previous) }
    }
}

/// The shared frame of a step: headline and text on the left with the step's controls, an aside on the right. What is
/// taller than the screen scrolls; the buttons stay at the bottom, always in sight.
struct OnboardingStepLayout<Controls: View, Aside: View, Footer: View>: View {
    let step: OnboardingStep
    @ViewBuilder var controls: () -> Controls
    @ViewBuilder var aside: () -> Aside
    @ViewBuilder var footer: () -> Footer
    @Environment(\.theme) private var theme
    /// Room for a focused field's lift and ring inside the scroll view's clip.
    private let lift: CGFloat = 40

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ScrollView(.vertical) {
                HStack(alignment: .top, spacing: 90) {
                    VStack(alignment: .leading, spacing: 18) {
                        Text(step.headline).font(.harborHero).foregroundStyle(theme.ink).minimumScaleFactor(0.6).lineLimit(2)
                            .accessibilityAddTraits(.isHeader)
                        Text(step.summary).font(.harborBody).foregroundStyle(theme.inkMuted).lineSpacing(4)
                            .fixedSize(horizontal: false, vertical: true)
                        controls().padding(.top, 14)
                    }
                    .frame(maxWidth: 860, alignment: .leading)
                    .focusSection()
                    aside()
                        .frame(maxWidth: .infinity, alignment: .topLeading)
                }
                .padding(.horizontal, lift).padding(.bottom, lift)
            }
            .scrollIndicators(.hidden)
            .scrollBounceBehavior(.basedOnSize)
            .padding(.horizontal, -lift)
            footer()
        }
    }
}

enum OnboardingFocus: Hashable { case primary }

/// The buttons under a step, always at the bottom of the screen: the step's own action, "Skip this step" to move on,
/// and "Skip setup" to leave. One footer per step, whatever its button says, so it never loses the remote's focus.
struct OnboardingFooter: View {
    let primaryTitle: String
    let primary: () -> Void
    var skipStep: (() -> Void)? = nil
    var skipAll: (() -> Void)? = nil
    @FocusState private var focus: OnboardingFocus?

    var body: some View {
        HStack(spacing: 20) {
            Button(primaryTitle, action: primary)
                .buttonStyle(HarborButtonStyle(.primary))
                .focused($focus, equals: .primary)
            if let skipStep {
                Button("Skip this step", action: skipStep).buttonStyle(HarborButtonStyle(.secondary))
            }
            if let skipAll {
                Button("Skip setup", action: skipAll).buttonStyle(HarborButtonStyle(.ghost))
            }
        }
        .padding(.top, 24)
        .frame(maxWidth: .infinity, alignment: .leading)
        .focusSection()
        .defaultFocus($focus, .primary)
        .takesSetupFocus($focus)
    }
}

extension View {
    /// The step before this one fades out with focus still on its button, so the new step has to ask for it.
    func takesSetupFocus(_ focus: FocusState<OnboardingFocus?>.Binding) -> some View {
        task {
            try? await Task.sleep(for: .milliseconds(60))
            if !Task.isCancelled { focus.wrappedValue = .primary }
        }
    }
}
