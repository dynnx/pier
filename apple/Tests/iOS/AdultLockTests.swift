@testable import Harbor
import UserNotifications
import XCTest

/// "Lock adult content" covers what is installed and what TMDB lists, also with "Hide adult content" off.
@MainActor
final class AdultLockTests: XCTestCase {
    private let settings = AppSettings.shared, parental = ParentalStore.shared, addons = AddonStore.shared
    private var held: (hide: Bool, key: String, lock: Bool)?

    private func addon(_ host: String, _ name: String, adult: Bool) throws -> Addon {
        let manifest = """
        {"id": "test.\(host)", "version": "1.0.0", "name": "\(name)", "types": ["movie"], "resources": ["catalog", "stream"],
         "catalogs": [{"type": "movie", "id": "all", "name": "All"}], "behaviorHints": {"adult": \(adult)}}
        """
        return Addon(transportUrl: "https://\(host).example/manifest.json", manifest: try JSONDecoder().decode(AddonManifest.self, from: Data(manifest.utf8)))
    }

    override func setUp() async throws {
        try XCTSkipIf(parental.hasPin, "Somebody's own PIN is set here.")
        // An unsigned build in the simulator can't keep anything in the Keychain, and so no PIN.
        let probe = "adultLockTests.probe", canKeep = Keychain.replace("1", for: probe)
        _ = Keychain.replace(nil, for: probe)
        try XCTSkipUnless(canKeep, "No Keychain here.")
        held = (settings.hideAdult, settings.tmdbKey, parental.lockAdultEnabled)
        settings.hideAdult = false
        settings.tmdbKey = "made-up"
        parental.lockAdultEnabled = true
    }
    override func tearDown() async throws {
        // Skipped: nothing was changed.
        guard let held else { return }
        TMDB.pretend = nil
        parental.removePin()
        settings.hideAdult = held.hide; settings.tmdbKey = held.key; parental.lockAdultEnabled = held.lock
    }

    func testAnInstalledAdultAddonIsNotUsedWhileLocked() throws {
        let plain = try addon("plain", "Plain", adult: false), adult = try addon("adult", "Other", adult: true)
        addons.add(plain); addons.add(adult)
        defer { addons.remove(plain); addons.remove(adult) }
        func rows() -> Set<String> { Set(addons.browsableCatalogs().map(\.addon.id)) }
        XCTAssertTrue(rows().isSuperset(of: [plain.id, adult.id]))

        XCTAssertTrue(parental.setPin("2468"))
        XCTAssertFalse(rows().contains(adult.id))
        XCTAssertFalse(addons.active.contains(adult))
        XCTAssertTrue(rows().contains(plain.id))
        XCTAssertTrue(addons.addons.contains(adult), "it stays in the list of what is installed")

        parental.removePin()
        XCTAssertTrue(rows().contains(adult.id))
    }

    /// A folder on Home with a list of each: the locked one isn't there, and nothing says what it was.
    func testAFolderOnHomeDoesNotNameALockedAddon() throws {
        let plain = try addon("plain", "Plain", adult: false), adult = try addon("adult", "Other", adult: true)
        addons.add(plain); addons.add(adult)
        defer { addons.remove(plain); addons.remove(adult) }
        func shelves(_ ids: String...) throws -> [HomeShelf] {
            let lists = ids.map { "{\"addonId\": \"\($0)\", \"type\": \"movie\", \"catalogId\": \"all\"}" }.joined(separator: ",")
            let json = "{\"id\": \"row\", \"title\": \"Row\", \"folders\": [{\"id\": \"f\", \"title\": \"Mine\", \"tileShape\": \"POSTER\", \"catalogSources\": [\(lists)]}]}"
            return HomeShelf.all(try XCTUnwrap(HomeSource.parse(json).first?.folders.first))
        }
        XCTAssertEqual(try shelves("test.plain", "test.adult").count, 2)

        XCTAssertTrue(parental.setPin("2468"))
        let both = try shelves("test.plain", "test.adult")
        XCTAssertEqual(both.count, 1)
        if case .catalog(let ref)? = both.first?.content { XCTAssertEqual(ref.addon.id, plain.id) } else { XCTFail("\(both)") }
        let alone = try shelves("test.adult")
        XCTAssertEqual(alone.map(\.title), ["Mine"])
        if case .missing(let why)? = alone.first?.content { XCTAssertFalse(why.contains("test.adult") || why.contains("installed"), why) } else { XCTFail("\(alone)") }
        // One that really isn't here is still named.
        if case .missing(let why)? = try shelves("test.nobody").first?.content { XCTAssertTrue(why.contains("test.nobody")) } else { XCTFail("no reason") }
    }

