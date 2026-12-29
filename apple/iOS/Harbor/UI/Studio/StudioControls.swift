import SwiftUI

// MARK: - Buttons

/// Studio's pills: one white one per view, dark ones beside it, quiet ones without a fill.
struct StudioPillStyle: ButtonStyle {
    enum Kind { case primary, secondary, quiet, danger }
    enum Size { case small, medium, regular, large
        var height: CGFloat { switch self { case .small: 34; case .medium: 36; case .regular: 40; case .large: 46 } }
        var font: CGFloat { switch self { case .small, .medium: 13.5; case .regular: 14.5; case .large: 15.5 } }
        var inset: CGFloat { switch self { case .small: 13; case .medium: 14; case .regular: 16; case .large: 20 } }
    }
    var kind: Kind = .secondary
    var size: Size = .regular
    var fill = false
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.dynamicTypeSize) private var typeSize

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .labelStyle(StudioPillLabel())
            .font(.studio(size.font, .semibold))
            .lineLimit(1)
            .minimumScaleFactor(typeSize.isAccessibilitySize ? 0.75 : 1)   // a long one on a small phone
            .foregroundStyle(kind == .primary ? (isEnabled ? Color.canvasBase : Color.inkMuted) : kind == .danger ? Color.danger : Color.ink)
            .padding(.horizontal, size.inset)
            .frame(maxWidth: fill ? .infinity : nil, minHeight: size.height)
            .background(background(pressed: configuration.isPressed), in: Capsule())
            .opacity(isEnabled || kind == .primary ? 1 : 0.4)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.harbor(0.15), value: configuration.isPressed)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
    }

    private func background(pressed: Bool) -> Color {
        switch kind {
        case .primary: isEnabled ? .ink.opacity(pressed ? 0.85 : 1) : .elevated
        case .secondary, .danger: pressed ? .raised : .elevated
        case .quiet: .ink.opacity(pressed ? 0.08 : 0)
        }
    }
}

/// A few buttons beside each other. At the accessibility sizes they stand under each other when the row is too narrow.
/// With `keepsWords` they do so at every size, and beside each other each button is as wide as its words.
/// With `mayWrap` the buttons share the row and may take two lines; they stand under each other when a `PillLabel` in it would
/// have to break inside a word.
struct ButtonRow<Buttons: View>: View {
    var keepsWords = false
    var mayWrap = false
    var spacing: CGFloat = 10
    /// Of the buttons that stand under each other.
    var alignment = HorizontalAlignment.center
    @ViewBuilder let buttons: () -> Buttons
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if keepsWords || typeSize.isAccessibilitySize {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: spacing) { buttons() }.fixedSize()
                VStack(alignment: alignment, spacing: 8) { buttons() }
            }
        } else if mayWrap {
            ViewThatFits(in: .horizontal) {
                NarrowestFit { HStack(spacing: spacing) { buttons() } }
                VStack(alignment: alignment, spacing: 8) { buttons() }
            }
        } else { HStack(spacing: spacing) { buttons() } }
    }
}

/// Tells `ViewThatFits` how narrow its view can get, not how wide it would like to be.
private struct NarrowestFit: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let view = subviews.first else { return .zero }
        return view.sizeThatFits(ProposedViewSize(width: proposal.width ?? 0, height: proposal.height))
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(width: proposal.width ?? bounds.width, height: proposal.height))
    }
}

/// The words of a pill, with an icon or without. They may take two lines, but are never offered less room than their longest word needs.
struct PillLabel: View {
    let title: String
    var symbol: String? = nil
    /// The size of the button's own font.
    let points: CGFloat
    /// For words that only show for a moment: they stay on one line and get a little smaller, so the row doesn't move for them.
    var shrinks = false

    var body: some View {
        if let symbol { Label { words } icon: { Image(systemName: symbol) } } else { words }
    }

    private var words: some View {
        LeastWidth(width: WholeWords.longestWord(title, points: Studio.points(points)) * (shrinks ? 0.7 : 1)) {
            Text(title).lineLimit(shrinks ? 1 : nil).minimumScaleFactor(shrinks ? 0.65 : 1)
        }
    }
}

private struct LeastWidth: Layout {
    let width: CGFloat
    private func room(_ proposal: ProposedViewSize) -> ProposedViewSize {
        ProposedViewSize(width: proposal.width.map { max($0, width) }, height: proposal.height)
    }
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        subviews.first?.sizeThatFits(room(proposal)) ?? .zero
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: room(proposal))
    }
}

/// "Season 1, episode 2" and the episode's title on one line; under each other at the accessibility sizes.
struct EpisodeLine: View {
    let lead: String?
    let rest: String?
    @Environment(\.dynamicTypeSize) private var typeSize
    private var isLarge: Bool { typeSize.isAccessibilitySize }

