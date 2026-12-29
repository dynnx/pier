import SwiftUI

struct OnboardingWelcomeStep: View {
    let next: () -> Void
    let skipAll: () -> Void
    @Environment(\.theme) private var theme

    private static let points: [(String, String)] = [
        ("person.crop.circle", "Sign in to Stremio for your add-ons and library"),
        ("film.stack", "Add a free TMDB key for more rows and pictures"),
        ("bolt.horizontal.circle", "Add a debrid key for faster torrents"),
        ("paintpalette", "Pick a theme"),
    ]

    var body: some View {
        OnboardingStepLayout(step: .welcome) {
            VStack(alignment: .leading, spacing: 14) {
                ForEach(Self.points, id: \.1) { symbol, text in
                    HStack(spacing: 16) {
                        Image(systemName: symbol).font(.system(size: 26)).foregroundStyle(theme.addonSymbolInk).frame(width: 40)
                        Text(text).font(.harborLabel).foregroundStyle(theme.ink)
                    }
                }
            }
        } aside: {
            Image(decorative: "HarborMark").renderingMode(.template).resizable().scaledToFit()
                .foregroundStyle(Studio.on ? theme.ink : theme.accent.opacity(0.9))
                .frame(maxWidth: Studio.on ? 260 : 420, maxHeight: Studio.on ? 260 : 420)
                .frame(maxWidth: .infinity, minHeight: 420)
        } footer: {
            OnboardingFooter(primaryTitle: "Get started", primary: next, skipAll: skipAll)
        }
    }
}

struct OnboardingStremioStep: View {
    let drafts: OnboardingDrafts
    let next: () -> Void
    let skipAll: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        let account = StremioAccount.shared
        OnboardingStepLayout(step: .stremio) {
            if let email = account.email {
                SettingsOutcomeLine(outcome: .ok("Signed in as \(email). Your add-ons and library are syncing."))
            } else {
                SettingsStremioSignInForm(email: Bindable(drafts).email, password: Bindable(drafts).password, buttonKind: .secondary)
                    .frame(maxWidth: 640, alignment: .leading)
            }
        } aside: {
            VStack(alignment: .leading, spacing: 26) {
                SettingsStremioBenefits()
                SettingsNote("No account? Pier works without one. You can sign in later from Settings.")
            }
            .padding(34)
            .background(theme.addonPanelFill, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        } footer: {
            OnboardingFooter(primaryTitle: account.isSignedIn ? "Continue" : "Continue without signing in", primary: next, skipAll: skipAll)
        }
    }
}

struct OnboardingTMDBStep: View {
    let drafts: OnboardingDrafts
    let next: () -> Void
    let skipAll: () -> Void
    @Environment(\.theme) private var theme
    @State private var draft = ""
    @State private var outcome: SettingsCheckOutcome?
    @State private var checking = false

    private var saved: Bool { AppSettings.shared[.tmdbKey].nilIfEmpty != nil }
    private var trimmed: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        let spec = SettingsKeyCatalog.tmdb
        let done = saved && outcome?.isOK != false && trimmed == AppSettings.shared[.tmdbKey]
        OnboardingStepLayout(step: .tmdb) {
            SettingsField(label: "TMDB API key", placeholder: spec.placeholder, text: $draft)
                .frame(maxWidth: 640, alignment: .leading)
            if let outcome { SettingsOutcomeLine(outcome: outcome) }
        } aside: {
            HStack(alignment: .top, spacing: 34) {
                QRCodeView(string: spec.link ?? "", size: 220)
                VStack(alignment: .leading, spacing: 16) {
                    Text("themoviedb.org/settings/api").font(.harborLabel).foregroundStyle(theme.ink)
                    ForEach(Array(spec.steps.enumerated()), id: \.offset) { index, step in
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            Text("\(index + 1)").font(.harborCaption).foregroundStyle(theme.addonGoodInk)
                            Text(step).font(.harborCaption).foregroundStyle(theme.inkMuted).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    SettingsNote("Without a key Pier still works, using Cinemeta's catalogs.")
                }
            }
            .padding(30)
            .background(theme.addonPanelFill, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        } footer: {
            OnboardingKeyFooter(typed: !trimmed.isEmpty, done: done, checking: checking, save: save, next: next, skipAll: skipAll)
        }
        .onAppear { draft = drafts.tmdb ?? AppSettings.shared[.tmdbKey] }
        .onChange(of: draft) { _, now in drafts.tmdb = now }
    }

    private func save() {
        let key = trimmed
        SettingsKeyCatalog.tmdb.save(key)
        checking = true
        outcome = nil
        Task {
            outcome = await SettingsKeyChecks.tmdb(key)
            checking = false
        }
    }
}

/// The buttons of a step that takes a key: save it when one is typed, otherwise simply go on.
struct OnboardingKeyFooter: View {
    let typed: Bool
    let done: Bool
    let checking: Bool
    let save: () -> Void
    let next: () -> Void
    let skipAll: () -> Void

    var body: some View {
        let saves = typed && !done
        OnboardingFooter(primaryTitle: checking ? "Checking…" : saves ? "Save and test" : done ? "Continue" : "Continue without a key",
                         primary: { if !checking { saves ? save() : next() } },
                         skipStep: saves || checking ? next : nil, skipAll: skipAll)
    }
}

struct OnboardingDebridStep: View {
    let drafts: OnboardingDrafts
    let next: () -> Void
    let skipAll: () -> Void
    @Environment(\.theme) private var theme
    @State private var service: DebridService = .realDebrid
    @State private var draft = ""
    @State private var outcome: SettingsCheckOutcome?
    @State private var checking = false

