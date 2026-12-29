import Foundation
import Observation
import SwiftUI

/// A typed setting. Features declare their own keys in an extension:
///
///     extension SettingKey where Value == Bool {
///         static let autoplayNext = SettingKey("player.autoplayNext", default: true)
///     }
///
/// and read or write them with `AppSettings.shared[.autoplayNext]`.
struct SettingKey<Value: Codable> {
    enum Scope { case profile, global }
    let name: String
    let defaultValue: Value
    let scope: Scope

    init(_ name: String, default defaultValue: Value, scope: Scope = .profile) {
        self.name = name; self.defaultValue = defaultValue; self.scope = scope
    }
}

/// A user profile. Each one has its own settings, Stremio session, library and watch history.
struct Profile: Codable, Hashable, Identifiable {
    var id: String
    var name: String
    /// Index into `Profile.avatarColors`.
    var colorIndex: Int = 0
    /// SF Symbol name or emoji shown as the avatar.
    var avatar: String = "person.fill"
    var isKid: Bool = false
    /// Four digit PIN; empty means no lock.
    var pin: String = ""

    static let avatarColors: [Color] = [
        Color(red: 0.94, green: 0.50, blue: 0.20), Color(red: 0.36, green: 0.62, blue: 0.96),
        Color(red: 0.48, green: 0.78, blue: 0.46), Color(red: 0.74, green: 0.58, blue: 0.98),
        Color(red: 0.95, green: 0.42, blue: 0.52), Color(red: 0.96, green: 0.80, blue: 0.36),
        Color(red: 0.35, green: 0.80, blue: 0.80), Color(red: 0.72, green: 0.72, blue: 0.76),
    ]
    var color: Color { Profile.avatarColors[abs(colorIndex) % Profile.avatarColors.count] }
}

/// Settings and profiles, stored in UserDefaults. Per-profile keys are namespaced by the active profile id.
/// Observable: SwiftUI views that read a setting re-render when any setting changes.
@Observable
final class AppSettings {
    static let shared = AppSettings()

    private(set) var profiles: [Profile]
    private(set) var activeProfileID: String
    /// Bumped on every write and on a profile switch so reads are tracked.
    private var revision = 0

    @ObservationIgnored private let defaults = UserDefaults.standard
    /// What was read from storage. Not private for the tests: emptying it is as good as a new start.
    @ObservationIgnored var cache: [String: Any] = [:]
    @ObservationIgnored private let lock = NSLock()

    /// Not private for the tests: another one is what a new start finds.
    init() {
        let saved = defaults.data(forKey: Self.profilesKey)
        var stored = saved.flatMap { try? JSONDecoder().decode([Profile].self, from: $0) } ?? []
        // One unreadable profile must not take the others with it.
        let unreadable = saved != nil && stored.isEmpty
        if let saved, unreadable { stored = Self.readableProfiles(saved) }
        if stored.isEmpty {
            let first = Profile(id: "default", name: "Me")
            profiles = [first]
            activeProfileID = first.id
        } else {
            profiles = stored
            let active = defaults.string(forKey: "harbor.activeProfile") ?? stored[0].id
            activeProfileID = stored.contains { $0.id == active } ? active : stored[0].id
        }
        if unreadable { setAside(Self.profilesKey) }
        if stored.isEmpty || unreadable { persistProfiles() }
        moveToStudio()
        seasonsOptIn()
        if !unreadable { forgetTorrentYes() }
    }

    /// Torrents are off in every profile without the switch having said so, as in an older version after going back (BUG 770).
    /// What can't be read counts as on, and a streaming server plays them without the switch (BUG 782).
    private func forgetTorrentYes() {
        guard self[.torrentYes] else { return }
        let off = profiles.allSatisfy {
            value(.streamTorrentsDisabled, of: $0.id) || (!value(.torrentEngine, of: $0.id) && value(.streamRemoteServerURL, of: $0.id).isEmpty)
        }
        if off { self[.torrentYes] = false }
    }

    /// "Never play torrents" takes the yes to them back in the moment it is turned on, by hand or by the sync (BUG 782).
    private func takesTheYesBack<V>(_ key: SettingKey<V>, _ value: V, of profile: String) -> Bool {
        key.name == SettingKey<Bool>.streamTorrentsDisabled.name && value as? Bool == true && !self.value(.streamTorrentsDisabled, of: profile)
    }

