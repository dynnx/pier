import XCTest

/// Subtitle files read for Subling. What it doesn't get as text it takes from the player, line by line.
@MainActor
final class SublingTextTests: XCTestCase {
    /// Answers for addresses at example.com, one after the other; the last one stays.
    private final class Server: URLProtocol {
        nonisolated(unsafe) static var answers: [(Int, String)] = []
        override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "example.com" }
        override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
        override func startLoading() {
            let (status, body) = Self.answers.count > 1 ? Self.answers.removeFirst() : Self.answers[0]
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
        override func stopLoading() {}
    }
    private let file = "https://example.com/film.srt", lines = "1\n00:00:01,000 --> 00:00:02,000\nHello\n"

    override func setUp() async throws { URLProtocol.registerClass(Server.self) }
    override func tearDown() async throws { URLProtocol.unregisterClass(Server.self) }

    func testAnErrorPageIsNoSubtitle() async {
        for answer in [(503, "Busy"), (404, lines), (200, "<!DOCTYPE html><html><!-- 1 --> 2 --></html>"), (200, "{\"error\":\"limit\"}"), (200, "")] {
            Server.answers = [answer]
            let text = await SublingOverlay().read(file)
            XCTAssertNil(text, "\(answer)")
        }
    }

    func testEveryKindIsRead() async {
        for body in [lines, "WEBVTT\n\n00:01.000 --> 00:02.000\nHi", "[Events]\nFormat: Start, End, Text\nDialogue: 0:00:01.00,0:00:02.00,Hi",
                     "{\"events\":[]}", "<?xml version=\"1.0\"?><tt xmlns=\"http://www.w3.org/ns/ttml\"></tt>", "<transcript><text start=\"1\">Hi</text></transcript>"] {
            Server.answers = [(200, body)]
            let text = await SublingOverlay().read(file)
            XCTAssertEqual(text, body)
        }
    }

    func testItIsAskedForAgain() async {
        SublingOverlay.waits = [0.1, 0.1]
        Server.answers = [(503, "Busy"), (503, "Busy"), (200, lines)]
        let overlay = SublingOverlay()
        let first = await overlay.read(file)
        XCTAssertNil(first)
        try? await Task.sleep(for: .seconds(1))
        XCTAssertEqual(overlay.sent, 1)
        let text = await overlay.read(file)
        XCTAssertEqual(text, lines)
    }
}
