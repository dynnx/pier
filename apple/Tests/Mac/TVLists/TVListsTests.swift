import XCTest

/// Long lists on an Apple TV: every title of every profile stays in the settings, also after tvOS emptied the cache (BUG 201, 727).
@MainActor
final class TVListsTests: XCTestCase {
    private var store: CustomListsStore { .shared }
    private let people = ["one", "two", "three", "four"], defaults = UserDefaults.standard
    private var domain: [String: Any] { defaults.persistentDomain(forName: ProcessInfo.processInfo.processName) ?? [:] }
    private var size: Int { domain.reduce(0) { $1.key.hasPrefix("customLists.") ? $0 + (($1.value as? Data)?.count ?? 0) : $0 } }

    override func setUp() async throws {
        for key in domain.keys { defaults.removeObject(forKey: key) }
        people.forEach(emptyCache)
        open("one")
        emptyCache("one")
        AppSettings.shared.lost = []
    }
    private func open(_ person: String) { AppSettings.shared.activeProfileID = person; store.reload() }
    private func key(_ person: String) -> String { "customLists.\(person)-custom-lists.json" }
    private func emptyCache(_ person: String) { DiskCache.data.remove("\(person)-custom-lists.json") }

    /// Digits that hardly pack, like the ids and picture names of real titles.
    private func title(_ n: Int) -> MediaItem {
        let odd = (UInt64(n + 1) &* 0x9E37_79B9_7F4A_7C15), text = String(odd, radix: 36)
        return MediaItem(id: "tt\(1_000_000 + n * 7919 % 29_000_003)", type: n % 3 == 0 ? .series : .movie, title: "Title \(text.prefix(5)) of \(n)",
                         poster: URL(string: "https://image.tmdb.org/t/p/w500/\(text)\(String(odd.byteSwapped, radix: 36)).jpg"),
                         overview: String(repeating: "What happens in \(text). ", count: 8), year: 1950 + n % 75, certification: n % 2 == 0 ? "PG-13" : "R")
    }
    private func list(_ id: String, _ numbers: Range<Int>) -> CustomList { CustomList(id: id, name: "Made-up \(id)", items: numbers.map(title), createdAt: .distantPast, updatedAt: .distantPast) }
    private func ids(_ id: String) -> [String] { store.list(id)?.items.map(\.id) ?? [] }

    // MARK: Room

    func testFourPeopleWithTwoThousandTitlesKeepThemAll() {
        for (n, person) in people.enumerated() {
            open(person)
            store.adopt("long-\(person)", list("long-\(person)", n * 2000..<(n + 1) * 2000))
            XCTAssertLessThan(size, CustomListsStore.largest)
        }
        print("four people with 2000 titles each: \(size) bytes")
        people.forEach(emptyCache)
        for (n, person) in people.enumerated() {
            open(person)
            XCTAssertEqual(ids("long-\(person)"), (n * 2000..<(n + 1) * 2000).map { title($0).id }, person)
            XCTAssertEqual(store.list("long-\(person)")?.items.first?.certification, title(n * 2000).certification, "who may see it")
            XCTAssertEqual(store.list("long-\(person)")?.items.first?.imdbID, title(n * 2000).imdbID)
            XCTAssertFalse(store.partial.contains("long-\(person)"))
        }
    }

    func testTheCacheIsEmptiedAfterEveryStep() {
        var numbers = [String: Int]()
        for round in 1...5 {
            for (n, person) in people.enumerated() {
                open(person)
                let count = round * 400
                store.adopt("long", list("long", n * 5000..<n * 5000 + count))
                numbers[person] = count
                people.forEach(emptyCache)
                for (m, other) in people.enumerated() { open(other); XCTAssertEqual(ids("long"), (m * 5000..<m * 5000 + (numbers[other] ?? 0)).map { title($0).id }, "\(round) \(person) \(other)") }
            }
        }
        XCTAssertLessThan(size, CustomListsStore.largest)
    }

    func testWithTheCacheNothingLooksDifferent() {
        for person in people { open(person); store.adopt("long", list("long", 0..<2000)) }
        for person in people { open(person); XCTAssertEqual(store.list("long")?.items, list("long", 0..<2000).items, person) }
    }

