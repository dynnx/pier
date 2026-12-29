import SwiftUI
import Observation

/// The Settings room: every section as a row showing its current state; a click pushes the section.
struct SettingsRoomView: View {
    var body: some View {
        SettingsLockGate { SettingsOverview() }
    }
}

/// A settings section as a pushed screen (`Destinations.settings`). No id, or one nobody owns, shows the overview.
struct SettingsSectionView: View {
    let section: String?

    init(section: String? = nil) { self.section = section }

    var body: some View {
        SettingsLockGate {
            if let section, let entry = SettingsCatalog.entry(id: Self.canonical(section)) {
                SettingsPage(title: entry.title) { entry.view() }
            } else {
                SettingsOverview()
            }
        }
    }

    /// Other features link with a few spellings of the same place.
    static func canonical(_ id: String) -> String {
        switch id.lowercased() {
        case "apikeys", "api-keys", "tmdb", "metadata": return "keys"
        case "stremio": return "account"
        case "trakt", "simkl", "servers", "trackers": return "integrations"
        case "theme", "themes": return "appearance"
        case "language", "region": return "languages"
        case "iptv": return "live"
        case "kids": return "parental"
        default: return id.lowercased()
        }
    }
}

private struct SettingsOverview: View {
    @Environment(\.theme) private var theme
    @Environment(\.navigate) private var navigate
    @FocusState private var focus: String?

    var body: some View {
        let sections = SettingsCatalog.sections()
        let profile = AppSettings.shared.activeProfile
        ScrollView {
            // Not lazy: about twenty rows. A lazy stack guesses the height of rows it hasn't made, and while the remote
            // app's quick swipes run ahead of it the page ends up past its own end and focus is thrown back up.
            VStack(alignment: .leading, spacing: Studio.on ? 44 : 30) {
                if Studio.on {
                    StudioPageHeader(title: "Settings", subtitle: "Everything here is saved for \(profile.name).") {
                        SettingsProfileAvatar(profile: profile, size: 72)
                    }
                    .padding(.horizontal, -Metrics.gutter)
                } else {
                    HStack(alignment: .center, spacing: 28) {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Settings").font(.harborTitle).foregroundStyle(theme.ink)
                            Text("Everything here is saved for \(profile.name).").font(.harborBody).foregroundStyle(theme.inkMuted)
                        }
                        Spacer()
                        SettingsProfileAvatar(profile: profile, size: 84)
                    }
                }
                ForEach(SettingsSectionGroup.allCases) { group in
                    let rows = sections.filter { $0.group == group }
                    if !rows.isEmpty {
                        VStack(alignment: .leading, spacing: Studio.on ? 16 : 12) {
                            if Studio.on {
                                Text(group.title).font(.studio(Studio.bodySize, .semibold)).foregroundStyle(theme.ink)
                                    .padding(.leading, 8).accessibilityAddTraits(.isHeader)
                            } else {
                                Text(group.title.uppercased()).font(.harborTiny).tracking(2).foregroundStyle(theme.inkSubtle).padding(.leading, 6)
                            }
                            Grid(alignment: .leading, horizontalSpacing: 22, verticalSpacing: 14) {
                                ForEach(Array(stride(from: 0, to: rows.count, by: 2)), id: \.self) { start in
                                    GridRow {
                                        row(rows[start])
                                        if start + 1 < rows.count { row(rows[start + 1]) } else { Color.clear.gridCellUnsizedAxes([.horizontal, .vertical]) }
                                    }
                                }
                            }
                        }
                        .focusSection()
                    }
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.top, 40)
            .padding(.bottom, 80)
        }
        .defaultFocus($focus, sections.first?.id)
    }

    private func row(_ entry: SettingsSectionEntry) -> some View {
        Button { navigate(.settingsSection(entry.id)) } label: {
            ListRowLabel(symbol: Studio.on ? entry.symbol.replacingOccurrences(of: ".fill", with: "") : entry.symbol, title: entry.title, value: entry.summary(), showsChevron: true)
        }
        .buttonStyle(ListRowButtonStyle())
        .focused($focus, equals: entry.id)
        .frame(maxWidth: .infinity)
    }
}

// MARK: - Kid profile lock

/// Whether Settings is open to the active profile. A kid profile, and one that locks Settings, needs the PIN. It opens
/// Settings and Add-ons until somebody picks a profile, Pier locks, or "Lock Settings again" is chosen. Typed for Add-ons it
/// opens only those.
@MainActor
@Observable
final class SettingsLock {
    static let shared = SettingsLock()
    private var unlockedProfileID: String?
    private var unlockedAddonsID: String?

