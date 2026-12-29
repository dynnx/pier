import XCTest
@testable import Harbor

/// One Subling sign-in and one set of words for each profile, on a made-up Keychain and in a folder of its own.
@MainActor
final class SublingProfileTests: XCTestCase {
    private let first = ProfileSpace(id: "default"), kim = ProfileSpace(id: "test-kim"), kid = ProfileSpace(id: "test-kid")
    private let samsSignIn = #"{"token":"sams-token","login":"sam","gistId":"g1","auto":true}"#
    private var kept: [String: String] = [:]
    private var folder = URL(fileURLWithPath: "/")
    private var marks = UserDefaults.standard

    private var secrets: SublingSecrets {
        SublingSecrets(read: { [unowned self] in self.kept[$0].map(SublingSignIn.Kept.value) ?? .none },
                       write: { [unowned self] in self.kept[$0] = $1; return true })
    }

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        marks = try XCTUnwrap(UserDefaults(suiteName: "test-subling-split"))
        // What a phone had before: one sign-in, and nobody knows whose.
        kept = ["sync.ios": samsSignIn]
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        marks.removePersistentDomain(forName: "test-subling-split")
        for person in [kim, kid] {
            UserDefaults.standard.removePersistentDomain(forName: person.suite)
            Storage.remove("Profiles/\(person.id)")
        }
    }

    private func store(_ person: ProfileSpace, _ file: String) -> StorageStore {
        StorageStore(space: person, fileURL: folder.appendingPathComponent(file), secrets: secrets)
    }
    private func link(_ token: String) -> LinkValue { .object(["token": .string(token), "login": .string("x")]) }

    func testASignInWithoutAKnownOwnerStaysWithTheFirstProfile() {
        XCTAssertEqual(SublingSignIn.shared(first, secrets: secrets)?["token"]?.string, "sams-token")
        XCTAssertNil(SublingSignIn.shared(kim, secrets: secrets))
        XCTAssertEqual(store(first, "a.json").text("local", "syncConfig"), samsSignIn)
        XCTAssertNil(store(kim, "b.json").text("local", "syncConfig"))
    }

    func testEachProfileKeepsAndSendsItsOwn() {
        SublingSignIn.adopt(link("kims-token"), for: kim, secrets: secrets)
        XCTAssertEqual(SublingSignIn.shared(kim, secrets: secrets)?["token"]?.string, "kims-token")
        XCTAssertEqual(SublingSignIn.shared(first, secrets: secrets)?["token"]?.string, "sams-token")
        // One that is there already is not replaced.
        SublingSignIn.adopt(link("other"), for: kim, secrets: secrets)
        XCTAssertEqual(SublingSignIn.shared(kim, secrets: secrets)?["token"]?.string, "kims-token")
    }

    /// Somebody signed in to Subling on an Apple TV, as Kim. A phone that opens Kim's profile without a sign-in there must
    /// leave it in the synced file, so that Kim's next screen still gets it.
    func testAPhoneLeavesTheSecondProfilesSignInForItsOtherScreens() async throws {
        final class Box { var kept: [String: String] = [:] }
        func screen(_ box: Box) -> (LinkBook, LinkTable) {
            let secrets = SublingSecrets(read: { box.kept[$0].map(SublingSignIn.Kept.value) ?? .none }, write: { box.kept[$0] = $1; return true })
            return (LinkBook(), LinkTable([LinkSyncTable.sublingLine(kim, secrets: secrets)]))
        }
        let first = Box(), name = SublingSignIn.account(kim)
        first.kept[name] = #"{"token":"kims-token","login":"kim"}"#
        kept[name] = #"{"off":true}"#
        let old = screen(first)
        let phone = (LinkBook(), LinkTable([LinkSyncTable.sublingLine(kim, secrets: secrets)]))
        for round in 0..<3 {
            let now = 1_800_000_000_000.0 + Double(round) * 60_000
            try await LinkSync.exchange(phone.0, phone.1, secret: true, now: { now }) {
                LinkSync.answer(.init(book: old.0, table: old.1, secret: true, first: round == 0), $0, now: now).body
            }
        }
        XCTAssertEqual(try XCTUnwrap(first.kept[name]), #"{"token":"kims-token","login":"kim"}"#)
        XCTAssertNotNil(old.0.items["key|subling"])
        XCTAssertNotEqual(old.0.items["key|subling"]?.v, .null)
        XCTAssertNotEqual(phone.0.items["key|subling"]?.v, .null)
        XCTAssertEqual(kept[name], #"{"off":true}"#)
        XCTAssertEqual(kept["sync.ios"], samsSignIn)
    }

    /// Sam signs out of Pier and Ann signs in on the same phone: her account doesn't get Sam's Subling sign-in.
    func testASignInIsNotGivenToTheNextPersonsAccount() {
        func owners(_ pier: String?) -> SublingOwners { SublingOwners(defaults: marks, pier: { pier }) }
        func given(_ pier: String?) -> String? { SublingSignIn.shared(first, secrets: secrets, owners: owners(pier))?["token"]?.string }
        XCTAssertEqual(given("SamPier"), "sams-token")
        XCTAssertNil(given("ann"))
        XCTAssertEqual(given("sampier"), "sams-token")
        XCTAssertEqual(given(nil), "sams-token", "to a linked screen, as before")
        // Subling itself is signed in with the account Pier uses now.
        XCTAssertEqual(given("Sam"), "sams-token")
        XCTAssertNil(given("ann"))
        // Nor is it taken when an account from before this still offers it.
        SublingSignIn.adopt(link("sams-token"), for: kim, secrets: secrets, owners: owners("ann"))
        XCTAssertNil(kept[SublingSignIn.account(kim)])
        SublingSignIn.adopt(link("anns-token"), for: kim, secrets: secrets, owners: owners("ann"))
        XCTAssertNotNil(kept[SublingSignIn.account(kim)])
        XCTAssertFalse("\(marks.dictionaryRepresentation()[SublingOwners.key] ?? "")".contains("sams-token"))
    }

    func testTurnedOffStaysOffForThatProfileOnly() {
        kept[SublingSignIn.account(kim)] = #"{"off":true}"#
        SublingSignIn.adopt(link("kims-token"), for: kim, secrets: secrets)
        XCTAssertNil(SublingSignIn.shared(kim, secrets: secrets))
        XCTAssertNotNil(SublingSignIn.shared(first, secrets: secrets))
    }

    /// A kid's Subling must not run with the grown-up's sign-in: its words would go to the grown-up's GitHub.
    func testAKidStartsSignedOutAndSignsNobodyOut() {
        let words = store(kid, "kid.json")
        XCTAssertNil(words.text("local", "syncConfig"))
        _ = words.set("local", items: ["w:es": #"{"gato":1}"#])
        words.save()
        XCTAssertEqual(kept, ["sync.ios": samsSignIn])
    }

    /// A sync that ends after the switch writes to the person it began with.
    func testASaveAfterASwitchGoesToItsOwnPerson() {
        let sams = store(first, "a.json"), kims = store(kim, "b.json")
        _ = kims.set("local", items: ["syncConfig": #"{"token":"kims-token","login":"kim"}"#, "w:fr": #"{"chat":1}"#])
        _ = sams.set("local", items: ["syncConfig": #"{"token":"new","login":"sam"}"#])
        kims.save()
        sams.save()
        XCTAssertEqual(SublingSignIn.shared(first, secrets: secrets)?["token"]?.string, "new")
        XCTAssertEqual(SublingSignIn.shared(kim, secrets: secrets)?["token"]?.string, "kims-token")
        XCTAssertNil(store(first, "a.json").text("local", "w:fr"))
    }

    /// Back again quickly: the store that was let go doesn't write its old words over the new one's.
    func testAStoreThatWasLetGoWritesNothing() {
        let old = store(kim, "b.json")
        _ = old.set("local", items: ["w:fr": #"{"chat":1}"#])
        old.close()
        let new = store(kim, "b.json")
        XCTAssertEqual(new.text("local", "w:fr"), #"{"chat":1}"#)
        _ = new.set("local", items: ["w:fr": #"{"chat":2}"#])
        new.save()
        _ = old.set("local", items: ["syncConfig": #"{"token":"late"}"#])
        old.save()
        XCTAssertEqual(store(kim, "b.json").text("local", "w:fr"), #"{"chat":2}"#)
        XCTAssertNil(kept[SublingSignIn.account(kim)])
    }

    // MARK: The words everybody shared

    private func shared() throws -> URL {
        let file = folder.appendingPathComponent("shared.json")
        let saved = ["local": ["w:es": #"{"gato":2}"#, "wt:es": #"{"gato":5,"perro":9}"#, "syncState": "{}", "ankiQueue": "[1]",
                               "syncConfig": samsSignIn, "deck": #"{"c1":{"id":"c1"},"c2":{"id":"c2","deleted":true}}"#],
                     "sync": ["settings": #"{"targetLang":"es"}"#]]
        try JSONEncoder().encode(saved).write(to: file)
        return file
    }

    func testNobodyLosesWordsWhenTheFileIsSplit() throws {
        let file = try shared(), before = try Data(contentsOf: file)
        XCTAssertTrue(SublingFiles.splitOnce(profiles: [first, kim, kid], marks: marks, shared: file))
        XCTAssertEqual(try Data(contentsOf: file), before)
        for person in [kim, kid] {
            let words = StorageStore(space: person, fileURL: SublingFiles.url(for: person), secrets: secrets)
            XCTAssertEqual(words.text("local", "w:es"), #"{"gato":2}"#)
            XCTAssertEqual(words.text("sync", "settings"), #"{"targetLang":"es"}"#)
            // A removal would remove the word or card from this person's own GitHub too.
            XCTAssertEqual(words.text("local", "wt:es"), #"{"gato":5}"#)
            XCTAssertFalse(try XCTUnwrap(words.text("local", "deck")).contains("c2"))
            for key in ["syncConfig", "syncState", "ankiQueue"] { XCTAssertNil(words.text("local", key), key) }
        }
    }

    func testTheSplitHappensOnceAndReplacesNothing() throws {
        let file = try shared()
        SublingFiles.splitOnce(profiles: [first, kim], marks: marks, shared: file)
        let words = StorageStore(space: kim, fileURL: SublingFiles.url(for: kim), secrets: secrets)
        _ = words.set("local", items: ["w:es": #"{"sol":1}"#])
        words.save()
        marks.removePersistentDomain(forName: "test-subling-split")
        SublingFiles.splitOnce(profiles: [first, kim], marks: marks, shared: file)
        XCTAssertEqual(StorageStore(space: kim, fileURL: SublingFiles.url(for: kim), secrets: secrets).text("local", "w:es"), #"{"sol":1}"#)
    }

    /// A profile from another device never used the shared words: no copy, and its own sign-in is taken.
    func testAProfileThatArrivesGetsNoSharedWords() throws {
        let file = try shared()
        XCTAssertTrue(SublingFiles.splitBefore(kid, profiles: [first, kim], marks: marks, shared: file))
        SublingFiles.splitOnce(profiles: [first, kim, kid], marks: marks, shared: file)
        XCTAssertTrue(SublingFiles.hasSharedWords(kim))
        XCTAssertFalse(SublingFiles.hasSharedWords(kid))
        SublingSignIn.adopt(link("kids-token"), for: kid, secrets: secrets)
        XCTAssertEqual(SublingSignIn.shared(kid, secrets: secrets)?["token"]?.string, "kids-token")
        // It came while the file couldn't be read, as before the first unlock. A folder can't be read either.
        marks.removePersistentDomain(forName: "test-subling-split")
        Storage.remove("Profiles/\(kid.id)")
        XCTAssertFalse(SublingFiles.splitBefore(kid, profiles: [first, kim], marks: marks, shared: folder))
        XCTAssertTrue(SublingFiles.splitOnce(profiles: [first, kim, kid], marks: marks, shared: file))
        XCTAssertFalse(FileManager.default.fileExists(atPath: SublingFiles.url(for: kid).path))
    }
    /// The same through the list of profiles, as the account on GitHub adds one.
    func testTheListOfProfilesSplitsTheWordsFirst() throws {
        let file = SublingFiles.url(for: first), key = "harbor.subling.split", had = try? Data(contentsOf: file), done = UserDefaults.standard.bool(forKey: key)
        try Data(contentsOf: shared()).write(to: file)
        UserDefaults.standard.removeObject(forKey: key)
        let new = ProfileStore.shared.addArrived(Profile(id: "", name: "Test Kim"))
        defer {
            ProfileStore.shared.delete(new.id)
            if let had { try? had.write(to: file) } else { try? FileManager.default.removeItem(at: file) }
            UserDefaults.standard.set(done, forKey: key)
        }
        XCTAssertTrue(SublingFiles.splitOnce())
        XCTAssertFalse(SublingFiles.hasSharedWords(ProfileSpace(id: new.id)))
    }

    /// Another device's sign-in must not put the shared words on this person's GitHub without anyone asking.
    func testAProfileWithSharedWordsIsNotSignedInByItself() throws {
        SublingFiles.splitOnce(profiles: [first, kim], marks: marks, shared: try shared())
        SublingSignIn.adopt(link("kims-token"), for: kim, secrets: secrets)
        XCTAssertNil(SublingSignIn.shared(kim, secrets: secrets))
    }

    func testASharedFileWithoutWordsHoldsNobodyBack() throws {
        let file = folder.appendingPathComponent("shared.json")
        try JSONEncoder().encode(["local": ["w:es": "{}"], "sync": ["settings": "{}"]]).write(to: file)
        SublingFiles.splitOnce(profiles: [first, kim], marks: marks, shared: file)
        SublingSignIn.adopt(link("kims-token"), for: kim, secrets: secrets)
        XCTAssertNotNil(SublingSignIn.shared(kim, secrets: secrets))
    }
}
