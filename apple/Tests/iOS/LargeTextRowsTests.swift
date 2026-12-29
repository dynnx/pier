import SwiftUI
import XCTest
@testable import Harbor

/// Rows of cards with the phone's largest text. A lazy row is only as tall as its first card, so each row here has a short card
/// first and a long one after it: the long one must show the same words as when it is alone, and none of it below its own row.
/// The phone's own text size counts: `xcrun simctl ui <id> content_size accessibility-extra-extra-extra-large`.
/// With HARBOR_SHOTS=<folder> the heights and pictures are kept there.
@MainActor final class LargeTextRowsTests: XCTestCase {
    private var theme: ThemePreset!
    private var isLarge: Bool { UIApplication.shared.preferredContentSizeCategory.isAccessibilityCategory }
    private var folder: URL? { ProcessInfo.processInfo.environment["HARBOR_SHOTS"].map { URL(fileURLWithPath: $0) } }

    override func setUp() async throws {
        theme = ThemeStore.shared.preset
        ThemeStore.shared.select(.studio)
        try XCTSkipUnless(Studio.on)
    }

    override func tearDown() async throws { ThemeStore.shared.select(theme) }

    // MARK: Rows

    private static let long = "The Extraordinary Voyage of the Lighthouse Keepers"
    private static let line = "S02E03  The Storm Over the Harbour"

    private func film(_ name: String) -> MetaItem { MetaItem(id: "large:\(name.count)", type: "movie", name: name, releaseInfo: "2024") }

    private func clip(_ words: String, _ n: Int) -> SportsClip {
        SportsClip(id: "clip\(n)", headline: words, seconds: 90, image: "", url: URL(string: "http://127.0.0.1:9/clip")!, league: "nfl")
    }

    private func entry(_ name: String, episode: Bool) -> LibraryEntry {
        var e = LibraryEntry(id: "large:\(name.count)", type: episode ? "series" : "movie", name: name)
        e.progress = WatchProgress(videoId: "v", position: 600, duration: 2400, season: episode ? 2 : nil, episode: episode ? 3 : nil, updatedAt: Date(timeIntervalSince1970: 1_700_000_000))
        return e
    }

    private struct Row { let name: String, both: AnyView, alone: AnyView }

    private var rows: [Row] {
        let short = film("Up"), long = film(Self.long)
        let clips = [clip("Goal", 1), clip("Every touchdown from a wild Sunday night", 2)]
        let two = SportsGame(id: "g1", league: "nfl", state: .pre, detail: "7:30 PM", home: SportsSide(name: "Bears", abbr: "CHI"), away: SportsSide(name: "Jets", abbr: "NYJ"))
        let race = SportsGame(id: "g2", league: "f1", state: .pre, detail: "7:30 PM", home: SportsSide(), away: SportsSide(), field: [SportsSide(name: "Lando Norris")],
                              context: SportsEventContext(name: "Grand Prix of the Americas"))
        let trailers = [MetaTrailer(ytId: "a", title: "Teaser"), MetaTrailer(ytId: "b", title: "Behind the scenes with the whole crew")]
        func row(_ name: String, _ build: (Bool) -> some View) -> Row { Row(name: name, both: AnyView(build(false)), alone: AnyView(build(true))) }
        return [
            row("posters") { PosterRail(title: "Films", metas: $0 ? [long] : [short, long]) },
            row("continue") { ContinueWatchingRail(items: $0 ? [.library(entry(Self.long, episode: true))] : [.library(entry("Up", episode: false)), .library(entry(Self.long, episode: true))]) },
            row("trailers") { DetailVideosRow(videos: $0 ? [trailers[1]] : trailers, play: { _ in }) },
            row("home posters") { HomePosterStrip(metas: $0 ? [long] : [short, long]) },
            row("episodes") { alone in
                HomeStrip {
                    if !alone { HomeEpisodeCard(meta: short, title: "Up", line: nil) }
                    HomeEpisodeCard(meta: long, title: "The Storm Over the Old Harbour", line: Self.line)
                }
            },
            row("days") { alone in
                HomeStrip {
                    if !alone { HomeDayCard(meta: short, day: "Today", line: nil) }
                    HomeDayCard(meta: long, day: "Wednesday", line: "Season 2, episode 3")
                }
            },
            row("clips") { SportsClipRail(title: "Highlights", clips: $0 ? [clips[1]] : clips) },
            row("games") { alone in
                HomeStrip {
                    if !alone { SportsMatchCard(game: two) }
                    SportsMatchCard(game: race)
                }
            },
        ]
    }

    // MARK: Drawing

    private final class Seen { var frame = CGRect.zero }

