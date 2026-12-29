import AppKit
import SwiftUI
import XCTest

/// The first page of setup at the sizes of real phones: "Skip setup" takes a finger over 44 points below the clock, and a short
/// phone shows the top and can scroll to the end. With FIRST_PAGE_SHOTS=<folder> the pictures are kept there.
@MainActor final class FirstPageTests: XCTestCase {
    private static let phones = [("iPhone SE", 375.0, 667.0, 20.0, 0.0), ("iPhone 13 mini", 375, 812, 50, 34), ("iPhone 11", 414, 896, 48, 34), ("iPhone 17 Pro", 402, 874, 62, 34), ("Display Zoom", 320, 693, 48, 34)]
    private final class Window: NSWindow { override var canBecomeKey: Bool { true }; override var isKeyWindow: Bool { true } }
    private final class Host: NSHostingView<AnyView> { override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true } }
    private final class Taps { var skips = 0, picks = 0 }

    private func wait(_ seconds: Double) { RunLoop.main.run(until: Date(timeIntervalSinceNow: seconds)) }

    private func open(_ w: Double, _ h: Double, _ top: Double, _ bottom: Double) -> (Window, Host, Taps) {
        let taps = Taps()
        // A Mac draws its buttons differently; plain ones are as on the phone.
        let host = Host(rootView: AnyView(SetupGreeting(state: PierSetupState(), unit: 1, pick: { _ in taps.picks += 1 }, skip: { taps.skips += 1 })
            .buttonStyle(.plain).frame(maxWidth: .infinity, maxHeight: .infinity)))
        host.sizingOptions = []
        host.additionalSafeAreaInsets = NSEdgeInsets(top: top, left: 0, bottom: bottom, right: 0)
        let window = Window(contentRect: CGRect(x: -20000, y: -20000, width: w, height: h), styleMask: .borderless, backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = host
        window.orderFrontRegardless()
        wait(1.4)
        return (window, host, taps)
    }

    private func tap(_ window: Window, _ x: Double, _ y: Double) {
        for kind in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            window.sendEvent(NSEvent.mouseEvent(with: kind, location: CGPoint(x: x, y: window.frame.height - y), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!)
            wait(0.03)
        }
    }

    private func scrollView(_ view: NSView) -> NSScrollView? { (view as? NSScrollView) ?? view.subviews.lazy.compactMap { self.scrollView($0) }.first }

    private func keep(_ name: String, _ host: Host) throws {
        guard let folder = ProcessInfo.processInfo.environment["FIRST_PAGE_SHOTS"] else { return }
        let picture = host.bitmapImageRepForCachingDisplay(in: host.bounds)!
        host.cacheDisplay(in: host.bounds, to: picture)
        try picture.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: folder).appendingPathComponent(name.replacingOccurrences(of: " ", with: "-") + ".png"))
    }

    func testSkipTakesAFingerOver44Points() throws {
        for (name, w, h, top, bottom) in Self.phones {
            let (window, host, taps) = open(w, h, top, bottom)
            var works: [Double] = []
            for y in stride(from: 1.0, through: 140, by: 2) { let was = taps.skips; tap(window, w - 60, y); if taps.skips > was { works.append(y) } }
            print("\(name): Skip setup answers from \(works.first ?? -1) to \(works.last ?? -1), \(works.count * 2) points; the clock ends at \(top)")
            try keep(name, host)
            XCTAssertGreaterThanOrEqual(works.count * 2, 44, name)
            XCTAssertGreaterThanOrEqual(works.first ?? 0, top, "\(name): below the clock")
            window.orderOut(nil)
        }
    }

    func testAShortPhoneScrollsToTheEnd() throws {
        for (name, w, h, top, bottom) in Self.phones {
            let (window, host, taps) = open(w, h, top, bottom)
            defer { window.orderOut(nil) }
            // "Continue in English" ends 28 points above the bottom edge, before anybody scrolls.
            tap(window, w / 2, h - 48)
            wait(0.5)
            XCTAssertEqual(taps.picks, 1, "\(name): Continue is on the screen")
            if let scroll = scrollView(host), let page = scroll.documentView, page.frame.height > scroll.contentView.bounds.height + 1 {
                let place = scroll.convert(scroll.bounds, to: nil), from = h - place.maxY
                print("\(name): scrolls \(page.frame.height) in \(scroll.contentView.bounds.height), from \(from)")
                XCTAssertGreaterThanOrEqual(from, top + 44, "\(name): the words stay below the clock and the button")
                scroll.contentView.scroll(to: CGPoint(x: 0, y: page.isFlipped ? page.frame.height - scroll.contentView.bounds.height : 0))
                scroll.reflectScrolledClipView(scroll.contentView)
                wait(0.3)
                try keep(name + " end", host)
                // The last row of languages is above the button then.
                tap(window, w / 2 + 60, h - 110)
                wait(0.5)
                XCTAssertEqual(taps.picks, 2, "\(name): the last language answers")
            } else { print("\(name): all of it fits") }
        }
    }
}

enum UIAccessibility { static let isReduceMotionEnabled = true }
enum Haptics { static func tap() {}; static func select() {} }
struct SetupArt<Placeholder: View>: View { let url: URL?; var points: CGFloat = 400; @ViewBuilder var placeholder: () -> Placeholder; var body: some View { placeholder() } }
struct PressScale: ButtonStyle { func makeBody(configuration: Configuration) -> some View { configuration.label } }
extension ButtonStyle where Self == PressScale { static var pressScale: PressScale { PressScale() } }
extension Font { static func studio(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size, weight: weight) } }
extension Color { static let ink = Color.white, inkMuted = Color.gray, inkSubtle = Color.gray, canvas = Color.black, raised = Color.gray }