    func testAnActorsPageLeavesAdultTitlesOutWhileLocked() async throws {
        let rows: [[String: Any]] = [
            ["id": 1, "media_type": "movie", "title": "Plain", "poster_path": "/a.jpg", "vote_count": 5, "adult": false],
            ["id": 2, "media_type": "movie", "title": "Adult", "poster_path": "/b.jpg", "vote_count": 9, "adult": true]]
        TMDB.pretend = { path in
            path.hasPrefix("/person") ? ["name": "Somebody", "known_for_department": "Acting", "combined_credits": ["cast": rows]]
                : path.hasPrefix("/collection") ? ["name": "Several", "parts": rows] : ["results": rows]
        }
        let id = Int.random(in: 1_000_000_000..<2_000_000_000)
        func titles() async -> [[String]] {
            [await TMDB.person(id: id)?.knownFor.map(\.name) ?? [], await TMDB.collection(id: id)?.parts.map(\.name).sorted() ?? [],
             await TMDB.list("/trending/all/day").map(\.name).sorted(), await TMDB.discover(providerId: 8, type: "movie").map(\.name).sorted()]
        }
        let open = await titles()
        XCTAssertEqual(open.map(\.count), [2, 2, 2, 2])

        // Also what was already looked up before the lock.
        XCTAssertTrue(parental.setPin("2468"))
        let locked = await titles()
        XCTAssertEqual(locked, Array(repeating: ["Plain"], count: 4))
    }
}

/// With a child's profile open adult titles are hidden and nothing marked 18+ is asked, whatever is saved in the profile
/// and without a PIN (BUG 970, 971).
@MainActor
final class ChildAdultTests: XCTestCase {
    private var profiles: ProfileStore { .shared }
    private var before = "", made: [String] = [], server: LocalServer!
    private let asked = Asked()
    /// Who was asked, by the first part of the address. Not the look for a newer version, which every installed add-on gets.
    final class Asked: @unchecked Sendable {
        private let lock = NSLock()
        private var names: Set<String> = []
        func add(_ path: String) { if !path.hasSuffix("/manifest.json") { lock.withLock { _ = names.insert(path.split(separator: "/").first.map(String.init) ?? "") } } }
        func take() -> Set<String> { lock.withLock { defer { names = [] }; return names } }
    }

    override func setUp() async throws {
        try XCTSkipIf(ParentalStore.shared.locksAdult || profiles.hasGrownUpPin, "Somebody's own PIN is set here.")
        server = try await LocalServer { [asked] request in
            asked.add(request.path)
            let who = request.path.split(separator: "/").first ?? ""
            return (200, "{\"streams\": [{\"name\": \"\(who)\", \"title\": \"Made.Up.2020.1080p.WEB-DL\", \"url\": \"http://127.0.0.1:9/\(who).mp4\"}], \"subtitles\": [], \"metas\": [{\"id\": \"\(who)1\", \"type\": \"movie\", \"name\": \"\(who)\"}]}")
        }
        before = profiles.activeID
        // A grown-up of its own, so nothing of whoever uses this device changes.
        open(add("Ann"))
        // The app behind the tests shows its welcome then, not Home. Home asks too, and what it had asked for the grown-up could
        // arrive a moment after the child came, among the questions counted for the child.
        AppSettings.shared.hasOnboarded = false
        // Until Home has really left: it would still ask the add-ons put in below.
        try await Task.sleep(for: .milliseconds(200))
        AppSettings.shared.hideAdult = false
        for addon in AddonStore.shared.addons { AddonStore.shared.remove(addon) }
        AddonStore.shared.add(try addon("plain", adult: false))
        AddonStore.shared.add(try addon("adult", adult: true))
        try extensions()
        XCTAssertTrue(ParentalStore.shared.allowsAdult)
        // The app behind the first test may still be starting and asks them once, for the grown-up. That comes before what is counted here.
        try await Task.sleep(for: .milliseconds(400))
    }
    override func tearDown() async throws {
        guard !before.isEmpty else { return }
        profiles.switchTo(before, parent: true)
        for id in made { profiles.delete(id) }
        (before, made) = ("", [])
        server.stop()
    }

