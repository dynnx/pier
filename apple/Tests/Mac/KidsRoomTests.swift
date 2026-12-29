import XCTest

/// Watch Together and a child's profile.
@MainActor
final class KidsRoomTests: XCTestCase {
    private var store: TogetherStore { .shared }

    override func setUp() async throws { enter(nil) }
    override func tearDown() async throws { enter(nil); store.leave() }

    private func enter(_ kid: KidSettings?) {
        ProfileStore.shared.active = Profile(kid: kid)
        NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
    }
    private func ask(_ view: String) {
        store.client.onEvent?(.summon(from: "someone", name: "Sam", TogetherSummonTarget(json: ["view": view])!, at: 0))
    }

    func testARoomDoesNotGoAlongIntoAChildsProfile() {
        store.createRoom()
        ask("addons")
        store.isPresented = true
        store.destination = .addons
        XCTAssertNotNil(store.incomingSummon)
        enter(KidSettings())
        XCTAssertFalse(store.isInRoom)
        XCTAssertFalse(store.isPresented)
        XCTAssertNil(store.incomingSummon)
        XCTAssertNil(store.destination)
    }

    /// The sync only changes the profile: no other one takes over.
    func testAProfileThatBecomesAChildsLeavesTheRoom() async throws {
        store.createRoom()
        store.isPresented = true
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertTrue(store.isInRoom)
        ProfileStore.shared.active = Profile(kid: KidSettings())
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertFalse(store.isInRoom)
        XCTAssertFalse(store.isPresented)
    }

    func testAChildIsNotAskedToOpenAnything() {
        enter(KidSettings())
        store.createRoom()
        ask("addons")
        XCTAssertNil(store.incomingSummon)
        XCTAssertTrue(store.handleDeepLink(URL(string: "harbor://together?harbor-room=ABCDEFGH")!))
        XCTAssertFalse(store.isPresented)
    }

    func testARoomStaysWhenAnotherGrownUpTakesOver() {
        store.createRoom()
        enter(nil)
        XCTAssertTrue(store.isInRoom)
        ask("addons")
        XCTAssertNotNil(store.incomingSummon)
    }
}
