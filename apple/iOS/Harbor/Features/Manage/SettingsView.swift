import SwiftUI

/// Settings. Sections mirror Harbor's desktop settings, trimmed to what the phone app does.
struct SettingsView: View {
    @Bindable private var settings = AppSettings.shared
    /// The look this page is drawn in. It follows the theme only while the page is in front: swapping the list under an open
    /// page would close that page, and the theme is picked on one of them.
    @State private var isStudio = Studio.wins(.settings)
    @State private var isInFront = false

    var body: some View {
        Group {
            if isStudio { studio } else { classic }
        }
        .onAppear { isInFront = true; isStudio = Studio.wins(.settings) }
        .onDisappear { isInFront = false }
        .onChange(of: Studio.wins(.settings)) { _, on in if isInFront { isStudio = on } }
    }

    private var classic: some View {
        Form {
            SettingsAccountSection()
            SettingsDebridSection()
            SettingsTrackersSection()
            MediaServersSettingsSection()
            OwnServersSettingsSection()

            Section {
                playback
                sources
                subtitles
                liveTV
                remote
                casting
                together
                year
            } header: {
                SettingsHeader("Watching")
            }
            .harborRows()

            Section {
                appearance
                home
                menu
                notifications
                notices
                parental
                metadata
                data
                updates
            } header: {
                SettingsHeader("App")
            }
            .harborRows()

            SettingsAboutSection()
        }
        .formStyle(.grouped)
        .harborList()
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle("Settings")
    }

    // MARK: Studio

    private var studio: some View {
        Form {
            Section {
                StudioPageHeader(title: "Settings", caption: ProfileStore.shared.hasSeveral ? "\(ProfileStore.shared.active.name) is watching" : nil)
                    // The list rounds the corners of the row, and two lines would reach into them.
                    .padding(.vertical, ProfileStore.shared.hasSeveral ? 16 : 0)
                    .studioHeaderRow()
            }
            Section { notices }
            .harborRows()
            studioPreferences
            studioServices
            studioDevice
            studioAccount
            SettingsAboutSection()
        }
        .formStyle(.grouped)
        .harborList()
        .contentMargins(.top, 4, for: .scrollContent)
        .scrollDismissesKeyboard(.interactively)
        .studioBarTitle("Settings")
    }

    private var studioPreferences: some View {
        Section {
            appearance
            home
            menu
            playback
            subtitles
            sources
            notifications
            liveTV
            metadata
        } header: {
            SettingsHeader("Preferences")
        }
        .harborRows()
    }

    private var studioServices: some View {
        Section {
            SettingsAddonsLink()
            SettingsDebridLink()
            SettingsTrackersLink()
            MediaServersSettingsLinks()
            OwnServersSettingsLink()
        } header: {
            SettingsHeader("Sources and services")
        }
        .harborRows()
    }

    private var studioDevice: some View {
        Section {
            data
            updates
            casting
            remote
            together
            parental
        } header: {
            SettingsHeader("This device")
        }
        .harborRows()
    }

    private var studioAccount: some View {
        Section {
            SettingsHarborAccountLink()
            SettingsProfilesLink()
            SettingsStremioLink()
            year
        } header: {
            SettingsHeader("Account")
        } footer: {
            Text("Both accounts are optional. Stremio brings your add-ons and keeps your library in step.")
        }
        .harborRows()
    }

    // MARK: Links

    private var playback: some View {
        SettingsPageLink(title: "Playback", detail: "Auto-play, next episode, skip intro, speed, gestures",
                         symbol: "play.circle.fill") {
            SettingsPlayerSection(settings: settings)
            PlayerPictureSettingsSection()
            SponsorBlockSettingsSection()
        }
    }

    private var sources: some View {
        SettingsPageLink(title: "Sources & streams", detail: "Quality, size, languages, filtering, add-on order",
                         symbol: "line.3.horizontal.decrease.circle.fill") {
            SettingsStreamsSection(settings: settings)
        }
    }

    private var subtitles: some View {
        SettingsPageLink(title: "Subtitles & audio", detail: "Languages, size, color, Subling",
                         symbol: "captions.bubble.fill") {
            SettingsSubtitlesSection(settings: settings)
            SublingSettingsSections(settings: settings)
        }
    }

    private var liveTV: some View {
        SettingsPageLink(title: "Live TV", detail: "Playlists, guide, multiview, recordings", symbol: "tv.fill") {
            LiveTVSettingsSection()
            MultiviewSettingsSection()
            RecordingSettingsSection()
        }
    }

