@testable import Harbor
import XCTest

/// Long lists over the real sync and a pretend GitHub: their files, and when `list|` may go out.
@MainActor
final class LongCloudTests: XCTestCase {
    @MainActor private final class GitHub {
        var gists: [String: [String: String]] = [:], made = 0, writes: [[String]] = [], dropsParts = false

        func answer(_ request: LocalServer.Request) -> (status: Int, body: String) {
            func text(_ value: Any) -> String { String(decoding: (try? JSONSerialization.data(withJSONObject: value)) ?? Data(), as: UTF8.self) }
            func whole(_ id: String) -> [String: Any] {
                ["id": id, "created_at": "2026-12-22T10:00:00Z", "files": gists[id]!.mapValues { ["content": $0, "truncated": false] as [String: Any] }]
            }
            var sent = (((try? JSONSerialization.jsonObject(with: request.body)) as? [String: Any])?["files"] as? [String: [String: String]] ?? [:]).compactMapValues { $0["content"] }
            if dropsParts { sent = sent.filter { !$0.key.hasPrefix("lists.") } }
            let path = request.path.split(separator: "?")[0], id = String(path.split(separator: "/").last ?? "")
            switch (request.method, path) {
            case ("GET", "/gists"): return (200, text(gists.keys.sorted().map(whole)))
            case ("POST", "/gists"):
                made += 1
                gists["gist\(made)"] = sent
                writes.append(sent.keys.sorted())
                return (201, text(whole("gist\(made)")))
            case ("GET", _) where gists[id] != nil: return (200, text(whole(id)))
            case ("PATCH", _) where gists[id] != nil:
                gists[id]!.merge(sent) { $1 }
                writes.append(sent.keys.sorted())
                return (200, text(whole(id)))
            default: return (404, "{}")
            }
        }
    }

    @MainActor private final class Device: CloudHome {
        var profiles = [CloudProfile(id: "me", name: "Test", color: 0, avatar: CloudProfile.plainAvatar, age: nil)]
        let firstID = "me", activeID = "me", ages = [7], firstCanBeKid = false, isSettling = false
        var asksWho = false, isAllowed = true
        func add(_ profile: CloudProfile) -> String? { nil }
        func update(_ profile: CloudProfile) {}
        func remove(_ id: String) {}
        func openSealed() -> (book: LinkBook, table: LinkTable)? { nil }
        func closeSealed(news: Bool) {}

        var titles: [String]?, book = LinkBook(), kept: Data?, sync: CloudSync!
        lazy var table: LinkTable = {
            @MainActor func row(_ id: String) -> LinkValue { LinkSync.listRow(id: id, type: "movie", name: "The Name of the Film \(id)", poster: "https://images.metahub.space/poster/medium/\(id)/img") }
            var line = LinkLine(key: "list|", read: { [unowned self] in
                guard let titles else { return [:] }
                let rows = titles.prefix(500).map(row), count = LinkSync.listCount(rows)
                var out: [String: LinkValue] = ["name": .string("Mine"), "items": .array(Array(rows.prefix(count)))]
                if count < titles.count { out["more"] = .bool(true) }
                return ["list|a": .object(out)]
            }, write: { [unowned self] in
                guard let value = $0["list|a"] else { return }
                titles = value["items"] == nil ? nil : LinkSync.listRows(value).map(\.id)
            }).joined { [unowned self] _ in titles.map(Set.init) }
            line.whole = { [unowned self] _ in titles.map { ids in LinkWhole(name: "Mine", ids: ids) { Dictionary(uniqueKeysWithValues: ids.map { ($0, row($0)) }) } } }
            line.place = { [unowned self] _, new in titles = new.items(titles ?? [], id: { $0 }) { id, _ in id } }
            return LinkTable([line])
        }()
        func openChoices() -> (book: LinkBook, table: LinkTable, allowed: (String) -> Bool)? {
            LinkSync.look(book, table, now: LinkSync.now)
            return (book, table, { [unowned self] _ in isAllowed })
        }
        func closeChoices(news: Bool) {}
        func start(_ root: String) throws {
            kept = kept ?? Data(#"{"account":{"login":"tester"},"map":{},"removed":[],"leftMain":false}"#.utf8)
            var key: Data?
            sync = CloudSync(self, github: try XCTUnwrap(CloudGitHub(pretend: root)),
                             keeper: CloudKeeper(load: { [unowned self] in kept }, save: { [unowned self] in kept = $0 }, token: { "pretend" }, setToken: { _ in }, sealKey: { key }, setSealKey: { key = $0 }))
        }
    }

    private let github = GitHub()
    private var server: LocalServer!, devices: [Device] = []

    override func setUp() async throws {
        let github = github
        server = try await LocalServer { await github.answer($0) }
    }
    override func tearDown() async throws { devices.forEach { $0.sync.signOut() }; server.stop() }

    private func device(_ titles: Int? = nil) throws -> Device {
        let new = Device()
        new.titles = titles.map { (0..<$0).map { "t\($0)" } }
        try new.start(server.root)
        devices.append(new)
        return new
    }
    private func sync(_ device: Device, _ times: Int = 1) async {
        for _ in 0..<times {
            device.sync.sync()
            for _ in 0..<600 { try? await Task.sleep(for: .milliseconds(20)); if !device.sync.isSyncing { break } }
            XCTAssertFalse(device.sync.isSyncing)
        }
    }
    private var files: [String: String] { github.gists["gist1"] ?? [:] }
    private var parts: [String: String] { files.filter { $0.key.hasPrefix("lists.") } }
    private func short() -> LinkValue? { files.values.compactMap { LinkValue(data: Data($0.utf8))?["items"]?["list|a"] }.first }

