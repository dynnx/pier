import XCTest
@testable import Harbor

@MainActor
final class MangaPasswordTests: XCTestCase {
    private final class Box { var all: [String: String] = [:] }
    private let first = ProfileSpace(id: ProfileSpace.firstID), kim = ProfileSpace(id: "kim")

    private func passwords(_ space: ProfileSpace, _ box: Box, others: [ProfileSpace] = []) -> MangaPasswords {
        MangaPasswords(space: space, read: { box.all[$0] }, write: { box.all[$0] = $1 }, others: { _ in others })
    }

    func testRemovingAServerLeavesTheOtherProfilesTheirPassword() {
        let box = Box()
        // From before each profile had its own.
        box.all["server"] = "one"
        XCTAssertEqual(passwords(kim, box).get("server"), "one")
        passwords(kim, box).set(nil, for: "server")
        XCTAssertEqual(passwords(first, box).get("server"), "one")
        passwords(first, box, others: [kim]).set(nil, for: "server")
        XCTAssertNil(passwords(first, box).get("server"))
        XCTAssertEqual(passwords(kim, box).get("server"), "one")
    }

    func testAPasswordChangedInOneProfileIsNotChangedInAnother() {
        let box = Box()
        passwords(first, box).set("one", for: "server")
        passwords(kim, box).set("two", for: "server")
        XCTAssertEqual(passwords(first, box).get("server"), "one")
        passwords(first, box, others: [kim]).set("three", for: "server")
        XCTAssertEqual(passwords(kim, box).get("server"), "two")
        XCTAssertEqual(passwords(first, box).get("server"), "three")
    }
}
