import SwiftUI

/// "Who's watching?": one large tile per profile, a PIN pad for locked ones, and a tile to add a profile.
struct ProfilePickerView: View {
    let finish: () -> Void

    @Environment(\.theme) private var theme
    @State private var unlocking: Profile?
    @State private var leaving: Profile?
    @State private var editor: ProfilePickerEditorTarget?
    @State private var guarded: Guarded?
    /// With those the page names. They belong to what is presented: a state beside it can still be the old one when the page is built.
    private struct Guarded: Identifiable {
        let target: ProfilePickerEditorTarget, named: [String]
        var id: String { target.id }
    }
    /// Until the profile that was chosen is open.
    @State private var isEntering = false
    @State private var arrival: ArrivedDoor?
    /// Why something can't be opened from here.
    @State private var closed: String?
    @FocusState private var focus: String?

    init(finish: @escaping () -> Void) { self.finish = finish }

    var body: some View {
        let settings = AppSettings.shared
        let active = settings.activeProfile
        VStack(spacing: 50) {
            VStack(spacing: 14) {
                Image(decorative: "HarborMark").renderingMode(.template).resizable().scaledToFit()
                    .frame(width: 60, height: 60).foregroundStyle(theme.addonGoodInk)
                Text("Who's watching?").font(.harborHero).foregroundStyle(theme.ink)
            }
            ScrollView(.horizontal) {
                HStack(alignment: .top, spacing: 54) {
                    ForEach(settings.profiles) { profile in
                        Button { pick(profile) } label: {
                            ProfilePickerTile(name: profile.name, caption: caption(profile)) {
                                SettingsProfileAvatar(profile: profile, size: 220)
                            }
                        }
                        .buttonStyle(ProfilePickerTileStyle())
                        .focused($focus, equals: profile.id)
                        .contextMenu {
                            Button { open(.edit(profile.id)) } label: {
                                Label("Edit profile", systemImage: "pencil")
                            }
                        }
                    }
                    Button { open(.new) } label: {
                        ProfilePickerTile(name: "Add profile", caption: nil) {
                            ZStack {
                                Circle().fill(theme.raised)
                                Image(systemName: "plus").font(.system(size: Studio.on ? 60 : 80, weight: Studio.on ? .regular : .medium)).foregroundStyle(theme.inkMuted)
                            }
                            .frame(width: 220, height: 220)
                        }
                    }
                    .buttonStyle(ProfilePickerTileStyle())
                    .focused($focus, equals: "add")
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 40)
                .frame(minWidth: UIScreen.main.bounds.width, alignment: .center)
            }
            .scrollClipDisabled()
            Text("Press and hold a profile to edit it.").font(.harborCaption).foregroundStyle(theme.addonHintInk)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .defaultFocus($focus, active.id)
        .onExitCommand(perform: active.pin.isEmpty && !settings.needsChoice ? { finish() } : nil)
        .fullScreenCover(item: $unlocking) { profile in
            SettingsPinPad(title: profile.name, subtitle: "Enter the PIN for this profile", expected: [profile.pin],
                           onComplete: { _ in
                               unlocking = nil
                               enter(profile)
                           },
                           onCancel: { unlocking = nil })
                .settingsCoverChrome(theme)
        }
        .fullScreenCover(item: $arrival) { door in
            ArrivedLockView(owner: door.owner, target: door.target, asks: door.asks,
                            onOpen: {
                                arrival = nil
                                if door.asks { approved(door.target) } else { enter(door.target) }
                            },
                            onCancel: { arrival = nil })
                .settingsCoverChrome(theme)
        }
        .systemAlert(closed ?? "", isPresented: Binding { closed != nil } set: { if !$0 { closed = nil } }) { Button("OK", role: .cancel) {} }
        .fullScreenCover(item: $leaving) { profile in
            SettingsPinPad(title: "Parent PIN", subtitle: "Enter the PIN to switch profiles.", expected: Self.pins(toOpen: profile),
                           onComplete: { _ in
                               leaving = nil
                               enter(profile)
                           },
                           onCancel: { leaving = nil })
                .settingsCoverChrome(theme)
        }
        .fullScreenCover(item: $guarded) { asked in
            let target = asked.target
            SettingsPinPad(title: "Enter the PIN", subtitle: target.asks ? settings.askNote(asked.named, for: target.profileID ?? "") : target == .new ? "Needed to add a profile" : "Needed to edit this profile",
                           expected: target.pins(),
                           onComplete: { pin in
                               if let id = target.profileID { settings.approve(pin, for: id, named: asked.named) }
                               guarded = nil
                               // Present the editor once the PIN cover has gone.
                               DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { editor = target }
                           },
                           onCancel: { guarded = nil })
                .settingsCoverChrome(theme)
        }
        .fullScreenCover(item: $editor) { target in
            SettingsProfileEditor(profileID: target.profileID, asked: !target.pins().isEmpty, onDone: { saved in
                editor = nil
                if let saved { leave(target, with: saved) }
            })
            .settingsCoverChrome(theme)
        }
    }

    private func caption(_ profile: Profile) -> String? {
        if profile.isKid { return "Kids" }
        return profile.pin.isEmpty && !AppSettings.shared.isShut(profile.id) ? nil : "Locked"
    }

    private func pick(_ profile: Profile) {
        if let door = ArrivedDoor.to(profile) {
            arrival = door
            return
        }
        let pins = Self.pins(toOpen: profile)
        if pins.isEmpty { enter(profile) } else if pins == [profile.pin] { unlocking = profile } else { leaving = profile }
    }

    /// A grown-up said yes to it. If it has a PIN of its own, that is still asked for, once the first page has gone.
    private func approved(_ profile: Profile) {
        let settings = AppSettings.shared
        guard settings.isShut(profile.id) || !profile.pin.isEmpty && !profile.isKid else { return enter(profile) }
        Task {
            try? await Task.sleep(for: .milliseconds(450))
            if let door = ArrivedDoor.to(profile) { arrival = door } else { unlocking = profile }
        }
    }

    /// A child's profile gives way to another one only for a grown-up, once one has a PIN (demo 109). A grown-up's own is enough.
    static func pins(toOpen profile: Profile) -> Set<String> {
        let own: Set<String> = profile.pin.isEmpty ? [] : [profile.pin], settings = AppSettings.shared, grownUps = SettingsLock.grownUpPINs
        guard settings.isChildWatching, settings.openProfileGone != nil || profile.id != settings.activeProfileID, !grownUps.isEmpty else { return own }
        return profile.isKid || own.isEmpty ? grownUps : own
    }

    private func enter(_ profile: Profile) {
        guard !isEntering else { return }
        isEntering = true
        SettingsLock.shared.lock()
        Task {
            await AppGates.open(profile: profile.id)
            isEntering = false
            finish()
        }
    }

    /// Whoever was just made here is the one watching now, with a PIN or without (BUG 579). After an edit nobody was chosen yet.
    func leave(_ target: ProfilePickerEditorTarget, with saved: String) {
        if target == .new, let made = AppSettings.shared.profiles.first(where: { $0.id == saved }) { enter(made) } else { focus = saved }
    }

    private func open(_ target: ProfilePickerEditorTarget) {
        if let note = target.closedNote { closed = note } else if target.pins().isEmpty { editor = target } else { guarded = Guarded(target: target, named: AppSettings.shared.asking.map(\.id)) }
    }
}

enum ProfilePickerEditorTarget: Identifiable, Hashable {
    case new
    case edit(String)

