import SwiftUI

/// The ways into a profile whose PIN is on another device (BUG 547, part B). The iPhone's page is `ArrivedLockSheet`, with the same
/// words. Each way opens only what it was asked for, and leaves a grown-up's profile with a PIN.
struct ArrivedLockView: View {
    let owner: Profile
    let target: Profile
    /// It isn't about a lock: the profile came from another device and a grown-up has to say yes first (BUG 882).
    var asks = false
    let onOpen: () -> Void
    let onCancel: () -> Void

    private enum Page: Equatable { case ways, passphrase, asking, code, wait }
    /// What can have the light. `main`: the one button that goes on from here.
    private enum Spot: Hashable { case main, field, back, pin, way(Page) }
    /// All that takes buttons away or brings them.
    private struct Shown: Equatable { var page: Page, step: UnlockStep?, passed: Bool, isSignedIn: Bool, isStarting: Bool, code: String?, isBusy: Bool, isPadUp: Bool, isNoUse: Bool, startsOnPassphrase: Bool }
    @FocusState private var focus: Spot?
    /// Where the light was last sent.
    @State private var lit: Spot?
    /// The person moved the light since: it stays with them when another way comes in above (BUG 911).
    @State private var moved = false
    /// The light arrived where it was sent. Before that it is the system that moves it, not the person.
    @State private var placed = false
    /// The button that led to this page. For a moment it still counts as lit after it is gone.
    @State private var left: ObjectIdentifier?
    /// Where Back came from: that button gets the light again.
    @State private var came: Page?
    private enum Pad: String, Identifiable { case new, held, grownUp; var id: String { rawValue } }
    @Environment(\.theme) private var theme
    @Environment(\.scenePhase) private var phase
    @State private var page = Page.ways
    @State private var step: UnlockStep?
    @State private var typed = ""
    @State private var problem: String?
    /// The visit to a page whose question or code is on its way. Another page's says nothing here.
    @State private var busy: Int?
    private var isBusy: Bool { busy == asking }
    /// The visit to the passphrase page whose PIN is being looked up. An answer for an earlier visit counts for nothing.
    @State private var checking: Int?
    private var isChecking: Bool { checking == asking }
    /// The synced data was opened and has no PIN that helps here: only another way is left.
    @State private var isNoUse = false
    /// It was let in here and now needs a PIN.
    @State private var passed = false
    /// The PIN itself came, and is asked for as always. Or a grown-up said yes.
    @State private var cameBack = false
    @State private var pad: Pad?
    /// The same words after the right PIN, while the page goes away: by then nobody asks, but the PIN still counts.
    private var askNote: String { settings.askNote(named, for: target.id) }
    /// Those it names, of all that waited when this came up. Nobody else is let in from here.
    @State private var waiting = AppSettings.shared.asking.map(\.id)
    private var named: [String] { settings.together(with: target.id, of: waiting) }
    @State private var asking = 0
    @State private var visit = LockVisit()
    @State private var leaving = AppSettings.shared.activeProfile.name
    private var settings: AppSettings { .shared }
    private var sync: CloudSync { TVCloudHome.shared.sync }
    private var isOwn: Bool { owner.id == target.id }
    /// Known only once the synced data has come in.
    private var hasPassphrase: Bool { isOwn && (sync.hasPassphrase || sync.isSealReady) }

