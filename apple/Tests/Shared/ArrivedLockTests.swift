@testable import Harbor
import XCTest

/// A grown-up's profile that has a PIN arrives locked on another device (BUG 547, part B). Two devices and an older one share a
/// made-up account, and the time is the one the server says.
@MainActor
final class ArrivedLockTests: XCTestCase {
    /// A yes that comes after Pier went to the background lets in nobody who comes back.
    func testAYesFromBeforeLetsNobodyInAfterwards() {
        var visit = LockVisit()
        let before = visit.now
        XCTAssertTrue(visit.lets(.open, askedIn: before))
        XCTAssertFalse(visit.lets(.waiting, askedIn: before))
        visit.change(isAway: true)
        XCTAssertFalse(visit.lets(.open, askedIn: before), "it came while Pier was away")
        XCTAssertFalse(visit.lets(.open, askedIn: visit.now), "asked for while Pier was away")
        visit.change(isAway: false)
        XCTAssertFalse(visit.lets(.open, askedIn: before), "it was on its way when Pier went away")
        XCTAssertFalse(visit.lets(.open, askedIn: nil))
        XCTAssertTrue(visit.lets(.open, askedIn: visit.now), "asked for by whoever is here now")
    }

    @MainActor final class Account {
        var files: [String: String]?, reads: [String] = [], who = (id: 1, login: "tester")
        func answer(_ request: LocalServer.Request) -> (status: Int, body: String) {
            func text(_ value: Any) -> String { String(decoding: (try? JSONSerialization.data(withJSONObject: value)) ?? Data(), as: UTF8.self) }
            func whole() -> [String: Any] {
                ["id": "gist1", "created_at": "2026-12-22T10:00:00Z", "files": (files ?? [:]).mapValues { ["content": $0, "truncated": false] as [String: Any] }]
            }
            let sent = ((try? JSONSerialization.jsonObject(with: request.body)) as? [String: Any])?["files"] as? [String: [String: String]] ?? [:]
            switch request.method {
            case "GET" where request.path == "/user": return (200, text(["id": who.id, "login": who.login]))
            case "POST" where request.path == "/login/device/code": return (200, text(["device_code": "d", "user_code": "ABCD-1234", "interval": 1, "expires_in": 900]))
            case "POST" where request.path == "/login/oauth/access_token": return (200, text(["access_token": "pretend"]))
            case "GET" where request.path.hasPrefix("/gists?"): return (200, text(files == nil ? [] : [whole()]))
            case "GET" where files != nil: return (200, text(whole()))
            case "POST": files = sent.compactMapValues { $0["content"] }; return (201, text(whole()))
            case "PATCH":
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
        func lock(_ shared: String = "main") -> ProfileLock? { ProfileLock(people[ProfileLocks.lock + shared]?.v) }
        func put(_ key: String, _ value: LinkValue) { people[key] = LinkItem(at: LinkSync.now + 1, v: value) }
    }
    @MainActor final class Device: CloudHome {
        var profiles: [CloudProfile], activeID = "me", pins: Set<String> = [], locked: [String: Bool] = [:], fetched: [String] = []
        let firstID = "me", ages = [3, 5, 7, 9, 12], firstCanBeKid = false, isSettling = false, deviceName: String
        var asksWho = false
        var sync: CloudSync!
        var kept: Data?
        private let root: String

        init(_ name: String, _ root: String, _ others: [CloudProfile] = [], pins: Set<String> = [], writes: Bool = true) throws {
            (deviceName, self.root, self.pins) = (name, root, pins)
            profiles = [CloudProfile(id: "me", name: "Alex", color: 0, avatar: CloudProfile.plainAvatar, age: nil)] + others
            kept = Data(#"{"account":{"login":"tester"},"map":{},"removed":[],"leftMain":false}"#.utf8)
            try start(writes)
        }
        func start(_ writes: Bool = true, signedOut: Bool = false) throws {
            sync = CloudSync(self, github: try XCTUnwrap(CloudGitHub(pretend: root)),
                             keeper: CloudKeeper(load: { [unowned self] in kept }, save: { [unowned self] in kept = $0 }, token: { signedOut ? nil : "pretend" }, setToken: { _ in }))
            sync.writesLocks = writes
        }
        func signInAgain() throws {
            var state = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(kept)) as? [String: Any])
            state["account"] = ["login": "tester"]
            kept = try JSONSerialization.data(withJSONObject: state)
            try start()
        }
        /// What is saved the moment a profile is: all there is if the app is closed right then.
        var saved: [(profiles: [CloudProfile], locked: [String: Bool], kept: Data?)] = []
        func add(_ profile: CloudProfile) -> String? { add(profile, locked: false) }
        func add(_ profile: CloudProfile, locked isLocked: Bool) -> String? {
            var new = profile
            new.id = UUID().uuidString
            if isLocked { locked[new.id] = false }
            profiles.append(new)
            saved.append((profiles, locked, kept))
            return new.id
        }
        /// Who asks for a grown-up's PIN here. `keeps`: one keeps the child in.
        var asks: Set<String> = [], keeps = false
        func add(_ profile: CloudProfile, locked: Bool, isProven: Bool) -> String? {
            let id = add(profile, locked: locked)
            if let id, !isProven { asks.insert(id) }
            return id
        }
        func isUnproven(_ id: String) -> Bool { asks.contains(id) }
        var unproven: [String] { pins.contains { locked[$0] == nil && !asks.contains($0) } ? asks.sorted() : [] }
        func prove(_ ids: [String]) { asks.subtract(ids) }
        func keepsChild(_ id: String) -> Bool { keeps }
        func update(_ profile: CloudProfile) { if let i = profiles.firstIndex(where: { $0.id == profile.id }) { profiles[i] = profile } }
        func remove(_ id: String) { profiles.removeAll { $0.id == id }; sync.profileDeleted(id) }
        func isKid(_ id: String) -> Bool { profiles.contains { $0.id == id && $0.age != nil } }
        func checksPin(of id: String) -> Bool { isKid(id) ? pins.contains { locked[$0] == nil } : pins.contains(id) && locked[id] == nil }
        func holdsPin(of id: String) -> Bool { pins.contains(id) }
        func isArrivedLocked(_ id: String) -> Bool { locked[id] != nil }
        func lockArrived(_ id: String, wasHere: Bool) { if locked[id] == nil { locked[id] = wasHere } }
        func unlockArrived(_ id: String) { locked[id] = nil }
        /// Whose lock came from a loss (BUG 882).
        var lost: Set<String> = []
        func waitsAfterLoss(for id: String) { lost.insert(id) }
        func unlockOwn() { locked = locked.filter { !$0.value } }
        /// Counted up when a PIN is set again.
        var stamps: [String: Int] = [:]
        func pinStamp(of id: String) -> String? { pins.contains(id) && locked[id] == nil ? "\(stamps[id] ?? 0)" : nil }
        /// The way through GitHub's page.
        func signIn() async throws {
            sync.signOut()
            sync.signIn()
            for _ in 0..<200 where !sync.isSignedIn { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertTrue(sync.isSignedIn)
        }
        /// The button on the lock page. True when GitHub's account was taken.
        func signInOnTheLockPage() async throws -> Bool {
            sync.signIn()
            for _ in 0..<200 where !sync.isSignedIn && sync.problem == nil { try await Task.sleep(for: .milliseconds(20)) }
            return sync.isSignedIn
        }
        /// "Start" on the lock page: with a new sign-in (BUG 883).
        func startToWait(_ id: String, for person: String) async throws -> UnlockStep {
            sync.signIn(for: person)
            for _ in 0..<200 where sync.newSignIn == nil && sync.problem == nil { try await Task.sleep(for: .milliseconds(20)) }
            return await sync.waitToOpen(id, for: person, starts: true)
        }
        func forget(_ names: [String]) throws {
            var state = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(kept)) as? [String: Any])
            for name in names { state[name] = nil }
            kept = try JSONSerialization.data(withJSONObject: state)
        }
        func openChoices() -> (book: LinkBook, table: LinkTable, allowed: (String) -> Bool)? { fetched.append(activeID); return nil }
        func closeChoices(news: Bool) {}
        func openSealed() -> (book: LinkBook, table: LinkTable)? { fetched.append(activeID); return nil }
        func closeSealed(news: Bool) {}
        func id(_ name: String) -> String { profiles.first { $0.name == name }?.id ?? "" }
    }

    private let account = Account(), minute = 60.0, hour = 3600.0
    private var server: LocalServer!, start = Date(timeIntervalSince1970: 1_790_000_000)
    private var mine: Device!, new: Device!, before: [Device] = []
    private static let kim = CloudProfile(id: "kim", name: "Kim", color: 1, avatar: CloudProfile.plainAvatar, age: 7)
    private static let sam = CloudProfile(id: "sam", name: "Sam", color: 2, avatar: CloudProfile.plainAvatar, age: nil)

    /// `mine` has the PIN of the first profile and of Sam's, and a child. `new` was just signed in.
    override func setUp() async throws {
        let account = account
        server = try await LocalServer { await account.answer($0) }
        server.date = start
        mine = try Device("Dad's iPad", server.root, [Self.kim, Self.sam], pins: ["me", "sam"])
        try await mine.sync.round()
        new = try Device("Living room", server.root)
    }
    override func tearDown() async throws {
        for device in [mine, new] { device?.sync.signOut() }
        server.stop()
        before = []
    }
    /// The one before stays until the end: what it still has to do needs it.
    private func another() throws {
        new.sync.signOut()
        before.append(new)
        new = try Device("Living room", server.root)
    }
    private func pass(_ seconds: Double) { server.date = server.date?.addingTimeInterval(seconds) }

