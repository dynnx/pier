@testable import Harbor
import SwiftUI
import XCTest

@MainActor
final class PinTriesTests: XCTestCase {
    private let start = PinTries.Moment(boot: "a", up: 500_000)
    private func later(_ seconds: TimeInterval) -> PinTries.Moment { .init(boot: "a", up: start.up + seconds) }
    override func setUp() async throws { UserDefaults.standard.removeObject(forKey: "harbor.pin.tries") }
    override func tearDown() async throws { UserDefaults.standard.removeObject(forKey: "harbor.pin.tries") }

    func testTheWaitGrows() throws {
        let record = try XCTUnwrap(ParentalStore.record(for: "2468"))
        var now = start, passed = 0.0
        for _ in 1...4 { XCTAssertNil(PinTries.match("1111", [record], now: now)); XCTAssertEqual(PinTries.wait(record, now: now), 0) }
        for wait in [30.0, 60, 120, 300, 900, 900] {
            XCTAssertNil(PinTries.match("1111", [record], now: now))
            XCTAssertEqual(PinTries.wait(record, now: now), wait)
            XCTAssertNil(PinTries.match("2468", [record], now: later(passed + wait - 1)), "nothing is right during a wait")
            passed += wait; now = later(passed)
            XCTAssertEqual(PinTries.wait(record, now: now), 0)
        }
        XCTAssertEqual(PinTries.match("2468", [record], now: now), record)
        XCTAssertNil(PinTries.match("1111", [record], now: now))
        XCTAssertEqual(PinTries.wait(record, now: now), 0, "the right PIN starts the count again")
    }

    /// BUG 552: setting the clock forward ended the wait. Nothing that is saved is a date, and a restart shortens nothing.
    func testNoClockAndNoRestartEndsTheWait() throws {
        let record = try XCTUnwrap(ParentalStore.record(for: "2468"))
        for _ in 1...5 { _ = PinTries.match("1111", [record]) }
        XCTAssertEqual(PinTries.wait(record), 30, accuracy: 1)
        let saved = try XCTUnwrap(UserDefaults.standard.data(forKey: "harbor.pin.tries")), text = String(decoding: saved, as: UTF8.self)
        XCTAssertTrue(text.contains(PinTries.Moment.now.boot), text)
        XCTAssertFalse(PinTries.Moment.now.boot.isEmpty)
        XCTAssertEqual(PinTries.Moment.now.up, Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1e9, accuracy: 1)
        UserDefaults.standard.removeObject(forKey: "harbor.pin.tries")
        for _ in 1...5 { _ = PinTries.match("1111", [record], now: start) }
        func on(_ boot: String, _ up: TimeInterval) -> PinTries.Moment { .init(boot: boot, up: up) }
        XCTAssertEqual(PinTries.wait(record, now: on("b", 10)), 20)
        XCTAssertEqual(PinTries.wait(record, now: on("b", 30)), 0)
        XCTAssertEqual(PinTries.wait(record, now: on("b", start.up + 1)), 0, "and it does not come back")
    }

    func testADayLaterItIsForgotten() throws {
        let record = try XCTUnwrap(ParentalStore.record(for: "2468"))
        for _ in 1...5 { _ = PinTries.match("1111", [record], now: start) }
        _ = PinTries.match("1111", [record], now: later(90_000))
        XCTAssertEqual(PinTries.wait(record, now: later(90_000)), 0)
    }

    func testEachPinHasItsOwnTries() throws {
        let one = try XCTUnwrap(ParentalStore.record(for: "2468")), two = try XCTUnwrap(ParentalStore.record(for: "1357"))
        for _ in 1...5 { _ = PinTries.match("1111", [one], now: start) }
        XCTAssertEqual(PinTries.wait([one, two], now: start), 0)
        XCTAssertNil(PinTries.match("2468", [one, two], now: start))
        XCTAssertEqual(PinTries.match("1357", [one, two], now: start), two)
        XCTAssertEqual(PinTries.message(30), "Too many wrong PINs. Try again in 0:30.")
        XCTAssertEqual(PinTries.message(899.2), "Too many wrong PINs. Try again in 15:00.")
    }

    /// A device that can't keep a PIN: no lock is shown, the old one stays, and nothing is locked with a PIN nobody can enter.
    func testAPinTheDeviceRefusesIsNoLock() {
        let store = ProfileStore.shared
        var kept: [String: String] = [:], refuses = true
        store.pins = .init(get: { kept[$0] }, set: { if refuses { return false }; kept[$1] = $0; return true })
        let person = store.add(Profile(id: "", name: "Test person"))
        defer { refuses = false; store.setPin(nil, for: person.id); store.delete(person.id); store.pins = .init() }
        XCTAssertFalse(store.setPin("2468", for: person.id))
        XCTAssertFalse(store.hasPin(person.id))
        XCTAssertNil(store.sharedPin(person.id))
        refuses = false
        XCTAssertTrue(store.setPin("2468", for: person.id))
        refuses = true
        XCTAssertFalse(store.setPin("1357", for: person.id))
        XCTAssertTrue(store.hasPin(person.id))
        XCTAssertTrue(store.checkPin("2468", for: person.id))
        XCTAssertFalse(store.checkPin("1357", for: person.id))
        XCTAssertEqual(store.sharedPin(person.id), "2468")
        XCTAssertFalse(store.setPin(nil, for: person.id))
        XCTAssertTrue(store.hasPin(person.id), "one that couldn't be removed is still asked for")
        // From another device: nothing is taken for a change here.
        store.adoptPin("8642", for: person.id)
        XCTAssertEqual(store.sharedPin(person.id), "2468")
    }

    /// Settings, add-ons and the TV remote ask a child for a grown-up's PIN, and nobody else.
    func testAChildsSheetsAskForAGrownUp() {
        let store = ProfileStore.shared, before = store.activeID
        var kept: [String: String] = [:]
        store.pins = .init(get: { kept[$0] }, set: { kept[$1] = $0; return true })
        let person = store.add(Profile(id: "", name: "Test person")), kid = store.add(Profile(id: "", name: "Test kid", kid: KidSettings()))
        defer {
            store.switchTo(before, parent: true)
            for id in [person.id, kid.id] { store.setPin(nil, for: id); store.delete(id) }
            store.pins = .init()
            store.noteLocks()
        }
        XCTAssertTrue(store.setPin("2468", for: person.id))
        store.switchTo(person.id, parent: true)
        XCTAssertFalse(KidsGate.isLocked)
        store.switchTo(kid.id, parent: true)
        XCTAssertTrue(KidsGate.isLocked)
        XCTAssertTrue(store.checkGrownUpPin("2468"))
    }