    var body: some View {
        VStack(spacing: 34) {
            VStack(spacing: 14) {
                Text(asks ? target.name : isOwn ? "\(owner.name) has a PIN" : "Leaving \(leaving)'s profile needs a grown-up")
                    .font(.harborTitle).foregroundStyle(theme.ink).accessibilityAddTraits(.isHeader)
                Text(words).font(Studio.on ? .studio(Studio.labelSize) : .harborBody).foregroundStyle(theme.inkMuted)
                if let problem { Text(problem).font(Studio.on ? .studio(Studio.labelSize) : .harborBody).foregroundStyle(theme.danger) }
            }
            .fixedSize(horizontal: false, vertical: true)
            VStack(spacing: 20) { content }.focusSection()
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: 1000)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onExitCommand(perform: back)
        .task(id: page) { await follow() }
        .task(id: shown) { await light() }
        .onChange(of: focus) { if placed, case .way = lit, let focus, focus != lit { moved = true } }
        .onChange(of: sync.isSignedIn) { if sync.isSignedIn, !passed, !asks, !signsInFirst { go(.ways) } }
        .onChange(of: sync.newSignIn) { if signsInFirst, sync.newSignIn == target.id { Task { await look(starts: true) } } }
        .onDisappear { sync.forgetNewSignIn(); if sync.code != nil { sync.cancelSignIn() } }
        // The PIN may be taken off where it is while this page is open.
        .onChange(of: isStillLocked) { if !isStillLocked, !passed, !cameBack, busy == nil, step != .open, pad != .grownUp { onCancel() } }
        // The passphrase of an earlier visit was right after all.
        .onChange(of: sync.isSealReady) { if sync.isSealReady, page == .passphrase { usePassphrase() } }
        // Whoever comes back to Pier later has to be let in again, and a question goes with whoever asked it.
        .onChange(of: phase) {
            visit.change(isAway: phase == .background || visit.isAway && phase != .active)
            // The day can be over by now, or somebody stopped it.
            if phase == .active, page == .wait, !passed, !isBusy, step != nil { Task { await look(starts: false) } }
            guard phase == .background else { return }
            if passed || page == .asking { go(.ways) }
            (passed, typed) = (false, "")
            if pad == .new { pad = nil }
            // The code goes with whoever typed it.
            if page == .code { (asking, moved, placed, page) = (asking + 1, false, false, .ways) }
        }
        .fullScreenCover(item: $pad) { pad in
            Group {
                if pad == .new {
                    SettingsPinSetup(onDone: { pin in
                        self.pad = nil
                        guard passed else { return }
                        settings.setPinAfterUnlock(pin, for: target.id)
                        next(onOpen)
                    }, onCancel: { self.pad = nil })
                } else if pad == .grownUp {
                    SettingsPinPad(title: target.name, subtitle: askNote, expected: settings.pinsToApprove(target.id),
                                   onComplete: { pin in
                                       let isRight = settings.approve(pin, for: target.id, named: named)
                                       cameBack = isRight
                                       self.pad = nil
                                       next(isRight ? onOpen : onCancel)
                                   }, onCancel: { self.pad = nil })
                } else {
                    SettingsPinPad(title: target.name, subtitle: "Enter the PIN for this profile", expected: ProfilePickerView.pins(toOpen: held),
                                   onComplete: { _ in self.pad = nil; next(onOpen) }, onCancel: { self.pad = nil; next(onCancel) })
                }
            }
            .settingsCoverChrome(theme)
        }
    }

    private var isStillLocked: Bool { asks ? settings.asks(target.id) : settings.arrivedLocked[owner.id] != nil }
    private var held: Profile { settings.profiles.first { $0.id == target.id } ?? target }