    /// The seasonal look became opt-in: profiles from before get it switched off once. Whatever is turned on afterwards stays on.
    private func seasonsOptIn() {
        for profile in profiles where !value(.festiveOptInMoved, of: profile.id) {
            for key in [SettingKey<Bool>.festiveSnow, .festiveHome, .spooktoberHome] { set(key, false, of: profile.id) }
            set(.festiveOptInMoved, true, of: profile.id)
        }
    }

    /// Profiles on the old standard look get Studio once. Who picks Harbor classic afterwards keeps it, and kids never move.
    private func moveToStudio() {
        for profile in profiles where !profile.isKid && !value(.themeStudioMoved, of: profile.id) {
            if value(.themeID, of: profile.id) == HarborTheme.harbor.id { set(.themeID, HarborTheme.studio.id, of: profile.id) }
            set(.themeStudioMoved, true, of: profile.id)
        }
    }

    // MARK: Values

    private func storageKey<V>(_ key: SettingKey<V>) -> String {
        key.scope == .global ? "harbor.g.\(key.name)" : "harbor.p.\(activeProfileID).\(key.name)"
    }

    subscript<V>(key: SettingKey<V>) -> V {
        get {
            _ = revision
            let name = storageKey(key)
            lock.lock(); defer { lock.unlock() }
            if let hit = cache[name] as? V { return hit }
            guard let data = defaults.data(forKey: name) else { return key.defaultValue }
            guard let value = try? JSONDecoder().decode(Box<V>.self, from: data).v else {
                setAside(name)
                return key.defaultValue
            }
            cache[name] = value
            return value
        }
        set {
            let name = storageKey(key), noTorrents = takesTheYesBack(key, newValue, of: activeProfileID)
            lock.lock()
            cache[name] = newValue
            if let data = try? JSONEncoder().encode(Box(v: newValue)) { defaults.set(data, forKey: name) }
            lock.unlock()
            revision &+= 1
            if noTorrents { self[.torrentYes] = false }
        }
    }

    /// "Languages I understand". Before anybody set them, the audio languages were what sources went by.
    var languagesIUnderstand: [String] { isChosen(.myLanguages) ? self[.myLanguages] : self[.audioLanguages] }

    /// Changed by hand here: the sound and the subtitles that go by the list go along. Not when it came from another device, which sends its own.
    func setMyLanguages(_ new: [String]) {
        // With every language taken off, the sound and the subtitles still go by the list as it last was.
        let now = languagesIUnderstand, old = now.isEmpty ? self[.languagesBefore] : now
        if new.isEmpty, !now.isEmpty { self[.languagesBefore] = now }
        let sound = MyLanguages.audioFollows(self[.audioLanguages], old), subtitles = MyLanguages.subtitlesFollow(self[.subtitleLanguages], old)
        self[.myLanguages] = new
        guard !new.isEmpty else { return }
        if sound { self[.audioLanguages] = MyLanguages.audio(for: new) }
        if subtitles { self[.subtitleLanguages] = new }
    }

    /// Whether somebody set it; until then it has its default.
    func isChosen<V>(_ key: SettingKey<V>) -> Bool {
        _ = revision
        return defaults.data(forKey: storageKey(key)) != nil
    }

    /// A SwiftUI binding to a setting.
    func binding<V>(_ key: SettingKey<V>) -> Binding<V> {
        Binding(get: { self[key] }, set: { self[key] = $0 })
    }

    func reset<V>(_ key: SettingKey<V>) {
        let name = storageKey(key)
        lock.lock()
        cache.removeValue(forKey: name)
        defaults.removeObject(forKey: name)
        lock.unlock()
        revision &+= 1
    }

    private struct Box<V: Codable>: Codable { let v: V }

    // MARK: What can't be read

    static let profilesKey = "harbor.profiles"
    private static let lostKey = "harbor.unreadable"
    static let aside = "harbor.aside."

    nonisolated static func readableProfiles(_ data: Data) -> [Profile] {
        ((try? JSONSerialization.jsonObject(with: data)) as? [Any] ?? []).compactMap { row in
            (try? JSONSerialization.data(withJSONObject: [row])).flatMap { try? JSONDecoder().decode([Profile].self, from: $0) }?.first
        }
    }

