import CryptoKit
import Foundation
import Observation
import SwiftUI

/// What a kid profile is for: how old they are and what they can open.
struct KidSettings: Codable, Hashable {
    /// One of `KidsGate.ages`.
    var age = 7
    var canSearch = false
    var canOpenLibrary = false
    /// Minutes a day; nil means no limit.
    var dailyMinutes: Int?

    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        age = try c.decodeIfPresent(Int.self, forKey: .age) ?? 7
        canSearch = try c.decodeIfPresent(Bool.self, forKey: .canSearch) ?? false
        canOpenLibrary = try c.decodeIfPresent(Bool.self, forKey: .canOpenLibrary) ?? false
        dailyMinutes = try c.decodeIfPresent(Int.self, forKey: .dailyMinutes)
    }
}

/// Someone who uses Harbor on this phone. Each has their own settings, accounts, library and history.
struct Profile: Codable, Hashable, Identifiable {
    var id: String
    var name: String
    var colorIndex = 0
    /// What a profile shows until somebody picks a picture for it.
    static let plainAvatar = "person.fill"
    /// An SF Symbol name or an emoji.
    var avatar = Profile.plainAvatar
    var kid: KidSettings?

    var isKid: Bool { kid != nil }
    var color: Color { Self.avatarColors[abs(colorIndex) % Self.avatarColors.count] }

    static let avatarColors: [Color] = [
        Color(red: 0.94, green: 0.50, blue: 0.20), Color(red: 0.36, green: 0.62, blue: 0.96),
        Color(red: 0.48, green: 0.78, blue: 0.46), Color(red: 0.74, green: 0.58, blue: 0.98),
        Color(red: 0.95, green: 0.42, blue: 0.52), Color(red: 0.96, green: 0.80, blue: 0.36),
        Color(red: 0.35, green: 0.80, blue: 0.80), Color(red: 0.72, green: 0.72, blue: 0.76),
    ]
}

/// The people on this phone and who is watching now.
@MainActor
@Observable
final class ProfileStore {
    static let shared = ProfileStore()

    private(set) var profiles: [Profile]
    private(set) var activeID: String
    /// Goes up on every switch, so the app can build its screens again from the new person's stores.
    private(set) var generation = 0
    /// The "Who's watching?" screen covers the app.
    var isPicking = false { didSet { if !isPicking { mayLeave = false } } }
    /// A grown-up's PIN let this kid out, until the picker closes or the app is left.
    var mayLeave = false
    var asksAtLaunch: Bool { didSet { d.set(asksAtLaunch, forKey: "harbor.profiles.askAtLaunch") } }
    private(set) var pinIDs: Set<String> = []
    /// Grown-ups made a child's on another device while theirs is the last PIN here, by profile. (What was done to a child there
    /// is asked: `CloudSync.questions`.)
    private(set) var waiting: [String: Waiting] = [:]
    /// Whose PIN was taken away on another device while it keeps a child in here: a profile, or `parental`.
    private(set) var pinsGone: Set<String> = []
    /// Came with the account, where their PIN is on another device, and nobody was let in here yet: true for one that was in use
    /// here before it was joined (BUG 547). A child's opens, but what a grown-up decides stays shut.
    private(set) var arrivedLocked: [String: Bool] = [:]
    /// Who nobody said yes to here yet, and whose PINs don't count for that. See UnprovenProfiles.swift.
    private(set) var unproven: [String: [String]] = [:]

    @ObservationIgnored private let d = UserDefaults.standard
    static let key = "harbor.profiles"
    /// Started before the phone was first unlocked, so who is on it wasn't known.
    @ObservationIgnored private var startedLocked: Bool

    private init() {
        startedLocked = !Storage.isUnlocked
        let stored = Self.stored(d)
        // Everything saved before there were profiles belongs to the first one.
        let all = stored.isEmpty ? [Profile(id: ProfileSpace.firstID, name: "Me")] : stored
        profiles = all
        let wanted = d.string(forKey: ProfileSpace.activeKey) ?? all[0].id
        let active = all.contains { $0.id == wanted } ? wanted : all[0].id
        activeID = active
        if wanted != active { d.set(active, forKey: ProfileSpace.activeKey) }
        asksAtLaunch = d.object(forKey: "harbor.profiles.askAtLaunch") as? Bool ?? true
        noteLocks()
        noteWaiting()
        isPicking = all.count > 1 && (asksAtLaunch || pinIDs.contains(active)) || isShut(active) || unproven[active] != nil
        #if DEBUG
        if d.bool(forKey: "debugNoPicker") { isPicking = false }
        #endif
    }

    /// The saved people. A list that can't be read whole is kept, and what can be read of it is used: a person missing
    /// here would lose their library.
    static func stored(_ d: UserDefaults) -> [Profile] {
        guard let data = d.data(forKey: key) else { return [] }
        let good = key + ".good"
        guard let read = Salvage.read([Profile].self, data, good: d.data(forKey: good)) else {
            d.set(data, forKey: key + ".unreadable")
            return []
        }
        if read.isWhole {
            if d.data(forKey: good) != data { d.set(data, forKey: good) }
        } else {
            d.set(data, forKey: key + ".unreadable")
            if let saved = try? JSONEncoder().encode(read.value) { d.set(saved, forKey: key) }
        }
        return read.value
    }

    var active: Profile { profiles.first { $0.id == activeID } ?? profiles[0] }
    /// What the person watching may do, when they are a kid.
    var kid: KidSettings? { active.kid }
    var hasSeveral: Bool { profiles.count > 1 }

