import SwiftUI

// MARK: - On top of artwork

/// A small dark translucent pill on artwork ("24 min left", "New", "8.9").
struct StudioArtPill: View {
    let text: String
    var symbol: String? = nil

    var body: some View {
        HStack(spacing: 4) {
            if let symbol { Image(systemName: symbol).font(.system(size: 8.5, weight: .semibold)) }
            Text(text).font(.studio(Studio.microSize, .semibold)).monospacedDigit().lineLimit(1)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 7).frame(minHeight: 21)
        .background(Studio.onArt, in: Capsule())
    }
}

/// The thin white line along the bottom of artwork.
struct StudioProgressLine: View {
    let fraction: Double
    var height: CGFloat = 3

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(.white.opacity(0.28))
                Capsule().fill(.white).frame(width: max(height, geo.size.width * min(max(fraction, 0), 1)))
            }
        }
        .frame(height: height)
        .accessibilityHidden(true)
    }
}

// MARK: - Words

/// Text that never breaks inside a word. With the largest text a long word can be wider than its poster; the text then gets
/// just small enough for it. At the usual sizes this is only the text.
struct WholeWords: View {
    let text: String
    /// The size at the phone's text size.
    let points: CGFloat
    let font: (CGFloat) -> Font
    /// For a name that also stands beside the picture: rather nothing than a broken word.
    var hidesWhenTooLong = false
    /// The font at the usual text sizes, where it is one of the system's own styles.
    var usual: Font? = nil
    /// For a narrow column, where a long name has no room at the usual text sizes either.
    var isNarrow = false
    /// The names that stand beside this one and must look like it: the longest word of them all decides the size.
    var pair: [String] = []
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.wordScale) private var fixedScale

    static let scales: [CGFloat] = [1, 0.9, 0.8, 0.7, 0.6, 0.5]

    init(_ text: String, points: CGFloat, hidesWhenTooLong: Bool = false, usual: Font? = nil, isNarrow: Bool = false, pair: [String] = [], font: @escaping (CGFloat) -> Font) {
        (self.text, self.points, self.hidesWhenTooLong, self.usual, self.isNarrow, self.pair, self.font) = (Self.dotsStay(text), points, hidesWhenTooLong, usual, isNarrow, pair, font)
    }
    init(_ text: String, studio size: CGFloat, _ weight: Font.Weight = .regular, isNarrow: Bool = false, pair: [String] = []) {
        self.init(text, points: Studio.points(size), isNarrow: isNarrow, pair: pair) { .system(size: $0, weight: weight) }
    }

    var body: some View {
        if typeSize.isAccessibilitySize || isNarrow {
            let word = ([text] + pair).map { Self.longestWord($0, points: points) }.max() ?? 0
            ViewThatFits(in: .horizontal) {
                ForEach(fixedScale.map { [$0] } ?? Self.scales, id: \.self) { (scale: CGFloat) in
                    Text(text).font(font(points * scale)).frame(idealWidth: word * scale)
                }
                if hidesWhenTooLong { Color.clear.frame(width: 0, height: 0) }
            }
        } else { Text(text).font(usual ?? font(points)) }
    }

    /// A dot between two parts stays behind the first one, so no line begins with it.
    static func dotsStay(_ text: String) -> String { text.replacingOccurrences(of: " · ", with: "\u{a0}· ") }

    /// How wide the longest word is. Scripts that write without spaces (Thai, Lao, Burmese, Khmer, Chinese, Japanese) wrap
    /// by themselves, so they don't count; nor does Korean, which may break anywhere.
    static func longestWord(_ text: String, points: CGFloat) -> CGFloat {
        let face = UIFont.systemFont(ofSize: points, weight: .bold)
        return text.split { $0 != "\u{a0}" && $0.isWhitespace || $0 == "-" }
            .filter { !$0.unicodeScalars.contains { $0.value >= 0x2E80 || 0x0E00...0x0EFF ~= $0.value || 0x1000...0x109F ~= $0.value || 0x1780...0x17FF ~= $0.value } }
            .map { (String($0) as NSString).size(withAttributes: [.font: face]).width.rounded(.up) + 1 }
            .max() ?? 0
    }
}

