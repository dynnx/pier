import XCTest
@testable import Harbor

@MainActor
final class SpentChapterTests: XCTestCase {
    private let key = "manga.spentDownloads"
    private var kept: [String]?
    override func setUp() async throws { kept = UserDefaults.standard.stringArray(forKey: key) }
    override func tearDown() async throws { UserDefaults.standard.set(kept, forKey: key) }

    func testAReadChapterIsOnlyDeletedOnceTheReaderIsClosed() {
        let downloads = MangaDownloads.shared, one = NSObject(), other = NSObject()
        UserDefaults.standard.set(["none"], forKey: key)
        downloads.readerOpened(one)
        downloads.readerOpened(other)
        // The app comes back to the screen.
        downloads.resume()
        XCTAssertEqual(UserDefaults.standard.stringArray(forKey: key), ["none"])
        downloads.readerClosed(one)
        XCTAssertEqual(UserDefaults.standard.stringArray(forKey: key), ["none"])
        downloads.readerClosed(other)
        XCTAssertNil(UserDefaults.standard.stringArray(forKey: key))
    }
}
