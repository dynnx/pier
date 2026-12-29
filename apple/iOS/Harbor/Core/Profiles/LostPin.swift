import LocalAuthentication
import SwiftUI

/// A grown-up's profile whose PIN is gone from this phone, as after setting it up from a backup. The PIN is looked for in the
/// person's sealed sync data first. Only when that holds none, and nothing else could open the profile, the phone's own
/// passcode may. The system asks for it; Pier only hears yes or no.
@MainActor
enum LostPin {
    enum Way: Equatable {
        /// Closed, and how to get in.
        case stays(String)
        /// It is on this phone again and is asked for as always.
        case cameBack
        case passcode
    }

    /// Tests bring their own.
    static var look: (String) async -> CloudSync.HeldPin = { await CloudSync.shared.heldPin(of: $0) }
    static var hasPasscode: () -> Bool = { LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) }
    static var askSystem: (String) async -> Bool = { reason in
        (try? await LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)) ?? false
    }

    static var tvs: () -> [TVRemoteTarget] = { TVRemoteStore.shared.targets }

    // MARK: Which profiles a TV may have the PIN of

    /// Outside the Keychain: the paired TVs are kept only on this phone, so after a backup they are gone together with the PIN.
    static let sharedKey = "harbor.profiles.sharedWithTV"
    private static var shared: Set<String>? {
        get { UserDefaults.standard.stringArray(forKey: sharedKey).map(Set.init) }
        set { UserDefaults.standard.set(newValue?.sorted(), forKey: sharedKey) }
    }
    private static func profiles(on screens: [TVRemoteTarget]) -> Set<String> {
        Set(screens.filter { $0.share == true }.map { $0.profile ?? ProfileSpace.firstID })
    }
    static func noteTVs(_ screens: [TVRemoteTarget]) {
        guard Storage.isUnlocked else { return }
        let store = ProfileStore.shared
        // The first time: a PIN that is lost by now may have been on a TV that is no longer known.
        let before = shared ?? Set(store.profiles.map(\.id).filter(store.isPinLost))
        shared = before.union(profiles(on: screens))
    }
    /// Unpaired by hand.
    static func forgetTV(_ screen: TVRemoteTarget, left: [TVRemoteTarget]) {
        guard Storage.isUnlocked, let before = shared else { return }
        shared = before.subtracting(profiles(on: [screen])).union(profiles(on: left))
    }

    /// A kid is watching and a grown-up's PIN is here: that one is asked for first, as for every way out of a kid's profile.
    static func needsGrownUpFirst(_ profile: Profile) -> Bool {
        let store = ProfileStore.shared
        return store.isPinLost(profile.id) && store.needsGrownUp(for: profile.id) && store.canCheckGrownUpPin
    }

    static func way(into profile: Profile) async -> Way {
        let store = ProfileStore.shared
        guard !store.isShut(profile.id) else { return .stays(store.pinNote(for: profile, "").text) }
        guard store.isPinLost(profile.id) else { return .cameBack }
        noteTVs(tvs())
        guard !profile.isKid else { return .stays("Ask a grown-up to set a new PIN for this profile.") }
        guard !ParentalStore.shared.hasPin, store.pins.parental() == nil else { return .stays("This \(CastHere.name) no longer has this profile's PIN. The profile stays locked.") }
        guard shared?.contains(profile.id) == false else {
            return .stays("This \(CastHere.name) no longer has this profile's PIN, but a paired TV may still have it. Pick this profile there and set a new PIN.")
        }
        switch await look(profile.id) {
        case .pin(let pin):
            store.adoptPin(pin, for: profile.id)
            return store.isPinLost(profile.id) ? .stays("This \(CastHere.name) couldn't keep this profile's PIN. Restart it, unlock it and try again.") : .cameBack
        case .unknown:
            return .stays("This \(CastHere.name) no longer has this profile's PIN, but your synced data may. Connect to the internet, sign in under Settings, Pier account, enter your sync passphrase there and try again. On another device with Pier the PIN still works.")
        case .none:
            // It may have come in while this was looked up.
            guard store.isPinLost(profile.id) else { return .cameBack }
            return hasPasscode() ? .passcode : .stays("This \(CastHere.name) no longer has this profile's PIN. Its own passcode could open the profile, but none is set. Set one in the Settings app and try again.")
        }
    }

    /// Everything is looked at again right before asking. `pin`: a new one, or nil for none.
    static func passes(_ profile: Profile) async -> Bool {
        guard await way(into: profile) == .passcode else { return false }
        return await askSystem("Open \(profile.name)'s profile, whose PIN is lost") && ProfileStore.shared.isPinLost(profile.id)
    }
}

