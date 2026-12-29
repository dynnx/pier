import SwiftUI

/// A person's picture: their symbol or emoji on their colour.
struct ProfileAvatar: View {
    let avatar: String
    let color: Color
    var size: CGFloat = 44
    var isLocked = false

    init(avatar: String, color: Color, size: CGFloat = 44, isLocked: Bool = false) {
        self.avatar = avatar; self.color = color; self.size = size; self.isLocked = isLocked
    }
    init(_ profile: Profile, size: CGFloat = 44) {
        self.init(avatar: profile.avatar, color: profile.color, size: size, isLocked: ProfileStore.shared.hasPin(profile.id))
    }

    /// SF Symbol names are plain words joined by dots; anything else is an emoji.
    private var isSymbol: Bool {
        !avatar.isEmpty && avatar.unicodeScalars.allSatisfy { $0.isASCII && (CharacterSet.alphanumerics.contains($0) || $0 == ".") }
    }

    var body: some View {
        ZStack {
            if Studio.wins(.settings) {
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
        .overlay(alignment: .bottomTrailing) {
            if isLocked, size >= 40 {
                Image(systemName: "lock.fill").font(.system(size: max(size * 0.14, 9), weight: .bold)).foregroundStyle(.white)
                    .padding(size * 0.07).background(.black.opacity(0.7), in: Circle())
            }
        }
        .accessibilityHidden(true)
    }
}

/// Covers the app with "Who's watching?" while `ProfileStore.isPicking`.
struct ProfilePickerGate: ViewModifier {
    private var store: ProfileStore { .shared }

    func body(content: Content) -> some View {
        content
            .id(store.generation)
            .defaultAppStorage(ProfileSpace(id: store.activeID).defaults)
            .accessibilityHidden(store.isPicking)
            .overlay {
                if store.isPicking {
                    ProfilePickerView().transition(.opacity)
                }
            }
            .animation(.harbor(), value: store.isPicking)
    }
}

/// "Who's watching?": one tile per person, a PIN for the locked ones, and a tile to add someone.
struct ProfilePickerView: View {
    private enum Ask: Identifiable {
        case approve(Profile), enter(Profile), leave(Profile), edit(Profile), new
        var id: String {
            switch self {
            case .approve(let p): "approve" + p.id
            case .enter(let p): "enter" + p.id
            case .leave(let p): "leave" + p.id
            case .edit(let p): "edit" + p.id
            case .new: "new"
            }
        }
    }
    private struct Editing: Identifiable { let id = UUID(); var profile: Profile?; var isVerified = false }

    @State private var asking: Ask?
    @State private var editing: Editing?
    /// Who was just added here. They are let in once the page they were made on has gone.
    @State private var made: String?
    /// A grown-up said yes to it, and it has a PIN of its own.
    @State private var after: Profile?
    @State private var isManaging = false
    @ScaledMetric(relativeTo: .body) private var tile: CGFloat = 104
    private var store: ProfileStore { .shared }

    var body: some View {
        GeometryReader { geo in
        ScrollView {
            VStack(spacing: 34) {
                VStack(spacing: 10) {
                    Image("HarborMark").renderingMode(.template).resizable().scaledToFit().frame(width: 40, height: 40)
                        .foregroundStyle(Studio.wins(.settings) ? Color.ink : Color.accent).accessibilityHidden(true)
                    Text(isManaging ? "Edit profiles" : "Who's watching?").font(Studio.wins(.settings) ? .studio(30, .semibold) : .display(30)).foregroundStyle(Color.ink)
                        .multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: min(tile, 150) + 16, maximum: 180), spacing: 12, alignment: .top)], spacing: 26) {
                    ForEach(store.profiles) { profile in
                        Button { pick(profile) } label: { label(profile) }.buttonStyle(.pressScale)
                    }
                    Button { add() } label: {
                        VStack(spacing: 10) {
                            Image(systemName: "plus").font(.system(size: 32, weight: .medium)).foregroundStyle(Color.inkMuted)
                                .frame(width: 92, height: 92).background(Color.elevated, in: Circle())
                                .overlay(Circle().strokeBorder(Studio.wins(.settings) ? Color.clear : Color.edgeSoft, lineWidth: 1))
                            Text("Add someone").font(Studio.wins(.settings) ? .studio(Studio.bodySize, .medium) : .subheadline.weight(.semibold)).foregroundStyle(Color.inkMuted)
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.pressScale)
                }
                .frame(maxWidth: 620)
                if Studio.wins(.settings) {
                    manageButton.buttonStyle(.studio(isManaging ? .primary : .secondary))
                } else {
                    manageButton.buttonStyle(GlassPillStyle())
                }
            }
            .padding(.horizontal, Spacing.page).padding(.vertical, 40)
            .frame(maxWidth: .infinity, minHeight: geo.size.height)
        }
        .scrollBounceBehavior(.basedOnSize)
        }
        .harborPlainBackground()
        .sheet(item: $asking, onDismiss: { if let next = after { after = nil; asking = .enter(next) } }) { ask in
            switch ask {
            case .approve(let p):
                ArrivedLockSheet(owner: p, target: p) { if store.isShut(p.id) || store.hasPin(p.id) && !p.isKid { after = p } else { store.switchTo(p.id, parent: true) } }
            case .enter(let p) where store.isShut(p.id):
                ArrivedLockSheet(owner: p, target: p)
            case .leave(let p) where store.needsWayOut:
                ArrivedLockSheet(owner: store.wayOutOwner ?? store.active, target: p)
            case .enter(let p) where !p.isKid && store.isPinLost(p.id) && !store.pinNote(for: p, "").canEnter:
                LostPinSheet(profile: p) { store.switchTo(p.id, parent: true) }
            case .enter(let p):
                ProfilePinSheet(title: p.name, note: store.pinNote(for: p, "Enter the PIN for this profile"), check: { store.checkPin($0, for: p.id) }, wait: { store.pinWait(for: p.id) }) {
                    // A grown-up's own PIN is a grown-up's PIN. A kid's isn't, and is only asked for when no grown-up's is needed.
                    store.switchTo(p.id, parent: !p.isKid)
                }
            case .leave(let p):
                ProfilePinSheet(title: p.name, note: store.grownUpPinNote(), check: store.checkGrownUpPin, wait: store.grownUpPinWait) { store.switchTo(p.id, parent: true) }
            case .edit(let p):
                EditPinSheet(profile: p, gate: store.editGate(for: p, picking: true)) { open(p, verified: $0) }
            case .new:
                ProfilePinSheet(title: "Add someone", note: store.grownUpPinNote(), check: store.checkGrownUpPin, wait: store.grownUpPinWait) { open(nil, verified: true) }
            }
        }
        .sheet(item: $editing, onDismiss: letIn) { edit in
            NavigationStack { ProfileEditorView(profile: edit.profile, isSheet: true, isVerified: edit.isVerified) { made = $0 } }.harborSheetBackground()
        }
    }

