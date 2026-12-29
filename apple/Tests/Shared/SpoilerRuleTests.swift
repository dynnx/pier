@testable import Harbor
import XCTest

final class SpoilerRuleTests: XCTestCase {
    private let all = SpoilerRule(isOn: true, names: true, stories: true)

    func testNewEpisodesAreCovered() {
        let new = SpoilerRule.isNew(watched: false, fraction: 0)
        XCTAssertTrue(all.hidesPicture(isNew: new))
        XCTAssertEqual(all.name("The one who dies", episode: 5, isNew: new), "Episode 5")
        XCTAssertEqual(all.name("The one who dies", episode: nil, isNew: new), "Episode")
        XCTAssertNil(all.name("The one who dies", isNew: new))
        XCTAssertNil(all.story("He dies.", isNew: new))
    }

    func testWatchedStartedAndPlayingOnesAreNot() {
        for new in [SpoilerRule.isNew(watched: true, fraction: 0), SpoilerRule.isNew(watched: false, fraction: 0.02),
                    SpoilerRule.isNew(watched: false, fraction: 0, isCurrent: true)] {
            XCTAssertFalse(all.hidesPicture(isNew: new))
            XCTAssertEqual(all.name("Name", episode: 5, isNew: new), "Name")
            XCTAssertEqual(all.story("Story", isNew: new), "Story")
        }
    }

    /// Only the pictures, as it was before there were more switches; and nothing at all with the first one off.
    func testTheSwitches() {
        let pictures = SpoilerRule(isOn: true)
        XCTAssertTrue(pictures.hidesPicture(isNew: true))
        XCTAssertEqual(pictures.name("Name", episode: 5, isNew: true), "Name")
        XCTAssertEqual(pictures.story("Story", isNew: true), "Story")
        let off = SpoilerRule(isOn: false, names: true, stories: true)
        XCTAssertFalse(off.hidesPicture(isNew: true))
        XCTAssertEqual(off.name("Name", episode: 5, isNew: true), "Name")
        XCTAssertEqual(off.story("Story", isNew: true), "Story")
        XCTAssertNil(off.story("", isNew: true))
    }
}
