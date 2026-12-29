import XCTest
@testable import Harbor

/// A torrent that isn't ready is taken out of the Debrid-Link account again, but only when this app put it there.
final class DebridLinkTests: XCTestCase {
    private var real: URLSession!, scale = 1.0
    private let torrent = String(repeating: "a", count: 40)
    override func setUp() { real = DebridClient.session; scale = DebridClient.pauseScale; DebridClient.pauseScale = 0.001 }
    override func tearDown() { DebridClient.session = real; DebridClient.pauseScale = scale }

    /// What was removed, when adding gives back the torrent "mine" that never gets ready.
    private func removed(whenHeld list: @escaping (Int) -> StubProtocol.Answer) async -> [String] {
        DebridClient.session = StubProtocol.session { request in
            let url = request.url!, page = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "page" }?.value
            if let page { return list(Int(page)!) }
            return .json(200, #"{"success":true,"value":{"id":"mine","status":4,"downloadPercent":10}}"#)
        }
        do { _ = try await DebridClient(service: .debridLink, key: "k").link(hash: torrent, hint: DebridFileHint()); XCTFail("it was ready") } catch {
            XCTAssertEqual(error as? DebridError, .notCached)
        }
        XCTAssertTrue(StubProtocol.seen.contains { $0.httpMethod == "POST" })
        return StubProtocol.seen.filter { $0.httpMethod == "DELETE" }.map { $0.url!.path }
    }
    private func page(_ ids: [String]) -> StubProtocol.Answer {
        .json(200, #"{"success":true,"value":["# + ids.map { "{\"id\":\"\($0)\"}" }.joined(separator: ",") + "]}")
    }

    func testWhatThisAppAddedIsRemoved() async {
        let gone = await removed { _ in self.page(["other"]) }
        XCTAssertEqual(gone, ["/api/v2/seedbox/mine/remove"])
    }
    func testThePersonsOwnTorrentStays() async {
        let gone = await removed { _ in self.page(["other", "mine"]) }
        XCTAssertEqual(gone, [])
    }
    func testAlsoWhenItIsOnALaterPage() async {
        let gone = await removed { $0 == 0 ? self.page((0..<50).map { "t\($0)" }) : self.page(["mine"]) }
        XCTAssertEqual(gone, [])
    }
    func testNothingIsRemovedWhenTheListIsUnknown() async {
        let failed = await removed { _ in .json(500, "") }
        XCTAssertEqual(failed, [])
        let endless = await removed { p in self.page((0..<50).map { "p\(p)t\($0)" }) }
        XCTAssertEqual(endless, [])
    }
}