extension EnvironmentValues {
    /// Set by `SameWordSize`.
    @Entry var wordScale: CGFloat?
}

/// The `WholeWords` in it all get the same size, also where one has less room than the other (two teams with their scores).
struct SameWordSize<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        ViewThatFits(in: .horizontal) {
            ForEach(WholeWords.scales, id: \.self) { scale in content().environment(\.wordScale, scale) }
        }
    }
}

// MARK: - Cards

/// The 16:9 card of Continue watching, episodes, channels and videos: artwork with the pill bottom right and the progress
/// line along its edge, then a white title and "S02E03  Episode name" under it.
struct StudioLandscapeCard: View {
    let title: String
    /// The brighter first word of the second line, as in "S02E03".
    var tag: String? = nil
    var detail: String? = nil
    var pill: String? = nil
    /// A second pill, top left: where the card comes from.
    var corner: String? = nil
    let image: URL?
    /// Shown when there is no `image`, or it can't be loaded (a title's own artwork behind an episode's still).
    var fallback: URL? = nil
    var fraction: Double? = nil
    var width: CGFloat = 270
    /// Leaves the artwork empty, to measure the card without loading a picture.
    var isMeasure = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var measure: StudioLandscapeCard { var copy = self; copy.isMeasure = true; return copy }

    var body: some View {
        // The largest text gets more lines, and the episode's number one of its own.
        let isLarge = typeSize.isAccessibilitySize
        let second = isLarge ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(spacing: 6))
        VStack(alignment: .leading, spacing: 10) {
            Color.surface
                .overlay { if !isMeasure { RemoteImage(url: image ?? fallback, maxPoints: 420) { fallback == nil ? AnyView(Color.elevated) : AnyView(RemoteImage(url: fallback, maxPoints: 420)) } } }
                .frame(width: width, height: width * 9 / 16)
                .overlay(alignment: .bottomTrailing) {
                    if let pill { StudioArtPill(text: pill).padding(8).padding(.bottom, fraction == nil ? 0 : 4) }
                }
                .overlay(alignment: .topLeading) { if let corner { StudioArtPill(text: corner).padding(8) } }
                .overlay(alignment: .bottom) {
                    if let fraction, fraction > 0 { StudioProgressLine(fraction: fraction).padding(.horizontal, 6).padding(.bottom, 4) }
                }
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.studio(Studio.bodySize, .semibold)).foregroundStyle(Color.ink).lineLimit(isLarge ? 3 : 1).multilineTextAlignment(.leading)
                if tag != nil || detail != nil {
                    second {
                        if let tag { Text(tag).foregroundStyle(Color.inkMuted).fixedSize().lineLimit(1) }
                        if let detail { Text(detail).foregroundStyle(Color.inkSubtle).lineLimit(isLarge ? 2 : 1).multilineTextAlignment(.leading) }
                    }
                    .font(.studio(Studio.metaSize))
                }
            }
            .frame(width: width, alignment: .leading)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([title, tag, detail, pill, corner].compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(.isButton)
    }
}

/// Wide cards side by side, for inside a horizontal ScrollView. A lazy row is only as tall as its first card. With the
/// largest text one card can need far more lines than the next, so there all the cards, without pictures, make the room first.
struct StudioWideRow<Item, ID: Hashable, Room: View, Content: View>: View {
    let items: [Item]
    let id: KeyPath<Item, ID>
    var spacing: CGFloat = Studio.cardGap
    /// As large as the card that `content` shows for an item, without its picture.
    @ViewBuilder let room: (Item) -> Room
    @ViewBuilder let content: (Int, Item) -> Content
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            HStack(alignment: .top, spacing: spacing) {
                ForEach(items, id: id) { room($0) }
            }
            .hidden()
            .overlay(alignment: .topLeading) { row.scrollTargetLayout() }
        } else { row }
    }

    private var row: some View {
        LazyHStack(alignment: .top, spacing: spacing) {
            ForEach(Array(items.enumerated()), id: (\EnumeratedSequence<[Item]>.Element.element).appending(path: id)) { content($0.offset, $0.element) }
        }
    }
}