    func testAllOfALongListGoesToTheOtherDevice() async throws {
        let one = try device(700), two = try device()
        await sync(one)
        XCTAssertFalse(parts.isEmpty)
        XCTAssertNil(short(), "a new file: the short form waits until the parts were seen there")
        await sync(one)
        XCTAssertNotNil(short())
        await sync(two)
        XCTAssertEqual(two.titles, one.titles)
        two.titles!.removeAll { ["t3", "t650"].contains($0) }
        two.titles!.insert("new", at: 600)
        await sync(two)
        await sync(one)
        XCTAssertEqual(one.titles, two.titles)
        XCTAssertEqual(one.titles?.count, 699)
        let writes = github.writes.count
        await sync(one)
        await sync(two)
        XCTAssertEqual(github.writes.count, writes, "nothing new, nothing written")
        XCTAssertTrue(parts.values.allSatisfy { $0.utf8.count <= LongFiles.room })
    }
    func testAShortListHasNoFiles() async throws {
        let one = try device(100)
        await sync(one, 2)
        XCTAssertNotNil(short())
        XCTAssertTrue(parts.isEmpty)
    }

    /// A server that says it is another day would leave the whole app with that clock: in the next test every removal would wait for its day.
    func testAMadeUpTimeEndsWithItsServer() async throws {
        server.date = Date(timeIntervalSinceNow: -94 * 86_400)
        await sync(try device(3))
        XCTAssertLessThan(LinkClock.real(0), 0, "heard")
        server.stop()
        XCTAssertEqual(LinkClock.real(0), 0)
    }

    func testNothingLeavesADeviceWhoseSyncIsOff() async throws {
        let one = try device(700)
        one.sync.signOut()
        await sync(one)
        XCTAssertEqual(github.made, 0)
        XCTAssertTrue(github.writes.isEmpty)
    }
    func testNothingThatMayNotLeave() async throws {
        let one = try device(700)
        one.isAllowed = false
        await sync(one, 2)
        XCTAssertTrue(parts.isEmpty)
        XCTAssertNil(short())
    }

    /// The parts didn't get there: older versions keep what they have to read.
    func testTheShortFormWaitsForTheParts() async throws {
        let one = try device(700)
        await sync(one, 2)
        let before = short(), held = parts
        github.dropsParts = true
        one.titles!.removeFirst(40)
        await sync(one)
        XCTAssertEqual(short(), before)
        XCTAssertEqual(parts, held)
        github.dropsParts = false
        await sync(one)
        XCTAssertNotEqual(short(), before)
        let two = try device()
        await sync(two)
        XCTAssertEqual(two.titles, one.titles)
    }

    /// A file that isn't listed may only be late. It is made anew after three rounds without it, over a day.
    func testAFileThatIsMissing() async throws {
        let one = try device(700), two = try device()
        await sync(one, 2)
        await sync(two)
        let name = try XCTUnwrap(parts.keys.first), text = parts[name], before = short()
        github.gists["gist1"]![name] = nil
        one.titles!.removeFirst(3)
        await sync(one, 5)
        XCTAssertNil(files[name], "not a day yet")
        XCTAssertEqual(short(), before, "and what it lacks isn't known")
        // It was late.
        github.gists["gist1"]![name] = text
        await sync(one)
        await sync(two)
        XCTAssertEqual(two.titles, one.titles)
        XCTAssertEqual(two.titles?.count, 697)

        github.gists["gist1"]![name] = nil
        await sync(one, 4)
        XCTAssertNil(files[name])
        try age(one)
        await sync(one)
        XCTAssertNotNil(files[name], "gone for good")
        await sync(two)
        XCTAssertEqual(two.titles?.count, 697)
    }
    /// A day passes for the file that is missing.
    private func age(_ device: Device) throws {
        var raw = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(device.kept)) as? [String: Any]), changed = 0
        func aged(_ value: Any) -> Any {
            if var row = value as? [String: Any] {
                if let since = row["since"] as? Double, row["rounds"] != nil { row["since"] = since - 90_000_000; changed += 1; return row }
                return row.mapValues(aged)
            }
            return (value as? [Any])?.map(aged) ?? value
        }
        raw = aged(raw) as! [String: Any]
        XCTAssertEqual(changed, 1)
        device.kept = try JSONSerialization.data(withJSONObject: raw)
        try device.start(server.root)
    }

    func testAFileThatCannotBeReadIsNotWrittenOver() async throws {
        let one = try device(700)
        await sync(one, 2)
        let name = try XCTUnwrap(parts.keys.first), before = short()
        github.gists["gist1"]![name] = "{\"half"
        one.titles!.removeFirst(3)
        await sync(one, 4)
        XCTAssertEqual(files[name], "{\"half")
        XCTAssertEqual(short(), before)
        XCTAssertEqual(one.titles?.count, 697)
    }

    /// Another account, or the file was made anew: what was seen before counts no more.
    func testANewGistGetsEverything() async throws {
        let one = try device(700)
        await sync(one, 2)
        github.gists = [:]
        await sync(one, 2)
        XCTAssertEqual(github.made, 2)
        XCTAssertFalse((github.gists["gist2"] ?? [:]).filter { $0.key.hasPrefix("lists.") }.isEmpty)
        XCTAssertEqual(one.titles?.count, 700)
    }
}