    private var manageButton: some View {
        Button(isManaging ? "Done" : "Edit profiles") { withAnimation(.harbor()) { isManaging.toggle() } }
    }

    private func label(_ profile: Profile) -> some View {
        VStack(spacing: 10) {
            ProfileAvatar(profile, size: 92)
                .overlay {
                    if isManaging {
                        Circle().fill(.black.opacity(0.45))
                        Image(systemName: "pencil").font(.system(size: 26, weight: .semibold)).foregroundStyle(.white)
                    } else if profile.id == store.activeID {
                        Circle().strokeBorder(Color.ink, lineWidth: Studio.wins(.settings) ? 2 : 3).padding(-5)
                    }
                }
            VStack(spacing: 2) {
                Text(profile.name).font(Studio.wins(.settings) ? .studio(Studio.bodySize, .medium) : .subheadline.weight(.semibold)).foregroundStyle(Color.ink).lineLimit(1)
                if let kid = profile.kid { Text("Kids, \(kid.age)+").font(.caption).foregroundStyle(Color.inkSubtle) }
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(profile.name + (profile.isKid ? ", kids profile" : "") + (store.hasPin(profile.id) ? ", locked" : ""))
        .accessibilityAddTraits(profile.id == store.activeID ? [.isButton, .isSelected] : .isButton)
    }

    private func pick(_ profile: Profile) {
        Haptics.tap()
        if isManaging {
            if store.editGate(for: profile, picking: true) == .open { open(profile) } else { asking = .edit(profile) }
        } else if store.asks(profile.id) {
            asking = .approve(profile)
        } else if store.needsGrownUp(for: profile.id), profile.isKid || !store.hasPin(profile.id) {
            asking = .leave(profile)
        } else if store.hasPin(profile.id), !(store.mayLeave && profile.isKid) {
            asking = .enter(profile)
        } else {
            store.switchTo(profile.id)
        }
    }

    private func add() {
        Haptics.tap()
        if store.editGate(for: nil, picking: true) == .open { open(nil) } else { asking = .new }
    }

    private func letIn() {
        guard let id = made else { return }
        made = nil
        store.letIn(id)
    }

    private func open(_ profile: Profile?, verified: Bool = false) {
        Task {
            // The PIN sheet has to be gone before another can come up.
            try? await Task.sleep(for: .milliseconds(450))
            editing = Editing(profile: profile, isVerified: verified)
        }
    }
}

/// Asks for the PIN it takes to change someone's profile: their own, or a grown-up's. `then` hears whether it was a grown-up's.
/// A kid's own PIN keeps brothers and sisters out. What a kid may see is up to a grown-up.
struct EditPinSheet: View {
    let profile: Profile
    let gate: ProfileStore.EditGate
    let then: (Bool) -> Void
    private var store: ProfileStore { .shared }
    /// As it was when this came up: the right PIN ends it.
    @State private var asks: Bool
    /// All that waited then. The page names those of them that still do (BUG 941).
    @State private var waiting: [String]
    init(profile: Profile, gate: ProfileStore.EditGate, then: @escaping (Bool) -> Void) {
        (self.profile, self.gate, self.then) = (profile, gate, then)
        let store = ProfileStore.shared
        (_asks, _waiting) = (State(initialValue: store.asks(profile.id)), State(initialValue: store.asking.map(\.id)))
    }
    var body: some View {
        if asks, !store.canApprove(profile.id) {
            // Nobody's PIN was given then, so what comes next asks as always.
            ArrivedLockSheet(owner: profile, target: profile) {}
        } else if asks {
            ProfilePinSheet(title: profile.name, note: store.askNote(waiting, for: profile.id), check: { store.approve($0, for: profile.id, named: waiting) }, wait: { store.approveWait(for: profile.id) }) { then(true) }
        } else {
            sheet
        }
    }
    @ViewBuilder private var sheet: some View {
        let isOwn = gate == .ownPin
        ProfilePinSheet(title: profile.name, note: isOwn ? store.pinNote(for: profile, "Enter the PIN to edit this profile") : store.grownUpPinNote("Enter a grown-up's PIN to edit this profile"),
                        check: { isOwn ? store.checkPin($0, for: profile.id) : store.checkGrownUpPin($0) },
                        wait: { isOwn ? store.pinWait(for: profile.id) : store.grownUpPinWait() }) { then(!isOwn) }
    }
}

/// Asks for a PIN that isn't the parental controls' own.
struct ProfilePinSheet: View {
    let title: String
    let note: ProfileStore.PinNote
    let check: (String) -> Bool
    /// Seconds until a PIN may be tried again.
    let wait: () -> TimeInterval
    /// Off when something else follows in the same sheet.
    var closes = true
    var button = "Unlock"
    let onUnlocked: () -> Void

    @State private var pin = ""
    @State private var error: String?
    @FocusState private var focused: Bool
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            PinPage {
                PinTitle(title, classic: 26, hint: note.canEnter ? note.text : "")
                TimelineView(.periodic(from: .now, by: 1)) { _ in
                    let left = wait()
                    PinHint(isNeeded: left > 0 || error != nil || !note.canEnter) {
                        Text(left > 0 ? PinTries.message(left) : error ?? note.text).monospacedDigit()
                            .font(.subheadline).foregroundStyle(left > 0 || error != nil ? Color.danger : Color.inkMuted)
                            .multilineTextAlignment(.center)
                    }
                }
            } entry: {
                if note.canEnter {
                    PinDots(count: pin.count, length: max(4, pin.count))
                        .contentShape(Rectangle()).onTapGesture { focused = true }
                        .accessibilityLabel("PIN, \(pin.count) digits entered")
                    TextField("", text: $pin)
                        .keyboardType(.numberPad).focused($focused)
                        .frame(width: 1, height: 1).opacity(0.01).accessibilityHidden(true)
                        .onChange(of: pin) { _, new in
                            let digits = String(new.filter { $0.isASCII && $0.isNumber }.prefix(ParentalStore.pinLengthRange.upperBound))
                            if digits != new { pin = digits } else if !digits.isEmpty { error = nil }
                        }
                    Button { submit() } label: { PinButtonName(button) }.buttonStyle(AccentButtonStyle()).frame(maxWidth: 320)
                        .disabled(pin.count < ParentalStore.pinLengthRange.lowerBound)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .harborBackground()
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .onAppear { focused = note.canEnter }
        }
        .tint(Color.accent)
        .presentationDetents([.large])
    }

    private func submit() {
        guard wait() == 0 else { return }
        if check(pin) {
            Haptics.success()
            if closes { dismiss() }
            onUnlocked()
        } else {
            Haptics.warn()
            pin = ""
            error = "That PIN isn't right. Try again."
        }
    }
}

/// Settings, add-ons and the TV remote, opened from a child's profile: a grown-up's PIN first, and again after the app was
/// left. Without any PIN only the remote opens.
struct GrownUpGate<Content: View>: View {
    var isRemote = false
    @ViewBuilder let content: () -> Content
    @Environment(AppRouter.self) private var router
    @State private var isOpen = false
    private var store: ProfileStore { .shared }

    var body: some View {
        Group {
            switch isOpen ? .open : KidsGate.door {
            case .pin:
                ProfilePinSheet(title: "For grown-ups", note: store.grownUpPinNote(), check: store.checkGrownUpPin,
                                wait: store.grownUpPinWait, closes: false) { isOpen = true }
            case .shut where !isRemote:
                NavigationStack {
                    EmptyStateView(symbol: "lock.fill", title: "This page is locked", message: "Ask a grown-up to switch profiles.", actionTitle: "Switch profile") {
                        router.sheet = nil
                        withAnimation(.harbor()) { store.isPicking = true }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .harborBackground()
                    .toolbar { DoneToolbar() }
                }
                .tint(Color.accent)
            default:
                content()
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in isOpen = false }
    }
}

/// Makes or changes a profile. Nothing is saved until Save.
struct ProfileEditorView: View {
    let profile: Profile?
    var isSheet = false
    /// A grown-up's PIN was just given.
    var isVerified = false
    /// Hears who was just added.
    var onAdded: (String) -> Void = { _ in }

    @State private var draft = Profile(id: "", name: "")
    @State private var loaded = false
    @State private var isKid = false
    @State private var kid = KidSettings()
    /// nil: leave as it is, "": remove it.
    @State private var newPin: String?
    @State private var settingPin = false
    @State private var askingFirst: ProfileStore.PinNote?
    @State private var confirmDelete = false
    @State private var askingDelete: ProfileStore.PinNote?
    /// Another device changed this child's limits, and a grown-up is about to let that in.
    @State private var askingChange = false
    /// The grown-up a PIN is suggested for, and the one who is setting it.
    @State private var suggestion: Profile?
    @State private var suggested: Profile?
    /// The device refused the PIN: what to tell.
    @State private var pinProblem: String?
    @State private var askingCode = false
    @State private var newCode: Profile?
    @Environment(\.dismiss) private var dismiss
    private var store: ProfileStore { .shared }

    /// What VoiceOver calls the pictures and the colors, in the same order.
    private static let avatarNames = ["Person", "Smiley", "Star", "Heart", "Lightning", "Moon and stars", "Sun", "Leaf", "Flame", "Paw", "Game controller",
                                      "Music note", "Film", "Popcorn", "Sparkles", "Teddy bear", "Crown", "Globe"]
    private static let colorNames = ["Orange", "Blue", "Green", "Purple", "Pink", "Yellow", "Teal", "Gray"]
    static let avatars = ["person.fill", "face.smiling.inverse", "star.fill", "heart.fill", "bolt.fill", "moon.stars.fill",
                          "sun.max.fill", "leaf.fill", "flame.fill", "pawprint.fill", "gamecontroller.fill", "music.note",
                          "film.fill", "popcorn.fill", "sparkles", "teddybear.fill", "crown.fill", "globe.americas.fill"]

    private var name: String { draft.name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var hasPin: Bool { newPin.map { !$0.isEmpty } ?? (profile.map { store.hasPin($0.id) } ?? false) }
    /// Nothing says a film's age rating and nobody can decide.
    private var cannotOpen: String? { KidsGate.settingsNote(hasPin: store.hasGrownUpPin, hasKey: AppSettings.hasTMDB(in: profile?.id)) }
    /// The first profile holds the phone's own accounts and settings, so it stays a grown-up's.
    private var canBeKid: Bool { profile?.id != ProfileSpace.firstID }

    var body: some View {
        Form {
            Section {
                VStack(spacing: 16) {
                    ProfileAvatar(avatar: draft.avatar, color: draft.color, size: 96)
                    TextField("Name", text: $draft.name)
                        .font(.title3.weight(.semibold)).multilineTextAlignment(.center)
                        .textContentType(.name).submitLabel(.done).settingsField()
                }
                .frame(maxWidth: .infinity).padding(.vertical, 8)
            }
            .harborRows()

            if let profile, let held = store.profiles.first(where: { $0.id == profile.id }), store.hasWaiting(held) {
                Section {
                    Button { if store.hasGrownUpPin { askingChange = true } else { useWaiting() } } label: {
                        Text(store.waitingNote(held))
                            .font(.subheadline).foregroundStyle(Color.inkMuted).frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .harborRows()
            }

            Section {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 46), spacing: 8)], spacing: 8) {
                    ForEach(Self.avatars, id: \.self) { symbol in
                        Button { Haptics.select(); draft.avatar = symbol } label: {
                            Image(systemName: symbol).font(.system(size: 18, weight: .semibold))
                                .foregroundStyle(draft.avatar == symbol ? Color.onAccent : Color.ink)
                                .frame(width: 44, height: 44)
                                .background(draft.avatar == symbol ? Color.accent : Color.raised, in: Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(Self.avatars.firstIndex(of: symbol).map { Self.avatarNames[$0] } ?? "Picture")
                        .accessibilityAddTraits(draft.avatar == symbol ? .isSelected : [])
                    }
                }
                .padding(.vertical, 4)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 46), spacing: 8)], spacing: 8) {
                    ForEach(Profile.avatarColors.indices, id: \.self) { i in
                        Button { Haptics.select(); draft.colorIndex = i } label: {
                            Circle().fill(Profile.avatarColors[i]).frame(width: 34, height: 34)
                                .overlay { if draft.colorIndex == i { Image(systemName: "checkmark").font(.system(size: 14, weight: .bold)).foregroundStyle(.black.opacity(0.75)) } }
                                .frame(width: 44, height: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(i < Self.colorNames.count ? Self.colorNames[i] : "Color \(i + 1)")
                        .accessibilityAddTraits(draft.colorIndex == i ? .isSelected : [])
                    }
                }
                .padding(.vertical, 4)
            } header: {
                SettingsHeader("Picture")
            }
            .harborRows()

            if canBeKid, !store.changesLooksOnly {
                Section {
                    SettingToggle(title: "Kids profile", detail: "Opens on a page made for children and keeps everything else away.", isOn: $isKid.animation(.harbor()))
                    if isKid {
                        SettingPicker(selection: $kid.age) {
                            ForEach(KidsGate.ages, id: \.self) { Text("\($0) and up").tag($0) }
                        } label: { SettingLabel(title: "Age", detail: KidsGate.explains(age: kid.age)) }
                        SettingToggle(title: "Search", detail: "Finds family titles only.", isOn: $kid.canSearch)
                        SettingToggle(title: "Library", detail: "Their own watchlist and history.", isOn: $kid.canOpenLibrary)
                        SettingPicker(selection: $kid.dailyMinutes) {
                            Text("No limit").tag(Int?.none)
                            ForEach([30, 60, 90, 120, 180], id: \.self) { Text(KidsGate.minutes($0)).tag(Int?.some($0)) }
                        } label: { SettingLabel(title: "Time a day", detail: "After that Pier asks for a grown-up's PIN. Each device counts its own time." + (kid.dailyMinutes == nil ? "" : " Casting is counted when Pier opens again.")) }
                    }
                } header: {
                    SettingsHeader("Kids")
                } footer: {
                    if isKid, !store.hasGrownUpPin {
                        Text("Set a PIN on your own profile or in Parental controls, so leaving the kids page needs a grown-up."
                             + (cannotOpen.map { "\n\n" + $0 } ?? ""))
                    }
                }
                .harborRows()
            }

            if store.changesLooksOnly {
                Section {} footer: { Text("Open a grown-up's profile to set a PIN or change the rest." + (isKid ? cannotOpen.map { "\n\n" + $0 } ?? "" : "")) }
            } else {
            Section {
                Button { pinTapped() } label: {
                    SettingLabel(title: hasPin ? "Change the PIN" : "Set a PIN", detail: "Asked for when this profile is picked.")
                }
                if hasPin {
                    if let profile, !isKid, newPin == nil, let title = CloudSync.shared.codeButton(profile.id) {
                        Button(title) { askingCode = true }
                    }
                    Button("Remove the PIN", role: .destructive) { newPin = "" }.foregroundStyle(Color.danger)
                }
            } header: {
                SettingsHeader("PIN")
            }
            .harborRows()
            }

            if let profile, store.canDelete(profile.id), !store.changesLooksOnly {
                Section {
                    Button("Delete this profile", role: .destructive) {
                        askingDelete = store.deletePinNote(for: profile, inside: !isSheet && profile.id == store.activeID)
                        confirmDelete = askingDelete == nil
                    }.foregroundStyle(Color.danger)
                }
                .harborRows()
            }
        }
        .formStyle(.grouped).harborList().scrollDismissesKeyboard(.interactively)
        .navigationTitle(profile == nil ? "New profile" : "Edit profile")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if isSheet { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            ToolbarItem(placement: .confirmationAction) { Button("Save") { save() }.fontWeight(.semibold).disabled(name.isEmpty) }
        }
        .onAppear(perform: load)
        #if DEBUG
        .task {   // For a picture: an unsigned build has no Keychain, so this PIN really is refused.
            guard UserDefaults.standard.bool(forKey: "debugPinSave") else { return }
            newPin = "2468"
            try? await Task.sleep(for: .seconds(1))
            save()
        }
        #endif
        .sheet(isPresented: $settingPin) { PinSetupSheet(isChange: hasPin) { newPin = $0 } }
        .sheet(isPresented: Binding(get: { askingFirst != nil }, set: { if !$0 { askingFirst = nil } })) {
            if let note = askingFirst {
                ProfilePinSheet(title: "Set a PIN", note: note, check: store.checkGrownUpPin, wait: store.grownUpPinWait) {
                    Task {
                        // This sheet has to be gone before another can come up.
                        try? await Task.sleep(for: .milliseconds(450))
                        settingPin = true
                    }
                }
            }
        }
        .sheet(isPresented: $askingCode) {
            if let profile {
                ProfilePinSheet(title: profile.name, note: store.pinNote(for: profile, "Enter the PIN for this profile"), check: { store.checkPin($0, for: profile.id) }, wait: { store.pinWait(for: profile.id) }) {
                    Task {
                        // This sheet has to be gone before another can come up.
                        try? await Task.sleep(for: .milliseconds(450))
                        newCode = profile
                    }
                }
            }
        }
        .sheet(item: $newCode) { RecoveryCodeSheet(profile: $0) }
        .sheet(isPresented: $askingChange) {
            ProfilePinSheet(title: name, note: store.grownUpPinNote(), check: store.checkGrownUpPin, wait: store.grownUpPinWait) { useWaiting() }
        }
        .sheet(isPresented: Binding(get: { askingDelete != nil }, set: { if !$0 { askingDelete = nil } })) {
            if let profile, let note = askingDelete {
                ProfilePinSheet(title: "Delete \(profile.name)?", note: note, check: store.checkGrownUpPin, wait: store.grownUpPinWait, button: "Delete") {
                    Task {
                        // This sheet has to be gone before the page under it can go.
                        try? await Task.sleep(for: .milliseconds(450))
                        store.delete(profile.id)
                        dismiss()
                    }
                }
            }
        }
        .alert("Set a PIN for \(suggestion?.name ?? "")?", isPresented: Binding(get: { suggestion != nil }, set: { if !$0 { suggestion = nil } }), presenting: suggestion) { grownUp in
            Button("Set a PIN") { suggested = grownUp }
            Button("Not now", role: .cancel) { dismiss() }
        } message: { _ in
            Text("Without one, \(name) can leave the kids page and open every other profile.")
        }
        .sheet(item: $suggested, onDismiss: { if pinProblem == nil { dismiss() } }) { grownUp in
            PinSetupSheet(isChange: false) {
                if !store.setPin($0, for: grownUp.id) { pinProblem = "This \(CastHere.name) couldn't keep it, so \(grownUp.name) has no lock. The new profile is saved." }
            }
        }
        .alert(newPin?.isEmpty == true ? "The PIN wasn't removed" : "The PIN wasn't saved", isPresented: Binding(get: { pinProblem != nil }, set: { if !$0 { pinProblem = nil } })) {
            Button("OK") { dismiss() }
        } message: {
            Text(pinProblem ?? "")
        }
        .alert("Delete \(profile?.name ?? "this profile")?", isPresented: $confirmDelete) {
            Button("Delete", role: .destructive) { if let profile { store.delete(profile.id) }; dismiss() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Their watchlist, history, settings and sign-ins on this \(CastHere.name) are removed." + (CloudSync.shared.isSignedIn ? " The profile goes on your other devices too." : "") + " Accounts on Stremio, Trakt and other services are not touched.")
        }
    }

    private func pinTapped() {
        if !isVerified, newPin?.isEmpty != false, let note = store.firstPinNote(for: profile) { askingFirst = note } else { settingPin = true }
    }

    /// The page then shows what holds from now on, with the name and picture typed so far.
    private func useWaiting() {
        guard let id = profile?.id else { return }
        store.useWaiting(for: id)
        guard let held = store.profiles.first(where: { $0.id == id }) else { return }
        isKid = held.isKid
        kid = held.kid ?? KidSettings()
        draft.kid = held.kid
    }

    private func load() {
        guard !loaded else { return }
        loaded = true
        if let profile {
            draft = profile
            isKid = profile.isKid
            kid = profile.kid ?? KidSettings()
        } else {
            draft.colorIndex = store.profiles.count % Profile.avatarColors.count
        }
    }

    private func save() {
        // Its lock came while this page was open: nothing here holds any more.
        if let profile, store.isShut(profile.id) || store.asks(profile.id) { Haptics.warn(); dismiss(); return }
        draft.name = name
        draft.kid = isKid && canBeKid ? kid : nil
        let saved: Profile
        if profile == nil { saved = store.add(draft); onAdded(saved.id) } else { store.update(draft); saved = draft }
        if let newPin, !store.setPin(newPin.isEmpty ? nil : newPin, for: saved.id) {
            Haptics.warn()
            pinProblem = !store.hasPin(saved.id) ? "This \(CastHere.name) couldn't keep it, so \(saved.name) has no lock. Everything else is saved. Open the profile again to try once more."
                : newPin.isEmpty ? "\(saved.name) is still locked with it. Everything else is saved."
                : "\(saved.name) is still locked with the old one. Everything else is saved."
            return
        }
        Haptics.success()
        if saved.isKid, profile?.isKid != true, let grownUp = store.suggestsPin() { suggestion = grownUp } else { dismiss() }
    }
}

/// Settings → Profiles.
struct ProfilesSettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppRouter.self) private var router
    @State private var unlocking: Profile?
    @State private var editing: Profile?
    @State private var toldAll = false
    @State private var isVerified = false
    /// A child's profile came from another device and nobody here has a PIN. Said once.
    @State private var hintsPin = false
    @State private var settingPin = false
    @State private var pinRefused = false
    private var store: ProfileStore { .shared }

    var body: some View {
        @Bindable var store = store
        Form {
            if hintsPin, !store.hasGrownUpPin, !store.active.isKid {
                Section {
                    Button { settingPin = true } label: {
                        Text("Set a parent PIN on this device to keep the limits on.")
                            .font(.subheadline).foregroundStyle(Color.inkMuted).frame(maxWidth: .infinity, alignment: .leading)
                    }
                } footer: {
                    if pinRefused { Text("This \(CastHere.name) couldn't keep it. Try once more.") }
                }
                .harborRows()
            }
            Section {
                ForEach(store.profiles) { profile in
                    Button {
                        isVerified = false
                        if store.editGate(for: profile, picking: false) == .open { editing = profile } else { unlocking = profile }
                    } label: {
                        HStack(spacing: 12) {
                            ProfileAvatar(profile, size: 44)
                            SettingLabel(title: profile.name, detail: facts(profile))
                            Spacer(minLength: 0)
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Color.inkSubtle).accessibilityHidden(true)
                        }
                    }
                }
                NavigationLink { ProfileEditorView(profile: nil) } label: { Label("Add a profile", systemImage: "plus.circle") }
            } footer: {
                Text("Each person has their own watchlist, history, lists, manga, accounts, theme and settings. What you had before profiles belongs to the first one. Debrid services, media servers, Live TV, downloads and metadata keys are shared by everyone on this \(CastHere.name).")
            }
            .harborRows()
            Section {
                Button("Switch profile") {
                    router.sheet = nil
                    withAnimation(.harbor()) { store.isPicking = true }
                }
                SettingToggle(title: "Ask who's watching when Pier opens", detail: "Only when there is more than one profile. One with a PIN always asks for it.", isOn: $store.asksAtLaunch)
                    .onChange(of: store.asksAtLaunch) { toldAll = false }
                if CloudSync.shared.isSignedIn {
                    Button("Use on all my devices") {
                        CloudSync.shared.askEverywhere()
                        toldAll = true
                    }
                }
            } footer: {
                if toldAll { Text("Done. Your other devices change the next time they sync.") }
            }
            .harborRows()
        }
        .formStyle(.grouped).harborList()
        .navigationTitle("Profiles").navigationBarTitleDisplayMode(.inline)
        .onAppear { if !store.active.isKid, store.takesPinHint() { hintsPin = true } }
        .sheet(isPresented: $settingPin) { PinSetupSheet(isChange: false) { pinRefused = !store.setPin($0, for: store.activeID) } }
        .navigationDestination(item: $editing) { ProfileEditorView(profile: $0, isVerified: isVerified) }
        .sheet(item: $unlocking) { p in
            EditPinSheet(profile: p, gate: store.editGate(for: p, picking: false)) { isVerified = $0; editing = p }
        }
    }

    private func facts(_ p: Profile) -> String? {
        var parts: [String] = []
        if p.id == store.activeID { parts.append("Watching now") }
        if let kid = p.kid { parts.append("Kids, \(kid.age) and up") }
        if store.hasPin(p.id) { parts.append("PIN") }
        if store.hasWaiting(p) { parts.append("Changed on another device") }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

/// The person watching, as a toolbar button. Only there once there is more than one.
struct ProfileButton: View {
    var size: CGFloat = 28
    private var store: ProfileStore { .shared }
    var body: some View {
        Button { withAnimation(.harbor()) { store.isPicking = true } } label: { ProfileAvatar(avatar: store.active.avatar, color: store.active.color, size: size) }
            .accessibilityLabel("Profiles. \(store.active.name) is watching")
    }
}