    private var words: String {
        if passed { return "Choose a PIN for \(target.name) on this Apple TV." }
        if asks, page == .ways { return askNote }
        if needsSignIn { return signsInFirst ? signInFirst.trimmingCharacters(in: .whitespaces) : "This Apple TV is signed out of GitHub. Sign in again to unlock this profile." }
        switch page {
        case .ways: return isOwn ? "It was set on another device." : "The PIN was set on another device."
        case .passphrase where isNoUse: return "It was set on another device."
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
            case .runs(let until, nil): (asks ? opening("from \(Self.day(until))", isFirst: false) : "You can set a new PIN here from \(Self.day(until)).") + told
            case .runs(let until, let from?): asks ? "\(from) can open this profile from \(Self.day(until))." : "\(from) can set a new PIN from \(Self.day(until))."
            default: signInFirst + (asks ? opening("In 24 hours", isFirst: true) : "In 24 hours you can set a new PIN here.") + told
            }
        }
    }
    private var told: String { " A grown-up is told on your other updated devices and can stop it." }
    /// The 24 hours only start after somebody signed in anew.
    private var signsInFirst: Bool { page == .wait && sync.needsNewSignIn(for: target.id) }
    private var signInFirst: String { signsInFirst && sync.newSignIn != target.id ? "First sign in again to the GitHub account your profiles came from. " : "" }
    /// What opens here after the 24 hours. `day`: "In 24 hours", or from when.
    private func opening(_ day: String, isFirst: Bool) -> String {
        let isSeveral = sync.openTogether(with: target.id, named: named) > 1, hasPin = !held.pin.isEmpty || settings.isShut(target.id)
        let what = isSeveral ? "these profiles open here without a grown-up's PIN" : hasPin ? "this profile's own PIN opens it here" : "this profile opens here without a grown-up's PIN"
        return isFirst ? "\(day) \(what)." : what.prefix(1).uppercased() + what.dropFirst() + " \(day)."
    }
    /// A recovery code and a grown-up's PIN work without the account.
    private var needsSignIn: Bool { signsInFirst ? sync.code != nil : !sync.isSignedIn && page != .code && !(asks && page == .ways) }
    private static func day(_ date: Date) -> String { date.formatted(.dateTime.weekday(.wide).hour().minute()) }

    @ViewBuilder private var content: some View {
        if passed {
            Button("Choose a PIN") { pad = .new }.buttonStyle(HarborButtonStyle(.primary)).focused($focus, equals: .main)
        } else if needsSignIn {
            if let code = sync.code {
                SettingsDeviceCodePanel(service: "GitHub", code: code.user, address: code.address.absoluteString, qr: code.address.absoluteString, cancel: nil)
            } else {
                Button("Sign in to GitHub again") { sync.signIn(for: target.id) }.buttonStyle(HarborButtonStyle(.primary)).focused($focus, equals: .main).disabled(sync.isStarting)
                if !asks, sync.recoveryCode(of: owner.id) != nil { Button("Use recovery code") { go(.code) }.buttonStyle(HarborButtonStyle(.secondary)).focused($focus, equals: .way(.code)) }
            }
            if let problem = sync.problem { Text(problem).foregroundStyle(theme.inkMuted) }
        } else {
            switch page {
            case .ways where asks:
                if settings.canApprove(target.id) { Button("Enter a grown-up's PIN") { pad = .grownUp }.buttonStyle(HarborButtonStyle(.primary)).focused($focus, equals: .pin) }
                Button(settings.wayOn(for: target.id)) { go(.wait) }.buttonStyle(HarborButtonStyle(.secondary)).focused($focus, equals: .way(.wait))
            case .ways:
                if hasPassphrase { Button("Enter sync passphrase") { go(.passphrase) }.buttonStyle(HarborButtonStyle(.primary)).focused($focus, equals: .way(.passphrase)) }
                otherWays(isFirst: !hasPassphrase)
            case .passphrase where isNoUse: otherWays(isFirst: true)
            case .passphrase:
                if !sync.isSealReady { SettingsField(label: "Sync passphrase", placeholder: "Sync passphrase", text: $typed, secure: true, contentType: .password).focused($focus, equals: .field) }
                // Without the field there is nothing left to type.
                Button(!sync.isSealReady ? "Unlock" : isChecking ? "Checking…" : "Try again", action: usePassphrase).buttonStyle(HarborButtonStyle(.primary)).focused($focus, equals: .main).disabled(!sync.isSealReady && typed.count < CloudSeal.shortest)
            case .code:
                SettingsField(label: "Recovery code", placeholder: "XXXX-XXXX-XXXX-XXXX", text: $typed, keyboard: .asciiCapable).focused($focus, equals: .field)
                TimelineView(.periodic(from: .now, by: 1)) { _ in
                    let left = Int(PinTries.wait([codeRecord]).rounded(.up))
                    Button(left > 0 ? "Try again in \(left / 60):\(String(format: "%02d", left % 60))" : "Unlock", action: useCode)
                        .buttonStyle(HarborButtonStyle(.primary)).monospacedDigit().disabled(left > 0 || RecoveryCode.plain(typed) == nil)
                }
            case .asking:
                switch step {
                case .refused, .over, .offline: Button("Ask again") { go(.asking, again: true) }.buttonStyle(HarborButtonStyle(.primary))
                default: ProgressView()
                }
            case .wait:
                switch step {
                case nil: ProgressView()
                case .over:
                    Button("Start") { if !sync.isStarting { start() } }.buttonStyle(HarborButtonStyle(.primary)).focused($focus, equals: .main)
                    if signsInFirst, let problem = sync.problem { Text(problem).foregroundStyle(theme.danger) }
                case .offline: Button("Try again") { if !isBusy { Task { await look(starts: false) } } }.buttonStyle(HarborButtonStyle(.primary))
                default: EmptyView()
                }
            }
        }
        // Always there, so the remote has a place while something is looked up.
        Button(page == .ways || passed || isCodeUp ? "Cancel" : "Back", action: back).buttonStyle(HarborButtonStyle(.secondary)).focused($focus, equals: .back)
    }

    @ViewBuilder private func otherWays(isFirst: Bool) -> some View {
        Button("Allow from another device") { go(.asking) }.buttonStyle(HarborButtonStyle(isFirst ? .primary : .secondary)).focused($focus, equals: .way(.asking))
        if sync.recoveryCode(of: owner.id) != nil { Button("Use recovery code") { go(.code) }.buttonStyle(HarborButtonStyle(.secondary)).focused($focus, equals: .way(.code)) }
        Button(ProfileLocks.lastWay) { go(.wait) }.buttonStyle(HarborButtonStyle(.secondary)).focused($focus, equals: .way(.wait))
    }

    /// GitHub's code is on the page.
    private var isCodeUp: Bool { !passed && needsSignIn && sync.code != nil }
    private func back() {
        if isCodeUp { sync.cancelSignIn() } else if page == .ways || passed { onCancel() } else { go(.ways) }
    }

    private var shown: Shown {
        Shown(page: page, step: step, passed: passed, isSignedIn: sync.isSignedIn, isStarting: sync.isStarting, code: sync.code?.user, isBusy: isBusy || isChecking, isPadUp: pad != nil, isNoUse: isNoUse, startsOnPassphrase: page == .ways && hasPassphrase)
    }
    /// A page that asks or looks something up starts on Back. Start has the light while it only leads to the sign-in (BUG 915): after that,
    /// pressing twice would start the 24 hours.
    private var wanted: Spot {
        if passed { return .main }
        if needsSignIn { return isCodeUp || sync.isStarting ? .back : !asks && came == .code && sync.recoveryCode(of: owner.id) != nil ? .way(.code) : .main }
        switch page {
        case .ways where asks: return came.map(Spot.way) ?? (settings.canApprove(target.id) ? .pin : .way(.wait))
        case .ways: return .way(came ?? (hasPassphrase ? .passphrase : .asking))
        case .passphrase where isNoUse: return .way(.asking)
        case .passphrase: return sync.isSealReady ? .main : .field
        case .code: return .field
        case .wait where step == .over && !signInFirst.isEmpty: return .main
        case .asking, .wait: return .back
        }
    }
    /// The person chose a button of the list, and it is still there.
    private var stays: Bool {
        guard moved, page == .ways, !passed, !needsSignIn else { return false }
        switch focus {
        case .way(.passphrase): return hasPassphrase
        case .way(.code): return sync.recoveryCode(of: owner.id) != nil
        case .way, .back: return true
        default: return false
        }
    }
    /// The button that was pressed often goes away with its page, and then nothing has the light: Back on the remote would close Pier
    /// (BUG 756). One that is only just coming in can miss it, so it is sent until it is there, or else to Back.
    private func light() async {
        let spot = wanted, moves = spot != lit
        lit = spot
        if moves { placed = false }
        guard pad == nil else { return }
        for turn in 0..<20 {
            try? await Task.sleep(for: .milliseconds(turn == 0 ? 50 : 100))
            guard !Task.isCancelled else { return }
            let aim = turn < 10 ? spot : .back
            // A change that came before the light arrived starts this again: where it stands then is still the old place (BUG 911).
            let isThere = stays || FocusKeeper.isThere(focus, aim: aim, moves: moves, placed: placed)
            // A field has it without saying so.
            if isThere ? FocusKeeper.isLit(left: left) : spot == .field && focus == nil && FocusKeeper.isOnField(left: left) {
                if !stays { moved = false }
                placed = true
                return
            }
            focus = nil
            await Task.yield()
            focus = aim
        }
        // Not sent again: from here on it is the person's.
        if !Task.isCancelled { placed = true }
    }
    /// A cover has to be gone before the one below it can go.
    private func next(_ then: @escaping @MainActor () -> Void) {
        Task {
            try? await Task.sleep(for: .milliseconds(450))
            then()
        }
    }
    private func go(_ next: Page, again: Bool = false) {
        (step, problem, typed, isNoUse, moved, placed) = (nil, nil, "", false, false, false)
        // Back stays when the page changes.
        left = focus == .back ? nil : FocusKeeper.item
        // An answer that is still on its way belongs to the page before.
        asking += 1
        if next == .ways { came = page == .ways ? nil : page }
        if again { Task { await ask(asking) } } else { page = next }
    }

    private func follow() async {
        switch page {
        case .asking: await ask(asking)
        // The passphrase was given before: the PIN is looked up at once.
        case .passphrase: if sync.isSealReady { usePassphrase() }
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
        guard !isChecking else { return }
        let turn = asking
        checking = turn
        problem = nil
        Task {
            defer { if checking == turn { checking = nil } }
            // One that was left is still being tried.
            while sync.isUnlocking { try? await Task.sleep(for: .milliseconds(100)) }
            guard turn == asking else { return }
            if !sync.isSealReady {
                sync.unlock(typed)
                while sync.isUnlocking { try? await Task.sleep(for: .milliseconds(100)) }
                guard turn == asking else { return }
                guard sync.isSealReady else {
                    problem = sync.sealState == .wrong ? "That passphrase isn't right. Try again." : "Connect to the internet to unlock this profile."
                    return
                }
            }
            let answer = await sync.heldPin(of: target.id)
            // Taken off elsewhere meanwhile, the old PIN mustn't come back.
            guard turn == asking, isStillLocked else { return }
            switch answer {
            case .pin(let pin):
                // The pads here take four digits.
                guard pin.count == 4, pin.allSatisfy({ ("0"..."9").contains($0) }) else {
                    (problem, isNoUse) = ("This PIN can't be typed on an Apple TV. Unlock another way.", true)
                    return
                }
                cameBack = true
                settings.setHeldPin(pin, for: target.id)
                pad = .held
            case .none: (problem, isNoUse) = ("This profile's PIN isn't in your synced data. Use another way.", true)
            case .unknown: problem = "Your synced data couldn't be read. Check the internet and try again."
            }
        }
    }

    /// The tries belong to the code: a new one starts clean.
    private var codeRecord: String { sync.recoveryCode(of: owner.id)?.hash.base64EncodedString() ?? "code" }
    private func useCode() {
        let record = codeRecord, words = typed
        guard !isBusy, PinTries.wait([record]) == 0, RecoveryCode.plain(words) != nil, let code = sync.recoveryCode(of: owner.id) else { return }
        let turn = asking
        busy = turn
        Task {
            let isRight = await Task.detached { code.fits(words) }.value
            if busy == turn { busy = nil }
            // The try counts, wherever they are now. Its answer belongs to the page it was typed on.
            _ = PinTries.match(isRight ? record : "", [record])
            guard turn == asking, page == .code else { return }
            if isRight { pass() } else { problem = "That code isn't right. Try again." }
        }
    }

    /// The yes came when they were gone. It is asked for again, unless the profile itself is open now: then it is only in the list.
    private func passNobody(_ turn: Int) {
        if isStillLocked { return turn == asking ? go(.ways) : () }
        if asks { sync.wasUnlocked(target.id) }
        onCancel()
    }
    private func pass() {
        problem = nil
        if asks {
            cameBack = true
            sync.wasUnlocked(target.id)
            return onOpen()
        }
        // Another child is only switched to: the grown-up's lock stays.
        if target.isKid || held.countsPin { onOpen() } else { passed = true }
    }
}

