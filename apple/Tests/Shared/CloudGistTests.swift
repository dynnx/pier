@testable import Harbor
import XCTest

/// The sync file on a pretend GitHub: there is only ever one.
@MainActor
final class CloudGistTests: XCTestCase {
    @MainActor final class GitHub {
        var gists: [String: [String: String]] = [:], made = 0, writes = 0, makingTakes = 0.0
        /// The list leaves everything out, or says nothing about what a gist holds.
        var listIsEmpty = false, listIsVague = false, isDown = false

        func answer(_ request: LocalServer.Request) async -> (status: Int, body: String) {
            if isDown { return (503, "{}") }
            func text(_ value: Any) -> String { String(decoding: (try? JSONSerialization.data(withJSONObject: value)) ?? Data(), as: UTF8.self) }
            func whole(_ id: String) -> [String: Any] {
                ["id": id, "created_at": "2026-12-22T10:00:00Z", "files": gists[id]!.mapValues { ["content": $0, "truncated": false] as [String: Any] }]
            }
            let sent = ((try? JSONSerialization.jsonObject(with: request.body)) as? [String: Any])?["files"] as? [String: [String: String]] ?? [:]
            let path = request.path.split(separator: "?")[0], id = String(path.split(separator: "/").last ?? "")
            switch (request.method, path) {
            case ("GET", "/gists"):
                if listIsEmpty { return (200, "[]") }
                return (200, text(gists.keys.sorted().map { listIsVague ? ["id": $0, "created_at": "2026-12-22T10:00:00Z"] : whole($0) }))
            case ("POST", "/gists"):
                if makingTakes > 0 { try? await Task.sleep(for: .seconds(makingTakes)) }
                made += 1
                gists["gist\(made)"] = sent.compactMapValues { $0["content"] }
                return (201, text(whole("gist\(made)")))
            case ("GET", _) where gists[id] != nil: return (200, text(whole(id)))
            case ("PATCH", _) where gists[id] != nil:
                writes += 1
                for (name, file) in sent { gists[id]?[name] = file["content"] }
                return (200, text(whole(id)))
            default: return (404, "{}")
            }
        }
    }
    @MainActor private final class Home: CloudHome {
        var profiles = [CloudProfile(id: "me", name: "Test", color: 0, avatar: CloudProfile.plainAvatar, age: nil)]
        let firstID = "me", activeID = "me", ages = [7], firstCanBeKid = false, isSettling = false
        var asksWho = false
        func add(_ profile: CloudProfile) -> String? { nil }
        func update(_ profile: CloudProfile) {}
        func remove(_ id: String) {}
        func openChoices() -> (book: LinkBook, table: LinkTable, allowed: (String) -> Bool)? { nil }
        func closeChoices(news: Bool) {}
        func openSealed() -> (book: LinkBook, table: LinkTable)? { nil }
        func closeSealed(news: Bool) {}
    }

    private let github = GitHub(), home = Home()
    private var server: LocalServer!
    private var sync: CloudSync!

    override func setUp() async throws {
        let github = github
        server = try await LocalServer { await github.answer($0) }
        var kept: Data? = Data(#"{"account":{"login":"tester"},"map":{},"removed":[],"leftMain":false}"#.utf8), key: Data?
        sync = CloudSync(home, github: try XCTUnwrap(CloudGitHub(pretend: server.root)),
                         keeper: CloudKeeper(load: { kept }, save: { kept = $0 }, token: { "pretend" }, setToken: { _ in }, sealKey: { key }, setSealKey: { key = $0 }))
        XCTAssertTrue(sync.isSignedIn)
    }
    override func tearDown() async throws { sync.signOut(); server.stop() }

    private func settle() async {
        for _ in 0..<600 { try? await Task.sleep(for: .milliseconds(50)); if !sync.isSyncing, !sync.isUnlocking { return } }
        XCTFail("still busy")
    }

    // The passphrase is set while the first sync is still making the file.
    func testPassphraseDuringTheFirstSyncMakesOneFile() async {
        github.makingTakes = 1
        sync.sync()
        try? await Task.sleep(for: .milliseconds(400))
        sync.unlock("correct horse battery")
        await settle()
        XCTAssertEqual(github.made, 1)
        XCTAssertEqual(sync.sealState, .ready)
        XCTAssertNotNil(github.gists["gist1"]?[CloudSeal.checkName])
    }
    func testNewPassphraseDuringTheFirstSyncMakesOneFile() async {
        github.makingTakes = 1
        sync.sync()
        try? await Task.sleep(for: .milliseconds(400))
        sync.startOver("correct horse battery")
        await settle()
        XCTAssertEqual(github.made, 1)
        XCTAssertEqual(sync.sealState, .ready)
    }
    // The other way round: a sync is asked for while setting the passphrase makes the file.
    func testSyncWhileThePassphraseMakesTheFile() async {
        github.makingTakes = 1
        sync.unlock("correct horse battery")
        try? await Task.sleep(for: .milliseconds(400))
        sync.sync()
        await settle()
        XCTAssertEqual(github.made, 1)
        XCTAssertEqual(sync.sealState, .ready)
    }
    func testPassphraseBeforeAnySync() async {
        sync.unlock("correct horse battery")
        await settle()
        XCTAssertEqual(github.made, 1)
        XCTAssertEqual(sync.sealState, .ready)
    }

    /// One wrong passphrase, then the right one while GitHub can't be reached (BUG 910).
    func testAPassphraseNobodyCouldCheckIsNotCalledWrong() async throws {
        let seal = try XCTUnwrap(CloudSeal(passphrase: "correct horse battery", salt: CloudSeal.newSalt(), rounds: CloudSeal.standardRounds))
        github.gists["old"] = [CloudFile.rosterName: CloudFile().text, CloudSeal.checkName: try XCTUnwrap(seal.checkText)]
        sync.unlock("wrong horse battery")
        await settle()
        XCTAssertEqual(sync.sealState, .wrong)
        github.isDown = true
        sync.unlock("correct horse battery")
        await settle()
        XCTAssertEqual(sync.sealState, .locked)
        XCTAssertNotNil(sync.problem)
        github.isDown = false
        sync.unlock("correct horse battery")
        await settle()
        XCTAssertEqual(sync.sealState, .ready)
    }

    func testAListWithoutFilesIsNoEmptyList() async {
        github.gists["old"] = [CloudFile.rosterName: CloudFile().text]
        github.listIsVague = true
        sync.sync()
        await settle()
        XCTAssertEqual(github.made, 0)
        XCTAssertEqual(github.writes, 0)
        XCTAssertNotNil(sync.problem)
    }
    func testAnEmptyListDoesNotReplaceTheKnownFile() async {
        sync.sync()
        await settle()
        XCTAssertEqual(github.made, 1)
        github.listIsEmpty = true
        sync.sync()
        await settle()
        XCTAssertEqual(github.made, 1)
        XCTAssertNil(sync.problem)
    }
    func testAFileThatIsReallyGoneIsMadeAgain() async {
        sync.sync()
        await settle()
        github.gists = [:]
        sync.sync()
        await settle()
        XCTAssertEqual(github.made, 2)
    }
}