    // MARK: Switching

    /// Leaving a kid's profile takes a grown-up's PIN when there is one, whichever way in.
    func needsGrownUp(for id: String) -> Bool { active.isKid && id != activeID && hasGrownUpPin && !mayLeave }

    /// `parent`: a grown-up's PIN was just given.
    func switchTo(_ id: String, parent: Bool = false) {
        guard profiles.contains(where: { $0.id == id }), parent || !needsGrownUp(for: id), !asks(id) else { return }
        isProven(id)
        guard id != activeID else { isPicking = false; return }
        let wasChild = active.isKid
        PlayerPresenter.shared.closeNow()
        LibraryStore.shared.flush()
        MangaStore.shared.flush()
        d.set(id, forKey: ProfileSpace.activeKey)
        activeID = id
        reopenStores()
        generation += 1
        isPicking = false
        NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
        NotificationsStore.shared.personChanged(wasChild: wasChild)
    }

    /// Someone just added on "Who's watching?" is the one watching now, with a PIN or without (BUG 579). Whoever adds somebody
    /// there was asked for a grown-up's PIN on the way in, so it isn't asked for again: also not one that was only set just now.
    func letIn(_ id: String) { switchTo(id, parent: true) }

    /// The app was started before the phone was first unlocked, when none of its files could be opened. They can be now.
    func openAgain() {
        guard Storage.isUnlocked, startedLocked || Storage.canOpenAgain else { return }
        if startedLocked {
            startedLocked = false
            let stored = Self.stored(d)
            if !stored.isEmpty {
                profiles = stored
                let wanted = d.string(forKey: ProfileSpace.activeKey)
                activeID = stored.first { $0.id == wanted }?.id ?? stored[0].id
                if wanted != activeID { d.set(activeID, forKey: ProfileSpace.activeKey) }
                asksAtLaunch = d.object(forKey: "harbor.profiles.askAtLaunch") as? Bool ?? true
                noteLocks()
                noteWaiting()
                isPicking = stored.count > 1 && (asksAtLaunch || pinIDs.contains(activeID)) || isShut(activeID) || unproven[activeID] != nil
            }
        }
        // These are everybody's, so a change of person doesn't open them.
        MangaExtensionStore.shared.openAgain()
        SportsFavoritesStore.shared.openAgain()
        LiveTVStore.shared.openAgain()
        LiveVodStore.shared.openAgain()
        LiveReminders.shared.openAgain()
        MediaServerStore.shared.openAgain()
        DownloadStore.shared.openAgain()
        MangaDownloads.shared.openAgain()
        reopenStores()
        generation += 1
        NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
    }

    /// Every store that belongs to a person, opened again for the one watching now.
    private func reopenStores() {
        AppSettings.useActiveProfile()
        ThemeStore.useActiveProfile()
        HomeRailsStore.useActiveProfile()
        MenuStore.useActiveProfile()
        AddonStore.useActiveProfile()
        DebridStore.useActiveProfile()
        StremioAccount.useActiveProfile()
        TraktStore.useActiveProfile()
        SimklStore.useActiveProfile()
        MALStore.useActiveProfile()
        LetterboxdStore.useActiveProfile()
        AniListStore.useActiveProfile()
        AniListLibrary.useActiveProfile()
        AudiobookPlayer.useActiveProfile()   // first: it sends the last place through the old profile's server
        BookStore.useActiveProfile()
        OwnServerStore.useActiveProfile()   // before manga, which lists its sources
        ForeignAddons.useActiveProfile()
        FreeLibraryStore.useActiveProfile()
        VideoSites.useActiveProfile()
        MangaStore.useActiveProfile()
        MangaTracking.useActiveProfile()
        MangaUpdates.useActiveProfile()
        MangaPicks.useActiveProfile()
        ListsStore.useActiveProfile()
        OwnChannelStore.useActiveProfile()
        RadioStore.useActiveProfile()
        CalendarModel.useActiveProfile()
        AutoDownloads.useActiveProfile()
        LibraryStore.useActiveProfile()
        BrowseTasteStore.useActiveProfile()
        PlayerPresenter.shared.reporter = LibraryStore.shared
        SublingRuntime.useActiveProfile()
        SublingPairs.shared.refresh()
    }

    // MARK: Changing people

    /// Settings a new profile starts with, taken from whoever is watching.
    private static let startingFiles = ["addons.json", "manga-servers.json"]
    private static let personalKeys = ["stremio.", "trakt.", "simkl.", "mal.", "anilist.", "manga.", "discover.", "search.",
                                       "library.", "parental.", "harbor.", "notifications.", "sports.", "debug", "tmdbKey",
                                       "streamingServerURL"]

    @discardableResult
    func add(_ draft: Profile) -> Profile {
        var profile = draft
        profile.id = UUID().uuidString.lowercased()
        let from = ProfileSpace.current, to = ProfileSpace(id: profile.id)
        for name in Self.settingNames where !(profile.isKid && Self.filterNames.contains(name)) {
            if let value = from.defaults.object(forKey: name) { to.defaults.set(value, forKey: name) }
        }
        to.defaults.set(true, forKey: "hasOnboarded")
        for file in Self.startingFiles {
            try? FileManager.default.copyItem(at: Storage.url(from.file(file)), to: Storage.url(to.file(file)))
        }
        MangaPasswords(space: from).copy(to: to)
        if !profile.isKid { DebridKeys.copy(from: DebridKeys.space(of: from, isKid: active.isKid, among: profiles), to: to) }
        SublingFiles.start(to, from: from)
        profiles.append(profile)
        sync.profileMade(profile.id, with: grownUpBehind)
        save()
        return profile
    }

