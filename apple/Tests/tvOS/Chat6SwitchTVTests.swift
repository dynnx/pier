import XCTest
@testable import Harbor

/// Somebody without trackers comes before somebody with them (BUG 243), a playlist download that is stopped (BUG 238), and
/// planned recordings that come back with a real backup (BUG 237).
@MainActor
final class Chat6SwitchTVTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var store: IPTVStore { .shared }
    private var before = "", mine: [String] = []
    private var server: PlaylistServer!
    private let list = "pl-test-chat6"

    override func setUp() async throws {
        before = settings.activeProfileID
        server = try await PlaylistServer.start()
    }
    override func tearDown() async throws {
        server.stop()
        settings.switchProfile(to: before)
        for id in mine { settings.deleteProfile(id: id) }
        try await Task.sleep(for: .milliseconds(300))
        DiskCache.data.remove(IPTVDiskFormat.channelsKey(list))
    }

    // MARK: BUG 243

    /// The first one has no tracker: only the next episodes are looked up. The next one, picked during that, still gets a sync.
    func testWhoIsPickedWhileSomebodyWithoutTrackersIsLookedUpGetsASync() async throws {
        let home = LibraryStore.shared, library = TrackerLibrary(), was = settings.value(.traktSession, of: before)
        try XCTSkipIf(TraktAPI.session != nil || SimklAPI.session != nil)
        let id = "tt9995\(Int.random(in: 1000...9999))"
        defer {
            settings.set(.traktSession, was, of: before)
            home.mirror.take(id, from: StremioLibraryMirror())
            home.changed()
        }
        var record = StremioLibraryItem(id: id, type: "series", name: "Made-up Show", removed: false, temp: false,
                                        now: StremioDate.string(Date(timeIntervalSinceNow: -86_400)))
        record.state.lastWatched = record.mtime
        (record.state.videoID, record.state.flaggedWatched, record.state.timesWatched) = ("\(id):1:2", 1, 1)
        home.mirror.items[id] = record
        home.changed()

        library.load()
        var looked = 0, asked = 0
        library.askSimkl = { _ in }
        library.askTrakt = { _ in asked += 1 }
        library.episodes = { item in
            guard item.id == id else { return [] }
            looked += 1
            guard looked == 1 else { return [] }
            // What picking somebody with Trakt does.
            self.settings.set(.traktSession, TraktSession(accessToken: "made-up", refreshToken: "made-up", createdAt: Date().timeIntervalSince1970,
                                                          expiresIn: 90 * 86400, username: "ben"), of: self.before)
            library.load()
            await library.sync()
            return []
        }
        await library.sync()
        XCTAssertEqual(looked, 1, "the look-up is what this is about")
        XCTAssertEqual(asked, 1, "the next person's trackers were never asked")
        XCTAssertFalse(library.isSyncing)
    }

    // MARK: BUG 237

    /// Through the app's own backup: made, planned ones taken away, restored. Nobody reloads the scheduler by hand.
    func testPlannedRecordingsComeBackWithARealBackup() throws {
        let scheduler = LiveRecordingScheduler.shared, defaults = UserDefaults.standard, domain = Bundle.main.bundleIdentifier ?? ""
        let all = defaults.persistentDomain(forName: domain) ?? [:]
        defer {
            defaults.setPersistentDomain(all, forName: domain)
            settings.cache = [:]
            NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
        }
        scheduler.install()
        let start = Date() + 5 * 86400
        let channel = IPTVFavorite(IPTVChannel(id: "pl-1::a::#1", tvgID: nil, name: "A", logo: nil, group: nil, url: "http://127.0.0.1:9/a"))
        let plan = LivePlannedRecording(show: LiveShow(channel: channel, title: "Restored", start: start, end: start + 3600), headers: [:], padBefore: 0, padAfter: 0)
        settings[.livePlannedRecordings] = [plan]
        let code = HarborBackup.newCode()
        var backup = try HarborBackup.decode(HarborBackup.current(code: code).encoded())
        try backup.unlock(code)
        settings[.livePlannedRecordings] = []
        scheduler.reload()
        XCTAssertEqual(scheduler.planned, [])
        try backup.apply()
        XCTAssertEqual(scheduler.planned.map(\.id), [plan.id])
        // What is planned next doesn't throw the restored one away.
        XCTAssertEqual(settings[.livePlannedRecordings].map(\.id), [plan.id])
    }

    // MARK: BUG 238

    private func file(_ names: [String]) -> String {
        "#EXTM3U\n" + names.map { "#EXTINF:-1 tvg-id=\"\($0).tv\",\($0)\nhttp://tv.example/\($0).ts\n" }.joined()
    }
    private var saved: [String]? {
        DiskCache.data.read(IPTVDiskFormat.channelsKey(list)).flatMap { IPTVDiskFormat.decodeChannels($0) }?.channels.map(\.name)
    }
    private func wait(_ what: String, _ check: () -> Bool) async throws {
        for _ in 0..<200 where !check() { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertTrue(check(), what)
    }
    private func start(_ name: String) {
        var playlist = IPTVPlaylist(id: list, name: "Test", url: server.address)
        playlist.epgHeaderChecked = true
        let id = settings.addProfile(name: name).id
        mine.append(id)
        settings.set(.iptvPlaylists, [playlist], of: id)
        settings.switchProfile(to: id)
        store.start()
    }

    func testAStoppedDownloadWritesNothing() async throws {
        let ben = settings.addProfile(name: "Ben").id
        mine.append(ben)
        (server.body, server.delay) = (file(["Old"]), 1.5)
        start("Anna")
        try await wait("it is being downloaded") { server.asked > 0 }
        settings.switchProfile(to: ben)
        try await Task.sleep(for: .seconds(3))
        XCTAssertNil(saved, "the stopped one was written after all")
        XCTAssertFalse(store.hasLoaded(list))
    }

    /// Refreshed by hand while a slow one is out. The slow one answers last, with other channels.
    func testTheLateAnswerOfAStoppedDownloadDoesNotReplaceTheNewOne() async throws {
        (server.body, server.delay) = (file(["Old"]), 2)
        start("Anna")
        try await wait("it is being downloaded") { server.asked > 0 }
        (server.body, server.delay) = (file(["New", "Newer"]), 0)
        await store.refresh(list)
        XCTAssertEqual(server.asked, 2)
        XCTAssertEqual(saved, ["New", "Newer"])
        server.body = file(["Old"])
        try await Task.sleep(for: .seconds(3))
        XCTAssertEqual(saved, ["New", "Newer"])
        XCTAssertEqual(store.liveChannels(of: list).map(\.name), ["New", "Newer"])
    }

    /// Stopping one must not keep the next from starting.
    func testAStoppedDownloadStartsAgainForThePersonWhoComesBack() async throws {
        let ben = settings.addProfile(name: "Ben").id
        mine.append(ben)
        (server.body, server.delay) = (file(["One"]), 1)
        start("Anna")
        let anna = settings.activeProfileID
        try await wait("it is being downloaded") { server.asked > 0 }
        settings.switchProfile(to: ben)
        try await Task.sleep(for: .milliseconds(200))
        settings.switchProfile(to: anna)
        try await wait("read") { store.liveChannels(of: list).map(\.name) == ["One"] }
        XCTAssertEqual(server.asked, 2)
        XCTAssertEqual(saved, ["One"])
    }
}
