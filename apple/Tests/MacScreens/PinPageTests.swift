import AppKit
import SwiftUI
import Vision
import XCTest

/// The page that asks a grown-up for a PIN shows its whole question above the number pad (BUG 827).
@MainActor
final class PinPageTests: XCTestCase {
    /// The page as it is between the bar with Cancel and the number pad.
    private func draw(classic: Bool, _ size: CGSize, _ type: DynamicTypeSize, title: String = "Leave the profile of Alexandria", note: String = "Enter a grown-up's PIN", canEnter: Bool = true, error: String? = nil) throws -> NSBitmapImageRep {
        Studio.on = !classic
        TextScale.now = type.isAccessibilitySize ? 2.2 : 1
        let page = SheetPage(title: title, note: ProfileNote(text: note, canEnter: canEnter), wait: { 0 }, error: error).environment(\.testHeight, size.width > 500 ? .compact : .regular)
        let view = NSHostingView(rootView: page.dynamicTypeSize(type).frame(width: size.width, height: size.height).background(.black))
        view.frame = CGRect(origin: .zero, size: size)
        // Twice: the page measures its room first.
        for _ in 0..<2 { view.layoutSubtreeIfNeeded(); RunLoop.main.run(until: Date() + 0.05) }
        let picture = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: picture)
        if let folder = ProcessInfo.processInfo.environment["PICTURES"] {
            try XCTUnwrap(picture.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: folder).appending(path: "pin-\(classic ? "classic" : "studio")-\(Int(size.width))x\(Int(size.height))-\(type.isAccessibilitySize ? "largest" : "usual").png"))
        }
        return picture
    }

    private func read(_ picture: NSBitmapImageRep) throws -> String {
        let request = VNRecognizeTextRequest()
        request.recognitionLanguages = ["en-US"]
        try VNImageRequestHandler(cgImage: XCTUnwrap(picture.cgImage)).perform([request])
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ").replacing("- ", with: "-").replacing("\u{2019}", with: "'")
    }

    func testTheWholeQuestionIsRead() throws {
        for classic in [false, true] {
            for size in [CGSize(width: 375, height: 430), .init(width: 402, height: 459), .init(width: 440, height: 530)] {
                for type in [DynamicTypeSize.large, .accessibility5] {
                    let words = try read(draw(classic: classic, size, type))
                    XCTAssertTrue(words.contains("Leave the profile of Alexandria"), "classic \(classic), \(size.width), \(type): \(words)")
                    XCTAssertTrue(words.contains("Enter a grown-up's PIN"), "classic \(classic), \(size.width), \(type): \(words)")
                }
            }
        }
    }

    /// Above the number pad of a phone of 320 x 568 not even one line was whole (BUG 829).
    func testASmallPhoneShowsTheQuestionToo() throws {
        for classic in [false, true] {
            for type in [DynamicTypeSize.accessibility3, .accessibility5] {
                for (title, note) in [("Leave the profile of Alexandria", "Enter a grown-up's PIN"), ("Choose a PIN", "4 to 8 digits. Pick something a child won't guess.")] {
                    let words = try read(draw(classic: classic, CGSize(width: 320, height: 295), type, title: title, note: note))
                    for part in [title, note, "Unlock"] { XCTAssertTrue(words.contains(part), "classic \(classic), \(type), \(part): \(words)") }
                }
            }
        }
    }

    /// With the bar for Cancel over it there were 30 points for the words at the usual text sizes, and the line under the title
    /// was out of sight (BUG 850).
    func testASmallPhoneShowsTheLineUnderTheTitle() throws {
        for classic in [false, true] {
            for type in [DynamicTypeSize.large, .xxxLarge] {
                for (title, note) in [("Leave the profile of Alexandria", "Enter a grown-up's PIN"), ("Leave the profile of Alexandria", "Too many wrong PINs. Try again in 2:05"), ("Choose a PIN", "4 to 8 digits. Pick something a child won't guess.")] {
                    let words = try read(draw(classic: classic, CGSize(width: 320, height: 233), type, title: title, note: note))
                    for part in [title, note, "Unlock"] { XCTAssertTrue(words.contains(part), "classic \(classic), \(type), \(part): \(words)") }
                }
            }
        }
    }

    /// A long sentence under the name is there whole or not at all, never cut through a line (BUG 916). What went wrong, and what a
    /// page without a field is about, stay.
    func testALongSentenceIsWholeOrLeftOut() throws {
        let names = "Alexandria-Josephine Fairweather, Bartholomew and Christopher-James"
        let long = "These profiles were added on another device: \(names). A grown-up's PIN opens them here."
        var left = 0, whole = 0
        for classic in [false, true] {
            for size in [CGSize(width: 320, height: 233), .init(width: 320, height: 295), .init(width: 375, height: 430), .init(width: 402, height: 459), .init(width: 440, height: 530)] {
                for type in [DynamicTypeSize.large, .accessibility3, .accessibility5] {
                    let name = "classic \(classic), \(size), \(type)"
                    let words = try read(draw(classic: classic, size, type, title: "Alexandria-Josephine Fairweather", note: long))
                    XCTAssertTrue(words.contains("Alexandria-Josephine Fairweather"), "\(name): \(words)"); XCTAssertTrue(words.contains("Unlock"), "\(name): \(words)")
                    let isThere = words.contains("These profiles") || words.contains("added")
                    XCTAssertEqual(words.contains("opens them here"), isThere, "\(name): \(words)")
                    if isThere { whole += 1 } else { left += 1 }
                    if type == .large, size.height > 300 { XCTAssertTrue(isThere, "\(name): \(words)") }
                }
            }
            let wrong = try read(draw(classic: classic, CGSize(width: 375, height: 430), .accessibility5, title: "Alexandria-Josephine Fairweather", note: long, error: "That PIN isn't right. Try again."))
            XCTAssertTrue(wrong.contains("isn't right"), wrong)
            let closed = try read(draw(classic: classic, CGSize(width: 320, height: 295), .accessibility5, title: "Alexandria-Josephine Fairweather", note: long, canEnter: false))
            XCTAssertTrue(closed.contains("These"), closed)
        }
        XCTAssertGreaterThan(left, 0); XCTAssertGreaterThan(whole, 0)
    }
}

