import XCTest
@testable import Harbor

/// An update with saved data. `testWrite` runs inside the OLD app (1.5.0 e9633fd9b, 1.6.0) and saves through that app's own stores;
/// `testRead` runs inside the new app installed over it, twice, each a new start. BUG 657 is shown on the way: in the old app an
/// iPhone of a deleted profile is given the open person's lists, in the new one it has to pair again.
/// Never part of a whole suite: skipped unless CHAT6_UPDATE is set (TEST_RUNNER_CHAT6_UPDATE=1 for xcodebuild).
@MainActor
final class Chat6UpdateTVTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var library: LibraryStore { .shared }
    private let film = MediaItem(id: "tt9990001", type: .movie, title: "Made-up Film")
    private let show = MediaItem(id: "tt9990002", type: .series, title: "Made-up Show")
    private let half = MediaItem(id: "tt9990003", type: .movie, title: "Half Seen")
    private let theirs = MediaItem(id: "tt9990004", type: .movie, title: "Theirs")
    private var episodes: [Episode] { (1...6).map { Episode(id: "tt9990002:1:\($0)", title: "", season: 1, number: $0) } }
    private let manga = MangaSummary(id: "made-up-manga", title: "Made-up Manga")
    private func chapter(_ n: Int) -> MangaChapter { MangaChapter(id: "made-up-chapter-\(n)", number: "\(n)", title: nil, pages: 20, language: "en") }
    private var caches: URL { FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0] }
    private var snapshot: URL { caches.appendingPathComponent("chat6-update.plist") }

    private func open(_ id: String) async throws {
        settings.switchProfile(to: id)
        for _ in 0..<100 where !library.file.hasPrefix(id) { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertTrue(library.file.hasPrefix(id))
        // The sync answers "busy" until the stores have followed.
        try await Task.sleep(for: .seconds(2.5))
    }
    private func pair(_ id: String, _ profile: String) -> String { RemoteDevices.add(id: id, name: "Made-up iPhone", profile: profile, key: "made-up") }
    private func ask(_ token: String) throws -> (status: Int, items: LinkValue?, error: String?) {
        let device = try XCTUnwrap(RemoteDevices.device(token: token), "the pairing itself is still known")
        let answer = RemoteSync.shared.answer(LinkValue.object(["v": .number(1), "items": .object([:])]).data, from: device)
        let body = LinkValue(data: answer.body)
        return (answer.status, body?["items"], body?["error"]?.string)
    }
    private func vault(_ token: String) async throws -> Int {
        let device = try XCTUnwrap(RemoteDevices.device(token: token))
        return await RemoteSync.shared.vault(PhoneLinkHTTPRequest(method: .get, path: "/remote/v1/vault", query: [:], headers: [:], body: Data()), from: device).status
    }
    private func names(_ text: String) -> Bool { text.contains("tt9990001") }

    private var stored: [String: Any] { UserDefaults.standard.persistentDomain(forName: Bundle.main.bundleIdentifier!) ?? [:] }
    private var files: [String: Data] {
        var found: [String: Data] = [:]
        for folder in ["harbor-data", "harbor-subling"] {
            let base = caches.appendingPathComponent(folder)
            for case let url as URL in FileManager.default.enumerator(at: base, includingPropertiesForKeys: nil) ?? FileManager.DirectoryEnumerator() where !url.hasDirectoryPath {
                found[folder + "/" + url.path.components(separatedBy: folder + "/").last!] = try? Data(contentsOf: url)
            }
        }
        return found
    }

    override func setUp() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["CHAT6_UPDATE"] == "1", "only for the update from an older version")
    }

    // MARK: In the old app

    func testWrite() async throws {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
        XCTAssertFalse(FileManager.default.fileExists(atPath: snapshot.path), "this app must be freshly installed")
        AppGates.isPastGates = true
        RemoteSync.shared.install()

        // Four people: one with a PIN, a child, one who will be deleted, and one with a Stremio sign-in.
        let me = settings.activeProfileID
        var mine = settings.activeProfile
        mine.name = "Grown-up"; mine.pin = "4821"; mine.colorIndex = 3
        settings.updateProfile(mine)
        let child = settings.addProfile(name: "Child", isKid: true).id
        let gone = settings.addProfile(name: "Gone").id
        let other = settings.addProfile(name: "Other").id

        try await open(other)
        settings[.stremioSession] = StremioSession(authKey: "made-up-update", user: StremioUser(id: "made-up-update", email: "update@example.com"))
        try await Task.sleep(for: .seconds(1))
        library.add(theirs)
        library.saveProgress(item: half, episode: nil, position: 1200, duration: 6000, isFinal: true)
        library.saveNow()

        try await open(child)
        library.add(theirs)
        library.saveNow()

        try await open(me)
        library.add(film); library.add(show)
        library.registerEpisodes(for: show, episodes: episodes)
        library.markWatched(item: show, episode: episodes[0], watched: true)
        library.markWatched(item: show, episode: episodes[1], watched: true)
        library.saveProgress(item: show, episode: episodes[2], position: 600, duration: 2400, isFinal: true, episodes: episodes)
        library.saveProgress(item: half, episode: nil, position: 3000, duration: 6000, isFinal: true)
        library.markWatched(item: theirs, episode: nil, watched: true)
        library.saveNow()
        _ = CustomListsStore.shared.create(name: "Made-up list", adding: film)
        MangaLibraryStore.shared.setFollowing(manga, true)
        MangaLibraryStore.shared.setRead(chapter(1), of: manga, true, push: false)
        MangaLibraryStore.shared.record(manga: manga, chapter: chapter(2), page: 7, totalPages: 20)
        MangaLibraryStore.shared.flush()
        let list = IPTVStore.shared.addPlaylist(.m3u(name: "Made-up channels", url: "http://127.0.0.1:9/list.m3u"))
        IPTVStore.shared.toggleFavorite(IPTVChannel(id: list.id + "::made-up::#1", tvgID: "made-up", name: "Made-up channel", logo: nil, group: "News", url: "http://127.0.0.1:9/a"))
        try OwnServers.save(OwnServer(id: "made-up-server", kind: .komga, name: "Made-up server", base: "http://127.0.0.1:9", username: "someone"), secret: OwnServerSecret(password: "made-up-password"))
        XCTAssertEqual(OwnServerSecrets.read("made-up-server")?.password, "made-up-password", "this build has a Keychain")
        SublingSecrets.keychain.write("sync.\(me)", #"{"token":"made-up-token"}"#)

        // Phones: this person's, the other's, and two of the profile that goes.
        let phones = ["mine": pair("made-up-mine", me), "other": pair("made-up-other", other), "asked": pair("made-up-asked", gone), "silent": pair("made-up-silent", gone)]
        XCTAssertEqual(try ask(phones["mine"]!).status, 200)
        XCTAssertEqual(try ask(phones["other"]!).status, 409)
        XCTAssertEqual(try ask(phones["asked"]!).status, 409, "its profile is still there")
        settings.deleteProfile(id: gone)
        // BUG 657 as it is in the old app: the open person's lists, without asking.
        let leaked = try ask(phones["asked"]!)
        print("UPDATE \(version) old app, phone of a deleted profile: \(leaked.status), the open person's list in it: \(names("\(String(describing: leaked.items))"))")
        XCTAssertEqual(leaked.status, 200, "the old app keeps the pairing")
        XCTAssertTrue(names("\(String(describing: leaked.items))"), "and hands over the open person's list")
        let keys = try await vault(phones["silent"]!)
        print("UPDATE \(version) old app, its keys: \(keys)")
        XCTAssertEqual(keys, 200, "the keys too")

        try await Task.sleep(for: .seconds(6))
        library.saveNow()
        let held: [String: Any] = ["version": version, "me": me, "child": child, "other": other, "phones": phones, "stored": stored, "files": files]
        try PropertyListSerialization.data(fromPropertyList: held, format: .binary, options: 0).write(to: snapshot)
        UserDefaults.standard.synchronize()
        print("UPDATE \(version) written: \(stored.count) settings, \(files.count) files")
    }

    // MARK: In the new app

    func testRead() async throws {
        let held = try XCTUnwrap(PropertyListSerialization.propertyList(from: Data(contentsOf: snapshot), format: nil) as? [String: Any])
        let version = held["version"] as! String, me = held["me"] as! String, child = held["child"] as! String, other = held["other"] as! String
        let phones = held["phones"] as! [String: String]
        compare(held, version)

        XCTAssertEqual(settings.profiles.map(\.name), ["Grown-up", "Child", "Other"])
        XCTAssertEqual(settings.activeProfileID, me)
        XCTAssertEqual(settings.activeProfile.pin, "4821"); XCTAssertEqual(settings.activeProfile.colorIndex, 3)
        XCTAssertEqual(settings.profiles.first { $0.id == child }?.isKid, true)

        AppGates.isPastGates = true
        RemoteSync.shared.install()
        try await open(other)
        XCTAssertEqual(settings[.stremioSession].authKey, "made-up-update")
        XCTAssertTrue(library.isInLibrary(theirs)); XCTAssertFalse(library.isInLibrary(film))
        XCTAssertEqual(library.progress(for: half, episodeID: nil)?.position ?? 0, 1200, accuracy: 1)
        try await open(child)
        XCTAssertTrue(library.isInLibrary(theirs)); XCTAssertFalse(library.isInLibrary(film))
        try await open(me)
        XCTAssertTrue(library.isInLibrary(film)); XCTAssertTrue(library.isInLibrary(show)); XCTAssertFalse(library.isInLibrary(theirs))
        XCTAssertEqual(library.watchedVideoIDs(for: show), ["tt9990002:1:1", "tt9990002:1:2"])
        XCTAssertTrue(library.isWatched(item: theirs, episode: nil))
        XCTAssertEqual(library.progress(for: show, episodeID: "tt9990002:1:3")?.position ?? 0, 600, accuracy: 1)
        XCTAssertEqual(library.progress(for: half, episodeID: nil)?.position ?? 0, 3000, accuracy: 1)
        XCTAssertEqual(Set(library.own.continueWatching.map(\.item.id)), ["tt9990002", "tt9990003"])
        XCTAssertEqual(CustomListsStore.shared.lists.first { $0.name == "Made-up list" }?.items.map(\.id), ["tt9990001"])
        XCTAssertTrue(MangaLibraryStore.shared.isFollowing(manga.id))
        XCTAssertTrue(MangaLibraryStore.shared.isMarkedHere(chapter(1), in: manga.id))
        XCTAssertEqual(MangaLibraryStore.shared.progress(for: manga.id)?.page, 7)
        XCTAssertEqual(IPTVStore.shared.playlists.map(\.name), ["Made-up channels"])
        XCTAssertEqual(IPTVStore.shared.favorites.count, 1)
        XCTAssertEqual(OwnServers.all.map(\.name), ["Made-up server"])
        XCTAssertEqual(OwnServerSecrets.read("made-up-server")?.password, "made-up-password")
        XCTAssertEqual(SublingSecrets.keychain.read("sync.\(me)"), #"{"token":"made-up-token"}"#)

        // The phones after the update.
        XCTAssertEqual(try ask(phones["mine"]!).status, 200); XCTAssertEqual(try ask(phones["other"]!).status, 409)
        let silent = try ask(phones["silent"]!)
        print("UPDATE \(version) new app, phone of a deleted profile: \(silent.status) \(silent.error ?? "")")
        XCTAssertEqual(silent.status, 401); XCTAssertEqual(silent.error, "pair"); XCTAssertNil(silent.items)
        let keys = try await vault(phones["silent"]!)
        XCTAssertEqual(keys, 401)
        // One that had asked in the old app was written down as the open person's there; the new app can't tell. Only noted.
        // BUG 705: what it still gets, so the limit is known exactly.
        let moved = try ask(phones["asked"]!)
        let movedKeys = try await vault(phones["asked"]!)
        print("UPDATE \(version) new app, phone that had already asked in the old app, person open: \(moved.status) \(moved.error ?? ""), this person's list in it: \(names("\(String(describing: moved.items))")), keys \(movedKeys)")
        try await open(other)
        let elsewhere = try ask(phones["asked"]!)
        let elsewhereKeys = try await vault(phones["asked"]!)
        print("UPDATE \(version) new app, the same phone, another person open: \(elsewhere.status) \(elsewhere.error ?? ""), a list in it: \(elsewhere.items != nil), keys \(elsewhereKeys)")
        try await open(me)
        XCTAssertFalse(names("\(String(describing: silent.items))"))
        library.saveNow()
        // The next test run installs the app again, which drops what the system has not written to disk yet.
        try await Task.sleep(for: .seconds(15))
    }

    /// Everything the old app had saved, by name. Gone is a failure; changed is printed, to be read.
    private func compare(_ held: [String: Any], _ version: String) {
        let old = held["stored"] as! [String: Any], now = stored
        let gone = old.keys.filter { now[$0] == nil }.sorted()
        let changed = old.keys.filter { now[$0] != nil && !same(old[$0]!, now[$0]!) }.sorted()
        let before = held["files"] as! [String: Data], after = files
        let lost = before.keys.filter { after[$0] == nil }.sorted(), other = before.keys.filter { after[$0] != nil && !same(before[$0]!, after[$0]!) }.sorted()
        print("UPDATE \(version) settings: \(old.count) before, gone \(gone), changed \(changed)")
        for key in changed { print("UPDATE   \(key): \(text(old[key]!)) -> \(text(now[key]!))") }
        print("UPDATE \(version) files: \(before.count) before, gone \(lost), changed \(other)")
        XCTAssertEqual(gone, [], "settings gone"); XCTAssertEqual(lost, [], "files gone")
    }
    private func plain(_ value: Any) -> Any {
        guard let data = value as? Data else { return value }
        return (try? JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed)) ?? data
    }
    private func same(_ a: Any, _ b: Any) -> Bool { (plain(a) as? NSObject) == (plain(b) as? NSObject) }
    private func text(_ value: Any) -> String { String("\(plain(value))".replacingOccurrences(of: "\n", with: " ").prefix(400)) }
}
