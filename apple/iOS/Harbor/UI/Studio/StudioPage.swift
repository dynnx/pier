import SwiftUI

/// The top of a Studio page: a bold title with a grey count beside it, a line under it, and buttons on the right.
struct StudioPageHeader<Trailing: View>: View {
    let title: String
    var count: Int? = nil
    var caption: String? = nil
    /// For buttons with words: at the accessibility sizes they go under the title, which has no room beside them.
    var hasWideButtons = false
    @ViewBuilder var trailing: () -> Trailing
    @Environment(\.dynamicTypeSize) private var typeSize
    private var isLarge: Bool { typeSize.isAccessibilitySize }

    var body: some View {
        let isStacked = isLarge && hasWideButtons
        let layout = isStacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(alignment: .center, spacing: 8))
        layout {
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 9) {
                    Text(title).font(.studio(Studio.titleSize, .semibold)).foregroundStyle(Color.ink)
                        // One word is never broken in two.
                        .lineLimit(isLarge && title.contains(" ") ? 2 : 1).minimumScaleFactor(isLarge ? 0.5 : 0.75)
                    if let count, count > 0 {
                        Text(count, format: .number).font(.studio(Studio.bodySize)).foregroundStyle(Color.inkSubtle).monospacedDigit()
                            .contentTransition(.numericText()).fixedSize()
                            .accessibilityLabel("\(count) total")
                    }
                }
                if let caption { WholeWords(caption, studio: Studio.metaSize).foregroundStyle(Color.inkMuted).lineLimit(isLarge ? nil : 2).fixedSize(horizontal: false, vertical: true) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            if isStacked { HStack(spacing: 8) { trailing() } } else { trailing() }
        }
        .padding(.horizontal, Spacing.page)
    }
}

extension StudioPageHeader where Trailing == EmptyView {
    init(title: String, count: Int? = nil, caption: String? = nil) {
        self.init(title: title, count: count, caption: caption, trailing: { EmptyView() })
    }
}

/// Shows the page's title in the bar only after its own `StudioPageHeader` has scrolled away. Put it on the `ScrollView`.
private struct StudioBarTitle: ViewModifier {
    let title: String
    let after: CGFloat
    @State private var isPast = false

    func body(content: Content) -> some View {
        content
            .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top > after } action: { _, past in
                withAnimation(.studioBase) { isPast = past }
            }
            // A title in the bar makes the system draw a hard band across the page, and the soft kind blurs a title that is
            // resting right under the bar. So there is none until the page has moved.
            .scrollEdgeEffectStyle(.soft, for: .top)
            .scrollEdgeEffectHidden(!isPast, for: .top)
            .navigationTitle(title)
            .toolbarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Text(title).font(.studioCompact(16, .semibold)).foregroundStyle(Color.ink).lineLimit(1).minimumScaleFactor(0.7)
                        .opacity(isPast ? 1 : 0).accessibilityHidden(true)
                }
            }
    }
}

/// For a page whose name stays in the bar: a soft fade under the bar once the page has moved, instead of the system's hard band.
private struct StudioSoftBar: ViewModifier {
    var after: CGFloat = 8
    /// In the other looks too.
    var everywhere = false
    @State private var isPast = false
    @Environment(\.isClassicPage) private var isClassicPage
    private var studio: Bool { Studio.on && !isClassicPage }

    func body(content: Content) -> some View {
        if everywhere || studio {
            content
                .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top > after } action: { _, past in
                    withAnimation(.studioBase) { isPast = past }
                }
                .scrollEdgeEffectStyle(.soft, for: .top)
                .scrollEdgeEffectHidden(!isPast, for: .top)
        } else { content }
    }
}

extension View {
    func studioSoftBar() -> some View { modifier(StudioSoftBar()) }
    func softBar(after: CGFloat) -> some View { modifier(StudioSoftBar(after: after, everywhere: true)) }
    func studioBarTitle(_ title: String, after: CGFloat = 40) -> some View { modifier(StudioBarTitle(title: title, after: after)) }
}