    /// Storage that is locked, or a phone set up from a backup: the profile stays locked, says why, and no PIN opens it.
    func testAPinThatCantBeReadStaysALock() {
        let store = ProfileStore.shared
        var kept: [String: String] = [:], isLocked = false
        store.pins = .init(get: { isLocked ? nil : kept[$0] }, isOutOfReach: { isLocked && kept[$0] != nil },
                           set: { if isLocked { return false }; kept[$1] = $0; return true })
        let person = store.add(Profile(id: "", name: "Test person")), kid = store.add(Profile(id: "", name: "Test kid", kid: KidSettings()))
        defer {
            isLocked = false
            for id in [person.id, kid.id] { store.setPin(nil, for: id); store.delete(id) }
            store.pins = .init()
            store.noteLocks()
        }
        XCTAssertTrue(store.setPin("2468", for: person.id))
        XCTAssertTrue(store.setPin("1357", for: kid.id))
        XCTAssertEqual(store.pinNote(for: person, "usual"), .init(text: "usual"))

        isLocked = true
        store.noteLocks()
        for pin in ["2468", "0000", "", "1357"] { XCTAssertFalse(store.checkPin(pin, for: person.id), pin) }
        XCTAssertTrue(store.hasPin(person.id))
        XCTAssertFalse(store.pinNote(for: person, "usual").canEnter)
        XCTAssertTrue(store.pinNote(for: person, "usual").text.contains("right now"))
        XCTAssertFalse(store.setPin("9999", for: person.id))
        XCTAssertTrue(store.hasPin(person.id), "a new PIN that isn't kept doesn't open it either")
        isLocked = false
        XCTAssertTrue(store.checkPin("2468", for: person.id), "readable again")

        // Set up from a backup: the settings came along, the PINs didn't.
        let kidPin = kept.filter { $0.key.contains(kid.id) }
        kept = [:]
        store.noteLocks()
        for pin in ["2468", "0000", ""] { XCTAssertFalse(store.checkPin(pin, for: person.id), pin) }
        XCTAssertTrue(store.hasPin(person.id))
        XCTAssertTrue(store.pinNote(for: person, "usual").text.contains("backup"))
        XCTAssertTrue(store.hasGrownUpPin)
        XCTAssertFalse(store.grownUpPinNote().canEnter)
        XCTAssertFalse(store.checkGrownUpPin("2468"))
        kept = kidPin
        XCTAssertFalse(store.checkPin("1357", for: person.id), "a child's own PIN")

        // It comes back with the next sync, or is taken away on purpose elsewhere.
        store.adoptPin("2468", for: person.id)
        XCTAssertTrue(store.checkPin("2468", for: person.id))
        XCTAssertFalse(store.checkPin("0000", for: person.id))
        kept[kept.keys.first { $0.contains(kid.id) && !$0.hasSuffix(".plain") }!] = nil
        XCTAssertFalse(store.checkPin("1357", for: kid.id), "a kid's own is gone")
        XCTAssertTrue(store.pinNote(for: kid, "usual").canEnter)
        XCTAssertTrue(store.checkPin("2468", for: kid.id), "a grown-up's opens a kid's")
        XCTAssertTrue(store.setPin(nil, for: person.id))
        store.noteLocks()
        XCTAssertFalse(store.hasPin(person.id), "a PIN taken away leaves no mark")
    }

    /// The parental PIN opens a grown-up's profile whose own can't be read, unless it was only made afterwards.
    func testTheParentalPinIsAWayInUnlessItIsNewer() throws {
        let store = ProfileStore.shared, parental = ParentalStore.shared
        try XCTSkipIf(parental.hasPin, "someone set one on this device")
        let old = try XCTUnwrap(ParentalStore.record(for: "8642"))
        var kept: [String: String] = [:], parent: String? = old
        store.pins = .init(get: { kept[$0] }, isOutOfReach: { _ in false }, set: { kept[$1] = $0; return true }, parental: { parent })
        let person = store.add(Profile(id: "", name: "Test person"))
        defer { store.setPin(nil, for: person.id); store.delete(person.id); store.pins = .init(); store.noteLocks() }
        store.setPin("2468", for: person.id)
        XCTAssertFalse(store.checkPin("8642", for: person.id), "its own is asked for while there is one")
        kept = [:]
        store.noteLocks()
        XCTAssertTrue(store.pinNote(for: person, "usual").canEnter)
        XCTAssertFalse(store.checkPin("2468", for: person.id))
        XCTAssertTrue(store.checkPin("8642", for: person.id))
        parent = nil
        XCTAssertFalse(store.pinNote(for: person, "usual").canEnter)
        store.parentalPinIsNew()
        parent = old
        XCTAssertFalse(store.checkPin("8642", for: person.id), "a child could have made this one")
        XCTAssertFalse(store.pinNote(for: person, "usual").canEnter)
        store.setPin("1357", for: person.id)
        kept = [:]
        store.noteLocks()
        XCTAssertTrue(store.checkPin("8642", for: person.id), "it was there before this loss")
    }

    /// Through the real line of the sync: a PIN that came but wasn't kept is no lock here, and nobody hears that it was removed.
    func testAPinThatCameButWasntKeptIsNotToldAsRemoved() throws {
        let store = ProfileStore.shared
        var kept: [String: String] = [:], refuses = true
        store.pins = .init(get: { kept[$0] }, isOutOfReach: { _ in false }, set: { if refuses { return false }; kept[$1] = $0; return true })
        let before = store.activeID, person = store.add(Profile(id: "", name: "Test person"))
        store.switchTo(person.id, parent: true)
        defer { refuses = false; store.setPin(nil, for: person.id); store.switchTo(before, parent: true); store.delete(person.id); store.pins = .init(); store.noteLocks() }
        let line = try XCTUnwrap(LinkSyncTable.sealedLines(LinkPlaylistKeys(ready: {})).first { $0.key == "key|pin" })
        let table = LinkTable([line]), book = LinkBook()
        func sent(_ theirs: [String: Double]) -> [String: LinkItem] { LinkSync.pick(book, table, theirs: theirs) { _ in true }.items }
        LinkSync.look(book, table, now: 1000)
        LinkSync.merge(book, table, ["key|pin": LinkItem(at: 2000, v: .string("2468"))], now: 2000)
        for now in [3000.0, 4000] { LinkSync.look(book, table, now: now) }
        XCTAssertFalse(store.hasPin(person.id))
        XCTAssertTrue(sent([:]).isEmpty)
        XCTAssertEqual(book.items["key|pin"]?.at, 2000)

        // Kept the next time; then it can't be read any more. That isn't a removal either.
        refuses = false
        LinkSync.merge(book, table, ["key|pin": LinkItem(at: 5000, v: .string("2468"))], now: 5000)
        XCTAssertTrue(store.checkPin("2468", for: person.id))
        XCTAssertEqual(sent([:])["key|pin"]?.v, .string("2468"))
        kept = [:]
        store.noteLocks()
        LinkSync.look(book, table, now: 6000)
        XCTAssertTrue(store.hasPin(person.id))
        XCTAssertTrue(sent([:]).isEmpty)
        // One taken away here is.
        store.setPin("1357", for: person.id)
        LinkSync.look(book, table, now: 7000)
        store.setPin(nil, for: person.id)
        LinkSync.look(book, table, now: 8000)
        XCTAssertEqual(sent([:])["key|pin"]?.v, .null)
    }

    /// The real Keychain, whichever way this build was signed: what is shown is what is kept.
    func testWhatIsShownIsWhatIsKept() {
        let store = ProfileStore.shared, person = store.add(Profile(id: "", name: "Test person"))
        defer { store.setPin(nil, for: person.id); store.delete(person.id) }
        let kept = store.setPin("2468", for: person.id)
        XCTAssertEqual(store.hasPin(person.id), kept)
        XCTAssertEqual(store.sharedPin(person.id), kept ? "2468" : nil)
    }

    /// The switch itself refuses, so no way in can forget to ask.
    func testAKidStaysWithoutAGrownUpsPin() throws {
        let store = ProfileStore.shared, before = store.activeID
        var kept: [String: String] = [:]
        store.pins = .init(get: { kept[$0] }, set: { kept[$1] = $0; return true })
        let kid = store.add(Profile(id: "", name: "Test kid", kid: KidSettings()))
        let grownUp = store.add(Profile(id: "", name: "Test grown-up"))
        defer { store.setPin(nil, for: grownUp.id); store.switchTo(before, parent: true); store.delete(kid.id); store.delete(grownUp.id); store.pins = .init() }
        store.setPin("2468", for: grownUp.id)
        store.switchTo(kid.id, parent: true)
        store.switchTo(before)
        XCTAssertEqual(store.activeID, kid.id)
        XCTAssertFalse(store.checkGrownUpPin("1111"))
        XCTAssertTrue(store.checkGrownUpPin("2468"))
        store.isPicking = true
        store.mayLeave = true
        store.isPicking = false
        XCTAssertTrue(store.needsGrownUp(for: before), "leaving the picker takes the permission back")
        store.switchTo(before, parent: true)
        XCTAssertEqual(store.activeID, before)
    }