    /// A short list goes to other devices with its names and pictures: they stay, or it would look changed.
    func testShortListsKeepTheirNames() throws {
        open("two")
        store.adopt("short", list("short", 0..<200))
        let line = LinkSyncTable.list, before = try XCTUnwrap(line.read()?["list|short"])
        open("one")
        fill()
        people.forEach(emptyCache)
        XCTAssertTrue(store.list("many-0")!.items.isEmpty == false)
        store.reload()
        XCTAssertEqual(store.list("many-0")?.items.first?.title, "", "this one went without")
        open("two")
        XCTAssertEqual(line.read()?["list|short"], before)
    }

    /// Lists of 2,000 titles until there is no room for more.
    @discardableResult private func fill() -> Int {
        var n = 0
        while n < 60 {
            store.adopt("many-\(n)", list("many-\(n)", n * 2000..<(n + 1) * 2000))
            if store.partial.contains("many-\(n)") { return n }
            n += 1
        }
        XCTFail("never full")
        return n
    }

    func testAFullAppleTVTakesNothingItCouldLose() {
        let last = fill()
        print("full after \(store.lists.reduce(0) { $0 + $1.items.count }) titles, \(size) bytes")
        XCTAssertLessThan(size, CustomListsStore.largest)
        // As much of the last list as fits.
        XCTAssertGreaterThan(ids("many-\(last)").count, 0)
        XCTAssertEqual(ids("many-\(last)"), Array((last * 2000..<(last + 1) * 2000).map { title($0).id }.prefix(ids("many-\(last)").count)))
        // Up to the very last one.
        var n = 900_000
        while !store.isFull, n < 902_000 { store.add(title(n), to: "many-0"); n += 1 }
        XCTAssertTrue(store.isFull)
        // The time of a change packs into a few bytes more or less (measured: 500,003 to 500,006 for the same lists), so one that was
        // refused right at the limit may fit when it is picked again. Past that it never does: `testPastTheLimitNoSecondTryHelps`.
        var refused = title(n - 1), before = store.lists
        XCTAssertFalse(store.contains(refused, in: "many-0"))
        for _ in 0..<20 where store.toggle(refused, in: "many-0") {
            XCTAssertTrue(store.contains(refused, in: "many-0"))
            XCTAssertFalse(store.isFull, "nothing says full once it is on the list")
            (refused, before) = (title(n), store.lists)
            n += 1
        }
        XCTAssertTrue(store.isFull)
        XCTAssertFalse(store.contains(refused, in: "many-0"))
        store.create(name: "New", adding: refused)
        XCTAssertEqual(store.lists, before)
        XCTAssertTrue(store.lists(containing: refused).isEmpty)
        people.forEach(emptyCache)
        store.reload()
        XCTAssertEqual(store.lists.map { $0.items.map(\.id) }, before.map { $0.items.map(\.id) })
        // Taking something off always works, and then there is room.
        for item in before[0].items.prefix(40) { store.remove(item, from: before[0].id) }
        XCTAssertFalse(store.isFull)
        XCTAssertTrue(store.toggle(refused, in: "many-0"))
        XCTAssertFalse(store.isFull)
    }

    /// Somebody else's lists, which this one can't make smaller: clearly past the limit, by more than the time of a change makes.
    func testPastTheLimitNoSecondTryHelps() {
        fill()
        var n = 900_000
        while !store.isFull, n < 902_000 { store.add(title(n), to: "many-0"); n += 1 }
        XCTAssertTrue(store.isFull)
        defaults.set(Data((0..<200).map { _ in UInt8.random(in: 0...255) }), forKey: "customLists.unread")
        let before = store.lists, refused = title(n)
        for press in 0..<60 {
            XCTAssertFalse(store.toggle(refused, in: "many-0"), "\(press)")
            XCTAssertTrue(store.isFull, "\(press)")
            XCTAssertTrue(store.lists == before, "\(press)")
        }
        people.forEach(emptyCache)
        store.reload()
        XCTAssertEqual(store.lists.map { $0.items.map(\.id) }, before.map { $0.items.map(\.id) })
    }