/// In place of the PIN sheet when there is no PIN to type.
struct LostPinSheet: View {
    let profile: Profile
    let onOpen: () -> Void
    @State private var way: LostPin.Way?
    @State private var passed = false
    @State private var isLetOut = false
    @State private var settingPin = false
    @State private var newPin: String?
    @State private var problem: String?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    private var store: ProfileStore { .shared }

    var body: some View {
        if !isLetOut, LostPin.needsGrownUpFirst(profile) {
            ProfilePinSheet(title: profile.name, note: store.grownUpPinNote("Enter a grown-up's PIN first"), check: store.checkGrownUpPin, wait: store.grownUpPinWait, closes: false) { isLetOut = true }
        } else if way == .cameBack {
            ProfilePinSheet(title: profile.name, note: .init(text: "Enter the PIN for this profile"), check: { store.checkPin($0, for: profile.id) }, wait: { store.pinWait(for: profile.id) }, onUnlocked: onOpen)
        } else {
            NavigationStack {
                ScrollView {
                    VStack(spacing: 18) {
                        PinTitle(profile.name, classic: 26)
                        Text(problem ?? words).font(.subheadline).foregroundStyle(problem == nil ? Color.inkMuted : Color.danger).id(TellsProblem.row)
                        if passed {
                            Button { settingPin = true } label: { PinButtonName("Set a new PIN") }.buttonStyle(AccentButtonStyle()).frame(maxWidth: 320)
                            Button("No PIN") { finish(nil) }.font(.subheadline.weight(.semibold)).foregroundStyle(Color.ink).frame(minHeight: 44)
                        } else if way == .passcode {
                            Button { usePasscode() } label: { PinButtonName("Use \(CastHere.name) passcode") }.buttonStyle(AccentButtonStyle()).frame(maxWidth: 320)
                        } else if way == nil { ProgressView() }
                    }
                    .multilineTextAlignment(.center)
                    .padding(28)
                    .frame(maxWidth: .infinity)
                }
                // Moves only where large text needs more than the screen, as on the recovery code's page.
                .scrollBounceBehavior(.basedOnSize).scrollIndicatorsFlash(onAppear: true).modifier(TellsProblem(problem: problem))
                .harborBackground()
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            }
            .tint(Color.accent)
            .presentationDetents([.large])
            .task { if way == nil { way = await LostPin.way(into: profile) } }
            // Whoever comes back to Pier later has to be let in again.
            .onChange(of: phase) { if phase == .background { passed = false; isLetOut = false; settingPin = false; newPin = nil } }
            .sheet(isPresented: $settingPin, onDismiss: { if let newPin { finish(newPin) } }) { PinSetupSheet(isChange: false) { newPin = $0 } }
        }
    }

    private var words: String {
        if passed { return "Set a new PIN for this profile, or open it without one." }
        return switch way {
        case .stays(let why): why
        case .passcode: "This \(CastHere.name) no longer has this profile's PIN. That can happen when it was set up from a backup. The \(CastHere.name)'s own passcode can open it."
        default: "Looking for this profile's PIN in your synced data"
        }
    }

    private func usePasscode() {
        // Gone first, so the same words are told again.
        problem = nil
        Task {
            passed = await LostPin.passes(profile)
            problem = passed ? nil : "That didn't work, so the profile stays locked."
        }
    }

    private func finish(_ pin: String?) {
        newPin = nil
        guard passed else { return }
        // It came in from another device meanwhile: that one counts.
        guard store.isPinLost(profile.id) else { passed = false; way = .cameBack; return }
        guard store.setPin(pin, for: profile.id) else {
            let words = "This \(CastHere.name) couldn't save that. The profile stays locked."
            guard problem != nil else { problem = words; return }
            // Gone first, so the same words are told again.
            problem = nil
            Task {
                try? await Task.sleep(for: .milliseconds(50))
                problem = words
            }
            return
        }
        dismiss()
        onOpen()
    }
}