/// Shown once, after a grown-up's PIN was set: what opens the profile when the PIN is lost.
struct RecoveryCodeView: View {
    let profile: Profile
    let onDone: () -> Void
    @State private var words = RecoveryCode.make()
    @State private var code: RecoveryCode?
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(spacing: 34) {
            Text("Recovery code for \(profile.name)").font(.harborTitle).foregroundStyle(theme.ink).accessibilityAddTraits(.isHeader).fixedSize(horizontal: false, vertical: true)
            Text("Write down this recovery code. It opens the profile if the PIN is lost. It is shown only once.\n\nYou can also make one later: open Settings, then Profiles, and edit this profile.")
                .font(Studio.on ? .studio(Studio.labelSize) : .harborBody).foregroundStyle(theme.inkMuted)
            Text(words).font(.system(size: 56, weight: .semibold, design: .monospaced)).foregroundStyle(theme.ink)
                .accessibilityLabel(words.filter { $0 != "-" }.map(String.init).joined(separator: " "))
            HStack(spacing: 24) {
                Button("I wrote it down") {
                    guard let code else { return }
                    TVCloudHome.shared.sync.keep(code, for: profile.id)
                    onDone()
                }
                .buttonStyle(HarborButtonStyle(.primary))
                Button("Not now", action: onDone).buttonStyle(HarborButtonStyle(.secondary))
            }
            .focusSection()
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: 1100)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        // Only one of the two buttons closes it.
        .onExitCommand {}
        .task {
            let words = words
            code = await Task.detached { RecoveryCode(words) }.value
        }
    }
}