    /// The same lists always take the same room. In some starts of the app they didn't, by up to 1,000 bytes (BUG 908).
    func testTheSameListsAlwaysTakeTheSameRoom() {
        fill()
        let lists = store.lists
        XCTAssertEqual(Set((0..<40).map { _ in ListShelf.encode(lists)?.packed }).count, 1)
        XCTAssertEqual(Set((0..<40).map { _ in ListShelf.packed(lists, [:]) }).count, 1)
        XCTAssertEqual(ListShelf.encode(lists).flatMap(CustomListsStore.read)?.map { $0.items.map(\.id) }, lists.map { $0.items.map(\.id) })
        // What earlier versions wrote is read as before.
        XCTAssertEqual((try? JSONEncoder().encode(lists)).flatMap(CustomListsStore.read)?.map { $0.items.map(\.id) }, lists.map { $0.items.map(\.id) })
    }

    /// The last one that just fits is as safe as the first: in the settings, with the others, after a new start and after another change.
    func testTheLastTitleThatFitsIsKept() {
        let hub = Hub()
        var book = LinkBook()
        fill()
        var n = 900_000, last = title(0), presses = 0
        while presses < 30, n < 902_000 {
            if store.toggle(title(n), in: "many-0") { last = title(n); XCTAssertFalse(store.isFull) } else { presses += 1 }
            n += 1
        }
        // One that was refused at first, if there is one among these.
        for m in n - 30..<n where !store.contains(title(m), in: "many-0") { for _ in 0..<4 where store.toggle(title(m), in: "many-0") { last = title(m); break } }
        print("within \(CustomListsStore.largest - size) bytes of the limit")
        XCTAssertLessThan(CustomListsStore.largest - size, 100)
        XCTAssertLessThanOrEqual(size, CustomListsStore.largest, "never past the limit")
        let wanted = ids("many-0")
        XCTAssertTrue(wanted.contains(last.id))
        func sent() -> Set<String> { Set((hub.parts["list|many-0"] ?? [:]).values.flatMap { $0.v["items"]?.array ?? [] }.compactMap { $0["id"]?.string }) }
        func startAgain() {
            if let data = book.takeChanges(brief: true) { book = LinkBook(data: data, now: now) }
            people.forEach(emptyCache)
            store.reload()
        }
        startAgain()
        XCTAssertEqual(ids("many-0"), wanted, "in the settings")
        round(book, hub)
        round(book, hub)
        XCTAssertEqual(sent(), Set(wanted), "with the others")
        startAgain()
        round(book, hub)
        XCTAssertEqual(ids("many-0"), wanted)
        XCTAssertEqual(sent(), Set(wanted))
        store.rename("many-1", to: "Another name for this one")
        store.remove(title(2000), from: "many-1")
        round(book, hub)
        startAgain()
        round(book, hub)
        XCTAssertEqual(ids("many-0"), wanted, "after another change")
        XCTAssertEqual(sent(), Set(wanted))
        XCTAssertFalse(ids("many-1").contains(title(2000).id))
        XCTAssertEqual(ids("many-1").count, 1999)
    }

    func testOtherSettingsLeaveLessRoom() {
        store.adopt("long", list("long", 0..<2000))
        defaults.set(Data((0..<860_000).map { _ in UInt8.random(in: 0...255) }), forKey: "harbor.other")
        store.remove(title(0), from: "long")
        XCTAssertEqual(ids("long").count, 1999)
        XCTAssertFalse(store.toggle(title(5000), in: "long") && size > 40_000)
        emptyCache("one")
        store.reload()
        XCTAssertGreaterThanOrEqual(ids("long").count, 1999)
    }

    // MARK: From an earlier version

    func testListsThatWereOnlyInTheCache() throws {
        for person in ["one", "two"] {
            defaults.set(try JSONEncoder().encode([list("long", 0..<100)]), forKey: key(person))
            defaults.set(true, forKey: key(person) + CustomListsStore.tooLong)
            DiskCache.data.save("\(person)-custom-lists.json", [list("long", 0..<3000)])
        }
        store.settleOldCopies()
        people.forEach { if $0 != "one" { emptyCache($0) } }
        store.reload()
        people.forEach(emptyCache)
        for person in ["one", "two"] {
            open(person)
            XCTAssertEqual(ids("long").count, 3000, person)
            XCTAssertFalse(defaults.bool(forKey: key(person) + CustomListsStore.tooLong))
            XCTAssertFalse(store.takeMayLack("long", isSynced: false))
        }
        XCTAssertEqual(AppSettings.shared.lost, [])
    }