    /// Draws a view on black at the top of a window and waits until it stands still. `fills`: a whole page, which may keep moving.
    private func draw(_ view: some View, width: CGFloat, height: CGFloat = 700, fills: Bool = false) async throws -> (frame: CGRect, picture: UIImage) {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let seen = Seen()
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: width, height: height)
        window.overrideUserInterfaceStyle = .dark
        let page = NavigationStack {
            VStack(alignment: .leading, spacing: 0) {
                // As high as it wants to be, like in a page that scrolls: a sideways row would take all of the window otherwise.
                view.fixedSize(horizontal: false, vertical: !fills).onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { seen.frame = $0 }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Color.black)
            .toolbar(.hidden, for: .navigationBar)
        }
        window.rootViewController = UIHostingController(rootView: page)
        window.isHidden = false
        defer { window.isHidden = true; window.rootViewController = nil }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        var last: Data?
        for _ in 0 ..< 40 {
            try await Task.sleep(nanoseconds: 700_000_000)
            let picture = UIGraphicsImageRenderer(size: window.bounds.size, format: format).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
            let data = picture.pngData()
            if seen.frame.height > 0, data == last || (fills && last != nil) { return (seen.frame, picture) }
            last = data
        }
        throw XCTSkip("the picture never stood still")
    }

    /// How far down anything is drawn, in points.
    private func bottom(_ picture: UIImage) throws -> CGFloat {
        let image = try XCTUnwrap(picture.cgImage), w = image.width, h = image.height
        var bytes = [UInt8](repeating: 0, count: w * h * 4)
        let context = try XCTUnwrap(CGContext(data: &bytes, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        for y in stride(from: h - 1, through: 0, by: -1) {
            for x in 0 ..< w where bytes[(y * w + x) * 4 + 1] > 40 { return CGFloat(y + 1) / picture.scale }
        }
        return 0
    }

    private func keep(_ name: String, _ picture: UIImage) throws {
        try folder.map { try picture.pngData()?.write(to: $0.appendingPathComponent(name.replacingOccurrences(of: " ", with: "-") + ".png")) }
    }

    // MARK: Tests

    /// Runs at every text size: nothing hangs below its row, and a card after a short one shows as much as it does alone.
    func testALongCardAfterAShortOne() async throws {
        var said: [String] = []
        for row in rows {
            let both = try await draw(row.both, width: 760), alone = try await draw(row.alone, width: 760)
            let end = try bottom(both.picture), full = try bottom(alone.picture)
            said.append("\(row.name): row \(both.frame.height) ends \(both.frame.maxY), drawn to \(end), alone \(full)")
            try keep("row-\(row.name)", both.picture)
            XCTAssertGreaterThan(full, 60, "\(row.name) is drawn")
            XCTAssertLessThan(both.frame.height, 600, "\(row.name) has its own height")
            XCTAssertLessThanOrEqual(end, both.frame.maxY + 0.5, "\(row.name) hangs below its row")
            if isLarge || ["episodes", "clips"].contains(row.name) { XCTAssertGreaterThanOrEqual(end, full - 0.5, "\(row.name): words are cut off after a short first card") }
        }
        let text = said.joined(separator: "\n") + "\n"
        print(text)
        try folder.map { try text.write(to: $0.appendingPathComponent("rows.txt"), atomically: true, encoding: .utf8) }
    }

    func testAButtonGrowsAroundItsWords() async throws {
        let filled = try await draw(StudioSplitButton(title: "Continue reading chapter 128", fill: true) {} menu: { Button("More") {} }.frame(width: 300), width: 402)
        let own = try await draw(StudioSplitButton(title: "Continue reading chapter 128") {} menu: { Button("More") {} }.frame(maxWidth: 300, alignment: .leading), width: 402)
        try keep("button-filled", filled.picture)
        try keep("button-own", own.picture)
        guard isLarge else { XCTAssertEqual(filled.frame.height, 44); XCTAssertEqual(own.frame.height, 44); return }
        XCTAssertGreaterThan(filled.frame.height, 70, "room for two lines")
        XCTAssertGreaterThan(own.frame.height, 70, "room for two lines")
    }

    /// In Home's banner the buttons beside it leave little room: "Play" stays one whole line there.
    func testAOneWordButtonIsNeverSqueezed() async throws {
        let free = try await draw(StudioSplitButton(title: "Play", height: 36) {} menu: { Button("More") {} }, width: 402)
        let tight = try await draw(StudioSplitButton(title: "Play", height: 36) {} menu: { Button("More") {} }.frame(width: 80, alignment: .leading), width: 402)
        try keep("button-play", tight.picture)
        XCTAssertEqual(tight.frame.height, free.frame.height, accuracy: 0.5)
        XCTAssertLessThan(tight.frame.height, 60, "one line")
    }

    /// The rows under each other as on a phone, to look at.
    func testPictures() async throws {
        try XCTSkipUnless(folder != nil)
        let all = rows
        for (name, part) in [("page-1", all[0 ..< 3]), ("page-2", all[3 ..< 6]), ("page-3", all[6 ..< 8])] {
            let page = VStack(alignment: .leading, spacing: 28) { ForEach(Array(part.enumerated()), id: \.offset) { $0.element.both } }
            try keep(name, try await draw(page, width: 402, height: 1500).picture)
        }
    }

    /// Setup's chapters on a usual and on a short phone: the white button that goes on is whole and on the screen without scrolling.
    func testSetupsButtonIsOnTheScreen() async throws {
        defer { UserDefaults.standard.removeObject(forKey: "debugSetupStep") }
        for (w, h) in [(402.0, 812.0), (375, 667)] {
            for step in 1 ... 4 {
                UserDefaults.standard.set(step, forKey: "debugSetupStep")
                let picture = try await draw(PierSetupView {}, width: w, height: h, fills: true).picture
                try keep("setup-\(Int(w))-\(step)", picture)
                XCTAssertGreaterThanOrEqual(try whiteButton(picture, below: h - 240), 44, "chapter \(step) at \(w)x\(h)")
            }
        }
    }

    /// The headline is above the button, before anybody scrolls.
    func testSetupsHeadlineIsOnTheScreen() async throws {
        try XCTSkipUnless(isLarge)
        defer { UserDefaults.standard.removeObject(forKey: "debugSetupStep") }
        for (w, h) in [(402.0, 812.0), (375, 667)] {
            for step in 1 ... 4 {
                UserDefaults.standard.set(step, forKey: "debugSetupStep")
                let picture = try await draw(PierSetupView {}, width: w, height: h, fills: true).picture
                // One white line at 42 points has capitals of about 26; the second line is grey.
                // The headline is the only thing this white in the upper half: the picture used to be there.
                XCTAssertGreaterThan(try whiteRows(picture, from: 110, to: h * 0.5), 20, "chapter \(step) at \(w)x\(h)")
            }
        }
    }

    /// How many points of height hold the headline's white at the left edge of the page.
    private func whiteRows(_ picture: UIImage, from top: CGFloat, to end: CGFloat) throws -> CGFloat {
        let image = try XCTUnwrap(picture.cgImage), w = image.width, h = image.height
        var bytes = [UInt8](repeating: 0, count: w * h * 4)
        let context = try XCTUnwrap(CGContext(data: &bytes, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        let rows = (Int(top * picture.scale) ..< Int(end * picture.scale)).filter { y in
            (Int(24 * picture.scale) ..< Int(60 * picture.scale)).contains { bytes[(y * w + $0) * 4 + 1] > 225 }
        }
        return CGFloat(rows.count) / picture.scale
    }

    /// How tall the white is at the left end of the button, before its words, in the lower part.
    private func whiteButton(_ picture: UIImage, below: CGFloat) throws -> CGFloat {
        let image = try XCTUnwrap(picture.cgImage), w = image.width, h = image.height
        var bytes = [UInt8](repeating: 0, count: w * h * 4)
        let context = try XCTUnwrap(CGContext(data: &bytes, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        let x = Int(44 * picture.scale)
        var run = 0, best = 0
        for y in Int(below * picture.scale) ..< h {
            run = bytes[(y * w + x) * 4 + 1] > 220 ? run + 1 : 0
            best = max(best, run)
        }
        return CGFloat(best) / picture.scale
    }

    /// The day's biggest game, to look at.
    func testPictureOfTheScore() async throws {
        try XCTSkipUnless(folder != nil)
        let game = SportsGame(id: "g3", league: "nfl", state: .post, detail: "Final/OT", home: SportsSide(name: "Kansas City Chiefs", abbr: "KC", score: "101"), away: SportsSide(name: "Tampa Bay Buccaneers", abbr: "TB", score: "98"))
        try keep("score", try await draw(SportsHeroCard(game: game, reason: "Your team today"), width: 402).picture)
    }
}

/// The clock on a title's page can be read over every picture, in every theme (BUG 721).
final class ClockVeilTests: XCTestCase {
    private let shades = stride(from: 0.0, through: 1, by: 0.05).map { RGBA(r: $0, g: $0, b: $0) }

    func testTheClockReadsOverEveryPicture() {
        // Pages: the light and dark ones, pure black, a cream one, and two in between that no clock reads well on.
        let pages = [("#f7f7f5", RGBA.black), ("#f4ead5", .black), ("#a0a0a0", .black), ("#16171a", .white), ("#000000", .white), ("#8c8c8c", .white)]
        for (hex, clock) in pages {
            let veil = RGBA(hex: hex)!.veil(behind: clock)
            for picture in shades + [RGBA(r: 1, g: 0, b: 0), RGBA(r: 0, g: 1, b: 0), RGBA(r: 0, g: 0, b: 1), RGBA(r: 1, g: 1, b: 0)] {
                XCTAssertGreaterThanOrEqual(veil.over(picture).contrast(with: clock), 4.5, "\(hex) over \(picture.hex)")
            }
        }
    }

    func testTheVeilKeepsThePagesColorAndIsNotStrongerThanNeeded() {
        let day = RGBA(hex: "#f7f7f5")!, night = RGBA(hex: "#16171a")!
        XCTAssertEqual(day.veil(behind: .black).solid, day)
        XCTAssertEqual(night.veil(behind: .white).solid, night)
        XCTAssertLessThan(day.veil(behind: .black).a, 0.65)
        XCTAssertLessThan(night.veil(behind: .white).a, 0.7)
    }
}