    /// d148: the first profile opened by itself, without its PIN.
    func testDeletingTheOpenProfileAsksWhoIsWatching() throws {
        let store = ProfileStore.shared, before = store.activeID, was = store.isPicking
        try XCTSkipIf(store.hasPin(ProfileSpace.firstID), "someone set one on this device")
        var kept: [String: String] = [:]
        store.pins = .init(get: { kept[$0] }, isOutOfReach: { _ in false }, set: { kept[$1] = $0; return true }, parental: { nil })
        let other = store.add(Profile(id: "", name: "Test other")), person = store.add(Profile(id: "", name: "Test person"))
        defer {
            store.setPin(nil, for: ProfileSpace.firstID)
            store.switchTo(before, parent: true)
            store.delete(other.id); store.delete(person.id)
            store.pins = .init(); store.noteLocks(); store.isPicking = was
        }
        XCTAssertTrue(store.setPin("2468", for: ProfileSpace.firstID))
        store.switchTo(person.id, parent: true)
        XCTAssertFalse(store.isPicking)
        // Someone else's goes: whoever is watching goes on.
        store.delete(other.id)
        XCTAssertFalse(store.isPicking)
        XCTAssertEqual(store.activeID, person.id)
        store.delete(person.id)
        XCTAssertFalse(store.profiles.contains { $0.id == person.id })
        XCTAssertTrue(store.isPicking, "the first profile stands open without its PIN")
        XCTAssertTrue(store.hasPin(ProfileSpace.firstID))
    }

    // MARK: Who may change what (BUG 135)

    private func family(_ body: (_ store: ProfileStore, _ mum: Profile, _ dad: Profile, _ kid: Profile) throws -> Void) throws {
        let store = ProfileStore.shared, before = store.activeID
        try XCTSkipIf(store.hasGrownUpPin, "someone set one on this device")
        var kept: [String: String] = [:]
        store.pins = .init(get: { kept[$0] }, isOutOfReach: { _ in false }, set: { kept[$1] = $0; return true }, parental: { nil })
        let mum = store.add(Profile(id: "", name: "Mum")), dad = store.add(Profile(id: "", name: "Dad")), kid = store.add(Profile(id: "", name: "Kid", kid: KidSettings()))
        defer {
            for p in [mum, dad, kid] { store.setPin(nil, for: p.id) }
            store.switchTo(before, parent: true)
            for p in [mum, dad, kid] { store.delete(p.id) }
            store.pins = .init(); store.noteLocks()
        }
        try body(store, mum, dad, kid)
    }

    /// Mum has a PIN, Dad's profile is open and has none.
    func testAnOpenProfileWithoutAPinIsNotTheGrownUpWhoHasOne() throws {
        try family { store, mum, dad, kid in
            store.setPin("2468", for: mum.id)
            store.switchTo(dad.id, parent: true)
            for picking in [true, false] {
                XCTAssertEqual(store.editGate(for: kid, picking: picking), .grownUpPin)
                XCTAssertEqual(store.editGate(for: mum, picking: picking), .ownPin)
            }
            XCTAssertEqual(store.editGate(for: nil, picking: true), .grownUpPin)
            XCTAssertEqual(store.editGate(for: dad, picking: false), .open, "his own name and picture")
            store.setPin("1357", for: kid.id)
            for picking in [true, false] { XCTAssertEqual(store.editGate(for: kid, picking: picking), .grownUpPin, "the kid's own isn't enough") }
            XCTAssertFalse(store.checkGrownUpPin("1357"))
            XCTAssertTrue(store.checkGrownUpPin("2468"))
        }
    }

    func testAFirstPinTakesThePinOfAGrownUpWhoHasOne() throws {
        try family { store, mum, dad, kid in
            store.switchTo(dad.id, parent: true)
            XCTAssertNil(store.firstPinNote(for: dad), "nobody has one yet")
            XCTAssertNil(store.firstParentalPinNote)
            store.setPin("2468", for: mum.id)
            for who in [dad, nil] {
                let note = try XCTUnwrap(store.firstPinNote(for: who))
                XCTAssertTrue(note.canEnter && note.text.contains("Mum") && !note.text.contains("Dad"), note.text)
            }
            XCTAssertNotNil(store.firstPinNote(for: kid))
            XCTAssertNotNil(store.firstParentalPinNote, "it would open as much")
            XCTAssertNil(store.firstPinNote(for: mum), "a change, not a first one")
            store.setPin("8642", for: dad.id)
            XCTAssertNil(store.firstPinNote(for: dad))
            XCTAssertNil(store.firstParentalPinNote)
        }
    }

    func testAGrownUpWhoWasLetInLooksAfterTheKids() throws {
        try family { store, mum, dad, kid in
            store.setPin("2468", for: mum.id)
            store.setPin("1357", for: kid.id)
            store.switchTo(mum.id, parent: true)
            XCTAssertEqual(store.editGate(for: kid, picking: false), .open, "also when the kid forgot its PIN")
            XCTAssertEqual(store.editGate(for: kid, picking: true), .grownUpPin, "at \"Who's watching?\" nobody was let in yet")
            store.setPin(nil, for: kid.id)
            XCTAssertNil(store.firstPinNote(for: kid))
        }
    }

    func testWithNoGrownUpsPinNobodyIsLockedOutButAKidSetsNone() throws {
        try family { store, mum, dad, kid in
            store.setPin("1357", for: kid.id)
            store.switchTo(dad.id, parent: true)
            for picking in [true, false] { XCTAssertEqual(store.editGate(for: kid, picking: picking), .open) }
            XCTAssertFalse(store.changesLooksOnly)
            store.setPin(nil, for: kid.id)
            store.switchTo(kid.id, parent: true)
            XCTAssertTrue(store.changesLooksOnly)
            store.setPin("2468", for: mum.id)
            XCTAssertFalse(store.changesLooksOnly)
            for p in [kid, dad] { XCTAssertEqual(store.editGate(for: p, picking: true), .grownUpPin) }
        }
    }