    private init() {}

    /// The PINs that open what a grown-up guards, none when nothing is guarded: a grown-up's own, else that of any grown-up.
    /// A child's own counts only while no grown-up has one, or Settings would be open (BUG 109).
    nonisolated static var parentPINs: Set<String> {
        let settings = AppSettings.shared, active = settings.activeProfile
        if active.countsPin { return [active.pin] }
        let grownUps = grownUpPINs
        return grownUps.isEmpty && active.isKid && !active.pin.isEmpty ? [active.pin] : grownUps
    }
    nonisolated static var grownUpPINs: Set<String> { Set(AppSettings.shared.profiles.filter(\.countsPin).map(\.pin)) }

    /// How Settings meets whoever is watching. A child gets in with a grown-up's PIN. When no grown-up has one it stays shut
    /// (BUG 516), but never for good: anybody can switch to a grown-up's profile, and with only children here it opens.
    enum Door { case open, pin, shut }
    var door: Door { door(addons: false) }
    /// Add-ons are shut to a child only: a grown-up's own lock is for Settings.
    func door(addons: Bool) -> Door {
        let settings = AppSettings.shared, active = settings.activeProfile
        if unlockedProfileID == active.id || addons && (!active.isKid || unlockedAddonsID == active.id) { return .open }
        guard active.isKid else { return settings[.lockSettings] && !active.pin.isEmpty ? .pin : .open }
        if Self.grownUpPINs.isEmpty, settings.profiles.contains(where: { !$0.isKid }) { return .shut }
        return Self.parentPINs.isEmpty ? .open : .pin
    }
    var isLocked: Bool { door != .open }

    func unlock(addons: Bool = false) {
        if addons { unlockedAddonsID = AppSettings.shared.activeProfileID } else { unlockedProfileID = AppSettings.shared.activeProfileID }
    }
    func lock() { unlockedProfileID = nil; unlockedAddonsID = nil }
}

/// Who may change what keeps a child's profile a child's: its PIN, "Kid profile", and deleting it (BUG 135, demo 120).
/// A grown-up's profile without a PIN doesn't count as open while another grown-up has one.
@MainActor
enum KidGuard {
    enum Answer: Equatable {
        case free, pin(Set<String>)
        /// Only from a grown-up's profile.
        case switchProfile
        /// The grown-ups' PINs are on other devices: whoever is open needs one here first (BUG 547, part B).
        case ownPinFirst
        /// A grown-up's first PIN: a child who sets it would be the only one who knows it.
        case askGrownUp
    }

    /// `asked`: a grown-up's PIN was given on the way here.
    private static func answer(firstPIN: Bool, asked: Bool) -> Answer {
        let settings = AppSettings.shared, active = settings.activeProfile, grownUps = SettingsLock.grownUpPINs
        // Only children's profiles: nothing to switch to, and nobody may be locked out.
        guard settings.profiles.contains(where: { !$0.isKid }) else { return .free }
        if settings.isChildWatching, firstPIN || grownUps.isEmpty { return .switchProfile }
        if settings.needsOwnPin { return .ownPinFirst }
        // A grown-up's profile with a PIN was opened with it.
        if grownUps.isEmpty || asked || (settings.openProfileGone == nil && active.countsPin) { return .free }
        return .pin(grownUps)
    }

    static func toSave(_ new: Profile, over old: Profile?, asked: Bool) -> Answer {
        let was = old?.isKid ?? false, pin = old?.pin ?? ""
        // A grown-up's first PIN would count as one of theirs, so whoever has one is asked.
        if !was, !new.isKid, pin.isEmpty, !new.pin.isEmpty {
            // Nobody has one: only from a grown-up's profile, and each of those opens without a PIN (BUG 725).
            let settings = AppSettings.shared
            if settings.isChildWatching, SettingsLock.grownUpPINs.isEmpty, settings.profiles.contains(where: { !$0.isKid }) { return .askGrownUp }
            switch answer(firstPIN: false, asked: asked) {
            case .pin(let pins): return .pin(pins)
            // Their own is the one that is needed.
            case .ownPinFirst where old?.id != AppSettings.shared.activeProfileID: return .ownPinFirst
            default: return .free
            }
        }
        // A child who makes the last grown-up's profile a kid's would leave nobody to ask (BUG 725).
        if let old, !old.isKid, new.isKid, AppSettings.shared.isChildWatching { return answer(firstPIN: false, asked: asked) }
        guard (was && !new.isKid) || ((was || new.isKid) && new.pin != pin) else { return .free }
        return answer(firstPIN: pin.isEmpty && !new.pin.isEmpty, asked: asked)
    }

