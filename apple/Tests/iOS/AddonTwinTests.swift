@testable import Harbor
import XCTest

/// The same addon set up twice on another device: two addresses on one server.
@MainActor
final class AddonTwinTests: XCTestCase {
    private var store: AddonStore { .shared }
    private let id = "test.twin." + UUID().uuidString.lowercased()
    private var held: [Addon] { store.addons.filter { $0.manifest.id == id } }
    private func address(_ setup: String) -> String { "https://twin.example/\(setup)/manifest.json" }
    private func sent(_ setups: [String]) -> [String: LinkValue] {
        CloudAddons.values(setups.map { CloudAddons.Entry(url: address($0)) }, builtIn: { _ in false })
    }
    private func wait(for count: Int) async {
        for _ in 0..<100 where held.count != count { try? await Task.sleep(for: .milliseconds(10)) }
    }

    override func setUp() async throws {
        let id = id
        AddonClient.pretend = { _ in AddonManifest(id: id, version: "1.0.0", name: "Twin", types: ["movie"], resources: [AddonResource(name: "stream")]) }
    }
    override func tearDown() async throws {
        AddonClient.pretend = nil
        for addon in held { store.remove(addon) }
    }

    func testBothSetUpsArrive() async {
        store.applySynced(sent(["one", "two"]))
        await wait(for: 2)
        XCTAssertEqual(Set(held.map(\.transportUrl)), [address("one"), address("two")])
        // Taken off there: only that one goes.
        store.applySynced([CloudAddons.family + CloudAddons.id(address("one")): .null])
        XCTAssertEqual(held.map(\.transportUrl), [address("two")])
    }

    /// Set up anew by hand, it still takes the place of the old one.
    func testSetUpAnewHereReplaces() async throws {
        _ = try await store.install(from: address("one"))
        _ = try await store.install(from: address("two"))
        XCTAssertEqual(held.map(\.transportUrl), [address("two")])
    }
}
