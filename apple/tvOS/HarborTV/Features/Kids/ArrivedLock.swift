import CryptoKit
import Foundation

/// Profiles whose PIN is on another device (BUG 547, part B). A grown-up's opens only by one of the ways in `ArrivedLockView`;
/// a child's row says that a grown-up's PIN keeps it in.
extension AppSettings {
    /// A grown-up's that nobody was let into yet.
    func isShut(_ id: String) -> Bool { arrivedLocked[id] != nil && profiles.contains { $0.id == id && !$0.isKid } }
    /// Nobody is in the open profile: its own was deleted, or it is locked.
    var needsChoice: Bool { openProfileGone != nil || isShut(activeProfileID) }

    private var hasGrownUpPin: Bool { profiles.contains(where: \.countsPin) }
    /// Whose lock lets the child out that is watching: its own, else that of another profile, which keeps all children in (BUG 686).
    var wayOutOwner: Profile? {
        guard isChildWatching, !hasGrownUpPin else { return nil }
        let locked = profiles.filter { arrivedLocked[$0.id] != nil }
        return locked.first { $0.id == activeProfileID } ?? locked.first(where: \.isKid) ?? locked.first
    }
    /// The open profile is a grown-up's in use here, and grown-ups have their PINs on other devices only. It may get one here,
    /// which then keeps the children in.
    var needsOwnPin: Bool { !isChildWatching && !hasGrownUpPin && !arrivedLocked.isEmpty }

    func lockArrived(_ id: String, wasHere: Bool) {
        guard arrivedLocked[id] == nil, profiles.contains(where: { $0.id == id }) else { return }
        arrivedLocked[id] = wasHere
        guard id == activeProfileID, isShut(id) else { return }
        // What it had open lies in windows of its own, above "Who's watching?".
        Task { @MainActor in AppGates.closeWhatIsOpen(); AppLock.shared.giveWay() }
    }
    func openArrived(_ id: String) {
        arrivedLocked[id] = nil
        // Locked again later, it is for another reason. Signing out alone doesn't tell who was let in.
        let held = lockedByLoss
        if held.contains(id) { UserDefaults.standard.set(held.count > 1 ? held.filter { $0 != id } : nil, forKey: Self.lossKey) }
    }
    /// Signed out: what this Apple TV had before is its own again. The others came with the account and stay locked.
    func openOwn() { arrivedLocked = arrivedLocked.filter { !$0.value } }

    static let pinStampsKey = "harbor.profiles.pinStamps"
    private var pinStamps: [String: String] {
        get { UserDefaults.standard.dictionary(forKey: Self.pinStampsKey) as? [String: String] ?? [:] }
        set { UserDefaults.standard.set(newValue.isEmpty ? nil : newValue, forKey: Self.pinStampsKey) }
    }
    /// Made at random for the PIN a grown-up's profile has now, and gone with it: the same digits set again get another one.
    func pinStamp(of id: String) -> String? {
        guard !isShut(id), let profile = profiles.first(where: { $0.id == id }), !profile.isKid, !profile.pin.isEmpty else { return nil }
        func stamp(_ salt: String) -> String { salt + "|" + SHA256.hash(data: Data((salt + profile.pin).utf8)).map { String(format: "%02x", $0) }.joined() }
        if let held = pinStamps[id], let salt = held.split(separator: "|").first, held == stamp(String(salt)) { return held }
        let new = stamp(UUID().uuidString)
        pinStamps[id] = new
        return new
    }
    func forgetPinStamp(_ id: String) { if pinStamps[id] != nil { pinStamps[id] = nil } }

