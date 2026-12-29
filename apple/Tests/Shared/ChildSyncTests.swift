@testable import Harbor
import XCTest

/// A child's profile that was deleted or loosened on another device (BUG 603). Two and three devices share one made-up account.
@MainActor
final class ChildSyncTests: XCTestCase {
    /// One gist that everybody reads and writes.
    @MainActor private final class Account {
        var files: [String: String]?, writes = 0
        func answer(_ request: LocalServer.Request) -> (status: Int, body: String) {
            func text(_ value: Any) -> String { String(decoding: (try? JSONSerialization.data(withJSONObject: value)) ?? Data(), as: UTF8.self) }
            func whole() -> [String: Any] {
                ["id": "gist1", "created_at": "2026-12-22T10:00:00Z", "files": (files ?? [:]).mapValues { ["content": $0, "truncated": false] as [String: Any] }]
            }
            let sent = ((try? JSONSerialization.jsonObject(with: request.body)) as? [String: Any])?["files"] as? [String: [String: String]] ?? [:]
            switch request.method {
            case "GET" where request.path.hasPrefix("/gists?"): return (200, text(files == nil ? [] : [whole()]))
            case "GET" where files != nil: return (200, text(whole()))
            case "POST": files = sent.compactMapValues { $0["content"] }; return (201, text(whole()))
            case "PATCH":
                writes += 1
                for (name, file) in sent { files?[name] = file["content"] }
                return (200, text(whole()))
            default: return (404, "{}")
            }
        }
        var people: [String: LinkItem] {
            get { LinkSync.items(LinkValue(data: Data((files?[CloudFile.rosterName] ?? "{}").utf8))?["items"], now: LinkSync.now) }
            set {
                guard var raw = LinkValue(data: Data((files?[CloudFile.rosterName] ?? "{}").utf8))?.object else { return XCTFail("no file") }
                raw["items"] = LinkSync.value(newValue)
                files?[CloudFile.rosterName] = String(decoding: LinkValue.object(raw).data, as: UTF8.self)
            }
        }
    }
    @MainActor private final class Device: CloudHome {
        var profiles: [CloudProfile], activeID = "me", pins: Set<String> = []
        let firstID = "me", ages = [3, 5, 7, 9, 12], isSettling = false, deviceName: String
        var firstCanBeKid = false, asksWho = false
        var sync: CloudSync!
        var kept: Data?

        init(_ name: String, _ root: String, _ others: [CloudProfile] = [], pin: Bool = false) throws {
            deviceName = name
            profiles = [CloudProfile(id: "me", name: "Alex", color: 0, avatar: CloudProfile.plainAvatar, age: nil)] + others
            if pin { pins = ["me"] }
            kept = Data(#"{"account":{"login":"tester"},"map":{},"removed":[],"leftMain":false}"#.utf8)
            sync = CloudSync(self, github: try XCTUnwrap(CloudGitHub(pretend: root)),
                             keeper: CloudKeeper(load: { [unowned self] in kept }, save: { [unowned self] in kept = $0 }, token: { "pretend" }, setToken: { _ in }))
        }
        func add(_ profile: CloudProfile) -> String? {
            var new = profile
            new.id = UUID().uuidString
            profiles.append(new)
            return new.id
        }
        func update(_ profile: CloudProfile) { if let i = profiles.firstIndex(where: { $0.id == profile.id }) { profiles[i] = profile } }
        func remove(_ id: String) { profiles.removeAll { $0.id == id }; sync.profileDeleted(id) }
        func keepsChild(_ id: String) -> Bool { !pins.isEmpty }
        func holdsPin(of id: String) -> Bool { pins.contains(id) }
        func openChoices() -> (book: LinkBook, table: LinkTable, allowed: (String) -> Bool)? { nil }
        func closeChoices(news: Bool) {}
        func openSealed() -> (book: LinkBook, table: LinkTable)? { nil }
        func closeSealed(news: Bool) {}

        // What a person does here
        func named(_ name: String) -> CloudProfile? { profiles.first { $0.name == name } }
        /// Once she has another name.
        var kimID: String?
        var kim: CloudProfile? { kimID.map { id in profiles.first { $0.id == id } } ?? named("Kim") }
        func delete(_ name: String, with grownUp: String?) {
            guard let id = named(name)?.id else { return XCTFail("no \(name)") }
            sync.childChanges(id, with: grownUp)
            remove(id)
        }
        func setAge(_ age: Int?, with grownUp: String?) {
            guard var new = kim else { return XCTFail("no Kim") }
            new.age = age
            sync.childChanges(new.id, with: grownUp)
            update(new)
        }
    }