// MARK: What the files ask of the rest of Pier

enum TextScale { nonisolated(unsafe) static var now: CGFloat = 1 }
typealias UIFont = NSFont
struct UIFontMetrics {
    init(forTextStyle: NSFont.TextStyle) {}
    func scaledValue(for size: CGFloat) -> CGFloat { size * (TextScale.now > 1 ? 3.1 : 1) }
}
enum Radius { static let lg: CGFloat = 12 }
extension Animation { static func harbor(_ time: Double) -> Animation { .easeOut(duration: time) } }
enum Studio { nonisolated(unsafe) static var on = true; static func points(_ size: CGFloat) -> CGFloat { size * TextScale.now } }
enum PinTries { static func message(_ left: Double) -> String { "Wait" } }
struct ProfileNote { let text: String; var canEnter = true }
extension Color { static let ink = Color.white, inkMuted = Color(white: 0.7), danger = Color.red, accent = Color.orange, onAccent = Color.black, elevated = Color.gray, edgeSoft = Color.gray }
extension Font {
    static func studio(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size * TextScale.now, weight: weight) }
    static func displayPoints(_ size: CGFloat) -> CGFloat { size * min(TextScale.now, 1.5) }
    static func displayExactly(_ size: CGFloat) -> Font { .system(size: size, weight: .medium, design: .serif) }
}
/// The sizes of the iPhone's subheadline.
struct Subheadline: ViewModifier {
    @Environment(\.dynamicTypeSize) private var type
    func body(content: Content) -> some View { content.font(.system(size: type >= .accessibility5 ? 49 : type >= .accessibility3 ? 36 : type >= .accessibility1 ? 25 : 15)) }
}
/// The dots and the button.
struct PadBelow: View { var body: some View { Color.gray.frame(width: 100, height: 38); Color.clear.frame(width: 1, height: 1); Button {} label: { PinButtonName("Unlock") }.buttonStyle(AccentButtonStyle()).frame(maxWidth: 320) } }
extension EnvironmentValues { @Entry var testHeight: UserInterfaceSizeClass? = nil
    @Entry var pinTitleScale: CGFloat = 1
    @Entry var pinIsTight = false
    @Entry var pinIsShort = false
}
