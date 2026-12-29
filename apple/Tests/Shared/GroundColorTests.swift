import XCTest
@testable import Harbor

/// The light behind the pages is the computers', number for number.
final class GroundColorTests: XCTestCase {
    private let shape = 16.0 / 9
    private func tones(_ hex: UInt32, _ theme: String = "", limit: Double? = nil) -> GroundColor.Tones {
        GroundColor.tones(GroundColor.lab(GroundColor.RGB(hex: hex)), .of(theme), limit: limit)
    }
    private func picture(_ dot: (Int, Int) -> [UInt8]) -> [UInt8] { (0..<48 * 27).flatMap { dot($0 % 48, $0 / 48) + [255] } }
    private func lab(_ px: [UInt8], _ x: Double, _ y: Double) -> GroundColor.Lab {
        let i = (Int(y * 180) * 320 + Int(x * 320)) * 4
        return GroundColor.lab(GroundColor.RGB(Double(px[i]) / 255, Double(px[i + 1]) / 255, Double(px[i + 2]) / 255))
    }

    /// What `ground-color.ts` gives for the same themes and the same picture.
    func testTheComputersNumbers() {
        let two = picture { x, y in [x < 24 ? 190 : 40, UInt8(70 + y * 3), x < 24 ? 40 : 190] }
        for (hex, theme, light, pixels) in [
            (0x16171A, "studio", [[46, 44, 42], [24, 24, 26], [10, 9, 10], [30, 29, 30]], [[55, 27, 16], [37, 31, 40], [10, 21, 44], [5, 32, 48]]),
            (0x2E3440, "nord", [[68, 75, 89], [45, 51, 64], [17, 23, 35], [51, 57, 70]], [[91, 53, 40], [65, 60, 72], [29, 47, 83], [21, 57, 81]]),
            (0xF6F3EE, "", [[253, 250, 246], [244, 241, 235], [225, 220, 212], [246, 243, 238]], [[255, 228, 218], [239, 234, 240], [211, 225, 250], [217, 236, 246]]),
        ] as [(UInt32, String, [[Int]], [[Int]])] {
            let t = tones(hex, theme)
            for ((x, y), wanted) in zip([(0.1, 0.05), (0.55, 0.6), (0.98, 0.98), (0.95, 0.34)], light) {
                let c = GroundColor.rgb(GroundColor.themeLight(t, x: x, y: y, shape: shape))
                XCTAssertEqual([c.r, c.g, c.b].map { Int(($0 * 255).rounded()) }, wanted, "\(theme) \(x)")
            }
            let px = GroundColor.paint(t, picture: two, width: 320, height: 180, shape: shape)
            for ((x, y), wanted) in zip([(20, 20), (160, 90), (300, 40), (310, 170)], pixels) {
                let i = (y * 320 + x) * 4
                for c in 0..<3 { XCTAssertEqual(Int(px[i + c]), wanted[c], accuracy: 1, "\(theme) \(x)") }
                XCTAssertEqual(px[i + 3], 255)
            }
        }
    }

    func testAPictureWithoutColourLendsNone() {
        let px = GroundColor.paint(tones(0x16171A, "studio"), picture: picture { x, _ in [UInt8(x * 5), UInt8(x * 5), UInt8(x * 5)] }, width: 320, height: 180, shape: shape)
        XCTAssertLessThan(lab(px, 0.5, 0.5).chroma, 0.012)
    }

    func testQuietTextStaysReadableOnTheBrightestPicture() {
        for (canvas, muted, subtle) in [(0x2E3440, 0xB0B8C4, 0x8B95A4), (0xF6F3EE, 0x5B5750, 0x837E75)] as [(UInt32, UInt32, UInt32)] {
            let limit = GroundColor.limit(canvas: .init(hex: canvas), muted: .init(hex: muted), subtle: .init(hex: subtle)), t = tones(canvas, limit: limit)
            let px = GroundColor.paint(t, picture: picture { x, _ in x < 24 ? [255, 255, 255] : [0, 0, 0] }, width: 320, height: 180, shape: shape)
            for (x, y) in [(0.02, 0.02), (0.3, 0.4), (0.98, 0.05), (0.98, 0.98)] {
                let l = lab(px, x, y).l
                XCTAssertTrue(t.isLight ? l >= limit - 0.01 : l <= limit + 0.01, "\(canvas) \(x) \(l) \(limit)")
            }
        }
    }

    func testAQuietInkMovesOnlyAsFarAsItMust() {
        let ink = GroundColor.RGB(hex: 0xF5F6F8), fine = GroundColor.RGB(hex: 0xD0D0D0), faint = GroundColor.RGB(hex: 0x555555), ground = GroundColor.RGB(hex: 0x2E2C2A)
        XCTAssertEqual(GroundColor.readable(fine, ink: ink, on: [ground], floor: 4.5), fine)
        let moved = GroundColor.readable(faint, ink: ink, on: [ground], floor: 3)
        XCTAssertGreaterThanOrEqual(moved.contrast(ground), 3)
        XCTAssertLessThan(moved.contrast(ground), 3.6)
    }

    func testBlackGetsALightAndWhiteStaysLight() {
        XCTAssertGreaterThan(tones(0).hi.l, 0.2)
        XCTAssertEqual(tones(0).lo.l, 0, accuracy: 0.001)
        XCTAssertGreaterThan(tones(0xFFFFFF).lo.l, 0.9)
    }

    /// The same places on an upright phone: light at the top left, deep at the bottom right.
    func testAnUprightScreen() {
        let t = tones(0x2E3440, "nord")
        XCTAssertGreaterThan(GroundColor.themeLight(t, x: 0.1, y: 0.02, shape: 0.46).l, t.mid.l + 0.08)
        XCTAssertLessThan(GroundColor.themeLight(t, x: 0.98, y: 0.98, shape: 0.46).l, t.mid.l - 0.05)
        XCTAssertEqual(GroundColor.paint(t, width: 90, height: 180, shape: 0.5).count, 90 * 180 * 4)
    }
}