    private let account = Account()
    private var server: LocalServer!
    private var here: Device!, there: Device!

    private static let kim = CloudProfile(id: "kim", name: "Kim", color: 1, avatar: CloudProfile.plainAvatar, age: 7)

    /// `here` has Kim and a PIN, `there` got both people from the account.
    override func setUp() async throws {
        let account = account
        server = try await LocalServer { await account.answer($0) }
        here = try Device("This iPad", server.root, [Self.kim], pin: true)
        there = try Device("Sam's phone", server.root)
        try await here.sync.round()
        try await rounds(1)
        XCTAssertEqual(there.kim?.age, 7)
    }
    override func tearDown() async throws {
        for device in [here, there] { device?.sync.signOut() }
        server.stop()
    }
    private func rounds(_ n: Int) async throws {
        for _ in 0..<n { for device in [there!, here!, there!] { try await device.sync.round() } }
    }
    /// Three more rounds in which nobody writes.
    private func rests(_ line: UInt = #line) async throws {
        try await rounds(2)
        let writes = account.writes
        try await rounds(3)
        XCTAssertEqual(account.writes, writes, "somebody goes on writing", line: line)
    }

    func testRemovedWithoutAPinIsAskedWhereOneIs() async throws {
        there.delete("Kim", with: nil)
        try await there.sync.round()
        try await here.sync.round()
        XCTAssertEqual(here.kim?.age, 7)
        XCTAssertEqual(here.sync.questions.map(\.text), ["Kim was removed on Sam's phone. Remove it here too?"])
        try await rests()
        XCTAssertNil(there.kim, "nothing is told before it is answered")
        XCTAssertEqual(here.sync.questions.count, 1)
    }
    func testRemovedWhileTheChildWatches() async throws {
        here.activeID = here.kim!.id
        there.delete("Kim", with: nil)
        try await rounds(2)
        XCTAssertEqual(here.sync.questions.count, 1)
        here.activeID = "me"
        try await rests()
        XCTAssertNotNil(here.kim)
        XCTAssertNil(there.kim)
    }
    func testKeepBringsItBackEverywhere() async throws {
        there.delete("Kim", with: nil)
        try await rounds(1)
        here.sync.keep(try XCTUnwrap(here.sync.questions.first))
        XCTAssertEqual(here.sync.questions, [])
        try await rounds(2)
        XCTAssertEqual(there.kim?.age, 7)
        XCTAssertNotNil(here.kim)
        try await rests()
    }
    func testRemoveIsNotAskedOnAThirdDevice() async throws {
        let third = try Device("Old tablet", server.root, pin: true)
        defer { third.sync.signOut() }
        try await third.sync.round()
        XCTAssertNotNil(third.kim)
        there.delete("Kim", with: nil)
        try await rounds(1)
        try await third.sync.round()
        XCTAssertEqual(third.sync.questions.count, 1)
        here.sync.use(try XCTUnwrap(here.sync.questions.first), with: "me")
        XCTAssertNil(here.kim)
        try await rounds(1)
        try await third.sync.round()
        XCTAssertEqual(third.sync.questions, [])
        XCTAssertNil(third.kim)
        try await rests()
    }
    func testRemovedWithAPinThatIsKnownHere() async throws {
        there.pins = ["me"]
        there.delete("Kim", with: "me")
        try await rounds(1)
        XCTAssertNil(here.kim)
        XCTAssertEqual(here.sync.questions, [])
        try await rests()
    }
    /// The PIN was given for somebody who has none here.
    func testSomebodyElsesPinDoesNotCount() async throws {
        here.profiles.append(CloudProfile(id: "bo", name: "Bo", color: 2, avatar: CloudProfile.plainAvatar, age: nil))
        try await rounds(1)
        there.delete("Kim", with: there.named("Bo")!.id)
        try await rounds(1)
        XCTAssertNotNil(here.kim)
        XCTAssertEqual(here.sync.questions.count, 1)
    }
    func testNoPinAnywhereIsAsBefore() async throws {
        here.pins = []
        there.setAge(12, with: nil)
        try await rounds(1)
        XCTAssertEqual(here.kim?.age, 12)
        there.delete("Kim", with: nil)
        try await rounds(1)
        XCTAssertNil(here.kim)
        XCTAssertEqual(here.sync.questions, [])
    }
    func testAGrownUpOfTheSameNameIsSomebodyElse() async throws {
        there.delete("Kim", with: nil)
        there.profiles.append(CloudProfile(id: "new", name: "Kim", color: 3, avatar: CloudProfile.plainAvatar, age: nil))
        try await rounds(2)
        XCTAssertEqual(here.profiles.filter { $0.name == "Kim" }.map(\.age), [7, nil])
        XCTAssertEqual(here.sync.questions.count, 1)
        try await rests()
    }

