import Network
import XCTest
@testable import Harbor

/// The open part of a backup may never hold a key or a login. Every key here is made up.
@MainActor
final class BackupTests: XCTestCase {
    private let defaults = UserDefaults.standard
    private let domain = Bundle.main.bundleIdentifier ?? ""
    private var before: [String: Any] = [:]
    private var person: String { AppSettings.shared.activeProfileID }
    private var listsKey: String { "customLists." + AppSettings.shared.profileFile("custom-lists.json") }

    private let mark = "MADEUPKEY7"
    private var address: String { "https://addon.example/\(mark)/manifest.json" }

    override func setUp() async throws { before = defaults.persistentDomain(forName: domain) ?? [:] }
    override func tearDown() async throws {
        defaults.setPersistentDomain(before, forName: domain)
        AppSettings.shared.cache = [:]
        NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
    }

    private func key(_ name: String) -> String { "harbor.p.\(person).\(name)" }
    private func put(_ name: String, _ value: Any) throws { defaults.set(try JSONSerialization.data(withJSONObject: ["v": value]), forKey: key(name)) }
    private func held(_ key: String) throws -> NSObject {
        try XCTUnwrap(try JSONSerialization.jsonObject(with: XCTUnwrap(defaults.data(forKey: key)), options: .fragmentsAllowed) as? NSObject)
    }

    /// The file as it leaves, with everything that is only wrapped (JSON in JSON, %3A, base64) unwrapped; the locked part stays shut.
    private func readable(_ backup: HarborBackup) throws -> String {
        var file = backup
        file.locked = nil
        var out = String(decoding: try file.encoded(), as: UTF8.self)
        var layer = out
        for _ in 0..<3 {
            var next = layer.removingPercentEncoding ?? ""
            for piece in layer.split(whereSeparator: { !($0.isASCII && ($0.isLetter || $0.isNumber || "+-_".contains($0))) }) where piece.count > 11 {
                let whole = piece.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
                for skipped in 0..<4 {
                    let text = whole.dropFirst(skipped)
                    if let data = Data(base64Encoded: text + String(repeating: "=", count: (4 - text.count % 4) % 4)), let inside = String(data: data, encoding: .utf8) { next += " " + inside }
                }
            }
            out += next
            layer = next
        }
        return out
    }

    /// Entries that hold addresses, a name nobody knows yet, and every name the open part allows.
    private var names: [String] {
        ["home.rowOrder", "home.hiddenRows", "home.rowNames", "home.extraRows", "home.numberedRows", "home.heroSource", "home.tiles", "home.sources",
         "iptv.playlists", "iptv.active", "iptv.favorites", "iptv.stats", "iptv.pins", "iptv.groups.hidden", "iptv.groups.pinned", "iptv.guide.matches",
         "live.guide.filter", "live.multiview.channels", "live.reminders", "live.reminders.rules", "live.reminders.skipped",
         "live.recordings.planned", "live.recordings.rules", "live.recordings.skipped", "addons.installed", "foreign.addons", "videoSites", "ownServers",
         "keys.tmdb", "debrid.rdKey", "manga.servers", "manga.extensions", "manga.coverHeaders", "streams.remoteServerUrl", "streams.priority",
         "together.relayURL", "metadata.posterBaseURL", "play.sourceMemory", "books.shelf", "a.setting.from.later"] + HarborBackup.harmless.subtracting(["lists"]).sorted()
    }

    func testNoEntryCarriesAKeyInTheOpenPart() throws {
        let packed = Data(address.utf8).base64EncodedString()
        let escaped = try XCTUnwrap(address.addingPercentEncoding(withAllowedCharacters: .alphanumerics))
        let folder = "f" + OwnServerImage.encode("/opds/\(mark)/comics"), single = "p" + OwnServerImage.encode("/opds/\(mark)/all?page=2\nurn:7")
        let packedEscaped = Data(escaped.utf8).base64EncodedString(), packedTwice = Data(packed.utf8).base64EncodedString()
        let shapes: [Any] = [
            address, packed, packed.replacingOccurrences(of: "=", with: ""), escaped, "addon:\(address):movie:top", "live.example/get?username=\(mark)&password=x",
            "someone:\(mark)@live.example", "http://live.example:8080/live/someone/\(mark)/7.ts", [address, "fine"], ["row \(address)": "My row"],
            [["id": "tt1", "type": "movie", "title": "Film", "sourceAddon": address, "poster": "https://media.example/p?token=\(mark)", "overview": "See \(address)"]],
            [["id": address, "title": "Film"]], ["a:1": ["deep": [["cover": address, "x": [address]]]]],
            // A comic on an own server, whose key was too short to be taken out, and addresses wrapped twice.
            ["my-server::own~" + folder: ["at": 3]], [["id": "my-server::own~" + single, "title": "Comic"]], "my-server::own~\(single)~\(folder)",
            packedEscaped, packedTwice,
            "https://image.tmdb.org/t/p/w500/a.jpg?api_key=\(mark)", "https://\(mark):x@image.tmdb.org/a.jpg", "https://image.tmdb.org/x/\(address)",
        ]
        for shape in shapes {
            for name in names { try put(name, shape) }
            defaults.set(try JSONSerialization.data(withJSONObject: shape, options: .fragmentsAllowed), forKey: listsKey)
            for code in [nil, HarborBackup.newCode()] {
                let backup = try HarborBackup.current(code: code)
                XCTAssertFalse(try readable(backup).contains(mark), "\(shape)")
                guard let code else { XCTAssertNil(backup.locked); continue }
                // With the code nothing is lost.
                var whole = try HarborBackup.decode(backup.encoded())
                try whole.unlock(code)
                for name in names {
                    // Except the address of a streaming server with a key in it.
                    if name == "streams.remoteServerUrl", (shape as? String)?.holdsServerKey == true { XCTAssertNil(whole.values[key(name)], "\(shape)"); continue }
                    XCTAssertEqual(whole.values[key(name)].map { Data($0.utf8) }, defaults.data(forKey: key(name)), name)
                }
                XCTAssertEqual(whole.values[listsKey].map { Data($0.utf8) }, defaults.data(forKey: listsKey))
                XCTAssertNil(whole.partly)
            }
        }
    }

    /// Plain entries go as they are; an unknown one only when it is on or off.
    func testWhatStaysOpen() throws {
        try put("appearance.theme", "studio"); try put("player.volume", 80); try put("a.switch.from.later", true); try put("a.text.from.later", "word"); try put("a.number.from.later", 4)
        let values = try HarborBackup.current(code: nil).values
        XCTAssertNotNil(values[key("appearance.theme")]); XCTAssertNotNil(values[key("player.volume")]); XCTAssertNotNil(values[key("a.switch.from.later")])
        XCTAssertNil(values[key("a.text.from.later")]); XCTAssertNil(values[key("a.number.from.later")])
        // Ids without an address stay as they are.
        let ids = ["md::0b6f3c1e-6f0e-4d5b-9c39-5a0c7f6f2a11", "my-server::own~0F4H7Q2X9K1ZB", "tt1234567:1:2", "Longwordwithoutspaces", "3f786850e387550fdab836ed7e6dc881de23001b"]
        try put("manga.follows", ids)
        XCTAssertEqual(try HarborBackup.current(code: nil).values[key("manga.follows")].map { Data($0.utf8) }, defaults.data(forKey: key("manga.follows")))
        let theme = PortableTheme(id: "user:made-up", name: "Made up", colors: .init(canvas: "#000000", surface: "#111111", elevated: "#222222", raised: "#333333",
            ink: "#ffffff", inkMuted: "#cccccc", inkSubtle: "#999999", edge: "#444444", edgeSoft: "#333333", accent: "#ff0000", danger: "#ff0000"))
        AppSettings.shared[.customThemes] = [try JSONEncoder().encode(theme)]
        XCTAssertNotNil(try HarborBackup.current(code: nil).values["harbor.g.appearance.customThemes"])
    }

