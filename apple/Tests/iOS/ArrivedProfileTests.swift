@testable import Harbor
import XCTest

/// A profile whose PIN is on another device, on this phone (BUG 547, part B). When it is locked is in `ArrivedLockTests`.
@MainActor
final class ArrivedProfileTests: XCTestCase {
    private var store: ProfileStore { .shared }
    private var before = "", made: [String] = [], kept: [String: String] = [:], parental: String?

    override func setUp() async throws {
        try XCTSkipIf(store.hasGrownUpPin, "someone set one on this device")
        before = store.activeID
        store.pins = .init(get: { [unowned self] in kept[$0] }, isOutOfReach: { _ in false }, set: { [unowned self] in kept[$1] = $0; return true }, parental: { [unowned self] in parental })
    }
    override func tearDown() async throws {
        guard !before.isEmpty else { return }
        for id in made { store.isProven(id) }
        for id in made { store.openArrived(id); store.setPin(nil, for: id) }
        store.switchTo(before, parent: true)
        for id in made { store.delete(id) }
        store.pins = .init(); store.noteLocks(); store.isPicking = false
        UserDefaults.standard.removeObject(forKey: "harbor.profiles.lockedByLoss")
        (before, made, kept, parental) = ("", [], [:], nil)
    }
    private func arrives(_ name: String, kid: Bool = false) -> Profile {
        let new = store.addArrived(Profile(id: "", name: name, kid: kid ? KidSettings() : nil))
        made.append(new.id)
        store.lockArrived(new.id, wasHere: false)
        return new
    }

    // MARK: Without a grown-up's PIN behind it (BUG 882)