    private var remote: some View {
        SettingsScreenLink(title: "TV remote", detail: TVRemoteStore.shared.target.map { "Paired with \($0.name)" } ?? "Control Pier on your Apple TV or Google TV",
                           symbol: "av.remote.fill") {
            TVRemoteSettingsView()
        }
    }

    private var casting: some View {
        SettingsPageLink(title: "Casting", detail: "Chromecast, DLNA and Roku", symbol: "tv.badge.wifi") {
            CastSettingsSection()
        }
    }

    private var together: some View {
        SettingsPageLink(title: "Watch Together", detail: "Relay, nickname, chat", symbol: "person.2.fill") {
            TogetherSettingsSection()
        }
    }

    private var year: some View {
        SettingsScreenLink(title: "Your year", detail: "Hours, top shows, teams", symbol: "chart.bar.fill") {
            YearInReviewView()
        }
    }

    private var appearance: some View {
        SettingsPageLink(title: "Appearance", detail: "Accent color, pure black, home, haptics",
                         symbol: "paintpalette.fill") {
            FestiveSettingsSection()
            ThemePickerSection()
            CustomThemesSection()
            SettingsAppearanceSection(settings: settings)
            SettingsInterfaceSection(settings: settings)
            HomeRailsSettingsSection()
        }
    }

    private var home: some View {
        SettingsScreenLink(title: "Customize Home", detail: "Move, hide and rename what is on Home", symbol: "house.fill") {
            HomeCustomizeView()
        }
    }

    private var menu: some View {
        SettingsScreenLink(title: "Customize menu", detail: "Show, hide and sort the pages", symbol: "platter.filled.bottom.iphone") {
            MenuCustomizeView()
        }
    }

    private var notifications: some View {
        SettingsScreenLink(title: "Notifications", detail: "New episode alerts", symbol: "bell.badge.fill") {
            NotificationsSettingsView()
        }
    }

    private var notices: some View {
        SettingsScreenLink(title: "Notices and tasks", detail: "What Pier is doing and what it told you", symbol: "tray.full.fill") {
            StudioNoticesView().studioPage().harborDestinations()
        }
    }

    private var parental: some View {
        SettingsScreenLink(title: "Parental controls & lock", detail: "PIN, Face ID, hidden sections",
                           symbol: "lock.fill") {
            ParentalSettingsView()
        }
    }

    private var metadata: some View {
        SettingsPageLink(title: "Metadata", detail: settings.hasTMDB ? "TMDB connected" : "TMDB key, adult content",
                         symbol: "film.stack.fill") {
            SettingsMetadataSection(settings: settings)
            MetadataKeysSection()
        }
    }

    private var data: some View {
        SettingsPageLink(title: "Data & downloads", detail: "Downloads, cache, history, backup",
                         symbol: "externaldrive.fill") {
            DownloadsSettingsSection()
            SettingsDataSection()
        }
    }

    private var updates: some View {
        SettingsPageLink(title: "Updates", detail: "\(UpdateChecker.shared.channel.title) · \(UpdateChecker.shared.summary)",
                         symbol: "arrow.down.circle.fill") {
            UpdatesSettingsSection()
        }
    }
}

// MARK: - Pages

/// What a row that opens a page looks like: its icon, its name and a line under it. In Studio the icon is a plain coloured symbol and a short
/// `value` can stand on the right.
struct SettingsLinkLabel: View {
    var title: String
    var detail: String
    var symbol: String
    var tint: Color = .ink
    var value: String? = nil

    var body: some View {
        if Studio.wins(.settings) {
            SettingsStudioLabel(title: title, detail: detail, value: value) { SettingsStudioSymbol(symbol: symbol) }
        } else {
            SettingsRowStack {
                SettingsIcon(symbol: symbol, tint: tint)
                SettingsRowText(title: title, detail: detail)
                if let value {
                    Spacer(minLength: 0)
                    Text(value).font(.studio(Studio.labelSize)).monospacedDigit().foregroundStyle(Color.inkSubtle)
                }
            }
            .padding(.vertical, 2)
            .accessibilityElement(children: .combine)
        }
    }
}

/// One symbol in its own colour, the same width on every row.
struct SettingsStudioSymbol: View {
    var symbol: String
    @ScaledMetric(relativeTo: .body) private var width: CGFloat = 26

