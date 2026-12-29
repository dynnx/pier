import XCTest
@testable import Harbor

/// A grown-up's profile that has a PIN on the phone arrives locked on this Apple TV (BUG 547, part B). Both share one made-up account.
@MainActor
final class ArrivedLockTVTests: XCTestCase {
    @MainActor private final class Account {
        var files: [String: String]?, who = (id: 1, login: "tester")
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
        /// Another device writes this over what was asked, as if it had been sent so.
        func changeAsk(_ change: (inout UnlockAsk) -> Void) throws {
            let key = try XCTUnwrap(people.keys.first { $0.hasPrefix(ProfileLocks.ask) })
            var held = try XCTUnwrap(UnlockAsk(people[key]?.v))
            change(&held)
            people[key] = LinkItem(at: LinkSync.now + 1, v: held.value)
        }
    }
    @MainActor private final class Phone: CloudHome {
        var profiles = [CloudProfile(id: "me", name: "Alex", color: 0, avatar: CloudProfile.plainAvatar, age: nil)], activeID = "me"
        let firstID = "me", ages = [3, 5, 7, 9, 12], isSettling = false, firstCanBeKid = false, deviceName = "Sam's phone"
        var asksWho = false, pins: Set<String> = [], locked: Set<String> = []
        func add(_ profile: CloudProfile) -> String? {
            var new = profile
            new.id = UUID().uuidString
            profiles.append(new)
            return new.id
        }
        func update(_ profile: CloudProfile) { if let i = profiles.firstIndex(where: { $0.id == profile.id }) { profiles[i] = profile } }
        func remove(_ id: String) { profiles.removeAll { $0.id == id } }
        func checksPin(of id: String) -> Bool { profiles.contains { $0.id == id && $0.age != nil } ? !pins.isEmpty : pins.contains(id) }
        func holdsPin(of id: String) -> Bool { pins.contains(id) }
        func isArrivedLocked(_ id: String) -> Bool { locked.contains(id) }
        func lockArrived(_ id: String, wasHere: Bool) { locked.insert(id) }
        func unlockArrived(_ id: String) { locked.remove(id) }
        func openChoices() -> (book: LinkBook, table: LinkTable, allowed: (String) -> Bool)? { nil }
        func closeChoices(news: Bool) {}
        func openSealed() -> (book: LinkBook, table: LinkTable)? { nil }
        func closeSealed(news: Bool) {}
    }

    private var settings: AppSettings { .shared }
    private let account = Account(), phone = Phone()
    private var server: LocalServer!, here: CloudSync!, there: CloudSync!
    private var before = "", held: [String: Profile] = [:], book: Data?
    private func id(_ name: String) -> String { settings.profiles.first { $0.name == name && held[$0.id] == nil }?.id ?? "" }
    private func one(_ id: String) throws -> Profile { try XCTUnwrap(settings.profiles.first { $0.id == id }) }

