@testable import Harbor
import SwiftUI
import XCTest

/// BUG 933: in the classic look a value row kept its height, with empty space around it, when the text got smaller while the
/// settings were open.
@MainActor final class SettingsRowSizeTests: XCTestCase {
    private var theme: ThemePreset!, window: UIWindow!

    override func setUp() async throws { theme = ThemeStore.shared.preset }
    override func tearDown() async throws { window?.isHidden = true; window = nil; ThemeStore.shared.select(theme) }

    private func open() async throws -> UICollectionView {
        window?.isHidden = true
        window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
        window.frame = CGRect(x: 0, y: 0, width: 320, height: 874)
        window.traitOverrides.preferredContentSizeCategory = .large
        window.rootViewController = UIHostingController(rootView: NavigationStack { Form { SettingsPlayerSection(settings: .shared) }.harborList() })
        window.makeKeyAndVisible()
        try await Task.sleep(for: .seconds(0.8))
        func list(_ view: UIView) -> UICollectionView? { view as? UICollectionView ?? view.subviews.lazy.compactMap(list).first }
        return try XCTUnwrap(list(window))
    }

    private func heights(_ list: UICollectionView) -> [Int] {
        (0..<list.numberOfItems(inSection: 0)).map { Int((list.layoutAttributesForItem(at: [0, $0])?.frame.height ?? -1).rounded()) }
    }

    func testTheRowsGetTheirHeightBack() async throws {
        for look in [ThemePreset.studio, .harbor] {
            ThemeStore.shared.select(look)
            let right = heights(try await open())
            for size in [UIContentSizeCategory.accessibilityMedium, .accessibilityExtraExtraExtraLarge] {
                let list = try await open()
                window.traitOverrides.preferredContentSizeCategory = size
                try await Task.sleep(for: .seconds(0.9))
                XCTAssertNotEqual(heights(list), right, "\(look) \(size.rawValue) changes nothing")
                window.traitOverrides.preferredContentSizeCategory = .large
                try await Task.sleep(for: .seconds(0.9))
                XCTAssertEqual(heights(list), right, "\(look) \(size.rawValue)")
            }
        }
    }
}