    private var name: String { symbol.hasSuffix(".fill") ? String(symbol.dropLast(5)) : symbol }

    /// The system's colours, which get darker by themselves on a light theme.
    private var color: Color {
        switch name {
        case "bell", "tray.full", "arrow.down.circle", "externaldrive": .green
        case "paintpalette", "chart.bar": .pink
        case "play.circle", "bell.badge", "lock": .red
        case "captions.bubble", "books.vertical", "house": .orange
        case "line.3.horizontal.decrease.circle", "server.rack": .teal
        case "tv", "person", "av.remote": .indigo
        case "character.bubble", "puzzlepiece.extension": .purple
        case "film.stack", "bolt": .yellow
        case "arrow.trianglehead.2.clockwise", "tv.badge.wifi", "platter.filled.bottom.iphone": .cyan
        case "person.2", "person.crop.circle", "square.grid.2x2": .blue
        default: Color.accent
        }
    }

    var body: some View {
        Image(systemName: name).symbolVariant(.fill)
            .font(.body).foregroundStyle(color)
            .frame(width: width).accessibilityHidden(true)
    }
}

/// The Studio row itself, with anything small in front.
struct SettingsStudioLabel<Leading: View>: View {
    var title: String
    var detail: String? = nil
    var value: String? = nil
    var isBusy = false
    @ViewBuilder var leading: () -> Leading

