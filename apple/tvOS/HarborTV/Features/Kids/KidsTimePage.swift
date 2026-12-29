import SwiftUI
import UIKit

/// "That's all for today", over everything but the profile's own lock: the player, the readers and the Live choices have windows
/// of their own, so this has one above them.
@MainActor
final class KidsTimePage {
    static let shared = KidsTimePage()
    private var window: UIWindow?
    var isShown: Bool { window != nil }

    /// Not over "Who's watching?", which is the way out.
    func update() {
        if KidsClock.isClosed && AppGates.isPastGates { show() } else { hide() }
    }

    private func show() {
        guard window == nil, let scene = PlayerWindow.main?.windowScene else { return }
        let theme = HarborTheme.current
        let created = UIWindow(windowScene: scene)
        created.windowLevel = .alert
        created.rootViewController = UIHostingController(rootView: KidsTimeView().settingsCoverChrome(theme)
            .preferredColorScheme(theme.isLight ? .light : .dark))
        window = created
        created.makeKeyAndVisible()
    }

    private func hide() {
        guard let closing = window else { return }
        window = nil
        if closing.isKeyWindow { PlayerWindow.main?.makeKey() }
        UIView.animate(withDuration: 0.25) { closing.alpha = 0 } completion: { _ in
            closing.isHidden = true
            closing.rootViewController = nil
        }
    }

    /// What closes below hands the remote back to the app's own window.
    func becameKey(_ other: UIWindow) {
        guard other !== window, other.windowLevel < .alert else { return }
        Task { [weak self] in
            // Pier may have been opened with the time used up already, before there was a window.
            self?.update()
            guard let window = self?.window, !window.isKeyWindow else { return }
            window.makeKey()
        }
    }
}

private struct KidsTimeView: View {
    private enum Choice { case more, profile }
    @Environment(\.theme) private var theme
    @State private var asks = false
    @FocusState private var focus: Choice?

    var body: some View {
        let pins = SettingsLock.grownUpPINs
        if asks, !pins.isEmpty {
            SettingsPinPad(title: "30 more minutes", subtitle: "Enter a grown-up's PIN", expected: pins,
                           onComplete: { _ in KidsClock.shared.addTime(minutes: 30) }, onCancel: { asks = false })
        } else {
            VStack(spacing: 24) {
                Image(systemName: "moon.stars.fill").font(.system(size: 90)).foregroundStyle(theme.kidsAccent).accessibilityHidden(true)
                Text("That's all for today").font(.harborTitle).foregroundStyle(theme.ink)
                Text("Time to do something else. See you tomorrow!").font(.harborBody).foregroundStyle(theme.inkMuted)
                HStack(spacing: 24) {
                    if !pins.isEmpty {
                        Button("More time") { asks = true }.buttonStyle(HarborButtonStyle(.primary)).focused($focus, equals: .more)
                    }
                    Button("Switch profile") { NotificationCenter.default.post(name: .harborShowProfilePicker, object: nil) }
                        .buttonStyle(HarborButtonStyle(.secondary)).focused($focus, equals: .profile)
                }
                .padding(.top, 26)
                .focusSection()
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .defaultFocus($focus, pins.isEmpty ? .profile : .more)
            .onExitCommand {}
        }
    }
}