    var body: some View {
        let layout = isLarge ? AnyLayout(VStackLayout(spacing: 2)) : AnyLayout(HStackLayout(spacing: 7))
        layout {
            if let lead { Text(lead).fontWeight(.medium).foregroundStyle(Color.ink).fixedSize(horizontal: !isLarge, vertical: true) }
            if let rest { Text(rest).foregroundStyle(Color.ink.opacity(0.6)) }
        }
        .lineLimit(isLarge ? 2 : 1).multilineTextAlignment(.center)
    }
}

/// The icon right before the words. Inside a `List` the system's own label puts a wide column between them.
private struct StudioPillLabel: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) { configuration.icon; configuration.title }
    }
}

extension ButtonStyle where Self == StudioPillStyle {
    static func studio(_ kind: StudioPillStyle.Kind = .secondary, size: StudioPillStyle.Size = .regular, fill: Bool = false) -> StudioPillStyle {
        StudioPillStyle(kind: kind, size: size, fill: fill)
    }
}

/// A dark round button with one symbol. Use it as a `label:` inside a `Menu`, `NavigationLink` or `Button`.
struct StudioIcon: View {
    let symbol: String
    var size: CGFloat = 40
    var isOn = false
    var onArt = false

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: size * 0.38, weight: .medium))
            .contentTransition(.symbolEffect(.replace))
            .foregroundStyle(isOn ? Color.canvasBase : Color.ink)
            .frame(width: size, height: size)
            .background(isOn ? Color.ink : onArt ? Studio.onArt : Color.elevated, in: Circle())
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
    }
}

struct StudioIconButton: View {
    let symbol: String
    let label: String
    var size: CGFloat = 40
    var isOn = false
    var onArt = false
    let action: () -> Void

    var body: some View {
        Button { Haptics.tap(); action() } label: { StudioIcon(symbol: symbol, size: size, isOn: isOn, onArt: onArt) }
            .buttonStyle(.pressScale)
            .accessibilityLabel(label)
            .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}

/// The white "▶ Resume | ⌄" button. The right half opens a menu; leave `menu` out for a plain white pill.
/// A `height` under 44 only makes the drawn pill smaller: it can still be tapped over the full 44 points.
struct StudioSplitButton<MenuContent: View>: View {
    let title: String
    var symbol: String? = "play.fill"
    var height: CGFloat = 44
    var fill = false
    let action: () -> Void
    @ViewBuilder var menu: () -> MenuContent
    @Environment(\.dynamicTypeSize) private var typeSize

    private var isSmall: Bool { height < 44 }
    private var tapHeight: CGFloat { max(44, height) }
    /// The largest text may take three lines, and the pill grows around it.
    private var isLarge: Bool { typeSize.isAccessibilitySize }

    var body: some View {
        HStack(spacing: 0) {
            Button { Haptics.tap(); action() } label: {
                HStack(spacing: isSmall ? 6 : 8) {
                    if let symbol { Image(systemName: symbol).font(.system(size: isSmall ? 11 : 13, weight: .semibold)) }
                    Text(title).font(.studio(isSmall ? 13.5 : 15, .semibold)).lineLimit(isLarge ? 3 : 1).multilineTextAlignment(.center)
                        // A single word has nowhere to wrap: squeezed in a full row it would vanish.
                        .fixedSize(horizontal: !fill && (!isLarge || !title.contains(" ")), vertical: isLarge)
                }
                .padding(.vertical, isLarge ? 5 : 0)
                .padding(.leading, isSmall ? 14 : 20).padding(.trailing, (MenuContent.self == EmptyView.self ? 20 : 15) - (isSmall ? 5 : 0))
                .frame(maxWidth: fill ? .infinity : nil).frame(minHeight: tapHeight, maxHeight: isLarge ? nil : tapHeight)
                .contentShape(Rectangle())
            }
            .accessibilityLabel(title)
            if MenuContent.self != EmptyView.self {
                Rectangle().fill(Color.canvasBase.opacity(0.22)).frame(width: 1, height: isLarge ? nil : height)
                Menu(content: menu) {
                    Image(systemName: "chevron.down").font(.system(size: isSmall ? 11 : 13, weight: .semibold))
                        .padding(.leading, isSmall ? 10 : 12).padding(.trailing, isSmall ? 13 : 15).frame(height: tapHeight)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("More options")
            }
        }
        .fixedSize(horizontal: false, vertical: isLarge)
        .buttonStyle(StudioDimStyle())
        .foregroundStyle(Color.canvasBase)
        .tint(Color.canvasBase)
        .background { Capsule().fill(Color.ink).frame(height: isLarge ? nil : height) }
    }
}

extension StudioSplitButton where MenuContent == EmptyView {
    init(title: String, symbol: String? = "play.fill", height: CGFloat = 44, fill: Bool = false, action: @escaping () -> Void) {
        self.init(title: title, symbol: symbol, height: height, fill: fill, action: action) { EmptyView() }
    }
}

/// Only dims while pressed.
struct StudioDimStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.55 : 1).animation(.harbor(0.15), value: configuration.isPressed)
    }
}