    var body: some View {
        SettingsRowStack(spacing: 14) {
            leading()
            VStack(alignment: .leading, spacing: 2) {
                WholeWords(title, studio: 16, .medium).foregroundStyle(Color.ink)
                if let detail, !detail.isEmpty {
                    WholeWords(detail, studio: Studio.metaSize).foregroundStyle(Color.inkMuted).modifier(UsualLines(3))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if isBusy { ProgressView().controlSize(.small) }
            if let value { Text(value).font(.studio(Studio.labelSize)).foregroundStyle(Color.inkSubtle).monospacedDigit() }
        }
        .padding(.vertical, 5)
        .accessibilityElement(children: .combine)
    }
}

/// A group's title: plain text in the classic look, Studio's group title in Studio.
struct SettingsPlainHeader: View {
    let title: String
    init(_ title: String) { self.title = title }

    var body: some View {
        if Studio.wins(.settings) { SettingsHeader(LocalizedStringKey(title)) } else { Text(title) }
    }
}

extension View {
    /// The card behind a block on a settings page: flat in Studio, with its edge in the classic look.
    @ViewBuilder
    func settingsPanel() -> some View {
        if Studio.wins(.settings) { studioGroup() } else { harborCard() }
    }

    /// A text field on such a page, without the edge in Studio.
    @ViewBuilder
    func settingsField() -> some View {
        if Studio.wins(.settings) {
            font(.studio(16)).foregroundStyle(Color.ink)
                .padding(.horizontal, 14).frame(minHeight: 48)
                .background(Color.elevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        } else {
            harborField()
        }
    }

    /// A `StudioPageHeader` as the first row of a grouped list: on the page itself, level with the edges of the cards.
    func studioHeaderRow() -> some View {
        padding(.horizontal, -Spacing.page)
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
    }
}

/// A category row on the Settings landing page that pushes its own page of sections.
struct SettingsPageLink<Content: View>: View {
    var title: String
    var detail: String
    var symbol: String
    @ViewBuilder var content: () -> Content

    var body: some View {
        NavigationLink {
            Form { content() }
                .formStyle(.grouped)
                .harborList()
                .scrollDismissesKeyboard(.interactively)
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
        } label: {
            SettingsLinkLabel(title: title, detail: detail, symbol: symbol)
        }
    }
}

/// A category row that pushes a screen which brings its own form.
struct SettingsScreenLink<Destination: View>: View {
    var title: String
    var detail: String
    var symbol: String
    @ViewBuilder var destination: () -> Destination

    var body: some View {
        NavigationLink {
            destination()
        } label: {
            SettingsLinkLabel(title: title, detail: detail, symbol: symbol)
        }
    }
}

/// Home, episode and feedback options shown on the Appearance page.
struct SettingsInterfaceSection: View {
    @Bindable var settings: AppSettings
    @AppStorage("reduceMotion") private var reduceMotion = false
    @Environment(\.accessibilityReduceMotion) private var systemReducesMotion

    var body: some View {
        Section {
            SettingPicker(selection: $settings.startTab) {
                Text("Home").tag("home")
                Text("Discover").tag("discover")
                Text("Manga").tag("manga")
                Text("Live TV").tag("live")
                Text("Library").tag("library")
            } label: {
                SettingLabel(title: "Open Pier on", detail: "The tab shown when the app starts.")
            }
            SettingToggle(title: "Continue Watching on Home",
                          detail: "Shows the row of things you haven't finished.", isOn: $settings.showContinueWatching)
            SettingToggle(title: "Catch me up after a long break",
                          detail: "Offers a short recap of the episodes you have watched, on a show's page and when you go on watching. Holds for all your devices.",
                          isOn: $settings.recapOffers)
            SettingToggle(title: "Blur unwatched episodes",
                          detail: "Hides episode thumbnails until you've started them, to avoid spoilers.",
                          isOn: $settings.blurUnwatchedEpisodes)
            if settings.blurUnwatchedEpisodes {
                SettingToggle(title: "Hide their names", detail: "Shows \u{201C}Episode 5\u{201D} instead.", isOn: $settings.hideUnwatchedNames)
                SettingToggle(title: "Hide their stories", detail: "Leaves out what happens in them.", isOn: $settings.hideUnwatchedStories)
            }
            SettingToggle(title: "Reduce motion",
                          detail: systemReducesMotion ? "Already on, because your device asks for it in Settings, Accessibility." : "Screens change without gliding or zooming.",
                          isOn: systemReducesMotion ? .constant(true) : $reduceMotion)
                .disabled(systemReducesMotion)
            SettingToggle(title: "Haptic feedback",
                          detail: "Small taps when you press buttons and change options.", isOn: $settings.haptics)
        } header: {
            SettingsHeader("Interface")
        }
        .harborRows()
    }
}

// MARK: - Row building blocks

/// Title with an optional one-line explanation underneath.
struct SettingLabel: View {
    var title: String
    var detail: String? = nil
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Group {
                if typeSize.isAccessibilitySize { WholeWords.rowName(title) } else { Text(title).font(Studio.wins(.settings) ? .studio(16, .medium) : nil) }
            }
            .foregroundStyle(Color.ink)
            if let detail {
                Group {
                    if typeSize.isAccessibilitySize {
                        Studio.wins(.settings) ? WholeWords(detail, studio: Studio.metaSize) : WholeWords(detail, style: .footnote, 13, usual: .footnote)
                    } else { Text(detail).font(Studio.wins(.settings) ? .studio(Studio.metaSize) : .footnote) }
                }
                .foregroundStyle(Color.inkMuted)
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, detail == nil ? 0 : Studio.wins(.settings) ? 4 : 2)
    }
}

struct SettingToggle: View {
    var title: String
    var detail: String? = nil
    @Binding var isOn: Bool

    var body: some View {
        Toggle(isOn: $isOn) { SettingLabel(title: title, detail: detail) }
    }
}

/// A settings row that opens a menu of choices. At the accessibility sizes the system cuts the chosen value in the middle, so
/// there it stands in full under the words.
struct SettingPicker<Value: Hashable, Choices: View, Title: View>: View {
    @Binding var selection: Value
    @ViewBuilder let choices: () -> Choices
    @ViewBuilder let label: () -> Title
    @Environment(\.dynamicTypeSize) private var typeSize

    init(selection: Binding<Value>, @ViewBuilder content: @escaping () -> Choices, @ViewBuilder label: @escaping () -> Title) {
        (_selection, choices, self.label) = (selection, content, label)
    }

    var body: some View {
        // One view for both, or a list keeps the height of the larger one when the text gets smaller.
        VStack(alignment: .leading, spacing: 0) {
            if typeSize.isAccessibilitySize {
                SettingsRowStack {
                    label()
                    Menu {
                        Picker(selection: $selection, content: choices, label: label).pickerStyle(.inline).labelsHidden()
                    } label: {
                        HStack(spacing: 8) {
                            chosen.multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                            Image(systemName: "chevron.up.chevron.down").imageScale(.small).accessibilityHidden(true)
                        }
                        .contentShape(Rectangle())
                    }
                }
            } else {
                Picker(selection: $selection, content: choices, label: label)
            }
        }
    }

    /// In one line if a slightly smaller size allows it, which also keeps a long single word whole; else over several lines.
    private var chosen: some View {
        let sizes = [.accessibility5, .accessibility4, .accessibility3, .accessibility2].filter { $0 <= typeSize }
        return ViewThatFits(in: .horizontal) {
            ForEach(sizes, id: \.self) { value.lineLimit(1).dynamicTypeSize($0) }
            value.lineLimit(nil).dynamicTypeSize(min(typeSize, .accessibility3))
        }
    }

    private var value: some View {
        // One view for `ViewThatFits`, which stops the app when the same choice comes back on its own.
        ZStack(alignment: .leading) {
            Group(subviews: choices()) { all in
                ForEach(all.filter { $0.containerValues.tag(for: Value.self) == selection }) { $0 }
            }
        }
        .labelStyle(.titleOnly)     // a symbol leaves the words too little room
    }
}

extension SettingPicker where Title == SettingPickerTitle {
    init(_ title: String, selection: Binding<Value>, @ViewBuilder content: @escaping () -> Choices) {
        self.init(selection: selection, content: content) { SettingPickerTitle(title: title) }
    }
}

/// The list's own letters; no broken words at the accessibility sizes.
struct SettingPickerTitle: View {
    let title: String
    @Environment(\.dynamicTypeSize) private var typeSize
    var body: some View {
        if typeSize.isAccessibilitySize { WholeWords(title, style: .body, 17, usual: .body) } else { Text(title) }
    }
}

/// Languages offered in pickers, as ISO 639-1 codes.
enum LanguageCatalog {
    static let codes = ["en", "es", "fr", "de", "it", "pt", "nl", "sv", "no", "da", "fi", "pl", "cs", "hu", "ro", "el",
                        "tr", "ru", "uk", "bg", "hr", "sr", "he", "ar", "fa", "hi", "bn", "ta", "te", "th", "vi", "id",
                        "ms", "zh", "ja", "ko"]

    static func name(_ code: String) -> String {
        Locale.current.localizedString(forLanguageCode: code)?.capitalizedFirst ?? code.uppercased()
    }

    /// The catalog sorted by name, with any stored codes outside it kept so pickers never show a blank selection.
    static func options(including extra: [String] = []) -> [String] {
        let all = codes + extra.filter { !$0.isEmpty && !codes.contains($0) }
        return all.sorted { name($0).localizedCaseInsensitiveCompare(name($1)) == .orderedAscending }
    }
}

// MARK: - Account

struct SettingsAccountSection: View {
    private var account: StremioAccount { StremioAccount.shared }
    private var cloud: CloudSync { .shared }
    private var profiles: ProfileStore { .shared }

    var body: some View {
        Section {
            NavigationLink {
                HarborAccountView()
            } label: {
                SettingsRowStack {
                    RemoteImage(url: cloud.account?.pictureURL, maxPoints: 30) { SettingsIcon(symbol: "person.fill") }
                        .frame(width: 30, height: 30).clipShape(.rect(cornerRadius: cloud.account?.pictureURL == nil ? 8 : 15, style: .continuous))
                        .accessibilityHidden(true)
                    SettingsRowText(title: cloud.account == nil ? "Sign in with GitHub" : "Pier account",
                                    detail: cloud.account.map { cloud.needsSignIn ? "Sign in again" : $0.login } ?? "Same settings, themes and profiles everywhere")
                    Spacer(minLength: 0)
                    if cloud.isSyncing { ProgressView() }
                }
                .padding(.vertical, 2)
            }
            NavigationLink {
                AddonsView()
            } label: {
                SettingsRowStack {
                    SettingsIcon(symbol: "puzzlepiece.extension.fill")
                    SettingsRowText(title: "Add-ons", detail: "Sources, catalogs and subtitles")
                    Spacer(minLength: 0)
                    Text("\(AddonStore.shared.addons.count)").font(.studio(Studio.labelSize)).monospacedDigit().foregroundStyle(Color.inkSubtle)
                }
                .padding(.vertical, 2)
            }
            NavigationLink {
                ProfilesSettingsView()
            } label: {
                SettingsRowStack {
                    if profiles.active.avatar == Profile.plainAvatar { SettingsIcon(symbol: "person.2.fill") }
                    else { ProfileAvatar(avatar: profiles.active.avatar, color: profiles.active.color, size: 30) }
                    SettingsRowText(title: "Profiles", detail: profiles.hasSeveral ? "\(profiles.active.name) is watching" : "Add, switch and edit")
                }
                .padding(.vertical, 2)
            }
            NavigationLink {
                AccountView()
            } label: {
                SettingsRowStack {
                    SettingsIcon(symbol: "person.crop.circle.fill")
                    SettingsRowText(title: "Stremio account", detail: account.isSignedIn ? (account.email ?? "Signed in") : "Not signed in")
                    Spacer(minLength: 0)
                    if account.isSyncing { ProgressView() }
                }
                .padding(.vertical, 2)
            }
        } header: {
            SettingsHeader("Account")
        } footer: {
            Text("Both accounts are optional. Stremio brings your add-ons and keeps your library in step.")
        }
        .harborRows()
    }
}

// The same rows for the Studio page, which groups them with others.

struct SettingsHarborAccountLink: View {
    private var cloud: CloudSync { .shared }

    var body: some View {
        NavigationLink { HarborAccountView() } label: {
            SettingsStudioLabel(title: cloud.account == nil ? "Sign in with GitHub" : "Pier account",
                                detail: cloud.account.map { cloud.needsSignIn ? "Sign in again" : $0.login } ?? "Same settings, themes and profiles everywhere",
                                isBusy: cloud.isSyncing) {
                if let picture = cloud.account?.pictureURL {
                    RemoteImage(url: picture, maxPoints: 26) { SettingsStudioSymbol(symbol: "person.crop.circle") }
                        .frame(width: 26, height: 26).clipShape(Circle()).accessibilityHidden(true)
                } else {
                    SettingsStudioSymbol(symbol: "person.crop.circle")
                }
            }
        }
    }
}

struct SettingsProfilesLink: View {
    private var profiles: ProfileStore { .shared }

    var body: some View {
        NavigationLink { ProfilesSettingsView() } label: {
            SettingsStudioLabel(title: "Profiles", detail: profiles.hasSeveral ? "\(profiles.active.name) is watching" : "Add, switch and edit") {
                ProfileAvatar(avatar: profiles.active.avatar, color: profiles.active.color, size: 26)
            }
        }
    }
}

struct SettingsStremioLink: View {
    private var account: StremioAccount { .shared }

    var body: some View {
        NavigationLink { AccountView() } label: {
            SettingsStudioLabel(title: "Stremio account", detail: account.isSignedIn ? (account.email ?? "Signed in") : "Not signed in",
                                isBusy: account.isSyncing) {
                SettingsStudioSymbol(symbol: "person")
            }
        }
    }
}

struct SettingsAddonsLink: View {
    var body: some View {
        NavigationLink { AddonsView() } label: {
            SettingsLinkLabel(title: "Add-ons", detail: "Sources, catalogs and subtitles", symbol: "puzzlepiece.extension",
                              value: "\(AddonStore.shared.addons.count)")
        }
    }
}

// MARK: - Appearance

struct SettingsAppearanceSection: View {
    @Bindable var settings: AppSettings

    var body: some View {
        Section {
            // A theme brings its own accent, until one is picked here.
            let theme = ThemeStore.shared, isThemed = theme.custom != nil || theme.preset != .harbor
            let isOwn = isThemed && theme.pickedAccent.isEmpty
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("Accent color").font(Studio.wins(.settings) ? .studio(16, .medium) : nil).foregroundStyle(Color.ink)
                    Spacer()
                    Text(isOwn ? "The theme's own" : settings.accent.title).foregroundStyle(Color.inkMuted)
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 44), spacing: 4)], alignment: .leading, spacing: 4) {
                    ForEach(AccentPreset.allCases) { preset in
                        let selected = !isOwn && settings.accent == preset
                        Button {
                            Haptics.select()
                            withAnimation(.harbor()) { if isThemed { theme.pickedAccent = preset.rawValue } else { settings.accent = preset } }
                        } label: {
                            Circle()
                                .fill(preset.color)
                                .frame(width: 30, height: 30)
                                .overlay {
                                    if selected {
                                        Image(systemName: "checkmark").font(.system(size: 13, weight: .bold))
                                            .foregroundStyle(Color.onAccent)
                                    }
                                }
                                .padding(4)
                                .overlay(Circle().strokeBorder(selected ? (Studio.wins(.settings) ? Color.ink : preset.color) : Color.clear, lineWidth: 2))
                                .frame(width: 44, height: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(preset.title)
                        .accessibilityAddTraits(selected ? .isSelected : [])
                    }
                }
            }
            .padding(.vertical, 4)

            SettingToggle(title: "Pure black background",
                          detail: "Uses true black behind everything. Saves power on OLED screens.",
                          isOn: $settings.amoledBlack)
            SettingToggle(title: "Ratings on posters",
                          detail: "Shows the score in the corner of each poster.",
                          isOn: $settings.showRatingsOnPosters)
            SettingToggle(title: "Hide titles under posters",
                          detail: "Shows only the pictures. Holds for all your devices.",
                          isOn: $settings.hidePosterTitles)
            if Studio.on {
                SettingToggle(title: "Colors from the title",
                              detail: "Lets the colors of the title in front of you show through the background.",
                              isOn: $settings.livingColor)
                    .onChange(of: settings.livingColor) { LivingArt.shared.refresh() }
                SettingToggle(title: "Badges and scores on Home",
                              detail: "Home leaves scores off its posters. Turn this on to put them back.",
                              isOn: $settings.studioCardLabels)
                SettingToggle(title: "Old Library layout",
                              detail: "Shows the Library the way it was before. The rest of the app stays the same.",
                              isOn: $settings.classicLibrary)
            }
        } header: {
            SettingsHeader("Appearance")
        }
        .harborRows()
    }
}

