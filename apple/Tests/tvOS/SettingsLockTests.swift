import SwiftUI
import XCTest
@testable import Harbor

/// A child's own PIN opens the child's profile, not what a grown-up guards (BUG 109).
@MainActor
final class SettingsLockTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var before = "", mine: [String] = [], pins: [String: String] = [:]
    private var opens: Set<String> { SettingsLock.parentPINs }

    override func setUp() async throws {
        before = settings.activeProfileID
        pins = Dictionary(uniqueKeysWithValues: settings.profiles.map { ($0.id, $0.pin) })
        for profile in settings.profiles { give(profile.id, "") }
        SettingsLock.shared.lock()
    }
    override func tearDown() async throws {
        SettingsLock.shared.lock()
        settings.switchProfile(to: before)
        for id in mine { settings.deleteProfile(id: id) }
        for (id, pin) in pins { give(id, pin) }
    }
    private func add(_ name: String, kid: Bool = false, _ pin: String = "") -> String {
        let id = settings.addProfile(name: name, isKid: kid).id
        mine.append(id)
        give(id, pin)
        return id
    }
    private func give(_ id: String, _ pin: String) {
        guard var one = settings.profiles.first(where: { $0.id == id }) else { return }
        one.pin = pin
        settings.updateProfile(one)
    }

    /// As the sync writes a PIN from another device.
    private func synced(_ pin: String) {
        let line = RemoteSync.shared.openSealedForCloud().table.lines.first { $0.key == "key|pin" }
        XCTAssertNotNil(line)
        line?.write(["key|pin": pin.isEmpty ? .null : .string(pin)])
        RemoteSync.shared.closeForCloud()
    }

    func testOnlyAGrownUpsPINOpensSettingsForAChild() {
        let first = add("First", "1111"), second = add("Second", "2222"), child = add("Child", kid: true, "3333"), other = add("Other child", kid: true, "4444")
        settings.switchProfile(to: child)
        XCTAssertTrue(SettingsLock.shared.isLocked)
        XCTAssertEqual(opens, ["1111", "2222"], "every grown-up can open it, no child")
        XCTAssertEqual(ProfilePickerEditorTarget.new.pins(), ["1111", "2222"])
        XCTAssertEqual(settings.activeProfile.pin, "3333", "it still opens the child's own profile")
        // One grown-up's PIN is taken away, then the other's.
        give(first, "")
        XCTAssertEqual(opens, ["2222"]); XCTAssertTrue(SettingsLock.shared.isLocked)
        give(second, "")
        XCTAssertEqual(opens, ["3333"], "as before, or Settings would be open"); XCTAssertTrue(SettingsLock.shared.isLocked)
        give(child, "")
        XCTAssertEqual(opens, [], "never another child's"); XCTAssertEqual(SettingsLock.shared.door, .shut)
        XCTAssertEqual(settings.profiles.first { $0.id == other }?.pin, "4444")
    }

    /// The places that asked for a PIN before.
    func testAChildsOwnPINDoesNotEndTheLimits() {
        let adult = add("Adult", "1111"), open = add("No PIN"), child = add("Child", kid: true, "3333"), other = add("Other child", kid: true)
        settings.switchProfile(to: child)
        XCTAssertEqual(ProfilePickerEditorTarget.edit(child).pins(), ["1111"], "Edit profile")
        XCTAssertEqual(ProfilePickerEditorTarget.edit(other).pins(), ["1111"]); XCTAssertEqual(ProfilePickerEditorTarget.edit(open).pins(), ["1111"])
        XCTAssertEqual(ParentalGate.parentPINs, ["1111"], "Switch profile in the Kids room"); XCTAssertTrue(ParentalGate.hasParentPIN)
        settings.switchProfile(to: open)
        XCTAssertEqual(ProfilePickerEditorTarget.edit(adult).pins(), ["1111"]); XCTAssertEqual(ProfilePickerEditorTarget.edit(child).pins(), ["1111"])
        // Without any grown-up's PIN it is as before.
        give(adult, "")
        settings.switchProfile(to: child)
        XCTAssertEqual(ProfilePickerEditorTarget.edit(child).pins(), ["3333"]); XCTAssertEqual(ProfilePickerEditorTarget.edit(other).pins(), ["3333"])
        XCTAssertEqual(ParentalGate.parentPINs, ["3333"])
        give(child, "")
        XCTAssertFalse(ParentalGate.hasParentPIN); XCTAssertEqual(ProfilePickerEditorTarget.edit(child).pins(), [])
    }

    /// With two grown-ups, either one's opens a child's profile page.
    func testEitherGrownUpCanEditAChild() {
        let one = add("One", "1111"); _ = add("Two", "2222"); let child = add("Child", kid: true, "3333")
        settings.switchProfile(to: one)
        XCTAssertEqual(ProfilePickerEditorTarget.edit(child).pins(), ["1111", "2222"])
    }

    func testAPINThatComesInLaterCounts() {
        let adult = add("Adult"), child = add("Child", kid: true, "3333")
        settings.switchProfile(to: child)
        XCTAssertEqual(opens, ["3333"])
        // As the sync writes it, with the grown-up's profile open.
        settings.switchProfile(to: adult)
        synced("5555")
        XCTAssertEqual(opens, ["5555"])
        settings.switchProfile(to: child)
        XCTAssertEqual(opens, ["5555"]); XCTAssertTrue(SettingsLock.shared.isLocked)
        settings.switchProfile(to: adult)
        synced("")
        settings.switchProfile(to: child)
        // It was the last grown-up's, so it stays until a grown-up gives it here (BUG 684).
        XCTAssertEqual(LastPin.gone, [adult], "the sync did take it away")
        XCTAssertEqual(opens, ["5555"]); XCTAssertTrue(SettingsLock.shared.isLocked)
        LastPin.use(for: child)
        XCTAssertEqual(opens, ["3333"]); XCTAssertTrue(LastPin.gone.isEmpty)
    }

    func testAGrownUpsOwnLock() {
        let one = add("One", "1111"), two = add("Two", "2222"), none = add("None"); _ = add("Child", kid: true, "3333")
        settings.switchProfile(to: one)
        settings[.lockSettings] = true
        XCTAssertTrue(SettingsLock.shared.isLocked); XCTAssertEqual(opens, ["1111"], "the screen asks for this one by name")
        SettingsLock.shared.unlock()
        XCTAssertFalse(SettingsLock.shared.isLocked)
        settings.switchProfile(to: none)
        XCTAssertFalse(SettingsLock.shared.isLocked); XCTAssertEqual(opens, ["1111", "2222"])
        give(one, ""); give(two, "")
        XCTAssertEqual(opens, [], "a child's PIN guards nothing of a grown-up")
    }

    // MARK: A child's PIN, "Kid profile" and deleting it (BUG 135, demo 120)

    private func one(_ id: String) throws -> Profile { try XCTUnwrap(settings.profiles.first { $0.id == id }) }
    /// What saving this change to a profile asks for, in Settings unless a grown-up's PIN was given on the way.
    private func saving(_ id: String, asked: Bool = false, _ change: (inout Profile) -> Void) throws -> KidGuard.Answer {
        let old = try one(id)
        var new = old
        change(&new)
        return KidGuard.toSave(new, over: old, asked: asked)
    }

    /// The way around: a grown-up's profile without a PIN, while another grown-up has one.
    func testAnotherGrownUpsPINGuardsAChildFromAnOpenProfile() throws {
        _ = add("Adult", "1111"); let open = add("No PIN"), child = add("Child", kid: true), locked = add("Other child", kid: true, "3333")
        settings.switchProfile(to: open)
        XCTAssertEqual(KidGuard.pinsToEdit(try one(child)), ["1111"], "Settings, Profiles"); XCTAssertEqual(KidGuard.pinsToEdit(try one(locked)), ["1111"], "its own is not enough")
        XCTAssertEqual(ProfilePickerEditorTarget.edit(child).pins(), ["1111"]); XCTAssertEqual(ProfilePickerEditorTarget.edit(locked).pins(), ["1111"])
        XCTAssertEqual(try saving(child) { $0.pin = "9999" }, .pin(["1111"]), "the first one")
        XCTAssertEqual(try saving(locked) { $0.pin = "9999" }, .pin(["1111"])); XCTAssertEqual(try saving(locked) { $0.pin = "" }, .pin(["1111"]))
        XCTAssertEqual(try saving(child) { $0.isKid = false }, .pin(["1111"])); XCTAssertEqual(KidGuard.toDelete(try one(child)), .pin(["1111"]))
        XCTAssertEqual(try saving(child, asked: true) { $0.pin = "9999" }, .free); XCTAssertEqual(KidGuard.toDelete(try one(locked)), .pin(["1111"]), "asked for again: it can't be undone")
        // A new child's profile with a PIN, and a grown-up's page made into one.
        XCTAssertEqual(KidGuard.toSave(Profile(id: "new", name: "New", isKid: true, pin: "9999"), over: nil, asked: false), .pin(["1111"]))
        XCTAssertEqual(try saving(open) { $0.isKid = true; $0.pin = "9999" }, .pin(["1111"]))
        // What isn't a child's limit stays free.
        XCTAssertEqual(try saving(child) { $0.name = "Sam"; $0.colorIndex = 2 }, .free); XCTAssertEqual(try saving(open) { $0.name = "Kim" }, .free)
        XCTAssertEqual(KidGuard.toSave(Profile(id: "new", name: "New", isKid: true), over: nil, asked: false), .free)
        XCTAssertEqual(KidGuard.toDelete(try one(open)), .pin(["1111"]), "a grown-up's goes with a PIN too (BUG 536)")
    }

    /// Else a child gives the open profile a PIN, and has a grown-up's.
    func testAFirstPINOnAGrownUpsProfileAsksTheOneWhoHasOne() throws {
        let adult = add("Adult", "1111"), open = add("No PIN"), child = add("Child", kid: true), new = Profile(id: "new", name: "New", pin: "8888")
        for active in [open, child] {
            settings.switchProfile(to: active)
            XCTAssertEqual(try saving(open) { $0.pin = "8888" }, .pin(["1111"])); XCTAssertEqual(try saving(open, asked: true) { $0.pin = "8888" }, .free)
            XCTAssertEqual(KidGuard.toSave(new, over: nil, asked: false), .pin(["1111"]), "a new profile with one")
        }
        XCTAssertEqual(KidGuard.whose, "Adult's")
        // One that has a PIN is changed by whoever opened its page with it, as before.
        XCTAssertEqual(try saving(adult) { $0.pin = "7777" }, .free); XCTAssertEqual(try saving(adult) { $0.pin = "" }, .free)
        settings.switchProfile(to: adult)
        XCTAssertEqual(try saving(open) { $0.pin = "8888" }, .free, "opened with that PIN")
        let second = add("Second", "2222")
        XCTAssertEqual(KidGuard.whose, "Adult's or Second's")
        // Nobody has one: free from a grown-up's profile.
        give(adult, ""); give(second, "")
        settings.switchProfile(to: open)
        XCTAssertEqual(try saving(open) { $0.pin = "8888" }, .free); XCTAssertEqual(KidGuard.toSave(new, over: nil, asked: false), .free)
    }

    /// A child who sets a grown-up's first PIN is the only one who knows it, and shuts the grown-ups out (BUG 725).
    func testAChildNeverSetsAGrownUpsFirstPIN() throws {
        let adult = add("Alex"), child = add("Child", kid: true), locked = add("Other child", kid: true, "3333"), new = Profile(id: "new", name: "New", pin: "8888")
        for active in [child, locked] {
            settings.switchProfile(to: active)
            // Holding the grown-up under "Who's watching?" opens the page; a child's own PIN on the way is no grown-up's.
            for asked in [false, true] {
                XCTAssertEqual(try saving(adult, asked: asked) { $0.pin = "8888" }, .askGrownUp); XCTAssertEqual(KidGuard.toSave(new, over: nil, asked: asked), .askGrownUp)
            }
            XCTAssertEqual(try saving(adult) { $0.name = "Kim" }, .free, "name and picture as before")
            // Nobody is locked out: the grown-up's profile opens, and there it can be set.
            XCTAssertEqual(ProfilePickerView.pins(toOpen: try one(adult)), [])
            settings.switchProfile(to: adult)
            XCTAssertEqual(try saving(adult) { $0.pin = "8888" }, .free); XCTAssertEqual(KidGuard.toSave(new, over: nil, asked: false), .free)
        }
        XCTAssertEqual(KidGuard.askNote("Alex"), "Ask a grown-up to set Alex's PIN."); XCTAssertEqual(KidGuard.askNote(""), "Ask a grown-up to set this PIN.")
        // With another grown-up's PIN it goes on being asked for.
        _ = add("Robin", "1111")
        settings.switchProfile(to: child)
        XCTAssertEqual(try saving(adult) { $0.pin = "8888" }, .pin(["1111"])); XCTAssertEqual(try saving(adult, asked: true) { $0.pin = "8888" }, .free)
    }

    /// The way round it: without any grown-up's profile left, everything is free to a child (BUG 725).
    func testAChildNeverTakesTheGrownUpsProfileAway() throws {
        let adult = add("Alex"), child = add("Child", kid: true)
        settings.switchProfile(to: child)
        for asked in [false, true] { XCTAssertEqual(try saving(adult, asked: asked) { $0.isKid = true }, .switchProfile) }
        XCTAssertEqual(try saving(adult) { $0.isKid = true; $0.pin = "8888" }, .switchProfile); XCTAssertEqual(KidGuard.toDelete(try one(adult)), .switchProfile)
        XCTAssertEqual(try saving(adult) { $0.colorIndex = 2 }, .free, "name and picture as before")
        settings.switchProfile(to: adult)
        XCTAssertEqual(try saving(adult) { $0.isKid = true }, .free, "a grown-up may"); XCTAssertEqual(KidGuard.toDelete(try one(adult)), .free)
        _ = add("Robin", "1111")
        settings.switchProfile(to: child)
        XCTAssertEqual(try saving(adult) { $0.isKid = true }, .pin(["1111"])); XCTAssertEqual(try saving(adult, asked: true) { $0.isKid = true }, .free)
    }

    /// A grown-up in their own profile, opened with its PIN, never needs the child's.
    func testAnOpenGrownUpCanAlwaysResetAChildsPIN() throws {
        let adult = add("Adult", "1111"); _ = add("Second", "2222"); let child = add("Child", kid: true, "3333"), none = add("Other child", kid: true)
        settings.switchProfile(to: adult)
        XCTAssertEqual(KidGuard.pinsToEdit(try one(child)), []); XCTAssertEqual(KidGuard.pinsToEdit(try one(none)), [])
        XCTAssertEqual(try saving(child) { $0.pin = "" }, .free); XCTAssertEqual(try saving(none) { $0.pin = "9999" }, .free)
        XCTAssertEqual(try saving(child) { $0.isKid = false }, .free); XCTAssertEqual(KidGuard.toDelete(try one(child)), .pin(["1111", "2222"]))
        XCTAssertEqual(KidGuard.pinsToEdit(try one(adult)), ["1111"], "a grown-up's own page as before")
    }

    /// No grown-up has a PIN: any grown-up's profile may do it, the child's own may not.
    func testWithoutAGrownUpsPINItTakesAGrownUpsProfile() throws {
        let adult = add("Adult"), child = add("Child", kid: true, "3333"), none = add("Other child", kid: true)
        settings.switchProfile(to: adult)
        XCTAssertEqual(KidGuard.pinsToEdit(try one(child)), []); XCTAssertEqual(ProfilePickerEditorTarget.edit(child).pins(), [], "a forgotten PIN locks nobody out")
        XCTAssertEqual(try saving(child) { $0.pin = "" }, .free); XCTAssertEqual(try saving(none) { $0.pin = "9999" }, .free)
        for active in [child, none] {
            settings.switchProfile(to: active)
            XCTAssertEqual(try saving(none) { $0.pin = "9999" }, .switchProfile); XCTAssertEqual(try saving(child) { $0.pin = "" }, .switchProfile)
            XCTAssertEqual(try saving(child) { $0.isKid = false }, .switchProfile); XCTAssertEqual(KidGuard.toDelete(try one(child)), .switchProfile)
            XCTAssertEqual(try saving(none) { $0.name = "Sam" }, .free)
            XCTAssertEqual(KidGuard.pinsToEdit(try one(child)), ["3333"], "name and picture as before")
        }
    }

    /// From a child's own profile a grown-up's PIN opens the rest, never the first PIN.
    func testAChildsFirstPINIsNeverSetFromAChildsProfile() throws {
        _ = add("Adult", "1111"); let child = add("Child", kid: true), locked = add("Other child", kid: true, "3333")
        settings.switchProfile(to: child)
        XCTAssertEqual(KidGuard.pinsToEdit(try one(child)), ["1111"])
        XCTAssertEqual(try saving(child) { $0.pin = "9999" }, .switchProfile); XCTAssertEqual(try saving(child, asked: true) { $0.pin = "9999" }, .switchProfile)
        XCTAssertEqual(try saving(child, asked: true) { $0.isKid = false; $0.pin = "9999" }, .switchProfile)
        XCTAssertEqual(try saving(locked) { $0.pin = "9999" }, .pin(["1111"])); XCTAssertEqual(try saving(locked, asked: true) { $0.pin = "9999" }, .free)
        XCTAssertEqual(try saving(child, asked: true) { $0.isKid = false }, .free); XCTAssertEqual(KidGuard.toDelete(try one(child)), .pin(["1111"]))
    }

    /// Only children's profiles here: there is no grown-up's to switch to.
    func testOnlyChildrensProfilesLockNobodyOut() throws {
        let child = add("Child", kid: true, "3333")
        settings.switchProfile(to: child)
        let grownUps = settings.profiles.filter { !$0.isKid }
        for var adult in grownUps { adult.isKid = true; settings.updateProfile(adult) }
        defer { for adult in grownUps { settings.updateProfile(adult) } }
        XCTAssertEqual(try saving(child) { $0.isKid = false }, .free); XCTAssertEqual(try saving(child) { $0.pin = "" }, .free)
        XCTAssertEqual(KidGuard.toSave(Profile(id: "new", name: "New", pin: "8888"), over: nil, asked: false), .free, "the first grown-up here")
        XCTAssertEqual(KidGuard.pinsToEdit(try one(child)), ["3333"]); XCTAssertEqual(ProfilePickerEditorTarget.edit(child).pins(), ["3333"])
    }

    /// "Who's watching?", from the menu and at the start: a child's profile gives way to another one only for a grown-up.
    func testLeavingAChildsProfileAsksAGrownUp() throws {
        func opens(_ id: String) throws -> Set<String> { ProfilePickerView.pins(toOpen: try XCTUnwrap(settings.profiles.first { $0.id == id })) }
        let adult = add("Adult", "1111"), open = add("No PIN"), child = add("Child", kid: true, "3333"), other = add("Other child", kid: true), locked = add("Third child", kid: true, "4444")
        settings.switchProfile(to: child)
        XCTAssertEqual(try opens(open), ["1111"]); XCTAssertEqual(try opens(adult), ["1111"], "its own is enough")
        XCTAssertEqual(try opens(child), ["3333"]); XCTAssertEqual(try opens(other), ["1111"], "another child's")
        XCTAssertEqual(try opens(locked), ["1111"], "also one with a PIN of its own")
        settings.switchProfile(to: adult)
        XCTAssertEqual(try opens(open), [], "from a grown-up's profile as before"); XCTAssertEqual(try opens(child), ["3333"]); XCTAssertEqual(try opens(other), [])
        give(adult, "")
        settings.switchProfile(to: child)
        XCTAssertEqual(try opens(open), [], "without any grown-up's PIN as before"); XCTAssertEqual(try opens(other), []); XCTAssertEqual(try opens(locked), ["4444"])
        // A PIN that comes with the sync while the page is open counts at once (BUG 594), and goes with the only grown-up who had one.
        give(open, "2222")
        XCTAssertEqual(try opens(adult), ["2222"]); XCTAssertEqual(try opens(open), ["2222"]); XCTAssertEqual(try opens(other), ["2222"])
        settings.deleteProfile(id: open)
        XCTAssertEqual(try opens(adult), []); XCTAssertEqual(try opens(other), [])
    }

    /// "Add profile" and "Edit profile" on "Who's watching?", whoever was open last: at a cold start nobody is chosen yet.
    /// The page behind them also deletes a profile and turns "Kid profile" off.
    func testWhosWatchingAsksAGrownUpBeforeAddingOrEditing() throws {
        let adult = add("Adult", "1111"), open = add("No PIN"), child = add("Child", kid: true), locked = add("Other child", kid: true, "3333")
        for last in [child, locked, open, adult] {
            settings.switchProfile(to: last)
            for target in [ProfilePickerEditorTarget.new, .edit(adult), .edit(open), .edit(child), .edit(locked)] {
                XCTAssertEqual(target.pins(), ["1111"], "\(last == adult ? "adult" : last == open ? "open" : "child") was open, \(target.id)")
            }
        }
        // Nobody is locked out: the grown-up's own PIN still opens their profile, whoever was open last.
        for last in [child, locked, open, adult] {
            settings.switchProfile(to: last)
            XCTAssertEqual(ProfilePickerView.pins(toOpen: try one(adult)), ["1111"])
        }
        // Without any grown-up's PIN a grown-up's profile adds and edits freely, as before.
        give(adult, "")
        settings.switchProfile(to: adult)
        for target in [ProfilePickerEditorTarget.new, .edit(adult), .edit(open), .edit(child), .edit(locked)] { XCTAssertEqual(target.pins(), []) }
    }

    // MARK: Someone new (BUG 579)

    /// Made on "Who's watching?" they are let in at once, with a PIN or without. An edit there, and one made in Settings
    /// (which only adds), switch nobody.
    func testAProfileMadeOnWhosWatchingOpens() async throws {
        let adult = add("Adult"), child = add("Child", kid: true)
        for last in [adult, child] {
            for (kid, pin) in [(false, ""), (false, "1357"), (true, ""), (true, "1357")] {
                settings.switchProfile(to: last)
                SettingsLock.shared.unlock()
                var finished = 0
                let picker = ProfilePickerView { finished += 1 }
                let made = add("New", kid: kid, pin)
                XCTAssertEqual(settings.activeProfileID, last, "adding alone switches nobody")
                picker.leave(.edit(made), with: made)
                XCTAssertEqual(settings.activeProfileID, last); XCTAssertEqual(finished, 0)
                picker.leave(.new, with: made)
                // The picker stays for a moment, so the room before is gone first.
                for _ in 0..<100 where finished == 0 { try await Task.sleep(for: .milliseconds(50)) }
                XCTAssertEqual(settings.activeProfileID, made); XCTAssertEqual(finished, 1)
                XCTAssertEqual(SettingsLock.shared.isLocked, kid, "a child doesn't take open Settings along")
                give(made, "")
            }
        }
    }

    // MARK: Deleting anybody (BUG 536)

    func testDeletingAProfileTakesAGrownUpsPIN() throws {
        let alex = add("Alex"), open = add("Robin"), child = add("Child", kid: true, "3333")
        settings.switchProfile(to: open)
        for id in [alex, open, child] { XCTAssertEqual(KidGuard.toDelete(try one(id)), .free, "no grown-up has one") }
        give(alex, "1111")
        for active in [open, alex, child] {
            settings.switchProfile(to: active)
            for id in [alex, open, child] { XCTAssertEqual(KidGuard.toDelete(try one(id)), .pin(["1111"])) }
        }
        XCTAssertEqual(KidGuard.deleteNote(of: "Sam", own: false), "This also deletes Sam's history, lists and sign-ins. Enter Alex's PIN to go on.")
        XCTAssertEqual(KidGuard.deleteNote(of: "Sam", own: true), "This also deletes your history, lists and sign-ins. Enter Alex's PIN to go on.")
        give(open, "2222")
        XCTAssertEqual(KidGuard.toDelete(try one(child)), .pin(["1111", "2222"]), "either one's")
        XCTAssertEqual(KidGuard.deleteNote(of: "Sam", own: false), "This also deletes Sam's history, lists and sign-ins. Enter a grown-up's PIN to go on.")
        // Adding somebody from inside a grown-up's profile stays free.
        give(open, "")
        settings.switchProfile(to: open)
        for kid in [false, true] { XCTAssertEqual(KidGuard.toSave(Profile(id: "new", name: "New", isKid: kid), over: nil, asked: false), .free) }
    }

    // MARK: Nobody has a PIN (BUG 516)

    func testAPINIsSuggestedOnceAndOnlyToAGrownUp() {
        let key = KidGuard.suggestedKey, was = UserDefaults.standard.object(forKey: key)
        defer { UserDefaults.standard.set(was, forKey: key) }
        UserDefaults.standard.removeObject(forKey: key)
        let adult = add("Adult"), other = add("Other", "1111"), child = add("Child", kid: true)
        settings.switchProfile(to: adult)
        XCTAssertNil(KidGuard.suggestsPIN(), "there is one already")
        give(other, "")
        settings.switchProfile(to: child)
        XCTAssertNil(KidGuard.suggestsPIN(), "not to the child")
        settings.switchProfile(to: adult)
        XCTAssertEqual(KidGuard.suggestsPIN()?.id, adult)
        XCTAssertNil(KidGuard.suggestsPIN(), "never twice")
    }

    func testAChildWithoutAGrownUpsPINDoesNotGetIntoSettings() throws {
        let adult = add("Adult"), child = add("Child", kid: true), locked = add("Other child", kid: true, "3333")
        settings.switchProfile(to: adult)
        XCTAssertEqual(SettingsLock.shared.door, .open, "a grown-up")
        for one in [child, locked] {
            settings.switchProfile(to: one)
            XCTAssertEqual(SettingsLock.shared.door, .shut, "a child's own PIN is not a grown-up's")
        }
        settings.switchProfile(to: child)
        give(adult, "1111")
        XCTAssertEqual(SettingsLock.shared.door, .pin); XCTAssertEqual(opens, ["1111"])
        SettingsLock.shared.unlock()
        XCTAssertEqual(SettingsLock.shared.door, .open)
        SettingsLock.shared.lock()
        // Never a dead end: without a PIN anybody can go to a grown-up's profile, and there it opens.
        give(adult, "")
        XCTAssertEqual(SettingsLock.shared.door, .shut)
        XCTAssertEqual(ProfilePickerView.pins(toOpen: try one(adult)), [])
        settings.switchProfile(to: adult)
        XCTAssertEqual(SettingsLock.shared.door, .open)
    }

    /// Only children's profiles here: there is no grown-up to switch to.
    func testSettingsOpenWhereOnlyChildrenAre() {
        let child = add("Child", kid: true), grownUps = settings.profiles.filter { !$0.isKid }
        settings.switchProfile(to: child)
        for var adult in grownUps { adult.isKid = true; settings.updateProfile(adult) }
        defer { for adult in grownUps { settings.updateProfile(adult) } }
        XCTAssertEqual(SettingsLock.shared.door, .open)
        give(child, "3333")
        XCTAssertEqual(SettingsLock.shared.door, .pin); XCTAssertEqual(opens, ["3333"])
    }

    /// What is on screen, in the app's own pages.
    func testSettingsAndAddonsStayShutOnScreen() throws {
        final class Seen { var it = false }
        func opens(childrenOnly: Bool) throws -> Bool {
            let seen = Seen(), scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
            let window = UIWindow(windowScene: scene)
            window.rootViewController = UIHostingController(rootView: SettingsLockGate(childrenOnly: childrenOnly) { let _ = (seen.it = true); Text("Inside") })
            window.isHidden = false
            window.layoutIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.2))
            window.isHidden = true
            return seen.it
        }
        let adult = add("Adult"), child = add("Child", kid: true)
        for page in [false, true] {
            settings.switchProfile(to: adult)
            XCTAssertTrue(try opens(childrenOnly: page))
            settings.switchProfile(to: child)
            XCTAssertFalse(try opens(childrenOnly: page), "no PIN anywhere")
            give(adult, "1111")
            XCTAssertFalse(try opens(childrenOnly: page), "the PIN comes first")
            give(adult, "")
        }
        // The PIN typed for Add-ons opens only those, the one for Settings both.
        give(adult, "1111")
        SettingsLock.shared.unlock(addons: true)
        XCTAssertTrue(try opens(childrenOnly: true)); XCTAssertFalse(try opens(childrenOnly: false), "Settings ask for themselves")
        SettingsLock.shared.lock()
        XCTAssertFalse(try opens(childrenOnly: true))
        SettingsLock.shared.unlock()
        XCTAssertTrue(try opens(childrenOnly: false)); XCTAssertTrue(try opens(childrenOnly: true))
        // A grown-up's own lock is for Settings, as before.
        give(adult, "1111")
        settings.switchProfile(to: adult)
        settings[.lockSettings] = true
        XCTAssertFalse(try opens(childrenOnly: false)); XCTAssertTrue(try opens(childrenOnly: true))
    }

    // MARK: The open profile is deleted (BUG 253)

    /// On this Apple TV or by the sync from another device: the first profile must not stand open without its PIN.
    func testDeletingTheOpenProfileAsksWhoIsWatching() throws {
        let first = settings.profiles[0].id, wasKid = settings.profiles[0].isKid
        try XCTSkipIf(wasKid, "someone made the first profile here a child's")
        give(first, "1111")
        for bySync in [false, true] {
            let other = add("Other"), person = add("Person")
            settings.switchProfile(to: person)
            settings.deleteProfile(id: other)
            XCTAssertNil(settings.openProfileGone, "someone else's: whoever is watching goes on"); XCTAssertEqual(settings.activeProfileID, person)
            if bySync { TVCloudHome.shared.remove(person) } else { settings.deleteProfile(id: person) }
            XCTAssertFalse(settings.profiles.contains { $0.id == person })
            XCTAssertEqual(settings.openProfileGone, .grownUp); XCTAssertTrue(AppGates.asksWho, "\"Who's watching?\" comes up")
            XCTAssertEqual(ProfilePickerView.pins(toOpen: try one(first)), ["1111"])
            let restarted = AppSettings()
            XCTAssertEqual(restarted.openProfileGone, .grownUp, "also after a restart"); XCTAssertEqual(restarted.activeProfileID, first)
            // Choosing the one that stands in for it is an answer too.
            settings.switchProfile(to: first)
            XCTAssertNil(settings.openProfileGone); XCTAssertFalse(AppGates.asksWho); XCTAssertNil(AppSettings().openProfileGone)
        }
    }

    /// The PIN pad of a profile that goes away gives way to "Who's watching?", and a stream found too late doesn't start.
    func testThePINPadGoesWithItsProfile() async throws {
        _ = add("Alex", "2468")
        let robin = add("Robin", "1357")
        settings.switchProfile(to: robin)
        AppLock.shared.lock()
        try XCTSkipUnless(AppLock.shared.isLocked, "no window here")
        settings.deleteProfile(id: robin)
        for _ in 1...20 where AppLock.shared.isLocked { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertFalse(AppLock.shared.isLocked); XCTAssertFalse(AppGates.isPastGates)
        PlayerPresenter.shared.play(PlaybackRequest(url: URL(fileURLWithPath: "/nowhere/late.mp4"), title: "Late"))
        XCTAssertNil(PlayerPresenter.shared.current)
    }

    /// A child whose profile goes on another device is still a child in front of the TV.
    func testAChildWhoseProfileIsDeletedDoesNotGetAGrownUpsProfile() throws {
        let first = settings.profiles[0].id
        try XCTSkipIf(settings.profiles[0].isKid, "someone made the first profile here a child's")
        let adult = add("Adult", "1111"), child = add("Child", kid: true), other = add("Other child", kid: true)
        settings.switchProfile(to: child)
        TVCloudHome.shared.remove(child)
        XCTAssertEqual(settings.openProfileGone, .child); XCTAssertEqual(settings.activeProfileID, first)
        XCTAssertEqual(ProfilePickerView.pins(toOpen: try one(first)), ["1111"], "it has no PIN of its own"); XCTAssertEqual(ProfilePickerView.pins(toOpen: try one(adult)), ["1111"])
        XCTAssertEqual(ProfilePickerView.pins(toOpen: try one(other)), ["1111"])
        XCTAssertEqual(ProfilePickerEditorTarget.new.pins(), ["1111"]); XCTAssertEqual(KidGuard.toDelete(try one(other)), .pin(["1111"]))
        give(first, "2222")
        XCTAssertEqual(KidGuard.toDelete(try one(other)), .pin(["1111", "2222"]), "nobody typed the first one's PIN")
        // Without any PIN nobody is locked out.
        give(first, ""); give(adult, "")
        XCTAssertEqual(ProfilePickerView.pins(toOpen: try one(first)), []); XCTAssertEqual(ProfilePickerView.pins(toOpen: try one(adult)), [])
    }

    /// The only one left, without a PIN: there is nothing to ask.
    func testTheLastProfileOpensByItself() throws {
        try XCTSkipIf(settings.profiles.count > 1, "more people on this device")
        let first = settings.profiles[0].id, person = add("Person")
        settings.switchProfile(to: person)
        settings.deleteProfile(id: person)
        XCTAssertNil(settings.openProfileGone); XCTAssertEqual(settings.activeProfileID, first)
        let again = add("Person")
        give(first, "1111")
        settings.switchProfile(to: again)
        settings.deleteProfile(id: again)
        XCTAssertEqual(settings.openProfileGone, .grownUp, "but it has a PIN")
    }
}
