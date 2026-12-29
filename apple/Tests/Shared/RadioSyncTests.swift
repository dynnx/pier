@testable import Harbor
import XCTest

/// Radio favorites between two devices of one person, through a pretend GitHub.
@MainActor
final class RadioSyncTests: XCTestCase {
    @MainActor private final class Device: CloudHome {
        var profiles = [CloudProfile(id: "me", name: "Test", color: 0, avatar: CloudProfile.plainAvatar, age: nil)]
        let firstID = "me", activeID = "me", ages = [7], firstCanBeKid = false, isSettling = false
        var asksWho = false, book = StationBook(), canBeRead = true, canBeSaved = true, sync: CloudSync!
        private let choices = LinkBook(), table = LinkTable([])
        func add(_ profile: CloudProfile) -> String? { nil }
        func update(_ profile: CloudProfile) {}
        func remove(_ id: String) {}
        func openChoices() -> (book: LinkBook, table: LinkTable, allowed: (String) -> Bool)? { (choices, table, { _ in true }) }
        func closeChoices(news: Bool) {}
        func openSealed() -> (book: LinkBook, table: LinkTable)? { nil }
        func closeSealed(news: Bool) {}
        func openStations() -> StationBook? { canBeRead ? book : nil }
        func closeStations(_ stations: StationBook) -> Bool { if canBeSaved { book = stations }; return canBeSaved }

        init(_ root: String) throws {
            var kept: Data? = Data(#"{"account":{"login":"tester"},"map":{},"removed":[],"leftMain":false}"#.utf8), key: Data?
            sync = CloudSync(self, github: try XCTUnwrap(CloudGitHub(pretend: root)),
                             keeper: CloudKeeper(load: { kept }, save: { kept = $0 }, token: { "pretend" }, setToken: { _ in }, sealKey: { key }, setSealKey: { key = $0 }))
        }
        var names: [String] { book.favorites.map(\.name).sorted() }
    }

    private let github = CloudGistTests.GitHub()
    private var server: LocalServer!, devices: [Device] = []
    override func setUp() async throws {
        let github = github
        server = try await LocalServer { await github.answer($0) }
    }
    override func tearDown() async throws { devices.forEach { $0.sync.signOut() }; server.stop() }

    private func device() throws -> Device { let new = try Device(server.root); devices.append(new); return new }
    private func sync(_ all: Device...) async {
        for device in all {
            device.sync.sync()
            for _ in 0..<600 { try? await Task.sleep(for: .milliseconds(20)); if !device.sync.isSyncing { break } }
            XCTAssertFalse(device.sync.isSyncing)
        }
    }
    private func station(_ n: Int) -> Station {
        Station(id: String(format: "00000000-0000-4000-8000-%012d", n), name: "Harbor \(n)", url: "https://stream.example/\(n)?key=private", country: "DE", tags: ["jazz"])
    }
    private var clock = Date().timeIntervalSince1970 * 1000 - 100_000
    private func press(_ device: Device, _ n: Int) { clock += 1000; device.book.toggle(station(n), now: clock) }
    private var own: String? { github.gists["gist1"]?.first { $0.key.hasPrefix("own.") }?.value }

    func testFavoritesGoBothWaysAndComeOff() async throws {
        let one = try device(), two = try device()
        press(one, 1); press(two, 2)
        await sync(one, two, one)
        XCTAssertEqual(one.names, ["Harbor 1", "Harbor 2"]); XCTAssertEqual(two.names, one.names)
        XCTAssertEqual(two.book.favorites.first { $0.name == "Harbor 1" }?.url, "", "where it plays is asked of the directory")
        XCTAssertFalse(try XCTUnwrap(own).contains("private"))
        press(two, 1)
        await sync(two, one)
        XCTAssertEqual(one.names, ["Harbor 2"])
        press(one, 1)
        await sync(one, two)
        XCTAssertEqual(two.names, ["Harbor 1", "Harbor 2"])
        let writes = github.writes
        await sync(one, two, one)
        XCTAssertEqual(github.writes, writes, "nothing new, nothing sent")
    }

    func testWhatCouldntBeReadOrSavedTakesNothingAway() async throws {
        let one = try device(), two = try device()
        press(one, 1)
        await sync(one)
        two.canBeRead = false
        await sync(two)
        two.canBeRead = true; two.canBeSaved = false
        press(two, 2)
        await sync(two, one)
        XCTAssertEqual(one.names, ["Harbor 1"])
        two.canBeSaved = true
        await sync(two, one)
        XCTAssertEqual(one.names, ["Harbor 1", "Harbor 2"])
    }

    /// GitHub gone in the middle, and a device with a Pier from before the radio.
    func testNoConnectionAndAnOlderPier() async throws {
        let one = try device(), two = try device(), old = try device()
        press(one, 1)
        await sync(one, two)
        github.isDown = true
        press(two, 1); press(two, 3)
        await sync(two)
        github.isDown = false
        old.canBeRead = false
        let before = own
        await sync(old)
        XCTAssertEqual(own, before)
        await sync(two, one)
        XCTAssertEqual(one.names, ["Harbor 3"])
    }

    /// The computer keeps other things of a person in the same file.
    func testTheRestOfTheFileStays() async throws {
        let one = try device()
        press(one, 1)
        await sync(one)
        let name = try XCTUnwrap(github.gists["gist1"]?.keys.first { $0.hasPrefix("own.") })
        var file = try XCTUnwrap(LinkValue(data: Data(XCTUnwrap(own).utf8))?.object), items = try XCTUnwrap(file["items"]?.object)
        items["rate|tt1"] = .object(["at": .number(LinkSync.now - 5), "v": .object(["rating": .number(8)])])
        file["items"] = .object(items)
        github.gists["gist1"]?[name] = String(decoding: try JSONEncoder().encode(LinkValue.object(file)), as: UTF8.self)
        press(one, 2)
        await sync(one)
        XCTAssertTrue(try XCTUnwrap(own).contains("rate|tt1"))
        XCTAssertEqual(LinkValue(data: Data(try XCTUnwrap(own).utf8))?["items"]?.object?.keys.filter { $0.hasPrefix("radio|") }.count, 2)
    }
}