    func testSuchACacheIsGone() throws {
        for person in ["one", "two"] {
            defaults.set(try JSONEncoder().encode([list("long", 0..<100), list("other", 0..<5)]), forKey: key(person))
            defaults.set(true, forKey: key(person) + CustomListsStore.tooLong)
        }
        store.settleOldCopies()
        for person in ["one", "two"] {
            open(person)
            XCTAssertEqual(ids("long").count, 100)
            XCTAssertTrue(AppSettings.shared.lost.contains(key(person)), "nobody took anything off")
            XCTAssertTrue(store.takeMayLack("long", isSynced: false))
            XCTAssertFalse(store.takeMayLack("long", isSynced: false), "said once")
            store.reload()
            XCTAssertFalse(store.takeMayLack("long", isSynced: false), "never again")
            if person == "one" { XCTAssertTrue(store.takeMayLack("other", isSynced: false), "each list for itself") }
            store.create(name: "New")
            XCTAssertFalse(store.takeMayLack(store.lists[0].id, isSynced: false))
        }
        XCTAssertFalse(store.takeMayLack("other", isSynced: true), "the others bring them back")
        XCTAssertFalse(store.takeMayLack("other", isSynced: false))
    }

    // MARK: Names that were left out

    func testNamesAreLookedUp() async {
        fill()
        people.forEach(emptyCache)
        store.reload()
        XCTAssertEqual(store.list("many-0")?.items.first?.title, "")
        IntegrationHydrator.names = Dictionary(uniqueKeysWithValues: (0..<1990).map { (title($0).id, "Found \($0)") })
        await store.lookUp("many-0")
        XCTAssertEqual(store.list("many-0")?.items.count, 2000, "one that isn't found stays")
        XCTAssertEqual(store.list("many-0")?.items[7].title, "Found 7")
        XCTAssertEqual(store.list("many-0")?.items[1995].title, "")
        store.reload()
        XCTAssertEqual(store.list("many-0")?.items[7].title, "Found 7", "from the cache")
    }

    func testTheBackupHasTheNames() {
        for person in people { open(person); store.adopt("long", list("long", 0..<2000)) }
        XCTAssertEqual(CustomListsStore.whole(key("one"))?.first?.items, list("long", 0..<2000).items)
        emptyCache("one")
        XCTAssertEqual(CustomListsStore.whole(key("one"))?.first?.items.count, 2000)
    }

    // MARK: With the other devices

    /// What the account has: the parts of long lists, and `list|`.
    private final class Hub { var parts: [String: [Int: LinkItem]] = [:], short: [String: LinkItem] = [:] }
    private var now = 1_800_000_000_000.0
    private func round(_ book: LinkBook, _ hub: Hub) {
        now += 60_000
        let table = LinkTable([LinkSyncTable.list])
        LinkSync.look(book, table, now: now)
        var parts: [String: LongList] = [:]
        for (key, rows) in hub.parts { var list = LongList(); for (n, row) in rows { XCTAssertTrue(list.read(row.row, n)) }; parts[key] = list }
        LinkSync.merge(book, table, hub.short, from: "cloud", parts: parts, judges: { _ in true }, now: now)
        for (key, rows) in LinkSync.parts(book, table, allowed: { _ in true }) { if let rows { hub.parts[key] = rows } }
        let picked = LinkSync.pick(book, table, theirs: hub.short.mapValues(\.at)) { _ in true }
        hub.short.merge(picked.items) { $1 }
        LinkSync.wrote(picked.items, to: "cloud", book, table)
        LinkSync.letGo(book)
    }