    func testArrivesLockedAndNothingIsFetched() async throws {
        try await new.sync.round()
        XCTAssertEqual(new.locked, ["me": true, new.id("Sam"): false, new.id("Kim"): false], "the first one was here, the others came")
        XCTAssertEqual(new.fetched, [])
        try await new.sync.round()
        XCTAssertEqual(new.fetched, [])
        XCTAssertEqual(mine.locked, [:])
        XCTAssertEqual(mine.fetched, ["me"])
    }
    func testWithoutALockEverythingIsAsBefore() async throws {
        account.files = nil
        mine = try Device("Dad's iPad", server.root, [Self.kim, Self.sam], pins: ["me", "sam"], writes: false)
        try await mine.sync.round()
        XCTAssertNil(account.people.keys.first { $0.hasPrefix(ProfileLocks.lock) }, "switched off: nothing is written")
        try await new.sync.round()
        XCTAssertEqual(new.locked, [:])
        XCTAssertEqual(new.fetched, ["me"])
    }
    func testAProfileInUseStaysOpen() async throws {
        account.files = nil
        mine = try Device("Dad's iPad", server.root, [Self.sam], writes: false)
        try await mine.sync.round()
        try await new.sync.round()
        mine.pins = ["me", "sam"]; mine.sync.writesLocks = true
        try await mine.sync.round()
        try await new.sync.round()
        XCTAssertEqual(account.lock()?.hasPin, true)
        XCTAssertEqual(new.locked, [:])
        XCTAssertTrue(new.sync.hasPinElsewhere("me"), "it is only told")
        XCTAssertFalse(mine.sync.hasPinElsewhere("me"))
        try await new.sync.round()
        XCTAssertEqual(account.lock()?.hasPin, true, "who has no PIN says nothing about it")
    }
    func testAPinTakenOffElsewhere() async throws {
        try await new.sync.round()
        mine.pins = []
        mine.sync.pinWasRemoved(for: "me")
        mine.sync.pinWasRemoved(for: "sam")
        try await mine.sync.round()
        try await new.sync.round()
        XCTAssertEqual(new.locked, [:])
        XCTAssertEqual(account.lock()?.hasPin, false, "told as false: a removal would be forgotten")
    }
    func testADamagedLock() async throws {
        account.put(ProfileLocks.lock + "main", .string("?"))
        try await new.sync.round()
        XCTAssertNil(new.locked["me"], "no lock for one that arrives")
        let sam = new.id("Sam"), key = try XCTUnwrap(account.people.first { $0.key.hasPrefix("profile|") && $0.value.v["name"]?.string == "Sam" }?.key.dropFirst(8))
        XCTAssertNotNil(new.locked[sam])
        account.put(ProfileLocks.lock + key, .object(["pin": .string("no")]))
        try await new.sync.round()
        XCTAssertNotNil(new.locked[sam], "and never opens one")
        try await mine.sync.round()
        XCTAssertEqual(account.lock()?.hasPin, true, "who has the PIN puts it right")
    }
    func testAnOlderPierBetween() async throws {
        let old = try Device("Old phone", server.root, writes: false)
        try await old.sync.round()
        old.profiles[0].name = "Alexandra"
        try await old.sync.round()
        XCTAssertEqual(account.lock()?.hasPin, true)
        try await new.sync.round()
        XCTAssertEqual(new.locked["me"], true)
        old.sync.signOut()
    }

    // MARK: Signing out and in

    func testSigningOutAndInIsNoWayIn() async throws {
        try await new.sync.round()
        let sam = new.id("Sam")
        new.sync.signOut()
        XCTAssertNil(new.locked["me"], "it was in use here before")
        XCTAssertNotNil(new.locked[sam], "this one only came with the account")
        try new.signInAgain()
        try await new.sync.round()
        XCTAssertEqual(new.locked["me"], true)
        XCTAssertNotNil(new.locked[sam])
        XCTAssertEqual(new.profiles.count, 3)
        XCTAssertEqual(new.fetched, [])
    }

    /// Closed right after a profile was saved, before the list about them was (BUG 738).
    func testClosedInBetweenItIsLockedAllTheSame() async throws {
        try await new.sync.round()
        XCTAssertEqual(new.saved.count, 2)
        for held in new.saved {
            let again = try Device("Living room", server.root)
            (again.profiles, again.locked, again.kept) = held
            try again.start()
            let came = again.profiles.filter { $0.id != "me" }.map(\.id)
            XCTAssertFalse(came.isEmpty)
            for id in came { XCTAssertEqual(again.locked[id], false, "at once, and as one that came with the account") }
            try await again.sync.round()
            XCTAssertEqual(again.profiles.count, 3)
            XCTAssertEqual(again.locked, ["me": true, again.id("Sam"): false, again.id("Kim"): false])
            again.sync.signOut()
            XCTAssertEqual(again.locked, [again.id("Sam"): false, again.id("Kim"): false], "signing out opens only what was here before")
        }
    }
    private static let pat = CloudProfile(id: "pat", name: "Pat", color: 3, avatar: CloudProfile.plainAvatar, age: nil)
    /// With the PIN of a grown-up who is in use here nothing else has to keep the child in.
    func testAChildThatArrivesWhereAPinIsIsNotLocked() async throws {
        new = try Device("Living room", server.root, [Self.pat], pins: ["pat"])
        try await new.sync.round()
        XCTAssertEqual(new.locked, ["me": true, new.id("Sam"): false])
    }

    // MARK: A PIN that was set here is no proof

    /// A new device: any PIN is set on the first profile, and only then it is signed in.
    func testAPinSetBeforeSigningInOpensNothing() async throws {
        new.pins = ["me"]
        for _ in 0..<2 { try await new.sync.round() }
        XCTAssertEqual(new.locked, ["me": true, new.id("Sam"): false, new.id("Kim"): false], "the child isn't kept in by a PIN of its own either")
        XCTAssertEqual(new.fetched, [])
        XCTAssertNil(new.sync.codeButton("me")); XCTAssertFalse(new.sync.needsCode("me"))
        new.sync.signOut()
        XCTAssertNil(new.locked["me"], "signed out it is this device's own again")
    }
    func testAPinSetWhileSignedOutOpensNothing() async throws {
        try await new.sync.round()
        new.sync.signOut()
        new.pins = ["me"]
        try new.signInAgain()
        for _ in 0..<2 { try await new.sync.round() }
        XCTAssertEqual(new.locked["me"], true)
        XCTAssertEqual(new.fetched, [])
    }
    /// One that is only called the same.
    func testAPinOnAProfileOfTheSameNameOpensNothing() async throws {
        new = try Device("Living room", server.root, [CloudProfile(id: "x", name: "Sam", color: 2, avatar: CloudProfile.plainAvatar, age: nil)], pins: ["x"])
        new.activeID = "x"
        for _ in 0..<2 { try await new.sync.round() }
        XCTAssertEqual(new.locked["x"], true)
        XCTAssertEqual(new.fetched, [])
    }
    /// A device nobody was let into yet says yes for nobody, whatever PINs were set there.
    func testALockedDeviceLetsNobodyIn() async throws {
        new = try Device("Living room", server.root, [Self.pat], pins: ["me", "pat"])
        try await new.sync.round()
        let third = try Device("Old phone", server.root)
        defer { third.sync.signOut() }
        try await third.sync.round()
        for (owner, person) in [("me", "me"), (third.id("Kim"), third.id("Sam")), (third.id("Kim"), "me")] {
            _ = await third.sync.askToOpen(owner, for: person)
            try await new.sync.round()
            XCTAssertEqual(new.sync.unlockQuestions, [])
            // Not even by a question that was made up.
            let name = person == "me" ? "Alex" : "Sam", asked = UnlockAsk(account.people[ProfileLocks.ask + (owner == "me" ? "main" : try shared("Kim"))]?.v)
            new.sync.answer(UnlockQuestion(id: try XCTUnwrap(asked).id, profile: owner == "me" ? "me" : new.id("Kim"),
                                           whom: .named(name, leavesChild: owner != "me"), from: nil), allows: true)
            try await new.sync.round()
            let step = await third.sync.answerToAsking(owner, for: person)
            XCTAssertEqual(step, .waiting)
        }
        try await mine.sync.round()
        XCTAssertEqual(mine.sync.unlockQuestions.count, 2, "whoever has the PINs is still asked")
    }

    // MARK: A device that was in the account before the update

