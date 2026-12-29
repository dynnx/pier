import SwiftUI
import XCTest
@testable import Harbor

/// The light behind the pages of the Apple TV. With PIER_PICTURES set, the pictures are kept in that folder.
@MainActor
final class GroundPagesTVTests: XCTestCase {
    private var kept: (String, Bool, Bool) = ("", false, false)
    override func setUp() async throws {
        let s = AppSettings.shared
        kept = (s[.themeID], s[.pureBlack], s[.livingColor])
        s[.themeID] = "studio"; s[.pureBlack] = false; s[.livingColor] = false
    }
    override func tearDown() async throws { let s = AppSettings.shared; (s[.themeID], s[.pureBlack], s[.livingColor]) = kept }

    private func draw(_ name: String, _ view: some View, seconds: Double = 1, during: () throws -> Void = {}) async throws -> [[Int]] {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 1920, height: 1080)
        window.rootViewController = UIHostingController(rootView: view.environment(\.theme, HarborTheme.current))
        window.isHidden = false
        defer { window.isHidden = true; window.rootViewController = nil }
        try await Task.sleep(for: .seconds(seconds))
        try during()
        let form = UIGraphicsImageRendererFormat(); form.scale = 1; form.preferredRange = .standard
        let picture = UIGraphicsImageRenderer(size: window.bounds.size, format: form).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        if let folder = ProcessInfo.processInfo.environment["PIER_PICTURES"] { try picture.pngData()?.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png")) }
        let image = try XCTUnwrap(picture.cgImage)
        var bytes = [UInt8](repeating: 0, count: 192 * 108 * 4)
        let context = try XCTUnwrap(CGContext(data: &bytes, width: 192, height: 108, bitsPerComponent: 8, bytesPerRow: 192 * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.draw(image, in: CGRect(x: 0, y: 0, width: 192, height: 108))
        return [(8, 8), (100, 60), (184, 50), (184, 100)].map { x, y in let i = (y * 192 + x) * 4; return [Int(bytes[i]), Int(bytes[i + 1]), Int(bytes[i + 2])] }
    }

    func testTheThemesLightAndATitles() async throws {
        for theme in ["studio", "nord", "stremio"] {
            AppSettings.shared[.themeID] = theme
            let dots = try await draw("ground-\(theme)", RoomBackground())
            XCTAssertNotEqual(dots[0], dots[3], theme)
        }
        AppSettings.shared[.themeID] = "studio"
        let colors = LivingColor.url(colors: ["B03018", "2030B0"])
        let lit = try await draw("title-studio", RoomBackground().modifier(LendsLivingColor(url: colors, isTitle: true)), seconds: 2.5) { XCTAssertNotNil(LivingColor.shared.blend) }
        XCTAssertGreaterThan(lit[0][0], lit[0][2] + 8, "warm on the left"); XCTAssertGreaterThan(lit[2][2], lit[2][0] + 8, "blue on the right")
        try await Task.sleep(for: .seconds(0.6))
        XCTAssertNil(LivingColor.shared.blend, "it goes with the page")
        _ = try await draw("other-off", RoomBackground().modifier(LendsLivingColor(url: colors)), seconds: 1.5) { XCTAssertNil(LivingColor.shared.blend) }
        AppSettings.shared[.pureBlack] = true
        let black = try await draw("ground-black", RoomBackground().modifier(LendsLivingColor(url: colors, isTitle: true)), seconds: 1.5) { XCTAssertNil(LivingColor.shared.blend) }
        XCTAssertEqual(black, Array(repeating: [0, 0, 0], count: 4))
    }

    /// The real page of a film and a show, from the real internet: only for looking at (PIER_LOOK).
    func testRealTitlesForLooking() async throws {
        guard ProcessInfo.processInfo.environment["PIER_LOOK"] != nil else { throw XCTSkip("only when asked") }
        for theme in ["studio", "nord"] {
            AppSettings.shared[.themeID] = theme
            for (name, item) in [("title", MediaItem(id: "tt15239678", type: .movie, title: "Dune: Part Two")), ("series", MediaItem(id: "tt0903747", type: .series, title: "Breaking Bad"))] {
                let page = NavigationStack { TitleDetailView(item: item).background { RoomBackground() } }
                _ = try await draw("tv-\(name)-\(theme)", ZStack { HarborTheme.current.background; page }, seconds: 20)
            }
        }
    }
}
