import XCTest
@testable import Harbor

/// The Discovery Queue without a connection.
@MainActor
final class DiscoveryQueueOfflineTests: XCTestCase {
    private let key = "discoveryQueue.skipped"
    private var before: [String]?
    override func setUp() async throws { before = ProfileSpace.current.defaults.stringArray(forKey: key) }
    override func tearDown() async throws { ProfileSpace.current.defaults.set(before, forKey: key) }

    private func films(_ page: Int) -> [MetaItem] {
        (0..<6).map { MetaItem(id: "test-queue-\(page)-\($0)", type: "movie", name: "Queue test \(page) \($0)", poster: "https://example.com/p.jpg") }
    }

    func testAFailedConnectionIsNotTheEnd() async {
        ProfileSpace.current.defaults.set(["test-queue-1-0"], forKey: key)
        var isDown = true, asked: [Int] = []
        let model = DiscoveryQueueModel { page in
            asked.append(page)
            if isDown { throw URLError(.notConnectedToInternet) }
            return page < 3 ? self.films(page) : []
        }
        await model.loadIfNeeded()
        XCTAssertFalse(model.exhausted, "or it says everything was seen")
        XCTAssertNotNil(model.failure)
        isDown = false
        await model.loadIfNeeded()
        XCTAssertNil(model.failure)
        XCTAssertEqual(asked, [1, 1])
        XCTAssertEqual(model.cards.map(\.id), films(1).dropFirst().map(\.id), "what was skipped stays skipped")
    }

    func testTheRealEndIsStillTheEnd() async {
        let model = DiscoveryQueueModel { _ in [] }
        await model.loadIfNeeded()
        XCTAssertTrue(model.exhausted)
        XCTAssertNil(model.failure)
    }
}