    /// BUG 516: Settings and Add-ons, asked for from a child's profile when no grown-up has a PIN.
    func testAChildWithoutAGrownUpsPinDoesNotGetIntoSettings() throws {
        final class Seen { var it = false }
        func opens() -> Bool {
            let seen = Seen()
            let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 800))
            window.rootViewController = UIHostingController(rootView: GrownUpGate { let _ = (seen.it = true); Text("Settings") }.environment(AppRouter()))
            window.isHidden = false
            window.layoutIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.2))
            window.isHidden = true
            return seen.it
        }
        try family { store, mum, dad, kid in
            store.switchTo(dad.id, parent: true)
            XCTAssertTrue(opens(), "a grown-up")
            store.switchTo(kid.id, parent: true)
            XCTAssertFalse(opens(), "a child, and no PIN anywhere")
            store.setPin("2468", for: mum.id)
            XCTAssertFalse(opens(), "the PIN comes first")
            // Never a dead end: without a PIN anybody can go to a grown-up's profile, and there it opens.
            store.setPin(nil, for: mum.id)
            XCTAssertFalse(store.needsGrownUp(for: dad.id))
            store.switchTo(dad.id)
            XCTAssertEqual(store.activeID, dad.id)
            XCTAssertTrue(opens(), "switched")
        }
    }

    func testDeletingAProfileTakesAGrownUpsPin() throws {
        try family { store, mum, dad, kid in
            for person in [mum, dad, kid] { XCTAssertNil(store.deletePinNote(for: person, inside: false), "no PIN anywhere") }
            store.switchTo(dad.id, parent: true)
            store.setPin("1357", for: kid.id)
            XCTAssertNil(store.deletePinNote(for: kid, inside: false), "a child's PIN isn't a grown-up's")
            store.setPin("2468", for: mum.id)
            for person in [mum, kid] {
                XCTAssertEqual(store.deletePinNote(for: person, inside: false), .init(text: "This also deletes \(person.name)'s history, lists and sign-ins. Enter Mum's PIN to go on."))
            }
            XCTAssertEqual(store.deletePinNote(for: dad, inside: true), .init(text: "This also deletes your history, lists and sign-ins. Enter Mum's PIN to go on."))
            XCTAssertFalse(store.checkGrownUpPin("1357"))
            XCTAssertTrue(store.checkGrownUpPin("2468"))
            store.setPin("8642", for: dad.id)
            XCTAssertEqual(store.deletePinNote(for: kid, inside: false)?.text, "This also deletes Kid's history, lists and sign-ins. Enter a grown-up's PIN to go on.")
            // Adding someone from inside a grown-up's profile stays free.
            XCTAssertEqual(store.editGate(for: nil, picking: false), .open)
            XCTAssertEqual(store.editGate(for: nil, picking: true), .grownUpPin)
        }
    }

    func testAPinIsSuggestedOnce() throws {
        let key = "harbor.profiles.pinSuggested", before = UserDefaults.standard.object(forKey: key)
        defer { UserDefaults.standard.set(before, forKey: key) }
        UserDefaults.standard.removeObject(forKey: key)
        try family { store, mum, dad, kid in
            store.switchTo(dad.id, parent: true)
            store.setPin("2468", for: mum.id)
            XCTAssertNil(store.suggestsPin(), "there is one already")
            store.setPin(nil, for: mum.id)
            XCTAssertEqual(store.suggestsPin()?.id, dad.id)
            XCTAssertNil(store.suggestsPin(), "never twice")
        }
    }

    // MARK: Someone new (BUG 579)

    /// Added on "Who's watching?" they are let in at once, with a PIN or without; added in Settings nobody is switched.
    func testSomeoneAddedOnWhosWatchingIsLetIn() throws {
        for pin in [nil, "1357"] {
            for picking in [true, false] {
                let store = ProfileStore.shared, before = store.activeID, was = store.isPicking, known = Set(store.profiles.map(\.id))
                try XCTSkipIf(store.hasGrownUpPin, "someone set one on this device")
                var kept: [String: String] = [:]
                store.pins = .init(get: { kept[$0] }, isOutOfReach: { _ in false }, set: { kept[$1] = $0; return true }, parental: { nil })
                defer {
                    for p in store.profiles where !known.contains(p.id) { store.setPin(nil, for: p.id) }
                    store.switchTo(before, parent: true)
                    for p in store.profiles where !known.contains(p.id) { store.delete(p.id) }
                    store.pins = .init(); store.noteLocks(); store.isPicking = was
                }
                store.isPicking = picking
                let new = store.add(Profile(id: "", name: "New"))
                if let pin { XCTAssertTrue(store.setPin(pin, for: new.id)) }
                XCTAssertEqual(store.activeID, before, "adding alone switches nobody"); XCTAssertEqual(store.isPicking, picking)
                XCTAssertTrue(store.profiles.contains { $0.id == new.id })
                guard picking else { continue }
                store.letIn(new.id)
                XCTAssertEqual(store.activeID, new.id); XCTAssertFalse(store.isPicking)
            }
        }
    }

    /// From a child's profile while no grown-up had a PIN, and the suggested one was set on the way.
    func testANewChildIsLetInAfterTheSuggestedPin() throws {
        try family { store, mum, _, kid in
            store.switchTo(kid.id, parent: true)
            store.isPicking = true
            let new = store.add(Profile(id: "", name: "New kid", kid: KidSettings()))
            defer { store.switchTo(kid.id, parent: true); store.delete(new.id) }
            XCTAssertTrue(store.setPin("2468", for: mum.id))
            store.letIn(new.id)
            XCTAssertEqual(store.activeID, new.id); XCTAssertFalse(store.isPicking)
            store.switchTo(kid.id)
            XCTAssertEqual(store.activeID, new.id, "from there on it takes the PIN")
        }
    }

    // MARK: Limits changed on another device (BUG 547)

    private func forgetWaiting() {
        for name in ["waiting", "pinsGone", "parentPinHint"] { UserDefaults.standard.removeObject(forKey: "harbor.profiles." + name) }
        UserDefaults.standard.removeObject(forKey: ProfileStore.newPinsKey)
    }

    /// This phone and another device on one account, through the app's own sync and a pretend GitHub.
    func testLooserLimitsFromAnotherDeviceWaitForThePin() async throws {
        let store = ProfileStore.shared, before = store.activeID, was = store.isPicking
        try XCTSkipIf(store.hasGrownUpPin, "someone set one on this device")
        var kept: [String: String] = [:]
        store.pins = .init(get: { kept[$0] }, isOutOfReach: { _ in false }, set: { kept[$1] = $0; return true }, parental: { nil })
        let mum = store.add(Profile(id: "", name: "Mum"))
        var limits = KidSettings(); limits.age = 7; limits.dailyMinutes = 30
        let kid = store.add(Profile(id: "", name: "Kid", kid: limits))
        let github = CloudGistTests.GitHub(), server = try await LocalServer { await github.answer($0) }
        func device(_ home: CloudHome) throws -> CloudSync {
            var data: Data? = Data(#"{"account":{"login":"tester"},"map":{},"removed":[],"leftMain":false}"#.utf8), key: Data?
            return CloudSync(home, github: try XCTUnwrap(CloudGitHub(pretend: server.root)),
                             keeper: CloudKeeper(load: { data }, save: { data = $0 }, token: { "pretend" }, setToken: { _ in }, sealKey: { key }, setSealKey: { key = $0 }))
        }
        let tablet = OtherDevice(), here = try device(PhoneCloudHome.shared), there = try device(tablet)
        PhoneCloudHome.shared.ownSync = here
        defer {
            here.signOut(); there.signOut(); server.stop()
            store.setPin(nil, for: mum.id)
            store.switchTo(before, parent: true)
            store.delete(mum.id); store.delete(kid.id)
            store.pins = .init(); store.noteLocks(); store.isPicking = was
            forgetWaiting()
            PhoneCloudHome.shared.ownSync = nil
        }
        func round(_ sync: CloudSync) async {
            sync.sync()
            for _ in 0..<600 { try? await Task.sleep(for: .milliseconds(20)); if !sync.isSyncing { return } }
            XCTFail("still busy")
        }
        var now: Profile { store.profiles.first { $0.id == kid.id }! }
        store.setPin("2468", for: mum.id)
        store.switchTo(kid.id, parent: true)   // The child is watching all the while.
        await round(here); await round(there)
        XCTAssertEqual(tablet.kid?.age, 7)

        for looser in [nil, 12] as [Int?] {
            tablet.kid?.age = looser
            await round(there); await round(here)
            XCTAssertEqual(now.kid, limits, "to \(looser.map(String.init) ?? "ordinary")")
            XCTAssertTrue(store.hasWaiting(now))
            // It comes to rest: nothing is sent back.
            let writes = github.writes
            for _ in 1...3 { await round(here); await round(there) }
            XCTAssertEqual(github.writes, writes, "no tug of war")
            XCTAssertEqual(tablet.kid?.age, looser)
            XCTAssertEqual(now.kid, limits)
            // Another name comes in at once, and the limits still wait.
            tablet.kid?.name = looser == nil ? "Mia" : "Kid"
            await round(there); await round(here)
            XCTAssertEqual(now.name, looser == nil ? "Mia" : "Kid")
            XCTAssertEqual(now.kid, limits)
            // Stricter holds at once, and then nothing waits.
            tablet.kid?.age = 5
            await round(there); await round(here)
            XCTAssertEqual(now.kid?.age, 5)
            XCTAssertEqual(now.kid?.dailyMinutes, 30)
            XCTAssertFalse(store.hasWaiting(now))
            tablet.kid?.age = 7
            await round(there); await round(here)
            XCTAssertEqual(now.kid?.age, 5, "7 is looser than 5")
            store.useWaiting(for: kid.id)
            XCTAssertEqual(now.kid, limits)
        }

        // A grown-up gives the PIN.
        tablet.kid?.age = nil
        await round(there); await round(here)
        XCTAssertTrue(now.isKid)
        // Being an ordinary profile now, this one brings its own files along. Who there is stays as it was told.
        func people() -> [String: LinkValue]? { github.people?.filter { $0.key.hasPrefix("profile|") }.mapValues(\.v) }
        let told = people()
        XCTAssertNotNil(told)
        store.useWaiting(for: kid.id)
        XCTAssertFalse(now.isKid)
        await round(here); await round(there)
        XCTAssertEqual(people(), told, "the others know")

        // Without a grown-up's PIN here it holds at once, as always.
        tablet.kid?.age = 7
        await round(there); await round(here)
        XCTAssertEqual(now.kid?.age, 7)
        store.setPin(nil, for: mum.id)
        tablet.kid?.age = nil
        await round(there); await round(here)
        XCTAssertFalse(now.isKid)
    }

    /// The grown-up whose PIN keeps the child in is made a child's profile, or removed, on another device first.
    func testTheLastPinStaysWhateverHappensToItsProfileElsewhere() async throws {
        let store = ProfileStore.shared, before = store.activeID, was = store.isPicking
        try XCTSkipIf(store.hasGrownUpPin, "someone set one on this device")
        for removes in [false, true] {
            var kept: [String: String] = [:]
            store.pins = .init(get: { kept[$0] }, isOutOfReach: { _ in false }, set: { kept[$1] = $0; return true }, parental: { nil })
            var limits = KidSettings(); limits.age = 7; limits.dailyMinutes = 30
            let mum = store.add(Profile(id: "", name: "Mum")), kid = store.add(Profile(id: "", name: "Kid", kid: limits))
            let github = CloudGistTests.GitHub(), server = try await LocalServer { await github.answer($0) }
            func device(_ home: CloudHome) throws -> CloudSync {
                var data: Data? = Data(#"{"account":{"login":"tester"},"map":{},"removed":[],"leftMain":false}"#.utf8), key: Data?
                return CloudSync(home, github: try XCTUnwrap(CloudGitHub(pretend: server.root)),
                                 keeper: CloudKeeper(load: { data }, save: { data = $0 }, token: { "pretend" }, setToken: { _ in }, sealKey: { key }, setSealKey: { key = $0 }))
            }
            let tablet = OtherDevice(), here = try device(PhoneCloudHome.shared), there = try device(tablet)
            PhoneCloudHome.shared.ownSync = here
            defer {
                here.signOut(); there.signOut(); server.stop()
                store.setPin(nil, for: mum.id)
                store.switchTo(before, parent: true)
                store.delete(mum.id); store.delete(kid.id)
                store.pins = .init(); store.noteLocks(); store.isPicking = was
                forgetWaiting()
                PhoneCloudHome.shared.ownSync = nil
            }
            func round(_ sync: CloudSync) async {
                sync.sync()
                for _ in 0..<600 { try? await Task.sleep(for: .milliseconds(20)); if !sync.isSyncing { return } }
                XCTFail("still busy")
            }
            func held(_ p: Profile) -> Profile? { store.profiles.first { $0.id == p.id } }
            store.setPin("2468", for: mum.id)
            store.switchTo(kid.id, parent: true)
            await round(here); await round(there)
            let i = try XCTUnwrap(tablet.profiles.firstIndex { $0.name == "Mum" })
            // By hand, as in the app: one that is merely missing comes back.
            if removes { let id = tablet.profiles.remove(at: i).id; there.profileDeleted(id) } else { tablet.profiles[i].age = 7 }
            await round(there); await round(here)
            func stays(_ when: String) {
                XCTAssertTrue(store.needsGrownUp(for: before), when)
                XCTAssertTrue(store.checkGrownUpPin("2468"), when)
                XCTAssertEqual(held(mum)?.isKid, false, when)
                XCTAssertEqual(held(kid)?.kid, limits, when)
            }
            stays("removes \(removes)")
            if removes {
                XCTAssertEqual(store.waitingNote(try XCTUnwrap(held(kid))), "Mum's profile was removed on another device. Enter its PIN to remove it here too. Then nobody needs a PIN to change the limits.")
            }
            // It comes to rest, and the others keep what they did.
            for _ in 1...2 { await round(here); await round(there) }
            let writes = github.writes
            for _ in 1...3 { await round(here); await round(there) }
            XCTAssertEqual(github.writes, writes, "no tug of war")
            XCTAssertEqual(tablet.profiles.first { $0.name == "Mum" }?.age, removes ? nil : 7)
            XCTAssertEqual(tablet.profiles.contains { $0.name == "Mum" }, !removes, "not back")
            tablet.kid?.age = nil
            await round(there); await round(here)
            stays("then the child")
            XCTAssertEqual(store.waitingNote(try XCTUnwrap(held(kid))), "Changed on another device. Enter the parent PIN to use it here.")
            // The PIN is given: all of it holds.
            store.useWaiting(for: kid.id)
            XCTAssertEqual(held(kid)?.isKid, false)
            await round(here); await round(there)
            if removes { XCTAssertNil(held(mum)) } else { XCTAssertEqual(held(mum)?.kid?.age, 7) }
            XCTAssertEqual(tablet.profiles.contains { $0.name == "Mum" }, !removes)
            XCTAssertNotNil(tablet.kid); XCTAssertNil(tablet.kid?.age)
        }
    }

    /// Another grown-up's PIN is enough, so then nobody stays that was removed elsewhere.
    func testAGrownUpLeavesWhileAnotherHasAPin() throws {
        defer { forgetWaiting() }
        try family { store, mum, dad, _ in
            store.setPin("2468", for: mum.id); store.setPin("8642", for: dad.id)
            XCTAssertFalse(store.keepsDeleted(mum.id))
            store.arrived(dad, age: 7, account: "tester")
            XCTAssertEqual(store.profiles.first { $0.id == dad.id }?.kid?.age, 7, "Mum's is still there")
            XCTAssertTrue(store.keepsDeleted(mum.id))
            store.setPin("9753", for: ProfileSpace.firstID)
            defer { store.setPin(nil, for: ProfileSpace.firstID) }
            XCTAssertFalse(store.keepsDeleted(mum.id))
        }
    }

    /// The tester's third order: first her PIN goes there, then she is removed or made a child's profile there.
    func testTheLastPinStaysWhenItWentBeforeItsProfile() throws {
        for removes in [true, false] {
            defer { forgetWaiting() }
            try family { store, mum, _, kid in
                @MainActor func held(_ p: Profile) -> Profile? { store.profiles.first { $0.id == p.id } }
                store.setPin("2468", for: mum.id)
                store.switchTo(kid.id, parent: true)
                XCTAssertTrue(store.keepsGonePin(mum.id))
                if removes { XCTAssertTrue(store.keepsDeleted(mum.id)) } else { store.arrived(mum, age: 7, account: "tester") }
                store.arrived(try XCTUnwrap(held(kid)), age: 12, account: "tester")
                store.arrived(try XCTUnwrap(held(kid)), age: nil, account: "tester")
                XCTAssertEqual(held(kid)?.kid, kid.kid); XCTAssertEqual(held(mum)?.isKid, false)
                XCTAssertTrue(store.hasGrownUpPin); XCTAssertTrue(store.needsGrownUp(for: ProfileSpace.firstID)); XCTAssertTrue(store.checkGrownUpPin("2468"))
            }
        }
    }

    // MARK: A child's profile removed or loosened on another device, and a first PIN there (BUG 603)

    @MainActor private struct Pair {
        var store: ProfileStore, mum: Profile, kid: Profile, github: CloudGistTests.GitHub, tablet: OtherDevice, here: CloudSync, there: CloudSync
        var held: Profile? { store.profiles.first { $0.id == kid.id } }
        /// Both devices, until all is told.
        func rounds(_ n: Int = 1) async {
            for _ in 0..<n { for sync in [there, here, there] {
                sync.sync()
                for _ in 0..<600 { try? await Task.sleep(for: .milliseconds(20)); if !sync.isSyncing { break } }
                XCTAssertFalse(sync.isSyncing, "still busy")
            } }
        }
        func rests() async {
            await rounds(2)
            let writes = github.writes
            await rounds(3)
            XCTAssertEqual(github.writes, writes, "no tug of war")
        }
        func removeThere() { let id = tablet.kid!.id; tablet.remove(id); there.profileDeleted(id) }
        /// What was told about the child. Mum's profile has a mark of its own since BUG 882.
        func mark(of name: String = "Kid") throws -> ChildMark {
            let card = try XCTUnwrap(github.people?.first { $0.key.hasPrefix("profile|") && $0.value.v["name"]?.string == name }).key
            return try XCTUnwrap(ChildMark(github.people?[ChildMark.family + card.dropFirst("profile|".count)]?.v))
        }
        /// The PIN counts as set more than a day ago.
        func makePinOld(hours: Double = 25) {
            let now = SteadyMoment.now
            UserDefaults.standard.set(try? JSONEncoder().encode([mum.id: SteadyMoment(boot: now.boot, up: now.up - hours * 3600)]), forKey: ProfileStore.newPinsKey)
        }
    }
    /// This phone, where Mum and a child of 7 are, and a tablet that got both. Without a PIN.
    private func pair(_ body: (Pair) async throws -> Void) async throws {
        let store = ProfileStore.shared, before = store.activeID, was = store.isPicking
        try XCTSkipIf(store.hasGrownUpPin, "someone set one on this device")
        var kept: [String: String] = [:]
        store.pins = .init(get: { kept[$0] }, isOutOfReach: { _ in false }, set: { kept[$1] = $0; return true }, parental: { nil })
        var limits = KidSettings(); limits.age = 7; limits.dailyMinutes = 30
        let mum = store.add(Profile(id: "", name: "Mum")), kid = store.add(Profile(id: "", name: "Kid", kid: limits))
        let github = CloudGistTests.GitHub(), server = try await LocalServer { await github.answer($0) }
        func device(_ home: CloudHome) throws -> CloudSync {
            var data: Data? = Data(#"{"account":{"login":"tester"},"map":{},"removed":[],"leftMain":false}"#.utf8), key: Data?
            return CloudSync(home, github: try XCTUnwrap(CloudGitHub(pretend: server.root)),
                             keeper: CloudKeeper(load: { data }, save: { data = $0 }, token: { "pretend" }, setToken: { _ in }, sealKey: { key }, setSealKey: { key = $0 }))
        }
        let tablet = OtherDevice(), all = Pair(store: store, mum: mum, kid: kid, github: github, tablet: tablet, here: try device(PhoneCloudHome.shared), there: try device(tablet))
        PhoneCloudHome.shared.ownSync = all.here
        defer {
            all.here.signOut(); all.there.signOut(); server.stop()
            store.setPin(nil, for: mum.id)
            store.switchTo(before, parent: true)
            store.delete(mum.id); store.delete(kid.id)
            store.pins = .init(); store.noteLocks(); store.isPicking = was
            forgetWaiting()
            PhoneCloudHome.shared.ownSync = nil
        }
        store.switchTo(mum.id, parent: true)
        await all.rounds(2)
        XCTAssertEqual(tablet.kid?.age, 7)
        try await body(all)
    }

    func testAChildRemovedElsewhereStaysUntilAGrownUpSaysSo() async throws {
        for keeps in [true, false] {
            try await pair { all in
                all.store.setPin("2468", for: all.mum.id)
                all.removeThere()
                await all.rounds()
                XCTAssertEqual(all.held?.kid, all.kid.kid)
                XCTAssertEqual(all.here.questions.map(\.change), [.gone])
                XCTAssertFalse(all.store.hasWaiting(try XCTUnwrap(all.held)), "the page of the profile doesn't offer it")
                await all.rests()
                XCTAssertNil(all.tablet.kid)
                let question = try XCTUnwrap(all.here.questions.first)
                if keeps { all.here.keep(question) } else { all.here.use(question, with: all.store.grownUpBehind) }
                await all.rests()
                XCTAssertEqual(all.here.questions, [])
                XCTAssertEqual(all.held?.kid, keeps ? all.kid.kid : nil)
                XCTAssertEqual(all.tablet.profiles.first { $0.name == "Kid" }?.age, keeps ? 7 : nil)
            }
        }
    }
    func testAChildRemovedElsewhereGoesWhereNobodyHasAPin() async throws {
        try await pair { all in
            all.removeThere()
            await all.rounds()
            XCTAssertNil(all.held)
            XCTAssertEqual(all.here.questions, [])
        }
    }

    /// The name goes nowhere until it is answered, and what was changed here meanwhile is what is kept.
    func testAChildChangedHereWhileItIsAsked() async throws {
        try await pair { all in
            all.store.setPin("2468", for: all.mum.id)
            all.tablet.kid?.age = nil
            await all.rounds()
            var held = try XCTUnwrap(all.held)
            XCTAssertTrue(all.store.hasWaiting(held))
            held.name = "Mia"; held.kid?.age = 9
            all.store.update(held)
            await all.rests()
            XCTAssertEqual(all.held?.kid?.age, 9)
            XCTAssertEqual(all.tablet.kid?.name, "Kid"); XCTAssertNil(all.tablet.kid?.age)
            all.here.keep(try XCTUnwrap(all.here.questions.first))
            await all.rests()
            XCTAssertEqual(all.tablet.kid?.name, "Mia"); XCTAssertEqual(all.tablet.kid?.age, 9)
            XCTAssertFalse(all.store.hasWaiting(try XCTUnwrap(all.held)))
        }
    }

    /// A child could set a PIN itself and loosen its own limits with it: the first day it doesn't count for other devices.
    func testOnlyAPinThatIsADayOldStandsBehindAChange() async throws {
        try await pair { all in
            @MainActor func change(to age: Int) async throws -> ChildMark {
                var held = try XCTUnwrap(all.held)
                held.kid?.age = age
                all.store.update(held)
                await all.rounds()
                let mark = try all.mark()
                XCTAssertEqual(mark.change, .age(age))
                return mark
            }
            let none = try await change(to: 9)
            XCTAssertFalse(none.isAllowed, "no PIN at all")
            all.store.setPin("2468", for: all.mum.id)
            XCTAssertNil(all.store.grownUpBehind)
            let new = try await change(to: 12)
            XCTAssertFalse(new.isAllowed)
            all.makePinOld()
            XCTAssertEqual(all.store.grownUpBehind, all.mum.id, "her own profile is open")
            let old = try await change(to: 9)
            XCTAssertTrue(old.isAllowed); XCTAssertNotNil(old.who)

            // From a child's profile only once her PIN was given.
            all.store.switchTo(all.kid.id, parent: true)
            all.store.setPin("8642", for: all.mum.id)
            XCTAssertNotNil(all.store.sharedPin(all.mum.id))
            XCTAssertFalse(all.store.checkGrownUpPin("2468"))
            XCTAssertNil(all.store.grownUpBehind)
            XCTAssertTrue(all.store.checkGrownUpPin("8642"))
            XCTAssertEqual(all.store.grownUpBehind, all.mum.id, "another PIN instead of an old one is not a first one")
            // Taken away and set again is.
            all.store.setPin(nil, for: all.mum.id); all.store.setPin("8642", for: all.mum.id)
            XCTAssertNil(all.store.grownUpBehind)
            // One that came from another device was known there.
            all.store.setPin(nil, for: all.mum.id); all.store.adoptPin("8642", for: all.mum.id)
            XCTAssertEqual(all.store.grownUpBehind, all.mum.id)
        }
    }

    /// Made with an old PIN and loosened before the account ever heard of it: who made it doesn't stand behind the later change.
    func testAChildLoosenedBeforeItsFirstSyncNeedsAnOldPinItself() async throws {
        try await pair { all in
            all.store.setPin("2468", for: all.mum.id)
            for (name, age, hours) in [("New 12", 12, 1), ("New grown", nil, 1), ("Old 12", 12, 25)] as [(String, Int?, Double)] {
                all.makePinOld()
                XCTAssertEqual(all.store.grownUpBehind, all.mum.id)
                var limits = KidSettings(); limits.age = 5
                var made = all.store.add(Profile(id: "", name: name, kid: limits))
                defer { all.store.delete(made.id) }
                all.makePinOld(hours: hours)
                XCTAssertEqual(all.store.grownUpBehind, hours > 24 ? all.mum.id : nil)
                if let age { made.kid?.age = age } else { made.kid = nil }
                all.store.update(made)
                await all.rounds()
                let mark = try all.mark(of: name)
                XCTAssertEqual(mark.isAllowed, hours > 24, name)
                XCTAssertEqual(mark.who != nil, hours > 24, name)
            }
        }
    }

    func testAFirstPinIsToldToTheOtherDevices() async throws {
        try await pair { all in
            all.store.setPin("2468", for: all.mum.id)
            await all.rounds()
            XCTAssertEqual(all.there.pinNews.map(\.name), ["Mum"])
            XCTAssertEqual(all.here.pinNews, [], "it was done here")
            all.there.noted(try XCTUnwrap(all.there.pinNews.first))
            all.store.setPin("8642", for: all.mum.id)
            await all.rests()
            XCTAssertEqual(all.there.pinNews, [], "another one isn't a first one")
        }
    }

    /// An older Pier let looser limits wait here. They don't hold after the update either.
    func testWhatWaitedInAnOlderPierDoesNotHold() throws {
        defer { forgetWaiting() }
        try family { store, mum, _, kid in
            store.setPin("2468", for: mum.id)
            UserDefaults.standard.set(try JSONEncoder().encode([kid.id: ProfileStore.Waiting(age: nil, account: "tester")]), forKey: "harbor.profiles.waiting")
            store.noteWaiting()
            let held = try XCTUnwrap(store.profiles.first { $0.id == kid.id })
            XCTAssertFalse(store.hasWaiting(held))
            store.useWaiting(for: kid.id)
            XCTAssertEqual(store.profiles.first { $0.id == kid.id }?.kid, kid.kid)
        }
    }

    /// The page of the child says that a PIN goes, and that nothing keeps the limits on after it. Anything else that waits has the usual words.
    func testThePageSaysThatThePinGoes() throws {
        defer { forgetWaiting() }
        try family { store, mum, dad, kid in
            let usual = "Changed on another device. Enter the parent PIN to use it here."
            let goes = "The parent PIN was removed on another device. Enter it to remove it here too."
            store.setPin("2468", for: mum.id)
            store.arrived(mum, age: 7, account: nil)
            XCTAssertEqual(store.waitingNote(mum), usual, "made a child's there")
            store.arrived(mum, age: nil, account: nil)
            store.adoptPin(nil, for: mum.id)
            XCTAssertTrue(store.hasWaiting(kid))
            XCTAssertEqual(store.waitingNote(kid), goes + " Then nobody needs a PIN to change the limits.")
            store.setPin("8642", for: dad.id)
            XCTAssertTrue(store.hasWaiting(kid))
            XCTAssertEqual(store.waitingNote(kid), goes, "Dad's still keeps them on")
        }
    }

    func testAPinTakenAwayElsewhereStaysWhileItKeepsAChildIn() throws {
        defer { forgetWaiting() }
        try family { store, mum, dad, kid in
            store.setPin("2468", for: mum.id); store.setPin("8642", for: dad.id)
            store.adoptPin(nil, for: dad.id)
            XCTAssertFalse(store.hasPin(dad.id), "Mum's still keeps the limits on")
            store.adoptPin(nil, for: mum.id)
            XCTAssertTrue(store.hasPin(mum.id))
            XCTAssertNil(store.sharedPin(mum.id), "it isn't sent back")
            XCTAssertTrue(store.hasWaiting(kid))
            XCTAssertTrue(store.checkGrownUpPin("2468"))
            store.useWaiting(for: kid.id)
            XCTAssertFalse(store.hasPin(mum.id))
            XCTAssertFalse(store.hasWaiting(kid))
            // A new one is a PIN like any other.
            store.setPin("2468", for: mum.id)
            store.adoptPin(nil, for: mum.id)
            store.adoptPin("1357", for: mum.id)
            XCTAssertEqual(store.sharedPin(mum.id), "1357")
            XCTAssertFalse(store.hasWaiting(kid))
        }
    }

    func testTheParentPinIsAskedForOnceWhenAChildArrives() throws {
        forgetWaiting()
        defer { forgetWaiting() }
        try family { store, mum, _, _ in
            XCTAssertFalse(store.takesPinHint(), "made here")
            let id = try XCTUnwrap(PhoneCloudHome.shared.add(CloudProfile(id: "", name: "Mia", color: 0, avatar: CloudProfile.plainAvatar, age: 7)))
            defer { store.delete(id) }
            store.setPin("2468", for: mum.id)
            XCTAssertFalse(store.takesPinHint(), "there is one")
            store.setPin(nil, for: mum.id)
            XCTAssertTrue(store.takesPinHint())
            XCTAssertFalse(store.takesPinHint(), "once")
        }
    }

    // MARK: A lost PIN and the phone's own passcode (question D)

    /// Every way it must stay closed, then the one way in.
    func testThePasscodeOpensOnlyWhatNothingElseCan() async throws {
        let store = ProfileStore.shared, look = LostPin.look, has = LostPin.hasPasscode, ask = LostPin.askSystem
        try XCTSkipIf(ParentalStore.shared.hasPin, "someone set one on this device")
        var kept: [String: String] = [:], outOfReach = false, parent: String?, held = CloudSync.HeldPin.none, passcode = true, asked = 0, answer = true
        store.pins = .init(get: { outOfReach ? nil : kept[$0] }, isOutOfReach: { _ in outOfReach }, set: { kept[$1] = $0; return true }, parental: { parent })
        let mum = store.add(Profile(id: "", name: "Mum")), kid = store.add(Profile(id: "", name: "Kid", kid: KidSettings()))
        LostPin.look = { _ in held }; LostPin.hasPasscode = { passcode }; LostPin.askSystem = { _ in asked += 1; return answer }
        let tvs = LostPin.tvs, marks = UserDefaults.standard.stringArray(forKey: LostPin.sharedKey)
        UserDefaults.standard.set([String](), forKey: LostPin.sharedKey); LostPin.tvs = { [] }
        defer {
            LostPin.look = look; LostPin.hasPasscode = has; LostPin.askSystem = ask; LostPin.tvs = tvs
            UserDefaults.standard.set(marks, forKey: LostPin.sharedKey)
            outOfReach = false
            for p in [mum, kid] { store.setPin(nil, for: p.id); store.delete(p.id) }
            store.pins = .init(); store.noteLocks()
        }
        func isClosed(_ who: Profile, _ why: String) async {
            let opened = await LostPin.passes(who)
            XCTAssertFalse(opened, why); XCTAssertEqual(asked, 0, why); XCTAssertTrue(store.hasPin(who.id), why)
        }
        store.setPin("2468", for: mum.id); store.setPin("1357", for: kid.id)
        await isClosed(mum, "it is here, so only forgotten")
        for _ in 0..<6 { _ = store.checkPin("0000", for: mum.id) }
        XCTAssertGreaterThan(store.pinWait(for: mum.id), 0)
        await isClosed(mum, "waiting after wrong ones")
        outOfReach = true
        await isClosed(mum, "can't be read right now")
        outOfReach = false; kept = [:]; store.noteLocks()
        await isClosed(kid, "a kid's")
        parent = ParentalStore.record(for: "8642")
        await isClosed(mum, "the parental PIN opens it")
        store.parentalPinIsNew()
        await isClosed(mum, "a parental PIN from after the loss")
        parent = nil
        // Paired TVs are gone after a backup, together with the PIN. The mark stays.
        let tv = TVRemoteTarget(id: "tv", name: "TV", host: "tv.invalid", port: 1, token: "", profile: mum.id, share: true)
        LostPin.noteTVs([tv])
        await isClosed(mum, "a TV had it, and is no longer known here")
        LostPin.forgetTV(tv, left: [])
        UserDefaults.standard.removeObject(forKey: LostPin.sharedKey)
        await isClosed(mum, "from a version that kept no mark")
        UserDefaults.standard.set([String](), forKey: LostPin.sharedKey)
        held = .unknown
        await isClosed(mum, "another device may have it")
        held = .none; passcode = false
        await isClosed(mum, "no passcode")
        guard case .stays(let why) = await LostPin.way(into: mum) else { return XCTFail("says why") }
        XCTAssertTrue(why.contains("none is set"))
        passcode = true; answer = false
        let refused = await LostPin.passes(mum)
        XCTAssertFalse(refused); XCTAssertEqual(asked, 1); XCTAssertTrue(store.hasPin(mum.id))
        // The way in. It stays locked until there is a new PIN or none.
        answer = true
        let opened = await LostPin.passes(mum)
        XCTAssertTrue(opened); XCTAssertTrue(store.hasPin(mum.id))
        // Found in the synced data: that PIN is asked for, not the passcode.
        held = .pin("2468"); asked = 0
        await isClosed(mum, "it came back")
        XCTAssertTrue(store.checkPin("2468", for: mum.id))
    }

    /// A kid with the phone's passcode still needs a grown-up to get out, when one here has a PIN.
    func testAKidNeedsAGrownUpsPinBeforeThePasscode() throws {
        let store = ProfileStore.shared, was = store.activeID
        try XCTSkipIf(ParentalStore.shared.hasPin, "someone set one on this device")
        var kept: [String: String] = [:]
        store.pins = .init(get: { kept[$0] }, isOutOfReach: { _ in false }, set: { kept[$1] = $0; return true }, parental: { nil })
        let mum = store.add(Profile(id: "", name: "Mum")), dad = store.add(Profile(id: "", name: "Dad")), kid = store.add(Profile(id: "", name: "Kid", kid: KidSettings()))
        defer {
            store.switchTo(was, parent: true)
            for p in [mum, dad, kid] { store.setPin(nil, for: p.id); store.delete(p.id) }
            store.pins = .init(); store.noteLocks()
        }
        store.setPin("2468", for: mum.id)
        kept = [:]; store.noteLocks()
        store.switchTo(kid.id, parent: true)
        XCTAssertFalse(LostPin.needsGrownUpFirst(mum), "nobody here has one to give")
        store.setPin("8642", for: dad.id)
        XCTAssertTrue(LostPin.needsGrownUpFirst(mum))
        XCTAssertFalse(LostPin.needsGrownUpFirst(dad), "his own is here")
        store.switchTo(dad.id, parent: true)
        XCTAssertFalse(LostPin.needsGrownUpFirst(mum), "no kid is watching")
    }

    /// Only sealed data that could be read, and has no PIN in it, says "none".
    func testAPinInTheSyncedDataIsOnlyMissingWhenItCouldBeRead() throws {
        let name = CloudSeal.fileName("main")
        let seal = try XCTUnwrap(CloudSeal(passphrase: "right words", salt: CloudSeal.newSalt(), rounds: 100_000))
        let other = try XCTUnwrap(CloudSeal(passphrase: "other words", salt: CloudSeal.newSalt(), rounds: 100_000))
        func file(_ items: String) throws -> String {
            try XCTUnwrap(seal.seal(Data(#"{"format":"harbor-sync","v":1,"items":{\#(items)}}"#.utf8), name: name))
        }
        func held(_ text: String?, _ check: String?, _ with: CloudSeal?) -> CloudSync.HeldPin { CloudSync.heldPin(check: check, text: text, name: name, seal: with) }
        let check = seal.checkText, pin = try file(#""key|pin":{"at":5,"v":"2468"}"#), empty = try file("")
        XCTAssertEqual(held(pin, check, seal), .pin("2468"))
        XCTAssertEqual(held(empty, check, seal), .none)
        XCTAssertEqual(held(try file(#""key|pin":{"at":5,"v":null}"#), check, seal), .none, "taken off on another device")
        XCTAssertEqual(held(nil, check, seal), .none, "nothing sealed for this person")
        XCTAssertEqual(held(nil, nil, nil), .none, "nobody seals anything")
        for text in [pin, empty, nil] {
            XCTAssertEqual(held(text, check, nil), .unknown, "no passphrase here")
            XCTAssertEqual(held(text, check, other), .unknown, "another passphrase")
        }
        XCTAssertEqual(held("damaged", check, seal), .unknown)
        XCTAssertEqual(held(try file(#""key|pin":{"at":5,"v":2468}"#), check, seal), .unknown, "a PIN this version can't read")
        XCTAssertEqual(held(try file(#""key|pin":{"at":5}"#), check, seal), .unknown)
    }

    /// Never signed in: there is no such data. Signed out, not reachable, or no longer let in: nobody can say.
    func testWithoutAnAnswerFromTheAccountAPinMayBeThere() async {
        func sync(_ state: String?, token: String?) -> CloudSync {
            CloudSync(NobodysHome.shared, github: CloudGitHub(pretend: "http://127.0.0.1:9")!,
                      keeper: CloudKeeper(load: { state.map { Data($0.utf8) } }, save: { _ in }, token: { token }, setToken: { _ in }))
        }
        let person = #""map":{"primary":"main"},"removed":[],"leftMain":false"#, account = #""account":{"login":"someone"},"#
        let cases: [(String?, String?, CloudSync.HeldPin, String)] = [
            (nil, nil, .none, "never signed in"),
            ("damaged", nil, .unknown, "what was kept can't be read"),
            (#"{"lastLogin":"someone",\#(person)}"#, nil, .unknown, "signed out"),
            ("{\(account)\(person)}", nil, .unknown, "sign-in no longer valid"),
            ("{\(account)\(person)}", "made-up", .unknown, "no internet"),
            (#"{\#(account)"map":{},"removed":[],"leftMain":false}"#, "made-up", .unknown, "a profile the account doesn't know"),
        ]
        for (state, token, wanted, why) in cases {
            let sync = sync(state, token: token)
            if why == "no internet" { XCTAssertTrue(sync.isSignedIn) }
            let held = await sync.heldPin(of: "primary")
            XCTAssertEqual(held, wanted, why)
        }
    }
}

@MainActor private final class NobodysHome: CloudHome {
    static let shared = NobodysHome()
    let profiles: [CloudProfile] = [], firstID = "primary", activeID = "primary", ages = [7], firstCanBeKid = false, isSettling = true
    var asksWho = false
    func add(_ profile: CloudProfile) -> String? { nil }
    func update(_ profile: CloudProfile) {}
    func remove(_ id: String) {}
    func openChoices() -> (book: LinkBook, table: LinkTable, allowed: (String) -> Bool)? { nil }
    func closeChoices(news: Bool) {}
    func openSealed() -> (book: LinkBook, table: LinkTable)? { nil }
    func closeSealed(news: Bool) {}
}

/// Another device on the same account, with only its people.
private extension CloudGistTests.GitHub {
    /// What the account knows about people.
    var people: [String: LinkItem]? {
        gists["gist1"]?[CloudFile.rosterName].flatMap { LinkValue(data: Data($0.utf8)) }.map { LinkSync.items($0["items"], now: LinkSync.now) }
    }
}

@MainActor private final class OtherDevice: CloudHome {
    var profiles = [CloudProfile(id: "me", name: "Me", color: 0, avatar: CloudProfile.plainAvatar, age: nil)]
    let firstID = "me", activeID = "me", ages = KidsGate.ages, firstCanBeKid = false, isSettling = false
    var asksWho = false
    /// The child, also after it was made an ordinary profile.
    private var kidID: String?
    var kid: CloudProfile? {
        get { profiles.first { $0.id == kidID } }
        set { if let newValue, let i = profiles.firstIndex(where: { $0.id == kidID }) { profiles[i] = newValue } }
    }
    func add(_ profile: CloudProfile) -> String? {
        var new = profile
        new.id = UUID().uuidString
        if new.age != nil { kidID = new.id }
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