    /// A profile made on another device. It starts like a new one there, not with the settings of whoever is watching here.
    func addArrived(_ draft: Profile, locked: Bool = false, isProven: Bool = true) -> Profile {
        var profile = draft
        profile.id = UUID().uuidString.lowercased()
        ProfileSpace(id: profile.id).defaults.set(true, forKey: "hasOnboarded")
        SublingFiles.splitBefore(ProfileSpace(id: profile.id))
        // First, so that it is never saved without its lock (BUG 738).
        if locked { d.set(arrivedLocked.merging([profile.id: false]) { $1 }, forKey: Self.arrivedKey) }
        if !isProven { keepUnproven(unproven.merging([profile.id: []]) { $1 }) }
        profiles.append(profile)
        save()
        if locked { noteLocks() }
        return profile
    }

    /// A grown-up's own source filter would hide nearly everything from a child, who can't turn it off (BUG 726).
    private static let filterNames = ["streamFilters", "activeStreamFilter"]
    /// Only the filter: the wishes for quality, language and size stay.
    private func dropFilter(of id: String) {
        if id == activeID { AppSettings.shared.activeStreamFilter = "" } else { ProfileSpace(id: id).defaults.removeObject(forKey: "activeStreamFilter") }
    }
    /// A grown-up turned it off for the child who is watching.
    func turnOffChildsFilter() { if active.isKid { dropFilter(of: activeID) } }

    /// The names `AppSettings`, the theme, the Home rows and the manga reader save under.
    private static let settingNames: [String] = {
        let settings = Mirror(reflecting: AppSettings.shared).children.compactMap(\.label)
            .map { $0.hasPrefix("_") ? String($0.dropFirst()) : $0 }
        return (settings + ["themePreset", "themeCustom", "themePresetAccentBaseline", "themeStudioMoved", LibraryLook.key, "homeRails.classic", "homeRails.streaming", "homeRails.services",
                            "homeRails.region", "reduceMotion", "homeRows", AddonStore.offKey, "detail.hidesWatched", "manga.usesMangaDex", "manga.readerPrefs"])
            .filter { name in name == "manga.usesMangaDex" || name == "manga.readerPrefs" || !personalKeys.contains { name.hasPrefix($0) } }
    }()

    /// Changed here, by hand. Nothing of one that is shut: its page may have been open already when the lock came.
    func update(_ profile: Profile) {
        guard let i = profiles.firstIndex(where: { $0.id == profile.id }), !isShut(profile.id), !asks(profile.id) else { return }
        if profiles[i].kid?.age != profile.kid?.age { sync.childChanges(profile.id, with: grownUpBehind) }
        put(profile)
    }
    private var sync: CloudSync { PhoneCloudHome.shared.sync }

    private func put(_ profile: Profile) {
        guard let i = profiles.firstIndex(where: { $0.id == profile.id }) else { return }
        let before = profiles[i].kid?.age, wasChild = profiles[i].isKid
        // What a grown-up was watching isn't for the child this one is from now on (BUG 700). First, so its place is still saved as theirs.
        if profile.id == activeID, profile.isKid, !profiles[i].isKid {
            PlayerPresenter.shared.closeNow()
            AudiobookPlayer.useActiveProfile()
            RadioStore.player.personChanged()
        }
        if profile.isKid, !profiles[i].isKid { dropFilter(of: profile.id) }
        profiles[i] = profile
        save()
        // Decided here, so nothing waits any more.
        if before != profile.kid?.age { wait(profile.id, for: nil) }
        letGoneGo()
        if profile.id == activeID, profile.isKid { TogetherStore.shared.leaveForChild() }
        if profile.id == activeID, profile.isKid != wasChild {
            ThemeStore.shared.personChanged()
            // The calendar holds what add-ons marked 18+ said about a show, and reminders are made from it.
            AddonStore.shared.forgetMeta()
            CalendarModel.useActiveProfile()
            NotificationsStore.shared.personChanged(wasChild: wasChild)
        }
    }

    /// The first profile holds what the phone had before, so it stays.
    func canDelete(_ id: String) -> Bool { id != ProfileSpace.firstID && profiles.contains { $0.id == id } }

    func delete(_ id: String) {
        guard canDelete(id) else { return }
        let wasOpen = id == activeID, isKid = profiles.contains { $0.id == id && $0.isKid }, grownUp = grownUpBehind
        if wasOpen { switchTo(ProfileSpace.firstID, parent: true) }
        profiles.removeAll { $0.id == id }
        save()
        // Nobody has said yet who is watching now, and the first profile may have a PIN.
        if wasOpen { isPicking = hasSeveral || hasPin(activeID) }
        openArrived(id)
        isProven(id)
        setPin(nil, for: id)
        wait(id, for: nil)
        letGoneGo()
        let space = ProfileSpace(id: id)
        for name in ["stremio.authKey", "trakt.session", "trakt.clientId", "trakt.clientSecret", "simkl.session", "simkl.clientId",
                     "mal.session", "mal.clientId", "anilist.session", "anilist.clientId"] {
            Keychain.set(nil, for: name.hasPrefix("stremio") ? space.vault(name) : "tracker." + space.vault(name))
        }
        DebridKeys.forget(space)
        ForeignAddons.forgetSecrets(of: space)
        MangaPasswords(space: space).forgetAll()
        SublingSignIn.forget(space)
        UserDefaults.standard.removePersistentDomain(forName: space.suite)
        Storage.remove("Profiles/\(id)")
        if isKid { sync.childChanges(id, with: grownUp) }
        sync.profileDeleted(id)
    }

