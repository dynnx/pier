import SwiftUI

// One layout for every theme: a theme changes colours only (Pier classic also the typeface, `ThemeStore.serif`). Most pages
// wear Studio's layout, `Studio.on`. The pages in `Studio.Area` wear the one Nord had, and ask `Studio.wins(_:)`; what those
// pages took over from Studio asks `Studio.on` too. Only a child's page has none of it.
//
// Rules: no gradients, glows or coloured accents; cards have no borders; badges on artwork are dark translucent pills;
// one white button per view; everything else is a dark pill, a round icon button or plain text.

enum Studio {
    /// Studio's layout, for everyone but a child, whatever the theme.
    static var on: Bool { !ThemeStore.shared.isKid }

    /// The parts of the app where the two old layouts differed and the classic one, as it was in Nord, was kept.
    enum Area { case homeRows, discover, books, live, sports, settings }
    /// Whether Studio's version of that part shows. Not for any of them now; the layouts that lost are still in the code.
    static func wins(_ area: Area) -> Bool {
        switch area {
        case .homeRows, .discover, .books, .live, .sports, .settings: false
        }
    }

    /// The same for the pages of the Library, which can keep their old layout.
    @MainActor static var library: Bool { on && !AppSettings.shared.classicLibrary }

    // Type sizes. Weights are regular, medium and semibold only.
    static let titleSize: CGFloat = 26
    static let sectionSize: CGFloat = 19
    static let bodySize: CGFloat = 15
    static let labelSize: CGFloat = 14
    static let metaSize: CGFloat = 13
    static let microSize: CGFloat = 11.5

    /// Space between wide cards, and between a section's title and its cards.
    static let cardGap: CGFloat = 16
    static let headerGap: CGFloat = 12

    // The gaps of Home and Discover, as the eye sees them: 12 to 16 from a heading to its cards, 16 to 20 between things that
    // belong together, 36 to 38 before a new section. Buttons are tapped over 44 points but drawn smaller, so the numbers in
    // the code are lower than that where one of them is next to the gap.

    /// Posters in a row, sized so that the next one always shows at the edge of an iPhone.
    static func posterWidth(on screen: CGFloat) -> CGFloat { peeking(3, at: 118, on: screen) }
    /// The largest text needs a wider column for its words: two posters and a piece of the third.
    static func posterWidth(on screen: CGFloat, isLarge: Bool) -> CGFloat { isLarge ? peeking(2, at: largePoster, on: screen) : posterWidth(on: screen) }
    static let largePoster: CGFloat = 160
    static func genreWidth(on screen: CGFloat) -> CGFloat { peeking(2, at: 176, on: screen) }
    /// The width at which `count` cards leave a piece of the next one in view, never more than `full`.
    private static func peeking(_ count: CGFloat, at full: CGFloat, on screen: CGFloat) -> CGFloat {
        guard screen > 0 else { return full }
        let fitted = (screen - Spacing.page - count * Spacing.rail - 28) / count
        return min(full, max(full * 0.8, (fitted / 2).rounded(.down) * 2))
    }
    /// How large text of `size` is at the phone's text size.
    static func points(_ size: CGFloat) -> CGFloat {
        let scaled = UIFontMetrics.default.scaledValue(for: size)
        // Accessibility sizes (body grows more than ~1.4x) get far more room, so text really grows there.
        let cap: CGFloat = scaled > size * 1.4 ? 2.2 : 1.3
        return min(max(scaled, size * 0.9), size * cap)
    }
    /// The same for `Font.steady`.
    static func steadyPoints(_ size: CGFloat) -> CGFloat { UIFontMetrics.default.scaledValue(for: size) > size * 1.4 ? points(size) : size }
    /// The same for `Font.studioCompact`.
    static func compactPoints(_ size: CGFloat) -> CGFloat { min(max(UIFontMetrics.default.scaledValue(for: size), size * 0.9), size * 1.3) }
    /// The letters of titles.
    static var titleDesign: Font.Design { on && ThemeStore.shared.serif ? .serif : .default }
    /// The faint fill of tracks and quiet rows, and the dark pill on top of artwork.
    static var wash: Color { Color.ink.opacity(0.06) }
    static let onArt = Color.black.opacity(0.62)
}

extension EnvironmentValues {
    /// Set around the pages of `Studio.Area`: the cards, headings and buttons they share with the others keep the shape they had there.
    @Entry var isClassicPage = false
    /// Scores on the posters. Home alone has a switch for them.
    @Entry var showsScores = true
    /// How wide the posters of a row are; Home fits them to the screen.
    @Entry var posterWidth: CGFloat = 118
}

extension Font {
    /// Follows the phone's text size, within the range the flat rows and pills have room for.
    /// Titles are in the theme's own letters, so in Pier classic they are serif here as on the other pages.
    static func studio(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        let isTitle = size >= Studio.sectionSize && weight != .regular
        return .system(size: Studio.points(size), weight: weight, design: isTitle ? Studio.titleDesign : .default)
    }
    /// For letters of the classic look with one fixed size: that size at the usual text sizes, and growing like `studio` at the
    /// accessibility sizes.
    static func steady(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: Studio.steadyPoints(size), weight: weight) }
    /// For rows of tabs and other controls that must fit side by side: grows only a little.
    static func studioCompact(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        .system(size: Studio.compactPoints(size), weight: weight)
    }
}

// MARK: - Motion

extension Animation {
    /// Tabs, pills and menus.
    static var studioBase: Animation { .harbor(0.22) }
    /// Pages and panels.
    static var studioPage: Animation { .harbor(0.32) }
    /// Small pops only: a check mark, a badge, a bookmark.
    static var studioPop: Animation {
        ProfileSpace.current.defaults.bool(forKey: "reduceMotion") || UIAccessibility.isReduceMotionEnabled
            ? .linear(duration: 0.1) : .spring(response: 0.32, dampingFraction: 0.68)
    }
}

/// Fades in and rises a few points when it first shows, a beat after the one before it.
private struct StudioRise: ViewModifier {
    let index: Int
    @State private var shown = false
    @ReducedMotion private var reduceMotion

    func body(content: Content) -> some View {
        let still = !Studio.on || reduceMotion || index > 9
        content
            .opacity(shown || still ? 1 : 0)
            .offset(y: shown || still ? 0 : 8)
            .onAppear {
                guard !shown else { return }
                withAnimation(.harbor(0.32).delay(Double(max(index, 0)) * 0.028)) { shown = true }
            }
    }
}

extension View {
    func classicPage(_ area: Studio.Area) -> some View { environment(\.isClassicPage, !Studio.wins(area)) }
    /// For a page in Studio's layout that can open over one of those.
    func studioPage() -> some View { environment(\.isClassicPage, false) }

    /// Studio's entrance: fade up, staggered by `index`. Does nothing in the classic look or with reduced motion.
    func studioRise(_ index: Int = 0) -> some View { modifier(StudioRise(index: index)) }

    /// For what replaces a skeleton.
    @ViewBuilder func studioFade() -> some View { if Studio.on { transition(.opacity.animation(.harbor(0.3))) } else { self } }

    /// The flat card behind a group of rows.
    func studioGroup(radius: CGFloat = 12) -> some View {
        background(Color.surface, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
    }
}
