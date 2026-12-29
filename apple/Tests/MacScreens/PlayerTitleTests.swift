import AppKit
import SwiftUI
import Vision
import XCTest

/// The title at the top of the player can be read at the largest text sizes, and isn't squeezed beside the buttons (BUG 791).
@MainActor
final class PlayerTitleTests: XCTestCase {
    fileprivate let long = "The Lord of the Rings: The Fellowship of the Ring"
    fileprivate func top(_ classic: Bool, _ vm: PlayerViewModel, upright: Bool) -> AnyView {
        let height: UserInterfaceSizeClass = upright ? .regular : .compact
        return classic ? AnyView(ClassicTop(vm: vm, height: height).environment(\.testHeight, height)) : AnyView(StudioTop(vm: vm, height: height).environment(\.testHeight, height))
    }
    fileprivate func height(_ view: AnyView, _ size: DynamicTypeSize, width: CGFloat) -> CGFloat {
        TextScale.now = size.isAccessibilitySize ? 2.2 : 1
        return NSHostingController(rootView: view.dynamicTypeSize(size)).sizeThatFits(in: CGSize(width: width, height: 10_000)).height
    }

    func testTheLargestTextTakesTheLinesItNeeds() {
        for classic in [false, true] {
            let short = height(top(classic, .init(title: "Up"), upright: true), .accessibility5, width: 358)
            let whole = height(top(classic, .init(title: long), upright: true), .accessibility5, width: 358)
            XCTAssertGreaterThan(whole, short + 30, "classic \(classic): more than one line")
            XCTAssertLessThan(whole, 280, "and the picture below stays free")
            let side = height(top(classic, .init(title: long, subtitle: "S02E03", isLive: true), upright: false), .accessibility5, width: 760)
            XCTAssertLessThan(side, 170, "sideways it leaves room for the buttons in the middle and below")
        }
    }

    func testAtTheUsualSizesNothingChanged() {
        for classic in [false, true] {
            for size in [DynamicTypeSize.xSmall, .large, .xxxLarge] {
                XCTAssertEqual(height(top(classic, .init(title: long), upright: true), size, width: 358), 44, "one line beside the buttons")
            }
        }
    }

    private func errorPage(_ classic: Bool, _ message: String? = nil, low: Bool = false) -> AnyView {
        Studio.on = !classic
        KidsGate.isActive = message == nil
        let vm = PlayerViewModel(title: "The General", sources: message == nil ? [] : [1])
        return AnyView(PlayerErrorView(vm: vm, message: message ?? "", close: {}).environment(\.testHeight, low ? .compact : .regular))
    }

    /// "This can't be played right now" ended in "..." at the largest text.
    func testTheErrorPageShowsItsWholeTitle() {
        for classic in [false, true] {
            TextScale.now = 2.2
            let page = errorPage(classic).dynamicTypeSize(.accessibility5)
            func needs(_ width: CGFloat) -> CGFloat { NSHostingController(rootView: page.frame(width: width).fixedSize(horizontal: false, vertical: true)).sizeThatFits(in: CGSize(width: width, height: 10_000)).height }
            // Only the title is wider than 320 points here, so the rest is as high as on a wide page.
            XCTAssertGreaterThan(needs(376), needs(1200) + 30, "classic \(classic): the title takes a second line")
        }
    }