// MARK: - Metadata

/// TMDB key field with a Validate button and inline result. Used in Settings and onboarding.
struct TMDBKeyEditor: View {
    enum Status: Equatable { case idle, checking, valid, invalid }
    @Bindable var settings: AppSettings
    @State private var status: Status = .idle

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                TextField("TMDB API key", text: $settings.tmdbKey)
                    .font(.callout.monospaced())
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .textContentType(.none)
                    .submitLabel(.done)
                    .onSubmit { validate() }
                    .onChange(of: settings.tmdbKey) { _, _ in status = .idle }
                    .frame(minHeight: 44)
                    .accessibilityLabel("TMDB API key")
                if status == .checking {
                    ProgressView().frame(minWidth: 64, minHeight: 44)
                } else {
                    Button("Check") { validate() }
                        .fixedSize()
                        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
                        .buttonStyle(.borderless)
                        .fontWeight(.semibold)
                        .frame(minHeight: 44)
                        .disabled(!settings.hasTMDB)
                }
            }
            switch status {
            case .valid: StatusLine(kind: .success, text: "Key works. TMDB rows and richer details are on.")
            case .invalid: StatusLine(kind: .failure, text: "TMDB rejected this key, or couldn't be reached. Check that you copied the whole API key and that you're online.")
            case .idle, .checking: EmptyView()
            }
        }
        // The line below starts with the field, not with the last words in the row.
        .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
    }

    private func validate() {
        let key = settings.tmdbKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !key.isEmpty, status != .checking else { return }
        if key != settings.tmdbKey { settings.tmdbKey = key }
        status = .checking
        Task {
            let ok = await TMDB.validate(key)
            guard key == settings.tmdbKey else { return }
            withAnimation(.harbor()) { status = ok ? .valid : .invalid }
            if ok { Haptics.success() } else { Haptics.warn() }
        }
    }
}