/// The dark "Season 1 ⌄" pill. Use it as the label of a `Menu`.
struct StudioMenuLabel: View {
    let title: String
    var symbol: String? = nil
    /// The quiet word before the value, as in "Play from **Torrents**".
    var prefix: String? = nil
    var isActive = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(spacing: 6) {
            if let symbol { Image(systemName: symbol).font(.system(size: 12, weight: .medium)) }
            if let prefix { Text(prefix).foregroundStyle(isActive ? Color.canvasBase.opacity(0.7) : Color.inkMuted) }
            Text(title).fontWeight(.medium)
            Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold)).opacity(0.6)
        }
        .font(.studio(Studio.labelSize))
        .lineLimit(1)
        .minimumScaleFactor(typeSize.isAccessibilitySize ? 0.6 : 1)   // "Season 1" whole, beside the buttons of its row
        .foregroundStyle(isActive ? Color.canvasBase : Color.ink)
        .padding(.horizontal, 14).frame(minHeight: 36)
        .background(isActive ? Color.ink : Color.elevated, in: Capsule())
        .frame(minHeight: 44).contentShape(Rectangle())
    }
}

/// One symbol of the small glass bar at the top of a page. Put the buttons in an `HStack(spacing: 0)` with
/// `studioBar()` behind it: the glass is 40 points high, each button can be tapped over 44.
struct StudioBarButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 17, weight: .medium))
            .foregroundStyle(Color.ink)
            .frame(width: 46, height: 44)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.55 : 1)
            .animation(.harbor(0.15), value: configuration.isPressed)
    }
}

extension View {
    func studioBar() -> some View {
        buttonStyle(StudioBarButtonStyle()).background { Color.clear.glassEffect(.regular, in: Capsule()).frame(height: 40) }
    }
}

// MARK: - Choosing one of a few

/// Pills in one dark track with a white pill that glides to the chosen one ("All  Watch  Read  Listen").
/// Smaller when it only takes the room it needs. Every option can be tapped over the full 44 points.
struct StudioSegments<Value: Hashable>: View {
    let options: [(Value, String)]
    @Binding var selection: Value
    /// Spreads the options over the whole width.
    var fill = false
    var onArt = false
    /// With `fill`: no name is ever cut short, and the long ones take more of the width.
    var keepsNames = false
    @Namespace private var space
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(spacing: 0) {
            ForEach(options, id: \.0) { value, title in
                let isOn = value == selection
                Button {
                    guard !isOn else { return }
                    Haptics.select()
                    withAnimation(.studioBase) { selection = value }
                } label: {
                    Text(title)
                        .font(.studioCompact(fill ? Studio.labelSize : Studio.metaSize, .medium)).lineLimit(1).minimumScaleFactor(typeSize.isAccessibilitySize ? 0.7 : 1)
                        .foregroundStyle(isOn ? Color.canvasBase : Color.ink.opacity(onArt ? 0.85 : 0.65))
                        .fixedSize(horizontal: keepsNames, vertical: false)
                        .padding(.horizontal, keepsNames ? 8 : fill ? 14 : 11)
                        .frame(maxWidth: fill ? .infinity : nil).frame(height: fill ? 32 : 26)
                        .background { if isOn { Capsule().fill(Color.ink).matchedGeometryEffect(id: "pill", in: space) } }
                        .frame(height: 44).contentShape(Rectangle())
                }
                .buttonStyle(StudioDimStyle())
                .accessibilityAddTraits(isOn ? .isSelected : [])
            }
        }
        .padding(.horizontal, 3)
        .background { Capsule().fill(onArt ? AnyShapeStyle(Studio.onArt) : AnyShapeStyle(Color.surface)).frame(height: fill ? 38 : 32) }
        .accessibilityElement(children: .contain)
    }
}

/// Underline tabs with a gliding line ("Episodes  Details  Cast").
struct StudioTabs<Value: Hashable>: View {
    let options: [(Value, String)]
    @Binding var selection: Value
    var inset: CGFloat = Spacing.page
    @Namespace private var space