    /// Something is stored under this name and can't be read. It is kept beside the new value instead of being written
    /// over, and the sync is told (`lostAt`): nobody took off what is missing now.
    func setAside(_ name: String) {
        if let data = defaults.data(forKey: name) {
            defaults.set(data, forKey: Self.aside + name)
            defaults.removeObject(forKey: name)
        }
        noteLost(name)
    }
    func setAside<V>(_ key: SettingKey<V>) { setAside(storageKey(key)) }
    func noteLost(_ name: String) {
        var lost = defaults.dictionary(forKey: Self.lostKey) ?? [:]
        lost[name] = (Date().timeIntervalSince1970 * 1000).rounded()
        defaults.set(lost, forKey: Self.lostKey)
    }
    /// When one of these last turned out to be unreadable, in milliseconds. Names of settings, or whole storage names.
    func lostAt(_ names: [String]) -> Double? {
        guard let lost = defaults.dictionary(forKey: Self.lostKey) as? [String: Double], !lost.isEmpty else { return nil }
        return names.flatMap { [$0, "harbor.g.\($0)", "harbor.p.\(activeProfileID).\($0)"] }.compactMap { lost[$0] }.max()
    }

    /// A setting of any profile, open or not.
    func value<V>(_ key: SettingKey<V>, of profile: String) -> V {
        if profile == activeProfileID { return self[key] }
        return defaults.data(forKey: "harbor.p.\(profile).\(key.name)").flatMap { try? JSONDecoder().decode(Box<V>.self, from: $0).v } ?? key.defaultValue
    }
    func set<V>(_ key: SettingKey<V>, _ value: V, of profile: String) {
        if profile == activeProfileID { self[key] = value; return }
        if takesTheYesBack(key, value, of: profile) { self[.torrentYes] = false }
        if let data = try? JSONEncoder().encode(Box(v: value)) { defaults.set(data, forKey: "harbor.p.\(profile).\(key.name)") }
    }

    // MARK: Profiles

    var activeProfile: Profile { profiles.first { $0.id == activeProfileID } ?? profiles[0] }

    /// Whose profile it was that was deleted while it was open. Until somebody says who is watching now, the profile in its
    /// place is only a stand-in: it may have a PIN that nobody typed (BUG 253). Kept over a restart.
    enum Gone: String { case child, grownUp }
    private(set) var openProfileGone: Gone? {
        get { _ = revision; return defaults.string(forKey: Self.goneKey).flatMap(Gone.init) }
        set { defaults.set(newValue?.rawValue, forKey: Self.goneKey); revision &+= 1 }
    }
    static let goneKey = "harbor.openProfileGone"
    /// Whether it is a child who sits in front of the TV.
    var isChildWatching: Bool { openProfileGone.map { $0 == .child } ?? activeProfile.isKid }

    /// Profiles whose PIN is on another device, and whether they were in use here before (BUG 547, part B). See ArrivedLock.swift.
    var arrivedLocked: [String: Bool] {
        get {
            _ = revision
            let held = defaults.dictionary(forKey: Self.arrivedKey) as? [String: Bool] ?? [:]
            return held.isEmpty ? held : held.filter { row in profiles.contains { $0.id == row.key } }
        }
        set {
            guard newValue != arrivedLocked else { return }
            defaults.set(newValue.isEmpty ? nil : newValue, forKey: Self.arrivedKey)
            revision &+= 1
        }
    }
    static let arrivedKey = "harbor.profiles.arrivedLocked"

    /// Who came from another device without a grown-up's PIN behind them and still has to be let in here, and whose PINs don't
    /// count for that (BUG 882). See ArrivedLock.swift.
    var unproven: [String: [String]] {
        get {
            _ = revision
            // One mark that can't be read still is one, and takes no other with it.
            let held = (defaults.dictionary(forKey: Self.unprovenKey) ?? [:]).mapValues { $0 as? [String] ?? [] }
            return held.isEmpty ? held : held.filter { row in profiles.contains { $0.id == row.key } }
        }
        set {
            guard newValue != unproven else { return }
            defaults.set(newValue.isEmpty ? nil : newValue, forKey: Self.unprovenKey)
            revision &+= 1
        }
    }
    static let unprovenKey = "harbor.profiles.unproven"

