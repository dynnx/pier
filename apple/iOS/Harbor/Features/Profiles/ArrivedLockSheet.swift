import SwiftUI

/// Scrolls to what went wrong and has VoiceOver say it.
struct TellsProblem: ViewModifier {
    static let row = "problem"
    let problem: String?

    func body(content: Content) -> some View {
        ScrollViewReader { list in
            content.onChange(of: problem) {
                guard let problem else { return }
                var said = AttributedString(problem)
                said.accessibilitySpeechAnnouncementPriority = .high
                AccessibilityNotification.Announcement(said).post()
                Task {
                    // The row has to be there first.
                    try? await Task.sleep(for: .milliseconds(100))
                    withAnimation { list.scrollTo(Self.row) }
                }
            }
        }
    }
}

private extension WholeWords {
    /// A name can be long: no word of it is broken.
    static func lockTitle(_ text: String) -> WholeWords {
        Studio.wins(.settings) ? WholeWords(text, studio: 24, .semibold) : WholeWords(text, points: Font.displayPoints(26)) { .displayExactly($0) }
    }
}

/// The ways into a profile whose PIN is on another device (BUG 547, part B). Never the phone's passcode or Face ID: a child may
/// know the one and be in the other. Each way opens only what it was asked for, and leaves a grown-up's profile with a PIN.
struct ArrivedLockSheet: View {
    /// Whose lock it is: the profile itself, or the one that keeps in the child that is to be left.
    let owner: Profile
    /// Who is let in.
    let target: Profile
    /// Set when it isn't about a lock: the profile came from another device and a grown-up has to say yes first (BUG 882).
    var approved: (() -> Void)?

    private enum Page: Equatable { case ways, passphrase, asking, code, wait }
    @State private var page = Page.ways
    @State private var step: UnlockStep?
    @State private var typed = ""
    @State private var problem: String?
    /// The visit to a page whose question or code is on its way. Another visit's says nothing here (BUG 907).
    @State private var busy: Int?
    private var isBusy: Bool { busy == asking }
    /// The synced data could be read, and holds no PIN for this profile (BUG 907).
    @State private var hasNoPin = false
    /// It was let in here and now needs a PIN.
    @State private var passed = false
    @State private var settingPin = false
    @State private var newPin: String?
    /// The PIN itself came, and is asked for as always.
    @State private var cameBack = false
    @State private var givingPin = false
    private var askNote: ProfileStore.PinNote { store.askNote(named, for: target.id) }
    /// Those it names, of all that waited when this came up: the right PIN ends it. Nobody else is let in from here.
    @State private var waiting = ProfileStore.shared.asking.map(\.id)
    private var named: [String] { store.together(with: target.id, of: waiting) }
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var phase
    private var store: ProfileStore { .shared }
    private var sync: CloudSync { PhoneCloudHome.shared.sync }
    private var isOwn: Bool { owner.id == target.id }
    @State private var leaving = ProfileStore.shared.active.name