    private func save() {
        if let data = try? JSONEncoder().encode(profiles) { d.set(data, forKey: Self.key) }
    }

    // MARK: What another device did to a child, or to the grown-up whose PIN keeps it in (BUG 547, 603)

    /// `age`: the new one, nil when it is no longer a child's profile. `account`: whose sync it came with.
    struct Waiting: Codable, Equatable { var age: Int?, account: String? }
    static let parental = "parental"
    private static let waitingKey = "harbor.profiles.waiting", goneKey = "harbor.profiles.pinsGone", hintKey = "harbor.profiles.parentPinHint"

    func noteWaiting() {
        waiting = d.data(forKey: Self.waitingKey).flatMap { try? JSONDecoder().decode([String: Waiting].self, from: $0) } ?? [:]
        // An older Pier let a child's looser limits wait here. They stay as they are here.
        waiting = waiting.filter { row in profiles.contains { $0.id == row.key && !$0.isKid } }
        pinsGone = ids(Self.goneKey)
    }
    private func wait(_ id: String, for change: Waiting?) {
        guard waiting[id] != change else { return }
        waiting[id] = change
        d.set(try? JSONEncoder().encode(waiting), forKey: Self.waitingKey)
    }

    /// A profile as another device has it now. With a grown-up's PIN here, a child's looser limits only come in with `isAllowed`;
    /// stricter ones hold at once.
    func arrived(_ profile: Profile, age: Int?, account: String?, isAllowed: Bool = false) {
        guard let before = profiles.first(where: { $0.id == profile.id }) else { return }
        var next = profile
        if let kid = before.kid, !isAllowed, hasGrownUpPin, age.map({ $0 > kid.age }) ?? true {
            next.kid = kid
            put(next)
            return
        }
        // A grown-up made a child's profile there: with the last PIN gone that way, nothing would keep the limits on.
        if let age, !before.isKid, hasPin(before.id), isLastPin(before.id) {
            next.kid = nil
            put(next)
            wait(next.id, for: Waiting(age: age, account: account))
            return
        }
        if let age {
            // The other limits stay this phone's own.
            next.kid = before.kid ?? KidSettings()
            next.kid?.age = age
        } else {
            next.kid = nil
        }
        put(next)
        wait(next.id, for: nil)
        if next.isKid, !before.isKid { noteChildArrived() }
    }

    /// What the account's other devices are told: they know their own change, and the limits kept here are no news to them.
    func sharedAge(of profile: Profile, account: String?) -> Int? {
        if let change = waiting[profile.id], change.account == account { return change.age }
        return profile.kid?.age
    }

    /// Something from another device waits for a grown-up's PIN.
    func hasWaiting(_ profile: Profile) -> Bool { waiting[profile.id] != nil || limitsQuestion(profile.id) != nil || (profile.isKid && !pinsGone.isEmpty) }
    /// What the profile's page says about it. A PIN that goes is named, also with its whole profile, and what follows from it.
    func waitingNote(_ profile: Profile) -> String {
        guard hasGrownUpPin else { return "Changed on another device. Use it here." }
        guard profile.isKid, !pinsGone.isEmpty, waiting[profile.id] == nil, limitsQuestion(profile.id) == nil else {
            return "Changed on another device. Enter the parent PIN to use it here."
        }
        let isOneLeft = profiles.contains { !$0.isKid && hasPin($0.id) && !pinsGone.contains($0.id) }
            || (ParentalStore.shared.hasPin && !pinsGone.contains(Self.parental))
        let removed = profiles.first { pinsGone.contains($0.id) && sync.isRemovedElsewhere($0.id) }
        return (removed.map { "\($0.name)'s profile was removed on another device. Enter its PIN to remove it here too." }
            ?? "The parent PIN was removed on another device. Enter it to remove it here too.") + (isOneLeft ? "" : " Then nobody needs a PIN to change the limits.")
    }
    /// Another device loosened this child. Whether one that was removed there goes here too is only asked by `ElsewhereNews`.
    private func limitsQuestion(_ id: String) -> ChildQuestion? { sync.questions.first { $0.id == id && $0.change != .gone } }

    /// A grown-up's PIN was just given: what waited holds from now on.
    func useWaiting(for id: String) {
        if let change = waiting[id], var profile = profiles.first(where: { $0.id == id }) {
            if let age = change.age {
                var kid = profile.kid ?? KidSettings()
                kid.age = age
                profile.kid = kid
            } else { profile.kid = nil }
            put(profile)
            wait(id, for: nil)
        }
        if let question = limitsQuestion(id) { sync.use(question, with: grownUpBehind) }
        dropGone()
    }

