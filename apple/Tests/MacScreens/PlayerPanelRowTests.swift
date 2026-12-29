import AppKit
import SwiftUI
import XCTest

/// The rows of the player's panels keep their words whole at the largest text, and two sources fit beside the picture.
@MainActor
final class PlayerPanelRowTests: XCTestCase {
    /// A row in the panel of a phone 568, 667 and 874 points wide held sideways, and in the one of an upright phone of 320.
    private let widths: [CGFloat] = [306, 361, 368, 292]
    private func height(_ row: some View, _ type: DynamicTypeSize, _ width: CGFloat) -> CGFloat {
        NSHostingController(rootView: row.dynamicTypeSize(type)).sizeThatFits(in: CGSize(width: width, height: 10_000)).height
    }
    private func row(_ title: String, _ detail: String? = nil) -> some View { PlayerPanelRow(title: title, detail: detail, isSelected: true) {} }

    func testNoWordIsBroken() {
        for studio in [true, false] {
            Studio.on = studio
            for width in widths {
                for word in ["DV+HDR10", "Portuguese", "Commentary", "opensubtitles.org"] {
                    XCTAssertLessThanOrEqual(height(row(word), .accessibility1, width), height(row("Up"), .accessibility1, width), "\(studio) \(width) \(word)")
                }
            }
        }
    }

    func testMoreThanOneSourceFits() {
        for studio in [true, false] {
            Studio.on = studio
            // 390 points high held sideways, less the panel's edges and its heading.
            for width in widths[1...2] { XCTAssertLessThan(height(row("4K · DV+HDR10 · REMUX", "13 GB · Multi, English, German, French"), .accessibility1, width) * 2, 310) }
        }
    }

    func testTheUsualSizesAreAsTheyWere() {
        for studio in [true, false] {
            Studio.on = studio
            let words = PlayerPanelText.words("4K · REMUX", 28, .semibold, usual: .body.weight(.semibold))
            XCTAssertEqual(height(words, .large, 300), height(Text("4K · REMUX").font(.body.weight(.semibold)), .large, 300))
            XCTAssertGreaterThan(height(words, .accessibility1, 300), 30)
        }
    }
}

// MARK: What the files ask of the rest of Pier

typealias UIFont = NSFont
extension Color { static let ink = Color.white, inkMuted = Color.gray, inkSubtle = Color.gray, elevated = Color(white: 0.2), surface = Color(white: 0.12), edgeSoft = Color(white: 0.3), accent = Color.orange, danger = Color.red, onAccent = Color.black }

enum Studio { nonisolated(unsafe) static var on = true; static func points(_ size: CGFloat) -> CGFloat { size } }
enum Radius { static let md: CGFloat = 10 }