struct StudioRoomLines { var size: CGFloat, weight = Font.Weight.regular, count: Int }

/// Words under a picture in a lazy sideways row. Such a row is as tall as its first card, so with the largest text every
/// card keeps the room of the most lines it can have. At the usual sizes this is only the words.
struct StudioRoom<Words: View>: View {
    /// From top to bottom, with the most lines each takes at the largest sizes.
    let most: [StudioRoomLines]
    var spacing: CGFloat = 2
    @ViewBuilder let words: () -> Words
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            ZStack(alignment: .topLeading) {
                VStack(alignment: .leading, spacing: spacing) {
                    ForEach(most.indices, id: \.self) { i in
                        Text(verbatim: " ").font(.studio(most[i].size, most[i].weight)).lineLimit(most[i].count, reservesSpace: true)
                    }
                }
                .hidden()
                words()
            }
            // Never squeezed into the height of another card.
            .fixedSize(horizontal: false, vertical: true)
        } else { words() }
    }
}

extension EnvironmentValues {
    /// What `StudioCardText` keeps room for in a lazy sideways row. A grid measures every card itself and needs none.
    @Entry var studioCardRoom: StudioCardRoom = .none
}

enum StudioCardRoom { case none, title, titleAndDetail }

/// The two lines under a poster: white name, grey line.
struct StudioCardText: View {
    let title: String
    var detail: String? = nil
    var titleLines = 1
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.studioCardRoom) private var room

    var body: some View {
        if room == .none { words } else {
            StudioRoom(most: [.init(size: Studio.metaSize, weight: .semibold, count: max(titleLines, 3))] + (room == .titleAndDetail ? [.init(size: 12, count: 2)] : [])) { words }
        }
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 2) {
            WholeWords(title, studio: Studio.metaSize, .semibold).foregroundStyle(Color.ink).lineLimit(typeSize.isAccessibilitySize ? max(titleLines, 3) : titleLines).multilineTextAlignment(.leading)
            if let detail, !detail.isEmpty { Text(detail).font(.studio(12)).monospacedDigit().foregroundStyle(Color.inkSubtle).lineLimit(typeSize.isAccessibilitySize ? 2 : 1) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A flat list row: small artwork or a symbol, two lines, something on the right.
struct StudioRow<Leading: View, Trailing: View>: View {
    let title: String
    var detail: String? = nil
    @ViewBuilder var leading: () -> Leading
    @ViewBuilder var trailing: () -> Trailing
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let most = typeSize.isAccessibilitySize ? nil : 2
        HStack(spacing: 14) {
            leading()
            VStack(alignment: .leading, spacing: 3) {
                WholeWords(title, studio: Studio.bodySize, .medium).foregroundStyle(Color.ink).lineLimit(most)
                if let detail, !detail.isEmpty {
                    WholeWords(detail, studio: Studio.metaSize).foregroundStyle(Color.inkMuted).lineLimit(most)
                }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            trailing()
        }
        .padding(.vertical, 10)
        .frame(minHeight: 56)
        .contentShape(Rectangle())
    }
}

extension StudioRow where Trailing == EmptyView {
    init(title: String, detail: String? = nil, @ViewBuilder leading: @escaping () -> Leading) {
        self.init(title: title, detail: detail, leading: leading, trailing: { EmptyView() })
    }
}

/// Landscape cards loading.
struct StudioLandscapeSkeleton: View {
    var width: CGFloat = 270

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: Studio.cardGap) {
                ForEach(0..<3, id: \.self) { _ in
                    VStack(alignment: .leading, spacing: 10) {
                        Skeleton(radius: 10).frame(width: width, height: width * 9 / 16)
                        Skeleton(radius: 4).frame(width: width * 0.55, height: 13)
                        Skeleton(radius: 4).frame(width: width * 0.4, height: 11)
                    }
                }
            }
            .padding(.horizontal, Spacing.page)
        }
        .scrollDisabled(true)
    }
}
