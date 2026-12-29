import AppKit
import SwiftUI
import XCTest

/// Pairs of buttons on the Sports pages in Studio never cut their words on small phones.
@MainActor
final class SportsButtonsTests: XCTestCase {
    private func height(_ view: some View, _ type: DynamicTypeSize, _ width: CGFloat, scale: CGFloat) -> CGFloat {
        TextScale.now = scale
        let host = NSHostingView(rootView: view.dynamicTypeSize(type).frame(width: width))
        host.frame = CGRect(x: 0, y: 0, width: width, height: 400)
        host.layoutSubtreeIfNeeded()
        return host.fittingSize.height
    }

    /// BUG 811: "Rankings" was cut beside "Follow".
    func testTheTeamButtonsStandUnderEachOtherWhenTheyDontFit() {
        for on in [true, false] {
            for width in [CGFloat(288), 343] {
                XCTAssertGreaterThan(height(TeamButtons(on: on), .accessibility5, width, scale: 2.2), 90, "\(on) \(width)")
                XCTAssertLessThan(height(TeamButtons(on: on), .large, width, scale: 1), 60, "\(on) \(width)")
            }
        }
        XCTAssertGreaterThan(height(TeamButtons(on: true), .xxxLarge, 288, scale: 1.3), 90)
    }

    /// BUG 812: at the usual text on a phone 320 points wide both stand in one row, and the first has room for its words.
    func testShowEverythingIsWholeBesideDone() {
        _ = height(SetupBar(), .large, 700, scale: 1)
        let whole = MeasuredWords.width
        XCTAssertGreaterThan(whole, 60)
        for width in [CGFloat(320), 375, 402] {
            XCTAssertLessThan(height(SetupBar(), .large, width, scale: 1), 80)
            XCTAssertEqual(MeasuredWords.width, whole, accuracy: 0.6, "\(width)")
        }
    }
}

// MARK: What the files ask of the rest of Pier

typealias UIFont = NSFont
enum TextScale { nonisolated(unsafe) static var now: CGFloat = 1 }
extension Color { static let ink = Color.white, inkMuted = Color.gray, canvas = Color.black, canvasBase = Color.black, elevated = Color(white: 0.2), raised = Color(white: 0.3), danger = Color.red }
extension Font { static func studio(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size * TextScale.now, weight: weight) } }
extension Animation { static let studioBase = Animation.default; static func harbor(_ time: Double) -> Animation { .easeOut(duration: time) } }
enum Studio { static func points(_ size: CGFloat) -> CGFloat { size * TextScale.now } }
enum Spacing { static let page: CGFloat = 16 }
enum SportsRoute: Hashable { case esportsRanking(String) }
enum club { static let title = "" }
struct SportsLine: View { var body: some View { Color.gray.frame(height: 1) } }
struct MeasuredWords: View {
    static var width: CGFloat = 0
    var body: some View { Text("Show everything").onGeometryChange(for: CGFloat.self) { $0.size.width } action: { Self.width = $0 } }
}
struct SetupBar: View {
    let groups: [Int] = [1], games: [Int] = []
    func apply() {}
    var body: some View { studioDone {} }
}
