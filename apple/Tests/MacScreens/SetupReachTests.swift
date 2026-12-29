import AppKit
import SwiftUI
import XCTest

/// The small buttons of setup, clicked beside their words but inside the 44 points a finger needs.
/// The window they stand in is clear and far outside every screen. Listen is not clicked: it would speak.
@MainActor
final class SetupReachTests: XCTestCase {
    private final class Window: NSWindow {
        override var canBecomeKey: Bool { true }
        override var isKeyWindow: Bool { true }
    }
    private final class Host: NSHostingView<AnyView> { override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true } }
    private var window: Window?
    override func tearDown() async throws { window?.orderOut(nil) }

    /// Shows `view` at its own size with 40 empty points around it, and says how big it is.
    @discardableResult private func show(_ view: some View, width: CGFloat? = nil) async throws -> CGSize {
        NSApplication.shared.setActivationPolicy(.accessory)
        let host = Host(rootView: AnyView(view.frame(width: width).fixedSize(horizontal: width == nil, vertical: true).padding(40)))
        let size = host.fittingSize
        self.window?.orderOut(nil)
        let window = Window(contentRect: CGRect(origin: CGPoint(x: -20_000, y: -20_000), size: size), styleMask: .borderless, backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.alphaValue = 0
        window.contentView = host
        window.orderFrontRegardless()
        host.layoutSubtreeIfNeeded()
        self.window = window
        try await Task.sleep(for: .milliseconds(200))
        return CGSize(width: size.width - 80, height: size.height - 80)
    }

    /// A click at a point of the view, counted from its bottom left corner.
    private func click(_ x: CGFloat, _ y: CGFloat) async throws {
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: CGPoint(x: x + 40, y: y + 40), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                         windowNumber: window!.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
            window!.sendEvent(event)
            try await Task.sleep(for: .milliseconds(80))
        }
    }

    func testTheWordCard() async throws {
        let state = PierSetupState(), tokens = PierSetup.tokens(state.film, line: 0)
        let word = try XCTUnwrap(tokens.first { $0.isWord })
        let index = PierSetupState.wordIndex(tokens, word)
        func now() -> PierSetup.WordState { state.state(of: word, wordIndex: index) }
        // 0.8 is its size on every iPhone. From the bottom: 8 empty, the button to 32, a gap, the three states from 38.4 to 59.2.
        let size = try await show(SetupWordCard(state: state, line: 0, token: word.id, unit: 0.8))
        XCTAssertEqual(size.width, 216, accuracy: 0.5)
        XCTAssertEqual(size.height, 177, accuracy: 0.5, "as tall as it always was")

        state.set(.new, for: word)
        try await click(108, 49)
        XCTAssertEqual(now(), .learning, "in the middle of the word itself")
        state.set(.new, for: word)
        try await click(108, 72)
        XCTAssertEqual(now(), .learning, "above it")
        XCTAssertFalse(state.isSaved(word))
        state.set(.known, for: word)
        try await click(108, 33.5)
        XCTAssertEqual(now(), .known, "the lower half of the gap is the other button's")
        XCTAssertTrue(state.isSaved(word))
    }

    func testAddToCardsBelowItsEdge() async throws {
        let state = PierSetupState(), word = try XCTUnwrap(PierSetup.tokens(state.film, line: 0).first { $0.isWord })
        try await show(SetupWordCard(state: state, line: 0, token: word.id, unit: 0.8))
        try await click(108, 3)
        XCTAssertTrue(state.isSaved(word))
    }

    func testConnectAndTheChaptersAndBack() async throws {
        var tapped: [String] = []
        func parts(_ part: String) -> SetupParts { SetupParts(part: part) { tapped.append($0) } }

        var size = try await show(parts("row"), width: 340)
        XCTAssertEqual(size.height, 48, accuracy: 1, "the row keeps its height")
        try await click(size.width - 25, size.height / 2)
        try await click(size.width - 25, size.height / 2 + 18)
        try await click(size.width - 25, size.height / 2 - 18)
        XCTAssertEqual(tapped, ["connect", "connect", "connect"])
        tapped = []
        try await click(60, size.height / 2)
        XCTAssertEqual(tapped, [], "the rest of the row stays quiet")

        size = try await show(parts("bar"), width: 390)
        XCTAssertEqual(size.height, 46, accuracy: 1, "so does the bar")
        try await click(120, 3)
        try await click(120, size.height - 5)
        XCTAssertEqual(tapped, ["chapter 2", "chapter 2"])

        tapped = []
        size = try await show(parts("actions"), width: 340)
        try await click(size.width - 60, size.height / 2)
        try await click(size.width - 60, 4)
        XCTAssertEqual(tapped, ["back", "back"])
    }
}

// MARK: What the setup files ask of the rest of Pier

enum UIAccessibility { static let isReduceMotionEnabled = true }
enum Haptics { static func tap() {}; static func select() {} }
struct SetupArt<Placeholder: View>: View {
    let url: URL?
    var points: CGFloat = 400
    @ViewBuilder var placeholder: () -> Placeholder
    var body: some View { placeholder() }
}
struct PressScale: ButtonStyle { func makeBody(configuration: Configuration) -> some View { configuration.label } }
extension ButtonStyle where Self == PressScale { static var pressScale: PressScale { PressScale() } }
extension Font { static func studio(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size, weight: weight) } }
extension Color {
    static let ink = Color.white, inkMuted = Color.gray, inkSubtle = Color.gray, canvas = Color.black, raised = Color.gray
}