    /// True when a PIN taken away on another device stays for now: it is the last one that keeps a child's limits on here.
    func keepsGonePin(_ id: String) -> Bool {
        guard isLastPin(id) else { return false }
        if !pinsGone.contains(id) { pinsGone.insert(id) }
        keep(pinsGone, Self.goneKey)
        return true
    }
    /// True when a profile deleted on another device stays for now, because its PIN is that last one.
    func keepsDeleted(_ id: String) -> Bool { hasPin(id) && profiles.contains { $0.id == id && !$0.isKid } && keepsGonePin(id) }
    /// No other grown-up's PIN that stays keeps a child's limits on here.
    private func isLastPin(_ id: String) -> Bool {
        profiles.contains { $0.isKid && $0.id != id }
            && !profiles.contains { !$0.isKid && $0.id != id && hasPin($0.id) && !pinsGone.contains($0.id) && waiting[$0.id] == nil }
            && (id == Self.parental || !ParentalStore.shared.hasPin || pinsGone.contains(Self.parental))
    }
    /// It was set anew, or taken away here.
    func forgetGonePin(_ id: String) {
        guard pinsGone.contains(id) else { return }
        pinsGone.remove(id)
        keep(pinsGone, Self.goneKey)
    }
    private func dropGone() {
        for id in pinsGone {
            if id == Self.parental { ParentalStore.shared.removePin() } else { _ = putPin(nil, for: id) }
        }
    }
    /// Without a child here there is nothing left to keep.
    private func letGoneGo() {
        guard !profiles.contains(where: \.isKid) else { return }
        dropGone()
        if let next = profiles.first(where: { waiting[$0.id] != nil }) { useWaiting(for: next.id) }
    }

    /// A child's profile came from another device and no grown-up has a PIN here.
    func noteChildArrived() {
        if !hasGrownUpPin, d.string(forKey: Self.hintKey) == nil { d.set("due", forKey: Self.hintKey) }
    }
    /// Whether Profiles says so now. Once on this device.
    func takesPinHint() -> Bool {
        guard d.string(forKey: Self.hintKey) == "due", !hasGrownUpPin, profiles.contains(where: \.isKid) else { return false }
        d.set("said", forKey: Self.hintKey)
        return true
    }

    // MARK: PINs

    /// Where the scrambled PINs are kept. Tests bring their own, because a build that isn't signed has no Keychain.
    struct PinVault {
        var get: (String) -> String? = { Keychain.get($0) }
        /// It is there, but can't be read now.
        var isOutOfReach: (String) -> Bool = { Keychain.isOutOfReach($0) }
        /// False when it wasn't kept; what was there before still is.
        var set: (String?, String) -> Bool = { Keychain.replace($0, for: $1) }
        var parental: @MainActor () -> String? = { ParentalStore.shared.record }
    }
    @ObservationIgnored var pins = PinVault()

    private static func pinName(_ id: String) -> String { "profile.pin.\(id)" }

    func hasPin(_ id: String) -> Bool { pinIDs.contains(id) }

    /// Whose PIN was kept here, outside the Keychain. A phone set up from a backup brings this along but not always the
    /// PIN itself, and a profile whose PIN went missing must not stand open.
    private static let lockedKey = "harbor.profiles.locked"
    /// Lost its PIN before there was a parental one. Whoever sets that now may be the child.
    private static let aloneKey = "harbor.profiles.lockedAlone"
    private func ids(_ key: String) -> Set<String> { Set(d.stringArray(forKey: key) ?? []) }
    private func keep(_ ids: Set<String>, _ key: String) { if ids != self.ids(key) { d.set(ids.sorted(), forKey: key) } }

    /// Finds out who is locked: a PIN that is here, one that can't be read now, and one that should be here.
    func noteLocks() {
        let marked = ids(Self.lockedKey), had = Set(profiles.map(\.id).filter { isKept($0) || marked.contains($0) })
        arrivedLocked = (d.dictionary(forKey: Self.arrivedKey) as? [String: Bool] ?? [:]).filter { row in profiles.contains { $0.id == row.key } }
        // One mark that can't be read still is one, and takes no other with it.
        unproven = (d.dictionary(forKey: Self.unprovenKey) ?? [:]).mapValues { $0 as? [String] ?? [] }
        pinIDs = had.union(profiles.filter { !$0.isKid && arrivedLocked[$0.id] != nil }.map(\.id))
        // Before the first unlock the settings can read as empty: nothing is written over them then.
        if !startedLocked { keep(marked.union(had), Self.lockedKey) }
    }

    // MARK: Locked by a PIN that is on another device (BUG 547, part B)

    func keepUnproven(_ all: [String: [String]]) {
        guard all != unproven else { return }
        d.set(all.isEmpty ? nil : all, forKey: Self.unprovenKey)
        unproven = all
    }

    static let arrivedKey = "harbor.profiles.arrivedLocked"
    private func keepArrived(_ all: [String: Bool]) {
        guard all != arrivedLocked else { return }
        d.set(all.isEmpty ? nil : all, forKey: Self.arrivedKey)
        noteLocks()
    }
    /// A grown-up's that nobody was let into yet: it opens only by one of the ways in `ArrivedLockSheet`. A PIN it had on this phone
    /// before counts for nothing until then, and is its own again after signing out.
    func isShut(_ id: String) -> Bool { arrivedLocked[id] != nil && profiles.contains { $0.id == id && !$0.isKid } }
    /// A child is watching, and the grown-up's PIN that keeps it in is on another device.
    var needsWayOut: Bool { wayOutOwner != nil }
    /// Whose lock lets this child out: its own, else that of another profile, which keeps all children in (BUG 686).
    var wayOutOwner: Profile? {
        guard active.isKid, !canCheckGrownUpPin else { return nil }
        let locked = profiles.filter { arrivedLocked[$0.id] != nil }
        return locked.first { $0.id == activeID } ?? locked.first(where: \.isKid) ?? locked.first
    }
    /// The open profile is a grown-up's in use here, and grown-ups have their PINs on other devices only. It may get one here,
    /// which then keeps the children in.
    private var isGrownUpWithoutPin: Bool {
        !active.isKid && !hasPin(activeID) && !arrivedLocked.isEmpty && !ParentalStore.shared.hasPin
            && !profiles.contains { !$0.isKid && hasPin($0.id) && !isShut($0.id) }
    }

