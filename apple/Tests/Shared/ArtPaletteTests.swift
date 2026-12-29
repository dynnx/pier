@testable import Harbor
import XCTest

final class ArtPaletteTests: XCTestCase {
    /// The quietest grey of the Studio look on anything the page can turn.
    func testTextStaysReadable() throws {
        let grey = ArtPalette.luminance(.init(0x90, 0x94, 0xA0) / 255)
        for c in [ArtPalette.RGB(1, 1, 1), .init(1, 0, 0), .init(1, 1, 0), .init(0, 1, 1), .init(0.2, 0.1, 0.4), .init(0.02, 0.02, 0.02), .init(0, 0, 1)] {
            let tone = try XCTUnwrap(ArtPalette.tone(c))
            let light = ArtPalette.luminance(tone)
            XCTAssertLessThanOrEqual(light, ArtPalette.maxLuminance + 0.0001)
            XCTAssertGreaterThanOrEqual((grey + 0.05) / (light + 0.05), 4.5)
        }
        XCTAssertNil(ArtPalette.tone(.init(0, 0, 0)))
    }

    func testTheHueStays() throws {
        let tone = try XCTUnwrap(ArtPalette.tone(.init(0.9, 0.2, 0.1)))
        XCTAssertGreaterThan(tone.x, tone.y)
        XCTAssertGreaterThan(tone.x, tone.z)
    }

    func testStrongColorsComeBeforeGrey() {
        let blue = ArtPalette.RGB(0.1, 0.2, 0.9), red = ArtPalette.RGB(0.9, 0.1, 0.1), white = ArtPalette.RGB(1, 1, 1)
        let found = ArtPalette.colors(Array(repeating: white, count: 100) + Array(repeating: blue, count: 60) + Array(repeating: red, count: 30))
        XCTAssertEqual(found.count, 3)
        XCTAssertGreaterThan(found[0].z, found[0].x)
        XCTAssertGreaterThan(found[1].x, found[1].z)
        XCTAssertEqual(ArtPalette.colors(Array(repeating: white, count: 9)).count, 1)
        XCTAssertEqual(ArtPalette.colors([]).count, 0)
    }
}
