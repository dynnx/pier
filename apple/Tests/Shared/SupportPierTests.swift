import XCTest
@testable import Harbor

final class SupportPierTests: XCTestCase {
    func testLinkIsExact() {
        XCTAssertEqual(SupportPier.link, "https://github.com/sponsors/dynnx")
        XCTAssertEqual(SupportPier.url.absoluteString, SupportPier.link)
        XCTAssertEqual("https://" + SupportPier.shortLink, SupportPier.link)
    }

    func testWording() {
        XCTAssertEqual(SupportPier.title, "Support Pier")
        XCTAssertEqual(SupportPier.note, "Pier is free and made by one person. If you enjoy it, you can support development.")
    }

    #if os(tvOS)
    /// The Apple TV shows the link as a CoreImage QR code.
    func testQRCodeForLink() throws {
        let image = try XCTUnwrap(QRCodeView.make(SupportPier.link))
        XCTAssertGreaterThan(image.size.width, 100)
        XCTAssertEqual(image.size.width, image.size.height)
    }
    #endif
}