    func lockArrived(_ id: String, wasHere: Bool) {
        guard arrivedLocked[id] == nil, profiles.contains(where: { $0.id == id }) else { return }
        keepArrived(arrivedLocked.merging([id: wasHere]) { $1 })
        guard isShut(id), id == activeID else { return }
        PlayerPresenter.shared.closeNow()
        isPicking = true
    }
    func openArrived(_ id: String) {
        keepArrived(arrivedLocked.filter { $0.key != id })
        forgetLoss(id)
    }
    /// Signed out: what this phone had before is its own again. The others came with the account and stay locked.
    func openOwn() { keepArrived(arrivedLocked.filter { !$0.value }) }
    /// Who was locked because sync lost what it knew (BUG 882), see `asks`. Until somebody was let in: signing out alone doesn't tell.
    static let lossKey = "harbor.profiles.lockedByLoss"
    var lockedByLoss: [String] { d.stringArray(forKey: Self.lossKey) ?? [] }
    func waitsAfterLoss(for id: String) { d.set(Set(lockedByLoss + [id]).sorted(), forKey: Self.lossKey) }
    private func forgetLoss(_ id: String) {
        let held = lockedByLoss
        if held.contains(id) { d.set(held.count > 1 ? held.filter { $0 != id } : nil, forKey: Self.lossKey) }
    }
    /// A grown-up's PIN is here now, and that one keeps the children in.
    private func pinIsHere(_ id: String?) {
        keepArrived(arrivedLocked.filter { row in row.key != id && !profiles.contains { $0.id == row.key && $0.isKid } })
        if let id { forgetLoss(id) }
    }

    /// A grown-up set a PIN after one of the ways in.
    func setPinAfterUnlock(_ pin: String, for id: String) -> Bool {
        guard putPin(pin, for: id) else { return false }
        letInWith(id)
        sync.wasUnlocked(id)
        return true
    }
    /// The PIN itself, from the person's sealed data, after the passphrase was typed on the unlock page.
    func setHeldPin(_ pin: String, for id: String) {
        guard ParentalStore.isValidPin(pin), keepPin(pin, for: id) else { return }
        newPins[id] = nil
        letInWith(id)
        sync.wasUnlocked(id)
    }
    /// Whether this phone can check that PIN itself. For a child's profile: a grown-up's.
    func checksPin(of id: String) -> Bool {
        profiles.contains { $0.id == id && $0.isKid } ? canCheckGrownUpPin : !isShut(id) && pins.get(Self.pinName(id)) != nil
    }
    /// Every PIN is kept with a salt of its own, so the same digits set again give another one.
    func pinStamp(of id: String) -> String? {
        guard !isShut(id), let record = pins.get(Self.pinName(id)) else { return nil }
        return SHA256.hash(data: Data(record.utf8)).map { String(format: "%02x", $0) }.joined()
    }
    private func isKept(_ id: String) -> Bool { pins.get(Self.pinName(id)) != nil || pins.isOutOfReach(Self.pinName(id)) }

    /// A first parental PIN was typed in on this device. It isn't a way into profiles that were already waiting for theirs.
    func parentalPinIsNew() {
        firstPinCame(Self.parental)
        pinIsHere(nil)
        keep(ids(Self.aloneKey).union(profiles.filter { !$0.isKid && hasPin($0.id) && pins.get(Self.pinName($0.id)) == nil }.map(\.id)), Self.aloneKey)
    }

    /// It had a PIN and that is gone for good, not only out of reach until the phone is unlocked.
    func isPinLost(_ id: String) -> Bool {
        !startedLocked && Storage.isUnlocked && hasPin(id) && !isShut(id) && pins.get(Self.pinName(id)) == nil && !pins.isOutOfReach(Self.pinName(id))
    }

    /// The PINs that open a profile whose own can't be read: the parental one, and for a kid's any grown-up's.
    private func otherPins(_ profile: Profile) -> [String] {
        if profile.isKid { return grownUpPins }
        return ids(Self.aloneKey).contains(profile.id) || isShut(profile.id) ? [] : [pins.parental()].compactMap { $0 }
    }

