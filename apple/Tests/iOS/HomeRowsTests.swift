import XCTest
@testable import Harbor

/// What Home keeps on screen when the catalogs can't be reached.
@MainActor
final class HomeRowsTests: XCTestCase {
    private func titles(_ name: String) -> [MetaItem] {
        (0..<30).map { MetaItem(id: "tt\(name.hashValue.magnitude % 1000)\($0)", type: "movie", name: "\(name) \($0)", background: "https://example.com/\($0).jpg") }
    }
    override func tearDown() async throws { HomeModel.pretend = nil }

    func testAFailedRefreshKeepsWhatWasThere() async {
        let model = HomeModel()
        HomeModel.pretend = { self.titles($0) }
        await model.load(filter: .movies)
        let before = model.rows.filter { !$0.metas.isEmpty }.map(\.id), hero = model.hero
        XCTAssertFalse(before.isEmpty)
        HomeModel.pretend = { _ in [] }
        await model.load(filter: .movies, force: true)
        XCTAssertEqual(model.rows.filter { !$0.metas.isEmpty }.map(\.id), before)
        XCTAssertEqual(model.hero, hero)
        XCTAssertFalse(model.failed, "or the page with everything on it is replaced by a message")
        // The next visit asks again, and takes what is newer.
        HomeModel.pretend = { self.titles($0 + "new") }
        await model.load(filter: .movies)
        XCTAssertTrue(model.rows.first?.metas.first?.name.contains("new") == true)
    }

    func testNothingAtAllIsStillSaid() async {
        let model = HomeModel()
        HomeModel.pretend = { _ in [] }
        await model.load(filter: .movies)
        XCTAssertTrue(model.failed)
        XCTAssertFalse(model.isLoading)
    }

    func testAnotherPageDoesNotShowTheOldRows() async {
        let model = HomeModel()
        HomeModel.pretend = { self.titles($0) }
        await model.load(filter: .movies)
        HomeModel.pretend = { _ in [] }
        await model.load(filter: .series)
        XCTAssertTrue(model.rows.allSatisfy(\.metas.isEmpty))
        XCTAssertTrue(model.failed)
    }
}
