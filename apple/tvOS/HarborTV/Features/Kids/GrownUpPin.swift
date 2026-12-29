import Foundation

/// Which grown-up stands behind a change to a child's profile. Other devices take over a removal or looser limits without asking
/// only when a grown-up's PIN was given for it (BUG 603).
enum GrownUpPin {
    /// Whoever has the PIN that was given last. Only until Pier is closed.
    private static var given: (ids: [String], at: PinTries.Moment)?

    static func wasGiven(_ pin: String, now: PinTries.Moment = .now) {
        let ids = AppSettings.shared.profiles.filter { $0.countsPin && $0.pin == pin }.map(\.id)
        if !ids.isEmpty { given = (ids, now) }
    }
    static func forgetGiven() { given = nil }

    /// The grown-up whose PIN was given in the last ten minutes, or whose own profile is open with one. Nil for a PIN that is new
    /// here: a child could have set it for this.
    static var behind: String? {
        let settings = AppSettings.shared, now = PinTries.Moment.now, new = newPins
        let last = given.flatMap { now.since($0.at) < 600 ? $0.ids : nil } ?? []
        // After the open profile was deleted, the one in its place was opened by nobody.
        let open = settings.openProfileGone == nil ? [settings.activeProfileID] : []
        return (last + open).first { id in
            settings.profiles.contains { $0.id == id && $0.countsPin } && new[id].map { now.since($0) >= 24 * 3600 } ?? true
        }
    }

    // MARK: First PINs that were set by hand on this Apple TV

    static let newPinsKey = "harbor.profiles.newPins"
    private(set) static var newPins: [String: PinTries.Moment] {
        get { UserDefaults.standard.data(forKey: newPinsKey).flatMap { try? JSONDecoder().decode([String: PinTries.Moment].self, from: $0) } ?? [:] }
        set { UserDefaults.standard.set(newValue.isEmpty ? nil : try? JSONEncoder().encode(newValue), forKey: newPinsKey) }
    }
    static func noteNew(_ id: String, at moment: PinTries.Moment = .now) { newPins[id] = moment }
    /// It was taken off, or came from another device.
    static func forgetNew(_ id: String) { if newPins[id] != nil { newPins[id] = nil } }
}

/// The last grown-up's PIN is all that keeps a child's limits on here, so what another device did to it, or to its profile, waits
/// until a grown-up gives a PIN here (BUG 684). The other devices keep what they did. It also holds here once no child is left. When
/// another grown-up gets a PIN later, only a profile that was removed goes by itself: one made a child's, and a PIN taken away
/// alone, still wait for the PIN.
enum LastPin {
    /// A grown-up made a child's profile elsewhere. `account`: whose sync it came with.
    struct Waiting: Codable, Equatable { var age: Int, account: String? }
    static let waitingKey = "harbor.profiles.waiting", goneKey = "harbor.profiles.pinsGone"
    private static var settings: AppSettings { .shared }

    private(set) static var waiting: [String: Waiting] {
        get {
            let held = UserDefaults.standard.data(forKey: waitingKey).flatMap { try? JSONDecoder().decode([String: Waiting].self, from: $0) } ?? [:]
            return held.isEmpty ? held : held.filter { row in settings.profiles.contains { $0.id == row.key && !$0.isKid } }
        }
        set { UserDefaults.standard.set(newValue.isEmpty ? nil : try? JSONEncoder().encode(newValue), forKey: waitingKey) }
    }
    /// Whose PIN was taken away elsewhere, alone or with the whole profile.
    private(set) static var gone: Set<String> {
        get { Set(UserDefaults.standard.stringArray(forKey: goneKey) ?? []) }
        set { UserDefaults.standard.set(newValue.isEmpty ? nil : newValue.sorted(), forKey: goneKey) }
    }
    /// The PIN was set anew, or taken away here.
    static func forgetGone(_ id: String) { if gone.contains(id) { gone.remove(id) } }
    /// Decided here, or it is a grown-up's elsewhere again.
    static func forgetWaiting(_ id: String) { if waiting[id] != nil { waiting[id] = nil } }

    private static func holds(_ id: String) -> Bool { settings.profiles.contains { $0.id == id && $0.countsPin } }
    /// No other grown-up's PIN that stays keeps a child's limits on here.
    private static func isLast(_ id: String) -> Bool {
        let gone = gone, waiting = waiting
        return holds(id) && settings.profiles.contains { $0.isKid && $0.id != id }
            && !settings.profiles.contains { $0.id != id && holds($0.id) && !gone.contains($0.id) && waiting[$0.id] == nil }
    }

    /// True when a PIN taken away elsewhere stays for now, and so its profile when that was deleted there.
    static func keepsGone(_ id: String) -> Bool {
        guard isLast(id) else { return false }
        if !gone.contains(id) { gone.insert(id) }
        return true
    }
    /// True when a grown-up who was made a child of `age` elsewhere stays one here for now.
    static func waits(_ id: String, age: Int, account: String?) -> Bool {
        guard isLast(id) else { return false }
        if waiting[id] != Waiting(age: age, account: account) { waiting[id] = Waiting(age: age, account: account) }
        return true
    }
    /// What the account's other devices are told: they know their own change, and what is kept here is no news to them.
    static func sharedAge(of profile: Profile, account: String?) -> Int? {
        if let change = waiting[profile.id], change.account == account { return change.age }
        return profile.isKid ? settings.value(.kidsAgeBand, of: profile.id) : nil
    }