    /// What the PIN sheet says, and whether there is a PIN to type at all.
    struct PinNote: Equatable { var text: String, canEnter = true }
    func pinNote(for profile: Profile, _ usual: String) -> PinNote {
        let name = Self.pinName(profile.id)
        guard hasPin(profile.id), pins.get(name) == nil || isShut(profile.id) else { return PinNote(text: usual) }
        if isShut(profile.id) { return PinNote(text: "\(profile.name) has a PIN. It was set on another device. Pick this profile under \"Who's watching?\" to unlock it.", canEnter: false) }
        if !otherPins(profile).isEmpty {
            return PinNote(text: "This \(CastHere.name) can't read this profile's PIN. Enter \(profile.isKid ? "a grown-up's PIN" : "the PIN of the parental controls") instead.")
        }
        return PinNote(text: why("this profile's PIN", isThere: pins.isOutOfReach(name)) + " The profile stays locked.", canEnter: false)
    }
    func grownUpPinNote(_ usual: String = "Enter a grown-up's PIN") -> PinNote {
        guard hasGrownUpPin, grownUpPins.isEmpty else { return PinNote(text: usual) }
        if isGrownUpWithoutPin {
            return PinNote(text: "A grown-up's PIN was set on another device. Set one for \(active.name) here first.", canEnter: false)
        }
        if !arrivedLocked.isEmpty, !ParentalStore.shared.hasPin {
            return PinNote(text: "A grown-up's PIN was set on another device. Switch to a grown-up's profile to unlock it here.", canEnter: false)
        }
        let isThere = ParentalStore.shared.hasPin || profiles.contains { !$0.isKid && pins.isOutOfReach(Self.pinName($0.id)) }
        return PinNote(text: why("a grown-up's PIN", isThere: isThere) + " This stays locked.", canEnter: false)
    }
    private func why(_ pin: String, isThere: Bool) -> String {
        isThere ? "This \(CastHere.name) can't read \(pin) right now. Restart it, unlock it and try again."
            : "This \(CastHere.name) no longer has \(pin). That can happen when it was set up from a backup."
    }

    /// False when the device couldn't keep the PIN, or couldn't let go of it. The profile is then as it was, and only one
    /// whose PIN is really kept is shown as locked. One that is shut takes a PIN only after a way in, `setPinAfterUnlock`.
    @discardableResult
    func setPin(_ pin: String?, for id: String) -> Bool {
        let isFirst = pin != nil && !hasPin(id)
        guard !isShut(id), !asks(id), putPin(pin, for: id) else { return false }
        if isFirst { firstPinCame(id) }
        return true
    }
    private func putPin(_ pin: String?, for id: String) -> Bool {
        let isFirst = pin != nil && (!hasPin(id) || isShut(id))
        guard keepPin(pin, for: id) else { return false }
        noteNewPin(id, isNew: isFirst)
        if isFirst, profiles.contains(where: { $0.id == id && !$0.isKid }) { sync.pinWasSet(for: id) }
        return true
    }
    private func keepPin(_ pin: String?, for id: String) -> Bool {
        let record = pin.flatMap(ParentalStore.record(for:)), name = Self.pinName(id)
        guard pin == nil || record != nil, pins.set(record, name), pins.get(name) == record else {
            if isKept(id) || ids(Self.lockedKey).contains(id) { pinIDs.insert(id) } else { pinIDs.remove(id) }
            return false
        }
        // Kept as typed too, only so it can go sealed to this person's other devices. Better none than the old one.
        if !pins.set(pin, name + ".plain") { _ = pins.set(nil, name + ".plain") }
        if record == nil { pinIDs.remove(id) } else { pinIDs.insert(id) }
        keep(record == nil ? ids(Self.lockedKey).subtracting([id]) : ids(Self.lockedKey).union([id]), Self.lockedKey)
        keep(ids(Self.aloneKey).subtracting([id]), Self.aloneKey)
        forgetGonePin(id)
        pinChanges += 1
        if record == nil { sync.pinWasRemoved(for: id) } else if !profiles.contains(where: { $0.id == id && $0.isKid }) { pinIsHere(id) }
        return true
    }

    /// Bumped on every PIN change, so the sealed sync notices one.
    private(set) var pinChanges = 0
    /// The PIN as typed, as `key|pin` in the sealed sync file. Nil for a PIN set before Harbor kept it.
    func sharedPin(_ id: String) -> String? {
        _ = pinChanges
        return hasPin(id) && !pinsGone.contains(id) && !isShut(id) ? pins.get(Self.pinName(id) + ".plain") : nil
    }
    /// A PIN set or taken away on another device. Never for one that is shut: that a TV is paired proves nothing.
    func adoptPin(_ pin: String?, for id: String) {
        guard !isShut(id) else { return }
        if let pin {
            guard ParentalStore.isValidPin(pin), pin != sharedPin(id) || pins.get(Self.pinName(id)) == nil else { return }
            let isFirst = !hasPin(id)
            if keepPin(pin, for: id) { newPins[id] = nil; if isFirst { firstPinCame(id, isPaired: true) } }
        } else if hasPin(id), profiles.first(where: { $0.id == id })?.isKid == true || !keepsGonePin(id) {
            _ = putPin(nil, for: id)
        }
    }

    func checkPin(_ pin: String, for id: String) -> Bool {
        guard !isShut(id) else { return false }
        if let record = pins.get(Self.pinName(id)) { return PinTries.match(pin, [record]) != nil }
        guard hasPin(id) else { return true }
        // Its own can't be read: never just any PIN.
        guard let profile = profiles.first(where: { $0.id == id }), let right = PinTries.match(pin, otherPins(profile)) else { return false }
        if right == pins.parental() { ParentalStore.shared.didUnlock() }
        return true
    }

    /// Seconds until the PIN of a profile may be tried again.
    func pinWait(for id: String) -> TimeInterval {
        if let record = pins.get(Self.pinName(id)) { return PinTries.wait(record) }
        return hasPin(id) ? profiles.first { $0.id == id }.map { PinTries.wait(otherPins($0)) } ?? 0 : 0
    }

    /// Whether a grown-up has a PIN at all: the parental controls' own, or the one of a grown-up's profile.
    var hasGrownUpPin: Bool { ParentalStore.shared.hasPin || !arrivedLocked.isEmpty || profiles.contains { !$0.isKid && hasPin($0.id) } }

    // MARK: Who may change what (BUG 135)

    /// The open profile is a grown-up's and stands for one: it was opened with its PIN, or no grown-up here has any.
    var isGrownUpHere: Bool { !active.isKid && (hasPin(activeID) || !hasGrownUpPin) }
    /// A kid is watching and no grown-up has a PIN to ask for: only names and pictures can be changed.
    var changesLooksOnly: Bool { active.isKid && !hasGrownUpPin }

    enum EditGate { case open, ownPin, grownUpPin }
    /// `picking`: from "Who's watching?", where nobody has been let in yet. Nil: someone new.
    func editGate(for profile: Profile?, picking: Bool) -> EditGate {
        guard let profile else { return picking && hasGrownUpPin ? .grownUpPin : .open }
        if asks(profile.id) { return .grownUpPin }
        if profile.isKid, hasGrownUpPin { return !picking && isGrownUpHere ? .open : .grownUpPin }
        if profile.isKid, !active.isKid { return .open }
        if hasPin(profile.id) { return .ownPin }
        return picking && hasGrownUpPin && (active.isKid || profile.id != activeID) ? .grownUpPin : .open
    }

    /// Before a first PIN goes on a profile, a grown-up who has one already is asked for theirs. Nil: nobody has.
    func firstPinNote(for profile: Profile?) -> PinNote? {
        if let profile, hasPin(profile.id) || (profile.id == activeID && isGrownUpWithoutPin) { return nil }
        // Someone who was let in with a PIN looks after the kids.
        if profile?.isKid == true, isGrownUpHere { return nil }
        guard hasGrownUpPin else { return nil }
        let names = profiles.filter { !$0.isKid && hasPin($0.id) }.map(\.name) + (ParentalStore.shared.hasPin ? ["the parental controls"] : [])
        return grownUpPinNote("Enter the PIN of \(names.formatted(.list(type: .or))) first")
    }
    /// The same for a first parental PIN, which opens as much as a grown-up's.
    var firstParentalPinNote: PinNote? { isGrownUpHere ? nil : firstPinNote(for: nil) }

    /// A child was just added and nobody has a PIN to keep them in. The grown-up to suggest one for, once on this device.
    func suggestsPin() -> Profile? {
        let key = "harbor.profiles.pinSuggested"
        guard !hasGrownUpPin, !d.bool(forKey: key), let grownUp = active.isKid ? profiles.first(where: { !$0.isKid }) : active else { return nil }
        d.set(true, forKey: key)
        return grownUp
    }

    /// What is said before a profile is deleted, which takes a grown-up's PIN as soon as one has any. Nil: nobody has.
    /// `inside`: whoever asks is in that profile.
    func deletePinNote(for profile: Profile, inside: Bool) -> PinNote? {
        guard hasGrownUpPin else { return nil }
        let locked = profiles.filter { !$0.isKid && hasPin($0.id) }
        let who = locked.count == 1 && !ParentalStore.shared.hasPin ? "\(locked[0].name)'s PIN" : "a grown-up's PIN"
        return grownUpPinNote("This also deletes \(inside ? "your" : profile.name + "'s") history, lists and sign-ins. Enter \(who) to go on.")
    }

    /// The PINs of the grown-ups here, by whose they are.
    var grownUpPinOwners: [String: String] {
        var all = Dictionary(uniqueKeysWithValues: profiles.filter { !$0.isKid && hasPin($0.id) && !isShut($0.id) }.compactMap { profile in
            pins.get(Self.pinName(profile.id)).map { (profile.id, $0) }
        })
        all[Self.parental] = pins.parental()
        return all
    }
    /// Not one's a grown-up still has to say yes to (BUG 882).
    private var grownUpPins: [String] {
        profiles.filter { !$0.isKid && hasPin($0.id) && !isShut($0.id) && !asks($0.id) }.compactMap { pins.get(Self.pinName($0.id)) } + [pins.parental()].compactMap { $0 }
    }

    var canCheckGrownUpPin: Bool { !grownUpPins.isEmpty }
    func grownUpPinWait() -> TimeInterval { PinTries.wait(grownUpPins) }

    func checkGrownUpPin(_ pin: String) -> Bool {
        guard let right = PinTries.match(pin, grownUpPins) else { return false }
        if right == pins.parental() { ParentalStore.shared.didUnlock() }
        lastPin = profiles.first { !$0.isKid && hasPin($0.id) && !isShut($0.id) && !asks($0.id) && pins.get(Self.pinName($0.id)) == right }.map { ($0.id, .now) }
        return true
    }

    // MARK: Whose PIN stands behind a change to a child (BUG 603)

    @ObservationIgnored private var lastPin: (id: String, at: SteadyMoment)?
    /// The grown-up whose PIN was just given, or whose own profile is open with one. Nil for the parental PIN, which other devices
    /// can't tell from any other, and for one that is new here: a child could have set it for this.
    var grownUpBehind: String? {
        let given = lastPin.flatMap { SteadyMoment.now.since($0.at) < 600 ? $0.id : nil }, open = active.isKid ? nil : activeID
        return [given, open].compactMap { $0 }.first { id in hasPin(id) && !isShut(id) && !asks(id) && profiles.contains { $0.id == id && !$0.isKid } && !isPinNew(id) }
    }
    static let newPinsKey = "harbor.profiles.newPins"
    private var newPins: [String: SteadyMoment] {
        get { d.data(forKey: Self.newPinsKey).flatMap { try? JSONDecoder().decode([String: SteadyMoment].self, from: $0) } ?? [:] }
        set { d.set(newValue.isEmpty ? nil : try? JSONEncoder().encode(newValue), forKey: Self.newPinsKey) }
    }
    private func noteNewPin(_ id: String, isNew: Bool) {
        if isNew { newPins[id] = .now } else if !hasPin(id) { newPins[id] = nil }
    }
    /// Set by hand on this device less than a day ago.
    private func isPinNew(_ id: String) -> Bool { newPins[id].map { SteadyMoment.now.since($0) < 24 * 3600 } ?? false }
}
