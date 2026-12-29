import SwiftUI

/// PIN entry: dots, a number pad, and Face ID when it's switched on. Calls `onUnlocked` once the PIN (or face) checks out.
struct PinEntryView: View {
    var reason: String
    var symbol: String = "lock.fill"
    /// Ask for Face ID / Touch ID as soon as the view appears.
    var autoBiometrics = true
    var onUnlocked: () -> Void

    @State private var pin = ""
    @State private var shake: CGFloat = 0
    @State private var message: String?
    @State private var now = Date()
    @State private var askedBiometrics = false
    @FocusState private var focused: Bool

    private var store: ParentalStore { .shared }

    var body: some View {
        let cooldown = cooldownRemaining
        PinPage(width: 420, alignment: .center) {
            if Studio.on {
                Image(systemName: symbol == "lock.fill" ? "lock" : symbol)
                    .font(.system(size: 28)).foregroundStyle(Color.inkMuted)
                    .accessibilityHidden(true)
            } else {
                Image(systemName: symbol)
                    .font(.system(size: 30, weight: .medium))
                    .foregroundStyle(Color.accent)
                    .frame(width: 72, height: 72)
                    .background(Color.accentSoft, in: Circle())
                    .accessibilityHidden(true)
            }

            VStack(spacing: 6) {
                PinTitle(reason)
                Text(cooldown.map { PinTries.message(TimeInterval($0)) } ?? message ?? "Enter your Pier PIN")
                    .font(.subheadline)
                    .foregroundStyle(cooldown != nil || message != nil ? Color.danger : Color.inkMuted)
                    .multilineTextAlignment(.center)
            }
        } entry: {
            PinDots(count: pin.count, length: max(store.pinLength ?? ParentalStore.pinLengthRange.lowerBound, pin.count))
                .modifier(ShakeEffect(travel: shake))
                .contentShape(Rectangle())
                .onTapGesture { focused = true }
                .accessibilityLabel("PIN, \(pin.count) digits entered")

            // The real input: an invisible number-pad field the dots mirror.
            TextField("", text: $pin)
                .keyboardType(.numberPad)
                .textContentType(.oneTimeCode)
                .focused($focused)
                .frame(width: 1, height: 1)
                .opacity(0.01)
                .disabled(cooldown != nil)
                .accessibilityHidden(true)
                .onChange(of: pin) { _, new in
                    let digits = String(new.filter { $0.isASCII && $0.isNumber }.prefix(ParentalStore.pinLengthRange.upperBound))
                    if digits != new { pin = digits; return }
                    if !digits.isEmpty { message = nil }
                    if digits.count == store.pinLength { submit() }
                }

            ButtonRow(spacing: 12) {
                if store.canUseBiometrics {
                    if Studio.on {
                        biometricsButton.buttonStyle(.studio(.secondary, size: .large))
                    } else {
                        biometricsButton.buttonStyle(GlassPillStyle())
                    }
                }
                if pin.count >= ParentalStore.pinLengthRange.lowerBound, pin.count != store.pinLength {
                    if Studio.on {
                        Button("Unlock") { submit() }.buttonStyle(.studio(.primary, size: .large))
                    } else {
                        Button("Unlock") { submit() }
                            .buttonStyle(PrimaryPillStyle(tint: .accent, foreground: .onAccent))
                    }
                }
            }
            .frame(minHeight: 50)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task { await autoUnlock() }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
            Task { await autoUnlock() }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in
            askedBiometrics = false
            pin = ""
        }
        .task(id: store.tries) {
            // Tick while a cooldown is running so the countdown updates.
            while store.cooldownRemaining != nil {
                now = Date()
                try? await Task.sleep(for: .seconds(1))
                if Task.isCancelled { return }
            }
            now = Date()
        }
    }

    private var biometricsButton: some View {
        Button {
            Task { await tryBiometrics() }
        } label: {
            Label(store.biometryName, systemImage: store.biometrySymbol)
        }
    }

    private var cooldownRemaining: Int? {
        _ = now
        return store.cooldownRemaining
    }

    /// Offers Face ID once per trip to the foreground (the system prompt itself bounces the app's active state,
    /// so this must not re-arm on every activation), then falls back to the keypad.
    private func autoUnlock() async {
        guard UIApplication.shared.applicationState == .active else { return }
        if autoBiometrics, store.canUseBiometrics, !askedBiometrics {
            askedBiometrics = true
            if await tryBiometrics() { return }
        }
        focused = true
    }

    private func submit() {
        guard !pin.isEmpty else { return }
        if store.unlock(pin: pin) {
            Haptics.success()
            focused = false
            onUnlocked()
        } else {
            Haptics.warn()
            pin = ""
            message = store.cooldownRemaining == nil ? "That PIN isn't right. Try again." : nil
            withAnimation(.linear(duration: 0.35)) { shake += 1 }
        }
    }

