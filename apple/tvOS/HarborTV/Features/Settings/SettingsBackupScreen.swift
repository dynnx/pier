import SwiftUI

/// Sends a backup to the phone, and takes one back. Both only work while this screen is open.
struct SettingsBackupScreen: View {
    @State private var desk = BackupDesk.shared
    @State private var code = ""
    @State private var outcome: SettingsCheckOutcome?
    /// Who still needs a new PIN after a restore, and the steps to it.
    @State private var restored: RestoredPINs?
    /// What the restored file couldn't bring back.
    @State private var serverNote: String?
    @State private var offered: Profile?
    @State private var asking: Profile?
    @State private var setting: Profile?
    /// A grown-up's PIN was given or set here since.
    @State private var passed = false
    @Environment(\.theme) private var theme

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 30) {
                if Studio.on {
                    SettingsTitle("Backup and restore", subtitle: "Profiles, settings, lists, themes, sports teams and manga, in one file on your phone.")
                } else {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Backup and restore").font(.harborTitle).foregroundStyle(theme.ink)
                        Text("Profiles, settings, lists, themes, sports teams and manga, in one file on your phone.").font(.harborBody).foregroundStyle(theme.inkMuted)
                    }
                }
                PhoneLinkPanel(title: "Open this on your phone", message: "Scan the code, then choose Save a backup or Restore one. Your phone must be on the same Wi-Fi as this Apple TV.")
                ToggleRow(symbol: "key", title: "Include add-ons, API keys and channel lists",
                          detail: "They are locked with a code. Without it nobody can read them.",
                          isOn: Binding(get: { desk.code != nil }, set: { desk.code = $0 ? HarborBackup.newCode() : nil }))
                if let code = desk.code {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(code).font(.system(size: 44, weight: .semibold, design: .monospaced)).foregroundStyle(theme.ink)
                        Text("Write this code down before you save. You need it to restore, and Pier does not keep it.")
                            .font(.harborCaption).foregroundStyle(theme.inkMuted)
                    }
                    .settingsPanel()
                }
                if let outcome { SettingsOutcomeLine(outcome: outcome) }
                SettingsNote("Sign-ins and PINs are never in a backup. Restoring replaces the settings the file has and leaves the rest alone.")
            }
            .frame(maxWidth: 1300, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Metrics.gutter)
            .padding(.top, Studio.on ? 40 : 60).padding(.bottom, Studio.on ? 80 : 60)
        }
        .onAppear { desk.code = nil; desk.isOpen = true }
        .onDisappear { desk.isOpen = false }
        .systemAlert("Restore this backup?", isPresented: Binding(get: { desk.waiting != nil }, set: { if !$0 { desk.waiting = nil } }), presenting: desk.waiting) { backup in
            if backup.locked != nil {
                TextField("Code", text: $code)
                Button("Restore everything") { restore(backup, code: code) }
                Button("Restore without keys") { restore(backup, code: nil) }
            } else {
                Button("Restore") { restore(backup, code: nil) }
            }
            Button("Cancel", role: .cancel) {}
        } message: { backup in
            Text("From \(backup.summary). It replaces the settings you have now.\(backup.locked == nil ? "" : " Type its code to bring add-ons, keys and channel lists back too.")")
        }
        .systemAlert("Backup restored", isPresented: Binding(get: { offered != nil }, set: { if !$0 { offered = nil } }), presenting: offered) { who in
            Button("Set \(who.name)'s PIN now") { later { setPIN(who) } }
            Button("Later", role: .cancel) { finish() }
        } message: { who in
            Text("Backups don't include PINs. Set a new one so nobody else can open \(who.name)'s profile.")
        }
        .fullScreenCover(item: $asking) { who in
            SettingsPinPad(title: "Parent PIN", subtitle: "Enter \(KidGuard.whose) PIN to set a PIN here", expected: SettingsLock.grownUpPINs,
                           onComplete: { _ in asking = nil; passed = true; later { setting = who } },
                           onCancel: { asking = nil; later(offer) })
                .settingsCoverChrome(theme)
        }
        .fullScreenCover(item: $setting) { who in
            SettingsPinSetup(onDone: { pin in
                restored?.set(pin, for: who.id)
                (setting, passed) = (nil, true)
                later(offer)
            }, onCancel: { setting = nil; later(offer) })
            .settingsCoverChrome(theme)
        }
    }

    /// Asks for the first who needs one, or says how it stands.
    private func offer() {
        guard let restored else { return }
        guard let who = restored.open.first else { return finish() }
        switch restored.answer(who, asked: passed) {
        case .askGrownUp, .ownPinFirst, .switchProfile: finish()
        case .free, .pin: offered = who
        }
    }
    private func finish() {
        outcome = .ok([Self.done, serverNote, restored?.note].compactMap { $0 }.joined(separator: " "))
        restored = nil
    }
    private func setPIN(_ who: Profile) {
        guard let restored else { return }
        if case .pin = restored.answer(who, asked: passed) { asking = who } else { setting = who }
    }
    /// Once the window before it has gone.
    private func later(_ next: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + 0.45, execute: next) }

    private static let done = "Restored. Rooms that are already open pick up the rest the next time Pier starts."

    private func restore(_ backup: HarborBackup, code: String?) {
        var backup = backup
        self.code = ""
        do {
            if let code { try backup.unlock(code) }
            try backup.apply()
            serverNote = backup.serverNote
            outcome = .ok([Self.done, serverNote].compactMap { $0 }.joined(separator: " "))
            (restored, passed) = (RestoredPINs(people: backup.people), false)
            later(offer)
        } catch { outcome = .failed(error.plainMessage) }
    }
}
