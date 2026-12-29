import SwiftUI
import XCTest

/// The dots of a PIN can be seen in every look, and a full one is told from an empty one (BUG 792).
@MainActor
final class PinDotsTests: XCTestCase {
    /// What stands in the middle of a dot and on its edge, and the page beside it, as drawn.
    private func drawn(_ palette: ThemePalette, _ page: Color, _ index: Int) throws -> (middle: RGBA, edge: RGBA, page: RGBA) {
        (Look.palette, Look.page) = (palette, page)
        let renderer = ImageRenderer(content: PinDots(count: 2, length: 4).background(page))
        renderer.scale = 4
        let picture = NSBitmapImageRep(cgImage: try XCTUnwrap(renderer.cgImage))
        func at(_ x: CGFloat) -> RGBA { RGBA(Color(nsColor: picture.colorAt(x: Int(x * 4), y: picture.pixelsHigh / 2)!)) }
        let left = 20 + CGFloat(index) * 28
        return (at(left + 7), at(left + 0.75), at(4))
    }

    private var looks: [(String, ThemePalette, Color)] {
        var out = ThemePreset.allCases.flatMap { [($0.title, $0.palette, $0.palette.canvas), ($0.title + ", black page", $0.palette, Color.black)] }
        // Themes of one's own, with the weakest colors they may have.
        for (name, page, ink, accent) in [("light", 0xFFFFFF, 0x949494, 0xD0D0D0), ("cream", 0xF4EBD9, 0x8A8375, 0xE0A33E), ("dark", 0x202020, 0x707070, 0x454545)] {
            func color(_ v: Int) -> Color { RGBA(r: Double(v >> 16) / 255, g: Double(v >> 8 & 255) / 255, b: Double(v & 255) / 255).color }
            var palette = ThemePreset.harbor.palette
            (palette.canvas, palette.inkMuted, palette.accent) = (color(page), color(ink), color(accent))
            out.append((name, palette, palette.canvas))
        }
        return out
    }

    func testFullAndEmptyStandOutInEveryLook() throws {
        for (name, palette, page) in looks {
            let full = try drawn(palette, page, 0), empty = try drawn(palette, page, 3)
            XCTAssertGreaterThanOrEqual(full.middle.contrast(with: full.page), 2.95, "\(name), full")
            XCTAssertGreaterThanOrEqual(empty.edge.contrast(with: empty.page), 2.95, "\(name), empty")
            XCTAssertLessThan(empty.middle.contrast(with: empty.page), 1.05, "\(name), an empty one is only a ring")
        }
    }

    func testAColorThatIsStrongEnoughStaysAsItIs() {
        for preset in ThemePreset.allCases {
            let p = preset.palette, colors = PinDots.colors(accent: RGBA(p.accent), ring: RGBA(p.inkMuted), page: RGBA(p.canvas))
            XCTAssertEqual(colors.full, RGBA(p.accent), preset.title)
            XCTAssertEqual(colors.ring, RGBA(p.inkMuted), preset.title)
        }
    }
}

// MARK: What the files ask of the rest of Pier

enum Look { nonisolated(unsafe) static var palette = ThemePreset.studio.palette, page = Color.black }
enum ThemeStore { static let activeIsKid = false }
extension Color {
    static var accent: Color { Look.palette.accent }
    static var inkMuted: Color { Look.palette.inkMuted }
    static var canvas: Color { Look.page }
}
extension Animation { static func harbor(_ seconds: Double) -> Animation { .linear(duration: seconds) } }
