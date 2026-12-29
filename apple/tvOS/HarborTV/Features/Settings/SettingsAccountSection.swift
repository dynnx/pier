import SwiftUI

/// The Stremio sign-in form, used by Settings and onboarding.
struct SettingsStremioSignInForm: View {
    @Environment(\.theme) private var theme
    /// Setup keeps what was typed when its step is left and opened again.
    @Binding private var email: String
    @Binding private var password: String
    private let buttonKind: HarborButtonStyle.Kind
    @State private var failure: String?

    init(email: Binding<String>, password: Binding<String>, buttonKind: HarborButtonStyle.Kind = .primary) {
        _email = email; _password = password; self.buttonKind = buttonKind
    }

    var body: some View {
        let account = StremioAccount.shared
        VStack(alignment: .leading, spacing: 18) {
            SettingsField(label: "Email", placeholder: "you@example.com", text: $email, contentType: .emailAddress, keyboard: .emailAddress)
            SettingsField(label: "Password", placeholder: "Stremio password", text: $password, secure: true, contentType: .password)
            Button(account.isWorking ? "Signing in…" : "Sign in") { signIn() }
                .buttonStyle(HarborButtonStyle(buttonKind))
                .disabled(email.trimmingCharacters(in: .whitespaces).isEmpty || password.isEmpty)
                .padding(.top, 6)
            if let failure { SettingsOutcomeLine(outcome: .failed(failure)) }
        }
    }

    private func signIn() {
        guard !StremioAccount.shared.isWorking else { return }
        failure = nil
        let email = email, password = password
        Task {
            do {
                try await StremioAccount.shared.signIn(email: email, password: password)
                self.password = ""
            } catch {
                failure = error.plainMessage
            }
        }
    }
}

/// What a Stremio account adds, as three short lines.
struct SettingsStremioBenefits: View {
    @Environment(\.theme) private var theme
    private static let lines: [(String, String)] = [
        ("puzzlepiece.extension.fill", "Your add-ons, in the order you arranged them"),
        ("books.vertical.fill", "Your library and watchlist"),
        ("play.circle.fill", "Continue watching, kept in step with your other devices"),
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach(Self.lines, id: \.1) { symbol, text in
                HStack(spacing: 16) {
                    Image(systemName: symbol).font(.system(size: 26)).foregroundStyle(Studio.on ? theme.inkMuted : theme.accent).frame(width: 40)
                    Text(text).font(.harborLabel).foregroundStyle(theme.ink)
                }
            }
        }
    }
}

/// Stremio account: sign in, what is synced, sync now, sign out.
struct SettingsAccountSection: View {
    @Environment(\.theme) private var theme
    @State private var confirmSignOut = false
    @State private var email = ""
    @State private var password = ""
    @State private var addonNote: String?
    @State private var libraryNote: String?
    @State private var syncingLibrary = false

    var body: some View {
        let account = StremioAccount.shared
        SettingsStack {
            if let user = account.user {
                HStack(spacing: 24) {
                    RemoteImage(url: account.avatarURL, maxPixel: 200) {
                        Image(systemName: "person.crop.circle.fill").resizable().foregroundStyle(theme.inkSubtle)
                    }
                    .frame(width: 96, height: 96).clipShape(Circle())
                    VStack(alignment: .leading, spacing: 4) {
                        Text(user.fullname?.nilIfEmpty ?? "Signed in").font(.harborRowTitle).foregroundStyle(theme.ink)
                        Text(user.email).font(.harborBody).foregroundStyle(theme.inkMuted)
                    }
                }
                .padding(.bottom, 10)
                .settingsBlock()

                SettingsHeading("Sync")
                SettingsActionRow(symbol: "puzzlepiece.extension", title: "Sync add-ons now",
                                  detail: addonNote ?? "\(AddonStore.shared.addons.count) add-ons on this profile",
                                  busy: AddonStore.shared.isSyncing) { syncAddons() }
                SettingsActionRow(symbol: "books.vertical", title: "Sync library now",
                                  detail: libraryNote ?? "\(LibraryStore.shared.items.count) titles in the library",
                                  busy: syncingLibrary) { syncLibrary() }
                SettingsNote("Add-ons and the library also sync on their own when Pier opens and after every change.")

                SettingsHeading("Account")
                signOutRow
            } else {
                HStack(alignment: .top, spacing: 70) {
                    VStack(alignment: .leading, spacing: 20) {
                        Text(account.isRejected ? "Stremio no longer accepts this sign-in. Sign in again to go on. Your library and add-ons are still here."
                             : "Sign in with your Stremio account to bring everything with you.")
                            .font(.harborBody).foregroundStyle(theme.inkMuted).fixedSize(horizontal: false, vertical: true)
                        SettingsStremioSignInForm(email: $email, password: $password)
                    }
                    .frame(maxWidth: 640, alignment: .leading)
                    VStack(alignment: .leading, spacing: 22) {
                        SettingsStremioBenefits()
                        SettingsNote("No account yet? Create one for free at stremio.com on a phone or computer. Pier works without one too: add add-ons from the Add-ons room.")
                    }
                    .frame(maxWidth: 520, alignment: .leading)
                    .settingsPanel()
                }
                .settingsBlock()
                .onAppear { if email.isEmpty, account.isRejected { email = account.owner?.email ?? "" } }
                if account.isRejected { signOutRow }
            }
        }
    }

    private var signOutRow: some View {
        Button {
            // What can still go there goes first, so the question below is right.
            Task { await LibraryStore.shared.flush() }
            confirmSignOut = true
        } label: {
            ListRowLabel(symbol: "rectangle.portrait.and.arrow.right", title: "Sign out",
                         detail: "Add-ons from the account and the library copy leave this profile")
        }
        .buttonStyle(ListRowButtonStyle())
        .systemAlert("Sign out of Stremio?", isPresented: $confirmSignOut) {
            Button("Sign out", role: .destructive) { StremioAccount.shared.signOut() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(signOutMessage)
        }
    }

    private var signOutMessage: String {
        let library = LibraryStore.shared.mirror, unsent = library.unsent
        var lines = ["This profile goes back to the default add-ons."]
        lines.insert(unsent == 0 ? "Your account keeps everything." : unsent == 1 ? "What changed on 1 title hasn't reached Stremio yet and will be lost."
                     : "What changed on \(unsent) titles hasn't reached Stremio yet and will be lost.", at: 0)
        if library.items.values.contains(where: { !$0.isDeleted && !StremioLibraryIDs.isCloudEligible($0.id) }) { lines.append("Titles kept only on this Apple TV stay.") }
        return lines.joined(separator: " ")
    }

    private func syncAddons() {
        addonNote = nil
        Task {
            await AddonStore.shared.sync()
            addonNote = "Up to date: \(AddonStore.shared.addons.count) add-ons"
        }
    }

    private func syncLibrary() {
        libraryNote = nil
        syncingLibrary = true
        Task {
            await LibraryStore.shared.refresh(force: true)
            syncingLibrary = false
            if let problem = LibraryStore.shared.lastSyncError {
                libraryNote = "Could not sync: \(problem)"
            } else {
                libraryNote = "Up to date: \(LibraryStore.shared.items.count) titles"
            }
        }
    }
}