/// What `ElsewhereNews` says and asks about locked profiles.
struct UnlockNews: ViewModifier {
    /// What waits to be said.
    struct Waiting: Equatable {
        var unlocks: [UnlockQuestion], notices: [UnlockNotice], hints: Bool, needsCode: Bool
        var isEmpty: Bool { unlocks.isEmpty && notices.isEmpty && !hints && !needsCode }

        @MainActor static func now(later: [UnlockQuestion]) -> Waiting {
            let sync = TVCloudHome.shared.sync, active = AppSettings.shared.activeProfile
            var locked = active
            locked.pin = "-"
            return Waiting(unlocks: sync.unlockQuestions.filter { !later.contains($0) }, notices: sync.unlockNotices,
                           hints: sync.hasPinElsewhere(active.id) && !wasSaid(hintKey, active.id) && KidGuard.toSave(locked, over: active, asked: false) == .free,
                           needsCode: sync.needsCode(active.id) && !wasSaid(codeKey, active.id))
        }
    }
    struct Showing {
        var unlock: UnlockQuestion?, allowing: UnlockQuestion?, notice: UnlockNotice?
        var hint: Profile?, settingPin: Profile?, newCode: Profile?
        /// Asked for a PIN and none was given: again when Pier comes back to the front.
        var later: [UnlockQuestion] = []
        var isFree: Bool { unlock == nil && allowing == nil && notice == nil && hint == nil && settingPin == nil && newCode == nil }

