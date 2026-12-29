import SwiftUI

/// A profile's avatar: its symbol (or emoji) on its color.
struct SettingsProfileAvatar: View {
    let profile: Profile
    var size: CGFloat = 96

    var body: some View {
        SettingsAvatarBadge(avatar: profile.avatar, color: profile.color, size: size)
            .overlay(alignment: .bottomTrailing) {
                if !profile.pin.isEmpty || AppSettings.shared.isShut(profile.id) {
                    Image(systemName: "lock.fill").font(.system(size: size * 0.16, weight: Studio.on ? .semibold : .bold)).foregroundStyle(.white)
                        .padding(size * 0.07).background(.black.opacity(0.65), in: Circle())
                        .accessibilityHidden(true)
                }
            }
    }
}

struct SettingsAvatarBadge: View {
    let avatar: String
    let color: Color
    var size: CGFloat = 96

    /// SF Symbol names are ASCII words joined by dots; anything else is drawn as text (an emoji).
    private var isSymbol: Bool {
        !avatar.isEmpty && avatar.unicodeScalars.allSatisfy { $0.isASCII && (CharacterSet.alphanumerics.contains($0) || $0 == ".") }
    }

    var body: some View {
        ZStack {
            if Studio.on {
                Circle().fill(color)
            } else {
                Circle().fill(LinearGradient(colors: [color, color.opacity(0.72)], startPoint: .top, endPoint: .bottom))
            }
            if isSymbol {
                Image(systemName: avatar).font(.system(size: size * 0.44, weight: .semibold)).foregroundStyle(.black.opacity(0.78))
            } else {
                Text(avatar.isEmpty ? "?" : avatar).font(.system(size: size * 0.5))
            }
        }
        .frame(width: size, height: size)
        // The name always stands beside it, so VoiceOver would only add the symbol's own name.
        .accessibilityHidden(true)
    }
}

/// Profiles: who uses this Apple TV. Each has its own settings, accounts, library and history.
struct SettingsProfilesSection: View {
    @Environment(\.theme) private var theme
    @Environment(\.navigate) private var navigate
    @State private var unlocking: Profile?
    /// It came from another device and a grown-up has to say yes to it first (BUG 882).
    @State private var approving: Approving?
    /// With all that wait then: the page names those of them its PIN opens. They belong to what is presented: a state beside it can still be the old one when the page is built.
    private struct Approving: Identifiable {
        let profile: Profile, named: [String]
        var id: String { profile.id }
    }
    @State private var toldAll = false
    @State private var closed: String?