    /// What a TV in use had saved and what the account held, both written by that version's own code: 1.6.0 (which is 1060099) and 1060104.
    private static let before: [(name: String, held: String)] = [("1.6.0", #"""
{"files":{"harbor-sync.json":"{\"format\":\"harbor-sync\",\"items\":{\"profile|564068ce-0d06-4312-b75d-6dd289819935\":{\"at\":1,\"v\":{\"avatar\":null,\"color\":\"#7ac775\",\"kid\":null,\"main\":false,\"n\":1,\"name\":\"Sam\"}},\"profile|6fa0e2c8-605e-4f24-a5c1-a3d0601e9811\":{\"at\":1,\"v\":{\"avatar\":null,\"color\":\"#5c9ef5\",\"kid\":{\"age\":7},\"main\":false,\"n\":2,\"name\":\"Kim\"}},\"profile|main\":{\"at\":1,\"v\":{\"avatar\":null,\"color\":\"#f08033\",\"kid\":null,\"main\":true,\"n\":0,\"name\":\"Alex\"}}},\"v\":1}"},"kept":{"account":{"login":"tester"},"gist":"gist1","leftMain":false,"map":{"kim":"6fa0e2c8-605e-4f24-a5c1-a3d0601e9811","me":"main","sam":"564068ce-0d06-4312-b75d-6dd289819935"},"removed":[],"roster":"eyJpdGVtcyI6eyJwcm9maWxlfDU2NDA2OGNlLTBkMDYtNDMxMi1iNzVkLTZkZDI4OTgxOTkzNSI6eyJhdCI6MSwidiI6eyJhdmF0YXIiOm51bGwsImNvbG9yIjoiIzdhYzc3NSIsImtpZCI6bnVsbCwibWFpbiI6ZmFsc2UsIm4iOjEsIm5hbWUiOiJTYW0ifX0sInByb2ZpbGV8NmZhMGUyYzgtNjA1ZS00ZjI0LWE1YzEtYTNkMDYwMWU5ODExIjp7ImF0IjoxLCJ2Ijp7ImF2YXRhciI6bnVsbCwiY29sb3IiOiIjNWM5ZWY1Iiwia2lkIjp7ImFnZSI6N30sIm1haW4iOmZhbHNlLCJuIjoyLCJuYW1lIjoiS2ltIn19LCJwcm9maWxlfG1haW4iOnsiYXQiOjEsInYiOnsiYXZhdGFyIjpudWxsLCJjb2xvciI6IiNmMDgwMzMiLCJraWQiOm51bGwsIm1haW4iOnRydWUsIm4iOjAsIm5hbWUiOiJBbGV4In19fSwibGluZXMiOlsicHJvZmlsZXwiXSwibWFya3MiOnsicHJvZmlsZXw1NjQwNjhjZS0wZDA2LTQzMTItYjc1ZC02ZGQyODk4MTk5MzUiOiIjNzU3YThlMzNlZGI5NGE1ODRhYTZmMDYxIiwicHJvZmlsZXw2ZmEwZTJjOC02MDVlLTRmMjQtYTVjMS1hM2QwNjAxZTk4MTEiOiIjNzU2ZTQ5MzNmN2Y0YTJiZmNhNTFlYmU3IiwicHJvZmlsZXxtYWluIjoiIzIxNGNjMjk4ZjQxYWU1NzNhODM3MTU5YSJ9fQ==","syncedAt":819731421.01617098}}
"""#), ("1060104", #"""
{"files":{"harbor-sync.json":"{\"format\":\"harbor-sync\",\"items\":{\"by|d70c2119-0921-4804-88bd-15d2bd7ee960\":{\"at\":1,\"v\":{\"from\":\"TV\",\"id\":\"4c90d38d-f27a-4ab3-9a6e-3aaf51f20d8c\",\"is\":{\"age\":7},\"ok\":false}},\"profile|bb4faa89-6970-445c-9795-b4a2c3461c83\":{\"at\":1,\"v\":{\"avatar\":null,\"color\":\"#7ac775\",\"kid\":null,\"main\":false,\"n\":1,\"name\":\"Sam\"}},\"profile|d70c2119-0921-4804-88bd-15d2bd7ee960\":{\"at\":1,\"v\":{\"avatar\":null,\"color\":\"#5c9ef5\",\"kid\":{\"age\":7},\"main\":false,\"n\":2,\"name\":\"Kim\"}},\"profile|main\":{\"at\":1,\"v\":{\"avatar\":null,\"color\":\"#f08033\",\"kid\":null,\"main\":true,\"n\":0,\"name\":\"Alex\"}}},\"v\":1}"},"kept":{"account":{"login":"tester"},"dealt":{"d70c2119-0921-4804-88bd-15d2bd7ee960":"4c90d38d-f27a-4ab3-9a6e-3aaf51f20d8c"},"gist":"gist1","leftMain":false,"map":{"kim":"d70c2119-0921-4804-88bd-15d2bd7ee960","me":"main","sam":"bb4faa89-6970-445c-9795-b4a2c3461c83"},"removed":[],"roster":"eyJpdGVtcyI6eyJieXxkNzBjMjExOS0wOTIxLTQ4MDQtODhiZC0xNWQyYmQ3ZWU5NjAiOnsiYXQiOjEsInYiOnsiZnJvbSI6IlRWIiwiaWQiOiI0YzkwZDM4ZC1mMjdhLTRhYjMtOWE2ZS0zYWFmNTFmMjBkOGMiLCJpcyI6eyJhZ2UiOjd9LCJvayI6ZmFsc2V9fSwicHJvZmlsZXxiYjRmYWE4OS02OTcwLTQ0NWMtOTc5NS1iNGEyYzM0NjFjODMiOnsiYXQiOjEsInYiOnsiYXZhdGFyIjpudWxsLCJjb2xvciI6IiM3YWM3NzUiLCJraWQiOm51bGwsIm1haW4iOmZhbHNlLCJuIjoxLCJuYW1lIjoiU2FtIn19LCJwcm9maWxlfGQ3MGMyMTE5LTA5MjEtNDgwNC04OGJkLTE1ZDJiZDdlZTk2MCI6eyJhdCI6MSwidiI6eyJhdmF0YXIiOm51bGwsImNvbG9yIjoiIzVjOWVmNSIsImtpZCI6eyJhZ2UiOjd9LCJtYWluIjpmYWxzZSwibiI6MiwibmFtZSI6IktpbSJ9fSwicHJvZmlsZXxtYWluIjp7ImF0IjoxLCJ2Ijp7ImF2YXRhciI6bnVsbCwiY29sb3IiOiIjZjA4MDMzIiwia2lkIjpudWxsLCJtYWluIjp0cnVlLCJuIjowLCJuYW1lIjoiQWxleCJ9fX0sImxpbmVzIjpbInByb2ZpbGV8Il0sIm1hcmtzIjp7InByb2ZpbGV8YmI0ZmFhODktNjk3MC00NDVjLTk3OTUtYjRhMmMzNDYxYzgzIjoiIzc1N2E4ZTMzZWRiOTRhNTg0YWE2ZjA2MSIsInByb2ZpbGV8ZDcwYzIxMTktMDkyMS00ODA0LTg4YmQtMTVkMmJkN2VlOTYwIjoiIzc1NmU0OTMzZjdmNGEyYmZjYTUxZWJlNyIsInByb2ZpbGV8bWFpbiI6IiMyMTRjYzI5OGY0MWFlNTczYTgzNzE1OWEifX0=","syncedAt":819731429.06742203}}
"""#)]
    func testTheUpdateLocksNobodyOut() async throws {
        for (name, held) in Self.before {
            for isFirst in [true, false] {
                let raw = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(held.utf8)) as? [String: Any])
                account.files = raw["files"] as? [String: String]
                let tv = try Device("TV", server.root, [Self.sam, Self.kim])
                tv.kept = try JSONSerialization.data(withJSONObject: try XCTUnwrap(raw["kept"]))
                try tv.start()
                defer { tv.sync.signOut() }
                // Updated before or after the phone says that there are PINs.
                if isFirst { try await tv.sync.round() }
                let phone = try Device("Phone", server.root, pins: ["me"])
                defer { phone.sync.signOut() }
                account.put(ProfileLocks.lock + "main", ProfileLock(hasPin: true).value)
                for key in account.people.keys where key.hasPrefix("profile|") { account.put(ProfileLocks.lock + String(key.dropFirst(8)), ProfileLock(hasPin: true).value) }
                for _ in 0..<2 { try await tv.sync.round() }
                XCTAssertEqual(tv.locked, [:], name)
                XCTAssertEqual(tv.profiles.count, 3, name)
                XCTAssertTrue(tv.fetched.contains("me"), name)
                try tv.start()
                try await tv.sync.round()
                tv.sync.signOut()
                try tv.signInAgain()
                try await tv.sync.round()
                XCTAssertEqual(tv.locked, [:], "\(name): signed out and in")
                // The same account on a device that is new to it.
                try await phone.sync.round()
                XCTAssertEqual(phone.locked.count, 3, name)
            }
        }
    }

    /// Pier was closed right after that child was saved: its lock doesn't stay for good.
    func testAChildClosedInBeforeItsLockWentIsNotLocked() async throws {
        new = try Device("Living room", server.root, [Self.pat], pins: ["pat"])
        let files = account.files
        try await new.sync.round()
        for held in new.saved {
            account.files = files
            let again = try Device("Living room", server.root, pins: ["pat"])
            (again.profiles, again.locked, again.kept) = held
            try again.start()
            try await again.sync.round()
            XCTAssertEqual(again.profiles.count, 4)
            XCTAssertEqual(again.locked, ["me": true, again.id("Sam"): false], "only the grown-ups' stay")
        }
    }

    // MARK: From another device

    func testAllowedFromAnotherDevice() async throws {
        try await new.sync.round()
        let sent = await new.sync.askToOpen("me", for: "me")
        XCTAssertEqual(sent, .waiting)
        try await mine.sync.round()
        let question = try XCTUnwrap(mine.sync.unlockQuestions.first)
        XCTAssertEqual(mine.sync.unlockQuestions.map(\.text), ["Allow Living room to open Alex's profile?"])
        XCTAssertEqual(new.sync.unlockQuestions, [], "not on the one that asks")
        var step = await new.sync.answerToAsking("me", for: "me")
        XCTAssertEqual(step, .waiting)
        mine.sync.answer(question, allows: true)
        try await mine.sync.round()
        pass(9 * minute)
        step = await new.sync.answerToAsking(new.id("Sam"), for: new.id("Sam"))
        XCTAssertEqual(step, .over, "only what it was asked for")
        step = await new.sync.answerToAsking("me", for: "me")
        XCTAssertEqual(step, .open)
        XCTAssertEqual(UnlockAsk(account.people[ProfileLocks.ask + "main"]?.v)?.state, .used)
        step = await new.sync.answerToAsking("me", for: "me")
        XCTAssertEqual(step, .over, "once")
    }
    func testTooLateOrRefused() async throws {
        try await new.sync.round()
        _ = await new.sync.askToOpen("me", for: "me")
        try await mine.sync.round()
        mine.sync.answer(try XCTUnwrap(mine.sync.unlockQuestions.first), allows: true)
        try await mine.sync.round()
        pass(11 * minute)
        var step = await new.sync.answerToAsking("me", for: "me")
        XCTAssertEqual(step, .over)
        _ = await new.sync.askToOpen("me", for: "me")
        try await mine.sync.round()
        mine.sync.answer(try XCTUnwrap(mine.sync.unlockQuestions.first), allows: false)
        try await mine.sync.round()
        step = await new.sync.answerToAsking("me", for: "me")
        XCTAssertEqual(step, .refused)
        _ = await new.sync.askToOpen("me", for: "me")
        pass(11 * minute)
        try await mine.sync.round()
        XCTAssertEqual(mine.sync.unlockQuestions, [], "nobody is asked about one that is over")
    }
    func testAnAnswerForAnotherAsking() async throws {
        try await new.sync.round()
        _ = await new.sync.askToOpen("me", for: "me")
        var other = UnlockAsk(from: "Somebody", at: start.timeIntervalSince1970 * 1000)
        other.state = .yes
        account.put(ProfileLocks.ask + "main", other.value)
        let step = await new.sync.answerToAsking("me", for: "me")
        XCTAssertEqual(step, .over)
    }
    func testWithoutInternet() async throws {
        let code = RecoveryCode.make()
        mine.sync.keep(try XCTUnwrap(RecoveryCode(code, rounds: 100_000)), for: "me")
        try await mine.sync.round()
        try await new.sync.round()
        server.stop()
        var step = await new.sync.askToOpen("me", for: "me")
        XCTAssertEqual(step, .offline)
        step = try await new.startToWait("me", for: "me")
        XCTAssertEqual(step, .offline)
        XCTAssertEqual(new.sync.recoveryCode(of: "me")?.fits(code), true, "the code still works")
    }

    // MARK: Whom a yes is for

    private var ask: UnlockAsk? { UnlockAsk(account.people[ProfileLocks.ask + "main"]?.v) }
    private func shared(_ name: String) throws -> String {
        String(try XCTUnwrap(account.people.first { $0.key.hasPrefix("profile|") && $0.value.v["name"]?.string == name }?.key.dropFirst(8)))
    }
    /// Another device writes this over what was asked, as if it had been sent so.
    private func change(_ change: (inout UnlockAsk) -> Void) throws {
        var held = try XCTUnwrap(ask)
        change(&held)
        account.put(ProfileLocks.ask + "main", held.value)
    }

    /// A child's profile is left for a grown-up's: the question names who would open, and says that a child is there.
    func testTheQuestionNamesWhoWouldOpen() async throws {
        try await new.sync.round()
        let kim = new.id("Kim"), sam = new.id("Sam")
        _ = await new.sync.askToOpen(kim, for: sam)
        try await mine.sync.round()
        let question = try XCTUnwrap(mine.sync.unlockQuestions.first)
        XCTAssertEqual(question.text, "Allow Living room to open Sam's profile? A child's profile is open there.")
        XCTAssertEqual(question.profile, "kim", "the child's lock says whose PIN counts")
        mine.sync.answer(question, allows: true)
        try await mine.sync.round()
        var step = await new.sync.answerToAsking(kim, for: "me")
        XCTAssertEqual(step, .over, "not for somebody else")
        step = await new.sync.answerToAsking(kim, for: sam)
        XCTAssertEqual(step, .open)
    }
    /// The id of one and the name of another: whoever reads it must not be able to say yes.
    func testAFalseNameCanNotBeAllowed() async throws {
        try await new.sync.round()
        _ = await new.sync.askToOpen("me", for: "me")
        let sam = try shared("Sam")
        for opens in [UnlockTarget(id: sam, name: "Kim"), UnlockTarget(id: "nobody", name: "Sam"), UnlockTarget(id: "main", name: "Alex ")] {
            try change { $0.opens = opens }
            try await mine.sync.round()
            let question = try XCTUnwrap(mine.sync.unlockQuestions.first)
            XCTAssertEqual(question.text, "This profile isn't on this device yet. Sync and try again.")
            XCTAssertFalse(question.canAnswer)
            for allows in [true, false] { mine.sync.answer(question, allows: allows) }
            var forged = question
            forged.whom = .named("Kim", leavesChild: false)
            mine.sync.answer(forged, allows: true)
            try await mine.sync.round()
            XCTAssertEqual(ask?.state, .asked, "no answer is written")
            let step = await new.sync.answerToAsking("me", for: "me")
            XCTAssertNotEqual(step, .open)
        }
    }
    func testAnUnreadableTargetIsNotAnAskingWithoutOne() async throws {
        try await new.sync.round()
        _ = await new.sync.askToOpen("me", for: "me")
        guard var raw = ask?.value.object else { return XCTFail("nothing asked") }
        raw["opens"] = .object(["id": .string("main"), "name": .string(String(repeating: "a", count: 201))])
        account.put(ProfileLocks.ask + "main", .object(raw))
        try await mine.sync.round()
        XCTAssertEqual(mine.sync.unlockQuestions.map(\.whom), [.unknown])
    }
    /// A yes to anybody but the one who was asked for, or without a name at all.
    func testAYesForSomebodyElseOpensNothing() async throws {
        try await new.sync.round()
        let sam = try shared("Sam")
        for opens in [UnlockTarget(id: sam, name: "Sam"), UnlockTarget(id: sam, name: "Alex"), UnlockTarget(id: "main", name: "Sam"), nil] {
            _ = await new.sync.askToOpen("me", for: "me")
            try change { ($0.opens, $0.state) = (opens, .yes) }
            for person in ["me", new.id("Sam")] {
                let step = await new.sync.answerToAsking("me", for: person)
                XCTAssertEqual(step, .over)
            }
            XCTAssertEqual(ask?.state, .yes, "not even used up")
            try change { $0.opens = UnlockTarget(id: "main", name: "Alex") }
            let step = await new.sync.answerToAsking("me", for: "me")
            XCTAssertEqual(step, .over, "it takes a new question")
        }
    }
    /// The page is often still open when the day it names is over.
    func testTheTimeOnThePageRunsOut() {
        let end = Date(timeIntervalSince1970: 1_000)
        for step in [UnlockStep.stopped(until: end), .runs(until: end, from: nil), .runs(until: end, from: "Phone")] {
            XCTAssertFalse(step.isDue(at: end - 1)); XCTAssertTrue(step.isDue(at: end))
        }
        XCTAssertFalse(UnlockStep.over.isDue(at: end)); XCTAssertFalse(UnlockStep.waiting.isDue(at: end))
    }
    func testRenamedOrGoneMeanwhile() async throws {
        try await new.sync.round()
        let sam = new.id("Sam")
        for isGone in [false, true] {
            _ = await new.sync.askToOpen(sam, for: sam)
            try await mine.sync.round()
            mine.sync.answer(try XCTUnwrap(mine.sync.unlockQuestions.first), allows: true)
            try await mine.sync.round()
            if isGone { mine.remove("sam") } else if let i = mine.profiles.firstIndex(where: { $0.id == "sam" }) { mine.profiles[i].name = "Samuel" }
            try await mine.sync.round()
            let step = await new.sync.answerToAsking(sam, for: sam)
            XCTAssertNotEqual(step, .open, isGone ? "gone" : "renamed")
        }
    }
    func testAnAskingThatDoesNotSay() async throws {
        try await new.sync.round()
        let kim = try shared("Kim")
        for shared in ["main", kim] { account.put(ProfileLocks.ask + shared, UnlockAsk(from: "Old phone", at: start.timeIntervalSince1970 * 1000).value) }
        try await mine.sync.round()
        XCTAssertEqual(Set(mine.sync.unlockQuestions.map(\.text)), ["Allow Old phone to open a profile?", "Allow Old phone to leave this child's profile?"])
    }
    func testTheWaitIsForOnePerson() async throws {
        try await new.sync.round()
        let kim = new.id("Kim"), sam = new.id("Sam"), key = ProfileLocks.wait + (try shared("Kim"))
        _ = try await new.startToWait(kim, for: sam)
        try await mine.sync.round()
        let said = try XCTUnwrap(mine.sync.unlockNotices.first)
        XCTAssertTrue(said.text.hasPrefix("Living room can open Sam's profile from "), said.text)
        pass(25 * hour)
        var step = await new.sync.waitToOpen(kim, for: "me", starts: false)
        XCTAssertEqual(step, .over)
        var held = try XCTUnwrap(UnlockWait(account.people[key]?.v))
        let asked = held.opens
        held.opens = UnlockTarget(id: "main", name: "Alex")
        account.put(key, held.value)
        try mine.start()
        try await mine.sync.round()
        step = await new.sync.waitToOpen(kim, for: sam, starts: false)
        XCTAssertEqual(step, .over, "changed on the way")
        held.opens = asked
        account.put(key, held.value)
        step = await new.sync.waitToOpen(kim, for: sam, starts: false)
        XCTAssertEqual(step, .over, "and it stays shut")
        _ = try await new.startToWait(kim, for: sam)
        pass(25 * hour)
        step = await new.sync.waitToOpen(kim, for: sam, starts: false)
        XCTAssertEqual(step, .open)
    }

    /// The day was over and used up just as Pier went to the background: whoever comes back opens with it, once (BUG 906).
    func testADayThatIsOverIsNotLostInTheBackground() async throws {
        try await new.sync.round()
        let kim = new.id("Kim")
        _ = try await new.startToWait("me", for: kim)
        pass(25 * hour)
        for isHere in [false, false, true] {
            let step = await new.sync.waitToOpen("me", for: kim, starts: false, isHere: { isHere })
            XCTAssertEqual(step, .open)
        }
        let step = await new.sync.waitToOpen("me", for: kim, starts: false)
        XCTAssertEqual(step, .over)
    }

    // MARK: The code

    func testANewCodeReplacesTheOldOne() async throws {
        XCTAssertTrue(mine.sync.needsCode("me"))
        let first = RecoveryCode.make(), second = RecoveryCode.make()
        mine.sync.keep(try XCTUnwrap(RecoveryCode(first, rounds: 100_000)), for: "me")
        XCTAssertFalse(mine.sync.needsCode("me"))
        XCTAssertTrue(mine.sync.needsCode("sam"), "each grown-up has their own")
        try await mine.sync.round()
        mine.sync.keep(try XCTUnwrap(RecoveryCode(second, rounds: 100_000)), for: "me")
        try await mine.sync.round()
        try await new.sync.round()
        for id in ["me", new.id("Kim")] {
            XCTAssertEqual(new.sync.recoveryCode(of: id)?.fits(first), false)
            XCTAssertEqual(new.sync.recoveryCode(of: id)?.fits(second), true)
        }
        XCTAssertNil(new.sync.recoveryCode(of: new.id("Sam")))
        XCTAssertFalse(new.sync.needsCode("me"), "only where the PIN is")
        let all = (account.files ?? [:]).values.joined()
        for code in [first, second] { XCTAssertFalse(all.contains(code) || all.contains(code.replacingOccurrences(of: "-", with: ""))) }
    }

    /// "Not now" on the first code: the profile's page still offers one.
    func testACodeCanBeMadeLater() async throws {
        XCTAssertEqual(mine.sync.codeButton("me"), "Make a recovery code")
        mine.sync.keep(try XCTUnwrap(RecoveryCode(RecoveryCode.make(), rounds: 100_000)), for: "me")
        XCTAssertEqual(mine.sync.codeButton("me"), "Make a new recovery code")
        try await mine.sync.round()
        try await new.sync.round()
        XCTAssertNil(new.sync.codeButton("me"), "only where the PIN is")
        mine.sync.writesLocks = false
        XCTAssertNil(mine.sync.codeButton("me"), "nothing to see while this is off")
        XCTAssertNil(mine.sync.codeButton("sam"))
    }

    // MARK: The wait

    /// Every other device of the account tells a grown-up, also after the 24 hours as long as nobody was let in, and one no ends it.
    func testEveryDeviceIsToldUntilItIsUsedAndOneNoEndsIt() async throws {
        let tablet = try Device("Tablet", server.root)
        defer { tablet.sync.signOut() }
        try await tablet.sync.round(); try await new.sync.round()
        for hours in [1.0, 30] {
            _ = try await new.startToWait("me", for: "me")
            pass(hours * hour)
            for device in [mine!, tablet] {
                try await device.sync.round()
                let said = try XCTUnwrap(device.sync.unlockNotices.first)
                XCTAssertEqual(said.isOver, hours > 24)
                XCTAssertTrue(said.text.hasPrefix("Living room can open Alex's profile " + (hours > 24 ? "now." : "from ")), said.text)
            }
            try await new.sync.round()
            XCTAssertEqual(new.sync.unlockNotices.map(\.isOver), [hours > 24], "also where it was started (BUG 883)")
            mine.sync.stop(try XCTUnwrap(mine.sync.unlockNotices.first))
            try await mine.sync.round(); try await tablet.sync.round()
            XCTAssertEqual(tablet.sync.unlockNotices, [])
            pass(48 * hour)
            let step = await new.sync.waitToOpen("me", for: "me", starts: false)
            XCTAssertEqual(step, .over)
        }
        XCTAssertNotNil(new.locked["me"])
    }
    func testNothingIsToldOnceItWasUsed() async throws {
        try await new.sync.round()
        _ = try await new.startToWait("me", for: "me")
        pass(25 * hour)
        let step = await new.sync.waitToOpen("me", for: "me", starts: false)
        XCTAssertEqual(step, .open)
        new.locked["me"] = nil; new.pins = ["me"]; new.sync.wasUnlocked("me")
        try await new.sync.round(); try await mine.sync.round()
        XCTAssertEqual(mine.sync.unlockNotices, [])
    }
    /// Pier was closed before the PIN was chosen: that costs no second day. A no still ends it.
    func testTheDayIsUsedUpWithThePin() async throws {
        try await new.sync.round()
        _ = try await new.startToWait("me", for: "me")
        pass(25 * hour)
        for _ in 0..<2 {
            let step = await new.sync.waitToOpen("me", for: "me", starts: false)
            XCTAssertEqual(step, .open)
            try new.start()
        }
        try await mine.sync.round()
        XCTAssertEqual(mine.sync.unlockNotices.map(\.isOver), [true])
        mine.sync.stop(try XCTUnwrap(mine.sync.unlockNotices.first))
        try await mine.sync.round()
        let step = await new.sync.waitToOpen("me", for: "me", starts: false)
        XCTAssertEqual(step, .over)
    }

    // MARK: Back from another account

    /// The device that has the PINs signs in to somebody else's account and comes back.
    private func away(_ device: Device, _ there: () -> Void = {}) async throws {
        let family = account.files
        (account.files, account.who) = (nil, (2, "friend"))
        try await device.signIn()
        try await device.sync.round()
        there()
        try await device.sync.round()
        (account.files, account.who) = (family, (1, "tester"))
        try await device.signIn()
        try await device.sync.round()
    }
    func testWhoWasInStaysInAfterAnotherAccount() async throws {
        try await away(mine)
        XCTAssertEqual(mine.locked, [:])
        try await away(mine)
        XCTAssertEqual(mine.locked, [:], "again")
    }
    func testAnotherPinInBetweenLocks() async throws {
        try await away(mine) { [mine] in mine!.stamps["me"] = 1 }
        XCTAssertNotNil(mine.locked["me"], "the same digits set again are another PIN")
        XCTAssertNil(mine.locked["sam"])
        mine.locked["me"] = nil
        try await mine.sync.round()
        try await away(mine) { [mine] in mine!.pins = ["sam"] }
        XCTAssertNotNil(mine.locked["me"], "and none is none")
    }
    /// The grown-up set another PIN on a second device meanwhile. Here it is still the one that was open, or a paired device has brought
    /// the new one: that one locks, and is no way in.
    func testAnotherPinFromAnotherDeviceInBetween() async throws {
        try await new.sync.round()
        new.locked["me"] = nil; new.pins = ["me"]; new.sync.wasUnlocked("me")
        try await new.sync.round()
        try await away(mine) { [mine, new] in new!.stamps["me"] = 1; mine!.stamps["me"] = 1 }
        XCTAssertNotNil(mine.locked["me"])
        try await mine.sync.round()
        XCTAssertNotNil(mine.locked["me"], "and stays so"); XCTAssertNil(new.locked["me"])
    }
    /// It is remembered for that person, not for whoever is called so by now.
    func testAnotherNameInBetweenOpensNobody() async throws {
        let zed = CloudProfile(id: "zed", name: "Zed", color: 3, avatar: CloudProfile.plainAvatar, age: nil)
        let bad = try Device("Child's phone", server.root, [zed], pins: ["zed"])
        defer { bad.sync.signOut() }
        try await bad.sync.round()
        XCTAssertNil(bad.locked["zed"])
        bad.locked = [:]
        try await away(bad) { bad.profiles.removeAll { $0.name == "Sam" }; bad.profiles[bad.profiles.firstIndex { $0.id == "zed" }!].name = "Sam" }
        XCTAssertNotNil(bad.locked["zed"])
    }
    func testTheAccountIsKnownByItsNumber() async throws {
        try await mine.signIn(); try await mine.sync.round()
        account.who.login = "renamed"
        try await mine.signIn(); try await mine.sync.round()
        XCTAssertEqual(mine.locked, [:])
        XCTAssertEqual(mine.profiles.count, 3)
        account.who = (3, "renamed")
        let family = account.files
        account.files = nil
        try await mine.signIn(); try await mine.sync.round()
        (account.files, account.who) = (family, (4, "tester"))
        mine.stamps = [:]
        try await mine.signIn(); try await mine.sync.round()
        XCTAssertNotNil(mine.locked["me"], "somebody else has the old name now")
    }
    /// Signing in again opens nothing, and the page can ask again after it.
    func testSignedOutByGitHubAndBack() async throws {
        try await new.sync.round()
        try new.start(signedOut: true)
        XCTAssertTrue(new.sync.needsSignIn)
        var step = await new.sync.waitToOpen("me", for: "me", starts: true)
        XCTAssertEqual(step, .offline)
        new.sync.signIn()
        for _ in 0..<200 where !new.sync.isSignedIn { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertNotNil(new.locked["me"]); XCTAssertNotNil(new.locked[new.id("Sam")])
        try await new.sync.round()
        XCTAssertNotNil(new.locked["me"]); XCTAssertEqual(new.fetched, [])
        step = try await new.startToWait("me", for: "me")
        guard case .runs = step else { return XCTFail("\(step)") }
    }

    // MARK: Only the account the locked profiles came from

    private static let refusal = "This is a different GitHub account. Sign in with the one these profiles came from."
    /// Somebody's own account with profiles of the same names, whose PINs were taken off.
    private func preparedAccount() async throws -> [String: String]? {
        let family = account.files
        account.files = nil
        let own = try Device("Child's phone", server.root, [Self.kim, Self.sam], pins: ["me", "sam"])
        defer { own.sync.signOut(); account.files = family }
        try await own.sync.round()
        own.pins = []
        for id in ["me", "sam"] { own.sync.pinWasRemoved(for: id) }
        try await own.sync.round()
        XCTAssertEqual(account.lock()?.hasPin, false)
        return account.files
    }
    func testAnotherAccountIsRefusedWhileAProfileIsLocked() async throws {
        let prepared = try await preparedAccount(), family = account.files
        for (files, who) in [(nil, (9, "kid")), (prepared, (9, "kid")), (prepared, (9, "tester"))] as [([String: String]?, (Int, String))] {
            for isSignedOut in [false, true] {
                let note = "\(files == nil ? "empty" : "prepared"), \(who.1), signed out \(isSignedOut)"
                try another()
                try await new.sync.round()
                try new.start()
                let isKnown = try await signIn(new)
                XCTAssertTrue(isKnown, "its own account, so the number is known")
                try await new.sync.round()
                if isSignedOut { new.sync.signOut() } else { try new.start(signedOut: true) }
                let locked = new.locked, kept = new.kept
                XCTAssertNotNil(locked[new.id("Sam")]); XCTAssertNotNil(locked[new.id("Kim")])
                (account.files, account.who) = (files, who)
                let isIn = try await new.signInOnTheLockPage()
                XCTAssertFalse(isIn, note)
                XCTAssertEqual(new.sync.problem, Self.refusal, note)
                XCTAssertNil(new.sync.code)
                for _ in 0..<2 { try? await new.sync.round() }
                XCTAssertEqual(new.locked, locked, note)
                XCTAssertEqual(new.kept, kept, note)
                XCTAssertEqual(account.files, files, "\(note): nothing was written there")
                XCTAssertEqual(new.fetched, [], note)
                let step = try await new.startToWait(new.id("Sam"), for: new.id("Sam"))
                XCTAssertEqual(step, .offline, note)
                (account.files, account.who) = (family, (1, "renamed"))
                let isBack = try await new.signInOnTheLockPage()
                XCTAssertTrue(isBack, "\(note): the right one, under a new name")
                XCTAssertNil(new.sync.problem)
                if !isSignedOut { XCTAssertEqual(new.locked, locked, "signing in opens nothing") }
                try await new.sync.round()
                XCTAssertEqual(new.locked, locked.merging(["me": true]) { $1 }, "\(note): it arrives once more")
                account.who = (1, "tester")
                new.sync.signOut()
            }
        }
    }
    private func signIn(_ device: Device) async throws -> Bool { try device.start(signedOut: true); return try await device.signInOnTheLockPage() }
    /// Locked before the number was kept: the name decides once, and from then on the number.
    func testALockWithoutTheNumberGoesByTheNameOnce() async throws {
        try await new.sync.round()
        try new.forget(["lockedBy", "lastID"])
        let family = account.files
        (account.files, account.who) = (nil, (9, "kid"))
        var isIn = try await signIn(new)
        XCTAssertFalse(isIn)
        (account.files, account.who) = (family, (1, "Tester"))
        isIn = try await signIn(new)
        XCTAssertTrue(isIn)
        account.who = (9, "tester")
        isIn = try await signIn(new)
        XCTAssertFalse(isIn, "the name is somebody else's by now")
        account.who = (1, "other")
        isIn = try await signIn(new)
        XCTAssertTrue(isIn)
        try await new.sync.round()
        XCTAssertNotNil(new.locked["me"]); XCTAssertNotNil(new.locked[new.id("Sam")])
    }
    func testALockOfNobodyKnownIsRefused() async throws {
        try await new.sync.round()
        new.sync.signOut()
        try new.forget(["lockedBy", "lastID", "lastLogin"])
        let isIn = try await signIn(new)
        XCTAssertFalse(isIn)
        XCTAssertEqual(new.sync.problem, Self.refusal)
    }
    /// Once everybody was let in, any account may come.
    func testWithoutALockAnotherAccountIsTaken() async throws {
        try await new.sync.round()
        new.locked = [:]
        (account.files, account.who) = (nil, (9, "kid"))
        let isIn = try await signIn(new)
        XCTAssertTrue(isIn)
    }
    /// The day stands still while this device is signed out, and never runs in another account.
    func testTheDayStandsStillWhileSignedOut() async throws {
        for isSignedOut in [false, true] {
            try another()
            try await new.sync.round()
            let sam = new.id("Sam")
            var step = try await new.startToWait(sam, for: sam)
            guard case .runs(let first, _) = step else { return XCTFail("\(step)") }
            pass(hour)
            step = await new.sync.waitToOpen(sam, for: sam, starts: false)
            if isSignedOut { new.sync.signOut() } else { try new.start(signedOut: true) }
            let family = account.files
            (account.files, account.who) = (nil, (9, "kid"))
            pass(15 * hour)
            let isIn = try await new.signInOnTheLockPage()
            XCTAssertFalse(isIn)
            pass(15 * hour)
            (account.files, account.who) = (family, (1, "tester"))
            let isBack = try await new.signInOnTheLockPage()
            XCTAssertTrue(isBack)
            try await new.sync.round()
            step = try await new.startToWait(sam, for: sam)
            guard case .runs(let until, nil) = step else { return XCTFail("\(step), signed out \(isSignedOut)") }
            XCTAssertEqual(until.timeIntervalSince(first), 30 * hour, accuracy: 60)
            try new.start()
            pass(22.9 * hour)
            step = await new.sync.waitToOpen(sam, for: sam, starts: false)
            guard case .runs = step else { return XCTFail("\(step), signed out \(isSignedOut)") }
            pass(0.2 * hour)
            step = await new.sync.waitToOpen(sam, for: sam, starts: false)
            XCTAssertEqual(step, .open, "a day while it was signed in")
            new.locked[sam] = nil; new.pins = [sam]; new.sync.wasUnlocked(sam)
            try await new.sync.round()
            new.sync.signOut()
        }
    }

    // MARK: Children and other grown-ups

    /// The lock of a child is a grown-up's PIN. One who grew up has none, so nothing locks that profile.
    func testAGrownUpChildArrivesOpen() async throws {
        XCTAssertEqual(account.lock(try shared("Kim"))?.isChilds, true)
        mine.profiles[mine.profiles.firstIndex { $0.id == "kim" }!].age = nil
        try await mine.sync.round(); try await mine.sync.round()
        try await new.sync.round()
        XCTAssertNil(new.locked[new.id("Kim")]); XCTAssertNotNil(new.locked["me"])
        let kim = try shared("Kim")
        mine.pins.insert("kim")
        try await mine.sync.round()
        XCTAssertEqual(account.lock(kim), ProfileLock(hasPin: true), "with a PIN of its own it is a grown-up's lock")
        let third = try Device("Tablet", server.root)
        defer { third.sync.signOut() }
        try await third.sync.round()
        XCTAssertNotNil(third.locked[third.id("Kim")])
    }
    func testAnotherGrownUpsPinChangesNoLockOfTheChild() async throws {
        let code = try XCTUnwrap(RecoveryCode("ABCD-EFGH-JKMN-PQRS", rounds: 100_000)), other = try XCTUnwrap(RecoveryCode("2222-2222-2222-2222", rounds: 100_000))
        let kim = try shared("Kim")
        mine.sync.keep(code, for: "me"); try await mine.sync.round()
        XCTAssertEqual(account.lock(kim)?.code, code)
        let zed = CloudProfile(id: "zed", name: "Zed", color: 3, avatar: CloudProfile.plainAvatar, age: nil)
        let bad = try Device("Child's phone", server.root, [zed], pins: ["zed"])
        defer { bad.sync.signOut() }
        try await bad.sync.round()
        for id in ["zed", "me", bad.id("Kim")] { bad.sync.keep(other, for: id) }
        try await bad.sync.round()
        XCTAssertEqual(account.lock(kim)?.code, code); XCTAssertEqual(account.lock()?.code, code)
        bad.pins = []; bad.sync.pinWasRemoved(for: "zed"); try await bad.sync.round()
        XCTAssertEqual(account.lock(kim)?.hasPin, true, "others have PINs")
        mine.sync.keep(other, for: "me"); try await mine.sync.round()
        XCTAssertEqual(account.lock(kim)?.code, other, "its own grown-up can")
    }

    func testTheWaitOpensAfterADay() async throws {
        try await new.sync.round()
        var step = await new.sync.waitToOpen("me", for: "me", starts: false)
        XCTAssertEqual(step, .over, "none was started")
        let ends = start.addingTimeInterval(24 * hour)
        step = try await new.startToWait("me", for: "me")
        guard case .runs(let until, nil) = step else { return XCTFail("\(step)") }
        XCTAssertEqual(until.timeIntervalSince(ends), 0, accuracy: 60)
        try await mine.sync.round()
        XCTAssertEqual(mine.sync.unlockNotices.map(\.name), ["Alex"])
        mine.sync.noted(try XCTUnwrap(mine.sync.unlockNotices.first))
        try await mine.sync.round()
        XCTAssertEqual(mine.sync.unlockNotices, [], "read")
        try mine.start()
        try await mine.sync.round()
        XCTAssertEqual(mine.sync.unlockNotices.map(\.from), ["Living room"], "again at the next start")
        pass(23 * hour)
        step = await new.sync.waitToOpen("me", for: "me", starts: false)
        guard case .runs = step else { return XCTFail("\(step)") }
        pass(1.1 * hour)
        step = await new.sync.waitToOpen("me", for: "me", starts: false)
        XCTAssertEqual(step, .open)
        new.locked["me"] = nil; new.pins = ["me"]; new.sync.wasUnlocked("me")
        step = await new.sync.waitToOpen("me", for: "me", starts: false)
        XCTAssertEqual(step, .over, "once")
    }
    func testStopped() async throws {
        try await new.sync.round()
        _ = try await new.startToWait("me", for: "me")
        try await mine.sync.round()
        mine.sync.stop(try XCTUnwrap(mine.sync.unlockNotices.first))
        try await mine.sync.round()
        pass(20 * hour)
        var step = try await new.startToWait("me", for: "me")
        guard case .stopped = step else { return XCTFail("\(step)") }
        pass(5 * hour)
        step = await new.sync.waitToOpen("me", for: "me", starts: false)
        XCTAssertEqual(step, .over, "a stopped one never opens")
        step = try await new.startToWait("me", for: "me")
        guard case .runs = step else { return XCTFail("\(step)") }
    }

    /// Whoever only holds a device that is signed in can't begin the 24 hours, and they are told on that device as well (BUG 883).
    func testTheDayStartsOnlyAfterANewSignIn() async throws {
        try await new.sync.round()
        let sam = new.id("Sam"), kim = new.id("Kim")
        for (owner, person) in [(sam, sam), (kim, "me")] {
            var step = await new.sync.waitToOpen(owner, for: person, starts: true)
            XCTAssertEqual(step, .over)
            account.who = (2, "child")
            step = try await new.startToWait(owner, for: person)
            XCTAssertEqual(step, .over); XCTAssertEqual(new.sync.problem, Self.refusal); XCTAssertEqual(new.sync.account?.login, "tester")
            account.who = (1, "tester")
            try await mine.sync.round()
            XCTAssertEqual(mine.sync.unlockNotices, [])
            step = try await new.startToWait(owner, for: person)
            guard case .runs(_, nil) = step else { return XCTFail("\(step)") }
            XCTAssertEqual(new.sync.unlockNotices.map(\.from), ["Living room"], "told on the device itself")
            let key = try XCTUnwrap(new.sync.unlockNotices.first)
            new.sync.stop(key)
            step = await new.sync.waitToOpen(owner, for: person, starts: false)
            guard case .stopped = step else { return XCTFail("\(step)") }
        }
    }

    // MARK: Without a grown-up's PIN behind it (BUG 882)

    /// The same names on every device, whatever its region puts before the "and".
    func testTheNoticeNamesEverybody() {
        for (also, names) in [(["Bo"], "Ann and Bo"), (["Bo", "Cem"], "Ann, Bo and Cem")] {
            let notice = UnlockNotice(id: "1", profile: "p", name: "Ann", from: "Living room", ends: start, isOver: true, opens: "Ann", also: also)
            XCTAssertEqual(notice.text, "Living room can open the profiles \(names) now.")
        }
    }

    private static let ann = CloudProfile(id: "ann", name: "Ann", color: 3, avatar: CloudProfile.plainAvatar, age: nil)
    private func markOfAnn() throws -> LinkItem? {
        let key = try XCTUnwrap(account.people.first { $0.key.hasPrefix("profile|") && $0.value.v["name"]?.string == "Ann" }?.key.dropFirst(8))
        return account.people[ChildMark.family + key]
    }
    /// Made on a new device where nobody was let in: the others are told that no grown-up's PIN stood behind it.
    func testAProfileMadeWithoutAGrownUpsPinIsUnprovenElsewhere() async throws {
        for pins in [[], ["ann"]] as [Set<String>] {
            try another()
            new.profiles.append(Self.ann); new.pins = pins
            for _ in 0..<2 { try await new.sync.round() }
            try await mine.sync.round()
            let ann = mine.id("Ann")
            XCTAssertTrue(mine.isUnproven(ann), pins.isEmpty ? "it has no PIN" : "it has one of its own")
            XCTAssertEqual(mine.isArrivedLocked(ann), !pins.isEmpty)
            XCTAssertEqual(mine.asks, [ann], "nobody who was here before")
            XCTAssertFalse(new.isUnproven("ann"), "it is only asked elsewhere")
            // What is said about it stays as it was, whatever this device does.
            let said = try XCTUnwrap(try markOfAnn())
            mine.asks = []
            mine.profiles[mine.profiles.count - 1].name = "Ann"
            for _ in 0..<2 { try await mine.sync.round() }
            XCTAssertEqual(try markOfAnn()?.v, said.v)
            XCTAssertEqual(mine.asks, [], "asked once")
            mine.remove(ann)
            try await mine.sync.round()
        }
    }
    /// A child's profile asks too.
    func testAChildsProfileMadeWithoutAPinIsUnproven() async throws {
        new.profiles.append(CloudProfile(id: "bo", name: "Bo", color: 3, avatar: CloudProfile.plainAvatar, age: 12))
        try await new.sync.round()
        try await mine.sync.round()
        XCTAssertEqual(mine.asks, [mine.id("Bo")])
    }
    func testAProfileMadeWithAGrownUpsPinIsProvenWhereTheyHaveOne() async throws {
        new.sync.signOut()
        new = try Device("Living room", server.root, pins: ["me"])
        try await new.sync.round()
        new.locked = [:]; new.sync.wasUnlocked("me")
        mine.profiles.append(Self.ann)
        mine.sync.profileMade("ann", with: "me")
        try await mine.sync.round()
        try await new.sync.round()
        XCTAssertNotEqual(new.id("Ann"), "")
        XCTAssertFalse(new.isUnproven(new.id("Ann")))
        // Where that grown-up has no PIN nobody can tell.
        let other = try Device("Bedroom", server.root)
        try await other.sync.round()
        XCTAssertTrue(other.isUnproven(other.id("Ann")))
        other.sync.signOut()
    }
    /// An older Pier says nothing about it.
    func testWithoutAWordAboutItItIsUnproven() async throws {
        new.profiles.append(Self.ann)
        try await new.sync.round()
        let key = try XCTUnwrap(account.people.keys.first { $0.hasPrefix(ChildMark.family) && (try? markOfAnn()?.v) == account.people[$0]?.v })
        account.people[key] = nil
        try await mine.sync.round()
        XCTAssertEqual(mine.asks, [mine.id("Ann")])
    }
    /// Whoever isn't let in yet stands for no grown-up: what they loosen is asked.
    func testAnUnprovenGrownUpProvesNothing() async throws {
        new.profiles.append(Self.ann); new.pins = ["ann"]
        for _ in 0..<2 { try await new.sync.round() }
        try await mine.sync.round()
        let ann = mine.id("Ann"), kim = new.id("Kim")
        mine.pins.insert(ann); mine.keeps = true
        XCTAssertTrue(mine.isUnproven(ann))
        new.sync.childChanges(kim, with: "ann")
        let i = try XCTUnwrap(new.profiles.firstIndex { $0.id == kim })
        new.profiles[i].age = nil
        try await new.sync.round()
        try await mine.sync.round()
        XCTAssertEqual(mine.profiles.first { $0.id == "kim" }?.age, 7)
        XCTAssertEqual(mine.sync.questions.map(\.name), ["Kim"])
    }
    /// Nobody knows the PIN: after a new sign-in to the same account it opens when the 24 hours are over, as it is.
    private func annWaits(_ others: [CloudProfile] = []) async throws -> String {
        new.profiles += [Self.ann] + others
        try await new.sync.round()
        try await mine.sync.round()
        let ann = mine.id("Ann")
        XCTAssertTrue(mine.sync.needsNewSignIn(for: ann))
        let step = await mine.sync.waitToOpen(ann, for: ann, starts: true)
        XCTAssertEqual(step, .over, "being signed in isn't enough")
        return ann
    }
    private func signsIn(for id: String) async throws -> Bool {
        mine.sync.signIn(for: id)
        for _ in 0..<200 where mine.sync.newSignIn == nil && mine.sync.problem == nil { try await Task.sleep(for: .milliseconds(20)) }
        return mine.sync.newSignIn == id
    }
    func testAnUnprovenOneOpensAfterTheWait() async throws {
        let ann = try await annWaits()
        var isRight = try await signsIn(for: ann)
        XCTAssertTrue(isRight)
        mine.sync.forgetNewSignIn()
        var step = await mine.sync.waitToOpen(ann, for: ann, starts: true)
        XCTAssertEqual(step, .over, "only while the page is open")
        isRight = try await signsIn(for: ann)
        XCTAssertTrue(isRight)
        step = await mine.sync.waitToOpen(ann, for: ann, starts: true)
        guard case .runs(let until, nil) = step else { return XCTFail("\(step)") }
        XCTAssertNil(mine.sync.newSignIn, "it is for one start")
        XCTAssertEqual(until.timeIntervalSince(start), 24 * hour, accuracy: 60)
        XCTAssertEqual(mine.sync.unlockNotices.map(\.opens), ["Ann"], "told on this device too")
        try await new.sync.round()
        XCTAssertEqual(new.sync.unlockNotices.map(\.from), ["Dad's iPad"])
        // Signed out it stands still.
        pass(2 * hour)
        try await mine.sync.round()
        mine.sync.signOut()
        pass(10 * hour)
        isRight = try await signsIn(for: ann)
        XCTAssertTrue(isRight)
        try await mine.sync.round()
        pass(21 * hour)
        step = await mine.sync.waitToOpen(ann, for: ann, starts: false)
        guard case .runs = step else { return XCTFail("\(step)") }
        pass(1.1 * hour)
        step = await mine.sync.waitToOpen(ann, for: ann, starts: false)
        XCTAssertEqual(step, .open)
        XCTAssertEqual(mine.asks, [])
        XCTAssertFalse(mine.pins.contains(ann), "nobody had to choose a PIN")
    }
    func testAnotherAccountStartsNoWait() async throws {
        let ann = try await annWaits()
        account.who = (id: 2, login: "child")
        var isRight = try await signsIn(for: ann)
        XCTAssertFalse(isRight)
        XCTAssertEqual(mine.sync.account?.login, "tester", "and the device stays in its own")
        mine.sync.signOut()
        isRight = try await signsIn(for: ann)
        XCTAssertFalse(isRight); XCTAssertFalse(mine.sync.isSignedIn)
        // In its own account from the settings, and back: the wait is still only for the one Ann came from.
        try await mine.signIn()
        isRight = try await signsIn(for: ann)
        XCTAssertFalse(isRight)
        try await mine.sync.round()
        mine.locked = [:]
        let step = await mine.sync.waitToOpen(ann, for: ann, starts: true)
        XCTAssertFalse(step == .open); if case .runs = step { XCTFail("started") }
        XCTAssertEqual(mine.asks, [ann])
    }
    /// All that ask when it begins open together. One that comes later asks again.
    func testSeveralWaitTogether() async throws {
        let ann = try await annWaits([CloudProfile(id: "bo", name: "Bo", color: 3, avatar: CloudProfile.plainAvatar, age: 12)]), bo = mine.id("Bo")
        XCTAssertEqual(mine.sync.openTogether(with: ann, named: mine.asks.sorted()), 2)
        _ = try await signsIn(for: ann)
        _ = await mine.sync.waitToOpen(ann, for: ann, starts: true)
        XCTAssertTrue(try XCTUnwrap(mine.sync.unlockNotices.first).text.contains("Ann and Bo"))
        new.profiles.append(CloudProfile(id: "dan", name: "Dan", color: 3, avatar: CloudProfile.plainAvatar, age: nil))
        try await new.sync.round()
        XCTAssertTrue(try XCTUnwrap(new.sync.unlockNotices.first).text.contains("Ann and Bo"))
        var step = await mine.sync.waitToOpen(bo, for: bo, starts: false)
        guard case .runs(_, nil) = step else { return XCTFail("\(step)") }
        let dan = mine.id("Dan")
        XCTAssertEqual(mine.asks, [ann, bo, dan])
        XCTAssertEqual(mine.sync.openTogether(with: bo, named: mine.asks.sorted()), 2)
        pass(24.1 * hour)
        step = await mine.sync.waitToOpen(bo, for: bo, starts: false)
        XCTAssertEqual(step, .open)
        XCTAssertEqual(mine.asks, [dan])
    }
    /// One that came while the page was up isn't named on it, so it doesn't open with the others.
    func testOnlyThoseNamedWaitTogether() async throws {
        let ann = try await annWaits(), named = mine.asks.sorted()
        new.profiles.append(CloudProfile(id: "dan", name: "Dan", color: 3, avatar: CloudProfile.plainAvatar, age: nil))
        try await new.sync.round(); try await mine.sync.round()
        let dan = mine.id("Dan")
        XCTAssertEqual(mine.asks, [ann, dan]); XCTAssertEqual(mine.sync.openTogether(with: ann, named: named), 1)
        _ = try await signsIn(for: ann)
        _ = await mine.sync.waitToOpen(ann, for: ann, starts: true, with: named)
        XCTAssertFalse(try XCTUnwrap(mine.sync.unlockNotices.first).text.contains("Dan"))
        // Ann is in hers already: Dan's is only for him.
        pass(2 * hour)
        XCTAssertEqual(mine.sync.openTogether(with: dan, named: mine.asks.sorted()), 1)
        _ = try await signsIn(for: dan)
        _ = await mine.sync.waitToOpen(dan, for: dan, starts: true, with: mine.asks.sorted())
        XCTAssertEqual(Set(mine.sync.unlockNotices.map(\.opens)), ["Ann", "Dan"])
        pass(22.1 * hour)
        var step = await mine.sync.waitToOpen(dan, for: dan, starts: false)
        guard case .runs = step else { return XCTFail("\(step)") }
        step = await mine.sync.waitToOpen(ann, for: ann, starts: false)
        XCTAssertEqual(step, .open); XCTAssertEqual(mine.asks, [dan])
        pass(2 * hour)
        step = await mine.sync.waitToOpen(dan, for: dan, starts: false)
        XCTAssertEqual(step, .open); XCTAssertEqual(mine.asks, [])
    }
    /// Begun on Ann's page for both. Bo's page may name only him, and then speaks of one (BUG 941). Both still open.
    func testAPageThatNamesOneSpeaksOfOne() async throws {
        let ann = try await annWaits([CloudProfile(id: "bo", name: "Bo", color: 3, avatar: CloudProfile.plainAvatar, age: 12)]), bo = mine.id("Bo")
        _ = try await signsIn(for: ann)
        _ = await mine.sync.waitToOpen(ann, for: ann, starts: true)
        let dan = try await danComes()
        XCTAssertEqual(mine.sync.openTogether(with: bo, named: [bo]), 1); XCTAssertEqual(mine.sync.openTogether(with: ann, named: [ann]), 1)
        XCTAssertEqual(mine.sync.openTogether(with: bo, named: [bo, dan]), 1, "Dan isn't in it")
        XCTAssertEqual(mine.sync.openTogether(with: bo, named: [ann, bo]), 2); XCTAssertEqual(mine.sync.openTogether(with: ann, named: [ann, bo]), 2)
        pass(23.9 * hour)
        var step = await mine.sync.waitToOpen(bo, for: bo, starts: false)
        guard case .runs = step else { return XCTFail("\(step)") }
        pass(0.2 * hour)
        step = await mine.sync.waitToOpen(bo, for: bo, starts: false)
        XCTAssertEqual(step, .open); XCTAssertEqual(mine.asks, [dan])
    }
    private func danComes() async throws -> String {
        new.profiles.append(CloudProfile(id: "dan", name: "Dan", color: 3, avatar: CloudProfile.plainAvatar, age: nil))
        // A round that a stop began may still be writing over the first one.
        for _ in 0..<2 { try await new.sync.round(); try await mine.sync.round() }
        XCTAssertTrue(mine.asks.contains(mine.id("Dan")))
        return mine.id("Dan")
    }
    /// A grown-up stopped Ann's and Bo's. Dan's, which begins later, is only for him: in the words here, in the notice, and when it opens.
    func testALaterWaitLeavesOutWhoWasStopped() async throws {
        let ann = try await annWaits([CloudProfile(id: "bo", name: "Bo", color: 3, avatar: CloudProfile.plainAvatar, age: 12)]), bo = mine.id("Bo")
        _ = try await signsIn(for: ann)
        _ = await mine.sync.waitToOpen(ann, for: ann, starts: true)
        try await new.sync.round()
        new.sync.stop(try XCTUnwrap(new.sync.unlockNotices.first)); try await new.sync.round()
        let dan = try await danComes(), all = mine.asks.sorted()
        XCTAssertEqual(mine.asks, [ann, bo, dan])
        pass(2 * hour)
        XCTAssertEqual(mine.sync.openTogether(with: dan, named: all), 1)
        _ = try await signsIn(for: dan)
        _ = await mine.sync.waitToOpen(dan, for: dan, starts: true, with: all)
        try await new.sync.round()
        for device in [mine!, new!] {
            XCTAssertEqual(device.sync.unlockNotices.map(\.opens), ["Dan"])
            XCTAssertFalse(try XCTUnwrap(device.sync.unlockNotices.first).text.contains("Ann"))
        }
        for one in [ann, bo] {
            let step = await mine.sync.waitToOpen(one, for: one, starts: false)
            guard case .stopped = step else { return XCTFail("\(step)") }
        }
        pass(24.1 * hour)
        let step = await mine.sync.waitToOpen(dan, for: dan, starts: false)
        XCTAssertEqual(step, .open); XCTAssertEqual(mine.asks, [ann, bo])
    }
    /// Once theirs may begin again, another one's takes them along again, and their pages follow that one.
    func testADayAfterTheStopTheyWaitTogetherAgain() async throws {
        let ann = try await annWaits([CloudProfile(id: "bo", name: "Bo", color: 3, avatar: CloudProfile.plainAvatar, age: 12)]), bo = mine.id("Bo")
        _ = try await signsIn(for: ann)
        _ = await mine.sync.waitToOpen(ann, for: ann, starts: true)
        mine.sync.stop(try XCTUnwrap(mine.sync.unlockNotices.first))
        let dan = try await danComes(), all = mine.asks.sorted()
        pass(25 * hour)
        try await mine.sync.round()
        XCTAssertEqual(mine.sync.openTogether(with: dan, named: all), 3)
        _ = try await signsIn(for: dan)
        _ = await mine.sync.waitToOpen(dan, for: dan, starts: true, with: all)
        XCTAssertTrue(try XCTUnwrap(mine.sync.unlockNotices.first).text.contains("Dan"))
        for one in [ann, bo, dan] {
            let step = await mine.sync.waitToOpen(one, for: one, starts: false)
            guard case .runs(_, nil) = step else { return XCTFail("\(step)") }
            XCTAssertEqual(mine.sync.openTogether(with: one, named: all), 3)
        }
        pass(24.1 * hour)
        let step = await mine.sync.waitToOpen(bo, for: bo, starts: false)
        XCTAssertEqual(step, .open); XCTAssertEqual(mine.asks, [])
    }
    /// Bo is in Ann's wait. Dan's, two hours later, changes nothing for him: his page follows Ann's, every time.
    func testNobodyIsInTwoWaits() async throws {
        let ann = try await annWaits([CloudProfile(id: "bo", name: "Bo", color: 3, avatar: CloudProfile.plainAvatar, age: 12)]), bo = mine.id("Bo")
        _ = try await signsIn(for: ann)
        _ = await mine.sync.waitToOpen(ann, for: ann, starts: true)
        let dan = try await danComes(), all = mine.asks.sorted()
        pass(2 * hour)
        _ = try await signsIn(for: dan)
        _ = await mine.sync.waitToOpen(dan, for: dan, starts: true, with: all)
        XCTAssertEqual([ann, bo, dan].map { mine.sync.openTogether(with: $0, named: all) }, [2, 2, 1])
        pass(22.1 * hour)
        let step = await mine.sync.waitToOpen(bo, for: bo, starts: false)
        XCTAssertEqual(step, .open); XCTAssertEqual(mine.asks, [dan])
    }
    /// What sync remembered here can't be read any more, or is gone: a grown-up's profile that is locked for that is told apart, and
    /// only the account Ann is found in starts her wait.
    private func loses(_ change: (Data) -> Data?) async throws {
        let ann = try await annWaits()
        XCTAssertEqual(mine.lost, [])
        mine.kept = change(try XCTUnwrap(mine.kept))
        try mine.start(signedOut: true)
        account.who = (id: 2, login: "child")
        var isRight = try await signsIn(for: ann)
        XCTAssertFalse(isRight, "whose it is isn't known")
        account.who = (id: 1, login: "tester")
        try await mine.signIn(); try await mine.sync.round()
        XCTAssertNotNil(mine.locked["me"]); XCTAssertTrue(mine.lost.contains("me"))
        XCTAssertEqual(mine.asks, [ann])
        account.who = (id: 2, login: "child")
        isRight = try await signsIn(for: ann)
        XCTAssertFalse(isRight)
        account.who = (id: 1, login: "tester")
        isRight = try await signsIn(for: ann)
        XCTAssertTrue(isRight)
        // Once it was read again a lock is a lock like any other.
        (mine.lost, mine.locked) = ([], [:])
        try await mine.signIn(); try await mine.sync.round()
        XCTAssertEqual(mine.lost, [])
    }
    func testALossCutShort() async throws { try await loses { $0.prefix($0.count / 2) } }
    func testALossOfNoJSON() async throws { try await loses { _ in Data("x".utf8) } }
    func testALossOfAll() async throws { try await loses { _ in nil } }
    /// After a stop "Start" works again on every page, also on that of somebody the stopped one was only for as well.
    func testAfterAStopTheOtherCanStart() async throws {
        let ann = try await annWaits([CloudProfile(id: "bo", name: "Bo", color: 3, avatar: CloudProfile.plainAvatar, age: 12)]), bo = mine.id("Bo")
        _ = try await signsIn(for: ann)
        _ = await mine.sync.waitToOpen(ann, for: ann, starts: true)
        mine.sync.stop(try XCTUnwrap(mine.sync.unlockNotices.first))
        pass(20 * hour)
        _ = try await signsIn(for: bo)
        var step = await mine.sync.waitToOpen(bo, for: bo, starts: true)
        guard case .stopped = step else { return XCTFail("\(step)") }
        pass(5 * hour)
        step = await mine.sync.waitToOpen(bo, for: bo, starts: false)
        XCTAssertEqual(step, .over); XCTAssertEqual(mine.asks, [ann, bo])
        _ = try await signsIn(for: bo)
        step = await mine.sync.waitToOpen(bo, for: bo, starts: true)
        guard case .runs(_, nil) = step else { return XCTFail("\(step)") }
        step = await mine.sync.waitToOpen(ann, for: ann, starts: false)
        guard case .runs(_, nil) = step else { return XCTFail("\(step)") }
        pass(24.1 * hour)
        step = await mine.sync.waitToOpen(ann, for: ann, starts: false)
        XCTAssertEqual(step, .open); XCTAssertEqual(mine.asks, [])
    }
    /// The notice on the device itself and its page say the same day, also in the first round after it was signed out.
    func testTheNoticeCountsTheTimeSignedOut() async throws {
        let ann = try await annWaits()
        _ = try await signsIn(for: ann)
        _ = await mine.sync.waitToOpen(ann, for: ann, starts: true)
        try mine.start(signedOut: true)
        pass(30 * hour)
        try await mine.signIn(); try await mine.sync.round()
        for _ in 0..<2 {
            let said = try XCTUnwrap(mine.sync.unlockNotices.first)
            XCTAssertFalse(said.isOver)
            guard case .runs(let until, nil) = await mine.sync.waitToOpen(ann, for: ann, starts: false) else { return XCTFail("not running") }
            XCTAssertEqual(said.ends.timeIntervalSince(until), 0, accuracy: 60)
        }
    }
    /// Somebody signs in anew where it is signed in already, as for another one's wait: that takes no time from the one that runs.
    func testANewSignInTakesNoTime() async throws {
        let ann = try await annWaits()
        _ = try await signsIn(for: ann)
        guard case .runs(let until, nil) = await mine.sync.waitToOpen(ann, for: ann, starts: true) else { return XCTFail("not running") }
        pass(8 * hour)
        _ = try await signsIn(for: ann)
        try await mine.sync.round()
        guard case .runs(let now, nil) = await mine.sync.waitToOpen(ann, for: ann, starts: false) else { return XCTFail("not running") }
        XCTAssertEqual(now.timeIntervalSince(until), 0, accuracy: 60)
    }
    func testAGrownUpsPinEndsTheWait() async throws {
        let ann = try await annWaits()
        _ = try await signsIn(for: ann)
        _ = await mine.sync.waitToOpen(ann, for: ann, starts: true)
        mine.asks = []; mine.sync.wasUnlocked(ann)
        try await mine.sync.round(); try await new.sync.round()
        XCTAssertEqual(mine.sync.unlockNotices, []); XCTAssertEqual(new.sync.unlockNotices, [])
    }
    func testAWaitIsStoppedOnTheDeviceItself() async throws {
        let ann = try await annWaits()
        _ = try await signsIn(for: ann)
        _ = await mine.sync.waitToOpen(ann, for: ann, starts: true)
        mine.sync.stop(try XCTUnwrap(mine.sync.unlockNotices.first))
        pass(20 * hour)
        let step = await mine.sync.waitToOpen(ann, for: ann, starts: false)
        guard case .stopped = step else { return XCTFail("\(step)") }
        XCTAssertEqual(mine.asks, [ann])
    }
}