        mutating func showFirst(_ waiting: Waiting) -> Bool {
            if let first = waiting.unlocks.first { unlock = first } else if let first = waiting.notices.first { notice = first } else { return false }
            return true
        }
        mutating func showLast(_ waiting: Waiting) {
            if waiting.hints { hint = AppSettings.shared.activeProfile } else if waiting.needsCode { newCode = AppSettings.shared.activeProfile }
        }
    }
    @Binding var showing: Showing
    @Environment(\.theme) private var theme
    private var sync: CloudSync { TVCloudHome.shared.sync }

    /// Asked or shown once on this Apple TV, by profile.
    static let hintKey = "harbor.profiles.pinHintAnswered", codeKey = "harbor.profiles.codeShown"
    static func wasSaid(_ key: String, _ id: String) -> Bool { UserDefaults.standard.stringArray(forKey: key)?.contains(id) == true }
    static func noteSaid(_ key: String, _ id: String) {
        guard !wasSaid(key, id) else { return }
        UserDefaults.standard.set((UserDefaults.standard.stringArray(forKey: key) ?? []) + [id], forKey: key)
    }

    private func isShown<T>(_ item: Binding<T?>) -> Binding<Bool> { Binding(get: { item.wrappedValue != nil }, set: { if !$0 { item.wrappedValue = nil } }) }
    /// Whom the yes is for, or whose lock it is when that isn't said.
    private func title(_ asked: UnlockQuestion) -> String {
        if case .named(let name, _) = asked.whom { return name }
        return AppSettings.shared.profiles.first { $0.id == asked.profile }?.name ?? "Allow"
    }
    /// The PINs that say yes: that profile's own, for a child's any grown-up's.
    static func pins(for asked: UnlockQuestion) -> Set<String> {
        guard let profile = AppSettings.shared.profiles.first(where: { $0.id == asked.profile }) else { return [] }
        return profile.isKid ? SettingsLock.grownUpPINs : profile.pin.isEmpty ? [] : [profile.pin]
    }
    /// An alert has to be gone before a page can come up.
    private func next(_ then: @escaping @MainActor () -> Void) {
        Task {
            try? await Task.sleep(for: .milliseconds(450))
            then()
        }
    }

