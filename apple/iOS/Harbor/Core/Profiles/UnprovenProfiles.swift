import Foundation

/// Profiles that came from another device without a grown-up's PIN behind them (BUG 882). Where a child with limits uses this phone,
/// one asks for a grown-up's PIN before it opens the first time: a child could have made it on a new device. The rules are in
/// swarm/plans/profile-arrives-locked.md, part 9.
extension ProfileStore {
    static let unprovenKey = "harbor.profiles.unproven"

    /// Whether it has to be asked before this one opens. Only where somebody can answer: nobody may be locked out.
    func asks(_ id: String) -> Bool {
        unproven[id] != nil && profiles.contains { $0.isKid && $0.id != id } && (canApprove(id) || waitsAfterLoss(id))
    }
    /// Whether a PIN that is here says yes to it.
    func canApprove(_ id: String) -> Bool { !pinsFor(id).isEmpty }
    /// Sync lost what it knew, and the grown-up's profile was locked for that: nobody who waits opens in the meantime. Whoever is
    /// let into that one can say yes again, and the 24 hours go on being a way in.
    private func waitsAfterLoss(_ id: String) -> Bool { lockedByLoss.contains { $0 != id && isShut($0) } }
    /// All that wait now: one right PIN is for all of them.
    var asking: [Profile] { profiles.filter { asks($0.id) } }

    /// By whose it is. A PIN that was first set after the profile came, with nobody to ask, proves nothing for it.
    private func pinsFor(_ id: String) -> [String: String] {
        let weak = unproven[id] ?? []
        return grownUpPinOwners.filter { !weak.contains($0.key) && unproven[$0.key] == nil }
    }

    /// Those of `named` that still wait and open with every PIN that opens `id`. Only they stand on its page (BUG 940, 941). Nil is all that wait.
    func together(with id: String, of named: [String]? = nil) -> [String] {
        let pins = Set(pinsFor(id).values), waiting = asking.map(\.id)
        return (named ?? waiting).filter { $0 == id || waiting.contains($0) && pins.isSubset(of: pinsFor($0).values) }
    }

    /// A grown-up's PIN for `id` and all that wait and were `named` with it. One that came meanwhile asks for itself. True when `id` may open now.
    func approve(_ pin: String, for id: String, named: [String] = []) -> Bool {
        guard asks(id), PinTries.match(pin, Set(pinsFor(id).values).sorted()) != nil else { return false }
        let opens = together(with: id, of: named), done = asking.map(\.id).filter { $0 == id || opens.contains($0) }
        Self.said = (id, askNote(named, for: id))
        keepUnproven(unproven.filter { !done.contains($0.key) })
        done.forEach(PhoneCloudHome.shared.sync.wasUnlocked)
        return true
    }
    func approveWait(for id: String) -> TimeInterval { PinTries.wait(Array(pinsFor(id).values)) }
    /// It waited its 24 hours, or it was opened where nobody had to be asked. Only this one.
    func isProven(_ id: String) { if unproven[id] != nil { keepUnproven(unproven.filter { $0.key != id }) } }

    /// A first PIN was set by hand, or came from a paired TV. `owner`: a profile, or `parental`. It doesn't count for the profiles
    /// that wait, unless a PIN that does was needed to get this far.
    func firstPinCame(_ owner: String, isPaired: Bool = false) {
        guard !unproven.isEmpty else { return }
        keepUnproven(Dictionary(uniqueKeysWithValues: unproven.map { id, weak in
            (id, isPaired || pinsFor(id).filter { $0.key != owner }.isEmpty ? Array(Set(weak + [owner])).sorted() : weak)
        }))
    }
    /// Somebody was let in by one of the ways of `ArrivedLockSheet`: this PIN counts.
    func letInWith(_ owner: String) { keepUnproven(unproven.mapValues { $0.filter { $0 != owner } }) }

    /// The way on without one of these PINs. Where none counts, the page speaks of none to know (BUG 939).
    func wayOn(for id: String) -> String {
        canApprove(id) ? "I don't know the PIN" : "Open without a grown-up's PIN"
    }
    /// The words the right PIN was given under: they stay while that page goes away, though nobody waits any more (BUG 941).
    @MainActor private static var said: (id: String, note: PinNote)?
    /// What the page of `id` says. After a loss no PIN here may count, so none is spoken of (BUG 916).
    func askNote(_ named: [String], for id: String) -> PinNote {
        if !asks(id), let said = Self.said, said.id == id { return said.note }
        let named = together(with: id, of: named), names = profiles.filter { named.contains($0.id) }.map(\.name), isSeveral = names.count > 1
        let came = isSeveral ? "These profiles were added on another device: \(ProfileLocks.list(names))." : "This profile was added on another device."
        guard canApprove(id) else { return PinNote(text: came) }
        return PinNote(text: "\(came) A grown-up's PIN opens \(isSeveral ? "them" : "it") here.")
    }
}