    /// A grown-up's PIN that is here now opens its own profile's lock and keeps the children in. One that went is told.
    func pinChanged(_ profile: Profile, had: Bool) {
        // Whatever PIN it had here or gets: only the ways in open it, see `letIn`.
        if isShut(profile.id) { return }
        if profile.pin.isEmpty {
            if had { Task { @MainActor in TVCloudHome.shared.sync.pinWasRemoved(for: profile.id) } }
        } else if !profile.isKid {
            arrivedLocked = arrivedLocked.filter { row in row.key != profile.id && !profiles.contains { $0.id == row.key && $0.isKid } }
        }
    }
    /// The PIN it had here before it arrived goes as soon as somebody is let in: the one that comes instead may be the same.
    func dropOwnPin(_ id: String) {
        guard isShut(id), var profile = profiles.first(where: { $0.id == id }), !profile.pin.isEmpty else { return }
        profile.pin = ""
        updateProfile(profile)
    }
    /// A grown-up chose a PIN after one of the ways in.
    @MainActor func setPinAfterUnlock(_ pin: String, for id: String) {
        dropOwnPin(id)
        guard var profile = profiles.first(where: { $0.id == id }) else { return }
        profile.pin = pin
        keepByHand(profile)
        letIn(id)
    }
    /// The PIN itself, from the person's sealed data, after the passphrase was typed on the unlock page.
    @MainActor func setHeldPin(_ pin: String, for id: String) {
        dropOwnPin(id)
        guard var profile = profiles.first(where: { $0.id == id }) else { return }
        profile.pin = pin
        updateProfile(profile)
        letIn(id)
    }
    /// Its PIN is saved by now, so it never stands open in between.
    @MainActor private func letIn(_ id: String) {
        guard let profile = profiles.first(where: { $0.id == id }), !profile.pin.isEmpty else { return }
        openArrived(id)
        letInWith(id)
        pinChanged(profile, had: true)
        TVCloudHome.shared.sync.wasUnlocked(id)
    }
}

/// Profiles that came from another device without a grown-up's PIN behind them (BUG 882). Where a child with limits uses this
/// Apple TV, one asks for a grown-up's PIN before it opens the first time: a child could have made it on a new device. The rules
/// are in swarm/plans/profile-arrives-locked.md, part 9. The iPhone's are in UnprovenProfiles.swift.
extension AppSettings {
    /// Whether it has to be asked before this one opens. Only where somebody can answer: nobody may be locked out.
    func asks(_ id: String) -> Bool {
        unproven[id] != nil && profiles.contains { $0.isKid && $0.id != id } && (canApprove(id) || waitsAfterLoss(id))
    }
    /// Whether a PIN that is here says yes to it.
    func canApprove(_ id: String) -> Bool { !pinsToApprove(id).isEmpty }
    /// Sync lost what it knew, and the grown-up's profile was locked for that: nobody who waits opens in the meantime. Whoever is
    /// let into that one can say yes again, and the 24 hours go on being a way in.
    private func waitsAfterLoss(_ id: String) -> Bool { lockedByLoss.contains { $0 != id && isShut($0) } }
    static let lossKey = "harbor.profiles.lockedByLoss"
    private var lockedByLoss: [String] { UserDefaults.standard.stringArray(forKey: Self.lossKey) ?? [] }
    func waitsAfterLoss(for id: String) { UserDefaults.standard.set(Set(lockedByLoss + [id]).sorted(), forKey: Self.lossKey) }
    /// All that wait now: one right PIN is for all of them.
    var asking: [Profile] { profiles.filter { asks($0.id) } }

    /// By whose it is. A PIN that was first set after the profile came, with nobody to ask, proves nothing for it.
    private func countingPins(for id: String) -> [String: String] {
        let unproven = unproven, weak = unproven[id] ?? []
        return Dictionary(uniqueKeysWithValues: profiles.filter { unproven[$0.id] == nil && !weak.contains($0.id) && $0.countsPin }.map { ($0.id, $0.pin) })
    }
    func pinsToApprove(_ id: String) -> Set<String> { Set(countingPins(for: id).values) }

    /// Those of `named` that still wait and open with every PIN that opens `id`. Only they stand on its page (BUG 940, 941). Nil is all that wait.
    func together(with id: String, of named: [String]? = nil) -> [String] {
        let pins = pinsToApprove(id), waiting = asking.map(\.id)
        return (named ?? waiting).filter { $0 == id || waiting.contains($0) && pins.isSubset(of: pinsToApprove($0)) }
    }

