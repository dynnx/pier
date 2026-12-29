import Observation
import XCTest
@testable import Harbor

/// A child's profile that was removed or loosened, on this Apple TV and on another device (BUG 603). Both share one made-up account.
@MainActor
final class ChildChangeTVTests: XCTestCase {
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
        /// What the devices say about who changed a child.
        var marks: [ChildMark] { people.filter { $0.key == ChildMark.family + child }.compactMap { ChildMark($0.value.v) } }
        /// And about the others: a grown-up's profile that is new to the account came without a PIN behind it (BUG 882).
        var others: [ChildMark] { people.filter { $0.key.hasPrefix(ChildMark.family) && $0.key != ChildMark.family + child }.compactMap { ChildMark($0.value.v) } }
        /// Kim's id in the account.
        var child = ""
        var people: [String: LinkItem] { LinkSync.items(LinkValue(data: Data((files?[CloudFile.rosterName] ?? "{}").utf8))?["items"], now: LinkSync.now) }
    }
    @MainActor private final class Phone: CloudHome {
        var profiles = [CloudProfile(id: "me", name: "Alex", color: 0, avatar: CloudProfile.plainAvatar, age: nil)], activeID = "me"
        let firstID = "me", ages = [3, 5, 7, 9, 12], isSettling = false, firstCanBeKid = false, deviceName = "Sam's phone"
        var asksWho = false
        var kid: CloudProfile? {
            get { profiles.first { $0.name == "Kim" } }
            set { if let i = profiles.firstIndex(where: { $0.name == "Kim" }) { profiles[i] = newValue! } }
        }
        func add(_ profile: CloudProfile) -> String? {
            var new = profile
            new.id = UUID().uuidString
            profiles.append(new)
            return new.id
        }
        func update(_ profile: CloudProfile) { if let i = profiles.firstIndex(where: { $0.id == profile.id }) { profiles[i] = profile } }
        func remove(_ id: String) { profiles.removeAll { $0.id == id } }
        func openChoices() -> (book: LinkBook, table: LinkTable, allowed: (String) -> Bool)? { nil }
        func closeChoices(news: Bool) {}
        func openSealed() -> (book: LinkBook, table: LinkTable)? { nil }
        func closeSealed(news: Bool) {}
    }

    private var settings: AppSettings { .shared }
    private let account = Account(), phone = Phone()
    private var server: LocalServer!, here: CloudSync!, there: CloudSync!
    private var before = "", pins: [String: String] = [:], known: Set<String> = [], mum = "", kim = ""
    private var held: Profile? { settings.profiles.first { $0.id == kim } }
    private var age: Int? { held.flatMap { $0.isKid ? settings.value(.kidsAgeBand, of: $0.id) : nil } }

    /// Mum and Kim, who is 7, are on this Apple TV and on the phone. Nobody has a PIN yet.
    override func setUp() async throws {
        (before, known) = (settings.activeProfileID, Set(settings.profiles.map(\.id)))
        pins = Dictionary(uniqueKeysWithValues: settings.profiles.map { ($0.id, $0.pin) })
        for id in known { arrive(id, "") }
        forget()
        mum = settings.addProfile(name: "Mum").id
        kim = settings.addProfile(name: "Kim", isKid: true).id
        settings.set(.kidsAgeBand, 7, of: kim)
        settings.switchProfile(to: kim)
        let account = account
        server = try await LocalServer { await account.answer($0) }
        (here, there) = (try device(TVCloudHome.shared), try device(phone))
        TVCloudHome.shared.ownSync = here
        try await here.round()
        try await rounds(1)
        XCTAssertEqual(phone.kid?.age, 7)
        let cards = account.people.filter { $0.key.hasPrefix("profile|") && $0.value.v["name"]?.string == "Kim" }
        XCTAssertEqual(cards.count, 1)
        account.child = String(try XCTUnwrap(cards.keys.first).split(separator: "|", maxSplits: 1).last ?? "")
    }
    override func tearDown() async throws {
        for sync in [here, there] { sync?.signOut() }
        server.stop()
        settings.switchProfile(to: before)
        for profile in settings.profiles where !known.contains(profile.id) { settings.deleteProfile(id: profile.id) }
        await told()
        TVCloudHome.shared.ownSync = nil
        for (id, pin) in pins { arrive(id, pin) }
        forget()
    }
    private func forget() {
        GrownUpPin.forgetGiven()
        UserDefaults.standard.removeObject(forKey: GrownUpPin.newPinsKey)
        UserDefaults.standard.removeObject(forKey: PinTries.key)
        for key in [LastPin.waitingKey, LastPin.goneKey] { UserDefaults.standard.removeObject(forKey: key) }
    }
    private func device(_ home: CloudHome) throws -> CloudSync {
        var data: Data? = Data(#"{"account":{"login":"tester"},"map":{},"removed":[],"leftMain":false}"#.utf8), key: Data?
        return CloudSync(home, github: try XCTUnwrap(CloudGitHub(pretend: server.root)),
                         keeper: CloudKeeper(load: { data }, save: { data = $0 }, token: { "pretend" }, setToken: { _ in }, sealKey: { key }, setSealKey: { key = $0 }))
    }
    private func rounds(_ n: Int) async throws { for _ in 0..<n { for sync in [there!, here!, there!] { try await sync.round() } } }
    private func rests(_ line: UInt = #line) async throws {
        try await rounds(2)
        let writes = account.writes
        try await rounds(3)
        XCTAssertEqual(account.writes, writes, "no tug of war", line: line)
    }
    /// What a deletion still has to say to the account is said a moment later.
    private func told() async { for _ in 0..<20 { await Task.yield() }; try? await Task.sleep(for: .milliseconds(30)) }

    /// As the editor saves it.
    private func byHand(_ id: String, _ edit: (inout Profile) -> Void) {
        guard var one = settings.profiles.first(where: { $0.id == id }) else { return XCTFail("nobody") }
        edit(&one)
        settings.changeByHand(one)
    }
    /// As the sync writes it.
    private func arrive(_ id: String, _ pin: String) {
        guard var one = settings.profiles.first(where: { $0.id == id }) else { return }
        one.pin = pin
        settings.updateProfile(one)
    }
    private func removeThere() { let id = phone.kid!.id; phone.remove(id); there.profileDeleted(id) }
    private func give(_ pin: String) { XCTAssertTrue(PinTries.match(pin, SettingsLock.grownUpPINs)) }

    // MARK: Changed elsewhere

    func testAChildRemovedElsewhereStaysUntilAGrownUpSaysSo() async throws {
        arrive(mum, "2468")
        removeThere()
        try await rounds(2)
        XCTAssertEqual(age, 7)
        XCTAssertEqual(here.questions.map(\.change), [.gone])
        try await rests()
        // Kept: she is back on the phone.
        here.keep(try XCTUnwrap(here.questions.first))
        try await rests()
        XCTAssertEqual(phone.kid?.age, 7); XCTAssertEqual(here.questions, [])
    }
    func testAChildRemovedElsewhereGoesWithAPin() async throws {
        arrive(mum, "2468")
        settings.switchProfile(to: mum)
        removeThere()
        try await rounds(2)
        XCTAssertEqual(age, 7)
        give("2468")
        here.use(try XCTUnwrap(here.questions.first), with: GrownUpPin.behind)
        await told()
        XCTAssertNil(held)
        try await rests()
        XCTAssertNil(phone.kid); XCTAssertEqual(here.questions, [])
    }
    func testWithoutAPinItGoesAtOnce() async throws {
        settings.switchProfile(to: mum)
        removeThere()
        try await rounds(2)
        await told()
        XCTAssertNil(held); XCTAssertEqual(here.questions, [])
    }
    func testLooserLimitsWaitForAGrownUp() async throws {
        arrive(mum, "2468")
        for looser in [12, nil] as [Int?] {
            phone.kid?.age = looser
            try await rounds(1)
            XCTAssertEqual(age, 7, "to \(looser.map(String.init) ?? "a grown-up's")")
            XCTAssertEqual(here.questions.count, 1)
            try await rests()
            XCTAssertEqual(phone.kid?.age, looser)
            here.keep(try XCTUnwrap(here.questions.first))
            try await rests()
            XCTAssertEqual(phone.kid?.age, 7)
        }
        phone.kid?.age = 5
        try await rounds(1)
        XCTAssertEqual(age, 5, "stricter holds at once")
        phone.kid?.age = nil
        try await rounds(1)
        here.use(try XCTUnwrap(here.questions.first), with: nil)
        XCTAssertEqual(held?.isKid, false)
        try await rests()
        XCTAssertNotNil(phone.kid); XCTAssertNil(phone.kid?.age)
    }

    // MARK: The last grown-up's PIN (BUG 684)

    private func person(_ id: String) -> Profile? { settings.profiles.first { $0.id == id } }
    /// By hand on the phone: one that is merely missing comes back.
    private func changeMumThere(removes: Bool) throws {
        let i = try XCTUnwrap(phone.profiles.firstIndex { $0.name == "Mum" })
        if removes { let id = phone.profiles.remove(at: i).id; there.profileDeleted(id) } else { phone.profiles[i].age = 5 }
    }
    private func isKept(_ when: String, _ line: UInt = #line) {
        XCTAssertEqual(person(mum)?.isKid, false, when, line: line)
        XCTAssertEqual(SettingsLock.grownUpPINs, ["2468"], when, line: line)
        XCTAssertEqual(age, 7, when, line: line)
        for one in settings.profiles where one.id != kim {
            XCTAssertEqual(ProfilePickerView.pins(toOpen: one), ["2468"], "leaving asks a grown-up, \(when)", line: line)
        }
    }
    func testTheLastPinStaysWhenItsProfileIsRemovedElsewhere() async throws { try await lastPin(removes: true) }
    func testTheLastPinStaysWhenItsProfileIsMadeAChildsElsewhere() async throws { try await lastPin(removes: false) }
    private func lastPin(removes: Bool) async throws {
        arrive(mum, "2468")
        try changeMumThere(removes: removes)
        try await rounds(2)
        await told()
        isKept("removes \(removes)")
        if removes {
            let note = LastPin.note(try XCTUnwrap(held))
            XCTAssertEqual(note.title, "Mum's profile was removed on another device")
            XCTAssertEqual(note.detail, "Enter its PIN to remove it here too. Then nobody needs a PIN to change the limits.")
        }
        try await rests()
        XCTAssertEqual(phone.profiles.first { $0.name == "Mum" }?.age, removes ? nil : 5)
        XCTAssertEqual(phone.profiles.contains { $0.name == "Mum" }, !removes, "not back")
        // Then the child itself.
        phone.kid?.age = nil
        try await rounds(2)
        isKept("then the child, removes \(removes)")
        XCTAssertEqual(LastPin.note(try XCTUnwrap(held)).title, "Changed on another device")
        // The PIN is given: all of it holds.
        XCTAssertTrue(LastPin.hasWaiting(try XCTUnwrap(held)))
        give("2468")
        LastPin.use(for: kim)
        XCTAssertEqual(held?.isKid, false)
        try await rounds(2)
        await told()
        if removes { XCTAssertNil(person(mum)) } else {
            XCTAssertEqual(person(mum)?.isKid, true)
            XCTAssertEqual(settings.value(.kidsAgeBand, of: mum), 5)
            XCTAssertFalse(LastPin.hasWaiting(try XCTUnwrap(person(mum))))
        }
        try await rests()
        XCTAssertEqual(phone.profiles.contains { $0.name == "Mum" }, !removes)
        XCTAssertNotNil(phone.kid); XCTAssertNil(phone.kid?.age)
    }
    /// Another grown-up's PIN is enough, so then nobody stays who was removed or made a child's elsewhere.
    func testAGrownUpGoesWhileAnotherHasAPin() async throws {
        arrive(mum, "2468")
        let dad = settings.addProfile(name: "Dad").id
        arrive(dad, "8642")
        try await rounds(1)
        try changeMumThere(removes: true)
        try await rounds(2)
        await told()
        XCTAssertNil(person(mum)); XCTAssertEqual(SettingsLock.grownUpPINs, ["8642"])
        XCTAssertTrue(LastPin.gone.isEmpty)
    }
    /// It stayed as the last one, and goes as soon as it isn't: on the page of the kept grown-up or with a second PIN.
    func testWhatWaitedIsLetIn() async throws {
        arrive(mum, "2468")
        try changeMumThere(removes: false)
        try await rounds(2)
        isKept("made a child's")
        // The name still comes in.
        phone.profiles[try XCTUnwrap(phone.profiles.firstIndex { $0.name == "Mum" })].name = "Mummy"
        try await rounds(2)
        XCTAssertEqual(person(mum)?.name, "Mummy")
        isKept("renamed")
        LastPin.use(for: mum)
        XCTAssertEqual(person(mum)?.isKid, true); XCTAssertEqual(settings.value(.kidsAgeBand, of: mum), 5)
        try await rests()
        // Without a child nothing has to be kept.
        XCTAssertTrue(LastPin.waiting.isEmpty)
    }
    /// First the PIN goes there, then the profile.
    func testTheLastPinStaysWhenItWentBeforeItsProfile() async throws {
        arrive(mum, "2468")
        settings.switchProfile(to: mum)
        XCTAssertEqual(LastPin.shared, "2468")
        LastPin.adopt("")
        XCTAssertEqual(LastPin.shared, "", "the others know it is gone")
        settings.switchProfile(to: kim)
        try changeMumThere(removes: true)
        try await rounds(2)
        await told()
        isKept("the PIN went first")
        // Set again on another device, it is an ordinary one.
        settings.switchProfile(to: mum)
        LastPin.adopt("2468")
        XCTAssertEqual(LastPin.shared, "2468")
        LastPin.adopt("")
        // The last child is deleted here: nothing is left to keep.
        settings.deleteProfile(id: kim)
        await told()
        XCTAssertEqual(person(mum)?.pin, ""); XCTAssertTrue(LastPin.gone.isEmpty)
    }
    /// The page of the child says that a PIN goes, and that nothing keeps the limits on after it. Anything else that waits has the usual words.
    func testThePageSaysThatThePinGoes() async throws {
        let goes = "Enter the parent PIN to remove it here too."
        arrive(mum, "2468")
        settings.switchProfile(to: mum)
        LastPin.adopt("")
        settings.switchProfile(to: kim)
        var note = LastPin.note(try XCTUnwrap(held))
        XCTAssertEqual(note.title, "Parent PIN removed on another device")
        XCTAssertEqual(note.detail, goes + " Then nobody needs a PIN to change the limits.")
        let dad = settings.addProfile(name: "Dad").id
        arrive(dad, "8642")
        XCTAssertTrue(LastPin.hasWaiting(try XCTUnwrap(held)))
        XCTAssertEqual(LastPin.note(try XCTUnwrap(held)).detail, goes, "Dad's still keeps them on")
        settings.deleteProfile(id: dad)
        // The child's limits wait as well.
        phone.kid?.age = nil
        try await rounds(2)
        note = LastPin.note(try XCTUnwrap(held))
        XCTAssertEqual(note.title, "Changed on another device"); XCTAssertEqual(note.detail, "Enter the parent PIN to use it here.")
    }
    func testAPinTakenOffHereIsGone() {
        arrive(mum, "2468")
        settings.switchProfile(to: mum)
        LastPin.adopt("")
        byHand(mum) { $0.pin = "" }
        XCTAssertTrue(LastPin.gone.isEmpty)
        byHand(mum) { $0.pin = "1357" }
        XCTAssertEqual(LastPin.shared, "1357")
        LastPin.adopt("12345"); XCTAssertEqual(LastPin.shared, "1357", "the pads take four digits")
    }

    // MARK: Changed here

    /// A question that would take limits off opens on Keep.
    func testOnlyAStricterLimitIsOfferedFirst() {
        func ask(_ change: ChildChange, age: Int? = 9) -> Bool { ChildQuestion(id: "sam", name: "Sam", change: change, from: nil, age: age).takesCareAway }
        XCTAssertTrue(ask(.gone)); XCTAssertTrue(ask(.grownUp)); XCTAssertTrue(ask(.age(12))); XCTAssertTrue(ask(.age(3), age: nil))
        XCTAssertFalse(ask(.age(7)))
    }

    func testAChangeHereSaysWhetherAGrownUpStandsBehindIt() async throws {
        settings.changeAgeByHand(9)
        try await rounds(1)
        XCTAssertEqual(phone.kid?.age, 9)
        XCTAssertEqual(account.marks.map(\.change), [.age(9)]); XCTAssertEqual(account.marks.map(\.isAllowed), [false], "no PIN at all")
        arrive(mum, "2468")
        settings.changeAgeByHand(12)
        try await rounds(1)
        XCTAssertEqual(account.marks.map(\.isAllowed), [false], "none was given")
        give("2468")
        settings.changeAgeByHand(9)
        try await rounds(1)
        XCTAssertEqual(account.marks.map(\.isAllowed), [true])
        byHand(kim) { $0.isKid = false }
        try await rounds(1)
        XCTAssertEqual(account.marks.map(\.change), [.grownUp]); XCTAssertEqual(account.marks.map(\.isAllowed), [true])
        XCTAssertEqual(account.others.map(\.change), [.grownUp, .grownUp]); XCTAssertEqual(account.others.map(\.isAllowed), [false, false])
    }
    /// Made with an old PIN and loosened before the account ever heard of it: who made it doesn't stand behind the later change (BUG 921).
    func testAChildLoosenedBeforeItsFirstSyncNeedsAnOldPinItself() async throws {
        arrive(mum, "2468")
        for (name, hours) in [("New", 1), ("Old", 25)] as [(String, Double)] {
            func pinIsSet(_ hours: Double) { let now = PinTries.Moment.now; GrownUpPin.noteNew(mum, at: .init(boot: now.boot, up: now.up - hours * 3600)) }
            pinIsSet(25); give("2468")
            XCTAssertEqual(GrownUpPin.behind, mum)
            let id = settings.addProfile(name: name, isKid: true).id
            here.profileMade(id, with: GrownUpPin.behind)
            pinIsSet(hours)
            XCTAssertEqual(GrownUpPin.behind, hours > 24 ? mum : nil)
            byHand(id) { $0.isKid = false }
            try await rounds(2)
            let card = try XCTUnwrap(account.people.first { $0.key.hasPrefix("profile|") && $0.value.v["name"]?.string == name }).key
            let mark = try XCTUnwrap(ChildMark(account.people[ChildMark.family + card.dropFirst("profile|".count)]?.v))
            XCTAssertEqual(mark.change, .grownUp, name)
            XCTAssertEqual(mark.isAllowed, hours > 24, name)
            XCTAssertEqual(mark.who != nil, hours > 24, name)
        }
    }
    func testDeletingAChildHereSaysSoToo() async throws {
        arrive(mum, "2468")
        settings.switchProfile(to: mum)
        settings.deleteProfile(id: kim)
        await told()
        try await rounds(2)
        XCTAssertEqual(account.marks.map(\.change), [.gone]); XCTAssertEqual(account.marks.map(\.isAllowed), [true], "Mum's own profile is open")
        XCTAssertEqual(account.others.map(\.change), [.grownUp, .grownUp]); XCTAssertEqual(account.others.map(\.isAllowed), [false, false])
        XCTAssertNil(phone.kid)
    }

    // MARK: Whose PIN counts

    /// A child could set a PIN itself and loosen its own limits with it.
    func testAFirstPinCountsAfterADay() async throws {
        byHand(mum) { $0.pin = "2468" }
        give("2468")
        XCTAssertNil(GrownUpPin.behind)
        byHand(mum) { $0.pin = "1357" }
        give("1357")
        XCTAssertNil(GrownUpPin.behind, "changing it makes it no older")
        let now = PinTries.Moment.now
        GrownUpPin.noteNew(mum, at: .init(boot: now.boot, up: now.up - 25 * 3600))
        XCTAssertEqual(GrownUpPin.behind, mum)
        byHand(mum) { $0.pin = "" }
        XCTAssertNil(GrownUpPin.behind); XCTAssertTrue(GrownUpPin.newPins.isEmpty)
        // The phone hears of the first one.
        try await rounds(1)
        XCTAssertEqual(there.pinNews.map(\.name), ["Mum"])
    }
    func testWhoStandsBehindAChange() {
        XCTAssertNil(GrownUpPin.behind)
        arrive(mum, "2468")
        XCTAssertNil(GrownUpPin.behind, "a child's profile is open")
        GrownUpPin.wasGiven("9999")
        XCTAssertNil(GrownUpPin.behind)
        let now = PinTries.Moment.now
        GrownUpPin.wasGiven("2468", now: .init(boot: now.boot, up: now.up - 601))
        XCTAssertNil(GrownUpPin.behind, "ten minutes are over")
        GrownUpPin.wasGiven("2468")
        XCTAssertEqual(GrownUpPin.behind, mum)
        GrownUpPin.forgetGiven()
        settings.switchProfile(to: mum)
        XCTAssertEqual(GrownUpPin.behind, mum)
    }
    /// The open profile was deleted: whoever's opens in its place was not chosen by anybody.
    func testNobodyStandsBehindTheProfileThatOpensByItself() {
        arrive(settings.profiles[0].id, "1111")
        settings.deleteProfile(id: kim)
        XCTAssertNotNil(settings.openProfileGone); XCTAssertEqual(settings.activeProfile.pin, "1111")
        XCTAssertNil(GrownUpPin.behind)
    }

    /// The question about a child waits until a film in the corner is over, and hears when it is.
    func testAFilmInTheCornerCounts() throws {
        try XCTSkipIf(PlayerPiP.isWatching, "something plays")
        defer { PlayerPiP.shared.detached = false }
        for next in [true, false] {
            let heard = expectation(description: "\(next)")
            withObservationTracking { XCTAssertEqual(PlayerPiP.isWatching, !next) } onChange: { heard.fulfill() }
            PlayerPiP.shared.detached = next
            wait(for: [heard], timeout: 1)
            XCTAssertEqual(PlayerPiP.isWatching, next)
        }
    }

    // MARK: A stream that can't be played (BUG 664)

    func testAChildIsSentToAGrownUp() {
        for reason in [TorrentEngine.onlyDebridNote, "Torrents are turned off in settings", "Torrents need a debrid service, or Play torrents on this Apple TV turned on", "This add-on needs to be configured first"] {
            XCTAssertNil(PlayRemedy.remedy(for: reason, isChild: true), reason)
            XCTAssertEqual(PlayRemedy.words(for: reason, isChild: true), "This one can't be played here. Pick another stream or ask a grown-up.")
            XCTAssertNotNil(PlayRemedy.remedy(for: reason, isChild: false), reason)
            XCTAssertEqual(PlayRemedy.words(for: reason, isChild: false), reason)
        }
        for reason in ["No seeders", "This torrent has no video file"] {
            XCTAssertEqual(PlayRemedy.words(for: reason, isChild: true), "This can't be played right now. Ask a grown-up.")
            XCTAssertEqual(PlayRemedy.words(for: reason, isChild: false), reason)
        }
        XCTAssertEqual(PlayRemedy.words(for: "Opens in YouTube", isChild: true), "Opens in YouTube", "no fault, so it stays")
    }

    /// A child reads once that something can't be played: on the card, not on the source too (747).
    func testAChildsLockedSourceHasOnlyItsLock() {
        for reason in ["Torrents are turned off in settings", "No seeders"] {
            for nothing in [true, false] { XCTAssertNil(PlayRemedy.note(for: reason, isChild: true, nothingPlays: nothing), reason) }
        }
        XCTAssertEqual(PlayRemedy.note(for: "Opens in YouTube", isChild: true, nothingPlays: false), "Opens in YouTube", "picking it says something else")
        XCTAssertEqual(PlayRemedy.note(for: "No seeders", isChild: false, nothingPlays: true), "No seeders")
        XCTAssertEqual(PlayRemedy.note(for: "Torrents are turned off in settings", isChild: false, nothingPlays: true),
                       "Torrents are turned off in settings. Select to open stream settings.")
    }

    // MARK: Sources exist, but nothing starts (BUG 747)

    /// Whatever debrid said, a child reads one sentence and is never offered the way that shows the home's address.
    func testTheDebridCardOfAChild() {
        for kind in [DebridStop.Kind.offline, .noInternet, .signIn, .missing, .failed] {
            let stop = DebridStop(kind: kind, detail: "Real-Debrid: The key was refused.", canGoWithout: true)
            for isBack in [false, true] {
                let child = stop.card(isChild: true, isBack: isBack, hasPlace: true)
                XCTAssertEqual(child.title + ". " + child.text, "This can't be played right now. Ask a grown-up.")
                XCTAssertEqual(child.ways, kind == .missing ? [.close] : [.again, .close])
            }
            let adult = stop.card(isChild: false, isBack: false, hasPlace: false)
            XCTAssertEqual(adult.title, stop.title); XCTAssertEqual(adult.text, stop.text(inVideo: false))
            XCTAssertEqual(adult.ways, kind == .missing ? [.other, .without] : [.again, .other, .without])
        }
        let back = DebridStop(kind: .offline, canGoWithout: true).card(isChild: false, isBack: true, hasPlace: true, hasOthers: false)
        XCTAssertEqual(back.title, "Debrid is back"); XCTAssertEqual(back.text, "Your place is saved."); XCTAssertEqual(back.ways, [.again])
    }

    func testAChildNeverGoesAroundDebrid() {
        for (server, own) in [(true, true), (true, false), (false, true)] {
            XCTAssertEqual(StreamResolver.way(debrid: true, server: server, own: own, withoutDebrid: true, onlyDebrid: false, isChild: true), .debrid)
            XCTAssertNotEqual(StreamResolver.way(debrid: true, server: server, own: own, withoutDebrid: true, onlyDebrid: false), .debrid, "a grown-up's yes")
            XCTAssertEqual(StreamResolver.way(debrid: false, server: server, own: own, withoutDebrid: false, onlyDebrid: false, isChild: true), server ? .server : .own, "what the settings allow stays")
        }
    }

    func testAChildReadsNoReason() {
        let line = "This can't be played right now. Ask a grown-up."
        XCTAssertEqual(PlayRemedy.refusal("This kind of link can't be opened on Apple TV", isChild: true), line)
        XCTAssertEqual(PlayRemedy.refusal("This add-on needs to be configured first", isChild: true), PlayRemedy.askAGrownUp)
        XCTAssertEqual(PlayRemedy.refusal("No seeders", isChild: false), "No seeders")
        let failure = PlayerFailure(title: "None of the streams could be played", detail: "The server refused access.", canTryAnotherStream: true)
        let child = failure.shown(isChild: true)
        XCTAssertEqual(child.title + ". " + (child.detail ?? ""), line); XCTAssertFalse(child.canTryAnotherStream)
        XCTAssertEqual(failure.shown(isChild: false), failure)
        let trailer = PlayerFailure(title: "YouTube only gives the first part", detail: nil, canTryAnotherStream: false, youtubeID: "x")
        XCTAssertEqual(trailer.shown(isChild: true), trailer)
    }

    func testAChildReadsNoReasonAfterTheLastTry() {
        let settings = AppSettings.shared, before = settings.activeProfileID, kid = settings.addProfile(name: "Kim", isKid: true).id
        defer { settings.switchProfile(to: before); settings.deleteProfile(id: kid) }
        let model = StreamPickerModel(item: MediaItem(id: "tmdb:1", type: .movie, title: "Made-up"), episode: nil, episodes: [], autoPlay: false)
        settings.switchProfile(to: kid)
        // A copy on a home server, outside the picker.
        let server = NothingStarts.words(for: MediaServerError.unauthorized)
        XCTAssertEqual(NothingStarts.title(over: server, usual: "Couldn't play") + ". " + server, "This can't be played right now. Ask a grown-up.")
        for age in [MediaServerError.notForChild("Made-up"), .ageUnchecked("Made-up")] {
            XCTAssertEqual(NothingStarts.words(for: age), age.errorDescription, "no fault, so it stays")
        }
        let words = model.exhaustedWords(4)
        XCTAssertEqual(words.title + ". " + words.message, "This can't be played right now. Ask a grown-up.")
    }

    private func torrent(_ playability: StreamPlayability = .playable) -> RankedStream {
        RankedStream(id: "made-up", offer: StreamOffer(infoHash: String(repeating: "a", count: 40)), facts: ParsedStreamFacts(), score: 0, reasons: [],
                     tier: .p1080, titleLine: "Made-up", detailLine: "", addon: StreamAddonRef(id: "a", name: "Addon", transportUrl: "", priority: 0),
                     addonReturnIndex: 0, isCached: false, playability: playability)
    }

    /// Only a grown-up answers "Play this torrent?" (BUG 747).
    func testAChildIsNeverAskedAboutTorrents() {
        for byHand in [false, true] {
            var p = StreamPreferences()
            p.isForChild = true
            guard case .torrentForGrownUp? = p.missingYes(byHand: byHand) else { return XCTFail("a child was asked") }
            p.torrentNoticeShown = true
            XCTAssertNil(p.missingYes(byHand: byHand), "a grown-up's yes counts for the child too")
        }
        var adult = StreamPreferences()
        guard case .torrentNotice? = adult.missingYes(byHand: false) else { return XCTFail("a grown-up wasn't asked") }
        XCTAssertNil(adult.missingYes(byHand: true))
        adult.torrentNoticeShown = true
        XCTAssertNil(adult.missingYes(byHand: false))
        XCTAssertEqual(StreamResolveError.torrentForGrownUp.errorDescription, "This can't be played right now. Ask a grown-up.")
    }

    /// A streaming server fetches torrents too: at home or elsewhere, nobody's goes there unasked (BUG 783).
    func testAStreamingServerWaitsForAGrownUpsYes() async throws {
        let item = MediaItem(id: "tmdb:1", type: .movie, title: "Made-up")
        /// What stopped it: the question, the line for a child, or neither. Nothing answers at these addresses.
        func stopped(_ p: StreamPreferences, byHand: Bool = false) async -> String {
            do { _ = try await StreamResolver.resolveDetailed(torrent(), item: item, episode: nil, withoutDebrid: byHand, preferences: p); return "played" }
            catch StreamResolveError.torrentNotice { return "asked" }
            catch StreamResolveError.torrentForGrownUp { return "for a grown-up" }
            catch StreamResolveError.streamingServer { return "server" }
            catch { return "off" }
        }
        for address in ["http://127.0.0.1:1", "https://server.invalid"] {
            for engine in [false, true] {
                var p = StreamPreferences()
                p.remoteServerURL = address; p.torrentEngine = engine
                XCTAssertFalse(p.canStreamTorrents, "auto-play doesn't take it by itself")
                var said = await stopped(p)
                XCTAssertEqual(said, "asked")
                p.isForChild = true
                said = await stopped(p)
                XCTAssertEqual(said, "for a grown-up")
                said = await stopped(p, byHand: true)
                XCTAssertEqual(said, "for a grown-up")
                // One yes of a grown-up, for the child too.
                p.torrentNoticeShown = true
                XCTAssertTrue(p.canStreamTorrents)
                said = await stopped(p)
                XCTAssertEqual(said, "server")
                p.isForChild = false
                said = await stopped(p)
                XCTAssertEqual(said, "server")
                p.torrentsDisabled = true
                XCTAssertFalse(p.canStreamTorrents)
                said = await stopped(p)
                XCTAssertEqual(said, "off")
                p.torrentsDisabled = false; p.neverWithoutDebrid = true
                said = await stopped(p)
                XCTAssertEqual(said, "off")
            }
        }
        // With debrid it plays there, without a question.
        XCTAssertEqual(StreamResolver.way(debrid: true, server: true, own: true, withoutDebrid: false, onlyDebrid: false), .debrid)
    }

    func testAChildsYesIsNeverKept() throws {
        let settings = AppSettings.shared, before = settings.activeProfileID, shown = settings[.torrentYes]
        let kid = settings.addProfile(name: "Kim", isKid: true).id
        defer { settings.switchProfile(to: before); settings.deleteProfile(id: kid); settings[.torrentYes] = shown }
        settings[.torrentYes] = false
        settings.switchProfile(to: kid)
        let model = StreamPickerModel(item: MediaItem(id: "tmdb:1", type: .movie, title: "Made-up"), episode: nil, episodes: [], autoPlay: false)
        // It can't play here, so nothing is opened.
        model.agreeToTorrents(torrent(.unsupported(reason: "No seeders")))
        XCTAssertFalse(settings[.torrentYes])
    }

    func testTheOpeningLineOfAChildNamesNoService() {
        var p = StreamPreferences()
        p.debridKeys = [.realDebrid: "made-up"]
        XCTAssertEqual(PlayEngine.resolvingCaption(for: torrent(), preferences: p), "Checking Real-Debrid…")
        p.isForChild = true
        XCTAssertEqual(PlayEngine.resolvingCaption(for: torrent(), preferences: p), "Opening…")
    }

    // MARK: Off forgets the yes to torrents (BUG 752)

    func testTheSwitchForgetsTheYesInAnyProfile() {
        let settings = AppSettings.shared, before = settings.activeProfileID, shown = settings[.torrentYes]
        let kid = settings.addProfile(name: "Kim", isKid: true).id
        defer { settings.switchProfile(to: before); settings.deleteProfile(id: kid); settings[.torrentYes] = shown }
        settings[.torrentYes] = true
        settings.switchProfile(to: kid)
        TorrentEngine.turn(on: true)
        XCTAssertTrue(settings[.torrentYes] && settings[.torrentEngine])
        TorrentEngine.turn(on: false)
        XCTAssertFalse(settings[.torrentEngine])
        TorrentEngine.turn(on: true)
        settings.switchProfile(to: before)
        XCTAssertFalse(settings[.torrentYes], "one yes for the whole Apple TV")
    }

    func testABackupNeverBringsTheYesBack() throws {
        let settings = AppSettings.shared, shown = settings[.torrentYes]
        defer { settings[.torrentYes] = shown }
        settings[.torrentYes] = true
        var backup = try HarborBackup.current(code: nil)
        let key = "harbor.g." + SettingKey<Bool>.torrentYes.name, old = "harbor.g." + SettingKey<Bool>.torrentNoticeShown.name
        XCTAssertNil(backup.values[key]); XCTAssertNil(backup.values[old])
        // 1.6.0 put its yes in the file.
        let yes = String(data: try XCTUnwrap(UserDefaults.standard.data(forKey: key)), encoding: .utf8)
        backup.values[key] = yes; backup.values[old] = yes
        settings[.torrentYes] = false
        try HarborBackup.decode(backup.encoded()).apply()
        let kept = UserDefaults.standard.data(forKey: key).map { String(decoding: $0, as: UTF8.self) } ?? ""
        XCTAssertFalse(kept.contains("true"), "read from the store, not from what the app holds in memory")
        XCTAssertFalse(settings[.torrentYes])
    }

    /// Torrents off in a backup is like the switch (BUG 758).
    func testABackupWithTorrentsOffForgetsTheYes() throws {
        let settings = AppSettings.shared, before = settings.activeProfileID, shown = settings[.torrentYes]
        let kid = settings.addProfile(name: "Kim", isKid: true).id
        defer { settings.switchProfile(to: before); settings.deleteProfile(id: kid); settings[.torrentYes] = shown }
        settings.switchProfile(to: kid)
        TorrentEngine.turn(on: true)
        let on = try HarborBackup.current(code: nil).encoded()
        TorrentEngine.turn(on: false)
        let off = try HarborBackup.current(code: nil).encoded()
        TorrentEngine.turn(on: true)
        settings[.torrentYes] = true
        try HarborBackup.decode(on).apply()
        XCTAssertTrue(settings[.torrentYes], "torrents on in the file says nothing about the yes")
        try HarborBackup.decode(off).apply()
        XCTAssertFalse(settings[.torrentEngine])
        XCTAssertFalse(settings[.torrentYes])
        TorrentEngine.turn(on: true)
        XCTAssertFalse(settings[.torrentYes], "the next torrent asks a grown-up")
    }

    /// "Never play torrents" is a no as well, in any profile (BUG 782).
    func testNeverPlayTorrentsTakesTheYesBack() throws {
        let settings = AppSettings.shared, before = settings.activeProfileID, shown = settings[.torrentYes]
        let kid = settings.addProfile(name: "Kim", isKid: true).id, mum = settings.addProfile(name: "Mum").id
        defer { settings.switchProfile(to: before); settings.deleteProfile(id: kid); settings.deleteProfile(id: mum); settings[.torrentYes] = shown }
        for one in [kid, mum] {
            settings.switchProfile(to: one)
            settings[.torrentYes] = true
            settings[.streamTorrentsDisabled] = false
            XCTAssertTrue(settings[.torrentYes], "off is no yes and no no")
            settings.binding(.streamTorrentsDisabled).wrappedValue = true
            XCTAssertFalse(settings[.torrentYes])
            settings[.streamTorrentsDisabled] = false
            XCTAssertFalse(settings[.torrentYes], "the next torrent asks a grown-up")
        }
        // A profile that isn't open, as the sync or a grown-up may write it.
        settings[.torrentYes] = true
        settings.set(.streamTorrentsDisabled, true, of: kid)
        XCTAssertFalse(settings[.torrentYes])
        // Mum says yes for herself: the same "never" coming in again for Kim changes nothing.
        settings[.torrentYes] = true
        settings.set(.streamTorrentsDisabled, true, of: kid)
        XCTAssertTrue(settings[.torrentYes])
        // The line of the sync, on another device's word.
        let line = try XCTUnwrap(CloudSettings.lines.first { $0.key == "set|tvos|" + SettingKey<Bool>.streamTorrentsDisabled.name })
        line.write([line.key: .bool(true)])
        XCTAssertTrue(settings[.streamTorrentsDisabled])
        XCTAssertFalse(settings[.torrentYes])
        line.write([line.key: .bool(false)])
        XCTAssertFalse(settings[.torrentYes], "no sync brings it back")
    }

    func testABackupWithNeverPlayTorrentsTakesTheYesBack() throws {
        let settings = AppSettings.shared, before = settings.activeProfileID, shown = settings[.torrentYes]
        let mum = settings.addProfile(name: "Mum").id
        defer { settings.switchProfile(to: before); settings.deleteProfile(id: mum); settings[.torrentYes] = shown }
        settings.switchProfile(to: mum)
        settings[.streamTorrentsDisabled] = true
        let never = try HarborBackup.current(code: nil).encoded()
        settings[.streamTorrentsDisabled] = false
        settings[.torrentYes] = true
        let fine = try HarborBackup.current(code: nil).encoded()
        try HarborBackup.decode(fine).apply()
        XCTAssertTrue(settings[.torrentYes])
        try HarborBackup.decode(never).apply()
        XCTAssertTrue(settings[.streamTorrentsDisabled])
        XCTAssertFalse(settings[.torrentYes])
        try HarborBackup.decode(fine).apply()
        XCTAssertFalse(settings[.torrentYes], "no backup brings it back")
    }

    /// 1.6.0, 1060103 and 1060104 all kept the yes like this, and nobody knows whether a child gave it (BUG 770).
    func testAYesOfAnOlderVersionIsAskedOnceMore() {
        let settings = AppSettings.shared, before = settings.activeProfileID, shown = settings[.torrentYes], old = settings[.torrentNoticeShown]
        let kid = settings.addProfile(name: "Kim", isKid: true).id, mum = settings.addProfile(name: "Mum").id
        defer {
            settings.switchProfile(to: before); settings.deleteProfile(id: kid); settings.deleteProfile(id: mum)
            settings[.torrentYes] = shown; settings[.torrentNoticeShown] = old
        }
        settings.reset(.torrentYes)
        settings[.torrentNoticeShown] = true
        settings.switchProfile(to: kid)
        guard case .torrentForGrownUp? = StreamPreferences.current().missingYes(byHand: false) else { return XCTFail("a child's own yes counted") }
        settings.switchProfile(to: mum)
        guard case .torrentNotice? = StreamPreferences.current().missingYes(byHand: false) else { return XCTFail("a grown-up wasn't asked again") }
        settings[.torrentYes] = true
        XCTAssertNil(StreamPreferences.current().missingYes(byHand: false))
        TorrentEngine.turn(on: false)
        XCTAssertFalse(settings[.torrentYes])
        XCTAssertTrue(settings[.torrentNoticeShown], "the older version finds its own yes after going back")
    }

    /// Torrents off without the switch of this version (BUG 770).
    func testAStartWithTorrentsOffEverywhereForgetsTheYes() throws {
        let settings = AppSettings.shared, before = settings.activeProfileID, store = UserDefaults.standard
        let kid = settings.addProfile(name: "Kim", isKid: true).id
        let kept = store.dictionaryRepresentation().filter { $0.key.hasPrefix("harbor.") }
        defer {
            for key in store.dictionaryRepresentation().keys where key.hasPrefix("harbor.") && kept[key] == nil { store.removeObject(forKey: key) }
            for (key, value) in kept { store.set(value, forKey: key) }
            settings.cache = [:]
            settings.switchProfile(to: before); settings.deleteProfile(id: kid)
        }
        func yesAfterAStart() -> Bool { settings[.torrentYes] = true; return AppSettings()[.torrentYes] }
        for one in settings.profiles { settings.set(.torrentEngine, false, of: one.id) }
        XCTAssertFalse(yesAfterAStart())
        settings.set(.torrentEngine, true, of: kid)
        XCTAssertTrue(yesAfterAStart(), "still on in one profile")
        let engine = "harbor.p.\(kid)." + SettingKey<Bool>.torrentEngine.name
        XCTAssertNotNil(store.data(forKey: engine))
        store.set(Data("{".utf8), forKey: engine)
        XCTAssertTrue(yesAfterAStart(), "what can't be read is not off")
        settings.set(.torrentEngine, false, of: kid)
        XCTAssertFalse(yesAfterAStart())
        // A streaming server plays them without the switch, "Never play torrents" stops both (BUG 782).
        settings.set(.streamRemoteServerURL, "http://server.invalid:11470", of: kid)
        XCTAssertTrue(yesAfterAStart())
        settings.set(.streamTorrentsDisabled, true, of: kid)
        XCTAssertFalse(yesAfterAStart())
        settings.set(.streamTorrentsDisabled, false, of: kid)
        settings.set(.streamRemoteServerURL, "", of: kid)
        // One profile of the list can't be read: nobody knows what it had.
        var list = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(store.data(forKey: AppSettings.profilesKey))) as? [Any])
        list.append(["broken": true])
        store.set(try JSONSerialization.data(withJSONObject: list), forKey: AppSettings.profilesKey)
        XCTAssertTrue(yesAfterAStart())
    }

    // MARK: Nothing came (BUG 757)

    func testAChildReadsNothingAboutAddonsWhenNothingCame() {
        let settings = AppSettings.shared, before = settings.activeProfileID
        let kid = settings.addProfile(name: "Kim", isKid: true).id, mum = settings.addProfile(name: "Mum", isKid: false).id
        defer { settings.switchProfile(to: before); for id in [kid, mum] { settings.deleteProfile(id: id) } }
        var none = StreamCollection()
        none.addons = [StreamAddonStatus(id: "a", name: "Made-up add-on", state: .empty)]
        settings.switchProfile(to: mum)
        XCTAssertEqual(StreamPickerView.emptyWords(none, hasDebrid: true).message, "Pier asked 1 add-on and got nothing back.")
        settings.switchProfile(to: kid)
        for hasDebrid in [false, true] {
            let words = StreamPickerView.emptyWords(none, hasDebrid: hasDebrid)
            XCTAssertEqual(words.title + ". " + words.message, "This can't be played right now. Ask a grown-up.")
        }
    }

    func testTheLoadingLineOfAChildCountsNoAddons() {
        let settings = AppSettings.shared, before = settings.activeProfileID
        let kid = settings.addProfile(name: "Kim", isKid: true).id, mum = settings.addProfile(name: "Mum", isKid: false).id
        defer { settings.switchProfile(to: before); for id in [kid, mum] { settings.deleteProfile(id: id) } }
        var coming = StreamCollection()
        coming.addons = [StreamAddonStatus(id: "a", name: "Made-up", state: .loading), StreamAddonStatus(id: "b", name: "Another", state: .empty)]
        settings.switchProfile(to: mum)
        XCTAssertEqual(StreamPickerModel.summary(coming, shown: 0, isLoading: true), "Searching · 1 add-on loading")
        settings.switchProfile(to: kid)
        XCTAssertEqual(StreamPickerModel.summary(coming, shown: 0, isLoading: true), "Opening…")
        coming.addons.removeFirst()
        XCTAssertEqual(StreamPickerModel.summary(coming, shown: 0, isLoading: false), "No sources", "nothing is on its way")
    }

    func testASourceNamesNoAddonOrServiceToAChild() {
        let settings = AppSettings.shared, before = settings.activeProfileID
        let kid = settings.addProfile(name: "Kim", isKid: true).id, mum = settings.addProfile(name: "Mum", isKid: false).id
        defer { settings.switchProfile(to: before); for id in [kid, mum] { settings.deleteProfile(id: id) } }
        var found = torrent()
        found.detailLine = "Addon · 2 GB · RD+"
        found.isCached = true
        found.origin = .torrent
        found.facts.size = 2_000_000_000
        found.facts.seeders = 12
        found.facts.cached = [.realDebrid: true]
        found.facts.filenameLine = "[RD+] Addon Harbour"
        var coming = StreamCollection()
        coming.addons = [StreamAddonStatus(id: "a", name: "Made-up", state: .loading)]
        let copy = MediaServerCopy(connection: MediaServerConnection(id: "s", provider: .plex, name: "Living Room", origin: "http://127.0.0.1:9", userID: "1", token: ""),
                                   entry: MediaServerEntry(serverID: "1", connectionID: "s", kind: .movie, title: "Harbour"),
                                   version: MediaServerVersion(id: "v", container: "mkv"))
        var request = PlaybackRequest(url: URL(string: "http://127.0.0.1:9/a.mkv")!, title: "Harbour")
        request.sourceLabel = "1080p · Addon · Real-Debrid"
        func badges() -> [String] { PlayPickerFormat.badges(for: found, configured: [.realDebrid]) }
        func cached() -> String? { PlayPickerFormat.cachedLabel(for: found, configured: [.realDebrid]) }

        settings.switchProfile(to: mum)
        XCTAssertEqual(StreamPickerModel.summary(coming, shown: 0, isLoading: true, listed: true), "Searching · 1 add-on loading")
        XCTAssertEqual(StreamPickerModel.shownAddons(coming).count, 1)
        XCTAssertEqual(StreamPickerModel.openingCaption(torrent: "Connected to 12 people", caption: "Opening…"), "Connected to 12 people")
        XCTAssertEqual(StreamPickerModel.openingCaption(torrent: nil, caption: "Opening…"), "Opening…")
        XCTAssertEqual(found.shownDetail, "Addon · 2 GB · RD+")
        XCTAssertEqual(PlayPickerFormat.footnote(for: found), "Addon · [RD+] Addon Harbour")
        XCTAssertEqual(cached(), "Cached on Real-Debrid")
        XCTAssertTrue(badges().contains("12 seeds") && badges().contains("Torrent"))
        XCTAssertTrue(copy.detail.hasPrefix("Plex · Living Room · MKV"), copy.detail)
        XCTAssertEqual(request.shownSource, request.sourceLabel)

        settings.switchProfile(to: kid)
        XCTAssertEqual(StreamPickerModel.summary(coming, shown: 0, isLoading: true, listed: true), "Looking for more…")
        XCTAssertTrue(StreamPickerModel.shownAddons(coming).isEmpty)
        XCTAssertEqual(StreamPickerModel.openingCaption(torrent: "Connected to 12 people", caption: "Opening…"), "Opening…")
        XCTAssertEqual(found.shownDetail, StreamFormat.bytes(2_000_000_000))
        XCTAssertEqual(PlayPickerFormat.footnote(for: found), "")
        found.offer.behaviorHints = StreamOffer.Hints()
        found.offer.behaviorHints?.filename = "[made-up-site.example] Harbour.1080p-GROUP.mkv"
        found.facts.releaseGroup = "GROUP"
        XCTAssertEqual(PlayPickerFormat.footnote(for: found), "", "nor the file, which names a site and a group (BUG 801)")
        XCTAssertEqual(cached(), "Instant")
        XCTAssertFalse(badges().contains("12 seeds") || badges().contains("Torrent"))
        XCTAssertTrue(copy.detail.hasPrefix("MKV"), copy.detail)
        XCTAssertNil(request.shownSource)
        coming.addons = []
        coming.hidden = [StreamRejection(key: "a", offer: StreamOffer(), facts: ParsedStreamFacts(), addonName: "Made-up", reason: "cam-hidden")]
        XCTAssertEqual(StreamPickerModel.summary(coming, shown: 0, isLoading: false), "No sources", "nor how many were left out")
    }

    /// The same examples in both apps (ChildTrackNameTests on the iPhone, ChildChangeTVTests on the Apple TV).
    private static let untagged: [(lang: String?, title: String?, shown: String)] = [
        (nil, "Japanese - 5.1", "Japanese"), (nil, "English", "English"), (nil, "[made-up-site.example] FRENCH", "French"), (nil, "[Hindi] Dubbed", "Hindi"),
        ("und", "Commentary_Spanish", "Spanish"), ("made-up-site.example", "German SDH", "German"), (nil, "Brazilian Portuguese (640 kbps)", "Portuguese"),
        (nil, "English for the hard of hearing", "English"), (nil, "English (Forced)", "English"), (nil, "Deutsch", "German"), (nil, "日本語 5.1", "Japanese"),
        (nil, "Filipino", "Filipino"), ("eng", "Japanese", "English"),
        // The name of the film or of the release, and more than one language, say nothing for sure (BUG 810).
        (nil, "The.Italian.Job.2003.1080p.BluRay", "Unknown"), (nil, "The English Patient", "Unknown"), (nil, "Finnish Line", "Unknown"),
        (nil, "[made-up-site.example] The Italian Job", "Unknown"), (nil, "English 1080p", "Unknown"), (nil, "French GROUP", "Unknown"),
        (nil, "Italian 2003", "Unknown"), (nil, "The English", "Unknown"), (nil, "Dubbed: Hindi, English", "Unknown"), (nil, "[english-subs.example] 5.1", "Unknown"),
        (nil, "Polished", "Unknown"), (nil, "[made-up-site.example] GROUP", "Unknown"), (nil, nil, "Unknown"),
    ]
    func testALanguageOnlyTheTitleNames() {
        for (n, example) in Self.untagged.enumerated() {
            for kind in [PlayerTrack.Kind.audio, .sub] {
                let track = PlayerTrack(id: 1, kind: kind, title: example.title, lang: example.lang)
                XCTAssertEqual(PlayerTrackSelection.rows([track], forChild: true).first?.title, example.shown, "\(kind) \(n)")
            }
            let offer = SubtitleOffer(url: "http://127.0.0.1:9/a", lang: example.lang, label: example.title)
            XCTAssertEqual(PlayerTrackSelection.offerRow(offer, index: 0, count: 1, forChild: true).title, example.shown, "found online \(n)")
        }
    }

    /// Audio and subtitle tracks: a child reads the language and the kind, never what the file or an addon wrote (BUG 804).
    func testATrackNamesNoSiteOrGroupToAChild() {
        let site = "[made-up-site.example] GROUP"
        let audio = [PlayerTrack(id: 1, kind: .audio, title: site, lang: "eng", channelCount: 6),
                     PlayerTrack(id: 2, kind: .audio, title: "Commentary by " + site, lang: "eng", channelCount: 2),
                     PlayerTrack(id: 3, kind: .audio, title: site), PlayerTrack(id: 4, kind: .audio, title: site, lang: "made-up-site.example")]
        let subtitles = [PlayerTrack(id: 1, kind: .sub, title: site, lang: "eng", isForced: true),
                         PlayerTrack(id: 2, kind: .sub, title: "English SDH " + site, lang: "eng"),
                         PlayerTrack(id: 3, kind: .sub, title: site, lang: "hi")]
        let offers = [SubtitleOffer(url: "http://127.0.0.1:9/a", lang: "eng", label: site), SubtitleOffer(url: "http://127.0.0.1:9/b", lang: "eng", label: site + " SDH"),
                      SubtitleOffer(url: "http://127.0.0.1:9/c", lang: "made-up-site.example", label: site)]
        let sound = PlayerTrackSelection.rows(audio, forChild: true), text = PlayerTrackSelection.rows(subtitles, forChild: true)
        XCTAssertEqual(sound.map(\.title), ["English", "English 2", "Unknown", "Unknown 2"])
        XCTAssertEqual(sound.map(\.detail), ["5.1", "Commentary · Stereo", nil, nil])
        XCTAssertEqual(text.map(\.title), ["English", "English 2", "Hindi"])
        XCTAssertEqual(text.map(\.detail), ["Forced", "For the hard of hearing", nil])
        let row = PlayerTrackSelection.offerRow(offers[1], index: 1, count: 2, forChild: true)
        XCTAssertEqual(row.title, "English")
        XCTAssertEqual(row.detail, "Option 2 of 2 · For the hard of hearing")
        // What the phone's remote is sent.
        let labels = PlayerTrackSelection.offerLabels(offers, forChild: true)
        XCTAssertEqual(labels, ["English · Option 1", "English · Option 2 · For the hard of hearing", "Unknown · Option 1"])
        for word in (sound + text).flatMap({ [$0.title, $0.detail ?? ""] }) + labels {
            for part in ["made-up", "group", "example"] { XCTAssertFalse(word.lowercased().contains(part), word) }
        }
        XCTAssertEqual(PlayerTrackSelection.rows(audio, forChild: false).first?.detail, site + " · 5.1", "a grown-up sees all of it")
        XCTAssertEqual(PlayerTrackSelection.offerRow(offers[0], index: 0, count: 2, forChild: false).title, site)
        XCTAssertEqual(PlayerTrackSelection.offerLabels(offers, forChild: false).first, "English · " + site)
    }

    /// A home server's own page: the server is named, the file is not (BUG 801).
    func testAFileOnAHomeServerIsNotNamedToAChild() {
        let settings = AppSettings.shared, before = settings.activeProfileID
        let kid = settings.addProfile(name: "Kim", isKid: true).id, mum = settings.addProfile(name: "Mum", isKid: false).id
        defer { settings.switchProfile(to: before); for id in [kid, mum] { settings.deleteProfile(id: id) } }
        let name = "[made-up-site.example] Harbour.1080p-GROUP"
        let bare = MediaServerVersion(id: "v", name: name, filename: name + ".mkv")
        let full = MediaServerVersion(id: "w", name: name, filename: name + ".mkv", container: "mkv", resolution: "1080p", edition: name)
        settings.switchProfile(to: mum)
        XCTAssertEqual(bare.qualityLabel, name)
        XCTAssertEqual(bare.rowDetail, name + ".mkv")
        XCTAssertEqual(full.rowDetail, "MKV · " + name)
        settings.switchProfile(to: kid)
        XCTAssertEqual(bare.qualityLabel, "Original")
        XCTAssertNil(bare.rowDetail)
        XCTAssertEqual(full.qualityLabel, "1080p")
        XCTAssertEqual(full.rowDetail, "MKV")
    }
}