    func testLooserLimits() async throws {
        for (age, text) in [(12 as Int?, "Kim's age limit was changed to 12 on Sam's phone. Do the same here?"), (nil, "Kim was made a grown-up's profile on Sam's phone. Do the same here?")] {
            there.setAge(age, with: nil)
            try await rounds(1)
            XCTAssertEqual(here.kim?.age, 7, text)
            XCTAssertEqual(here.sync.questions.map(\.text), [text])
            XCTAssertEqual(here.sync.questions.map(\.useTitle), ["Do the same"])
            try await rests()
            XCTAssertEqual(there.kim?.age, age)
            here.sync.keep(try XCTUnwrap(here.sync.questions.first))
            try await rounds(1)
            XCTAssertEqual(there.kim?.age, 7, "kept everywhere")
            try await rests()
        }
        there.setAge(12, with: nil)
        try await rounds(1)
        here.sync.use(try XCTUnwrap(here.sync.questions.first), with: "me")
        XCTAssertEqual(here.kim?.age, 12)
        try await rests()
        XCTAssertEqual([here.kim?.age, there.kim?.age], [12, 12])
        XCTAssertEqual(here.sync.questions, [])
    }
    func testStricterEndsTheQuestion() async throws {
        there.setAge(12, with: nil)
        try await rounds(1)
        XCTAssertEqual(here.sync.questions.count, 1)
        there.setAge(5, with: nil)
        try await rounds(1)
        XCTAssertEqual(here.kim?.age, 5)
        XCTAssertEqual(here.sync.questions, [])
        try await rests()
    }
    /// A PIN counts for one change. An older Pier, which writes no `by|`, then does the same again.
    func testAPinCountsOnce() async throws {
        there.pins = ["me"]
        there.setAge(12, with: "me")
        try await rounds(1)
        XCTAssertEqual(here.kim?.age, 12)
        let key = try XCTUnwrap(account.people.first { $0.value.v["name"]?.string == "Kim" }?.key)
        func old(_ age: Double) {
            var card = account.people[key]!.v.object!
            card["kid"] = .object(["age": .number(age)])
            account.people[key] = LinkItem(at: LinkSync.now + 5, v: .object(card))
        }
        old(7)
        try await rounds(1)
        XCTAssertEqual(here.kim?.age, 7)
        try await Task.sleep(for: .milliseconds(20))
        old(12)
        try await here.sync.round()
        XCTAssertEqual(here.kim?.age, 7)
        XCTAssertEqual(here.sync.questions.count, 1)
    }
    func testAnOlderPierIsNotNamed() async throws {
        let key = try XCTUnwrap(account.people.first { $0.value.v["name"]?.string == "Kim" }?.key)
        account.people[key] = LinkItem(at: LinkSync.now + 5, v: .null)
        try await here.sync.round()
        XCTAssertEqual(here.sync.questions.map(\.text), ["Kim was removed on another device. Remove it here too?"])
    }
    /// It would write the whole card, and so bring the profile back on every device.
    func testANewNameWaitsForTheAnswer() async throws {
        there.delete("Kim", with: nil)
        try await rounds(1)
        var new = try XCTUnwrap(here.kim)
        new.name = "Kimmy"
        here.update(new)
        try await rests()
        XCTAssertEqual(there.profiles.count, 1)
        here.sync.keep(try XCTUnwrap(here.sync.questions.first))
        try await rounds(1)
        XCTAssertEqual(there.named("Kimmy")?.age, 7)
    }
    /// With looser limits the card is still there, and must not put the old name back with every round.
    func testANewNameStaysWhileLimitsAreAsked() async throws {
        for (name, isUsed) in [("Kimmy", false), ("Kimberly", true)] {
            there.setAge(12, with: nil)
            try await rounds(1)
            var new = try XCTUnwrap(here.profiles.first { $0.id == "kim" })
            (new.name, new.color) = (name, isUsed ? 3 : 2)
            here.update(new)
            try await rests()
            XCTAssertEqual(here.named(name)?.color, new.color)
            XCTAssertNil(there.named(name))
            let question = try XCTUnwrap(here.sync.questions.first)
            if isUsed { here.sync.use(question, with: "me") } else { here.sync.keep(question) }
            try await rests()
            XCTAssertEqual(here.named(name)?.age, isUsed ? 12 : 7)
            XCTAssertEqual(there.named(name)?.age, isUsed ? 12 : 7)
            XCTAssertEqual(there.named(name)?.color, new.color)
            if !isUsed { there.kimID = there.named(name)?.id }
        }
    }
    func testForgottenInTheAccountMeansKeep() async throws {
        there.delete("Kim", with: nil)
        try await rounds(1)
        // Ninety days later.
        account.people = account.people.filter { !$0.value.v.isNull }
        var raw = try XCTUnwrap(LinkValue(data: XCTUnwrap(here.kept)))?.object ?? [:]
        XCTAssertNotNil(raw["roster"])
        let old = here!
        let items = account.people
        raw["roster"] = .string(LinkValue.object(["items": LinkSync.value(items), "marks": .object([:]), "lines": .array([.string("profile|")])]).data.base64EncodedString())
        old.kept = LinkValue.object(raw).data
        old.sync = CloudSync(old, github: try XCTUnwrap(CloudGitHub(pretend: server.root)),
                             keeper: CloudKeeper(load: { old.kept }, save: { old.kept = $0 }, token: { "pretend" }, setToken: { _ in }))
        for _ in 0..<100 where old.sync.questions.isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(old.sync.questions.count, 1, "still open after a restart")
        try await rounds(2)
        XCTAssertNotNil(here.kim)
        XCTAssertEqual(there.kim?.age, 7)
        XCTAssertEqual(here.sync.questions, [])
        try await rests()
    }
    /// With a clock months ahead, what was just said about a child elsewhere looked 90 days old (BUG 736).
    func testAFreshNoteStaysWhereTheClockIsAhead() async throws {
        let key = ChildMark.family + "somebody", ahead = 100 * 86_400.0
        // The clock is the whole app's: other tests go on with the right one.
        defer { LinkClock.hear(date: nil, reset: String(Date().timeIntervalSince1970), now: LinkSync.now) }
        server.date = Date(timeIntervalSinceNow: -ahead)
        account.people[key] = LinkItem(at: LinkSync.now - ahead * 1000, v: ChildMark(from: "Sam's phone", change: .gone, isAllowed: true, who: nil).value)
        try await rounds(2)
        XCTAssertEqual(account.people[key]?.v.isNull, false, "it was said just now")
        // The clock is right: it is as old as it looks.
        server.date = Date()
        try await rounds(2)
        XCTAssertNotEqual(account.people[key]?.v.isNull, false, "forgotten")
        try await rests()
    }
    func testSigningOutAndInWithAnOpenQuestion() async throws {
        there.delete("Kim", with: nil)
        try await rounds(1)
        here.sync.signOut()
        here.kept = Data(#"{"account":{"login":"tester"},"map":{},"removed":[],"leftMain":false}"#.utf8)
        here.sync = CloudSync(here, github: try XCTUnwrap(CloudGitHub(pretend: server.root)),
                              keeper: CloudKeeper(load: { [here] in here!.kept }, save: { [here] in here!.kept = $0 }, token: { "pretend" }, setToken: { _ in }))
        try await rounds(2)
        XCTAssertEqual(here.profiles.filter { $0.name == "Kim" }.count, 1)
        XCTAssertEqual(there.kim?.age, 7)
        XCTAssertEqual(here.sync.questions, [])
        try await rests()
    }
    /// A first profile that is a child's is never the grown-up everybody shares.
    func testAChildIsNotTheFirstPerson() async throws {
        let tv = try Device("TV", server.root)
        defer { tv.sync.signOut() }
        tv.firstCanBeKid = true
        tv.profiles[0].age = 7
        try await tv.sync.round()
        try await rounds(1)
        XCTAssertNil(here.named("Alex")?.age)
        XCTAssertEqual(tv.profiles.filter { $0.name == "Alex" }.map(\.age), [7, nil])
        XCTAssertEqual(tv.profiles[0].age, 7)
    }
    func testAFirstPinIsSaidOnceWhereAChildIs() async throws {
        there.sync.pinWasSet(for: "me")
        try await rounds(1)
        XCTAssertEqual(here.sync.pinNews.map(\.text), ["A PIN was set for Alex on Sam's phone."])
        XCTAssertEqual(there.sync.pinNews, [])
        here.sync.noted(try XCTUnwrap(here.sync.pinNews.first))
        try await rests()
        XCTAssertEqual(here.sync.pinNews, [])
        // Whoever joins later isn't told what is long known.
        let new = try Device("New", server.root)
        defer { new.sync.signOut() }
        try await new.sync.round()
        try await new.sync.round()
        XCTAssertEqual(new.sync.pinNews, [])
    }
}
