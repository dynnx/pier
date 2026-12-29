import XCTest
import UIKit
@testable import Harbor

/// A settings list opens on the saved choice (BUG 649).
@MainActor final class ChoiceListTests: XCTestCase {
    func testTheListIsForOneChoiceAndKnowsTheSavedOne() {
        let menu = ChoiceList.menu([("Standard", false, {}), ("55%", true, {}), ("60%", false, {})])
        // Without this the list opens on its first line, whatever is ticked.
        XCTAssertTrue(menu.options.contains(.singleSelection))
        XCTAssertEqual(menu.children.map(\.title), ["Standard", "55%", "60%"])
        XCTAssertEqual(menu.children.compactMap { ($0 as? UIAction)?.state }, [.off, .on, .off])
    }
}