    private func lists(_ data: Data?) throws -> [CustomList] { try JSONDecoder().decode([CustomList].self, from: XCTUnwrap(data)) }

    /// Titles stay in the open part without their private addresses, and a restore puts back what this Apple TV has.
    func testARestoreNeverClearsWhatWasLeftOut() throws {
        let good = URL(string: "https://image.tmdb.org/t/p/w500/a.jpg"), own = URL(string: "https://media.example/p?token=\(mark)")
        let one = MediaItem(id: "tt1", type: .movie, title: "One", poster: good, backdrop: own, rating: 8.1, sourceAddon: address)
        let two = MediaItem(id: address, type: .movie, title: "Two"), three = MediaItem(id: "tt3", type: .movie, title: "Three")
        let list = CustomList(id: "made-up", name: "Mine", items: [one, two, three])
        defaults.set(try JSONEncoder().encode([list]), forKey: listsKey)
        try put("home.rowOrder", ["cw", "addon:\(address)"]); try put("keys.tmdb", mark); try put("manga.links", ["\(address)~1": ["chosen": true], "md::1": ["chosen": true]])

        let backup = try HarborBackup.decode(HarborBackup.current(code: nil).encoded())
        let open = try XCTUnwrap(lists(backup.values[listsKey].map { Data($0.utf8) }).first)
        XCTAssertEqual(open.items.map(\.title), ["One", "Three"])
        XCTAssertEqual(open.items[0].poster, good); XCTAssertEqual(open.items[0].rating, 8.1)
        XCTAssertNil(open.items[0].backdrop); XCTAssertNil(open.items[0].sourceAddon)

        // Changed since the backup: a title it has comes back, one it never had stays, and so does one it could not hold.
        var now = list
        now.items = [one, two, MediaItem(id: "tt4", type: .movie, title: "Four")]
        defaults.set(try JSONEncoder().encode([now]), forKey: listsKey)
        let order = try held(key("home.rowOrder")), secret = try held(key("keys.tmdb")), links = try held(key("manga.links"))
        try backup.apply()
        let after = try XCTUnwrap(lists(defaults.data(forKey: listsKey)).first)
        XCTAssertEqual(after.items.map(\.title), ["One", "Two", "Four", "Three"])
        XCTAssertEqual(after.items[0], one)
        XCTAssertEqual(try held(key("home.rowOrder")), order); XCTAssertEqual(try held(key("keys.tmdb")), secret); XCTAssertEqual(try held(key("manga.links")), links)

        // On an empty Apple TV the copy still reads.
        defaults.removeObject(forKey: listsKey)
        try backup.apply()
        XCTAssertEqual(try lists(defaults.data(forKey: listsKey)).first?.items.map(\.title), ["One", "Three"])
    }

    /// Long lists are kept packed, and of the longest only the data cache has all. A restore adds to those too.
    func testARestoreAddsToLongLists() throws {
        func film(_ id: String) -> MediaItem { MediaItem(id: id, type: .movie, title: "Film", overview: (0..<12).map { _ in UUID().uuidString }.joined()) }
        let tooLong = listsKey + CustomListsStore.tooLong, file = AppSettings.shared.profileFile("custom-lists.json"), cached = DiskCache.data.load([CustomList].self, file)
        defer { if let cached { DiskCache.data.save(file, cached) } else { DiskCache.data.remove(file) } }
        defaults.removeObject(forKey: tooLong)
        let then = CustomList(id: "made-up", name: "Mine", items: (1...300).map { film("tt\($0)") }), gone = CustomList(id: "made-up-old", name: "Old", items: [film("tt1")])
        let plain = try JSONEncoder().encode([then, gone])
        XCTAssertGreaterThan(plain.count, 100_000)
        defaults.set(plain.packed, forKey: listsKey)
        let backup = try HarborBackup.decode(HarborBackup.current(code: nil).encoded())
        XCTAssertEqual(try lists(backup.values[listsKey].map { Data($0.utf8) }).map(\.items.count), [300, 1])

        var now = then
        now.items = Array(then.items.dropFirst(10)) + [film("tt900")]
        let since = CustomList(id: "made-up-new", name: "New", items: [film("tt2")])
        let here = try JSONEncoder().encode([now, since])
        for isCached in [false, true] {
            // Too long for the settings: what they still hold is old.
            defaults.set(isCached ? try JSONEncoder().encode([CustomList]()) : here.packed, forKey: listsKey)
            if isCached { DiskCache.data.save(file, [now, since]); defaults.set(true, forKey: tooLong) }
            try backup.apply()
            let after = try XCTUnwrap(CustomListsStore.read(XCTUnwrap(defaults.data(forKey: listsKey))))
            XCTAssertEqual(after.map(\.id), ["made-up", "made-up-new", "made-up-old"], "cached: \(isCached)")
            XCTAssertEqual(Set(after[0].items.map(\.id)), Set((1...300).map { "tt\($0)" } + ["tt900"]))
            XCTAssertFalse(defaults.bool(forKey: tooLong))
        }
    }

    /// Two leagues can have a team with the same number: both are followed after a restore.
    func testARestoreKeepsTeamsOfTwoLeaguesApart() throws {
        func team(_ tag: String, _ number: Int) throws -> SportsTeam {
            let league = try XCTUnwrap(SportsLeagueCatalog.league(tag: tag))
            return SportsTeam(id: "\(number)", leagueKey: league.key, group: league.group, name: "\(tag) \(number)", abbr: "", logo: "")
        }
        let settings = AppSettings.shared, before = settings[.sportsFavorites]
        defer { settings[.sportsFavorites] = before }
        var followed = SportsFavorites()
        followed.teams = [try team("NFL", 6), try team("NBA", 2)]
        settings[.sportsFavorites] = followed
        let backup = try HarborBackup.decode(HarborBackup.current(code: nil).encoded())
        followed.teams = [try team("NFL", 2), try team("NFL", 6)]
        settings[.sportsFavorites] = followed
        try backup.apply()
        XCTAssertEqual(settings[.sportsFavorites].teams.map(\.name), ["NFL 2", "NFL 6", "NBA 2"])
    }

