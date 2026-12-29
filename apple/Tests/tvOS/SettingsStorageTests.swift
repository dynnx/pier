import XCTest
@testable import Harbor

/// Where the Apple TV app keeps settings: `harbor.p.<profile>.<name>` (per person) or `harbor.g.<name>` (whole TV),
/// each holding JSON `{"v": value}`. These names are on people's TVs: changing one loses that setting.
final class SettingsStorageTests: XCTestCase {
    private struct Box<V: Decodable>: Decodable { let v: V }

    func testTorrentKeys() {
        XCTAssertEqual(SettingKey<Bool>.torrentEngine.name, "streams.torrentEngine")
        XCTAssertEqual(SettingKey<Bool>.torrentNoticeShown.name, "streams.torrentNoticeShown")
        XCTAssertEqual(SettingKey<Bool>.torrentYes.name, "streams.torrentGrownUpYes")
        XCTAssertEqual(SettingKey<Bool>.torrentYes.scope, .global)
        XCTAssertEqual(SettingKey<Int>.torrentCacheMB.name, "streams.torrentCacheMB")
        XCTAssertEqual(SettingKey<Int>.torrentCacheMB.scope, .global)
        XCTAssertEqual(SettingKey<Bool>.torrentEngine.scope, .profile)
        XCTAssertEqual(SettingKey<String>.themeID.name, "appearance.theme")
    }

    func testProfileSettingIsStoredPerPerson() throws {
        let s = AppSettings.shared
        let key = SettingKey<Bool>.torrentEngine
        let before = s[key]
        defer { s[key] = before }
        s[key] = !before
        let data = try XCTUnwrap(UserDefaults.standard.data(forKey: "harbor.p.\(s.activeProfileID).streams.torrentEngine"))
        XCTAssertEqual(try JSONDecoder().decode(Box<Bool>.self, from: data).v, !before)
    }

    func testGlobalSettingIsStoredForTheWholeTV() throws {
        let s = AppSettings.shared
        let key = SettingKey<Int>.torrentCacheMB
        let before = s[key]
        defer { s[key] = before }
        s[key] = 4096
        let data = try XCTUnwrap(UserDefaults.standard.data(forKey: "harbor.g.streams.torrentCacheMB"))
        XCTAssertEqual(try JSONDecoder().decode(Box<Int>.self, from: data).v, 4096)
    }

    /// The lines the other apps know these settings by (KEYS.md, tools/parity).
    @MainActor func testSharedLines() {
        let playlists = LinkPlaylistKeys(ready: {})
        let keys = Set(LinkSyncTable.lines(held: { _ in nil }, playlists: playlists).map(\.key) + LinkSyncTable.sealedLines(playlists).map(\.key))
        for key in ["pref|skipRecap", "pref|skipCredits", "pref|hideSpoilers", "pref|hideCinema", "sports.hideScores",
                    "set|web|cwLiveTv", "set|web|sportsScoreAlerts", "key|wyzie", "key|theintrodb"] {
            XCTAssertTrue(keys.contains(key), key)
        }
        XCTAssertEqual(SettingKey<Bool>.blurUnwatchedEpisodes.name, "appearance.blurUnwatchedEpisodes")
        XCTAssertEqual(SettingKey<Bool>.homeCwLiveTv.name, "home.cwLiveTv")
        XCTAssertEqual(SettingKey<Bool>.sportsScoreAlerts.name, "sports.scoreAlerts")
    }

    /// Own lists are Home rows once switched on, matched in any case (the iPhone's ids are upper case).
    @MainActor func testOwnListRows() {
        let s = AppSettings.shared
        let before = s[.homeExtraRows]
        defer { s[.homeExtraRows] = before }
        s[.homeExtraRows] = ["list-ABC", "list-elsewhere"]
        XCTAssertTrue(HomeRowID.isExtra("list-abc"))
        XCTAssertFalse(HomeLayout.isHidden("list-abc"))
        HomeLayout.setHidden("list-abc", true)
        XCTAssertEqual(s[.homeExtraRows], ["list-elsewhere"])
        XCTAssertTrue(HomeLayout.isHidden("list-abc"))
        HomeLayout.setHidden("list-abc", false)
        XCTAssertEqual(s[.homeExtraRows], ["list-elsewhere", "list-abc"])
    }