    /// A grown-up's PIN for `id` and all that wait and were `named` with it. One that came meanwhile asks for itself. True when `id` may
    /// open now. Wrong tries are counted by the pad.
    @MainActor @discardableResult func approve(_ pin: String, for id: String, named: [String] = []) -> Bool {
        guard asks(id), pinsToApprove(id).contains(pin) else { return false }
        let opens = together(with: id, of: named), done = asking.map(\.id).filter { $0 == id || opens.contains($0) }
        Self.said = (id, askNote(named, for: id))
        unproven = unproven.filter { !done.contains($0.key) }
        done.forEach(TVCloudHome.shared.sync.wasUnlocked)
        return true
    }
    /// It waited its 24 hours, or it was opened where nobody had to be asked. Only this one.
    func isProven(_ id: String) { if unproven[id] != nil { unproven[id] = nil } }

    /// A first PIN was set by hand, or came from a paired phone. `owner`: whose profile. It doesn't count for the profiles that
    /// wait, unless a PIN that does was needed to get this far.
    func firstPinCame(_ owner: String, isPaired: Bool = false) {
        let held = unproven
        guard !held.isEmpty else { return }
        unproven = Dictionary(uniqueKeysWithValues: held.map { id, weak in
            (id, isPaired || countingPins(for: id).filter { $0.key != owner }.isEmpty ? Array(Set(weak + [owner])).sorted() : weak)
        })
    }
    /// Somebody was let in by one of the ways of `ArrivedLockView`: this PIN counts.
    func letInWith(_ owner: String) { unproven = unproven.mapValues { $0.filter { $0 != owner } } }

    /// The way on without one of these PINs. Where none counts, the page speaks of none to know (BUG 939).
    func wayOn(for id: String) -> String {
        canApprove(id) ? "I don't know the PIN" : "Open without a grown-up's PIN"
    }
    /// The words the right PIN was given under: they stay while that page goes away, though nobody waits any more (BUG 941).
    nonisolated(unsafe) private static var said: (id: String, note: String)?
    /// What the page of `id` says. After a loss no PIN here may count, so none is spoken of (BUG 916).
    func askNote(_ named: [String], for id: String) -> String {
        if !asks(id), let said = Self.said, said.id == id { return said.note }
        let named = together(with: id, of: named), names = profiles.filter { named.contains($0.id) }.map(\.name), isSeveral = names.count > 1
        let came = isSeveral ? "These profiles were added on another device: \(ProfileLocks.list(names))." : "This profile was added on another device."
        return canApprove(id) ? "\(came) A grown-up's PIN opens \(isSeveral ? "them" : "it") here." : came
    }
}

extension Profile {
    /// A grown-up's with a PIN that says who it is. One that arrived locked may have a PIN from before, set by whoever holds the remote:
    /// it counts for nothing until somebody was let in, and is its own again after signing out. Nor does that of one a grown-up still
    /// has to say yes to.
    var countsPin: Bool { !isKid && !pin.isEmpty && !AppSettings.shared.isShut(id) && !AppSettings.shared.asks(id) }
}

/// The way into a profile that needs a PIN from another device.
struct ArrivedDoor: Identifiable {
    /// Whose lock it is: the profile itself, or the one that keeps in the child that is to be left.
    let owner: Profile
    /// Who is let in.
    let target: Profile
    /// It isn't about a lock: a grown-up has to say yes to the profile first (BUG 882).
    var asks = false
    var id: String { owner.id + "|" + target.id + (asks ? "|asks" : "") }

    /// Nil when it opens like any other.
    static func to(_ profile: Profile) -> ArrivedDoor? {
        let settings = AppSettings.shared
        if settings.asks(profile.id) { return ArrivedDoor(owner: profile, target: profile, asks: true) }
        if settings.isShut(profile.id) { return ArrivedDoor(owner: profile, target: profile) }
        guard settings.openProfileGone != nil || profile.id != settings.activeProfileID, let owner = settings.wayOutOwner else { return nil }
        return ArrivedDoor(owner: owner, target: profile)
    }
    static func note(_ profile: Profile) -> String {
        "\(profile.name) has a PIN. It was set on another device. Pick this profile under \"Who's watching?\" to unlock it."
    }
}