    var body: some View {
        if cameBack {
            ProfilePinSheet(title: target.name, note: .init(text: "Enter the PIN for this profile"), check: { store.checkPin($0, for: target.id) }, wait: { store.pinWait(for: target.id) }) { open() }
        } else if givingPin {
            ProfilePinSheet(title: target.name, note: askNote, check: { store.approve($0, for: target.id, named: named) }, wait: { store.approveWait(for: target.id) }) {
                dismiss()
                approved?()
            }
        } else {
            NavigationStack {
                Form {
                    Section {
                        VStack(alignment: .leading, spacing: 8) {
                            title.foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                            Text(words).font(.subheadline).foregroundStyle(Color.inkMuted)
                        }
                        .fixedSize(horizontal: false, vertical: true)
                    }
                    // The section's round corners cut into words that begin at its edge.
                    .listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 8, leading: 20, bottom: 8, trailing: 20)).listRowSeparator(.hidden)
                    content
                }
                .formStyle(.grouped).harborList().modifier(TellsProblem(problem: shownProblem))
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(page == .ways || passed ? "Cancel" : "Back") { if page == .ways || passed { dismiss() } else { go(.ways) } }
                    }
                }
            }
            .tint(Color.accent)
            .presentationDetents([.large])
            .task(id: page) { await follow() }
            .onChange(of: sync.isSignedIn) { if sync.isSignedIn, !passed, approved == nil, !signsInFirst { go(.ways) } }
            .onChange(of: sync.newSignIn) { if signsInFirst, sync.newSignIn == target.id { Task { await look(starts: true) } } }
            .onDisappear { sync.forgetNewSignIn(); if sync.code != nil { sync.cancelSignIn() } }
            .onChange(of: isOver) { if isOver, !passed, step != .open { dismiss() } }
            // Whoever comes back to Pier later has to be let in again, and a question goes with whoever asked it.
            .onChange(of: phase) {
                visit.change(isAway: phase == .background || visit.isAway && phase != .active)
                // The day can be over by now, or somebody stopped it.
                if phase == .active, page == .wait, !passed, !isBusy, step != nil { Task { await look(starts: false) } }
                if phase == .background { if passed || page == .asking { go(.ways) }; passed = false; settingPin = false; newPin = nil; typed = ""; if page == .code { asking += 1; page = .ways } }
            }
            .sheet(isPresented: $settingPin, onDismiss: { if let newPin { finish(newPin) } }) { PinSetupSheet(isChange: false) { newPin = $0 } }
        }
    }

    /// The PIN may be taken off where it is while this page is open.
    private var isStillLocked: Bool { approved != nil ? givingPin || store.asks(target.id) : cameBack || store.arrivedLocked[owner.id] != nil }

    /// Not under a question that is still on its way.
    private var isOver: Bool { !isStillLocked && busy == nil }

    private var title: WholeWords { .lockTitle(approved != nil ? target.name : isOwn ? "\(owner.name) has a PIN" : "Leaving \(leaving)'s profile needs a grown-up") }

    /// While GitHub asks for a new sign-in, what went wrong there.
    private var shownProblem: String? { !passed && (needsSignIn || signsInFirst && step == .over) ? sync.problem : problem }

    /// Under the button that was tapped. Over the field, at the top, it was out of sight with large text.
    @ViewBuilder private var problemRow: some View {
        if let shownProblem { Text(shownProblem).font(.subheadline).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true).id(TellsProblem.row) }
    }

    private var words: String {
        if passed { return "Choose a PIN for \(target.name) on this \(CastHere.name)." }
        if approved != nil, page == .ways { return askNote.text }
        if needsSignIn {
            return sync.code == nil ? "This \(CastHere.name) is signed out of GitHub. Sign in again to unlock this profile." : "Enter this code at github.com/login/device"
        }
        switch page {
        case .ways: return isOwn ? "It was set on another device." : "The PIN was set on another device."
        case .passphrase where !canUnlock: return "It was set on another device."
        case .passphrase: return "The PIN is in your synced data. Your sync passphrase opens it."
        case .code: return "Enter the code that was shown when the PIN was set."
        case .asking:
            return switch step {
            case .refused: "It wasn't allowed."
            case .over: "Nobody answered in time."
            case .offline: "Connect to the internet to unlock this profile."
            default: "Open Pier on a device where you use this profile and allow it there."
            }
        case .wait:
            return switch step {
            case nil: "Looking at your account"
            case .offline: "Connect to the internet to unlock this profile."
            case .stopped(let until): "This was stopped on another device. You can ask again from \(Self.day(until))."
            case .runs(let until, nil): (approved != nil ? opening("from \(Self.day(until))", isFirst: false) : "You can set a new PIN here from \(Self.day(until)).") + told
            case .runs(let until, let from?): approved != nil ? "\(from) can open this profile from \(Self.day(until))." : "\(from) can set a new PIN from \(Self.day(until))."
            default: signInFirst + (approved != nil ? opening("In 24 hours", isFirst: true) : "In 24 hours you can set a new PIN here.") + told
            }
        }
    }
    private var told: String { " A grown-up is told on your other updated devices and can stop it." }
    /// The 24 hours only start after somebody signed in anew.
    private var signsInFirst: Bool { page == .wait && sync.needsNewSignIn(for: target.id) }
    private var signInFirst: String { signsInFirst && sync.newSignIn != target.id ? "First sign in again to the GitHub account your profiles came from. " : "" }
    /// What opens here after the 24 hours. `day`: "In 24 hours", or from when.
    private func opening(_ day: String, isFirst: Bool) -> String {
        let isSeveral = sync.openTogether(with: target.id, named: named) > 1, hasPin = store.hasPin(target.id)
        let what = isSeveral ? "these profiles open here without a grown-up's PIN" : hasPin ? "this profile's own PIN opens it here" : "this profile opens here without a grown-up's PIN"
        return isFirst ? "\(day) \(what)." : what.prefix(1).uppercased() + what.dropFirst() + " \(day)."
    }
    /// A recovery code and a grown-up's PIN work without the account.
    private var needsSignIn: Bool { signsInFirst ? sync.code != nil : !sync.isSignedIn && page != .code && !(approved != nil && page == .ways) }
    private static func day(_ date: Date) -> String { date.formatted(.dateTime.weekday(.wide).hour().minute()) }

    @ViewBuilder private var content: some View {
        if passed {
            Section {
                Button("Choose a PIN") { settingPin = true }
                problemRow
            }
            .harborRows()
        } else if needsSignIn {
            Section {
                if let code = sync.code {
                    Text(code.user).font(.system(size: 34, weight: .semibold, design: .monospaced)).minimumScaleFactor(0.5).lineLimit(1).textSelection(.enabled)
                        .frame(maxWidth: .infinity).accessibilityLabel("Code \(code.user.map(String.init).joined(separator: " "))")
                    Button("Copy code and open GitHub") { UIPasteboard.general.string = code.user; openURL(code.address) }
                } else {
                    Button("Sign in to GitHub again") { sync.signIn(for: target.id) }.disabled(sync.isStarting)
                    if approved == nil, sync.recoveryCode(of: owner.id) != nil { Button("Use recovery code") { go(.code) } }
                }
                problemRow
            }
            .foregroundStyle(Color.ink).harborRows()
        } else {
            switch page {
            case .ways where approved != nil:
                Section {
                    if store.canApprove(target.id) { Button("Enter a grown-up's PIN") { givingPin = true } }
                    Button(store.wayOn(for: target.id)) { go(.wait) }
                }
                .foregroundStyle(Color.ink).harborRows()
            case .ways:
                let hasPassphrase = isOwn && (sync.hasPassphrase || sync.isSealReady)
                Section {
                    if hasPassphrase { Button("Enter sync passphrase") { go(.passphrase) } }
                    otherWays
                }
                .foregroundStyle(Color.ink).harborRows()
            case .passphrase where !canUnlock:
                Section {
                    problemRow
                    otherWays
                }
                .foregroundStyle(Color.ink).harborRows()
            case .passphrase:
                Section {
                    if !sync.isSealReady {
                        SecureField("Sync passphrase", text: $typed).textContentType(.password).submitLabel(.done).onSubmit(usePassphrase).settingsField()
                    }
                    Button("Unlock", action: usePassphrase).disabled(isBusy || !sync.isSealReady && typed.count < CloudSeal.shortest)
                    problemRow
                }
                .harborRows()
            case .code:
                Section {
                    TextField("XXXX-XXXX-XXXX-XXXX", text: $typed).textInputAutocapitalization(.characters).autocorrectionDisabled()
                        .font(.system(size: 17, design: .monospaced)).submitLabel(.done).onSubmit(useCode).settingsField()
                    TimelineView(.periodic(from: .now, by: 1)) { _ in
                        let left = PinTries.wait(codeRecord)
                        Button(left > 0 ? "Try again in \(Int(left.rounded(.up)) / 60):\(String(format: "%02d", Int(left.rounded(.up)) % 60))" : "Unlock", action: useCode)
                            .monospacedDigit().disabled(isBusy || left > 0 || RecoveryCode.plain(typed) == nil)
                    }
                    problemRow
                }
                .harborRows()
            case .asking:
                Section {
                    switch step {
                    case .refused, .over, .offline: Button("Ask again") { go(.asking, again: true) }
                    default: ProgressView().frame(maxWidth: .infinity)
                    }
                }
                .harborRows()
            case .wait:
                Section {
                    switch step {
                    case nil: ProgressView().frame(maxWidth: .infinity)
                    case .over:
                        Button("Start", action: start).disabled(isBusy || sync.isStarting)
                        problemRow
                    case .offline: Button("Try again") { Task { await look(starts: false) } }.disabled(isBusy)
                    default: EmptyView()
                    }
                }
                .harborRows()
            }
        }
    }

    @ViewBuilder private var otherWays: some View {
        Button("Allow from another device") { go(.asking) }
        if sync.recoveryCode(of: owner.id) != nil { Button("Use recovery code") { go(.code) } }
        Button(ProfileLocks.lastWay) { go(.wait) }
    }
    private var canUnlock: Bool { Self.canUnlock(isSealReady: sync.isSealReady, hasNoPin: hasNoPin) }
    /// The passphrase page has nothing left to unlock once the data is open and the PIN isn't in it.
    static func canUnlock(isSealReady: Bool, hasNoPin: Bool) -> Bool { !isSealReady || !hasNoPin }

    @State private var asking = 0
    @State private var visit = LockVisit()
    private func go(_ next: Page, again: Bool = false) {
        (step, problem, typed, hasNoPin) = (nil, nil, "", false)
        // An answer that is still on its way belongs to the page before.
        asking += 1
        if again { Task { await ask(asking) } } else { page = next }
    }

    private func follow() async {
        switch page {
        case .asking: await ask(asking)
        case .wait:
            await look(starts: false)
            // The page can stay open until the time it names.
            while !Task.isCancelled, page == .wait, !passed {
                try? await Task.sleep(for: .seconds(20))
                guard !Task.isCancelled, page == .wait, !passed, !isBusy, !visit.isAway, step?.isDue(at: .now) == true else { continue }
                await look(starts: false)
            }
        default: break
        }
    }
    /// Asks, then looks every ten seconds while this page is open.
    private func ask(_ turn: Int) async {
        let asked = visit.now
        take(await sync.askToOpen(owner.id, for: target.id), turn, asked)
        while step == .waiting, turn == asking, page == .asking, !Task.isCancelled {
            try? await Task.sleep(for: .seconds(10))
            guard !Task.isCancelled, turn == asking, page == .asking else { return }
            let answer = await sync.answerToAsking(owner.id, for: target.id)
            // The Wi-Fi blinked. The question still stands.
            take(answer == .offline ? .waiting : answer, turn, asked)
        }
    }
    /// The button that starts the 24 hours.
    private func start() {
        if signsInFirst, sync.newSignIn != target.id { sync.signIn(for: target.id) } else if !isBusy { Task { await look(starts: true) } }
    }
    private func look(starts: Bool) async {
        // Signed out nothing can be looked up, and starting signs in.
        if signsInFirst, !sync.isSignedIn { step = .over; return }
        let turn = asking, asked = visit.now
        busy = turn
        let answer = await sync.waitToOpen(owner.id, for: target.id, starts: starts, with: named, isHere: { visit.lets(.open, askedIn: asked) })
        if busy == turn { busy = nil }
        take(answer, turn, asked)
    }
    /// A late answer says nothing on another page. A yes still counts: it is used up.
    private func take(_ answer: UnlockStep, _ turn: Int, _ asked: Int?) {
        // Somebody else may be here by now.
        if answer == .open, !visit.lets(answer, askedIn: asked) { return passNobody(turn) }
        if turn == asking { step = answer }
        if answer == .open { pass() }
    }

    private func usePassphrase() {
        guard !isBusy else { return }
        let turn = asking, words = typed
        busy = turn
        problem = nil
        Task {
            defer { if busy == turn { busy = nil } }
            // The words of an earlier visit can still be on their way; these come after them.
            while sync.isUnlocking { try? await Task.sleep(for: .milliseconds(100)) }
            guard turn == asking else { return }
            if !sync.isSealReady {
                sync.unlock(words)
                while sync.isUnlocking { try? await Task.sleep(for: .milliseconds(100)) }
                guard turn == asking else { return }
                guard sync.isSealReady else {
                    problem = sync.sealState == .wrong ? "That passphrase isn't right. Try again." : "Connect to the internet to unlock this profile."
                    return
                }
            }
            let held = await sync.heldPin(of: target.id)
            // Taken off elsewhere meanwhile, the old PIN must not come back (BUG 909).
            guard turn == asking, isStillLocked else { return }
            switch held {
            case .pin(let pin):
                cameBack = true
                store.setHeldPin(pin, for: target.id)
                if !store.checksPin(of: target.id) {
                    cameBack = false
                    problem = "This \(CastHere.name) couldn't keep the PIN. Restart it, unlock it and try again."
                }
            case .none:
                hasNoPin = true
                problem = "This profile's PIN isn't in your synced data. Use another way."
            case .unknown: problem = "Your synced data couldn't be read. Check the internet and try again."
            }
        }
    }

    /// The tries belong to the code: a new one starts clean.
    private var codeRecord: String { sync.recoveryCode(of: owner.id)?.hash.base64EncodedString() ?? "code" }
    private func useCode() {
        let record = codeRecord, words = typed
        guard !isBusy, PinTries.wait(record) == 0, RecoveryCode.plain(words) != nil, let code = sync.recoveryCode(of: owner.id) else { return }
        let turn = asking
        busy = turn
        problem = nil
        Task {
            let isRight = await Task.detached { code.fits(words) }.value
            if busy == turn { busy = nil }
            // The try counts, wherever they are now. Its answer belongs to the visit it was typed in.
            PinTries.note(isRight: isRight, record)
            guard turn == asking, page == .code else { return }
            if isRight { pass() } else { problem = "That code isn't right. Try again."; Haptics.warn() }
        }
    }

    /// The yes came when they were gone. It is asked for again, unless the profile itself is open now: then it is only in the list.
    private func passNobody(_ turn: Int) {
        if isStillLocked { return turn == asking ? go(.ways) : () }
        if approved != nil { sync.wasUnlocked(target.id) }
        dismiss()
    }
    private func pass() {
        Haptics.success()
        problem = nil
        if let approved {
            sync.wasUnlocked(target.id)
            dismiss()
            return approved()
        }
        // Another child is only switched to: the grown-up's lock stays.
        if target.isKid || store.checksPin(of: target.id) { open() } else { passed = true }
    }
    private func finish(_ pin: String) {
        newPin = nil
        guard passed else { return }
        guard store.setPinAfterUnlock(pin, for: target.id) else {
            problem = "This \(CastHere.name) couldn't save that. The profile stays locked."
            return
        }
        open()
    }
    private func open() {
        dismiss()
        store.switchTo(target.id, parent: true)
    }
}

