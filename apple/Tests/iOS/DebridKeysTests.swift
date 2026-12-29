@testable import Harbor
import XCTest

/// Two people on one phone, each with their own debrid key.
@MainActor
final class DebridKeysTests: XCTestCase {
    private let first = ProfileSpace(id: "default"), kim = ProfileSpace(id: "test-kim"), start = 1_800_000_000_000.0
    private var kept: [String: String] = [:]
    private var marks = UserDefaults.standard
    private var vault: DebridKeys.Vault {
        DebridKeys.Vault(get: { [unowned self] in self.kept[$0] }, set: { [unowned self] in self.kept[$1] = $0 }, isOutOfReach: { _ in false })
    }
    private let vaultName = DebridKeys.name(.realDebrid), shared = "key|debrid|realdebrid"

    override func setUp() async throws { marks = try XCTUnwrap(UserDefaults(suiteName: "test-debrid-split")) }
    override func tearDown() async throws { marks.removePersistentDomain(forName: "test-debrid-split") }

    /// What a profile's sealed sync remembers of the key it had last.
    private func book(_ key: String) -> String {
        let book = LinkBook()
        let line = LinkLine(key: shared, read: { [self.shared: .string(LinkSyncTable.stamp(LinkValue.string(key).data))] }, write: { _ in }, load: { _ in .string(key) })
        LinkSync.look(book, LinkTable([line]), now: start)
        return String(decoding: book.takeChanges()!, as: UTF8.self)
    }
    private func people(kid: Bool = false) -> [Profile] {
        [Profile(id: "default", name: "A"), Profile(id: "test-kim", name: "B", kid: kid ? KidSettings() : nil)]
    }

    /// One person's key must not turn up with the next one who watches, whose sealed file it would then go into.
    func testTheStoreHoldsOnlyTheKeysOfWhoeverWatches() throws {
        let d = UserDefaults.standard, before = d.string(forKey: ProfileSpace.activeKey), probe = "test.debrid.probe"
        Keychain.set("x", for: probe)
        try XCTSkipIf(Keychain.get(probe) == nil, "This build has no Keychain")
        Keychain.set(nil, for: probe)
        let mine = DebridStore.shared.sharedKey(.premiumize)
        defer {
            DebridKeys.forget(kim)
            d.set(before, forKey: ProfileSpace.activeKey)
            DebridStore.useActiveProfile()
            if let mine { DebridStore.shared.adopt(.premiumize, key: mine) } else { DebridStore.shared.unlink(.premiumize) }
            Storage.remove("Profiles/test-kim")
        }
        DebridStore.shared.adopt(.premiumize, key: "first-persons-key")
        d.set("test-kim", forKey: ProfileSpace.activeKey)
        DebridStore.useActiveProfile()
        XCTAssertNil(DebridStore.shared.sharedKey(.premiumize))
        DebridStore.shared.adopt(.premiumize, key: "kims-key")
        d.set("default", forKey: ProfileSpace.activeKey)
        DebridStore.useActiveProfile()
        XCTAssertEqual(DebridStore.shared.sharedKey(.premiumize), "first-persons-key")
    }

    /// Episodes one person left to be downloaded go on with that person's key while another one watches.
    func testWhatSomebodyLeftToBeDoneUsesTheirKey() throws {
        let probe = "test.debrid.probe"
        Keychain.set("x", for: probe)
        try XCTSkipIf(Keychain.get(probe) == nil, "This build has no Keychain")
        Keychain.set(nil, for: probe)
        let people = ProfileStore.shared, id = people.addArrived(Profile(id: "", name: "B")).id, other = ProfileSpace(id: id)
        defer { people.delete(id) }
        Keychain.set("kims-key", for: other.vault(DebridKeys.name(.premiumize)))
        XCTAssertEqual(DebridStore.of(id).sharedKey(.premiumize), "kims-key")
        XCTAssertTrue(DebridStore.of(id).hasLinked)
        XCTAssertTrue(DebridStore.of(people.activeID) === DebridStore.shared)
        XCTAssertTrue(DebridStore.of(nil) === DebridStore.shared, "planned by an older Pier")
        XCTAssertTrue(DebridStore.of("somebody-deleted") === DebridStore.shared)
    }