    private func comes(_ name: String, kid: Bool = false, locked: Bool = false, isProven: Bool = false) -> Profile {
        let new = store.addArrived(Profile(id: "", name: name, kid: kid ? KidSettings() : nil), locked: locked, isProven: isProven)
        made.append(new.id)
        return new
    }
    func testAnUnprovenOneAsksForAGrownUpsPin() {
        let mum = comes("Mum", isProven: true), kim = comes("Kim", kid: true, isProven: true)
        XCTAssertTrue(store.setPin("2468", for: mum.id))
        let ann = comes("Ann"), bo = comes("Bo", kid: true)
        XCTAssertEqual(store.asking.map(\.id), [ann.id, bo.id], "nobody who was here")
        store.noteLocks()
        XCTAssertTrue(store.asks(ann.id), "after a restart too")
        let open = store.activeID
        store.switchTo(ann.id, parent: true)
        XCTAssertEqual(store.activeID, open)
        XCTAssertFalse(store.setPin("1111", for: ann.id), "no PIN of its own from outside")
        var changed = ann
        changed.name = "Anna"
        store.update(changed)
        XCTAssertEqual(store.profiles.first { $0.id == ann.id }?.name, "Ann")
        XCTAssertEqual(store.editGate(for: ann, picking: true), .grownUpPin)
        XCTAssertFalse(store.approve("1111", for: ann.id))
        // One that comes while the page is up isn't named on it.
        let named = store.asking.map(\.id), eve = comes("Eve")
        XCTAssertFalse(store.askNote(named, for: ann.id).text.contains("Eve")); XCTAssertTrue(store.askNote(named, for: ann.id).text.contains("Ann and Bo"))
        XCTAssertTrue(store.approve("2468", for: ann.id, named: named))
        XCTAssertEqual(store.asking.map(\.id), [eve.id], "one PIN is for all that were named")
        XCTAssertTrue(store.approve("2468", for: eve.id))
        store.switchTo(ann.id)
        XCTAssertEqual(store.activeID, ann.id)
        // Later ones ask again, and those let in don't.
        let dan = comes("Dan")
        XCTAssertEqual(store.asking.map(\.id), [dan.id])
        store.switchTo(kim.id, parent: true)
        XCTAssertEqual(store.activeID, kim.id)
    }
    /// Sync data was lost and the only grown-up's profile is locked for it: no PIN is spoken of until somebody was let into that one (BUG 916).
    func testWithoutAPinThatCountsNoneIsPromised() {
        let mum = comes("Mum", isProven: true)
        _ = comes("Kim", kid: true, isProven: true)
        let ann = comes("Ann"), bo = comes("Bo", kid: true)
        store.lockArrived(mum.id, wasHere: false); store.waitsAfterLoss(for: mum.id)
        XCTAssertTrue(store.asks(ann.id)); XCTAssertFalse(store.canApprove(ann.id))
        XCTAssertEqual(store.askNote([ann.id], for: ann.id).text, "This profile was added on another device.")
        XCTAssertEqual(store.askNote([ann.id, bo.id], for: ann.id).text, "These profiles were added on another device: Ann and Bo.")
        // Then that one's PIN lets both in.
        XCTAssertTrue(store.setPinAfterUnlock("2468", for: mum.id))
        XCTAssertTrue(store.canApprove(ann.id))
        XCTAssertEqual(store.askNote([ann.id], for: ann.id).text, "This profile was added on another device. A grown-up's PIN opens it here.")
        XCTAssertTrue(store.approve("2468", for: ann.id, named: [ann.id, bo.id])); XCTAssertEqual(store.asking.map(\.id), [])
    }
    /// A page names, and its PIN opens, only those that open with every PIN that opens its own profile (BUG 940).
    func testAPageNamesOnlyThoseItsPinOpens() {
        let mum = comes("Mum", isProven: true), dad = comes("Dad", isProven: true), eve = comes("Eve", isProven: true)
        _ = comes("Kim", kid: true, isProven: true)
        // Eve's was locked after a loss, and Mum's first PIN came after Bo: it counts for Ann alone.
        store.lockArrived(eve.id, wasHere: false); store.waitsAfterLoss(for: eve.id)
        let bo = comes("Bo")
        XCTAssertTrue(store.setPin("2468", for: mum.id))
        let ann = comes("Ann")
        XCTAssertEqual(store.asking.map(\.id), [bo.id, ann.id])
        XCTAssertTrue(store.canApprove(ann.id)); XCTAssertFalse(store.canApprove(bo.id))
        let all = store.asking.map(\.id), alone = "This profile was added on another device. A grown-up's PIN opens it here."
        XCTAssertEqual(store.askNote(all, for: ann.id).text, alone)
        XCTAssertEqual(store.askNote(all, for: bo.id).text, "These profiles were added on another device: Bo and Ann.", "without a PIN both open together")
        // Dad's counts for both, so Bo's page may name Ann. Ann's may not name Bo: Mum's opens only her.
        XCTAssertTrue(store.setPin("1357", for: dad.id)); store.letInWith(dad.id)
        XCTAssertEqual(store.askNote(all, for: ann.id).text, alone)
        XCTAssertEqual(store.askNote(all, for: bo.id).text, "These profiles were added on another device: Bo and Ann. A grown-up's PIN opens them here.")
        XCTAssertFalse(store.approve("2468", for: bo.id, named: all))
        XCTAssertEqual(store.asking.map(\.id), all, "nobody opened by a PIN that isn't right there")
        XCTAssertTrue(store.approve("1357", for: ann.id, named: all))
        XCTAssertEqual(store.asking.map(\.id), [bo.id], "nobody opens that the page didn't name")
        XCTAssertEqual(store.askNote(all, for: ann.id).text, alone, "the same words while the page goes away")
    }
    /// The names on an open page follow who still waits, and stay as they were once the right PIN was given (BUG 941).
    func testTheNamesOnAnOpenPageFollowWhoWaits() {
        let mum = comes("Mum", isProven: true), dad = comes("Dad", isProven: true)
        _ = comes("Kim", kid: true, isProven: true)
        XCTAssertTrue(store.setPin("2468", for: mum.id))
        let ann = comes("Ann").id, bo = comes("Bo", kid: true).id, dan = comes("Dan").id, all = [ann, bo, dan]
        let one = "This profile was added on another device. A grown-up's PIN opens it here."
        XCTAssertEqual(store.askNote(all, for: ann).text, "These profiles were added on another device: Ann, Bo and Dan. A grown-up's PIN opens them here.")
        // Dan's day was over, or he was let in elsewhere.
        store.isProven(dan)
        XCTAssertEqual(store.together(with: ann, of: all), [ann, bo])
        XCTAssertEqual(store.askNote(all, for: ann).text, "These profiles were added on another device: Ann and Bo. A grown-up's PIN opens them here.")
        store.isProven(bo)
        XCTAssertEqual(store.askNote(all, for: ann).text, one)
        XCTAssertTrue(store.approve("2468", for: ann, named: all)); XCTAssertEqual(store.askNote(all, for: ann).text, one)
        // Two pages later: Dad's PIN counts for Eve from the moment Fay is let in. Eve's name still doesn't come up on Fay's page.
        let eve = comes("Eve").id
        store.keepUnproven([eve: [mum.id]])
        XCTAssertTrue(store.setPin("1357", for: dad.id))
        store.keepUnproven([eve: [mum.id, dad.id]])
        let fay = comes("Fay").id, both = [eve, fay]
        XCTAssertEqual(store.askNote(both, for: fay).text, one)
        XCTAssertTrue(store.approve("1357", for: fay, named: both)); XCTAssertEqual(store.asking.map(\.id), [])
        store.keepUnproven([eve: []])
        XCTAssertEqual(store.askNote(both, for: fay).text, one, "the same words while the page goes away")
        // A later page has words of its own.
        XCTAssertEqual(store.askNote(both, for: eve).text, one)
    }
    /// Where no PIN counts, the way on speaks of none that somebody could know (BUG 939).
    func testTheWayOnWithoutAPin() {
        let mum = comes("Mum", isProven: true)
        _ = comes("Kim", kid: true, isProven: true)
        let ann = comes("Ann")
        store.lockArrived(mum.id, wasHere: false); store.waitsAfterLoss(for: mum.id)
        XCTAssertEqual(store.wayOn(for: ann.id), "Open without a grown-up's PIN")
        XCTAssertTrue(store.setPinAfterUnlock("2468", for: mum.id))
        XCTAssertEqual(store.wayOn(for: ann.id), "I don't know the PIN")
    }
    /// The PIN of one that still waits stands for no grown-up, wherever it is asked for.
    func testAWaitingOnesPinIsNoGrownUps() {
        let mum = comes("Mum", isProven: true), ann = comes("Ann"), kim = comes("Kim", kid: true, isProven: true)
        // It had one from before it was asked about.
        store.isProven(ann.id)
        XCTAssertTrue(store.setPin("2468", for: mum.id)); XCTAssertTrue(store.setPin("1111", for: ann.id))
        UserDefaults.standard.set([ann.id: [String]()], forKey: ProfileStore.unprovenKey)
        UserDefaults.standard.removeObject(forKey: ProfileStore.newPinsKey)
        store.noteLocks()
        XCTAssertTrue(store.asks(ann.id))
        XCTAssertFalse(store.checkGrownUpPin("1111")); XCTAssertNil(store.grownUpBehind)
        store.switchTo(kim.id, parent: true)
        XCTAssertFalse(store.checkGrownUpPin("1111"))
        XCTAssertTrue(store.checkGrownUpPin("2468")); XCTAssertEqual(store.grownUpBehind, mum.id)
        XCTAssertTrue(store.approve("2468", for: ann.id))
        XCTAssertTrue(store.checkGrownUpPin("1111")); XCTAssertEqual(store.grownUpBehind, ann.id)
    }
    /// A mark that can't be read is still one, and takes no other with it.
    func testADamagedMarkStillAsks() {
        let mum = comes("Mum", isProven: true)
        _ = comes("Kim", kid: true, isProven: true)
        XCTAssertTrue(store.setPin("2468", for: mum.id))
        let ann = comes("Ann"), bo = comes("Bo")
        UserDefaults.standard.set([ann.id: [String](), bo.id: 3] as [String: Any], forKey: ProfileStore.unprovenKey)
        store.noteLocks()
        XCTAssertEqual(store.asking.map(\.id), [ann.id, bo.id])
    }
    func testNobodyIsLockedOut() {
        let ann = comes("Ann")
        XCTAssertFalse(store.asks(ann.id), "no child and no PIN")
        let kim = comes("Kim", kid: true, isProven: true)
        XCTAssertFalse(store.asks(ann.id), "a child, but nobody has a PIN")
        store.switchTo(ann.id, parent: true)
        XCTAssertEqual(store.activeID, ann.id)
        XCTAssertTrue(store.setPin("2468", for: ann.id))
        XCTAssertFalse(store.asks(ann.id), "it was opened here: never asked later")
        store.setPin(nil, for: ann.id); store.delete(kim.id)
        let mum = comes("Mum", isProven: true)
        XCTAssertTrue(store.setPin("2468", for: mum.id))
        XCTAssertFalse(store.asks(comes("Bo", kid: true).id), "the only child asks nobody")
    }
    /// A child sets a first PIN after it came and lets itself in with that: it doesn't count. One after a way in does.
    func testAFirstPinThatCameLaterProvesNothing() {
        _ = comes("Kim", kid: true, isProven: true)
        let mum = comes("Mum", isProven: true), dad = comes("Dad", isProven: true), ann = comes("Ann")
        XCTAssertTrue(store.setPin("1111", for: mum.id))
        XCTAssertFalse(store.approve("1111", for: ann.id))
        XCTAssertFalse(store.asks(ann.id), "nobody can answer")
        parental = ParentalStore.record(for: "3333"); store.parentalPinIsNew()
        XCTAssertFalse(store.asks(ann.id))
        store.lockArrived(dad.id, wasHere: false)
        XCTAssertTrue(store.setPinAfterUnlock("2468", for: dad.id))
        XCTAssertTrue(store.asks(ann.id))
        XCTAssertFalse(store.approve("1111", for: ann.id)); XCTAssertFalse(store.approve("3333", for: ann.id))
        XCTAssertTrue(store.approve("2468", for: ann.id))
    }
    /// Its own PIN, set after a yes from the device that made it, isn't a grown-up's.
    func testItsOwnPinIsNoProof() {
        _ = comes("Kim", kid: true, isProven: true)
        let mum = comes("Mum", isProven: true)
        XCTAssertTrue(store.setPin("2468", for: mum.id))
        let ann = comes("Ann", locked: true)
        XCTAssertTrue(store.asks(ann.id) && store.isShut(ann.id))
        XCTAssertTrue(store.setPinAfterUnlock("9999", for: ann.id))
        XCTAssertTrue(store.asks(ann.id))
        XCTAssertFalse(store.approve("9999", for: ann.id))
        let dan = comes("Dan")
        XCTAssertFalse(store.approve("9999", for: dan.id), "nor for another one")
        XCTAssertTrue(store.approve("2468", for: ann.id))
        XCTAssertTrue(store.checkPin("9999", for: ann.id))
    }
    func testTheQuestionIsSavedBeforeTheProfile() {
        final class Seen: @unchecked Sendable { var looks = 0, open = 0 }
        let seen = Seen(), list = ProfileStore.key, marks = ProfileStore.unprovenKey
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: nil) { _ in
            let d = UserDefaults.standard
            guard let data = d.data(forKey: list), let all = try? JSONDecoder().decode([Profile].self, from: data) else { return }
            let held = d.dictionary(forKey: marks) ?? [:]
            for one in all where one.name == "Made-up Ann" { seen.looks += 1; if held[one.id] == nil { seen.open += 1 } }
        }
        _ = comes("Made-up Ann")
        NotificationCenter.default.removeObserver(watch)
        XCTAssertGreaterThan(seen.looks, 0); XCTAssertEqual(seen.open, 0)
    }

    func testAGrownUpsProfileIsShut() async throws {
        let mum = arrives("Mum")
        XCTAssertTrue(store.isShut(mum.id))
        XCTAssertTrue(store.hasPin(mum.id) && store.hasGrownUpPin)
        XCTAssertFalse(store.checksPin(of: mum.id))
        XCTAssertFalse(store.checkPin("2468", for: mum.id))
        XCTAssertFalse(store.pinNote(for: mum, "").canEnter)
        // A parental PIN that was here before is not its PIN.
        parental = ParentalStore.record(for: "1357")
        XCTAssertFalse(store.checkPin("1357", for: mum.id))
        XCTAssertFalse(store.isPinLost(mum.id), "so the phone's passcode is no way in")
        guard case .stays = await LostPin.way(into: mum) else { return XCTFail("the page for a lost PIN stays shut") }
        store.noteLocks()
        XCTAssertTrue(store.isShut(mum.id), "after a restart too")

        XCTAssertTrue(store.setPinAfterUnlock("2468", for: mum.id))
        XCTAssertFalse(store.isShut(mum.id))
        XCTAssertTrue(store.checkPin("2468", for: mum.id))
        XCTAssertTrue(store.setPin(nil, for: mum.id))
        XCTAssertFalse(store.hasPin(mum.id), "nothing of the lock is left")
    }
    /// Closed right after the profile was saved, it is locked all the same, and signing out doesn't open it (BUG 738).
    func testTheLockIsSavedBeforeTheProfile() {
        // Each time something is saved, whoever is in the list has its lock: the app may be closed at any of them.
        final class Seen: @unchecked Sendable { var looks = 0, open = 0 }
        let seen = Seen(), list = ProfileStore.key, locks = ProfileStore.arrivedKey
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: nil) { _ in
            let d = UserDefaults.standard
            guard let data = d.data(forKey: list), let all = try? JSONDecoder().decode([Profile].self, from: data) else { return }
            let locked = d.dictionary(forKey: locks) ?? [:]
            for one in all where one.name == "Made-up Mum" { seen.looks += 1; if locked[one.id] == nil { seen.open += 1 } }
        }
        let mum = store.addArrived(Profile(id: "", name: "Made-up Mum"), locked: true)
        made.append(mum.id)
        NotificationCenter.default.removeObserver(watch)
        XCTAssertGreaterThan(seen.looks, 0); XCTAssertEqual(seen.open, 0)
        XCTAssertTrue(store.isShut(mum.id))
        store.noteLocks(); store.openOwn()
        XCTAssertTrue(store.isShut(mum.id), "it came with the account")
    }
    /// The open profile becomes a child's, by hand or from another device: what plays is closed (BUG 700). Any other change lets it go on.
    func testTheFilmStopsWhenTheOpenProfileBecomesAChilds() {
        let film = PlaybackRequest(url: URL(string: "https://video.invalid/a.mp4")!, title: "Test")
        defer { PlayerPresenter.shared.closeNow() }
        func goesOn(_ change: () -> Void) -> Bool {
            PlayerPresenter.shared.current = film
            change()
            return PlayerPresenter.shared.current != nil
        }
        func new(_ name: String) -> Profile {
            let new = store.addArrived(Profile(id: "", name: name))
            made.append(new.id)
            return new
        }
        for isByHand in [true, false] {
            func change(_ profile: Profile, age: Int?) {
                var next = profile
                next.kid = age.map { var kid = KidSettings(); kid.age = $0; return kid }
                if isByHand { store.update(next) } else { store.arrived(next, age: age, account: nil) }
                XCTAssertEqual(store.profiles.first { $0.id == profile.id }?.kid?.age, age)
            }
            var open = new("Mum")
            let other = new("Kim")
            store.switchTo(open.id, parent: true)
            open.name = "Mama"
            XCTAssertTrue(goesOn { change(open, age: nil) }, "only a new name")
            XCTAssertTrue(goesOn { change(other, age: 7) }, "somebody else")
            XCTAssertFalse(goesOn { change(open, age: 7) }, isByHand ? "by hand" : "from another device")
            open.name = "Mia"
            XCTAssertTrue(goesOn { change(open, age: 7) }, "a child's new name")
            XCTAssertTrue(goesOn { change(open, age: 5) }, "still a child")
            XCTAssertTrue(goesOn { change(open, age: nil) }, "a grown-up's again")
        }
    }
    func testTheOpenOneGoesToWhoIsWatching() {
        let mum = store.addArrived(Profile(id: "", name: "Mum"))
        made.append(mum.id)
        store.switchTo(mum.id, parent: true)
        XCTAssertFalse(store.isPicking)
        store.lockArrived(mum.id, wasHere: true)
        XCTAssertTrue(store.isPicking)
        store.openOwn()
        XCTAssertFalse(store.isShut(mum.id), "signed out: it was in use here before")
        XCTAssertFalse(store.hasPin(mum.id))
    }
    /// Somebody set a PIN on it here before it arrived: that is no proof, neither for this profile nor for a child's.
    func testAPinFromBeforeIsNoWayIn() {
        let mum = store.addArrived(Profile(id: "", name: "Mum")), kid = arrives("Kim", kid: true)
        made.append(mum.id)
        XCTAssertTrue(store.setPin("2468", for: mum.id))
        store.lockArrived(kid.id, wasHere: false)
        store.lockArrived(mum.id, wasHere: true)
        XCTAssertTrue(store.isShut(mum.id))
        XCTAssertFalse(store.checkPin("2468", for: mum.id)); XCTAssertFalse(store.checkGrownUpPin("2468"))
        XCTAssertFalse(store.checksPin(of: mum.id)); XCTAssertFalse(store.checksPin(of: kid.id))
        XCTAssertFalse(store.pinNote(for: mum, "").canEnter)
        XCTAssertNil(store.sharedPin(mum.id), "it isn't given to other devices")
        store.switchTo(kid.id, parent: true)
        XCTAssertTrue(store.needsWayOut)
        store.openOwn()
        XCTAssertTrue(store.checkPin("2468", for: mum.id), "signed out: this phone's own again")
        store.lockArrived(mum.id, wasHere: true)
        // The very same PIN comes with the passphrase, or is chosen after a yes.
        store.setHeldPin("2468", for: mum.id)
        XCTAssertFalse(store.isShut(mum.id)); XCTAssertTrue(store.checkPin("2468", for: mum.id))
        store.lockArrived(mum.id, wasHere: true)
        XCTAssertTrue(store.setPinAfterUnlock("2468", for: mum.id))
        XCTAssertFalse(store.isShut(mum.id)); XCTAssertTrue(store.checksPin(of: mum.id))
    }
    func testTheSameDigitsSetAgainAreAnotherPin() throws {
        let mum = store.addArrived(Profile(id: "", name: "Mum"))
        made.append(mum.id)
        XCTAssertNil(store.pinStamp(of: mum.id))
        XCTAssertTrue(store.setPin("1111", for: mum.id))
        let first = try XCTUnwrap(store.pinStamp(of: mum.id))
        XCTAssertEqual(store.pinStamp(of: mum.id), first)
        XCTAssertTrue(store.setPin("1111", for: mum.id))
        XCTAssertNotEqual(try XCTUnwrap(store.pinStamp(of: mum.id)), first)
        store.lockArrived(mum.id, wasHere: true)
        XCTAssertNil(store.pinStamp(of: mum.id))
    }
    /// A paired TV of whoever holds this phone sends its PIN: that proves nothing.
    func testAPairedTVsPinIsNoWayIn() {
        let mum = store.addArrived(Profile(id: "", name: "Mum"))
        made.append(mum.id)
        store.adoptPin("1111", for: mum.id)
        XCTAssertTrue(store.checkPin("1111", for: mum.id))
        store.lockArrived(mum.id, wasHere: true)
        for pin in ["2222", "1111", nil] {
            store.adoptPin(pin, for: mum.id)
            XCTAssertTrue(store.isShut(mum.id)); XCTAssertTrue(store.hasPin(mum.id)); XCTAssertFalse(store.checkPin(pin ?? "1111", for: mum.id))
        }
        store.openOwn()
        XCTAssertTrue(store.checkPin("1111", for: mum.id), "signed out: this phone's own again")
    }
    /// The lock comes while that profile is open: it is asked who is there, and paired screens get and give nothing until somebody was let in.
    func testTheOpenProfileIsClosedAndSendsNothing() {
        let mum = store.addArrived(Profile(id: "", name: "Mum"))
        made.append(mum.id)
        XCTAssertTrue(store.setPin("2468", for: mum.id))
        store.switchTo(mum.id, parent: true); store.isPicking = false
        XCTAssertFalse(LinkCenter.shared.isShut)
        store.lockArrived(mum.id, wasHere: true)
        XCTAssertTrue(store.isPicking); XCTAssertTrue(LinkCenter.shared.isShut)
        LinkCenter.shared.sync()
        XCTAssertFalse(LinkCenter.shared.isSyncing)
        XCTAssertTrue(store.setPinAfterUnlock("1357", for: mum.id))
        XCTAssertFalse(LinkCenter.shared.isShut)
    }
    /// The page of a profile was open already when its lock came: what is saved there opens nothing.
    func testAnOpenPageIsNoWayIn() {
        let mum = store.addArrived(Profile(id: "", name: "Mum"))
        made.append(mum.id)
        XCTAssertTrue(store.setPin("2468", for: mum.id))
        store.lockArrived(mum.id, wasHere: true)
        XCTAssertFalse(store.setPin("1357", for: mum.id))
        XCTAssertTrue(store.isShut(mum.id)); XCTAssertFalse(store.checkPin("1357", for: mum.id))
        XCTAssertFalse(store.setPin(nil, for: mum.id))
        XCTAssertTrue(store.isShut(mum.id)); XCTAssertTrue(store.hasPin(mum.id))
        // A child's profile would open like any other.
        var turned = mum
        (turned.name, turned.kid) = ("Mia", KidSettings())
        store.update(turned)
        XCTAssertTrue(store.isShut(mum.id)); XCTAssertEqual(store.profiles.first { $0.id == mum.id }, mum)
        XCTAssertTrue(store.setPinAfterUnlock("1357", for: mum.id))
        XCTAssertFalse(store.isShut(mum.id)); XCTAssertTrue(store.checkPin("1357", for: mum.id))
        XCTAssertTrue(store.setPin("2468", for: mum.id), "from then on like any other")
    }
    func testAChildIsLetInButNotOut() {
        let kid = arrives("Kim", kid: true)
        XCTAssertFalse(store.isShut(kid.id) || store.hasPin(kid.id))
        store.switchTo(kid.id, parent: true)
        XCTAssertTrue(store.needsWayOut)
        store.switchTo(before)
        XCTAssertEqual(store.activeID, kid.id)
        XCTAssertEqual(KidsGate.door, .pin)
        XCTAssertFalse(store.grownUpPinNote().canEnter)
        XCTAssertEqual(store.editGate(for: kid, picking: false), .grownUpPin)
        store.openOwn()
        XCTAssertTrue(store.needsWayOut, "it came with the account")
        XCTAssertTrue(store.setPin("2468", for: before))
        defer { store.setPin(nil, for: before) }
        XCTAssertFalse(store.needsWayOut, "a grown-up's PIN is here now")
        XCTAssertTrue(store.checkGrownUpPin("2468"))
    }
    /// A phone in use, with a child and a grown-up who has no PIN here, and then a second child's profile arrives locked (BUG 686).
    func testAnotherChildsLockLeavesAWayOut() {
        let kid = store.addArrived(Profile(id: "", name: "Kim", kid: KidSettings()))
        made.append(kid.id)
        let second = arrives("Lee", kid: true)
        store.switchTo(kid.id, parent: true)
        XCTAssertTrue(store.needsGrownUp(for: before))
        XCTAssertTrue(store.needsWayOut)
        XCTAssertEqual(store.wayOutOwner?.id, second.id)
        store.lockArrived(kid.id, wasHere: true)
        XCTAssertEqual(store.wayOutOwner?.id, kid.id, "its own comes first")
        store.openArrived(kid.id)
        // A shut grown-up's keeps the child in just as well.
        store.openArrived(second.id)
        XCTAssertFalse(store.needsWayOut)
        let mum = arrives("Mum")
        XCTAssertEqual(store.wayOutOwner?.id, mum.id)
    }
    func testAGrownUpWithoutAPinHereMaySetOne() throws {
        let kid = store.addArrived(Profile(id: "", name: "Kim", kid: KidSettings()))
        made.append(kid.id)
        _ = arrives("Lee", kid: true)
        let own = try XCTUnwrap(store.profiles.first { $0.id == before })
        store.switchTo(before, parent: true)
        XCTAssertNil(store.firstPinNote(for: own))
        XCTAssertNotNil(store.firstPinNote(for: kid), "only their own")
        XCTAssertNotNil(store.firstPinNote(for: nil))
        XCTAssertEqual(store.deletePinNote(for: kid, inside: false), .init(text: "A grown-up's PIN was set on another device. Set one for \(own.name) here first.", canEnter: false))
        store.switchTo(kid.id, parent: true)
        // Never from the child's open profile: only the ways in lead there.
        for person in [own, kid, nil] {
            XCTAssertEqual(store.firstPinNote(for: person)?.canEnter, false)
            XCTAssertEqual(store.editGate(for: person, picking: true), .grownUpPin)
        }
        XCTAssertEqual(store.firstParentalPinNote?.canEnter, false)
        store.switchTo(before)
        XCTAssertEqual(store.activeID, kid.id); XCTAssertTrue(store.needsWayOut)
        store.switchTo(before, parent: true)
        XCTAssertTrue(store.setPin("2468", for: before))
        defer { store.setPin(nil, for: before) }
        XCTAssertTrue(store.isGrownUpHere)
        XCTAssertEqual(store.deletePinNote(for: kid, inside: false)?.canEnter, true)
        store.switchTo(kid.id, parent: true)
        XCTAssertFalse(store.needsWayOut); XCTAssertTrue(store.checkGrownUpPin("2468"))
    }
    func testWrongCodesWaitLikeWrongPins() {
        let code = UUID().uuidString
        for _ in 1...4 { PinTries.note(isRight: false, code) }
        XCTAssertEqual(PinTries.wait(code), 0)
        PinTries.note(isRight: false, code)
        XCTAssertGreaterThan(PinTries.wait(code), 20)
        PinTries.note(isRight: true, code)
        XCTAssertEqual(PinTries.wait(code), 0)
    }
}