    /// As soon as one grown-up has a PIN, deleting anybody takes one, also from a grown-up's profile without a PIN, and also
    /// when one was given to open the page (BUG 536). While nobody has one, a child deletes nobody (BUG 725).
    static func toDelete(_ profile: Profile) -> Answer {
        let grownUps = SettingsLock.grownUpPINs, settings = AppSettings.shared
        return grownUps.isEmpty ? (profile.isKid || settings.isChildWatching || !settings.arrivedLocked.isEmpty ? answer(firstPIN: false, asked: false) : .free) : .pin(grownUps)
    }

    /// `own`: whoever asks is in that profile, `name`.
    static func deleteNote(of name: String, own: Bool) -> String {
        let locked = AppSettings.shared.profiles.filter(\.countsPin)
        return "This also deletes \(own ? "your" : "\(name)'s") history, lists and sign-ins. Enter \(locked.count == 1 ? "\(locked[0].name)'s" : "a grown-up's") PIN to go on."
    }

    static var ownPinNote: String { "A grown-up's PIN was set on another device. Set one for \(AppSettings.shared.activeProfile.name) here first." }
    static func askNote(_ name: String) -> String { "Ask a grown-up to set \(name.isEmpty ? "this" : "\(name)'s") PIN." }

    static let suggestedKey = "harbor.profiles.pinSuggested"
    /// A child was just added and nobody has a PIN to keep them in. The grown-up to suggest one for, once on this Apple TV and
    /// never to the child.
    static func suggestsPIN() -> Profile? {
        let settings = AppSettings.shared, defaults = UserDefaults.standard
        guard SettingsLock.grownUpPINs.isEmpty, !settings.isChildWatching, !defaults.bool(forKey: suggestedKey) else { return nil }
        defaults.set(true, forKey: suggestedKey)
        return settings.activeProfile
    }

    /// Whose PIN is asked for: "Alex's", "Alex's or Robin's".
    static var whose: String {
        AppSettings.shared.profiles.filter(\.countsPin).map { "\($0.name)'s" }.formatted(.list(type: .or, width: .standard))
    }

    /// The PINs that open a profile's page in Settings. A child's own only while a grown-up can't be asked.
    static func pinsToEdit(_ profile: Profile) -> Set<String> {
        let own: Set<String> = profile.pin.isEmpty ? [] : [profile.pin]
        guard profile.isKid else { return own }
        if case .pin(let pins) = answer(firstPIN: false, asked: false) { return pins }
        return AppSettings.shared.activeProfile.isKid ? own : []
    }
}

struct SettingsLockGate<Content: View>: View {
    /// Shut to a child only: a grown-up's own lock is for Settings.
    var childrenOnly = false
    @ViewBuilder var content: () -> Content
    @Environment(\.theme) private var theme
    @State private var askingPIN = false

    var body: some View {
        let isKid = AppSettings.shared.activeProfile.isKid, door = SettingsLock.shared.door(addons: childrenOnly)
        if door == .shut {
            StatusView(symbol: "lock.fill", title: "This page is locked", message: "Ask a grown-up to switch profiles.", actionTitle: "Switch profile") {
                NotificationCenter.default.post(name: .harborShowProfilePicker, object: nil)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if door == .pin {
            VStack(spacing: 26) {
                StatusView(symbol: "lock.fill", title: childrenOnly ? "Add-ons are locked" : "Settings are locked",
                           message: isKid ? "This is a kid profile. A grown-up can open \(childrenOnly ? "Add-ons" : "Settings") with their PIN."
                               : "Enter \(AppSettings.shared.activeProfile.name)'s PIN to open Settings.")
                HStack(spacing: 24) {
                    Button("Enter PIN") { askingPIN = true }.buttonStyle(HarborButtonStyle(.primary))
                    Button("Switch profile") {
                        NotificationCenter.default.post(name: .harborShowProfilePicker, object: nil)
                    }
                    .buttonStyle(HarborButtonStyle(.secondary))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .fullScreenCover(isPresented: $askingPIN) {
                SettingsPinPad(title: isKid ? "Parent PIN" : "Enter the PIN", subtitle: "Enter the PIN to open \(childrenOnly ? "Add-ons" : "Settings")", expected: SettingsLock.parentPINs,
                               onComplete: { _ in askingPIN = false; SettingsLock.shared.unlock(addons: childrenOnly) },
                               onCancel: { askingPIN = false })
                    .settingsCoverChrome(theme)
            }
        } else {
            content()
        }
    }
}