    var body: some View {
        ScrollViewReader { reader in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 24) {
                    ForEach(options, id: \.0) { value, title in
                        let isOn = value == selection
                        Button {
                            guard !isOn else { return }
                            Haptics.select()
                            withAnimation(.studioBase) { selection = value }
                        } label: {
                            Text(title)
                                .font(.studio(Studio.bodySize, isOn ? .semibold : .medium)).lineLimit(1)
                                .foregroundStyle(isOn ? Color.ink : Color.inkMuted)
                                .frame(height: 44)
                                .overlay(alignment: .bottom) {
                                    if isOn { Capsule().fill(Color.ink).frame(height: 2).matchedGeometryEffect(id: "line", in: space) }
                                }
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(StudioDimStyle())
                        .accessibilityAddTraits(isOn ? .isSelected : [])
                        .id(value)
                    }
                }
                .padding(.horizontal, inset)
            }
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            .onChange(of: selection) { _, new in withAnimation(.studioBase) { reader.scrollTo(new, anchor: .center) } }
            // A page can open on a tab that is off the side.
            .task {
                try? await Task.sleep(for: .milliseconds(50))
                if selection != options.first?.0 { reader.scrollTo(selection, anchor: .center) }
            }
        }
        .background(alignment: .bottom) { Rectangle().fill(Color.edgeSoft).frame(height: 1).bleedsSideways() }
    }
}

/// One choice out of a few: Studio's pills, or the system's segmented control on a classic page.
struct HarborSegments<Value: Hashable>: View {
    @Environment(\.isClassicPage) private var isClassicPage
    private var studio: Bool { Studio.on && !isClassicPage }
    let title: String
    let options: [(Value, String)]
    @Binding var selection: Value

    init(_ title: String, selection: Binding<Value>, options: [(Value, String)]) {
        self.title = title; self.options = options; _selection = selection
    }

    var body: some View {
        if studio {
            StudioSegments(options: options, selection: $selection, fill: true).accessibilityLabel(title)
        } else {
            Picker(title, selection: $selection) { ForEach(options, id: \.0) { Text($0.1).tag($0.0) } }.pickerStyle(.segmented)
        }
    }
}

// MARK: - Switches

/// A white switch with a dark knob; the system's knob is white and would vanish on a white track.
struct StudioToggleStyle: ToggleStyle {
    /// The switch under the words instead of beside them.
    var isStacked = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        Button {
            Haptics.select()
            withAnimation(.studioBase) { configuration.isOn.toggle() }
        } label: {
            let layout = isStacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6)) : AnyLayout(HStackLayout(spacing: 12))
            layout {
                configuration.label.frame(maxWidth: .infinity, alignment: .leading).multilineTextAlignment(.leading)
                Capsule().fill(configuration.isOn ? Color.accent : Color.raised)
                    .frame(width: 46, height: 28)
                    .overlay(alignment: configuration.isOn ? .trailing : .leading) {
                        Circle().fill(configuration.isOn ? Color.onAccent : Color.ink).frame(width: 22, height: 22).padding(3)
                    }
            }
            .padding(.vertical, isStacked ? 10 : 0)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .opacity(isEnabled ? 1 : 0.45)
        .accessibilityRepresentation { Toggle(isOn: configuration.$isOn) { configuration.label }.toggleStyle(.switch) }
    }
}

/// The app's switches on everything below: Studio's, or the system's on a classic page. A sheet starts again from the system's switches, so
/// `harborList` and `harborRows` set them too.
struct StudioToggles: ViewModifier {
    // Chosen in the style and not around the content: an `if` there builds the whole app anew when the look changes,
    // which sync can do at any moment.
    func body(content: Content) -> some View { content.toggleStyle(LookToggleStyle()) }
}

private struct LookToggleStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View { LookToggle(configuration: configuration) }
}

/// In a settings row at the accessibility sizes the switch stands under the words, which so get the whole width.
private struct LookToggle: View {
    @Environment(\.isClassicPage) private var isClassicPage
    private var studio: Bool { Studio.on && !isClassicPage }
    let configuration: ToggleStyleConfiguration
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.isSettingsRow) private var isSettingsRow

    var body: some View {
        let isStacked = isSettingsRow && typeSize.isAccessibilitySize
        // The system's switch has a white knob, which an accent as light as Studio's would swallow.
        if studio || (Studio.on && RGBA(Color.accent).luminance > 0.7) {
            StudioToggleStyle(isStacked: isStacked).makeBody(configuration: configuration)
        } else if isStacked {
            SettingsRowStack {
                configuration.label.multilineTextAlignment(.leading).accessibilityHidden(true)
                Toggle(isOn: configuration.$isOn) { configuration.label }.labelsHidden().toggleStyle(.switch)
            }
        } else { Toggle(configuration) }
    }
}

extension EnvironmentValues {
    /// Set by `harborList` and `harborRows`; a menu's switches and the player's panels keep their own layout.
    @Entry var isSettingsRow = false
}
