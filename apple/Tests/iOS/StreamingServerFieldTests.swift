@testable import Harbor
import SwiftUI
import XCTest

/// BUG 920: at the accessibility sizes the address of the streaming server stands in another kind of field, so a change of the
/// text size while someone types took the keyboard away. It has to wait until nobody types. The rows above matter: when they
/// shrink, the list throws away a field that nobody types in. On a Mac both are the same field, so only a phone shows it.
@MainActor final class StreamingServerFieldTests: XCTestCase {
    private var address = "", window: UIWindow!
    private var sets: AppSettings { .shared }

    override func setUp() async throws {
        address = sets.streamingServerURL
        sets.streamingServerURL = "http://nas:11470"
        window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
        window.traitOverrides.preferredContentSizeCategory = .large
        window.rootViewController = UIHostingController(rootView: NavigationStack {
            Form {
                Section { ForEach(0..<4) { SettingToggle(title: "Row number \($0)", detail: "Hides streams that are larger than your connection can carry.", isOn: .constant(true)) } }
                StreamingServerSection(settings: sets)
                Section { SettingToggle(title: "One more", isOn: .constant(true)) }
            }
        })
        window.makeKeyAndVisible()
        try await Task.sleep(for: .seconds(0.7))
    }

    override func tearDown() async throws { window.isHidden = true; window = nil; sets.streamingServerURL = address }

    private func field(_ view: UIView) -> UIView? { view is UITextField || view is UITextView ? view : view.subviews.lazy.compactMap(field).first }

    private func change(_ check: (UIContentSizeCategory, UIView?) -> Void) async throws {
        for size in [UIContentSizeCategory.accessibilityMedium, .extraExtraExtraLarge, .accessibilityExtraExtraExtraLarge, .large] {
            window.traitOverrides.preferredContentSizeCategory = size
            try await Task.sleep(for: .seconds(0.8))
            check(size, field(window))
        }
    }

    func testTheKeyboardStaysWhenTheTextSizeChanges() async throws {
        let typing = try XCTUnwrap(field(window)), words = try XCTUnwrap(typing as? UITextInput)
        typing.becomeFirstResponder()
        let place = try XCTUnwrap(words.position(from: words.beginningOfDocument, offset: 7))
        words.selectedTextRange = words.textRange(from: place, to: place)
        try await Task.sleep(for: .seconds(0.5))
        try await change { size, field in
            XCTAssertTrue(field === typing && typing.isFirstResponder, size.rawValue)
            (field as? UITextInput)?.insertText("a")
        }
        XCTAssertEqual(sets.streamingServerURL, "http://aaaanas:11470")     // the cursor keeps its place
        // Afterwards the field that the text size asks for comes.
        typing.resignFirstResponder()
        window.traitOverrides.preferredContentSizeCategory = .accessibilityMedium
        try await Task.sleep(for: .seconds(0.8))
        XCTAssertTrue(field(window) is UITextView)
    }

    /// BUG 934: a long address went on behind the keyboard and the page stayed where it was.
    func testTheCursorStaysOverTheKeyboard() async throws {
        var keyboard = window.bounds.maxY
        let watch = NotificationCenter.default.addObserver(forName: UIResponder.keyboardDidShowNotification, object: nil, queue: .main) { note in
            if let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect { keyboard = min(keyboard, frame.minY) }
        }
        defer { NotificationCenter.default.removeObserver(watch) }
        sets.streamingServerURL = ""
        window.traitOverrides.preferredContentSizeCategory = .accessibilityExtraExtraExtraLarge
        try await Task.sleep(for: .seconds(0.8))
        func list(_ view: UIView) -> UICollectionView? { view as? UICollectionView ?? view.subviews.lazy.compactMap(list).first }
        let page = try XCTUnwrap(list(window))
        for _ in 0..<3 {
            page.scrollToItem(at: [1, 0], at: .centeredVertically, animated: false)
            try await Task.sleep(for: .seconds(0.3))
        }
        let typing = try XCTUnwrap(field(window) as? UITextView)
        typing.becomeFirstResponder()
        try await Task.sleep(for: .seconds(0.9))
        for part in ["http://my-living-", "room-computer.", "somewhere-in-the-", "house.local:11470", "/ABCDEFGHIJKLMNOP", "QRSTUVWXYZ0123456"] {
            for letter in part { typing.insertText(String(letter)); try await Task.sleep(for: .seconds(0.05)) }
            try await Task.sleep(for: .seconds(0.4))
            let cursor = typing.convert(typing.caretRect(for: typing.endOfDocument), to: nil)
            XCTAssertLessThanOrEqual(cursor.maxY, keyboard, part)
            XCTAssertGreaterThan(cursor.minY, 0, part)
        }
    }

    func testAChangeOfTheTextSizeOpensNoKeyboard() async throws {
        try await change { size, field in XCTAssertFalse(field?.isFirstResponder ?? false, size.rawValue) }
    }
}