struct SettingsMetadataSection: View {
    @Bindable var settings: AppSettings

    var body: some View {
        Section {
            TMDBKeyEditor(settings: settings)
            SettingToggle(title: "Hide adult content",
                          detail: "Filters adult titles from results and adult add-ons from the store.",
                          isOn: $settings.hideAdult)
        } header: {
            SettingsHeader("Metadata")
        } footer: {
            Text("A free TMDB key adds trending rows, cast, trailers and recommendations. Get one at [themoviedb.org](https://www.themoviedb.org/settings/api): sign in, then Settings → API. The key stays on this device and is sent only to TMDB.")
        }
        .harborRows()
    }
}

// MARK: - About

struct SettingsAboutSection: View {
    private var version: String {
        let info = Bundle.main.infoDictionary
        let v = HarborVersion.current.description
        let b = info?["CFBundleVersion"] as? String ?? "1"
        return "\(v) (\(b))"
    }

    var body: some View {
        Section {
            LabeledContent("Version", value: version)
            Button("Show the welcome steps again") { withAnimation(.harbor(0.45)) { AppSettings.shared.hasOnboarded = false } }
            Link(destination: URL(string: "https://discord.gg/XyCFpTjRcE")!) {
                HStack {
                    Label("PIER Community on Discord", systemImage: "bubble.left.and.bubble.right")
                    Spacer()
                    Image(systemName: "arrow.up.right").font(.footnote).foregroundStyle(Color.inkSubtle)
                        .accessibilityHidden(true)
                }
            }
            .accessibilityHint("Opens the Discord invite")
            Link(destination: SupportPier.url) {
                HStack {
                    Label {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(SupportPier.title)
                            Text(SupportPier.note).font(.footnote).foregroundStyle(Color.inkMuted)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    } icon: {
                        Image(systemName: "heart")
                    }
                    Spacer()
                    Image(systemName: "arrow.up.right").font(.footnote).foregroundStyle(Color.inkSubtle)
                        .accessibilityHidden(true)
                }
            }
            .accessibilityHint("Opens github.com/sponsors/dynnx in your browser")
            Link(destination: URL(string: "https://github.com/HarborCommunity/Harbor")!) {
                HStack {
                    Label("Harbor on GitHub", systemImage: "chevron.left.forwardslash.chevron.right")
                    Spacer()
                    Image(systemName: "arrow.up.right").font(.footnote).foregroundStyle(Color.inkSubtle)
                        .accessibilityHidden(true)
                }
            }
            .accessibilityHint("Opens github.com in your browser")
            NavigationLink {
                AcknowledgementsView()
            } label: {
                Label("Acknowledgements", systemImage: "heart.text.square")
            }
        } header: {
            SettingsHeader("About")
        } footer: {
            VStack(alignment: .leading, spacing: 8) {
                Text("Pier is a media player and a client for the open Stremio add-on protocol. It hosts, indexes and ships no media, and it bundles no content add-ons. Use it with your own media and with sources you are authorised to access.")
                Text("Pier is based on Harbor by HarborCommunity (MIT license). It is not the official Harbor.")
                Text("This product uses the TMDB API but is not endorsed or certified by TMDB.")
            }
        }
        .harborRows()
    }
}