    /// The open profile's PIN as the other devices have it, as `key|pin`.
    static var shared: String { gone.contains(settings.activeProfileID) || settings.isShut(settings.activeProfileID) ? "" : settings.activeProfile.pin }
    /// One set or taken away on another device; empty when it was taken away. The pads here take four digits, so a longer one is left out.
    static func adopt(_ pin: String) {
        var profile = settings.activeProfile
        // Never for one that is shut: that a phone is paired proves nothing.
        guard !profile.isKid, !settings.isShut(profile.id), pin.isEmpty || (pin.count == 4 && pin.allSatisfy { ("0"..."9").contains($0) }) else { return }
        if !pin.isEmpty { forgetGone(profile.id) }
        guard profile.pin != pin, !pin.isEmpty || !keepsGone(profile.id) else { return }
        let isFirst = profile.pin.isEmpty
        profile.pin = pin
        settings.updateProfile(profile)
        if isFirst { settings.firstPinCame(profile.id, isPaired: true) }
    }

    // MARK: Letting it in

    /// Something from another device waits for a grown-up's PIN.
    @MainActor static func hasWaiting(_ profile: Profile) -> Bool {
        waiting[profile.id] != nil || question(profile.id) != nil || (profile.isKid && !gone.isEmpty)
    }
    /// What the profile's page says about it. A PIN that goes is named, also with its whole profile, and what follows from it.
    @MainActor static func note(_ profile: Profile) -> (title: String, detail: String) {
        let title = "Changed on another device"
        guard settings.profiles.contains(where: { holds($0.id) }) else { return (title, "Use it here.") }
        let gone = gone
        guard profile.isKid, !gone.isEmpty, waiting[profile.id] == nil, question(profile.id) == nil else { return (title, "Enter the parent PIN to use it here.") }
        let isOneLeft = settings.profiles.contains { holds($0.id) && !gone.contains($0.id) }
        let after = isOneLeft ? "" : " Then nobody needs a PIN to change the limits."
        if let removed = settings.profiles.first(where: { gone.contains($0.id) && TVCloudHome.shared.sync.isRemovedElsewhere($0.id) }) {
            return ("\(removed.name)'s profile was removed on another device", "Enter its PIN to remove it here too." + after)
        }
        return ("Parent PIN removed on another device", "Enter the parent PIN to remove it here too." + after)
    }
    /// Another device loosened this child. Whether one that was removed there goes here too is only asked by `ElsewhereNews`.
    @MainActor private static func question(_ id: String) -> ChildQuestion? {
        TVCloudHome.shared.sync.questions.first { $0.id == id && $0.change != .gone }
    }
    /// A grown-up's PIN was just given: what waited holds from now on.
    @MainActor static func use(for id: String) {
        apply(id)
        if let question = question(id) { TVCloudHome.shared.sync.use(question, with: GrownUpPin.behind) }
        dropGone()
    }
    private static func apply(_ id: String) {
        guard let change = waiting[id], var profile = settings.profiles.first(where: { $0.id == id }) else { return }
        forgetWaiting(id)
        settings.set(.kidsAgeBand, change.age, of: id)
        profile.isKid = true
        settings.updateProfile(profile)
    }
    private static func dropGone() {
        for id in gone {
            forgetGone(id)
            guard var profile = settings.profiles.first(where: { $0.id == id }) else { continue }
            profile.pin = ""
            settings.updateProfile(profile)
        }
    }
    /// Without a child here there is nothing left to keep.
    static func letGo() {
        guard !settings.profiles.contains(where: \.isKid) else { return }
        dropGone()
        if let next = settings.profiles.first(where: { waiting[$0.id] != nil }) { apply(next.id) }
    }
}

extension AppSettings {
    /// What a person changed here about a profile. `updateProfile` alone is for what comes from other devices.
    /// Nothing of one that is shut: its page may have been open already when the lock came.
    @MainActor func changeByHand(_ profile: Profile) {
        guard !isShut(profile.id), !asks(profile.id) else { return }
        keepByHand(profile)
    }
    /// Without asking whether it is shut: only for `setPinAfterUnlock`.
    @MainActor func keepByHand(_ profile: Profile) {
        guard let old = profiles.first(where: { $0.id == profile.id }) else { return }
        let sync = TVCloudHome.shared.sync, isFirst = old.pin.isEmpty && !profile.pin.isEmpty, wasNew = GrownUpPin.newPins[old.id]
        if old.isKid != profile.isKid { sync.childChanges(old.id, with: GrownUpPin.behind) }
        updateProfile(profile)
        guard old.pin != profile.pin, !profile.pin.isEmpty else { return }
        // Changing a new one doesn't make it older.
        if isFirst { GrownUpPin.noteNew(old.id) } else if let wasNew { GrownUpPin.noteNew(old.id, at: wasNew) }
        if isFirst, !profile.isKid { firstPinCame(old.id) }
        if isFirst, !profile.isKid { sync.pinWasSet(for: old.id) }
    }
    /// The age level of the child whose profile is open.
    @MainActor func changeAgeByHand(_ age: Int) {
        guard age != self[.kidsAgeBand] else { return }
        if activeProfile.isKid { TVCloudHome.shared.sync.childChanges(activeProfileID, with: GrownUpPin.behind) }
        self[.kidsAgeBand] = age
    }
}