    private static let order: [DebridService] = [.realDebrid, .allDebrid, .premiumize, .debridLink, .torBox]
    private var trimmed: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        let accounts = DebridAccounts.shared
        let done = accounts.hasAny && outcome?.isOK != false && trimmed == accounts.key(for: service)
        OnboardingStepLayout(step: .debrid) {
            ScrollView(.horizontal) {
                HStack(spacing: 14) {
                    ForEach(Self.order) { option in
                        Chip(title: option.name, symbol: accounts.key(for: option).isEmpty ? nil : "checkmark", selected: option == service) {
                            service = option
                            drafts.service = option
                            draft = drafts.debrid[option] ?? accounts.key(for: option)
                            outcome = nil
                        }
                    }
                }
                .padding(.vertical, 12)
            }
            .scrollClipDisabled()
            .focusSection()
            SettingsField(label: "\(service.name) API key", placeholder: "API key", text: $draft)
                .frame(maxWidth: 640, alignment: .leading)
            if let outcome { SettingsOutcomeLine(outcome: outcome) }
        } aside: {
            let page = SettingsDebridSection.keyPage(service)
            HStack(alignment: .top, spacing: 34) {
                QRCodeView(string: page, size: 220)
                VStack(alignment: .leading, spacing: 14) {
                    Text("Find your key at").font(.harborCaption).foregroundStyle(theme.inkMuted)
                    Text(page.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "www.", with: ""))
                        .font(.harborLabel).foregroundStyle(theme.ink)
                    SettingsNote("Debrid services are paid subscriptions from other companies. No subscription? Skip this step: direct streams and your media servers still play.")
                }
            }
            .padding(30)
            .background(theme.addonPanelFill, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        } footer: {
            OnboardingKeyFooter(typed: !trimmed.isEmpty, done: done, checking: checking, save: save, next: next, skipAll: skipAll)
        }
        .onAppear {
            service = drafts.service ?? accounts.configured.first ?? .realDebrid
            draft = drafts.debrid[service] ?? accounts.key(for: service)
        }
        .onChange(of: draft) { _, now in drafts.debrid[service] = now }
    }

    private func save() {
        let spec = SettingsDebridSection.spec(for: service)
        let key = trimmed
        spec.save(key)
        guard let check = spec.check else { return }
        checking = true
        outcome = nil
        Task {
            outcome = await check(key)
            checking = false
        }
    }
}

struct OnboardingThemeStep: View {
    let next: () -> Void
    let skipAll: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text(OnboardingStep.theme.headline).font(.harborHero).foregroundStyle(theme.ink).accessibilityAddTraits(.isHeader)
            Text(OnboardingStep.theme.summary).font(.harborBody).foregroundStyle(theme.inkMuted)
            ScrollView {
                SettingsThemeGrid(columns: 5)
                    .padding(.top, 10)
            }
            OnboardingFooter(primaryTitle: "Continue", primary: next, skipAll: skipAll)
        }
    }
}

struct OnboardingDoneStep: View {
    let finish: () -> Void
    @Environment(\.theme) private var theme

    private var lines: [(Bool, String, String)] {
        let settings = AppSettings.shared
        let debrid = DebridAccounts.shared.configured.map(\.name)
        return [
            (StremioAccount.shared.isSignedIn, "Stremio", StremioAccount.shared.email ?? "Not signed in. You can sign in from Settings."),
            (settings[.tmdbKey].nilIfEmpty != nil, "TMDB", settings[.tmdbKey].nilIfEmpty != nil ? "Connected" : "No key. Pier uses Cinemeta's catalogs."),
            (!debrid.isEmpty, "Debrid", debrid.isEmpty ? (settings[.torrentEngine] && !settings[.streamTorrentsDisabled] ? "None. Torrents play on this Apple TV." : "None. Torrent-only results will not play.") : debrid.joined(separator: ", ")),
            (true, "Theme", HarborTheme.named(settings[.themeID]).name),
        ]
    }

    var body: some View {
        OnboardingStepLayout(step: .done) {
            VStack(alignment: .leading, spacing: 16) {
                ForEach(lines, id: \.1) { ok, title, detail in
                    HStack(alignment: .firstTextBaseline, spacing: 16) {
                        Image(systemName: ok ? "checkmark.circle.fill" : "circle.dashed")
                            .font(.system(size: 26)).foregroundStyle(ok ? theme.addonGoodInk : theme.addonHintInk).frame(width: 36)
                        Text(title).font(.harborLabel).foregroundStyle(theme.ink).frame(width: 130, alignment: .leading)
                        Text(detail).font(.harborLabel).foregroundStyle(theme.inkMuted).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        } aside: {
            Image(decorative: "HarborMark").renderingMode(.template).resizable().scaledToFit()
                .foregroundStyle(Studio.on ? theme.ink : theme.accent.opacity(0.9))
                .frame(maxWidth: Studio.on ? 260 : 360, maxHeight: Studio.on ? 260 : 360)
                .frame(maxWidth: .infinity, minHeight: 420)
        } footer: {
            OnboardingFooter(primaryTitle: "Start watching", primary: finish)
        }
    }
}