    @discardableResult
    private func tryBiometrics() async -> Bool {
        guard await store.unlockWithBiometrics(reason: reason) else { return false }
        Haptics.success()
        focused = false
        onUnlocked()
        return true
    }
}

/// A page that asks for a PIN: the words, then the dots and the button. The number pad leaves little room and the words have to be
/// read to the end, so with the largest text they get somewhat smaller, go without a `PinHint` when that doesn't fit whole, and
/// scroll when even that is too long; the dots and the button stay where they are. On a phone held sideways the two stand beside
/// each other. A small phone has less than half of its height left above the number pad: there the gaps, the button and the words
/// get smaller still.
struct PinPage<Words: View, Entry: View>: View {
    var width: CGFloat = .infinity
    var alignment = Alignment.top
    @ViewBuilder let words: () -> Words
    @ViewBuilder let entry: () -> Entry
    @Environment(\.verticalSizeClass) private var height
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var room: CGFloat = .infinity
    /// Not enough room: the usual text needs less of it, but a small phone hasn't got that either (BUG 850). Measured rather than
    /// tried out, so the field with the PIN stays and keeps the number pad.
    private var isTight: Bool { height != .compact && room < (typeSize.isAccessibilitySize ? 400 : 310) }
    private var gap: CGFloat { isTight ? 8 : 18 }

    var body: some View {
        let isLow = height == .compact
        let layout = isLow ? AnyLayout(HStackLayout(spacing: 24)) : AnyLayout(VStackLayout(spacing: gap))
        layout {
            ViewThatFits(in: .vertical) {
                column
                column.dynamicTypeSize(...DynamicTypeSize.accessibility3)
                smaller(0.8)
                smaller(0.65)
                if isTight { smallest }
                smaller(0.8).environment(\.pinIsShort, true)
                smaller(0.65).environment(\.pinIsShort, true)
                if isTight { smallest.environment(\.pinIsShort, true) }
                ScrollView { Group { if isTight { smallest } else { smaller(0.65) } }.frame(maxWidth: .infinity) }
                    .scrollIndicatorsFlash(onAppear: true)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: isLow ? .infinity : nil)
            VStack(spacing: gap) { entry() }.environment(\.pinIsTight, isTight).layoutPriority(isLow ? 0 : 1)   // takes its height first
        }
        .padding(.horizontal, isTight ? 16 : 28).padding(.vertical, isLow || isTight ? 8 : 28)
        // All the height is offered here: at exactly its own height a rounding error would make the words scroll.
        .frame(maxWidth: isLow ? 760 : width, maxHeight: .infinity, alignment: isLow ? .center : alignment)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { room = $0 }
    }

    private var column: some View { VStack(spacing: gap) { words() }.fixedSize(horizontal: false, vertical: true) }
    /// The title follows the phone's text size and not the limit above, so it is made smaller by itself.
    private func smaller(_ title: CGFloat) -> some View {
        column.environment(\.pinTitleScale, title).dynamicTypeSize(...DynamicTypeSize.accessibility3)
    }
    private var smallest: some View { smaller(0.5).dynamicTypeSize(...DynamicTypeSize.accessibility1) }
}

extension EnvironmentValues {
    /// How much smaller a `PinPage` shows its title to make room for the words below it.
    @Entry var pinTitleScale: CGFloat = 1
    /// Set for the button of a `PinPage` that has little room.
    @Entry var pinIsTight = false
    /// Set where a `PinHint` doesn't fit whole.
    @Entry var pinIsShort = false
}

/// The words under the title that a PIN page can do without: whole or not at all (BUG 916). `isNeeded`: they stay, and scroll.
struct PinHint<Words: View>: View {
    let isNeeded: Bool
    @ViewBuilder let words: () -> Words
    @Environment(\.pinIsShort) private var isShort
    var body: some View { if isNeeded || !isShort { words() } }
}

/// The words on top of a PIN page. A long one gets smaller rather than breaking inside a word.
struct PinTitle: View {
    let text: String, classic: CGFloat, hint: String
    @Environment(\.pinTitleScale) private var scale
    @Environment(\.pinIsShort) private var isShort
    /// `hint`: the words of a `PinHint` below it. Where they aren't shown VoiceOver still says them.
    init(_ text: String, classic: CGFloat = 24, hint: String = "") { (self.text, self.classic, self.hint) = (text, classic, hint) }

    var body: some View {
        Group {
            if Studio.on { WholeWords(text, studio: 24 * scale, .semibold) } else { WholeWords(text, points: Font.displayPoints(classic * scale)) { .displayExactly($0) } }
        }
        .foregroundStyle(Color.ink).multilineTextAlignment(.center).accessibilityHint(isShort ? hint : "")
    }
}