    func testEveryoneGoesOnWithTheKeyThePhoneHad() {
        kept = [vaultName: "phone-key", first.vault("link.vaultBook"): book("phone-key")]
        DebridKeys.splitOnce(people(), active: "default", marks: marks, vault: vault) { _ in true }
        XCTAssertEqual(kept[vaultName], "phone-key")
        XCTAssertEqual(kept[kim.vault(vaultName)], "phone-key")
        // Once only: what is unlinked later stays unlinked.
        kept[kim.vault(vaultName)] = nil
        DebridKeys.splitOnce(people(), active: "default", marks: marks, vault: vault) { _ in true }
        XCTAssertNil(kept[kim.vault(vaultName)])
    }

    func testAKeyThatWasWrittenOverComesBackFromItsOwnFile() throws {
        kept = [vaultName: "kims-key", first.vault("link.vaultBook"): book("first-persons-key"), kim.vault("link.vaultBook"): book("kims-key")]
        DebridKeys.splitOnce(people(), active: "test-kim", marks: marks, vault: vault) { _ in true }
        XCTAssertEqual(kept[kim.vault(vaultName)], "kims-key")
        XCTAssertNil(kept[vaultName])

        // The next sync gives it back, and says nothing of a change or a removal.
        let held = LinkBook(data: Data(try XCTUnwrap(kept[first.vault("link.vaultBook")]).utf8), now: start)
        var got: LinkValue?
        let table = LinkTable([LinkLine(key: shared, read: { [:] }, write: { got = $0[self.shared] }, load: { _ in got })])
        LinkSync.look(held, table, now: start + 1000)
        XCTAssertNil(held.items[shared])
        LinkSync.merge(held, table, [shared: LinkItem(at: 1, v: .string("first-persons-key"))], now: start + 1000)
        XCTAssertEqual(got, .string("first-persons-key"))
    }

    /// Without a file or a screen to get the other one from, the key that is here is better than none.
    func testNobodyIsLeftWithoutAKey() {
        kept = [vaultName: "kims-key", first.vault("link.vaultBook"): book("first-persons-key")]
        DebridKeys.splitOnce(people(), active: "test-kim", marks: marks, vault: vault) { _ in false }
        XCTAssertEqual(kept[vaultName], "kims-key")
    }

    func testAKidPlaysWithTheFirstProfilesKeys() {
        kept = [vaultName: "phone-key"]
        DebridKeys.splitOnce(people(kid: true), active: "default", marks: marks, vault: vault) { _ in true }
        XCTAssertNil(kept[kim.vault(vaultName)])
        XCTAssertEqual(DebridKeys.space(of: kim, isKid: true), first)
        XCTAssertEqual(DebridKeys.space(of: kim, isKid: false), kim)
        // Only another grown-up has one: then that.
        let sam = ProfileSpace(id: "test-sam"), everyone = people(kid: true) + [Profile(id: "test-sam", name: "C")]
        kept[sam.vault(vaultName)] = "sams-key"
        XCTAssertEqual(DebridKeys.space(of: kim, isKid: true, among: everyone, vault: vault), first)
        kept[vaultName] = nil
        XCTAssertEqual(DebridKeys.space(of: kim, isKid: true, among: everyone, vault: vault), sam)
        kept = [:]
        XCTAssertEqual(DebridKeys.space(of: kim, isKid: true, among: everyone, vault: vault), first)
    }

    func testANewProfileStartsWithTheKeysOfWhoeverWatches() {
        kept = [vaultName: "phone-key"]
        DebridKeys.copy(from: first, to: kim, vault: vault)
        XCTAssertEqual(kept[kim.vault(vaultName)], "phone-key")
        DebridKeys.forget(kim, vault: vault)
        XCTAssertEqual(kept, [vaultName: "phone-key"])
    }
}