/// Shown once, after a grown-up's PIN was set: what opens the profile when the PIN is lost.
struct RecoveryCodeSheet: View {
    let profile: Profile
    @State private var words = RecoveryCode.make()
    @State private var code: RecoveryCode?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 22) {
                    WholeWords.lockTitle("Recovery code for \(profile.name)").foregroundStyle(Color.ink).multilineTextAlignment(.center)
                    Text("Write down this recovery code. It opens the profile if the PIN is lost. It is shown only once.\n\nYou can also make one later: open Settings, then Profiles, and edit this profile.")
                        .font(.subheadline).foregroundStyle(Color.inkMuted).multilineTextAlignment(.center)
                    Text(words).font(.system(size: 24, weight: .semibold, design: .monospaced)).foregroundStyle(Color.ink).minimumScaleFactor(0.6).lineLimit(1)
                        .privacySensitive().accessibilityLabel(words.filter { $0 != "-" }.map(String.init).joined(separator: " "))
                    Button("I wrote it down") {
                        if let code { PhoneCloudHome.shared.sync.keep(code, for: profile.id) }
                        dismiss()
                    }
                    .buttonStyle(AccentButtonStyle()).frame(maxWidth: 320).disabled(code == nil)
                }
                .padding(28)
                .frame(maxWidth: .infinity)
            }
            // Moves only where large text needs more than the screen: the code and the button were pushed together, the words cut.
            .scrollBounceBehavior(.basedOnSize).scrollIndicatorsFlash(onAppear: true)
            .harborBackground()
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Not now") { dismiss() } } }
        }
        .tint(Color.accent)
        .interactiveDismissDisabled()
        .task {
            let words = words
            code = await Task.detached { RecoveryCode(words) }.value
        }
    }
}