    private func add(_ name: String, kid: Bool = false) -> String {
        let id = profiles.add(Profile(id: "", name: name, kid: kid ? KidSettings() : nil)).id
        made.append(id)
        return id
    }
    private func open(_ id: String) {
        profiles.switchTo(id, parent: true)
        XCTAssertEqual(profiles.activeID, id)
    }
    private func addon(_ name: String, adult: Bool) throws -> Addon {
        let manifest = """
        {"id": "test.\(name)", "version": "1.0.0", "name": "\(name)", "types": ["movie"], "resources": ["catalog", "stream", "subtitles"],
         "catalogs": [{"type": "movie", "id": "all", "name": "All", "extra": [{"name": "search"}]}, {"type": "only\(name)", "id": "all"}], "behaviorHints": {"adult": \(adult)}}
        """
        return Addon(transportUrl: server.root + "/\(name)/manifest.json", manifest: try JSONDecoder().decode(AddonManifest.self, from: Data(manifest.utf8)))
    }
    /// One extension from another app marked 18+, in the open profile.
    private func extensions() throws {
        let entry = ForeignEntry(format: "nuvio", id: "made.up", name: "Other", version: "1", lang: [], types: ["movie"], animeOnly: false, nsfw: true, fields: [])
        try JSONEncoder().encode([ForeignAddon(entry: entry, fields: [])]).write(to: Storage.url(ProfileSpace.current.file(ForeignAddons.file)))
        ForeignAddons.useActiveProfile()
    }
    private let film = MetaItem(id: "tt0000901", type: "movie", name: "Made Up")

    /// Asks the way the list of streams does, and lets the best one start by itself.
    private func sources() async -> (asked: Set<String>, shown: Set<String>, count: Int, auto: String?) {
        _ = asked.take()
        let model = StreamPickerModel(meta: film, video: nil)
        await model.load()
        let pick = await model.autoPick()
        return (asked.take(), Set(model.ranked.all.map(\.stream.addonName)), model.total, pick?.stream.addonName)
    }
    private func all() -> [CatalogRef] {
        let store = AddonStore.shared
        return (store.browsableCatalogs() + store.discoverCatalogs(type: "movie") + store.searchCatalogs()).filter { $0.addon.manifest.id.hasPrefix("test.") }
    }
    /// Who is named by the rows of Home, Discover's lists and the search, and who is asked by them.
    private func rows() async -> (named: Set<String>, asked: Set<String>) {
        _ = asked.take()
        let refs = all()
        for ref in refs { _ = try? await AddonStore.shared.catalog(ref, search: ref.catalog.supports("search") ? "made" : nil) }
        let search = SearchModel()
        search.queryChanged("made up")
        for _ in 0..<100 where search.phase != .finished { try? await Task.sleep(for: .milliseconds(50)) }
        return (Set(refs.map(\.addon.manifest.name)), asked.take())
    }
    private func holdsRow() async -> [MetaItem] {
        guard let adult = try? addon("adult", adult: true) else { return [] }
        return (try? await AddonStore.shared.catalog(CatalogRef(addon: adult, catalog: adult.manifest.catalogs[0]))) ?? []
    }
    private func folder() throws -> [String] {
        let lists = ["test.plain", "test.adult"].map { "{\"addonId\": \"\($0)\", \"type\": \"movie\", \"catalogId\": \"all\"}" }.joined(separator: ",")
        let json = "{\"id\": \"row\", \"title\": \"Row\", \"folders\": [{\"id\": \"f\", \"title\": \"Mine\", \"tileShape\": \"POSTER\", \"catalogSources\": [\(lists)]}]}"
        return HomeShelf.all(try XCTUnwrap(HomeSource.parse(json).first?.folders.first)).compactMap { if case .catalog(let ref) = $0.content { ref.addon.manifest.name } else { nil } }
    }
    private func checkChild(_ what: String, line: UInt = #line) async throws {
        XCTAssertTrue(KidsGate.isActive, what, line: line)
        XCTAssertFalse(ParentalStore.shared.allowsAdult, "adult titles are hidden: " + what, line: line)
        XCTAssertEqual(TMDB.allowed([["id": 1, "adult": true], ["id": 2]]).count, 1, what, line: line)
        XCTAssertTrue(ForeignAddons.shared.usable(.streams).isEmpty, what, line: line)
        // The same two are there, whoever put them there.
        for one in [try addon("plain", adult: false), try addon("adult", adult: true)] where !AddonStore.shared.addons.contains(where: { $0.id == one.id }) { AddonStore.shared.add(one) }
        let rows = await rows()
        XCTAssertEqual(rows.named, ["plain"], "rows, Discover, search: " + what, line: line)
        XCTAssertEqual(rows.asked, ["plain"], "rows, Discover, search: " + what, line: line)
        XCTAssertFalse(AddonStore.shared.catalogTypes.contains("onlyadult"), what, line: line)
        // A row somebody still holds, and a folder put on Home by hand.
        let held = await holdsRow()
        XCTAssertTrue(held.isEmpty, "a row from before: " + what, line: line)
        XCTAssertEqual(try folder(), ["plain"], "a folder on Home: " + what, line: line)
        let found = await sources()
        XCTAssertEqual(found.asked, ["plain"], what, line: line)
        XCTAssertEqual(found.shown, ["plain"], what, line: line)
        XCTAssertEqual(found.auto, "plain", what, line: line)
        // Only the marked one: nothing is asked, and nothing starts.
        AddonStore.shared.addons.filter { !$0.manifest.isAdult }.forEach(AddonStore.shared.remove)
        let alone = await sources()
        XCTAssertFalse(alone.asked.contains("adult"), what, line: line)
        XCTAssertNil(alone.auto, what, line: line)
    }