    /// BUG 847: on a phone held sideways every button is on the screen as the page opens, also at the largest text.
    func testTheErrorPageShowsItsButtons() throws {
        for classic in [false, true] {
            for size in [CGSize(width: 568, height: 299), .init(width: 568, height: 320), .init(width: 667, height: 354), .init(width: 320, height: 548), .init(width: 750, height: 381)] {
                for type in [DynamicTypeSize.large, .accessibility1, .accessibility3, .accessibility5] {
                    for (message, wanted) in [("The source stopped answering. Try again or pick another one.", ["Try another source", "Close"]), (nil, ["Close"])] as [(String?, [String])] {
                        TextScale.now = type.isAccessibilitySize ? 2.2 : 1
                        let view = NSHostingView(rootView: errorPage(classic, message, low: size.height < 400).dynamicTypeSize(type).frame(width: size.width, height: size.height))
                        view.frame = CGRect(origin: .zero, size: size)
                        view.layoutSubtreeIfNeeded()
                        let picture = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds)), request = VNRecognizeTextRequest()
                        view.cacheDisplay(in: view.bounds, to: picture)
                        request.recognitionLanguages = ["en-US"]
                        try VNImageRequestHandler(cgImage: XCTUnwrap(picture.cgImage)).perform([request])
                        let found = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ")
                        for words in wanted { XCTAssertTrue(found.contains(words), "classic \(classic), \(size), \(type), \(words): \(found)") }
                    }
                }
            }
        }
    }

    /// PICTURES=folder run.sh PlayerTitleTests draws the error page as a small and a usual phone show it.
    func testDrawTheErrorPage() throws {
        guard let folder = ProcessInfo.processInfo.environment["PICTURES"] else { throw XCTSkip("only when asked") }
        let sizes: [(String, CGSize)] = [("small-upright", .init(width: 320, height: 568)), ("small-sideways", .init(width: 568, height: 320)),
                                         ("upright", .init(width: 402, height: 874)), ("sideways", .init(width: 750, height: 381))]
        for classic in [false, true] {
            for (name, size) in sizes {
                for (who, message) in [("child", nil), ("grownup", "The source stopped answering. Try again or pick another one.")] as [(String, String?)] {
                    for (text, type) in [("largest", DynamicTypeSize.accessibility5), ("usual", .large)] {
                        TextScale.now = type.isAccessibilitySize ? 2.2 : 1
                        let view = NSHostingView(rootView: errorPage(classic, message, low: size.height < 400).dynamicTypeSize(type).frame(width: size.width, height: size.height))
                        view.frame = CGRect(origin: .zero, size: size)
                        view.layoutSubtreeIfNeeded()
                        let picture = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
                        view.cacheDisplay(in: view.bounds, to: picture)
                        try XCTUnwrap(picture.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: folder).appending(path: "error-\(classic ? "classic" : "studio")-\(name)-\(who)-\(text).png"))
                    }
                }
            }
        }
    }

    /// PICTURES=folder run.sh PlayerTitleTests draws the top of the player.
    func testDrawPictures() throws {
        guard let folder = ProcessInfo.processInfo.environment["PICTURES"] else { throw XCTSkip("only when asked") }
        for classic in [false, true] {
            for (name, width, upright, size) in [("upright", 390.0, true, DynamicTypeSize.accessibility5), ("sideways", 760, false, .accessibility5), ("usual", 390, true, .large)] {
                TextScale.now = size.isAccessibilitySize ? 2.2 : 1
                let vm = PlayerViewModel(title: long, subtitle: "S02E03", isHDR: true)
                let page = top(classic, vm, upright: upright).padding(16).frame(width: width).background(Color(white: 0.2)).dynamicTypeSize(size)
                let renderer = ImageRenderer(content: page)
                renderer.scale = 2
                let data = NSBitmapImageRep(cgImage: try XCTUnwrap(renderer.cgImage)).representation(using: .png, properties: [:])
                try XCTUnwrap(data).write(to: URL(fileURLWithPath: folder).appending(path: "\(classic ? "classic" : "studio")-\(name).png"))
            }
        }
    }
}

// MARK: Statistics

extension PlayerTitleTests {
    private static let rows: [PlayerStat] = [("Video", "H264"), ("Resolution", "1280×720 · yuv420p"), ("Color", "bt.709 / bt.1886"), ("Frame rate", "24.000 (24.0 shown)"), ("Video bitrate", "12.4 Mbps"),
        ("Audio", "EAC3 · 6 ch · 640 kbps"), ("Decoder", "software"), ("Dropped frames", "0 output · 0 decoder"), ("Cache", "238.1 s"), ("Container", "mov,mp4,m4a,3gp,3g2,mj2"), ("Renderer", "gpu-next")].map { PlayerStat(label: $0.0, value: $0.1) }
    /// The room inside the safe area.
    private static let screens: [CGSize] = [.init(width: 320, height: 610), .init(width: 375, height: 647), .init(width: 402, height: 778), .init(width: 440, height: 860),
                                            .init(width: 585, height: 299), .init(width: 667, height: 375), .init(width: 750, height: 381), .init(width: 832, height: 419)]