    var body: some View {
        let settings = AppSettings.shared
        SettingsStack {
            ForEach(settings.profiles) { profile in
                Button {
                    if settings.isShut(profile.id) { closed = ArrivedDoor.note(profile) } else if settings.asks(profile.id), !settings.canApprove(profile.id) { closed = settings.askNote([profile.id], for: profile.id) } else if settings.asks(profile.id) { approving = Approving(profile: profile, named: settings.asking.map(\.id)) } else if KidGuard.pinsToEdit(profile).isEmpty { navigate(SettingsProfileEditor.route(profile.id)) } else { unlocking = profile }
                } label: {
                    HStack(spacing: 22) {
                        SettingsProfileAvatar(profile: profile, size: 64)
                        ListRowLabel(title: profile.name, detail: facts(profile),
                                     value: profile.id == settings.activeProfileID ? "Watching now" : nil, showsChevron: true)
                    }
                }
                .buttonStyle(ListRowButtonStyle(selected: profile.id == settings.activeProfileID))
            }
            SettingsLinkRow(symbol: "plus.circle", title: "Add a profile",
                            detail: "A separate library, history, accounts and settings") { SettingsProfileEditor.route(nil) }
            SettingsHeading("Switch")
            SettingsActionRow(symbol: "person.2.circle", title: "Switch profile", detail: "Show the \"Who's watching?\" screen") {
                NotificationCenter.default.post(name: .harborShowProfilePicker, object: nil)
            }
            ToggleRow(symbol: "person.crop.circle.badge.questionmark", title: "Ask who's watching when Pier opens",
                      detail: "Only when there is more than one profile. One with a PIN always asks for it.",
                      isOn: Binding { settings[.askWhoAtLaunch] } set: { settings[.askWhoAtLaunch] = $0; toldAll = false })
            if CloudSync.shared.isSignedIn {
                SettingsActionRow(symbol: "rectangle.on.rectangle", title: "Use on all my devices",
                                  detail: toldAll ? "Done. Your other devices change the next time they sync."
                                      : settings[.askWhoAtLaunch] ? "Turns the question on for every device in your Pier account"
                                      : "Turns the question off on every device in your Pier account") {
                    CloudSync.shared.askEverywhere()
                    toldAll = true
                }
            }
            SettingsNote("A profile with a PIN asks for it when it is chosen and before it can be edited. A kid's PIN is set by a grown-up. Kid profiles see only what a kid should and cannot open Settings without a grown-up's PIN.")
        }
        .systemAlert(closed ?? "", isPresented: Binding { closed != nil } set: { if !$0 { closed = nil } }) { Button("OK", role: .cancel) {} }
        .fullScreenCover(item: $approving) { asked in
            let profile = asked.profile
            SettingsPinPad(title: profile.name, subtitle: settings.askNote(asked.named, for: profile.id), expected: settings.pinsToApprove(profile.id),
                           onComplete: { pin in
                               approving = nil
                               if settings.approve(pin, for: profile.id, named: asked.named) { navigate(SettingsProfileEditor.route(profile.id, asked: true)) }
                           },
                           onCancel: { approving = nil })
                .settingsCoverChrome(theme)
        }
        .fullScreenCover(item: $unlocking) { profile in
            let pins = KidGuard.pinsToEdit(profile), own = pins == [profile.pin]
            SettingsPinPad(title: own ? profile.name : "Parent PIN", subtitle: own ? "Enter this profile's PIN to edit it" : "Enter \(KidGuard.whose) PIN to edit \(profile.name)", expected: pins,
                           onComplete: { _ in
                               unlocking = nil
                               navigate(SettingsProfileEditor.route(profile.id, asked: pins.isSubset(of: SettingsLock.grownUpPINs)))
                           },
                           onCancel: { unlocking = nil })
                .settingsCoverChrome(theme)
        }
    }