/// A heading and what stands at its right end, "See all" or a button. With the largest text a heading gets as many lines as it
/// needs, and the button goes under it where a word of the heading would not fit beside it.
struct HeadingRow<Words: View, Trailing: View>: View {
    var spacing: CGFloat? = nil
    var gap: CGFloat = 0
    /// How far from the edge the button stands when it is under the heading.
    var inset: CGFloat = 0
    @ViewBuilder let words: () -> Words
    @ViewBuilder let trailing: () -> Trailing
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    words()
                    Spacer(minLength: 0)
                    trailing().layoutPriority(1)
                }
                VStack(alignment: .leading, spacing: 0) {
                    words()
                    // These buttons take their tall touch area out of the row's height; here it has to count.
                    trailing().padding(.vertical, 14).padding(.leading, inset)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        } else {
            HStack(alignment: .firstTextBaseline, spacing: spacing) {
                words()
                Spacer(minLength: gap)
                trailing()
            }
        }
    }
}

/// A row of things with its title: bold name, small grey caption beside it, "See all" on the right.
struct StudioSectionTitle<Trailing: View>: View {
    let title: String
    var caption: String? = nil
    @ViewBuilder var trailing: () -> Trailing
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HeadingRow(spacing: 10, gap: 8) {
            if typeSize.isAccessibilitySize || caption == nil { under } else {
                // Beside a long heading the caption has no room for whole words: there it stands under it (BUG 853).
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: 10) { heading; note }
                    under
                }
            }
        } trailing: {
            trailing()
        }
        .padding(.horizontal, Spacing.page)
    }

    private var under: some View { VStack(alignment: .leading, spacing: 2) { heading; note } }

    private var heading: some View {
        let big = typeSize.isAccessibilitySize
        return WholeWords(title, points: Studio.points(Studio.sectionSize)) { .system(size: $0, weight: .semibold, design: Studio.titleDesign) }.foregroundStyle(Color.ink).lineLimit(big ? nil : 1).fixedSize(horizontal: false, vertical: big).layoutPriority(1)
            .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private var note: some View {
        let big = typeSize.isAccessibilitySize
        if let caption { WholeWords(caption, studio: Studio.metaSize).foregroundStyle(Color.inkSubtle).lineLimit(big ? nil : 1).fixedSize(horizontal: false, vertical: big) }
    }
}

extension StudioSectionTitle where Trailing == EmptyView {
    init(_ title: String, caption: String? = nil) { self.init(title: title, caption: caption, trailing: { EmptyView() }) }
}

/// "See all", as the label of a link.
struct StudioSeeAll: View {
    var body: some View {
        Text("See all").font(.studio(Studio.metaSize, .medium)).foregroundStyle(Color.inkMuted)
            .frame(minHeight: 44).contentShape(Rectangle())
            // The tall touch area must not push the title down.
            .padding(.vertical, -14)
    }
}

/// The one empty page: a short title, perhaps one line, perhaps one button. The same everywhere, and no picture above it.
struct StudioEmpty: View {
    let title: String
    var message: String? = nil
    var actionTitle: String? = nil
    var action: (() -> Void)? = nil

    var body: some View {
        VStack(spacing: 8) {
            Text(title).font(.studio(17, .semibold)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if let message, !message.isEmpty {
                Text(message).font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted).fixedSize(horizontal: false, vertical: true)
            }
            if let actionTitle, let action {
                Button(action: action) { WrappingLabel(actionTitle) }.buttonStyle(.studio(.primary)).padding(.top, 12)
            }
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 36)
        .frame(maxWidth: 420)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// The words of a button that has a page's width to itself: at the largest text they go on a second line and are never cut.
struct WrappingLabel: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text).lineLimit(nil).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true).padding(.vertical, 6)
    }
}

/// The one error page: what went wrong in plain words, and "Try again" where trying again can help.
struct StudioError: View {
    let title: String
    var message: String? = nil
    var actionTitle = "Try again"
    var retry: (() -> Void)? = nil

    var body: some View {
        StudioEmpty(title: title, message: message, actionTitle: retry == nil ? nil : actionTitle, action: retry)
    }
}