/// The name of the button on a PIN page.
struct PinButtonName: View {
    let text: String
    @Environment(\.pinIsTight) private var isTight
    init(_ text: String) { self.text = text }
    var body: some View {
        let points = UIFontMetrics(forTextStyle: .headline).scaledValue(for: 17)
        WholeWords(text, points: isTight ? min(points, 28) : points, usual: .headline) { .system(size: $0, weight: .semibold) }
    }
}

struct PinDots: View {
    var count: Int
    var length: Int
    @Environment(\.self) private var look

    var body: some View {
        func solid(_ color: Color) -> RGBA { RGBA(Color(color.resolve(in: look))) }
        let colors = Self.colors(accent: solid(.accent), ring: solid(.inkMuted), page: solid(.canvas))
        return HStack(spacing: 14) {
            ForEach(0..<max(length, 1), id: \.self) { i in
                // Full or a ring, so the two differ in more than their color.
                Circle()
                    .fill(i < count ? colors.full.color : Color.clear)
                    .overlay(Circle().strokeBorder(i < count ? colors.full.color : colors.ring.color, lineWidth: 1.5))
                    .frame(width: 14, height: 14)
            }
        }
        .padding(.vertical, 12)
        .padding(.horizontal, 20)
        .animation(.harbor(0.15), value: count)
    }

    /// Both stand out from the page, at least 3 to 1, also in a theme of one's own.
    static func colors(accent: RGBA, ring: RGBA, page: RGBA) -> (full: RGBA, ring: RGBA) {
        (accent.readable(on: [page], atLeast: 3), ring.readable(on: [page], atLeast: 3))
    }
}

private struct ShakeEffect: GeometryEffect {
    var travel: CGFloat
    var animatableData: CGFloat {
        get { travel }
        set { travel = newValue }
    }
    func effectValue(size: CGSize) -> ProjectionTransform {
        ProjectionTransform(CGAffineTransform(translationX: 9 * sin(travel * .pi * 4), y: 0))
    }
}

/// Replaces its content with PIN entry until the PIN is given. Open gates stay open until the app is backgrounded.
struct PinGate: ViewModifier {
    var reason: String
    var isActive: Bool

    private var store: ParentalStore { .shared }

    func body(content: Content) -> some View {
        if isActive, store.hasPin, !store.sessionUnlocked {
            PinEntryView(reason: reason) {}
                .harborBackground()
                .transition(.opacity)
        } else {
            content
        }
    }
}

/// Shows the lock screen in its own window above everything (sheets and the player included) while
/// `ParentalStore.isAppLocked`. Attach to the root view; the content itself is left alone.
struct AppLockGate: ViewModifier {
    private var store: ParentalStore { .shared }

    func body(content: Content) -> some View {
        content
            .onChange(of: store.isAppLocked, initial: true) { _, _ in AppLockWindow.shared.sync() }
    }
}

@MainActor
final class AppLockWindow {
    static let shared = AppLockWindow()
    private var window: UIWindow?

    func sync(retries: Int = 10) {
        if ParentalStore.shared.isAppLocked {
            guard window == nil else { return }
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            guard let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first else {
                // The scene isn't up yet (very early launch): try again shortly.
                if retries > 0 {
                    Task { try? await Task.sleep(for: .milliseconds(100)); self.sync(retries: retries - 1) }
                }
                return
            }
            let host = UIHostingController(rootView: AppLockScreen())
            host.view.backgroundColor = UIColor(Color.canvas)
            let w = UIWindow(windowScene: scene)
            w.windowLevel = .alert + 1
            w.overrideUserInterfaceStyle = .dark
            w.rootViewController = host
            w.makeKeyAndVisible()
            window = w
        } else if let w = window {
            window = nil
            let scene = w.windowScene
            UIView.animate(withDuration: 0.25, animations: { w.alpha = 0 }, completion: { _ in
                w.isHidden = true
                w.rootViewController = nil
            })
            scene?.windows.first { $0 !== w && !$0.isHidden && $0.windowLevel == .normal }?.makeKey()
        }
    }
}

private struct AppLockScreen: View {
    var body: some View {
        PinEntryView(reason: "Pier is locked") {}
            .harborPlainBackground()
            .tint(Color.accent)
            .preferredColorScheme(.dark)
    }
}

extension View {
    /// Asks for the parental PIN before showing this view. Does nothing when no PIN is set or `when` is false.
    /// e.g. `SettingsView().pinGated("Unlock Settings", when: ParentalStore.shared.locksSettings)`
    func pinGated(_ reason: String, when isActive: Bool = true) -> some View {
        modifier(PinGate(reason: reason, isActive: isActive))
    }

    /// App lock: put this on the root view. The lock screen appears in its own window, above sheets and the player.
    func appLockGated() -> some View { modifier(AppLockGate()) }
}