    /// Sam's profile has a PIN on the phone, and Kim's is a child's there. This Apple TV was just signed in.
    override func setUp() async throws {
        before = settings.activeProfileID
        held = Dictionary(uniqueKeysWithValues: settings.profiles.map { ($0.id, $0) })
        for id in held.keys { pin(id, "") }
        forget()
        phone.profiles += [CloudProfile(id: "sam", name: "Sam", color: 2, avatar: CloudProfile.plainAvatar, age: nil),
                           CloudProfile(id: "kim", name: "Kim", color: 1, avatar: CloudProfile.plainAvatar, age: 7)]
        phone.pins = ["sam"]
        let account = account
        server = try await LocalServer { await account.answer($0) }
        server.date = Date(timeIntervalSince1970: 1_790_000_000)
        (here, there) = (try device(TVCloudHome.shared), try device(phone))
        TVCloudHome.shared.ownSync = here
    }
    override func tearDown() async throws {
        for sync in [here, there] { sync?.signOut() }
        server.stop()
        forget()
        settings.switchProfile(to: before)
        for profile in settings.profiles where held[profile.id] == nil { settings.deleteProfile(id: profile.id) }
        await told()
        TVCloudHome.shared.ownSync = nil
        for profile in held.values { settings.updateProfile(profile) }
        await told()
        forget()
    }
    private func forget() {
        GrownUpPin.forgetGiven()
        settings.arrivedLocked = [:]
        settings.unproven = [:]
        for key in [GrownUpPin.newPinsKey, PinTries.key, LastPin.waitingKey, LastPin.goneKey, AppSettings.pinStampsKey, "harbor.profiles.lockedByLoss"] { UserDefaults.standard.removeObject(forKey: key) }
    }
    private func device(_ home: CloudHome, writes: Bool = true) throws -> CloudSync {
        var data: Data? = Data(#"{"account":{"login":"tester"},"map":{},"removed":[],"leftMain":false}"#.utf8), key: Data?
        let sync = CloudSync(home, github: try XCTUnwrap(CloudGitHub(pretend: server.root)),
                             keeper: CloudKeeper(load: { data }, save: { data = $0 }, token: { "pretend" }, setToken: { _ in }, sealKey: { key }, setSealKey: { key = $0 }))
        sync.writesLocks = writes
        return sync
    }
    private func pin(_ id: String, _ pin: String) {
        guard var one = settings.profiles.first(where: { $0.id == id }) else { return }
        one.pin = pin
        settings.updateProfile(one)
    }
    private func told() async { for _ in 0..<20 { await Task.yield() }; try? await Task.sleep(for: .milliseconds(30)) }
    private func join() async throws {
        try await there.round()
        try await here.round()
        XCTAssertFalse(id("Sam").isEmpty); XCTAssertFalse(id("Kim").isEmpty)
    }

    // MARK: Without a grown-up's PIN behind it (BUG 882)

    private func comes(_ name: String, kid: Bool = false, locked: Bool = false, isProven: Bool = false) throws -> String {
        try XCTUnwrap(TVCloudHome.shared.add(CloudProfile(id: "", name: name, color: 1, avatar: CloudProfile.plainAvatar, age: kid ? 7 : nil), locked: locked, isProven: isProven))
    }
    private func byHand(_ id: String, _ change: (inout Profile) -> Void) throws {
        var one = try one(id)
        change(&one)
        settings.changeByHand(one)
    }
    func testAnUnprovenOneAsksForAGrownUpsPin() throws {
        let mum = try comes("Mum", isProven: true), kim = try comes("Kim", kid: true, isProven: true)
        try byHand(mum) { $0.pin = "2468" }
        let ann = try comes("Ann"), bo = try comes("Bo", kid: true)
        XCTAssertEqual(settings.asking.map(\.id), [ann, bo], "nobody who was here")
        XCTAssertTrue(AppSettings().asks(ann), "after a restart too")
        XCTAssertEqual(ArrivedDoor.to(try one(ann))?.asks, true)
        let open = settings.activeProfileID
        settings.switchProfile(to: ann)
        XCTAssertEqual(settings.activeProfileID, open)
        try byHand(ann) { $0.pin = "1111"; $0.name = "Anna" }
        XCTAssertEqual(try one(ann).pin, ""); XCTAssertEqual(try one(ann).name, "Ann")
        XCTAssertEqual(ProfilePickerEditorTarget.edit(ann).pins(), ["2468"])
        XCTAssertFalse(settings.approve("1111", for: ann))
        // One that comes while the page is up isn't named on it.
        let named = settings.asking.map(\.id), eve = try comes("Eve")
        XCTAssertFalse(settings.askNote(named, for: ann).contains("Eve")); XCTAssertTrue(settings.askNote(named, for: ann).contains("Ann and Bo"))
        XCTAssertTrue(settings.approve("2468", for: ann, named: named))
        XCTAssertEqual(settings.asking.map(\.id), [eve], "one PIN is for all that were named")
        XCTAssertTrue(settings.approve("2468", for: eve))
        XCTAssertNil(ArrivedDoor.to(try one(ann)))
        settings.switchProfile(to: ann)
        XCTAssertEqual(settings.activeProfileID, ann)
        // Later ones ask again, and those let in don't.
        let dan = try comes("Dan")
        XCTAssertEqual(settings.asking.map(\.id), [dan])
        settings.switchProfile(to: kim)
        XCTAssertEqual(settings.activeProfileID, kim)
    }
    /// Sync data was lost and the only grown-up's profile is locked for it: no PIN is spoken of until somebody was let into that one (BUG 916).
    func testWithoutAPinThatCountsNoneIsPromised() throws {
        let mum = try comes("Mum", locked: true, isProven: true)
        _ = try comes("Kim", kid: true, isProven: true)
        let ann = try comes("Ann"), bo = try comes("Bo", kid: true)
        settings.waitsAfterLoss(for: mum)
        XCTAssertTrue(settings.isShut(mum)); XCTAssertTrue(settings.asks(ann)); XCTAssertFalse(settings.canApprove(ann))
        XCTAssertEqual(settings.askNote([ann], for: ann), "This profile was added on another device.")
        XCTAssertEqual(ProfilePickerEditorTarget.edit(ann).closedNote, "This profile was added on another device.")
        let both = "These profiles were added on another device: Ann and Bo."
        XCTAssertEqual(settings.askNote([ann, bo], for: ann), both)
        // Then that one's PIN lets both in, and the page keeps its words while it goes away.
        settings.setPinAfterUnlock("2468", for: mum)
        XCTAssertEqual(settings.askNote([ann, bo], for: ann), both + " A grown-up's PIN opens them here.")
        XCTAssertTrue(settings.approve("2468", for: ann, named: [ann, bo])); XCTAssertEqual(settings.asking.map(\.id), [])
        XCTAssertEqual(settings.askNote([ann, bo], for: ann), both + " A grown-up's PIN opens them here.")
    }
    /// A page names, and its PIN opens, only those that open with every PIN that opens its own profile (BUG 940).
    func testAPageNamesOnlyThoseItsPinOpens() throws {
        let mum = try comes("Mum", isProven: true), dad = try comes("Dad", isProven: true), eve = try comes("Eve", locked: true, isProven: true)
        _ = try comes("Kim", kid: true, isProven: true)
        // Eve's was locked after a loss, and Mum's first PIN came after Bo: it counts for Ann alone.
        settings.waitsAfterLoss(for: eve)
        let bo = try comes("Bo")
        try byHand(mum) { $0.pin = "2468" }
        let ann = try comes("Ann")
        XCTAssertEqual(settings.asking.map(\.id), [bo, ann])
        XCTAssertTrue(settings.canApprove(ann)); XCTAssertFalse(settings.canApprove(bo))
        let all = settings.asking.map(\.id), alone = "This profile was added on another device. A grown-up's PIN opens it here."
        XCTAssertEqual(settings.askNote(all, for: ann), alone)
        XCTAssertEqual(settings.askNote(all, for: bo), "These profiles were added on another device: Bo and Ann.", "without a PIN both open together")
        // Dad's counts for both, so Bo's page may name Ann. Ann's may not name Bo: Mum's opens only her.
        try byHand(dad) { $0.pin = "1357" }; settings.letInWith(dad)
        XCTAssertEqual(settings.askNote(all, for: ann), alone)
        XCTAssertEqual(settings.askNote(all, for: bo), "These profiles were added on another device: Bo and Ann. A grown-up's PIN opens them here.")
        XCTAssertFalse(settings.approve("2468", for: bo, named: all))
        XCTAssertEqual(settings.asking.map(\.id), all, "nobody opened by a PIN that isn't right there")
        XCTAssertTrue(settings.approve("1357", for: ann, named: all))
        XCTAssertEqual(settings.asking.map(\.id), [bo], "nobody opens that the page didn't name")
        XCTAssertEqual(settings.askNote(all, for: ann), alone, "the same words while the page goes away")
    }
    /// The names on an open page follow who still waits, and stay as they were once the right PIN was given (BUG 941).
    func testTheNamesOnAnOpenPageFollowWhoWaits() throws {
        let mum = try comes("Mum", isProven: true), dad = try comes("Dad", isProven: true)
        _ = try comes("Kim", kid: true, isProven: true)
        try byHand(mum) { $0.pin = "2468" }
        let ann = try comes("Ann"), bo = try comes("Bo", kid: true), dan = try comes("Dan"), all = [ann, bo, dan]
        let one = "This profile was added on another device. A grown-up's PIN opens it here."
        XCTAssertEqual(settings.askNote(all, for: ann), "These profiles were added on another device: Ann, Bo and Dan. A grown-up's PIN opens them here.")
        // Dan's day was over, or he was let in elsewhere.
        settings.isProven(dan)
        XCTAssertEqual(settings.together(with: ann, of: all), [ann, bo])
        XCTAssertEqual(settings.askNote(all, for: ann), "These profiles were added on another device: Ann and Bo. A grown-up's PIN opens them here.")
        settings.isProven(bo)
        XCTAssertEqual(settings.askNote(all, for: ann), one)
        XCTAssertTrue(settings.approve("2468", for: ann, named: all)); XCTAssertEqual(settings.askNote(all, for: ann), one)
        // Two pages later: Dad's PIN counts for Eve from the moment Fay is let in. Eve's name still doesn't come up on Fay's page.
        let eve = try comes("Eve")
        settings.unproven = [eve: [mum]]
        try byHand(dad) { $0.pin = "1357" }
        settings.unproven = [eve: [mum, dad]]
        let fay = try comes("Fay"), both = [eve, fay]
        XCTAssertEqual(settings.askNote(both, for: fay), one)
        XCTAssertTrue(settings.approve("1357", for: fay, named: both)); XCTAssertEqual(settings.asking.map(\.id), [])
        settings.unproven = [eve: []]
        XCTAssertEqual(settings.askNote(both, for: fay), one, "the same words while the page goes away")
        // A later page has words of its own.
        XCTAssertEqual(settings.askNote(both, for: eve), one)
    }
    /// Where no PIN counts, the way on speaks of none that somebody could know (BUG 939).
    func testTheWayOnWithoutAPin() throws {
        let mum = try comes("Mum", locked: true, isProven: true)
        _ = try comes("Kim", kid: true, isProven: true)
        let ann = try comes("Ann")
        settings.waitsAfterLoss(for: mum)
        XCTAssertEqual(settings.wayOn(for: ann), "Open without a grown-up's PIN")
        settings.setPinAfterUnlock("2468", for: mum)
        XCTAssertEqual(settings.wayOn(for: ann), "I don't know the PIN")
    }
    /// The PIN of one that still waits stands for no grown-up, wherever it is asked for.
    func testAWaitingOnesPinIsNoGrownUps() throws {
        let mum = try comes("Mum", isProven: true), ann = try comes("Ann"), kim = try comes("Kim", kid: true, isProven: true)
        pin(mum, "2468"); pin(ann, "1111")
        XCTAssertTrue(settings.asks(ann))
        XCTAssertFalse(try one(ann).countsPin); XCTAssertEqual(SettingsLock.grownUpPINs, ["2468"])
        settings.switchProfile(to: kim)
        XCTAssertEqual(SettingsLock.grownUpPINs, ["2468"])
        XCTAssertTrue(settings.approve("2468", for: ann))
        XCTAssertTrue(try one(ann).countsPin)
    }
    /// A mark that can't be read is still one, and takes no other with it.
    func testADamagedMarkStillAsks() throws {
        let mum = try comes("Mum", isProven: true)
        _ = try comes("Kim", kid: true, isProven: true)
        pin(mum, "2468")
        let ann = try comes("Ann"), bo = try comes("Bo")
        UserDefaults.standard.set([ann: [String](), bo: 3] as [String: Any], forKey: AppSettings.unprovenKey)
        XCTAssertEqual(AppSettings().asking.map(\.id), [ann, bo])
    }
    /// What sync remembered can't be read any more, or is gone. No PIN here says who is a grown-up until one was let in again: whoever
    /// waits goes on waiting, also one that comes then, and whoever was here is never asked.
    private func loses(_ change: (Data) -> Data?) async throws {
        func signsIn() async throws {
            here.signIn()
            for _ in 0..<200 where !here.isSignedIn && here.problem == nil { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertTrue(here.isSignedIn, here.problem ?? "")
            try await here.round()
        }
        phone.pins = []; pin(before, "2468")
        try signIn(); try await join()
        settings.unproven = [:]
        try await here.round()
        func appears(_ name: String) async throws -> String {
            phone.profiles.append(CloudProfile(id: name.lowercased(), name: name, color: 3, avatar: CloudProfile.plainAvatar, age: nil))
            try await there.round(); try await here.round()
            return id(name)
        }
        let ann = try await appears("Ann"), sam = id("Sam"), kim = id("Kim")
        XCTAssertEqual(settings.asking.map(\.id), [ann])
        book = change(try XCTUnwrap(book)); try starts()
        try await signsIn()
        let dan = try await appears("Dan")
        XCTAssertTrue(settings.isShut(before))
        func wait(_ line: UInt = #line) throws {
            for one in [settings, AppSettings()] { XCTAssertEqual(one.asking.map(\.id), [ann, dan], line: line) }
            for id in [ann, dan] {
                let open = settings.activeProfileID
                settings.switchProfile(to: id)
                XCTAssertEqual(settings.activeProfileID, open, line: line)
                XCTAssertEqual(ArrivedDoor.to(try one(id))?.asks, true, line: line)
                XCTAssertNotNil(ProfilePickerEditorTarget.edit(id).closedNote, line: line)
                try byHand(id) { $0.pin = "1111" }
                XCTAssertEqual(try one(id).pin, "", line: line)
                XCTAssertFalse(settings.approve("2468", for: id), line: line)
            }
            for id in [kim, sam] {
                settings.switchProfile(to: id)
                XCTAssertEqual(settings.activeProfileID, id, line: line)
            }
        }
        try wait()
        try starts(); try await here.round()
        try wait()
        // Signed out the grown-up's opens and its PIN counts, and signed in again nobody got in meanwhile.
        here.signOut()
        XCTAssertEqual(settings.asking.map(\.id), [ann, dan])
        try await signsIn()
        if settings.isShut(before) { try wait() } else { XCTAssertEqual(settings.asking.map(\.id), [ann, dan]) }
        settings.setPinAfterUnlock("2468", for: before)
        XCTAssertEqual(settings.asking.map(\.id), [ann, dan], "let in alone says yes to nobody")
        XCTAssertNil(ProfilePickerEditorTarget.edit(ann).closedNote)
        XCTAssertTrue(settings.approve("2468", for: ann, named: [ann, dan]))
        XCTAssertEqual(settings.asking.map(\.id), [])
        settings.switchProfile(to: dan)
        XCTAssertEqual(settings.activeProfileID, dan)
    }
    func testALossCutShort() async throws { try await loses { $0.prefix($0.count / 2) } }
    func testALossOfNoJSON() async throws { try await loses { _ in Data("x".utf8) } }
    func testALossOfAll() async throws { try await loses { _ in nil } }
    func testNobodyIsLockedOut() throws {
        let ann = try comes("Ann")
        XCTAssertFalse(settings.asks(ann), "no child and no PIN")
        let kim = try comes("Kim", kid: true, isProven: true)
        XCTAssertFalse(settings.asks(ann), "a child, but nobody has a PIN")
        settings.switchProfile(to: ann)
        XCTAssertEqual(settings.activeProfileID, ann)
        try byHand(ann) { $0.pin = "2468" }
        XCTAssertFalse(settings.asks(ann), "it was opened here: never asked later")
        settings.deleteProfile(id: kim)
        XCTAssertFalse(settings.asks(try comes("Bo", kid: true)), "the only child asks nobody")
    }
    /// A child sets a first PIN after it came and lets itself in with that: it doesn't count. One after a way in does.
    func testAFirstPinThatCameLaterProvesNothing() throws {
        _ = try comes("Kim", kid: true, isProven: true)
        let mum = try comes("Mum", isProven: true), dad = try comes("Dad", isProven: true), ann = try comes("Ann")
        try byHand(mum) { $0.pin = "1111" }
        XCTAssertFalse(settings.approve("1111", for: ann))
        XCTAssertFalse(settings.asks(ann), "nobody can answer")
        settings.lockArrived(dad, wasHere: false)
        settings.setPinAfterUnlock("2468", for: dad)
        XCTAssertEqual(settings.pinsToApprove(ann), ["2468"])
        XCTAssertTrue(settings.asks(ann))
        XCTAssertFalse(settings.approve("1111", for: ann))
        XCTAssertTrue(settings.approve("2468", for: ann))
    }
    /// Its own PIN, set after a yes from the device that made it, isn't a grown-up's.
    func testItsOwnPinIsNoProof() throws {
        _ = try comes("Kim", kid: true, isProven: true)
        let mum = try comes("Mum", isProven: true)
        try byHand(mum) { $0.pin = "2468" }
        let ann = try comes("Ann", locked: true)
        XCTAssertTrue(settings.asks(ann) && settings.isShut(ann))
        settings.setPinAfterUnlock("9999", for: ann)
        XCTAssertTrue(settings.asks(ann))
        XCTAssertFalse(settings.approve("9999", for: ann))
        let dan = try comes("Dan")
        XCTAssertFalse(settings.approve("9999", for: dan), "nor for another one")
        XCTAssertTrue(settings.approve("2468", for: ann))
        XCTAssertEqual(try one(ann).pin, "9999")
    }
    func testTheQuestionIsSavedBeforeTheProfile() throws {
        final class Seen: @unchecked Sendable { var looks = 0, open = 0 }
        let seen = Seen(), list = AppSettings.profilesKey, marks = AppSettings.unprovenKey
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: nil) { _ in
            let d = UserDefaults.standard
            guard let data = d.data(forKey: list), let all = try? JSONDecoder().decode([Profile].self, from: data) else { return }
            let held = d.dictionary(forKey: marks) ?? [:]
            for one in all where one.name == "Made-up Ann" { seen.looks += 1; if held[one.id] == nil { seen.open += 1 } }
        }
        _ = try comes("Made-up Ann")
        NotificationCenter.default.removeObserver(watch)
        XCTAssertGreaterThan(seen.looks, 0); XCTAssertEqual(seen.open, 0)
    }

    func testItArrivesLockedAndNobodyGetsIn() async throws {
        try await join()
        let sam = id("Sam")
        XCTAssertTrue(settings.isShut(sam))
        XCTAssertFalse(settings.needsChoice, "who was here goes on")
        settings.switchProfile(to: sam)
        XCTAssertEqual(settings.activeProfileID, before)
        XCTAssertEqual(ArrivedDoor.to(try one(sam))?.owner.id, sam)
        XCTAssertTrue(TVCloudHome.shared.holdsPin(of: sam)); XCTAssertFalse(TVCloudHome.shared.checksPin(of: sam))
        // After a restart too.
        XCTAssertTrue(AppSettings().isShut(sam))
        XCTAssertNotNil(ProfilePickerEditorTarget.edit(sam).closedNote)
    }
    /// Closed right after the profile was saved, it is locked all the same, and signing out doesn't open it (BUG 738).
    func testTheLockIsSavedBeforeTheProfile() throws {
        // Each time something is saved, whoever is in the list has its lock: the app may be closed at any of them.
        final class Seen: @unchecked Sendable { var looks = 0, open = 0 }
        let seen = Seen(), list = AppSettings.profilesKey, locks = AppSettings.arrivedKey
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: nil) { _ in
            let d = UserDefaults.standard
            guard let data = d.data(forKey: list), let all = try? JSONDecoder().decode([Profile].self, from: data) else { return }
            let locked = d.dictionary(forKey: locks) ?? [:]
            for one in all where one.name == "Made-up Mum" { seen.looks += 1; if locked[one.id] == nil { seen.open += 1 } }
        }
        let mum = try XCTUnwrap(TVCloudHome.shared.add(CloudProfile(id: "", name: "Made-up Mum", color: 1, avatar: CloudProfile.plainAvatar, age: nil), locked: true))
        NotificationCenter.default.removeObserver(watch)
        XCTAssertGreaterThan(seen.looks, 0); XCTAssertEqual(seen.open, 0)
        XCTAssertTrue(settings.isShut(mum)); XCTAssertTrue(AppSettings().isShut(mum))
        settings.openOwn()
        XCTAssertTrue(settings.isShut(mum), "it came with the account")
    }
    /// The open profile itself has a PIN on the phone: nobody stays in it.
    func testTheOpenOneIsShutToo() async throws {
        phone.pins = ["me"]
        try await join()
        let main = TVCloudHome.shared.firstID
        XCTAssertTrue(settings.isShut(main))
        settings.switchProfile(to: id("Sam"))
        XCTAssertFalse(settings.needsChoice)
        here.signOut()
        XCTAssertFalse(settings.isShut(main), "it was this Apple TV's own before")
    }
    /// Somebody set a PIN on it here before this Apple TV was signed in: that is no proof, neither for this profile nor for a child's.
    func testAPinFromBeforeIsNoWayIn() async throws {
        phone.pins = ["me", "sam"]
        let main = TVCloudHome.shared.firstID, home = TVCloudHome.shared
        pin(main, "2468")
        try await join()
        let kim = id("Kim")
        XCTAssertTrue(settings.isShut(main)); XCTAssertTrue(settings.needsChoice)
        XCTAssertFalse(home.checksPin(of: main)); XCTAssertFalse(home.checksPin(of: kim))
        XCTAssertEqual(SettingsLock.grownUpPINs, [])
        XCTAssertEqual(ArrivedDoor.to(try one(main))?.owner.id, main)
        XCTAssertEqual(LastPin.shared, "", "it isn't given to other devices")
        XCTAssertEqual(SettingsProfileEditor.pins(for: .code, try one(main)), [])
        // A new name from another device, a backup and its page about PINs open nothing.
        var renamed = try one(main)
        renamed.name = "Alexandra"
        settings.updateProfile(renamed); settings.adopt([renamed])
        XCTAssertTrue(settings.isShut(main))
        pin(id("Sam"), "")
        XCTAssertEqual(RestoredPINs(people: [.init(id: id("Sam"), name: "Sam", colorIndex: 0, avatar: "person.fill", isKid: false, hadPin: true)]).open.count, 0)
        // The very same PIN is chosen after a yes.
        settings.setPinAfterUnlock("2468", for: main)
        XCTAssertFalse(settings.isShut(main)); XCTAssertTrue(home.checksPin(of: main)); XCTAssertEqual(SettingsLock.grownUpPINs, ["2468"])
        XCTAssertEqual(SettingsProfileEditor.pins(for: .code, try one(main)), ["2468"], "a recovery code takes that profile's own PIN")
        await told()
        XCTAssertNotEqual(ProfileLock(account.people[ProfileLocks.lock + "main"]?.v)?.hasPin, false)
    }
    /// A paired phone of whoever holds the remote sends its PIN: that proves nothing.
    func testAPairedPhonesPinIsNoWayIn() async throws {
        phone.pins = ["me", "sam"]
        let main = TVCloudHome.shared.firstID
        pin(main, "2468")
        try await join()
        XCTAssertTrue(settings.isShut(main)); XCTAssertEqual(settings.activeProfileID, main)
        for pin in ["1111", "2468", ""] {
            LastPin.adopt(pin)
            XCTAssertTrue(settings.isShut(main)); XCTAssertEqual(try one(main).pin, "2468"); XCTAssertEqual(LastPin.shared, "")
        }
        settings.setHeldPin("1357", for: main)
        XCTAssertFalse(settings.isShut(main)); XCTAssertEqual(try one(main).pin, "1357")
    }
    func testTheSameDigitsSetAgainAreAnotherPin() throws {
        let main = TVCloudHome.shared.firstID
        XCTAssertNil(settings.pinStamp(of: main))
        pin(main, "2468")
        let first = try XCTUnwrap(settings.pinStamp(of: main))
        XCTAssertEqual(settings.pinStamp(of: main), first)
        pin(main, ""); pin(main, "2468")
        XCTAssertNotEqual(try XCTUnwrap(settings.pinStamp(of: main)), first)
        settings.lockArrived(main, wasHere: true)
        XCTAssertNil(settings.pinStamp(of: main))
    }
    /// The page of a profile was open already when its lock came: what is saved there opens nothing.
    func testAnOpenPageIsNoWayIn() async throws {
        phone.pins = ["me", "sam"]
        let main = TVCloudHome.shared.firstID
        pin(main, "2468")
        try await join()
        let was = try one(main)
        XCTAssertTrue(settings.isShut(main))
        // A new PIN, none, and a child's profile, which would open like any other.
        for change in [{ $0.pin = "1357" }, { $0.pin = "" }, { $0.isKid = true }] as [(inout Profile) -> Void] {
            var next = was
            change(&next)
            settings.changeByHand(next)
            XCTAssertTrue(settings.isShut(main)); XCTAssertEqual(try one(main), was)
        }
        XCTAssertEqual(SettingsLock.grownUpPINs, [])
        settings.setPinAfterUnlock("1357", for: main)
        XCTAssertFalse(settings.isShut(main))
        var next = try one(main)
        next.pin = "2468"
        settings.changeByHand(next)
        XCTAssertEqual(try one(main).pin, "2468", "from then on like any other")
    }
    func testAChildLeavesOnlyWithALockedGrownUpsYes() async throws {
        try await join()
        let sam = id("Sam"), kim = id("Kim")
        settings.switchProfile(to: kim)
        XCTAssertNil(ArrivedDoor.to(try one(kim)))
        let door = try XCTUnwrap(ArrivedDoor.to(try one(before)))
        XCTAssertEqual(door.owner.id, kim)
        XCTAssertNotNil(ProfilePickerEditorTarget.new.closedNote)
        // A PIN here opens the grown-up's own and keeps the child in from now on.
        settings.setPinAfterUnlock("2468", for: sam)
        XCTAssertEqual(settings.arrivedLocked, [:])
        XCTAssertNil(ArrivedDoor.to(try one(before)))
        XCTAssertEqual(ProfilePickerView.pins(toOpen: try one(before)), ["2468"])
    }
    func testAllowedFromThePhone() async throws {
        try await join()
        let sam = id("Sam")
        // The network may give this Apple TV its name while it asks.
        var names = [TVCloudHome.shared.deviceName]
        let sent = await here.askToOpen(sam, for: sam)
        names.append(TVCloudHome.shared.deviceName)
        XCTAssertEqual(sent, .waiting)
        try await there.round()
        let question = try XCTUnwrap(there.unlockQuestions.first)
        XCTAssertTrue(names.map { "Allow \($0) to open Sam's profile?" }.contains(question.text), question.text)
        there.answer(question, allows: true)
        try await there.round()
        let step = await here.answerToAsking(sam, for: sam)
        XCTAssertEqual(step, .open)
        XCTAssertTrue(settings.isShut(sam), "until it has a PIN here")
        settings.setPinAfterUnlock("2468", for: sam)
        settings.switchProfile(to: sam)
        XCTAssertEqual(settings.activeProfileID, sam)
    }
    /// What a child can try here: another profile, signing out and in, no internet.
    func testAChildDoesNotGetOut() async throws {
        try signIn()
        try await join()
        let sam = id("Sam"), kim = id("Kim"), all = settings.profiles.count
        settings.switchProfile(to: kim)
        func isIn(_ line: UInt = #line) throws {
            XCTAssertTrue(settings.isShut(sam), line: line)
            for other in [sam, before] { XCTAssertNotNil(ArrivedDoor.to(try one(other)), line: line) }
            XCTAssertNotNil(ProfilePickerEditorTarget.new.closedNote, line: line)
            XCTAssertNotNil(ProfilePickerEditorTarget.edit(kim).closedNote, line: line)
        }
        try isIn()
        here.signOut()
        try isIn()
        try signIn()
        try await here.round()
        try isIn()
        XCTAssertEqual(settings.profiles.count, all, "nobody came twice")
        server.stop()
        let step = await here.askToOpen(sam, for: sam)
        XCTAssertEqual(step, .offline)
        try isIn()
    }
    /// This Apple TV with what was saved, as after a start of the app.
    private func signIn() throws {
        var state = try XCTUnwrap(JSONSerialization.jsonObject(with: book ?? Data(#"{"map":{},"removed":[],"leftMain":false}"#.utf8)) as? [String: Any])
        state["account"] = ["login": "tester"]
        book = try JSONSerialization.data(withJSONObject: state)
        try starts()
    }
    private func starts() throws {
        var key: Data?
        here = CloudSync(TVCloudHome.shared, github: try XCTUnwrap(CloudGitHub(pretend: server.root)),
                         keeper: CloudKeeper(load: { [unowned self] in book }, save: { [unowned self] in book = $0 }, token: { "pretend" }, setToken: { _ in },
                                             sealKey: { key }, setSealKey: { key = $0 }))
        here.writesLocks = true
        TVCloudHome.shared.ownSync = here
    }
    /// Pier was closed right after the child was saved with its lock, and a grown-up's PIN was here all the time.
    func testAChildClosedInBeforeItsLockWentIsNotLocked() async throws {
        pin(before, "1357")
        let kim = try XCTUnwrap(TVCloudHome.shared.add(CloudProfile(id: "", name: "Kim", color: 1, avatar: CloudProfile.plainAvatar, age: 7), locked: true))
        XCTAssertNotNil(settings.arrivedLocked[kim])
        try await join()
        XCTAssertNil(settings.arrivedLocked[kim])
        XCTAssertTrue(settings.isShut(id("Sam")), "the grown-up's stays")
        settings.switchProfile(to: kim)
        XCTAssertNil(ArrivedDoor.to(try one(before)))
        XCTAssertEqual(ProfilePickerView.pins(toOpen: try one(before)), ["1357"])
    }
    /// The yes came back for somebody else.
    func testAChangedYesOpensNothing() async throws {
        try await join()
        let sam = id("Sam")
        for opens in [UnlockTarget(id: "main", name: "Sam"), UnlockTarget(id: "nobody", name: "Sam"), nil] {
            _ = await here.askToOpen(sam, for: sam)
            try account.changeAsk { ($0.opens, $0.state) = (opens, .yes) }
            let step = await here.answerToAsking(sam, for: sam)
            XCTAssertEqual(step, .over)
            XCTAssertTrue(settings.isShut(sam))
        }
    }
    /// The phone asks and this Apple TV has the PIN: a name that isn't the one here can't be allowed.
    func testAFalseNameCanNotBeAllowedHere() async throws {
        phone.pins = []
        try await join()
        let sam = id("Sam")
        settings.setPinAfterUnlock("2468", for: sam)
        try await here.round()
        let sent = await there.askToOpen("sam", for: "sam")
        XCTAssertEqual(sent, .waiting)
        try await here.round()
        let good = try XCTUnwrap(here.unlockQuestions.first)
        XCTAssertEqual(good.text, "Allow Sam's phone to open Sam's profile?")
        XCTAssertEqual(UnlockNews.pins(for: good), ["2468"])
        try account.changeAsk { $0.opens = UnlockTarget(id: $0.opens?.id, name: "Kim") }
        try await here.round()
        let question = try XCTUnwrap(here.unlockQuestions.first)
        XCTAssertFalse(question.canAnswer)
        here.answer(question, allows: true)
        try await here.round()
        let step = await there.answerToAsking("sam", for: "sam")
        XCTAssertNotEqual(step, .open)
    }
    /// The grown-ups' PINs are on the phone: a child's limits wait until the one who is here has a PIN too.
    func testAGrownUpWithoutAPinSetsOneFirst() async throws {
        try await join()
        let kim = try one(id("Kim")), me = try one(before)
        XCTAssertTrue(settings.needsOwnPin)
        XCTAssertTrue(TVCloudHome.shared.keepsChild(kim.id))
        var grown = kim, mine = me, other = try one(id("Sam"))
        (grown.isKid, mine.pin, other.pin) = (false, "1357", "9999")
        XCTAssertEqual(KidGuard.toSave(grown, over: kim, asked: false), .ownPinFirst)
        XCTAssertEqual(KidGuard.toDelete(kim), .ownPinFirst)
        XCTAssertEqual(KidGuard.toDelete(other), .ownPinFirst, "a locked one isn't simply deleted")
        XCTAssertEqual(KidGuard.toSave(mine, over: me, asked: false), .free)
        XCTAssertEqual(KidGuard.toSave(other, over: try one(other.id), asked: false), .ownPinFirst, "somebody else's")
        settings.changeByHand(mine)
        XCTAssertFalse(settings.needsOwnPin)
        XCTAssertEqual(KidGuard.toDelete(kim), .pin(["1357"]))
        XCTAssertTrue(settings.isShut(other.id), "Sam's own stays locked")
    }
    func testAPinTakenOffThereOpensIt() async throws {
        try await join()
        let sam = id("Sam")
        phone.pins = []
        there.pinWasRemoved(for: "sam")
        try await there.round()
        try await here.round()
        XCTAssertFalse(settings.isShut(sam))
        settings.switchProfile(to: sam)
        XCTAssertEqual(settings.activeProfileID, sam)
    }
    /// The PIN is on a device that doesn't say so: an older Pier, or a computer with this switched off.
    func testWithoutALockNothingIsLocked() async throws {
        (here, there) = (try device(TVCloudHome.shared, writes: false), try device(phone, writes: false))
        TVCloudHome.shared.ownSync = here
        try await join()
        XCTAssertEqual(settings.arrivedLocked, [:])
        XCTAssertNil(ArrivedDoor.to(try one(id("Sam"))))
        XCTAssertNil(there.codeButton("sam"))
    }

    /// The passphrase page opened with nothing lit: the button of the page before still counted.
    func testTheButtonThatIsGoneIsNotTheField() {
        let button = NSObject(), field = NSObject(), left = ObjectIdentifier(button)
        XCTAssertFalse(FocusKeeper.isOnField(left, isField: false, left: left))
        XCTAssertFalse(FocusKeeper.isOnField(nil, isField: false, left: left))
        XCTAssertTrue(FocusKeeper.isOnField(ObjectIdentifier(field), isField: false, left: left))
        XCTAssertTrue(FocusKeeper.isOnField(left, isField: true, left: left))
        // Any other page (BUG 915).
        XCTAssertFalse(FocusKeeper.isLit(left, left: left))
        XCTAssertFalse(FocusKeeper.isLit(nil, left: nil))
        XCTAssertTrue(FocusKeeper.isLit(ObjectIdentifier(field), left: left))
        XCTAssertTrue(FocusKeeper.isLit(left, left: nil), "Back stays when the page changes")
    }

    func testASecondChangeRightAfterTheFirstStillSendsTheLight() {
        // Signing in again changes the page twice within a moment. The second time nothing moves any more, but the light never arrived (BUG 911).
        XCTAssertFalse(FocusKeeper.isThere("allow", aim: "passphrase", moves: true, placed: false))
        XCTAssertFalse(FocusKeeper.isThere("allow", aim: "passphrase", moves: false, placed: false), "the old button isn't a choice of the person")
        XCTAssertTrue(FocusKeeper.isThere("passphrase", aim: "passphrase", moves: false, placed: false))
        XCTAssertTrue(FocusKeeper.isThere("allow", aim: "passphrase", moves: false, placed: true), "once it arrived, the person may take it elsewhere")
        XCTAssertFalse(FocusKeeper.isThere(nil, aim: "passphrase", moves: false, placed: true))
    }
}