    func testAGrownUpSeesNoDifference() async throws {
        let open = await sources()
        XCTAssertTrue(open.asked.isSuperset(of: ["plain", "adult"]))
        XCTAssertTrue(open.shown.isSuperset(of: ["plain", "adult"]))
        XCTAssertEqual(ForeignAddons.shared.usable(.streams).count, 1)
        AppSettings.shared.hideAdult = true
        XCTAssertFalse(ParentalStore.shared.allowsAdult)
        let rows = await rows(), held = await holdsRow()
        XCTAssertEqual(rows.named, ["plain", "adult"])
        XCTAssertEqual(rows.asked, ["plain", "adult"])
        XCTAssertFalse(held.isEmpty)
        XCTAssertEqual(try folder(), ["plain", "adult"])
        let hidden = await sources()
        XCTAssertTrue(hidden.asked.isSuperset(of: ["plain", "adult"]), "what a grown-up installed is asked, as before")
    }
    /// Made while a grown-up with adult titles allowed is open, so that is saved in the child's profile.
    func testAChildMadeFromAGrownUpsProfile() async throws {
        let kim = add("Kim", kid: true)
        open(kim)
        XCTAssertFalse(AppSettings.shared.hideAdult, "what is saved stays as it is")
        try await checkChild("made here")
    }
    func testAfterARestart() async throws {
        open(add("Kim", kid: true))
        // What a start does: every store reads what is saved.
        AppSettings.useActiveProfile(); AddonStore.useActiveProfile(); ForeignAddons.useActiveProfile()
        try await checkChild("after a restart")
    }
    func testAChildWithTheFilterOn() async throws {
        AppSettings.shared.hideAdult = true
        open(add("Kim", kid: true))
        XCTAssertTrue(AppSettings.shared.hideAdult)
        try await checkChild("filter on")
    }
    func testAChildFromAnotherDevice() async throws {
        let id = try XCTUnwrap(PhoneCloudHome.shared.add(CloudProfile(id: "", name: "Kim", color: 0, avatar: "face.smiling", age: 7)))
        made.append(id)
        open(id)
        try await checkChild("arrived")
        // Whatever comes in later, by sync or from a backup.
        AppSettings.shared.hideAdult = false
        AddonStore.shared.add(try addon("plain", adult: false))
        try await checkChild("set later")
    }
    /// A grown-up's reminder names a show, and iOS would say it while the child has the phone.
    func testAGrownUpsRemindersDontWaitForTheChild() async throws {
        let store = NotificationsStore.shared, held = HeldAlerts(), key = "notifications.enabled"
        // Offline, so nothing but the change of person touches the queue, and nothing can be asked for again.
        let was = (OfflineMode.shared.isForced, store.isEnabled, UserDefaults.standard.object(forKey: key))
        OfflineMode.shared.isForced = true
        store.pretendEnabled(true)
        store.queue = held
        defer {
            store.queue = nil
            store.pretendEnabled(was.1)
            UserDefaults.standard.set(was.2, forKey: key)
            OfflineMode.shared.isForced = was.0
        }
        func alert(_ id: String, _ year: Int? = nil) async throws {
            let trigger = year.map { UNCalendarNotificationTrigger(dateMatching: DateComponents(year: $0, month: 1, day: 1), repeats: false) }
            try await held.add(UNNotificationRequest(identifier: id, content: UNMutableNotificationContent(), trigger: trigger))
        }
        try await alert("harbor.episode.tt1.1", 2090); try await alert("harbor.live.1")
        try await alert("harbor.episode.tt1.0", 2020)
        let bob = add("Bob"), kim = add("Kim", kid: true), leo = add("Leo", kid: true)
        func wait() async throws { try await Task.sleep(for: .milliseconds(300)) }
        let all = ["harbor.episode.tt1.0", "harbor.episode.tt1.1", "harbor.live.1"]
        open(bob); try await wait()
        XCTAssertEqual(held.ids, all, "another grown-up: the next look at the calendar sorts it out")
        open(kim); try await wait()
        XCTAssertEqual(held.ids, ["harbor.live.1"], "a child")
        try await alert("harbor.episode.kim.1", 2090)
        open(leo); try await wait()
        XCTAssertEqual(held.ids, ["harbor.live.1"], "the next child")
        open(bob); try await wait()
        XCTAssertEqual(held.ids, ["harbor.episode.tt1.1", "harbor.live.1"], "the grown-up again, without what is over")
        open(kim); open(bob); open(kim); try await wait()
        XCTAssertEqual(held.ids, ["harbor.live.1"], "to and fro")
        open(bob); try await wait()
        XCTAssertEqual(held.ids, ["harbor.episode.tt1.1", "harbor.live.1"])
        // The open profile is made a child's, here or on another device.
        var changed = profiles.active
        changed.kid = KidSettings()
        profiles.update(changed); try await wait()
        XCTAssertTrue(KidsGate.isActive)
        XCTAssertEqual(held.ids, ["harbor.live.1"], "made a child's")
        changed.kid = nil
        profiles.update(changed); try await wait()
        XCTAssertEqual(held.ids, ["harbor.episode.tt1.1", "harbor.live.1"], "and a grown-up again")
    }
    /// What the marked add-on said about a show isn't used for reminders of a child.
    func testWhatWasSaidAboutAShowIsForgotten() async throws {
        let calendar = CalendarModel.shared
        AddonStore.shared.pretendMeta(MetaItem(id: "adult:1", type: "series", name: "Adult show"))
        XCTAssertNotNil(AddonStore.shared.cachedMeta(type: "series", id: "adult:1"))
        var ann = profiles.active
        ann.kid = KidSettings()
        profiles.update(ann)
        XCTAssertNil(AddonStore.shared.cachedMeta(type: "series", id: "adult:1"))
        XCTAssertFalse(CalendarModel.shared === calendar)
    }
    /// The same for what it only says once the profile is a child's.
    func testALateAnswerAboutAShowIsntKept() async throws {
        let slow = try await LocalServer { _ in
            try? await Task.sleep(for: .milliseconds(400))
            return (200, #"{"meta": {"id": "late:1", "type": "series", "name": "Adult show", "description": "x"}}"#)
        }
        defer { slow.stop() }
        let manifest = #"{"id": "test.late", "version": "1.0.0", "name": "late", "types": ["series"], "resources": ["meta"], "idPrefixes": ["late:"], "catalogs": [], "behaviorHints": {"adult": true}}"#
        AddonStore.shared.add(Addon(transportUrl: slow.root + "/late/manifest.json", manifest: try JSONDecoder().decode(AddonManifest.self, from: Data(manifest.utf8))))
        let control = await AddonStore.shared.meta(type: "series", id: "late:1")
        XCTAssertNotNil(control, "the control: a grown-up gets it")
        let asked = Task { await AddonStore.shared.meta(type: "series", id: "late:1", forceRefresh: true) }
        try await Task.sleep(for: .milliseconds(100))
        var ann = profiles.active
        ann.kid = KidSettings()
        profiles.update(ann)
        let late = await asked.value
        XCTAssertNil(late)
        XCTAssertNil(AddonStore.shared.cachedMeta(type: "series", id: "late:1"))
    }
    /// At once, without opening it again.
    func testAGrownUpsProfileMadeAChilds() async throws {
        let list = gridKey("list")
        var ann = profiles.active
        ann.kid = KidSettings()
        profiles.update(ann)
        XCTAssertNotEqual(gridKey("list"), list, "a list that is open is asked for again")
        try await checkChild("made a child's")
        ann.kid = nil
        profiles.update(ann)
        XCTAssertTrue(ParentalStore.shared.allowsAdult, "and a grown-up again")
        XCTAssertEqual(AddonStore.shared.active.count, AddonStore.shared.addons.count)
    }
}
