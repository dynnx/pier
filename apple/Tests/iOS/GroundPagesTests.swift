import SwiftUI
import XCTest
@testable import Harbor

/// The light behind the pages of the iPhone: bars without a seam, a title's page in the light of its picture, and black that stays black.
/// With PIER_PICTURES set, the pictures are kept in that folder.
@MainActor
final class GroundPagesTests: XCTestCase {
    private var before: String!
    private var black = false, living = false

    override func setUp() async throws {
        before = ThemeStore.shared.activeID
        (black, living) = (AppSettings.shared.amoledBlack, AppSettings.shared.livingColor)
        (AppSettings.shared.amoledBlack, AppSettings.shared.livingColor) = (false, false)
        ThemeStore.shared.select(.studio)
    }
    override func tearDown() async throws {
        (AppSettings.shared.amoledBlack, AppSettings.shared.livingColor) = (black, living)
        ThemeStore.shared.use(before)
    }

    /// A made-up picture: warm on the left, blue on the right.
    private static let picture: String = {
        let form = UIGraphicsImageRendererFormat(); form.scale = 1
        return "data:image/png;base64," + UIGraphicsImageRenderer(size: CGSize(width: 480, height: 270), format: form).pngData { context in
            for x in 0..<16 { UIColor(red: 0.75 - 0.04 * CGFloat(x), green: 0.3, blue: 0.15 + 0.045 * CGFloat(x), alpha: 1).setFill(); context.fill(CGRect(x: x * 30, y: 0, width: 30, height: 270)) }
        }.base64EncodedString()
    }()

    private func draw(_ name: String, _ view: some View, seconds: Double = 0.5, during: () async throws -> Void = {}) async throws -> UIImage {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: view)
        window.isHidden = false
        defer { window.isHidden = true; window.rootViewController = nil }
        try await Task.sleep(for: .seconds(seconds))
        try await during()
        let form = UIGraphicsImageRendererFormat(); form.scale = 1; form.preferredRange = .standard
        let picture = UIGraphicsImageRenderer(size: window.bounds.size, format: form).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        if let folder = ProcessInfo.processInfo.environment["PIER_PICTURES"] { try picture.pngData()?.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png")) }
        return picture
    }
    private func dots(_ image: UIImage, _ places: [(Double, Double)]) throws -> [[Int]] {
        let picture = try XCTUnwrap(image.cgImage), (w, h) = (picture.width, picture.height)
        var bytes = [UInt8](repeating: 0, count: w * h * 4)
        let context = try XCTUnwrap(CGContext(data: &bytes, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.draw(picture, in: CGRect(x: 0, y: 0, width: w, height: h))
        return places.map { x, y in let i = (Int(y * Double(h)) * w + Int(x * Double(w))) * 4; return [Int(bytes[i]), Int(bytes[i + 1]), Int(bytes[i + 2])] }
    }

    func testABarHasNoSeam() async throws {
        for theme in [ThemePreset.studio, .nord, .stremio] {
            ThemeStore.shared.select(theme)
            let places = [(0.05, 0.12), (0.5, 0.12), (0.95, 0.12), (0.1, 0.92), (0.9, 0.92)]
            let plain = try dots(try await draw("ground-\(theme.rawValue)", Color.clear.harborBackground()), places)
            let barred = try dots(try await draw("ground-bars-\(theme.rawValue)", VStack { Color.clear.frame(height: 160).harborBarBackground(); Spacer(); Color.clear.frame(height: 120).harborBarBackground() }.harborBackground()), places)
            for (a, b) in zip(plain, barred) { for c in 0..<3 { XCTAssertEqual(a[c], b[c], accuracy: 3, "\(theme.rawValue)") } }
            XCTAssertNotEqual(plain[0], plain[4], "the light falls off to the corner")
        }
    }

    func testBlackStaysBlack() async throws {
        AppSettings.shared.amoledBlack = true
        let picture = try await draw("ground-black", Color.clear.harborBackground().titleLight(URL(string: Self.picture)), seconds: 1.5)
        XCTAssertEqual(try dots(picture, [(0.1, 0.05), (0.5, 0.5), (0.9, 0.9)]), [[0, 0, 0], [0, 0, 0], [0, 0, 0]])
        XCTAssertNil(LivingArt.shared.light)
    }

    func testATitlesPageStandsInItsPicture() async throws {
        let film = MetaItem(id: "tt99012790", type: "movie", name: "The Lighthouse Keeper", poster: Self.picture, background: Self.picture, description: "A made-up film about a lamp that would not go out, and the man who read by it.")
        for theme in [ThemePreset.studio, .nord, .stremio] {
            ThemeStore.shared.select(theme)
            _ = try await draw("title-\(theme.rawValue)", NavigationStack { DetailView(meta: film) }.environment(AppRouter()), seconds: 3) { XCTAssertNotNil(LivingArt.shared.light, theme.rawValue) }
            try await Task.sleep(for: .seconds(0.5))
            XCTAssertNil(LivingArt.shared.light, "it goes with the page")
        }
        // Another page asks for its colours only with the setting on.
        _ = try await draw("other-off", Color.clear.harborBackground().livingArt(URL(string: Self.picture)), seconds: 1.5) { XCTAssertNil(LivingArt.shared.light) }
        AppSettings.shared.livingColor = true
        ThemeStore.shared.select(.studio)
        let lit = try await draw("other-on", Color.clear.harborBackground().livingArt(URL(string: Self.picture)), seconds: 2.5) { XCTAssertNotNil(LivingArt.shared.light) }
        let ends = try dots(lit, [(0.05, 0.4), (0.95, 0.4)])
        XCTAssertGreaterThan(ends[0][0], ends[0][2] + 8, "warm on the left"); XCTAssertGreaterThan(ends[1][2], ends[1][0] + 8, "blue on the right")
    }

    /// The theme is changed while a page is open: the page takes the new colours, and looks as if it was opened in them.
    func testAnOpenPageTakesTheNewTheme() async throws {
        let film = MetaItem(id: "tt99012791", type: "movie", name: "The Night Ferry", description: "Made up.")
        let pages: [(String, AnyView)] = [
            ("detail", AnyView(NavigationStack { DetailView(meta: film) })), ("library", AnyView(NavigationStack { LibraryView() })),
            ("settings", AnyView(SettingsView())), ("live", AnyView(NavigationStack { LiveTVView() })),
            ("radio", AnyView(NavigationStack { RadioView(isCollapsed: .constant(false)).harborBackground() }))]
        let places = [(0.01, 0.3), (0.99, 0.5), (0.01, 0.97), (0.99, 0.97)]
        for (name, page) in pages {
            func open() -> some View { page.environment(AppRouter()).environment(ThemeStore.shared) }
            ThemeStore.shared.select(.studio)
            let old = try dots(try await draw("change-\(name)-before", open(), seconds: 1.2), places)
            let changed = try dots(try await draw("change-\(name)-after", open(), seconds: 1.2) { ThemeStore.shared.select(.nord); try await Task.sleep(for: .seconds(1.2)) }, places)
            let fresh = try dots(try await draw("change-\(name)-fresh", open(), seconds: 1.2), places)
            XCTAssertNotEqual(old, changed, name)
            for (a, b) in zip(changed, fresh) { for c in 0..<3 { XCTAssertEqual(a[c], b[c], accuracy: 4, name) } }
        }
    }
}