    /// Somebody chose this one. One that is locked opens for nobody: `ArrivedLockView` unlocks it first.
    func switchProfile(to id: String) {
        guard profiles.contains(where: { $0.id == id }), !isShut(id), !asks(id) else { return }
        isProven(id)
        if openProfileGone != nil { openProfileGone = nil }
        open(id)
    }

    private func open(_ id: String) {
        guard id != activeProfileID else { return }
        activeProfileID = id
        defaults.set(id, forKey: "harbor.activeProfile")
        lock.lock(); cache.removeAll(); lock.unlock()
        revision &+= 1
        NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
    }

    @discardableResult
    func addProfile(name: String, isKid: Bool = false, avatar: String = "person.fill", locked: Bool = false, isProven: Bool = true) -> Profile {
        let profile = Profile(id: UUID().uuidString.lowercased(), name: name, colorIndex: profiles.count, avatar: avatar, isKid: isKid)
        // First, so that it is never saved without its lock (BUG 738).
        if locked { defaults.set(arrivedLocked.merging([profile.id: false]) { $1 }, forKey: Self.arrivedKey); revision &+= 1 }
        if !isProven { defaults.set(unproven.merging([profile.id: []]) { $1 }, forKey: Self.unprovenKey); revision &+= 1 }
        profiles.append(profile)
        persistProfiles()
        return profile
    }

    func updateProfile(_ profile: Profile) {
        guard let index = profiles.firstIndex(where: { $0.id == profile.id }) else { return }
        if profiles[index].pin != profile.pin { GrownUpPin.forgetNew(profile.id); LastPin.forgetGone(profile.id); forgetPinStamp(profile.id) }
        if profiles[index].isKid != profile.isKid { LastPin.forgetWaiting(profile.id) }
        let wasKid = activeProfile.isKid, hadPin = !profiles[index].pin.isEmpty
        // A grown-up's own source filter would hide nearly everything from a child. The other wishes stay (BUG 726).
        if profile.isKid, !profiles[index].isKid { set(.streamActiveFilterID, "", of: profile.id) }
        profiles[index] = profile
        persistProfiles()
        pinChanged(profile, had: hadPin)
        LastPin.letGo()
        closeIfNowAChild(wasKid)
    }

    func deleteProfile(id: String) {
        guard profiles.count > 1, let index = profiles.firstIndex(where: { $0.id == id }) else { return }
        let wasChild = isChildWatching, isKid = profiles[index].isKid, grownUp = GrownUpPin.behind
        profiles.remove(at: index)
        let prefix = "harbor.p.\(id)."
        for key in defaults.dictionaryRepresentation().keys where key.hasPrefix(prefix) || key.hasPrefix(Self.aside + prefix) { defaults.removeObject(forKey: key) }
        SublingStorage.forgetSignIn(profile: id)
        persistProfiles()
        LastPin.forgetGone(id); LastPin.forgetWaiting(id); LastPin.letGo(); forgetPinStamp(id)
        if activeProfileID == id {
            // One that is alone and has no PIN is nobody else's.
            openProfileGone = profiles.count > 1 || !profiles[0].pin.isEmpty ? (wasChild ? .child : .grownUp) : nil
            open(profiles[0].id)
            // What it had open lies in windows of its own, above "Who's watching?".
            Task { @MainActor in AppGates.closeWhatIsOpen(); AppLock.shared.giveWay() }
        }
        CustomListsStore.forget(profile: id)
        GrownUpPin.forgetNew(id)
        Task { @MainActor in
            let sync = TVCloudHome.shared.sync
            if isKid { sync.childChanges(id, with: grownUp) }
            sync.profileDeleted(id)
        }
    }

    /// Takes in the profiles of a backup whose values were just written: the same ids are updated, new ones added.
    func adopt(_ incoming: [Profile]) {
        let wasKid = activeProfile.isKid
        for profile in incoming {
            if let index = profiles.firstIndex(where: { $0.id == profile.id }) {
                if profiles[index].pin != profile.pin { LastPin.forgetGone(profile.id) }
                profiles[index] = profile
            } else { profiles.append(profile) }
        }
        persistProfiles()
        for profile in incoming where !profile.pin.isEmpty { pinChanged(profile, had: true) }
        lock.lock(); cache.removeAll(); lock.unlock()
        moveToStudio()
        revision &+= 1
        closeIfNowAChild(wasKid)
    }