struct AcknowledgementsView: View {
    private struct Item: Identifiable {
        let id = UUID()
        let name: String, licence: String, note: String
    }
    private let items = [
        Item(name: "Harbor", licence: "MIT",
             note: "The open-source desktop app this port follows, by HarborCommunity."),
        Item(name: "mpv and MPVKit", licence: "LGPL",
             note: "Playback is powered by libmpv, packaged for Apple platforms by MPVKit, and used under the GNU Lesser General Public License."),
        Item(name: "Stremio add-on protocol", licence: "Open protocol",
             note: "Catalogs, metadata, streams and subtitles come from add-ons that speak Stremio's open add-on protocol. Pier is not affiliated with Stremio."),
        Item(name: "Seanime", licence: "Open format",
             note: "Manga extensions use the format of Seanime, the open-source media server. Pier reads the format with its own code and is not affiliated with Seanime or the authors of any extension."),
        Item(name: "Nuvio, Sora, Mangayomi, Aidoku, LNReader and Grayjay", licence: "Open format",
             note: "Pier can run extensions made for these apps. It reads their formats with its own code and is not affiliated with the apps or the authors of any extension."),
        Item(name: "cheerio, sucrase, core-js, crypto-js", licence: "MIT",
             note: "With their dependencies, these run extensions. Full licence texts are included in the app."),
        Item(name: "TMDB", licence: "Attribution",
             note: "This product uses the TMDB API but is not endorsed or certified by TMDB."),
    ]

    var body: some View {
        List {
            Section {
                ForEach(items) { item in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(item.name).font(Studio.wins(.settings) ? .studio(16, .medium) : .headline).foregroundStyle(Color.ink)
                            Spacer()
                            if Studio.wins(.settings) {
                                Text(item.licence).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle)
                            } else {
                                Badge(text: item.licence.uppercased())
                            }
                        }
                        Text(item.note).font(Studio.wins(.settings) ? .studio(Studio.metaSize) : .footnote).foregroundStyle(Color.inkMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.vertical, 4)
                }
            } footer: {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Pier hosts and ships no media and bundles no content add-ons. What you can browse and play is determined entirely by the add-ons and services you add.")
                    Text("\(SupportPier.note) \(SupportPier.shortLink)")
                }
            }
            .harborRows()
        }
        .listStyle(.insetGrouped)
        .harborList()
        .navigationTitle("Acknowledgements")
        .navigationBarTitleDisplayMode(.inline)
    }
}