    /// A backup from before has everything in the open part, and comes back whole.
    func testAnOldBackupStillRestores() throws {
        // What another test left on this device would stay beside it.
        defaults.removeObject(forKey: listsKey)
        let list = CustomList(id: "made-up", name: "Mine", items: [MediaItem(id: "tt1", type: .movie, title: "One", sourceAddon: address)])
        let lists = String(decoding: try JSONEncoder().encode([list]), as: UTF8.self)
        let favorite = IPTVFavorite(IPTVChannel(id: "a", tvgID: nil, name: "A", logo: nil, group: nil, url: address))
        let favorites = String(decoding: try JSONEncoder().encode(["v": [favorite]]), as: UTF8.self)
        var old = HarborBackup()
        old.people = [.init(id: person, name: "Me", colorIndex: 0, avatar: "person.fill", isKid: false)]
        old.values = [listsKey: lists, key("home.rowOrder"): #"{"v":["addon:\#(address)"]}"#, key("iptv.favorites"): favorites]
        var file = try XCTUnwrap(JSONSerialization.jsonObject(with: old.encoded()) as? [String: Any])
        file["partly"] = nil
        try HarborBackup.decode(JSONSerialization.data(withJSONObject: file)).apply()
        XCTAssertEqual(try self.lists(defaults.data(forKey: listsKey)), [list])
        XCTAssertEqual(try held(key("home.rowOrder")), ["v": ["addon:\(address)"]] as NSDictionary)
        AppSettings.shared.cache = [:]
        XCTAssertEqual(AppSettings.shared[.iptvFavorites], [favorite])
    }

    /// A restore only adds (BUG 93).
    func testARestoreOnlyAdds() throws {
        let settings = AppSettings.shared, past = Date(timeIntervalSince1970: 1_790_000_000)
        func film(_ n: Int) -> MediaItem { MediaItem(id: "tt\(n)", type: .movie, title: "Film \(n)") }
        // Only titles from a source that is the same on every device have a name others know.
        let m1 = try XCTUnwrap(RemoteManga.local("mangadex~m1")), m2 = try XCTUnwrap(RemoteManga.local("mangadex~m2")), m3 = try XCTUnwrap(RemoteManga.local("mangadex~m3"))
        XCTAssertFalse(MangaShelf.names(m1).isEmpty)
        func channel(_ id: String) -> IPTVFavorite { IPTVFavorite(IPTVChannel(id: id, tvgID: nil, name: id, logo: nil, group: nil, url: "https://live.example/\(id)")) }
        func manga(_ id: String) -> MangaSummary { var one = MangaSummary(id: id, title: id); one.followedAt = past; return one }
        func place(_ id: String, page: Int, _ at: Date) -> MangaProgressEntry {
            MangaProgressEntry(id: id, title: id, cover: nil, chapterID: "c", chapterNumber: "1", chapterLabel: "1", page: page, totalPages: 9, updatedAt: at)
        }
        var run = MangaReadRuns(read: [], of: [])
        run.runs = [[1, 5]]
        settings[.iptvFavorites] = ["a", "b"].map(channel)
        settings[.mangaFollows] = [m1, m2].map(manga)
        settings[.mangaProgress] = [place(m1, page: 2, past), place(m2, page: 2, past)]
        settings[.mangaReadRuns] = [m1: run]
        settings[.homeDismissedEpisodes] = ["old"]
        settings[.mangaBookmarks] = []
        settings[.sportsLiveAlerts] = ["x"]
        settings[.playerShowPrefs] = [PlayerShowPrefs(id: "tt1", audioLang: "en")]
        try put("player.volume", 40); try put("link.book", ["old": 1])
        defaults.set(try JSONEncoder().encode([CustomList(id: "one", name: "Mine", items: [film(1), film(2)]), CustomList(id: "two", name: "Gone", items: [film(3)])]), forKey: listsKey)
        let code = HarborBackup.newCode()
        var backup = try HarborBackup.decode(HarborBackup.current(code: code).encoded())
        try backup.unlock(code)
        XCTAssertNil(backup.values[key("link.book")])

        // Since then: some went, some came, some changed.
        settings[.iptvFavorites] = ["b", "c"].map(channel)
        settings[.mangaFollows] = [m2, m3].map(manga)
        settings[.mangaProgress] = [place(m2, page: 7, past.addingTimeInterval(60))]
        run.runs = [[1, 2], [7, 8]]
        settings[.mangaRemovals] = Dictionary(uniqueKeysWithValues: MangaShelf.names(m1).map { ("f|" + $0, past.timeIntervalSince1970 * 1000 + 30_000) })
        settings[.mangaReadRuns] = [m1: run]
        settings[.homeDismissedEpisodes] = ["new"]
        settings[.sportsLiveAlerts] = ["y"]
        settings[.playerShowPrefs] = [PlayerShowPrefs(id: "tt1", audioLang: "ja")]
        try put("player.volume", 90); try put("link.book", ["new": 1])
        defaults.set(try JSONEncoder().encode([CustomList(id: "one", name: "Renamed", items: [film(4), film(2)])]), forKey: listsKey)
        // From an older version, which put this in the file.
        backup.values[key("link.book")] = #"{"v":{"old":1}}"#
        try backup.apply()

        XCTAssertEqual(settings[.iptvFavorites].map(\.id), ["b", "c", "a"])
        XCTAssertEqual(settings[.mangaFollows].map(\.id), [m2, m3, m1])
        XCTAssertEqual(settings[.mangaFollows].first?.followedAt, past, "keeps its time")
        XCTAssertGreaterThan(try XCTUnwrap(settings[.mangaFollows].last?.followedAt), Date().addingTimeInterval(-60), "an act of now")
        let places = Dictionary(uniqueKeysWithValues: settings[.mangaProgress].map { ($0.id, $0) })
        XCTAssertEqual(places[m2]?.page, 7); XCTAssertEqual(places[m2]?.updatedAt, past.addingTimeInterval(60)); XCTAssertEqual(places[m1]?.page, 2)
        XCTAssertEqual(places[m1]?.updatedAt, past, "nobody took this place off, so a newer one elsewhere still wins")
        XCTAssertEqual(settings[.mangaReadRuns][m1]?.runs, [[1, 5], [7, 8]])
        XCTAssertEqual(settings[.homeDismissedEpisodes], ["new"], "removals in a backup are ignored")
        XCTAssertEqual(settings[.sportsLiveAlerts], ["y", "x"])
        XCTAssertEqual(settings[.playerShowPrefs].map(\.audioLang), ["ja"])
        XCTAssertEqual(try held(key("player.volume")), ["v": 40] as NSDictionary)
        XCTAssertEqual(try held(key("link.book")), ["v": ["new": 1]] as NSDictionary, "what the sync knows is never put back")
        let after = try lists(defaults.data(forKey: listsKey))
        XCTAssertEqual(after.map(\.name), ["Renamed", "Gone"])
        XCTAssertEqual(after.first?.items.map(\.id), ["tt4", "tt2", "tt1"])

        // Twice changes nothing more.
        let once = settings[.iptvFavorites]
        try backup.apply()
        XCTAssertEqual(settings[.iptvFavorites], once)
    }

    /// A list, a map, something kept as a whole, own lists, add-ons (BUG 139).
    func testAPartThatCannotBeReadTakesNothingAway() throws {
        let settings = AppSettings.shared
        settings[.mangaWebtoons] = ["md::1"]
        settings[.mangaReadingLog] = ["2026-12-01": 5]
        settings[.sportsFavorites] = { var all = $0; all.personalized = true; return all }(settings[.sportsFavorites])
        settings[.installedAddons] = [AddonStoreEntry(url: address, official: false, protected: false)]
        defaults.set(try JSONEncoder().encode([CustomList(id: "made-up", name: "Mine", items: [MediaItem(id: "tt1", type: .movie, title: "One")])]), forKey: listsKey)
        let keys = [SettingKey<[String]>.mangaWebtoons.name, SettingKey<[String: Int]>.mangaReadingLog.name, SettingKey<SportsFavorites>.sportsFavorites.name,
                    SettingKey<[AddonStoreEntry]>.installedAddons.name].map(key) + [listsKey]
        let own = try keys.map { try XCTUnwrap(defaults.data(forKey: $0), $0) }
        let good = try HarborBackup.current(code: nil)

        var backup = good
        for key in keys { backup.values[key] = #"{"v":"written another way"}"# }
        try HarborBackup.decode(backup.encoded()).apply()
        for (key, mine) in zip(keys, own) { XCTAssertEqual(defaults.data(forKey: key), mine, key) }
        // Nothing here: nothing comes.
        for key in keys { defaults.removeObject(forKey: key) }
        try backup.apply()
        for key in keys { XCTAssertNil(defaults.data(forKey: key), key) }

        // The other way round the file's still goes in.
        for key in keys where key != keys[3] {
            defaults.set(Data(#"{"v":"damaged"}"#.utf8), forKey: key)
            backup.values[key] = String(decoding: own[keys.firstIndex(of: key)!], as: UTF8.self)
        }
        try backup.apply()
        settings.cache = [:]
        XCTAssertEqual(settings[.mangaWebtoons], ["md::1"])
        XCTAssertEqual(settings[.mangaReadingLog], ["2026-12-01": 5])
        XCTAssertTrue(settings[.sportsFavorites].personalized)
        XCTAssertEqual(try lists(defaults.data(forKey: listsKey)).first?.name, "Mine")
    }

    /// A file that has only one part says nothing about the others: lists, choices and sign-ins stay.
    func testAFileWithOnlyOnePartLeavesTheRest() throws {
        try put("appearance.theme", "studio"); try put("keys.tmdb", mark); try put("manga.follows", []); try put("manga.webtoons", ["md::1"])
        try put("iptv.playlists", [["id": "one", "url": address]])
        var backup = try HarborBackup.current(code: nil)
        backup.values = backup.values.filter { $0.key == key("appearance.theme") }
        (backup.partly, backup.locked, backup.readChapters) = (nil, nil, nil)
        let names = ["keys.tmdb", "manga.follows", "manga.webtoons", "iptv.playlists"], own = try names.map { try held(key($0)) }
        try HarborBackup.decode(backup.encoded()).apply()
        XCTAssertEqual(try names.map { try held(key($0)) }, own)
    }

    /// A key that was cleared before the backup was made is empty in it (BUG 144).
    func testAnEmptyKeyInTheFileTakesNoKeyAway() throws {
        let settings = AppSettings.shared
        settings[.tmdbKey] = ""; settings[.debridTorBoxKey] = ""; settings[.metadataPosterBaseURL] = ""; settings[.omdbKey] = "from-the-file"; settings[.rpdbKey] = ""
        settings[.accentID] = ""
        XCTAssertEqual(try held(key("keys.tmdb")), ["v": ""] as NSDictionary, "clearing stores an empty text")
        let code = HarborBackup.newCode()
        var backup = try HarborBackup.decode(HarborBackup.current(code: code).encoded())
        try backup.unlock(code)
        settings[.tmdbKey] = "mine"; settings[.debridTorBoxKey] = "mine"; settings[.metadataPosterBaseURL] = "https://posters.example"; settings[.omdbKey] = "mine"
        settings[.accentID] = "blue"
        try backup.apply()
        settings.cache = [:]
        XCTAssertEqual(settings[.tmdbKey], "mine"); XCTAssertEqual(settings[.debridTorBoxKey], "mine")
        XCTAssertEqual(settings[.metadataPosterBaseURL], "https://posters.example")
        XCTAssertEqual(settings[.omdbKey], "from-the-file"); XCTAssertEqual(settings[.rpdbKey], "")
        XCTAssertEqual(settings[.accentID], "", "a choice goes back to what the backup says")
    }

    /// The other devices hear of what came back, and of no removal.
    func testARestoreTellsOfNoRemoval() async throws {
        func channels(_ items: [String: LinkItem]) -> [LinkItem] { items.filter { $0.key.hasPrefix("list|") }.map(\.value) }
        let film = MediaItem(id: "tt9990001", type: .movie, title: "Film"), other = MediaItem(id: "tt9990002", type: .movie, title: "Other")
        func look() -> [String: LinkItem] { let items = RemoteSync.shared.openForCloud().book.items; RemoteSync.shared.closeForCloud(); return items }
        let store = CustomListsStore.shared
        // The store saves later than the test ends, so nothing made up may be left in it.
        defer { for id in ["made-up-1", "made-up-2"] { store.adopt(id, nil) } }
        _ = look()
        store.adopt("made-up-1", CustomList(id: "made-up-1", name: "One", items: [film]))
        let backup = try HarborBackup.decode(HarborBackup.current(code: nil).encoded())
        store.adopt("made-up-2", CustomList(id: "made-up-2", name: "Two", items: [other]))
        store.adopt("made-up-1", nil)
        let before = look()
        try backup.apply()
        func removed(_ items: [String: LinkItem]) -> [String] { items.filter { $0.value.v.isNull && before[$0.key]?.v.isNull != true }.map(\.key) }
        XCTAssertEqual(removed(look()), [])
        // The open lists are read again a moment later.
        for _ in 0..<100 where store.list("made-up-1") == nil { try await Task.sleep(for: .milliseconds(20)) }
        let after = look()
        XCTAssertEqual(removed(after), [])
        XCTAssertEqual(Set(store.lists.map(\.id)).intersection(["made-up-1", "made-up-2"]), ["made-up-1", "made-up-2"])
        XCTAssertFalse(channels(after).isEmpty)
    }

    /// Taken off here, on another device or only in the account since then: it comes back and stays (BUG 93).
    func testAnAddonThatComesBackStays() throws {
        let settings = AppSettings.shared, file = settings.profileFile("addon-manifests.json"), manifests = DiskCache.data.load([String: AddonManifest].self, file)
        defer { if let manifests { DiskCache.data.save(file, manifests) } else { DiskCache.data.remove(file) } }
        func url(_ name: String) -> String { "https://\(name)/manifest.json" }
        func know(_ all: [String: String]) {
            DiskCache.data.save(file, Dictionary(uniqueKeysWithValues: all.map { (url($0), AddonManifest(id: $1, name: $1, version: nil, description: nil, logo: nil, background: nil,
                                                                                                    types: ["movie"], idPrefixes: nil, resources: [], catalogs: nil, behaviorHints: nil)) }))
        }
        let old = url("one.example/old"), new = url("one.example/new"), away = url("two.example"), both = [url("three.example/a"), url("three.example/b")], here = url("four.example")
        settings[.installedAddons] = AddonStore.defaultEntries + ([old, away] + both).map { AddonStoreEntry(url: $0, fromAccount: true) }
        know(["one.example/old": "one", "two.example": "two", "three.example/a": "three", "three.example/b": "three"])
        let code = HarborBackup.newCode()
        var backup = try HarborBackup.decode(HarborBackup.current(code: code).encoded())
        try backup.unlock(code)

        settings[.installedAddons] = AddonStore.defaultEntries + [new, both[0], here].map { AddonStoreEntry(url: $0) }
        know(["one.example/new": "one", "three.example/a": "three", "four.example": "four"])
        settings[.addonMarks] = AddonMarks(hidden: [AddonMarks.key(away), AddonMarks.key(old)])
        settings[.waitingAddons] = ["made-up": [AddonChange(kind: .removed, url: away), AddonChange(kind: .added, url: new, instead: [old, both[1]])], "other": [AddonChange(kind: .removed, url: away)]]
        try backup.apply()

        let after = settings[.installedAddons]
        XCTAssertEqual(after.map(\.url), AddonStore.defaultEntries.map(\.url) + [new, both[0], here, away, both[1]], "the newer address stays, and is there once")
        XCTAssertEqual(after.filter(\.fromAccount), [], "an account without it doesn't take it along")
        XCTAssertEqual(settings[.addonMarks].hidden, [AddonMarks.key(old)])
        XCTAssertEqual(settings[.waitingAddons].mapValues { $0.map(\.url) }, ["made-up": [new]])
        XCTAssertEqual(settings[.waitingAddons]["made-up"]?.first?.instead, [old])
    }

    // MARK: People

    private func file(_ people: [HarborBackup.Person], _ values: [String: String] = [:]) throws -> HarborBackup {
        var backup = HarborBackup()
        (backup.people, backup.values) = (people, values)
        return try HarborBackup.decode(backup.encoded())
    }
    private func said(_ id: String, _ name: String, kid: Bool) -> HarborBackup.Person { .init(id: id, name: name, colorIndex: 3, avatar: "star.fill", isKid: kid) }
    /// What the sync compares and sends of a profile.
    private func told(_ id: String) -> CloudProfile? { TVCloudHome.shared.profiles.first { $0.id == id } }

    /// A backup made with a grown-up's profile open, put back from a child's: the child's stays open (BUG 540 of the desktop).
    func testARestoreFromAChildsProfileLeavesItOpen() throws {
        let settings = AppSettings.shared, before = settings.activeProfileID
        let adult = settings.addProfile(name: "Adult").id, child = settings.addProfile(name: "Child", isKid: true).id
        defer { settings.switchProfile(to: before); for id in [adult, child] { settings.deleteProfile(id: id) } }
        settings.switchProfile(to: adult)
        let made = try HarborBackup.current(code: nil).encoded()
        settings.switchProfile(to: child)
        try HarborBackup.decode(made).apply()
        XCTAssertEqual(settings.activeProfileID, child); XCTAssertTrue(settings.activeProfile.isKid)
        let restarted = AppSettings()
        XCTAssertEqual(restarted.activeProfileID, child, "also after a restart"); XCTAssertTrue(restarted.activeProfile.isKid)
    }

    /// Whether somebody is a child stays as this Apple TV has it; only somebody who is added takes it from the file (BUG 108).
    func testARestoreNeverChangesWhoIsAChild() throws {
        let settings = AppSettings.shared, new = "made-up-\(UUID().uuidString.lowercased())"
        let child = settings.addProfile(name: "Child", isKid: true).id, adult = settings.addProfile(name: "Adult").id
        defer { for id in [child, adult, new] { settings.deleteProfile(id: id) } }
        settings.set(.kidsAgeBand, 5, of: child)
        settings.set(.kidsMaxMovieCertification, "G", of: child)
        let old = [said(child, "Child before", kid: false), said(adult, "Adult before", kid: true), said(new, "Added", kid: true)]
        let backup = try file(old, Dictionary(uniqueKeysWithValues: [child, adult, new].flatMap { id in
            [("harbor.p.\(id).kids.ageBand", #"{"v":12}"#), ("harbor.p.\(id).kids.maxMovieCertification", #"{"v":"R"}"#), ("harbor.p.\(id).player.volume", #"{"v":40}"#)]
        }))
        for round in 1...2 {
            try backup.apply()
            let now = Dictionary(uniqueKeysWithValues: settings.profiles.map { ($0.id, $0) })
            XCTAssertEqual(now[child]?.isKid, true, "a child on the device, not in the file, round \(round)")
            XCTAssertEqual(now[adult]?.isKid, false, "the other way round, round \(round)")
            XCTAssertEqual(now[new]?.isKid, true, "somebody who is added, round \(round)")
            XCTAssertEqual([child, adult, new].map { now[$0]?.name }, ["Child before", "Adult before", "Added"])
            XCTAssertEqual(now[child]?.colorIndex, 3); XCTAssertEqual(now[child]?.avatar, "star.fill")
            XCTAssertEqual(told(child)?.age, 5, "sent to the other devices"); XCTAssertNil(told(adult)?.age, "sent to the other devices")
            XCTAssertEqual(told(new)?.age, 12)
            XCTAssertEqual(settings.value(.kidsMaxMovieCertification, of: child), "G"); XCTAssertEqual(settings.value(.kidsMaxMovieCertification, of: new), "R")
            XCTAssertEqual(try held("harbor.p.\(child).player.volume"), ["v": 40] as NSDictionary, "the rest comes back")
        }
    }

    /// What a grown-up hid from a child since, and the filter of its sources, stay. A grown-up's own choices come back as they were;
    /// a filter made since stays in the list, since a restore only adds.
    func testARestoreShowsAChildNothingThatWasHidden() throws {
        let settings = AppSettings.shared
        let child = settings.addProfile(name: "Child", isKid: true).id, adult = settings.addProfile(name: "Adult").id
        defer { for id in [child, adult] { settings.deleteProfile(id: id) } }
        let made = [said(child, "Child", kid: true), said(adult, "Adult", kid: false)]
        let backup = try file(made, Dictionary(uniqueKeysWithValues: [child, adult].flatMap { id in
            [(SettingKey<Bool>.hideAnimeAndManga.name, #"{"v":false}"#), (SettingKey<Bool>.hideLiveTV.name, #"{"v":false}"#),
             (SettingKey<String>.streamActiveFilterID.name, #"{"v":""}"#), (SettingKey<[StreamCustomFilter]>.streamCustomFilters.name, #"{"v":[]}"#)]
                .map { ("harbor.p.\(id).\($0.0)", $0.1) }
        }))
        for id in [child, adult] {
            settings.set(.hideAnimeAndManga, true, of: id); settings.set(.hideLiveTV, true, of: id)
            settings.set(.streamActiveFilterID, "small", of: id)
            settings.set(.streamCustomFilters, [StreamCustomFilter(id: "small", name: "Small")], of: id)
        }
        try backup.apply()
        for (id, stays) in [(child, true), (adult, false)] {
            XCTAssertEqual(settings.value(.hideAnimeAndManga, of: id), stays); XCTAssertEqual(settings.value(.hideLiveTV, of: id), stays)
            XCTAssertEqual(settings.value(.streamActiveFilterID, of: id), stays ? "small" : "")
            XCTAssertEqual(settings.value(.streamCustomFilters, of: id).map(\.id), ["small"])
        }
    }

    // MARK: PINs after a restore (BUG 725)

    /// A backup of Alex and Robin with a PIN and Kim without, all gone from this Apple TV afterwards, with nobody else's PIN left.
    private func family() throws -> (made: Data, alex: String, robin: String, kim: String, child: String) {
        let settings = AppSettings.shared, was = settings.profiles, before = settings.activeProfileID
        addTeardownBlock { @MainActor in
            settings.switchProfile(to: before)
            for one in settings.profiles where !was.contains(where: { $0.id == one.id }) { settings.deleteProfile(id: one.id) }
            for one in was { settings.updateProfile(one) }
        }
        for var one in was { one.pin = ""; settings.updateProfile(one) }
        func add(_ name: String, _ pin: String, kid: Bool = false) -> String {
            var one = settings.addProfile(name: name, isKid: kid)
            one.pin = pin
            settings.updateProfile(one)
            return one.id
        }
        let alex = add("Alex", "1111"), robin = add("Robin", "2222"), kim = add("Kim", ""), child = add("Child", "3333", kid: true)
        let made = try HarborBackup.current(code: nil).encoded()
        settings.switchProfile(to: add("Sam", "")) // A grown-up who isn't in the file is watching.
        for id in [alex, robin, kim, child] { settings.deleteProfile(id: id) }
        return (made, alex, robin, kim, child)
    }

    func testARestoreOffersANewPINToWhoHadOne() throws {
        let (made, alex, robin, _, _) = try family(), settings = AppSettings.shared
        XCTAssertFalse(try readable(HarborBackup.decode(made)).contains("1111"), "never the PIN itself")
        let backup = try HarborBackup.decode(made), pins = RestoredPINs(people: backup.people)
        try backup.apply()
        XCTAssertEqual(pins.open.map(\.id), [alex, robin], "not Kim, who had none, and not the child")
        XCTAssertEqual(pins.answer(pins.open[0], asked: false), .free)
        XCTAssertEqual(pins.note, "Alex and Robin have no PIN now. Set one in Settings, Profiles.", "Later")
        pins.set("8888", for: alex)
        XCTAssertEqual(settings.profiles.first { $0.id == alex }?.pin, "8888"); XCTAssertEqual(AppSettings().profiles.first { $0.id == alex }?.pin, "8888", "after a restart")
        XCTAssertEqual(pins.open.map(\.id), [robin])
        XCTAssertEqual(pins.answer(pins.open[0], asked: false), .pin(["8888"])); XCTAssertEqual(pins.answer(pins.open[0], asked: true), .free, "whoever set the first one")
        XCTAssertEqual(pins.note, "Robin has no PIN now. Set one in Settings, Profiles.")
        pins.set("7777", for: robin)
        XCTAssertNil(pins.note)
        // The same file again takes none of them.
        try backup.apply()
        XCTAssertEqual(pins.open, []); XCTAssertEqual(settings.profiles.first { $0.id == alex }?.pin, "8888")
    }

    func testAChildIsToldToAskAGrownUpAfterARestore() throws {
        let (made, alex, _, _, child) = try family(), settings = AppSettings.shared, backup = try HarborBackup.decode(made), pins = RestoredPINs(people: backup.people)
        try backup.apply()
        settings.switchProfile(to: child)
        XCTAssertEqual(pins.answer(pins.open[0], asked: false), .askGrownUp)
        XCTAssertEqual(pins.note, "Ask a grown-up to set Alex and Robin's PIN.")
        settings.switchProfile(to: alex)
        XCTAssertEqual(pins.answer(pins.open[0], asked: false), .free, "nobody is locked out")
        SettingsLock.shared.lock()
        settings.set(.lockSettings, true, of: alex)
        defer { SettingsLock.shared.lock() }
        pins.set("8888", for: alex)
        XCTAssertEqual(SettingsLock.shared.door, .open, "the page stays for the next one")
    }

    /// A file of an older Pier doesn't say who had one.
    func testAnOlderFileOnlyRemindsOfPINs() throws {
        let id = "made-up-\(UUID().uuidString.lowercased())", backup = try file([said(id, "Alex", kid: false)]), pins = RestoredPINs(people: backup.people)
        defer { AppSettings.shared.deleteProfile(id: id) }
        try backup.apply()
        XCTAssertEqual(pins.open, []); XCTAssertEqual(pins.note, "PINs are never in a backup. If somebody had one, set it again in Settings, Profiles.")
    }

    /// The only profile here, as the test wants it. Put back afterwards.
    private func alone(kid: Bool = false, name: String = "Ann") throws -> Profile {
        let settings = AppSettings.shared, was = settings.profiles[0]
        try XCTSkipUnless(settings.profiles.count == 1, "this simulator has more profiles")
        addTeardownBlock { @MainActor in settings.updateProfile(was) }
        var one = was
        (one.name, one.isKid, one.pin, one.colorIndex, one.avatar) = (name, kid, "", 0, "person.fill")
        settings.updateProfile(one)
        settings.set(.kidsAgeBand, 9, of: one.id); settings.set(.kidsMaxMovieCertification, "PG-13", of: one.id)
        return one
    }
    private func childsFile(_ id: String, kid: Bool = true, made: Date = Date()) throws -> HarborBackup {
        var backup = try file([said(id, "Ann", kid: kid)], ["harbor.p.\(id).kids.ageBand": #"{"v":5}"#, "harbor.p.\(id).kids.maxMovieCertification": #"{"v":"G"}"#])
        backup.made = made
        return backup
    }

    /// Where the only profile is a child in the file, the limits come back with it, also when it was used since (BUG 108).
    func testTheOnlyProfileIsAChildAgain() throws {
        let settings = AppSettings.shared, one = try alone()
        try put("search.recent", ["used"])
        try childsFile(one.id).apply()
        XCTAssertEqual(settings.profiles.first?.isKid, true)
        XCTAssertEqual(told(one.id)?.age, 5); XCTAssertEqual(settings.value(.kidsMaxMovieCertification, of: one.id), "G")
        // A file from before that doesn't undo it, and its limits don't come either.
        settings.set(.kidsAgeBand, 3, of: one.id)
        try childsFile(one.id, kid: false).apply()
        XCTAssertEqual(settings.profiles.first?.isKid, true); XCTAssertEqual(told(one.id)?.age, 3)
    }

    func testWithASecondProfileTheDeviceKeepsItsOwn() throws {
        let settings = AppSettings.shared, one = try alone(), other = settings.addProfile(name: "Second").id
        defer { settings.deleteProfile(id: other) }
        try childsFile(one.id).apply()
        XCTAssertEqual(settings.profiles.map(\.isKid), [false, false]); XCTAssertEqual(settings.value(.kidsMaxMovieCertification, of: one.id), "PG-13")
    }

    /// Without its time a file is refused: it never counts as made just now.
    func testAFileWithoutItsTimeIsRefused() throws {
        var file = try XCTUnwrap(try JSONSerialization.jsonObject(with: childsFile(person).encoded()) as? [String: Any])
        file["made"] = nil
        XCTAssertThrowsError(try HarborBackup.decode(JSONSerialization.data(withJSONObject: file)))
    }

    /// Two devices: what a restore brings back counts from when the backup was made (BUG 108).
    func testARestoredChildNeverBeatsANewerChoice() async throws {
        let settings = AppSettings.shared, one = try alone(), hub = try await PretendGists()
        defer { hub.stop() }
        let here = SyncedHome { TVCloudHome.shared.profiles.filter { $0.id == one.id } } change: { TVCloudHome.shared.update($0) }
        var theirs = [CloudProfile(id: "theirs", name: "Ann", color: 0, avatar: "person.fill", age: nil)]
        let there = SyncedHome { theirs } change: { theirs = [$0] }
        let tv = try hub.device(here), phone = try hub.device(there)
        func again() async throws {
            try await tv.round(); try await phone.round(); try await tv.round()
            try await Task.sleep(for: .milliseconds(20))
        }
        func grownUp() { var now = one; now.isKid = false; settings.updateProfile(now) }
        try await again()
        XCTAssertEqual(hub.count, 1)

        // Changed elsewhere after the backup, and not seen here yet.
        var made = Date()
        try await Task.sleep(for: .milliseconds(20))
        theirs[0].color = 2
        try await phone.round()
        try childsFile(one.id, made: made).apply(sync: tv)
        XCTAssertEqual(settings.profiles.first?.isKid, true, "until the next sync")
        try await again()
        XCTAssertEqual(settings.profiles.first?.isKid, false, "the newer choice wins"); XCTAssertNil(theirs[0].age); XCTAssertEqual(theirs[0].color, 2)

        // The same with that choice already known here: nothing changes.
        settings.set(.kidsMaxMovieCertification, "PG", of: one.id)
        try childsFile(one.id, made: made).apply(sync: tv)
        XCTAssertEqual(settings.profiles.first?.isKid, false); XCTAssertEqual(settings.value(.kidsMaxMovieCertification, of: one.id), "PG")
        try await again()
        XCTAssertNil(theirs[0].age)

        // The backup is newer than everything the account knows. The app is closed before the next sync.
        made = Date()
        try await Task.sleep(for: .milliseconds(20))
        try childsFile(one.id, made: made).apply(sync: tv)
        let started = try hub.device(here, as: tv)
        try await started.round(); try await phone.round()
        XCTAssertEqual(theirs[0].age, 5, "the older choice loses"); XCTAssertEqual(settings.profiles.first?.isKid, true)
        XCTAssertEqual(hub.time, (made.timeIntervalSince1970 * 1000), accuracy: 1, "the file's time")

        // Changed by hand after a restore: that is a choice of now.
        try await Task.sleep(for: .milliseconds(20))
        theirs[0].age = nil
        try await phone.round(); try await started.round()
        XCTAssertEqual(settings.profiles.first?.isKid, false)
        made = Date()
        try await Task.sleep(for: .milliseconds(20))
        try childsFile(one.id, made: made).apply(sync: started)
        theirs[0].color = 4
        try await phone.round()
        try await Task.sleep(for: .milliseconds(20))
        grownUp()
        settings.updateProfile({ var now = settings.profiles[0]; now.name = "Anna"; return now }())
        try await started.round(); try await phone.round()
        XCTAssertEqual(theirs[0].name, "Anna"); XCTAssertNil(theirs[0].age)
    }

    /// Everything goes to the person it belongs to, whoever is watching (BUG 105).
    func testAPartOfSomebodyElseNeverReachesTheOpenProfile() throws {
        let settings = AppSettings.shared, other = settings.addProfile(name: "Other").id
        defer { settings.deleteProfile(id: other) }
        try put("search.recent", ["mine"])
        try file([said(other, "Other", kid: false)], ["harbor.p.\(other).search.recent": #"{"v":["theirs"]}"#, "harbor.p.nobody.search.recent": #"{"v":["nobody"]}"#]).apply()
        XCTAssertEqual(try held(key("search.recent")), ["v": ["mine"]] as NSDictionary)
        XCTAssertEqual(try held("harbor.p.\(other).search.recent"), ["v": ["theirs"]] as NSDictionary)
        XCTAssertNil(defaults.data(forKey: "harbor.p.nobody.search.recent"), "somebody the file has no profile for")
    }

    /// One person's part is missing, empty or filled, the other one isn't here any more: nobody gets somebody else's (BUG 626).
    func testNobodyGetsThePartOfSomebodyWhoIsGone() throws {
        let settings = AppSettings.shared, anna = person, ben = settings.addProfile(name: "Ben").id
        defer { settings.deleteProfile(id: ben) }
        func raw(_ who: String, _ name: String) -> String { "harbor.p.\(who).\(name)" }
        func listsName(_ who: String) -> String { "customLists.\(who)-custom-lists.json" }
        func readFile(_ who: String) -> String { "\(who)-manga-read" }
        let wasRead = DiskCache.data.load([String: [String]].self, readFile(anna)) ?? [:]
        defer { DiskCache.data.save(readFile(anna), wasRead); DiskCache.data.save(readFile(ben), [String: [String]]()) }
        /// Every kind that adds up, with titles that say whose they are.
        func fill(_ who: String, _ mark: String) throws {
            let channel = IPTVFavorite(IPTVChannel(id: mark, tvgID: nil, name: mark, logo: nil, group: nil, url: "https://live.example/\(mark)"))
            settings.set(.iptvFavorites, [channel], of: who)
            settings.set(.mangaFollows, [MangaSummary(id: "mangadex~\(mark)", title: mark)], of: who)
            settings.set(.mangaProgress, [MangaProgressEntry(id: "mangadex~\(mark)", title: mark, cover: nil, chapterID: "c", chapterNumber: "1", chapterLabel: "1", page: 2, totalPages: 9, updatedAt: Date())], of: who)
            settings.set(.playerShowPrefs, [PlayerShowPrefs(id: mark, audioLang: "en")], of: who)
            settings.set(.sportsLiveAlerts, [mark], of: who)
            defaults.set(try JSONEncoder().encode([CustomList(id: mark, name: mark, items: [MediaItem(id: "tt1", type: .movie, title: mark)])]), forKey: listsName(who))
            DiskCache.data.save(readFile(who), [mark: ["1"]])
        }
        let kinds = ["iptv.favorites", "manga.follows", "manga.progress", "player.showPrefs", "sports.liveAlerts"]
        func has(_ who: String, _ mark: String) -> [String] {
            var found = kinds.filter { defaults.data(forKey: raw(who, $0)).map { String(decoding: $0, as: UTF8.self).contains(mark) } == true }
            if let data = defaults.data(forKey: listsName(who)), let all = try? lists(data), all.contains(where: { $0.name == mark }) { found.append("lists") }
            if DiskCache.data.load([String: [String]].self, readFile(who))?[mark] != nil { found.append("read") }
            return found
        }
        let all = kinds + ["lists", "read"]
        try fill(anna, "ANNAS"); try fill(ben, "BENS")
        XCTAssertEqual(has(anna, "ANNAS"), all); XCTAssertEqual(has(ben, "BENS"), all)
        let code = HarborBackup.newCode()
        var whole = try HarborBackup.decode(HarborBackup.current(code: code).encoded())
        try whole.unlock(code)
        settings.deleteProfile(id: ben)
        for name in kinds { defaults.removeObject(forKey: raw(ben, name)) }
        defaults.removeObject(forKey: listsName(ben)); DiskCache.data.save(readFile(ben), [String: [String]]())

        for part in ["missing", "empty", "filled"] {
            var file = whole
            for name in kinds.map({ raw(anna, $0) }) + [listsName(anna)] where part != "filled" {
                file.values[name] = part == "missing" ? nil : name.hasPrefix("harbor.") ? #"{"v":[]}"# : "[]"
            }
            if part != "filled" { file.readChapters?[anna] = part == "missing" ? nil : [:] }
            for people in [whole.people, whole.people.filter { $0.id == anna }] {
                // Anna has nothing here, then something of her own.
                for name in kinds { defaults.removeObject(forKey: raw(anna, name)) }
                defaults.removeObject(forKey: listsName(anna)); DiskCache.data.save(readFile(anna), [String: [String]]())
                settings.cache = [:]
                file.people = people
                let step = "\(part), \(people.count) in the file"
                try HarborBackup.decode(file.encoded()).apply()
                XCTAssertEqual(has(anna, "BENS"), [], step)
                XCTAssertEqual(has(anna, "ANNAS"), part == "filled" ? all : [], step)
                let isBack = people.contains { $0.id == ben }
                XCTAssertEqual(settings.profiles.contains { $0.id == ben }, isBack, step)
                XCTAssertEqual(has(ben, "BENS"), isBack ? all : [], step)
                try fill(anna, "OWN")
                settings.cache = [:]
                try HarborBackup.decode(file.encoded()).apply()
                XCTAssertEqual(has(anna, "OWN"), all, step); XCTAssertEqual(has(anna, "BENS"), [], step)
                settings.deleteProfile(id: ben)
                for name in kinds { defaults.removeObject(forKey: raw(ben, name)) }
                defaults.removeObject(forKey: listsName(ben)); DiskCache.data.save(readFile(ben), [String: [String]]())
            }
        }
    }

    /// Sign-ins are never in a backup, and one in a file reaches nobody (BUG 146).
    func testNoSignInEverMovesBetweenPeople() throws {
        let settings = AppSettings.shared, other = settings.addProfile(name: "Other").id
        defer { settings.deleteProfile(id: other) }
        let names = ["trakt.session", "simkl.session", "anilist.session", "mal.session"]
        func key(_ who: String, _ name: String) -> String { "harbor.p.\(who).\(name)" }
        func signIn(_ who: String) throws { for name in names { defaults.set(try JSONSerialization.data(withJSONObject: ["v": ["accessToken": "MADEUP-\(who)"]]), forKey: key(who, name)) } }
        func assertOwn(_ what: String, line: UInt = #line) throws {
            for who in [person, other] { for name in names { XCTAssertEqual(try held(key(who, name)), ["v": ["accessToken": "MADEUP-\(who)"]] as NSDictionary, "\(what), \(name)", line: line) } }
        }
        try signIn(person); try signIn(other)

        // Its own file, also with the code.
        let code = HarborBackup.newCode()
        var backup = try HarborBackup.decode(HarborBackup.current(code: code).encoded())
        try backup.unlock(code)
        XCTAssertEqual(backup.values.filter { line in names.contains { line.key.contains($0) } || line.value.contains("MADEUP-") }.map(\.key), [])
        try backup.apply()
        try assertOwn("its own file")

        // A changed file: everybody's sign-in under somebody else's name, and one of a person who isn't here.
        for name in names {
            for (who, whose) in [(person, other), (other, person), ("nobody", "nobody")] { backup.values[key(who, name)] = #"{"v":{"accessToken":"MADEUP-\#(whose)"}}"# }
        }
        try HarborBackup.decode(backup.encoded()).apply()
        try assertOwn("a changed file")
        for name in names { XCTAssertNil(defaults.data(forKey: key("nobody", name))) }

        // A file from the Mac is refused as a whole.
        var data: [String: String] = [:]
        for name in names { for who in [person, other] { data["harbor.\(name).v1.\(who)"] = #"{"accessToken":"MADEUP-mac"}"# } }
        let mac: [String: Any] = ["format": "harbor-backup", "version": 1, "app": "1.6.0", "createdAt": "2026-12-22T12:00:00Z", "data": data]
        XCTAssertThrowsError(try HarborBackup.decode(JSONSerialization.data(withJSONObject: mac)))
        try assertOwn("a file from the Mac")
    }

    /// Nobody leaves the list, not even for a moment (BUG 106).
    func testPeopleAddedSinceStay() throws {
        let settings = AppSettings.shared, since = settings.addProfile(name: "Since").id
        defer { settings.deleteProfile(id: since) }
        let before = settings.profiles
        var fewest = Int.max
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: nil) { _ in
            fewest = min(fewest, UserDefaults.standard.data(forKey: "harbor.profiles").map { (try? JSONDecoder().decode([Profile].self, from: $0))?.count ?? 0 } ?? 0)
        }
        defer { NotificationCenter.default.removeObserver(watch) }
        try file([said(person, "Me", kid: false)], [key("player.volume"): #"{"v":40}"#]).apply()
        XCTAssertEqual(settings.profiles.map(\.id), before.map(\.id))
        XCTAssertEqual(fewest, before.count, "as it is on the device, at every write")
    }

    /// A damaged list is refused before anything is written (BUG 107).
    func testADamagedListOfPeopleIsRefused() throws {
        let good = try JSONSerialization.jsonObject(with: file([said(person, "Me", kid: false)], [key("player.volume"): #"{"v":40}"#]).encoded()) as? [String: Any]
        let before = AppSettings.shared.profiles
        try put("player.volume", 90)
        for bad: Any? in [nil, [], "x", [["id": person]], [["name": "Me"]], [["id": 4, "name": "Me"]], NSNull()] {
            var file = try XCTUnwrap(good)
            file["people"] = bad
            XCTAssertThrowsError(try HarborBackup.decode(JSONSerialization.data(withJSONObject: file)).apply(), "\(String(describing: bad))")
        }
        XCTAssertEqual(AppSettings.shared.profiles, before)
        XCTAssertEqual(try held(key("player.volume")), ["v": 90] as NSDictionary)
    }
}

/// A device in the account, as far as its profiles go.
@MainActor
private final class SyncedHome: CloudHome {
    private let read: () -> [CloudProfile], change: (CloudProfile) -> Void
    init(_ read: @escaping () -> [CloudProfile], change: @escaping (CloudProfile) -> Void) { (self.read, self.change) = (read, change) }
    var profiles: [CloudProfile] { read() }
    var firstID: String { read()[0].id }
    var activeID: String { firstID }
    let ages = [3, 5, 7, 9, 12], firstCanBeKid = true, isSettling = false
    var asksWho = true
    func add(_ profile: CloudProfile) -> String? { nil }
    func update(_ profile: CloudProfile) { change(profile) }
    func remove(_ id: String) {}
    func openChoices() -> (book: LinkBook, table: LinkTable, allowed: (String) -> Bool)? { nil }
    func closeChoices(news: Bool) {}
    func openSealed() -> (book: LinkBook, table: LinkTable)? { nil }
    func closeSealed(news: Bool) {}
}

/// The one list of files the sync keeps at GitHub, on this machine only.
@MainActor
private final class PretendGists {
    private let listener: NWListener
    private var files: [String: String]?
    private var kept: [ObjectIdentifier: Data] = [:]
    private(set) var count = 0
    private var address = ""

    init() async throws {
        let way = NWParameters.tcp
        way.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: way)
        listener.newConnectionHandler = { [weak self] line in
            line.start(queue: .main)
            MainActor.assumeIsolated { self?.read(line, Data()) }
        }
        listener.start(queue: .main)
        for _ in 0..<200 where (listener.port?.rawValue ?? 0) == 0 { try await Task.sleep(for: .milliseconds(10)) }
        address = "http://127.0.0.1:\(try XCTUnwrap(listener.port).rawValue)"
    }
    func stop() { listener.cancel() }

    /// Signed in already. `as` starts again with what another one kept.
    func device(_ home: SyncedHome, as before: CloudSync? = nil) throws -> CloudSync {
        var data: Data? = before.flatMap { kept[ObjectIdentifier($0)] } ?? Data(#"{"account":{"login":"sam"},"map":{},"removed":[],"leftMain":false}"#.utf8)
        var mine: ObjectIdentifier?
        let made = CloudSync(home, github: try XCTUnwrap(CloudGitHub(pretend: address)), keeper: CloudKeeper(load: { data }, save: { [weak self] new in
            data = new
            MainActor.assumeIsolated { if let mine { self?.kept[mine] = new } }
        }, token: { "made-up" }, setToken: { _ in }))
        mine = ObjectIdentifier(made)
        XCTAssertTrue(made.isSignedIn)
        return made
    }
    /// When the first profile last changed.
    var time: Double { files?[CloudFile.rosterName].flatMap { LinkValue(data: Data($0.utf8)) }?["items"]?["profile|main"]?["at"]?.number ?? 0 }

    private func read(_ line: NWConnection, _ held: Data) {
        line.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [weak self] data, _, over, _ in
            MainActor.assumeIsolated {
                let all = held + (data ?? Data())
                guard let self else { return line.cancel() }
                guard let end = all.range(of: Data("\r\n\r\n".utf8)) else { return over ? line.cancel() : self.read(line, all) }
                let head = String(decoding: all[..<end.lowerBound], as: UTF8.self).components(separatedBy: "\r\n"), body = all[end.upperBound...]
                let long = head.first { $0.lowercased().hasPrefix("content-length:") }.flatMap { Int($0.dropFirst(15).trimmingCharacters(in: .whitespaces)) } ?? 0
                guard body.count >= long else { return over ? line.cancel() : self.read(line, all) }
                let answer = self.answer(head[0].components(separatedBy: " "), Data(body))
                line.send(content: Data("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: \(answer.count)\r\nConnection: close\r\n\r\n".utf8) + answer,
                          completion: .contentProcessed { _ in line.cancel() })
            }
        }
    }
    private func answer(_ asked: [String], _ body: Data) -> Data {
        if asked[0] != "GET" {
            if files == nil { count += 1 }
            for (name, file) in LinkValue(data: body)?["files"]?.object ?? [:] { files = (files ?? [:]).merging([name: file["content"]?.string ?? ""]) { $1 } }
        }
        let gist = files.map { LinkValue.object(["id": .string("one"), "created_at": .string("2026"), "files": .object($0.mapValues { .object(["content": .string($0)]) })]) }
        return (asked[1].hasPrefix("/gists?") ? .array(gist.map { [$0] } ?? []) : gist ?? .null).data
    }
}