/// What `ElsewhereNews` says and asks about locked profiles.
struct UnlockNews: ViewModifier {
    @Binding var unlock: UnlockQuestion?
    @Binding var allowing: UnlockQuestion?
    @Binding var notice: UnlockNotice?
    @Binding var hint: Profile?
    @Binding var settingPin: Profile?
    @Binding var newCode: Profile?
    @Binding var later: [UnlockQuestion]
    private var store: ProfileStore { .shared }
    private var sync: CloudSync { PhoneCloudHome.shared.sync }

    private func isShown<T>(_ item: Binding<T?>) -> Binding<Bool> { Binding(get: { item.wrappedValue != nil }, set: { if !$0 { item.wrappedValue = nil } }) }
    /// Whom the yes is for, or whose lock it is when that isn't said.
    private func title(_ asked: UnlockQuestion) -> String {
        if case .named(let name, _) = asked.whom { return name }
        return store.profiles.first { $0.id == asked.profile }?.name ?? "Allow"
    }
    /// An alert has to be gone before a sheet can come up.
    private func next(_ then: @escaping @MainActor () -> Void) {
        Task {
            try? await Task.sleep(for: .milliseconds(450))
            then()
        }
    }

    func body(content: Content) -> some View {
        content
            .alert(unlock?.text ?? "", isPresented: isShown($unlock), presenting: unlock) { asked in
                if asked.canAnswer {
                    Button("Allow") {
                        later.append(asked)
                        next { allowing = asked }
                    }
                    Button("Don't allow", role: .cancel) { sync.answer(asked, allows: false) }
                } else {
                    // Asked again as soon as the profile is here.
                    Button("OK", role: .cancel) { later.append(asked) }
                }
            }
            .sheet(item: $allowing) { asked in
                let isKid = store.profiles.contains { $0.id == asked.profile && $0.isKid }
                ProfilePinSheet(title: title(asked), note: isKid ? store.grownUpPinNote() : .init(text: "Enter the PIN for this profile"),
                                check: { isKid ? store.checkGrownUpPin($0) : store.checkPin($0, for: asked.profile) },
                                wait: { isKid ? store.grownUpPinWait() : store.pinWait(for: asked.profile) }, button: "Allow") { sync.answer(asked, allows: true) }
            }
            .alert(notice?.text ?? "", isPresented: isShown($notice), presenting: notice) { said in
                Button("Stop it", role: .destructive) { sync.stop(said) }
                Button("OK", role: .cancel) { sync.noted(said) }
            }
            .alert("This profile has a PIN on another device. Set one here too?", isPresented: isShown($hint), presenting: hint) { profile in
                Button("Set PIN") {
                    ElsewhereNews.noteSaid(ElsewhereNews.hintKey, profile.id)
                    next { settingPin = profile }
                }
                Button("Not now", role: .cancel) { ElsewhereNews.noteSaid(ElsewhereNews.hintKey, profile.id) }
            }
            .sheet(item: $settingPin) { profile in PinSetupSheet(isChange: false) { _ = store.setPin($0, for: profile.id) } }
            .sheet(item: $newCode, onDismiss: nil) { profile in
                RecoveryCodeSheet(profile: profile).onAppear { ElsewhereNews.noteSaid(ElsewhereNews.codeKey, profile.id) }
            }
    }
}