    private func facts(_ profile: Profile) -> String? {
        var parts: [String] = []
        if profile.isKid { parts.append("Kid profile") }
        if !profile.pin.isEmpty || AppSettings.shared.isShut(profile.id) { parts.append("PIN locked") }
        if LastPin.hasWaiting(profile) { parts.append("Changed on another device") }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

/// Creates or edits a profile. `profileID == nil` makes a new one on Save.
struct SettingsProfileEditor: View {
    let profileID: String?
    /// A grown-up's PIN was given to get here.
    var asked = false
    /// Called after saving or deleting, with the saved profile's id (nil after a delete or cancel).
    var onDone: ((String?) -> Void)? = nil

    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var avatar = "person.fill"
    @State private var colorIndex = 0
    @State private var isKid = false
    @State private var pin = ""
    @State private var loaded = false
    @State private var choosingPIN = false
    @State private var confirmDelete = false
    @State private var asking: Guarded?
    @State private var passed = false
    @State private var tellSwitch = false
    @State private var tellOwnPin = false
    @State private var newCode: Profile?
    @State private var tellAsk = false
    /// The grown-up a PIN is suggested for, and the one who is setting it.
    @State private var suggestion: Profile?
    @State private var suggested: Profile?
    @State private var savedID: String?

    /// What waits for a grown-up's PIN.
    enum Guarded: String, Identifiable { case save, delete, pin, change, code; var id: String { rawValue } }

    static let avatars = ["person.fill", "face.smiling.inverse", "star.fill", "heart.fill", "bolt.fill", "moon.stars.fill",
                          "sun.max.fill", "leaf.fill", "flame.fill", "pawprint.fill", "gamecontroller.fill", "music.note",
                          "film.fill", "popcorn.fill", "sparkles", "teddybear.fill", "crown.fill", "globe.americas.fill"]

    static func route(_ id: String?, asked: Bool = false) -> Route {
        Route(id: "settings-profile:\(id ?? "new")") { SettingsProfileEditor(profileID: id, asked: asked) }
    }

    private var existing: Profile? { profileID.flatMap { id in AppSettings.shared.profiles.first { $0.id == id } } }
    private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        let settings = AppSettings.shared
        ScrollView {
            SettingsStack(spacing: 16) {
                HStack(spacing: 30) {
                    SettingsAvatarBadge(avatar: avatar, color: Profile.avatarColors[colorIndex % Profile.avatarColors.count], size: 132)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(existing == nil ? "New profile" : "Edit profile").font(.harborTitle).foregroundStyle(theme.ink)
                        Text(trimmedName.isEmpty ? "Give it a name" : trimmedName).font(Studio.on ? .studio(Studio.labelSize) : .harborBody).foregroundStyle(theme.inkMuted)
                    }
                }
                .padding(.bottom, 12)
                .settingsBlock()

                if let existing, LastPin.hasWaiting(existing) {
                    let isOpen = SettingsLock.grownUpPINs.isEmpty, note = LastPin.note(existing)
                    SettingsActionRow(symbol: "arrow.triangle.2.circlepath", title: note.title, detail: note.detail) {
                        if AppSettings.shared.needsOwnPin { tellOwnPin = true } else if isOpen { useWaiting() } else { asking = .change }
                    }
                }

                SettingsField(label: "Name", placeholder: "Name", text: $name, contentType: .name)

                SettingsHeading("Picture")
                ScrollView(.horizontal) {
                    HStack(spacing: 20) {
                        ForEach(Self.avatars, id: \.self) { symbol in
                            Button { avatar = symbol } label: {
                                Image(systemName: symbol).font(.system(size: 34, weight: Studio.on ? .medium : .semibold))
                                    .foregroundStyle(avatar == symbol ? (Studio.on ? theme.canvas : theme.onAccent) : theme.ink)
                                    .frame(width: 92, height: 92)
                                    .background(avatar == symbol ? (Studio.on ? theme.ink : theme.accent) : theme.raised)
                            }
                            .buttonStyle(CardButtonStyle(radius: 46))
                            .accessibilityAddTraits(avatar == symbol ? .isSelected : [])
                        }
                    }
                    .padding(.vertical, 18).padding(.horizontal, 12)
                }
                .scrollClipDisabled()
                .focusSection()
                .settingsBlock()

                SettingsHeading("Color")
                HStack(spacing: 20) {
                    ForEach(Profile.avatarColors.indices, id: \.self) { index in
                        Button { colorIndex = index } label: {
                            Profile.avatarColors[index]
                                .frame(width: 76, height: 76)
                                .overlay { if colorIndex == index { Image(systemName: "checkmark").font(.system(size: 30, weight: Studio.on ? .semibold : .bold)).foregroundStyle(.black.opacity(0.75)) } }
                        }
                        .buttonStyle(CardButtonStyle(radius: 38))
                        .accessibilityLabel("Color \(index + 1)")
                        .accessibilityAddTraits(colorIndex == index ? .isSelected : [])
                    }
                }
                .padding(.vertical, 12).padding(.horizontal, 12)
                .focusSection()
                .settingsBlock()

                SettingsHeading("Access")
                ToggleRow(symbol: "figure.and.child.holdinghands", title: "Kid profile",
                          detail: "Only shows titles rated for children and keeps Settings behind a grown-up's PIN",
                          isOn: Binding { isKid } set: { on in change { $0.isKid = on } })
                if isKid, ParentalGate.opensNoFilms {
                    SettingsNote("Without a parent PIN or a TMDB key, movies and shows can't be opened in this profile.")
                }
                SettingsActionRow(symbol: pin.isEmpty ? "lock.open" : "lock.fill", title: pin.isEmpty ? "Set a PIN" : "Change the PIN",
                                  detail: "Four digits asked for when this profile is chosen", value: pin.isEmpty ? "No PIN" : "PIN set") {
                    setPIN()
                }
                if let existing, !isKid, !pin.isEmpty, pin == existing.pin, let title = TVCloudHome.shared.sync.codeButton(existing.id) {
                    SettingsActionRow(symbol: "key", title: title, detail: "Opens the profile if the PIN is lost") { asking = .code }
                }
                if !pin.isEmpty {
                    SettingsActionRow(symbol: "lock.slash", title: "Remove the PIN") { change { $0.pin = "" } }
                }

                HStack(spacing: 20) {
                    Button(existing == nil ? "Create profile" : "Save") { save() }
                        .buttonStyle(HarborButtonStyle(.primary))
                        .disabled(trimmedName.isEmpty)
                    if onDone != nil {
                        Button("Cancel") { onDone?(nil) }.buttonStyle(HarborButtonStyle(.secondary))
                    }
                    if existing != nil, settings.profiles.count > 1 {
                        Button("Delete profile") { delete() }.buttonStyle(HarborButtonStyle(.destructive))
                    }
                }
                .padding(.top, 26)
                .focusSection()
                .settingsBlock()
            }
            .frame(maxWidth: 1240, alignment: .leading)
            .padding(.horizontal, Metrics.gutter)
            .padding(.top, 40)
            .padding(.bottom, 80)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .onAppear(perform: load)
        .fullScreenCover(isPresented: $choosingPIN) {
            SettingsPinSetup(onDone: { pin = $0; choosingPIN = false }, onCancel: { choosingPIN = false })
                .settingsCoverChrome(theme)
        }
        .fullScreenCover(item: $asking) { what in
            SettingsPinPad(title: what == .delete ? "Delete \(existing?.name ?? "this profile")?" : what == .code ? existing?.name ?? "" : "Parent PIN",
                           subtitle: what == .code ? "Enter the PIN for this profile" : what == .delete ? KidGuard.deleteNote(of: existing?.name ?? "", own: onDone == nil && profileID == AppSettings.shared.activeProfileID)
                               : "Enter \(KidGuard.whose) PIN to " + (what == .save ? "save this change" : what == .change ? "use the change here" : "set a PIN here"),
                           expected: Self.pins(for: what, existing),
                           onComplete: { _ in
                               asking = nil
                               if what != .delete, what != .code { passed = true }
                               // Once the PIN cover has gone.
                               DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) {
                                   switch what {
                                   case .save: save()
                                   case .delete: remove()
                                   case .pin: setPIN()
                                   case .change: useWaiting()
                                   case .code: newCode = existing
                                   }
                               }
                           },
                           onCancel: { asking = nil })
                .settingsCoverChrome(theme)
        }
        .systemAlert("Set a PIN for \(suggestion?.name ?? "")?", isPresented: Binding { suggestion != nil } set: { if !$0 { suggestion = nil } }, presenting: suggestion) { grownUp in
            Button("Set a PIN") {
                // Once the question has gone.
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { suggested = grownUp }
            }
            Button("Not now", role: .cancel) { finish(savedID) }
        } message: { _ in
            Text("Without one, \(trimmedName) can leave the kids page and open every other profile.")
        }
        .fullScreenCover(item: $suggested, onDismiss: { finish(savedID) }) { grownUp in
            SettingsPinSetup(onDone: { pin in
                if var one = AppSettings.shared.profiles.first(where: { $0.id == grownUp.id }) {
                    one.pin = pin
                    AppSettings.shared.changeByHand(one)
                }
                suggested = nil
            }, onCancel: { suggested = nil })
            .settingsCoverChrome(theme)
        }
        .fullScreenCover(item: $newCode) { profile in RecoveryCodeView(profile: profile) { newCode = nil }.settingsCoverChrome(theme) }
        .systemAlert(KidGuard.ownPinNote, isPresented: $tellOwnPin) { Button("OK", role: .cancel) {} }
        .systemAlert("Switch to a grown-up's profile", isPresented: $tellSwitch) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(existing?.isKid == false ? "A grown-up's profile can only be deleted or made a kid's from there." : "A kid's PIN and limits can only be changed from there.")
        }
        .systemAlert(KidGuard.askNote(trimmedName), isPresented: $tellAsk) {
            Button("OK", role: .cancel) {}
        }
        .systemAlert("Delete \(existing?.name ?? "this profile")?", isPresented: $confirmDelete) {
            Button("Delete", role: .destructive) {
                remove()
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Its settings, sign-ins and history on this Apple TV are removed." + (CloudSync.shared.isSignedIn && existing?.id != TVCloudHome.shared.firstID ? " The profile goes on your other devices too." : "")
                 + " Accounts on Stremio, Trakt and other services are not touched.")
        }
    }

    private func load() {
        guard !loaded else { return }
        loaded = true
        if let existing {
            name = existing.name; avatar = existing.avatar; colorIndex = existing.colorIndex
            isKid = existing.isKid; pin = existing.pin
        } else {
            colorIndex = AppSettings.shared.profiles.count % Profile.avatarColors.count
        }
    }

    /// The page then shows what holds from now on, with the name and picture typed so far.
    private func useWaiting() {
        guard let profileID else { return }
        LastPin.use(for: profileID)
        if let existing { isKid = existing.isKid; pin = existing.pin }
    }

    private var draft: Profile {
        var profile = existing ?? Profile(id: "", name: trimmedName)
        profile.isKid = isKid; profile.pin = pin
        return profile
    }

    /// Whether this may be changed from the profile that is open; if not, it says so. A PIN is asked for on Save.
    private func allowed(_ edit: (inout Profile) -> Void) -> Bool {
        var next = draft
        edit(&next)
        let answer = KidGuard.toSave(next, over: existing, asked: asked || passed)
        (tellSwitch, tellOwnPin, tellAsk) = (answer == .switchProfile, answer == .ownPinFirst, answer == .askGrownUp)
        return !tellSwitch && !tellOwnPin && !tellAsk
    }

    private func change(_ edit: (inout Profile) -> Void) {
        guard allowed(edit) else { return }
        var next = draft
        edit(&next)
        isKid = next.isKid; pin = next.pin
    }

    /// Goes on, asks for a grown-up's PIN first, or says where it can be done.
    private func guarded(_ answer: KidGuard.Answer, _ what: Guarded) -> Bool {
        switch answer {
        case .free: return true
        case .pin: asking = what
        case .switchProfile: tellSwitch = true
        case .ownPinFirst: tellOwnPin = true
        case .askGrownUp: tellAsk = true
        }
        return false
    }

    /// Asks before the new digits are typed, not after.
    /// What has to be typed first. A recovery code opens the profile later: it takes that profile's own PIN, however this page was opened.
    static func pins(for what: Guarded, _ profile: Profile?) -> Set<String> {
        guard what == .code else { return SettingsLock.grownUpPINs }
        return profile.map { $0.countsPin ? [$0.pin] : [] } ?? []
    }
    private func setPIN() {
        var next = draft
        next.pin = "-"
        if guarded(KidGuard.toSave(next, over: existing, asked: asked || passed), .pin) { choosingPIN = true }
    }

    private func delete() {
        guard let existing, guarded(KidGuard.toDelete(existing), .delete) else { return }
        confirmDelete = true
    }

    private func remove() {
        if let profileID { AppSettings.shared.deleteProfile(id: profileID) }
        finish(nil)
    }

    private func save() {
        // Its lock came while this page was open: nothing here holds any more.
        if let existing, AppSettings.shared.isShut(existing.id) || AppSettings.shared.asks(existing.id) { dismiss(); return }
        guard guarded(KidGuard.toSave(draft, over: existing, asked: asked || passed), .save) else { return }
        let settings = AppSettings.shared, wasKid = existing?.isKid == true
        var profile = existing ?? settings.addProfile(name: trimmedName, isKid: isKid, avatar: avatar)
        if existing == nil { TVCloudHome.shared.sync.profileMade(profile.id, with: GrownUpPin.behind) }
        profile.name = trimmedName
        profile.avatar = avatar
        profile.colorIndex = colorIndex
        profile.isKid = isKid
        profile.pin = pin
        settings.changeByHand(profile)
        savedID = profile.id
        if isKid, !wasKid, let grownUp = KidGuard.suggestsPIN() { suggestion = grownUp } else { finish(profile.id) }
    }

    private func finish(_ id: String?) {
        if let onDone { onDone(id) } else { dismiss() }
    }
}