    /// The player with the real title, and blocks as high as the real seek bar and buttons.
    private func player(_ classic: Bool, _ title: String, _ size: CGSize, _ type: DynamicTypeSize, panel: Bool) throws -> NSBitmapImageRep {
        Studio.on = !classic
        let upright = size.height > size.width, vm = PlayerViewModel(title: title, subtitle: "Season 2, episode 14", stats: Self.rows)
        let top = top(classic, vm, upright: upright), topEnd = height(top, type, width: size.width - 32) + 10
        let bottom: CGFloat = classic ? 108 : upright ? 184 : 96, transport: CGSize? = classic ? CGSize(width: 272, height: 76) : nil
        let page = ZStack {
            Color(white: 0.3)
            VStack(spacing: 0) { top; Spacer(minLength: 0); Color.blue.frame(height: bottom) }.padding(.horizontal, 16).padding(.top, 10).padding(.bottom, classic ? 8 : 6)
            if let transport { Color.green.frame(width: transport.width, height: transport.height) }
            if panel { statistics(vm, top: topEnd, bottom: bottom + (classic ? 8 : 6), transport: transport) }
        }
        let view = NSHostingView(rootView: page.dynamicTypeSize(type).frame(width: size.width, height: size.height).clipped())
        view.frame = CGRect(origin: .zero, size: size)
        view.layoutSubtreeIfNeeded()
        let picture = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: picture)
        return picture
    }

    /// The panel pushed Back, the title and Lock off the top, and lay over the seek bar and the buttons.
    func testTheStatisticsLeaveThePlayerAlone() throws {
        for classic in [false, true] {
            for size in Self.screens {
                for title in ["Up", long] {
                    for type in [DynamicTypeSize.large, .accessibility1, .accessibility5] {
                        let without = try player(classic, title, size, type, panel: false), with = try player(classic, title, size, type, panel: true)
                        let scale = CGFloat(without.pixelsWide) / size.width
                        var changed = CGRect.null
                        for y in stride(from: 0, to: without.pixelsHigh, by: 2) {
                            for x in stride(from: 0, to: without.pixelsWide, by: 4) where without.colorAt(x: x, y: y) != with.colorAt(x: x, y: y) {
                                changed = changed.union(CGRect(x: CGFloat(x) / scale, y: CGFloat(y) / scale, width: 1, height: 1))
                            }
                        }
                        let name = "classic \(classic), \(Int(size.width))x\(Int(size.height)), \(title.prefix(3)), \(type)", upright = size.height > size.width
                        let vm = PlayerViewModel(title: title, subtitle: "Season 2, episode 14"), topEnd = height(top(classic, vm, upright: upright), type, width: size.width - 32) + 10
                        XCTAssertGreaterThanOrEqual(changed.minY, topEnd, "\(name): the title, Back and Lock stay as they were")
                        XCTAssertLessThanOrEqual(changed.maxY, size.height - (classic ? 116 : upright ? 190 : 102), "\(name): the seek bar is free")
                        XCTAssertGreaterThan(changed.height, 34, "\(name): the panel shows")
                        XCTAssertGreaterThan(changed.width, 90, "\(name): the panel shows")
                        if classic {
                            XCTAssertFalse(changed.intersects(CGRect(x: (size.width - 272) / 2, y: (size.height - 76) / 2, width: 272, height: 76)), "\(name): play and the skips are free")
                        }
                    }
                }
            }
        }
    }

    /// PICTURES=folder run.sh PlayerTitleTests draws the player with the statistics.
    func testDrawTheStatistics() throws {
        guard let folder = ProcessInfo.processInfo.environment["PICTURES"] else { throw XCTSkip("only when asked") }
        for classic in [false, true] {
            for size in Self.screens {
                for (text, type) in [("usual", DynamicTypeSize.large), ("largest", .accessibility5)] {
                    let picture = try player(classic, long, size, type, panel: true)
                    try XCTUnwrap(picture.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: folder).appending(path: "stats-\(classic ? "classic" : "studio")-\(Int(size.width))x\(Int(size.height))-\(text).png"))
                }
            }
        }
    }
}

// MARK: What the files ask of the rest of Pier

enum TextScale { nonisolated(unsafe) static var now: CGFloat = 1 }
extension Font {
    static func studio(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size * TextScale.now, weight: weight) }
    static func display(_ size: CGFloat, weight: Font.Weight) -> Font { .system(size: size * min(TextScale.now, 1.5), weight: weight, design: .serif) }
}
enum Studio { static func points(_ size: CGFloat) -> CGFloat { size * TextScale.now }; static let metaSize: CGFloat = 13; nonisolated(unsafe) static var on = false }
enum KidsGate { nonisolated(unsafe) static var isActive = false }
enum NothingStarts { static let title = "This can't be played right now", message = "Ask a grown-up." }
struct WrappingLabel: View { let text: String; init(_ text: String) { self.text = text }; var body: some View { Text(text).fixedSize(horizontal: false, vertical: true).padding(.vertical, 6) } }
struct TestPill: ButtonStyle {
    enum Kind { case primary, secondary }
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.studio(15, .semibold)).foregroundStyle(.white).fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 20).frame(minHeight: 44).background(Color(white: 0.25), in: Capsule())
    }
}
func PrimaryPillStyle() -> TestPill { TestPill() }
func GlassPillStyle() -> TestPill { TestPill() }
extension ButtonStyle where Self == TestPill { static func studio(_ kind: TestPill.Kind = .secondary) -> TestPill { TestPill() } }
extension Color { static let ink = Color.white, inkMuted = Color(white: 0.7), harborGold = Color.orange, accent = Color.orange }
struct PlayerViewModel {
    enum Phase { case playing }
    enum Panel { case sources, channels }
    func retry() {}
    func open(_ panel: Panel) {}
    var title: String, subtitle: String? = nil, isLive = false, isHDR = false, phase = Phase.playing, sources: [Int] = [], channels: [Int] = [], stats: [PlayerStat] = []
    func toggleControls() {}
    func studioLine() -> (lead: String?, rest: String?) { subtitle == nil ? (nil, nil) : ("Episode 3", "The Shadow of the Past and What Came After") }
}
struct PlayerStat: Identifiable, Hashable { var id: String { label }; var label: String, value: String }
enum Radius { static let md: CGFloat = 12 }
struct Button44: View { var body: some View { Circle().fill(.gray).frame(width: 44, height: 44) } }
struct PlayerGlyphButton: View { let symbol: String, label: String, iconSize: CGFloat, action: () -> Void; var body: some View { Button44() } }
struct LiveBadge: View { var body: some View { Text("Live").font(.system(size: 11)) } }
struct TagBadge: View { let text: String; var body: some View { Text(text).font(.system(size: 11)) } }
extension EnvironmentValues { @Entry var testHeight: UserInterfaceSizeClass? = nil }
