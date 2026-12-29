import AppKit
import SwiftUI
import Vision
import XCTest

/// BUG 877: the page a child sees when the time is up says its whole sentence and keeps its buttons, however large the text
/// and with the phone on its side: what doesn't fit is scrolled to. Where all fits, nothing moves.
@MainActor
final class TimeUpTests: XCTestCase {
    private var windows: [NSWindow] = []
    private func page(_ size: CGSize, _ scale: CGFloat) -> NSView {
        TextScale.now = scale
        // The page of the app lies under it, bright red: none of it may ever show.
        let view = NSHostingView(rootView: Color.red.overlay { TimeUp() }.environment(\.colorScheme, .dark).frame(width: size.width, height: size.height))
        view.frame = CGRect(origin: .zero, size: size)
        // Only in a window does a scroll view measure what is in it; this one is never shown.
        let window = NSWindow(contentRect: view.frame, styleMask: .borderless, backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false; window.contentView = view; windows.append(window)
        for _ in 0..<3 { view.layoutSubtreeIfNeeded(); RunLoop.main.run(until: Date() + 0.05) }
        return view
    }
    private func scroller(_ view: NSView) -> NSScrollView? { view as? NSScrollView ?? view.subviews.lazy.compactMap { self.scroller($0) }.first }
    private func read(_ view: NSView, _ name: String) throws -> String {
        let picture = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: picture)
        if let folder = ProcessInfo.processInfo.environment["PICTURES"] {
            try XCTUnwrap(picture.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: folder).appending(path: "timeup-\(name).png"))
        }
        for x in stride(from: 1, to: picture.pixelsWide, by: 40) { for y in [1, picture.pixelsHigh / 2, picture.pixelsHigh - 2] {
            let color = try XCTUnwrap(picture.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB))
            XCTAssertFalse(color.redComponent > 0.8 && color.greenComponent < 0.3, "\(name): the app shows")
        } }
        let request = VNRecognizeTextRequest(); request.recognitionLanguages = ["en-US"]
        try VNImageRequestHandler(cgImage: XCTUnwrap(picture.cgImage)).perform([request])
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ")
    }

    func testEverythingCanBeRead() throws {
        for size in [CGSize(width: 320, height: 548), CGSize(width: 568, height: 320), CGSize(width: 402, height: 781), CGSize(width: 750, height: 381)] {
            for (scale, text) in [(CGFloat(1), "usual"), (3.1, "largest")] {
                let view = page(size, scale), name = "\(Int(size.width))x\(Int(size.height))-\(text)"
                var found = try read(view, name)
                if let scroll = scroller(view), let all = scroll.documentView?.frame.height, all > size.height + 1 {
                    XCTAssertEqual(text, "largest", "\(name) scrolls")
                    var top: CGFloat = 0
                    while top < all - size.height {
                        top = min(top + size.height * 0.5, all - size.height)
                        scroll.contentView.scroll(to: CGPoint(x: 0, y: top)); scroll.reflectScrolledClipView(scroll.contentView)
                        RunLoop.main.run(until: Date() + 0.05)
                        found += " " + (try read(view, name + (top >= all - size.height ? "-end" : "-middle")))
                    }
                }
                for word in ["all for today", "something else", "tomorrow", "More time", "Switch profile"] { XCTAssertTrue(word.split(separator: " ").allSatisfy { found.contains($0) }, "\(name), \(word): \(found)") }
                XCTAssertFalse(found.contains("...") || found.contains("…"), "\(name), cut: \(found)")
            }
        }
    }
}

// MARK: What the page asks of the rest of Pier

enum TextScale { nonisolated(unsafe) static var now: CGFloat = 1 }
let kidsStar = Color.yellow
func kidsFont(_ style: Font.TextStyle) -> Font {
    // Titles grow less than sentences do, as on the phone.
    style == .title ? .system(size: 28 * min(TextScale.now, 2.1), weight: .semibold) : .system(size: 17 * TextScale.now)
}
extension Color { static let ink = Color.white, inkMuted = Color(white: 0.75), canvas = Color.black }
struct GlassPillStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { configuration.label.font(.system(size: 15 * min(TextScale.now, 1.5), weight: .semibold)).padding(.horizontal, 18).frame(minHeight: 44).background(Color(white: 0.2), in: Capsule()) }
}
struct KidsLeaveButton: View { enum Look { case text }; let style: Look; var body: some View { Button {} label: { Text("Switch profile").font(.system(size: 15 * TextScale.now)).frame(minHeight: 44) }.buttonStyle(.plain) } }
final class KidsClock { @MainActor static let shared = KidsClock(); func addTime(minutes: Int) {} }
final class ProfileStore {
    @MainActor static let shared = ProfileStore()
    let hasGrownUpPin = true, grownUpPinWait: () -> TimeInterval = { 0 }
    func grownUpPinNote() -> String { "" }
    func checkGrownUpPin(_ pin: String) -> Bool { false }
}
struct ProfilePinSheet: View {
    init(title: String, note: String, check: (String) -> Bool, wait: () -> TimeInterval, done: () -> Void) {}
    var body: some View { EmptyView() }
}