    func testTheSyncBringsBackNamesAndNeverSendsEmptyOnes() throws {
        let hub = Hub(), book = LinkBook()
        fill()
        // Only so much goes along at once.
        var sent = -1
        while hub.short.count != sent { sent = hub.short.count; round(book, hub); round(book, hub) }
        XCTAssertEqual(sent, store.lists.count)
        let short = hub.short, off = { hub.parts.values.flatMap(\.values).filter { $0.v["off"]?.object?.isEmpty == false }.count }
        XCTAssertEqual(off(), 0)
        people.forEach(emptyCache)
        store.reload()
        XCTAssertEqual(store.list("many-0")?.items.first?.title, "")
        round(book, hub)
        round(book, hub)
        XCTAssertEqual(store.list("many-0")?.items.first?.title, title(0).title, "from the parts")
        XCTAssertEqual(hub.short.mapValues(\.at), short.mapValues(\.at), "nobody did anything")
        for (key, rows) in hub.parts { for row in rows.values { for item in row.v["items"]?.array ?? [] where item["name"]?.string?.isEmpty != false { XCTFail("\(key) lost a name"); return } } }
        XCTAssertEqual(off(), 0)
    }

    func testWhatDoesNotFitStaysWithTheOthers() throws {
        let hub = Hub(), phone = LinkBook()
        // A phone with room for it all.
        var theirs = list("theirs", 500_000..<504_000)
        let line = LinkLine(key: "list|", read: { ["list|theirs": .object(["name": .string("Theirs"), "items": .array(theirs.items.prefix(300).map(LinkSyncTable.row)), "more": .bool(true)])] }, write: { _ in },
                            whole: { _ in LinkWhole(name: "Theirs", ids: theirs.items.map(\.id)) { Dictionary(theirs.items.map { ($0.id, LinkSyncTable.row($0)) }) { a, _ in a } } },
                            place: { _, new in theirs.items = new.items(theirs.items, id: \.id) { _, _ in nil } }).joined()
        func phoneRound() {
            now += 60_000
            let table = LinkTable([line])
            LinkSync.look(phone, table, now: now)
            var parts: [String: LongList] = [:]
            for (key, rows) in hub.parts where key == "list|theirs" { var list = LongList(); for (n, row) in rows { _ = list.read(row.row, n) }; parts[key] = list }
            LinkSync.merge(phone, table, hub.short.filter { $0.key == "list|theirs" }, from: "cloud", parts: parts, judges: { _ in true }, now: now)
            for (key, rows) in LinkSync.parts(phone, table, allowed: { _ in true }) { if let rows { hub.parts[key] = rows } }
            let picked = LinkSync.pick(phone, table, theirs: hub.short.mapValues(\.at)) { _ in true }
            hub.short.merge(picked.items) { $1 }
            LinkSync.wrote(picked.items, to: "cloud", phone, table)
        }
        phoneRound()
        phoneRound()
        XCTAssertNotNil(hub.parts["list|theirs"])
        var book = LinkBook()
        fill()
        round(book, hub)
        XCTAssertTrue(store.partial.contains("theirs"))
        XCTAssertLessThan(ids("theirs").count, 4000)
        for _ in 0..<2 {
            round(book, hub)
            phoneRound()
            XCTAssertEqual(theirs.items.count, 4000, "unknown here, never taken off")
            // Closed and opened again.
            if let data = book.takeChanges(brief: true) { book = LinkBook(data: data, now: now) }
            store.reload()
        }
        // Room again: the rest comes in without a new start (999, 1192).
        round(book, hub)
        for n in 0..<4 { store.delete("many-\(n)") }
        round(book, hub)
        XCTAssertEqual(ids("theirs").count, 4000)
        XCTAssertFalse(store.partial.contains("theirs"))
        phoneRound()
        XCTAssertEqual(theirs.items.count, 4000)
    }

    /// The book lies in the settings too.
    func testTheBookOfFourPeopleHasRoom() throws {
        var all = 0
        for (n, person) in people.enumerated() {
            open(person)
            store.adopt("long", list("long", n * 2000..<(n + 1) * 2000))
            let book = LinkBook(), hub = Hub()
            round(book, hub)
            for i in 0..<30 { store.remove(title(n * 2000 + i * 3), from: "long"); store.add(title(800_000 + i), to: "long"); round(book, hub) }
            let data = try XCTUnwrap(book.takeChanges(brief: true)).packed
            defaults.set(data, forKey: "harbor.p.\(person).link.book")
            all += data.count
        }
        print("books of four people: \(all) bytes, lists \(size)")
        XCTAssertLessThan(all + size, CustomListsStore.most)
        for (n, person) in people.enumerated() { open(person); XCTAssertEqual(ids("long").count, 2000, "\(n)") }
    }
}
