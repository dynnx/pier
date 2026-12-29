import SwiftUI

/// Lays words out in centred rows, wrapping where the width runs out or the subtitle has a line break. Used by the
/// Apple TV player's Subling line and by the film in setup, in both apps.
struct SublingFlow: Layout {
    struct StartsLine: LayoutValueKey { static let defaultValue = false }
    struct Gap: LayoutValueKey { static let defaultValue: CGFloat = 0 }
    let lineSpacing: CGFloat

    private struct Row { var range: Range<Int>; var width: CGFloat; var height: CGFloat }

    private func rows(_ sizes: [CGSize], _ subviews: Subviews, width: CGFloat) -> [Row] {
        var rows: [Row] = []
        var start = 0
        var x: CGFloat = 0
        var gap: CGFloat = 0
        var height: CGFloat = 0
        for index in sizes.indices {
            if index > start, subviews[index][StartsLine.self] || x + gap + sizes[index].width > width {
                rows.append(Row(range: start..<index, width: x, height: height))
                start = index; x = 0; gap = 0; height = 0
            }
            x += gap + sizes[index].width
            height = max(height, sizes[index].height)
            gap = subviews[index][Gap.self]
        }
        if start < sizes.count { rows.append(Row(range: start..<sizes.count, width: x, height: height)) }
        return rows
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
        let rows = rows(sizes, subviews, width: proposal.width ?? .infinity)
        let height = rows.reduce(0) { $0 + $1.height } + lineSpacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: rows.map(\.width).max() ?? 0, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
        var y = bounds.minY
        // A hair of slack: the width asked for above comes back rounded.
        for row in rows(sizes, subviews, width: bounds.width + 1) {
            var x = bounds.midX - row.width / 2
            for index in row.range {
                subviews[index].place(at: CGPoint(x: x, y: y + row.height - sizes[index].height), proposal: .unspecified)
                x += sizes[index].width + subviews[index][Gap.self]
            }
            y += row.height + lineSpacing
        }
    }
}