    func body(content: Content) -> some View {
        content
            .systemAlert(showing.unlock?.text ?? "", isPresented: isShown($showing.unlock), presenting: showing.unlock) { asked in
                if asked.canAnswer {
                    Button("Allow") {
                        showing.later.append(asked)
                        next { showing.allowing = asked }
                    }
                    Button("Don't allow", role: .cancel) { sync.answer(asked, allows: false) }
                } else {
                    // Asked again as soon as the profile is here.
                    Button("OK", role: .cancel) { showing.later.append(asked) }
                }
            }
            .fullScreenCover(item: $showing.allowing) { asked in
                let pins = Self.pins(for: asked)
                SettingsPinPad(title: title(asked), subtitle: pins == SettingsLock.grownUpPINs ? "Enter \(KidGuard.whose) PIN" : "Enter the PIN for this profile", expected: pins,
                               onComplete: { _ in showing.allowing = nil; sync.answer(asked, allows: true) }, onCancel: { showing.allowing = nil })
                    .settingsCoverChrome(theme)
            }
            .systemAlert(showing.notice?.text ?? "", isPresented: isShown($showing.notice), presenting: showing.notice) { said in
                Button("Stop it", role: .destructive) { sync.stop(said) }
                Button("OK", role: .cancel) { sync.noted(said) }
            }
            .systemAlert("This profile has a PIN on another device. Set one here too?", isPresented: isShown($showing.hint), presenting: showing.hint) { profile in
                Button("Set PIN") {
                    Self.noteSaid(Self.hintKey, profile.id)
                    next { showing.settingPin = profile }
                }
                Button("Not now", role: .cancel) { Self.noteSaid(Self.hintKey, profile.id) }
            }
            .fullScreenCover(item: $showing.settingPin) { profile in
                SettingsPinSetup(onDone: { pin in
                    if var one = AppSettings.shared.profiles.first(where: { $0.id == profile.id }) {
                        one.pin = pin
                        AppSettings.shared.changeByHand(one)
                    }
                    showing.settingPin = nil
                }, onCancel: { showing.settingPin = nil })
                .settingsCoverChrome(theme)
            }
            .fullScreenCover(item: $showing.newCode) { profile in
                RecoveryCodeView(profile: profile) { showing.newCode = nil }.onAppear { Self.noteSaid(Self.codeKey, profile.id) }.settingsCoverChrome(theme)
            }
    }
}