    /// The open profile itself was made a child's, here or on another device: what a grown-up started ends (BUG 700).
    private func closeIfNowAChild(_ wasKid: Bool) {
        guard !wasKid, activeProfile.isKid else { return }
        Task { @MainActor in AppGates.closeWhatIsOpen(); AppGates.childIsIn() }
    }

    private func persistProfiles() {
        if let data = try? JSONEncoder().encode(profiles) { defaults.set(data, forKey: Self.profilesKey) }
    }

    /// A cache-file name unique to the active profile, for `DiskCache.data`.
    func profileFile(_ name: String) -> String { "\(activeProfileID)-\(name)" }
}

extension Notification.Name {
    /// Posted after the active profile changes; stores reload their per-profile data.
    static let harborProfileChanged = Notification.Name("harbor.profileChanged")
    /// Posted when the open profile was made a child's.
    static let harborNowAChild = Notification.Name("harbor.nowAChild")
    /// Posted when the Stremio session, the installed addons or an API key changes, so rows refetch.
    static let harborSourcesChanged = Notification.Name("harbor.sourcesChanged")
    /// Posted when library or watch progress changes.
    static let harborLibraryChanged = Notification.Name("harbor.libraryChanged")
}

// MARK: - Core keys shared across features

extension SettingKey where Value == String {
    /// Free TMDB API key (v3) or v4 read token. Empty uses Cinemeta only.
    static let tmdbKey = SettingKey("keys.tmdb", default: "")
    static let rpdbKey = SettingKey("keys.rpdb", default: "")
    static let omdbKey = SettingKey("keys.omdb", default: "")
    static let fanartKey = SettingKey("keys.fanart", default: "")
    static let mdblistKey = SettingKey("keys.mdblist", default: "")
    /// ISO 3166-1 region for theatrical windows and "Watch on" chips.
    static let region = SettingKey("general.region", default: Locale.current.region?.identifier ?? "US")
    /// ISO 639-1 language for metadata.
    static let metadataLanguage = SettingKey("general.metadataLanguage", default: Locale.current.language.languageCode?.identifier ?? "en")
    /// Theme preset id (see `HarborTheme.presets`).
    static let themeID = SettingKey("appearance.theme", default: HarborTheme.studio.id)
    /// The viewer's own accent (see `HarborAccent`); empty uses the theme's.
    static let accentID = SettingKey("appearance.accent", default: "")
}

extension SettingKey where Value == [String] {
    /// Preferred audio languages, best first (ISO 639-1).
    static let audioLanguages = SettingKey("languages.audio", default: [Locale.current.language.languageCode?.identifier ?? "en"])
    /// "Languages I understand", best first. Until somebody sets it the audio languages count (`languagesIUnderstand`).
    static let myLanguages = SettingKey("languages.mine", default: [String]())
    static let languagesBefore = SettingKey("languages.before", default: [String]())
    /// Preferred subtitle languages, best first (ISO 639-1).
    static let subtitleLanguages = SettingKey("languages.subtitles", default: [Locale.current.language.languageCode?.identifier ?? "en"])
}

extension SettingKey where Value == Bool {
    static let onboardingDone = SettingKey("general.onboardingDone", default: false, scope: .global)
    /// Ask who's watching when Pier opens. This Apple TV's own.
    static let askWhoAtLaunch = SettingKey("general.askWhoAtLaunch", default: true, scope: .global)
    /// Show adult addons and adult catalog content.
    static let showAdult = SettingKey("general.showAdult", default: false)
    static let reduceMotion = SettingKey("appearance.reduceMotion", default: false)
    /// The one-time move from the old standard theme to Studio has happened for this profile.
    static let themeStudioMoved = SettingKey("appearance.themeStudioMoved", default: false)
    /// A black background under any theme, for OLED screens.
    static let pureBlack = SettingKey("appearance.pureBlack", default: false)
    /// Blur an episode's picture until it is started, against spoilers. The iPhone's "Blur unwatched episodes" (`pref|hideSpoilers`).
    static let blurUnwatchedEpisodes = SettingKey("appearance.blurUnwatchedEpisodes", default: false)
}