    func testProfilesList() throws {
        let data = try XCTUnwrap(UserDefaults.standard.data(forKey: "harbor.profiles"))
        let profiles = try JSONDecoder().decode([Profile].self, from: data)
        XCTAssertTrue(profiles.contains { $0.id == AppSettings.shared.activeProfileID })
    }

    // MARK: What can't be read (BUG 32)

    @MainActor private func table(_ keys: String...) -> LinkTable {
        LinkTable(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys(ready: {})).filter { keys.contains($0.key) })
    }
    private func forget(_ name: String) {
        UserDefaults.standard.removeObject(forKey: "harbor.aside." + name)
        var lost = UserDefaults.standard.dictionary(forKey: "harbor.unreadable") ?? [:]
        lost[name] = nil
        UserDefaults.standard.set(lost, forKey: "harbor.unreadable")
    }

    @MainActor func testAnUnreadableSettingIsNotTakenOffTheOtherDevices() {
        let s = AppSettings.shared, defaults = UserDefaults.standard
        let key = SettingKey<String>.mangaChapterLanguage, name = "harbor.p.\(s.activeProfileID).\(key.name)"
        let before = defaults.data(forKey: name)
        defer { defaults.set(before, forKey: name); s.cache = [:]; forget(name) }
        s[key] = "fr"
        let table = table("manga.pref|language"), book = LinkBook()
        XCTAssertEqual(table.lines.count, 1)
        LinkSync.look(book, table, now: 1000)
        let known = book.items
        XCTAssertEqual(known["manga.pref|language"]?.v.string, "fr")

        let garbage = Data("{\"v\":".utf8)
        defaults.set(garbage, forKey: name)
        s.cache = [:]
        LinkSync.look(book, table, now: 2000)
        XCTAssertEqual(book.items, known, "nobody changed it")
        XCTAssertEqual(s[key], "fr", "back from the sync")
        XCTAssertEqual(defaults.data(forKey: "harbor.aside." + name), garbage, "kept beside it")

        s[key] = "de"
        LinkSync.look(book, table, now: 3000)
        XCTAssertEqual(book.items["manga.pref|language"], LinkItem(at: 3000, v: .string("de")), "a real change still goes out")
    }

    @MainActor func testUnreadableListsAreNotTakenOffTheOtherDevices() {
        // Another test had somebody else open: the lists follow a moment later.
        CustomListsStore.shared.reload()
        let store = CustomListsStore.shared, defaults = UserDefaults.standard, name = store.defaultsKey
        let list = store.create(name: "Made-up list")
        let table = table("list|"), book = LinkBook(), key = "list|" + list.id.lowercased()
        defer { store.delete(list.id); forget(name); defaults.removeObject(forKey: name + ".tooLong") }
        LinkSync.look(book, table, now: 1000)
        let known = book.items
        XCTAssertEqual(known[key]?.v["name"]?.string, "Made-up list")

        func lose() {
            defaults.set(Data("[{".utf8), forKey: name)
            DiskCache.data.remove(AppSettings.shared.profileFile("custom-lists.json"))
            store.reload()
            XCTAssertNil(store.list(list.id))
        }
        lose()
        LinkSync.look(book, table, now: 2000)
        XCTAssertEqual(book.items, known)
        XCTAssertEqual(store.lists.first { $0.id.lowercased() == list.id.lowercased() }?.name, "Made-up list")

        // Too long for UserDefaults, and tvOS cleared the only whole copy.
        defaults.set(try? JSONEncoder().encode([CustomList]()), forKey: name)
        defaults.set(true, forKey: name + ".tooLong")
        DiskCache.data.remove(AppSettings.shared.profileFile("custom-lists.json"))
        Thread.sleep(forTimeInterval: 0.01)
        store.reload()
        LinkSync.look(book, table, now: 3000)
        XCTAssertEqual(book.items, known)
        XCTAssertNotNil(store.lists.first { $0.id.lowercased() == list.id.lowercased() })
    }

    /// A long list somebody else saved with an older version, unpacked, leaves room for this one: it is packed, and stays whole (d157).
    @MainActor func testAnotherProfilesOldLongListLeavesRoom() throws {
        let store = CustomListsStore.shared, defaults = UserDefaults.standard, other = "customLists.made-up-other-custom-lists.json"
        store.reload()
        var long = CustomList(id: UUID().uuidString.lowercased(), name: "Made-up long list")
        // As that version wrote it: the app's own coding, not packed.
        long.items = (0..<6000).map { MediaItem(id: "tt\(70_000_000 + $0)", type: .movie, title: "Made-up film \($0)") }
        let old = try JSONEncoder().encode([long])
        XCTAssertGreaterThan(old.count, CustomListsStore.largest)
        defaults.set(old, forKey: other)
        let list = store.create(name: "Made-up short list")
        defer { store.delete(list.id); defaults.removeObject(forKey: other); forget(store.defaultsKey) }
        XCTAssertFalse(defaults.bool(forKey: store.defaultsKey + CustomListsStore.tooLong))
        XCTAssertTrue(CustomListsStore.read(try XCTUnwrap(defaults.data(forKey: store.defaultsKey)))?.contains { $0.id == list.id } == true)
        let kept = try XCTUnwrap(defaults.data(forKey: other))
        XCTAssertLessThan(kept.count, old.count)
        XCTAssertEqual(CustomListsStore.read(kept)?.first?.items.map(\.id), long.items.map(\.id))
    }

    /// Only the first 500 titles of a list go out, so nobody else can have taken off the rest (BUG 33).
    @MainActor func testTheEndOfALongListStays() throws {
        let store = CustomListsStore.shared
        var list = CustomList(id: UUID().uuidString.lowercased(), name: "Made-up long list")
        list.items = (0..<600).map { MediaItem(id: "tt9\($0)", type: .movie, title: "") }
        store.adopt(list.id, list)
        defer { store.delete(list.id) }
        let line = try XCTUnwrap(table("list|").lines.first), key = "list|" + list.id
        let sent = try XCTUnwrap(line.read()?[key]?["items"]?.array)
        XCTAssertEqual(sent.count, 500)
        line.write([key: .object(["name": .string(list.name), "items": .array(Array(sent.dropFirst()))])])
        XCTAssertEqual(store.list(list.id)?.items.count, 599)
        XCTAssertEqual(store.list(list.id)?.items.last?.id, "tt9599")
    }

    /// tvOS closes an app with 1 MB of settings: four people with 2,000 titles each must stay well below it.
    func testLongListsArePacked() throws {
        func lists(_ person: Int) -> [CustomList] {
            (0..<4).map { n in
                var list = CustomList(id: "\(person)-\(n)", name: "Made-up list \(n)")
                list.items = (0..<500).map { i in
                    // Digits that hardly pack, like the ids and picture names of real titles.
                    let odd = String((UInt64(person * 2000 + n * 500 + i + 1) &* 0x9E37_79B9_7F4A_7C15), radix: 36)
                    var item = MediaItem(id: "tt" + odd, type: .movie, title: "Title " + odd)
                    item.poster = URL(string: "https://image.tmdb.org/t/p/w500/\(odd)\(odd.reversed().map(String.init).joined()).jpg")
                    item.overview = String(repeating: "What happens in \(odd). ", count: 12)
                    return item
                }
                return list
            }
        }
        var room = CustomListsStore.largest, all = 0
        for person in 0..<4 {
            let mine = lists(person), data = try XCTUnwrap(CustomListsStore.stored(mine, room: room))
            room -= data.count
            all += data.count
            let back = try XCTUnwrap(CustomListsStore.read(data))
            XCTAssertEqual(back.map(\.id), mine.map(\.id))
            XCTAssertEqual(back.map { $0.items.map(\.id) }, mine.map { $0.items.map(\.id) })
            XCTAssertEqual(back.first?.items.first?.poster, mine.first?.items.first?.poster)
        }
        XCTAssertLessThan(all, CustomListsStore.largest)
        print("four people with 2000 titles each: \(all) bytes")
        XCTAssertNil(CustomListsStore.stored(lists(0), room: 1000), "no room: the whole copy in the data cache counts")

        // Short lists as before, so a version from before this can still read them.
        let short = [CustomList(id: "a", name: "Short")]
        let plain = try XCTUnwrap(CustomListsStore.stored(short, room: room))
        XCTAssertEqual(try JSONDecoder().decode([CustomList].self, from: plain).map(\.name), ["Short"])
        XCTAssertNil(CustomListsStore.read(Data("[{".utf8)))
    }

    /// A long list must be in the backup too, though it is kept packed.
    @MainActor func testABackupHoldsPackedLists() throws {
        let store = CustomListsStore.shared
        store.reload()
        var list = CustomList(id: UUID().uuidString.lowercased(), name: "Made-up long list")
        list.items = (0..<900).map { MediaItem(id: "tt8\($0)", type: .movie, title: "Title \($0)", overview: String(repeating: "Words \($0). ", count: 20)) }
        store.adopt(list.id, list)
        defer { store.delete(list.id) }
        let kept = try XCTUnwrap(UserDefaults.standard.data(forKey: store.defaultsKey))
        XCTAssertNil(String(data: kept, encoding: .utf8), "packed")
        let text = try XCTUnwrap(HarborBackup.current(code: nil).values[store.defaultsKey])
        XCTAssertTrue(text.contains(list.id))
    }

    /// Long names and pictures make a list too large to travel before it has 500 titles. The iPhone then sends what fits and
    /// says there is more; an older one says nothing, and never sends a list that is too large.
    @MainActor func testAListCutForItsSizeKeepsItsEnd() throws {
        let store = CustomListsStore.shared
        var list = CustomList(id: UUID().uuidString.lowercased(), name: "Made-up large list")
        let name = String(repeating: "A made-up title with a long name. ", count: 5), key = "list|" + list.id
        list.items = (0..<400).map { MediaItem(id: "tt9\($0)", type: .movie, title: name + "\($0)") }
        defer { store.delete(list.id) }
        let line = try XCTUnwrap(table("list|").lines.first)
        func rows(_ value: LinkValue?) throws -> [LinkValue] { try XCTUnwrap(value?["items"]?.array) }
        func value(_ rows: [LinkValue], more: Bool) -> LinkValue {
            var value: [String: LinkValue] = ["name": .string(list.name), "items": .array(rows)]
            if more { value["more"] = .bool(true) }
            return .object(value)
        }

        // One title over the limit, and exactly what fits.
        store.adopt(list.id, list)
        let fits = try rows(line.read()?[key]).count
        XCTAssertTrue((100..<400).contains(fits), "\(fits)")
        XCTAssertLessThanOrEqual(try XCTUnwrap(line.read()?[key]).data.count, 64 * 1024)
        list.items = Array(list.items.prefix(fits))
        store.adopt(list.id, list)
        XCTAssertNil(line.read()?[key]?["more"])
        list.items.append(MediaItem(id: "tt9last", type: .movie, title: name + "last"))
        store.adopt(list.id, list)
        let sent = try XCTUnwrap(line.read()?[key])
        XCTAssertEqual(try rows(sent).count, fits)
        XCTAssertEqual(sent["more"]?.bool, true)

        // From an iPhone that says so: the end stays, also when it could send fewer than this one; and that is no change to tell.
        line.write([key: sent])
        XCTAssertEqual(store.list(list.id)?.items.map(\.id), list.items.map(\.id))
        XCTAssertEqual(line.read()?[key], sent)
        line.write([key: value(Array(try rows(sent).prefix(fits - 5)), more: true)])
        XCTAssertEqual(store.list(list.id)?.items.map(\.id), list.items.map(\.id))

        // From an older one: a list that isn't marked is whole, so what went out from here and is gone was taken off there.
        // What never went out stays.
        line.write([key: value(Array(try rows(sent).dropFirst(2)), more: false)])
        XCTAssertEqual(store.list(list.id)?.items.map(\.id), Array(list.items.map(\.id).dropFirst(2)))

        // An older one that cut at 500 titles.
        list.items = (0..<501).map { MediaItem(id: "tt9\($0)", type: .movie, title: "") }
        store.adopt(list.id, list)
        let short = try rows(line.read()?[key])
        XCTAssertEqual(short.count, 500)
        line.write([key: value(short, more: false)])
        XCTAssertEqual(store.list(list.id)?.items.count, 501)
    }

    func testOneUnreadableProfileLeavesTheOthers() throws {
        let people = try JSONEncoder().encode([Profile(id: "a", name: "One"), Profile(id: "b", name: "Two")])
        var rows = try XCTUnwrap(JSONSerialization.jsonObject(with: people) as? [[String: Any]])
        rows[0]["name"] = 7
        XCTAssertEqual(AppSettings.readableProfiles(try JSONSerialization.data(withJSONObject: rows)).map(\.id), ["b"])
    }
}