/// The same with a whole account: this phone was just signed in, and a tablet on the same made-up account has the PIN of Sam's
/// profile. Kim's is a child's there.
@MainActor
final class ArrivedAccountTests: XCTestCase {
    private let account = ArrivedLockTests.Account()
    private var store: ProfileStore { .shared }
    private var server: LocalServer!, here: CloudSync!, tablet: ArrivedLockTests.Device!
    private var own: Profile!, known: Set<String> = [], kept: [String: String] = [:], book: Data?

    override func setUp() async throws {
        try XCTSkipIf(store.hasGrownUpPin || store.active.isKid || store.activeID != ProfileSpace.firstID, "someone uses this device")
        store.pins = .init(get: { [unowned self] in kept[$0] }, isOutOfReach: { _ in false }, set: { [unowned self] in kept[$1] = $0; return true }, parental: { nil })
        (own, known) = (store.active, Set(store.profiles.map(\.id)))
        let account = account
        server = try await LocalServer { await account.answer($0) }
        server.date = Date(timeIntervalSince1970: 1_790_000_000)
        tablet = try .init("Sam's tablet", server.root, [CloudProfile(id: "kim", name: "Kim", color: 1, avatar: CloudProfile.plainAvatar, age: 7),
                                                         CloudProfile(id: "sam", name: "Sam", color: 2, avatar: CloudProfile.plainAvatar, age: nil)], pins: ["sam"])
        try await tablet.sync.round()
        book = Data(#"{"account":{"login":"tester"},"map":{},"removed":[],"leftMain":false}"#.utf8)
        try signIn()
    }
    override func tearDown() async throws {
        guard let own else { return }
        here.signOut(); tablet.sync.signOut(); server.stop()
        PhoneCloudHome.shared.ownSync = nil
        for profile in store.profiles { store.openArrived(profile.id); store.setPin(nil, for: profile.id) }
        store.switchTo(own.id, parent: true)
        for profile in store.profiles where !known.contains(profile.id) { store.delete(profile.id) }
        store.update(own)
        store.pins = .init(); store.noteLocks(); store.isPicking = false
        for key in [ProfileStore.newPinsKey, "harbor.profiles.lockedByLoss"] { UserDefaults.standard.removeObject(forKey: key) }
        self.own = nil
    }
    /// With what was saved, as after a start of the app.
    private func signIn() throws {
        var state = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(book)) as? [String: Any])
        state["account"] = ["login": "tester"]
        book = try JSONSerialization.data(withJSONObject: state)
        try starts()
    }
    private func starts() throws {
        var key: Data?
        here = CloudSync(PhoneCloudHome.shared, github: try XCTUnwrap(CloudGitHub(pretend: server.root)),
                         keeper: CloudKeeper(load: { [unowned self] in book }, save: { [unowned self] in book = $0 }, token: { "pretend" }, setToken: { _ in },
                                             sealKey: { key }, setSealKey: { key = $0 }))
        here.writesLocks = true
        PhoneCloudHome.shared.ownSync = here
    }
    private func one(_ name: String) throws -> Profile { try XCTUnwrap(store.profiles.first { $0.name == name && !known.contains($0.id) }, name) }

    func testAYesFromTheTabletLetsInAndAPinIsChosen() async throws {
        try await here.round()
        let sam = try one("Sam")
        XCTAssertTrue(store.isShut(sam.id)); XCTAssertFalse(store.checkPin("2468", for: sam.id))
        XCTAssertEqual(store.activeID, own.id); XCTAssertFalse(store.isPicking, "who was here goes on")
        let sent = await here.askToOpen(sam.id, for: sam.id)
        XCTAssertEqual(sent, .waiting)
        try await tablet.sync.round()
        tablet.sync.answer(try XCTUnwrap(tablet.sync.unlockQuestions.first), allows: true)
        try await tablet.sync.round()
        let step = await here.answerToAsking(sam.id, for: sam.id)
        XCTAssertEqual(step, .open); XCTAssertTrue(store.isShut(sam.id), "until it has a PIN here")
        XCTAssertTrue(store.setPinAfterUnlock("2468", for: sam.id))
        XCTAssertFalse(store.isShut(sam.id)); XCTAssertTrue(store.checkPin("2468", for: sam.id))
        XCTAssertEqual(store.arrivedLocked, [:], "that PIN keeps the child in as well")
    }
    /// What a child can try here: another profile, signing out and in, no internet.
    func testAChildDoesNotGetOut() async throws {
        try await here.round()
        let sam = try one("Sam"), kim = try one("Kim")
        store.switchTo(kim.id, parent: true)
        func isIn(_ line: UInt = #line) {
            for id in [sam.id, own.id] { store.switchTo(id); XCTAssertEqual(store.activeID, kim.id, line: line) }
            XCTAssertTrue(store.needsWayOut, line: line); XCTAssertTrue(store.isShut(sam.id), line: line)
            XCTAssertEqual(store.editGate(for: kim, picking: true), .grownUpPin, line: line)
        }
        isIn()
        here.signOut()
        isIn()
        try signIn()
        try await here.round()
        isIn()
        XCTAssertEqual(Set(store.profiles.map(\.id)).subtracting(known), [sam.id, kim.id], "nobody came twice")
        store.noteLocks()
        isIn()
        server.stop()
        let step = await here.askToOpen(sam.id, for: sam.id)
        XCTAssertEqual(step, .offline)
        isIn()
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
        // Nobody is locked: with a lock, and nothing known any more, no account may sign in.
        tablet.pins = []; tablet.sync.pinWasRemoved(for: "sam")
        try await tablet.sync.round()
        XCTAssertTrue(store.setPin("2468", for: own.id))
        try await here.round()
        let sam = try one("Sam"), kim = try one("Kim")
        for id in [sam.id, kim.id] { store.isProven(id) }
        try await here.round()
        func appears(_ name: String) async throws -> String {
            tablet.profiles.append(CloudProfile(id: name.lowercased(), name: name, color: 3, avatar: CloudProfile.plainAvatar, age: nil))
            try await tablet.sync.round(); try await here.round()
            return try one(name).id
        }
        let ann = try await appears("Ann")
        XCTAssertEqual(store.asking.map(\.id), [ann])
        book = change(try XCTUnwrap(book)); try starts()
        try await signsIn()
        let dan = try await appears("Dan")
        XCTAssertTrue(store.isShut(own.id))
        func wait(_ line: UInt = #line) {
            store.noteLocks()
            XCTAssertEqual(store.asking.map(\.id), [ann, dan], line: line)
            for id in [ann, dan] {
                let open = store.activeID
                store.switchTo(id, parent: true)
                XCTAssertEqual(store.activeID, open, line: line)
                XCTAssertFalse(store.canApprove(id), line: line)
                XCTAssertFalse(store.setPin("1111", for: id), line: line)
                XCTAssertFalse(store.approve("2468", for: id), line: line)
            }
            for id in [kim.id, sam.id] {
                store.switchTo(id, parent: true)
                XCTAssertEqual(store.activeID, id, line: line)
            }
        }
        wait()
        try starts(); try await here.round()
        wait()
        // Signed out the grown-up's opens and its PIN counts, and signed in again nobody got in meanwhile.
        here.signOut()
        XCTAssertEqual(store.asking.map(\.id), [ann, dan])
        try await signsIn()
        if store.isShut(own.id) { wait() } else { XCTAssertEqual(store.asking.map(\.id), [ann, dan]) }
        XCTAssertTrue(store.setPinAfterUnlock("2468", for: own.id))
        XCTAssertEqual(store.asking.map(\.id), [ann, dan], "let in alone says yes to nobody")
        XCTAssertTrue(store.approve("2468", for: ann, named: [ann, dan]))
        XCTAssertEqual(store.asking.map(\.id), [])
        store.switchTo(dan, parent: true)
        XCTAssertEqual(store.activeID, dan)
    }
    func testALossCutShort() async throws { try await loses { $0.prefix($0.count / 2) } }
    func testALossOfNoJSON() async throws { try await loses { _ in Data("x".utf8) } }
    func testALossOfAll() async throws { try await loses { _ in nil } }
    /// Pier was closed right after the child was saved with its lock, and a grown-up's PIN was here all the time.
    func testAChildClosedInBeforeItsLockWentIsNotLocked() async throws {
        XCTAssertTrue(store.setPin("2468", for: own.id))
        let kim = store.addArrived(Profile(id: "", name: "Kim", kid: KidSettings()), locked: true)
        XCTAssertNotNil(store.arrivedLocked[kim.id])
        try await here.round()
        XCTAssertNil(store.arrivedLocked[kim.id])
        XCTAssertTrue(try store.isShut(one("Sam").id), "the grown-up's stays")
        store.switchTo(kim.id, parent: true)
        XCTAssertFalse(store.needsWayOut)
        XCTAssertTrue(store.checkGrownUpPin("2468"))
    }
}