    var id: String {
        switch self {
        case .new: return "new"
        case .edit(let id): return id
        }
    }

    var profileID: String? {
        if case .edit(let id) = self { return id } else { return nil }
    }

    /// Why this change can't be made from here: a PIN for it is on another device.
    @MainActor var closedNote: String? {
        let settings = AppSettings.shared
        if let profile = settings.profiles.first(where: { $0.id == profileID }), settings.isShut(profile.id) { return ArrivedDoor.note(profile) }
        if asks, let id = profileID, !settings.canApprove(id) { return settings.askNote([id], for: id) }
        return settings.wayOutOwner == nil ? nil : "A grown-up's PIN was set on another device. Switch to a grown-up's profile to unlock it here."
    }

    @MainActor var asks: Bool { profileID.map(AppSettings.shared.asks) ?? false }

    /// The PINs that open this change: the profile's own, else a grown-up's. A child's own doesn't while a grown-up has one:
    /// the same page takes the limits off (BUG 109).
    @MainActor func pins() -> Set<String> {
        guard case .edit(let id) = self, let profile = AppSettings.shared.profiles.first(where: { $0.id == id }) else { return SettingsLock.parentPINs }
        if AppSettings.shared.asks(id) { return AppSettings.shared.pinsToApprove(id) }
        if profile.isKid, !SettingsLock.grownUpPINs.isEmpty { return SettingsLock.grownUpPINs }
        // No grown-up has one: a grown-up's profile may, or a forgotten one would lock them out (BUG 135).
        if profile.isKid, !AppSettings.shared.isChildWatching { return [] }
        return profile.pin.isEmpty ? SettingsLock.parentPINs : [profile.pin]
    }
}

private struct ProfilePickerTile<Avatar: View>: View {
    let name: String
    let caption: String?
    @ViewBuilder var avatar: () -> Avatar
    @Environment(\.isFocused) private var focused
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(spacing: Studio.on ? 30 : 20) {
            if Studio.on {
                avatar().studioFocus(focused, radius: 110, scale: 1.08, shadow: true)
            } else {
                avatar()
                    .overlay(Circle().strokeBorder(focused ? theme.ink : .clear, lineWidth: 6))
                    .shadow(color: .black.opacity(focused ? 0.5 : 0), radius: 26, y: 16)
            }
            VStack(spacing: 4) {
                Text(name).font(Studio.on ? .studio(28, .medium) : .harborRowTitle).foregroundStyle(focused ? theme.ink : theme.inkMuted).lineLimit(1)
                Text(caption ?? " ").font(.harborCaption).foregroundStyle(theme.addonHintInk)
            }
        }
        .frame(width: 260)
    }
}

struct ProfilePickerTileStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        ProfilePickerTileBody(configuration: configuration)
    }
}

private struct ProfilePickerTileBody: View {
    let configuration: ButtonStyle.Configuration
    @Environment(\.isFocused) private var focused

    var body: some View {
        if Studio.on {
            // The ring and the lift are on the picture itself.
            configuration.label.opacity(configuration.isPressed ? 0.8 : 1)
        } else {
            configuration.label
                .scaleEffect(configuration.isPressed ? 1.06 : (focused ? 1.12 : 1))
                .animation(.spring(response: 0.3, dampingFraction: 0.78), value: focused)
        }
    }
}
