import Network
import XCTest
@testable import Harbor

/// Live TV sources against a small panel on this device: no provider is asked.
@MainActor
final class LivePanelTests: XCTestCase {
    private var panel: Panel!

    override func setUp() async throws {
        panel = try await Panel()
        // Before that nothing is stale.
        await LiveTVStore.shared.bootstrap()
    }
    override func tearDown() async throws { panel.stop() }

    private var xtream: LivePlaylistDraft {
        var draft = LivePlaylistDraft()
        draft.kind = .xtream
        (draft.server, draft.username, draft.password) = (panel.root, "u", "p")
        return draft
    }
    private var login: XtreamCredentials { XtreamCredentials(base: panel.root, username: "u", password: "p") }

    /// Subling reads a channel's sound over a second connection, so it has to know.
    func testAnAccountsConnectionsAreKnownForItsChannels() async throws {
        panel.answers["login"] = (200, #"{"user_info":{"auth":1,"status":"Active","max_connections":"1"},"server_info":{}}"#)
        let list = try await store.addPlaylist(xtream)
        defer { store.removePlaylist(list.id) }
        await store.refresh(list.id)
        let channel = try XCTUnwrap(store.loadedChannels(list.id)?.first)
        XCTAssertEqual(store.maxConnections(for: channel), 1)
    }

    // MARK: Groups

    func testAPanelThatStopsAnsweringForCategoriesKeepsTheGroups() async throws {
        let list = try await store.addPlaylist(xtream)
        defer { store.removePlaylist(list.id) }
        panel.answers["get_live_categories"] = (503, "busy")
        panel.answers["get_live_streams"] = (200, #"[{"stream_id":2,"name":"Two","category_id":"1"},{"stream_id":3,"name":"Three","category_id":"1"}]"#)
        let refreshed = await store.refresh(list.id)
        XCTAssertTrue(refreshed)
        XCTAssertEqual(store.loadedChannels(list.id)?.map(\.name), ["Two", "Three"])
        XCTAssertEqual(store.loadedChannels(list.id)?.map(\.group), ["News", "News"], "a new channel joins the others of its category")
    }

    /// The same numbers mean other channels on another server.
    func testGroupsOfAnotherServerAreNotTaken() async throws {
        let list = try await store.addPlaylist(xtream)
        defer { store.removePlaylist(list.id) }
        panel.answers["get_live_categories"] = (503, "busy")
        var moved = xtream
        moved.server = panel.root.replacingOccurrences(of: "127.0.0.1", with: "localhost")
        try await store.updatePlaylist(list.id, with: moved)
        XCTAssertEqual(store.loadedChannels(list.id)?.map(\.group), [LiveChannel.uncategorized, LiveChannel.uncategorized])
    }

    func testAPanelThatNeverAnswersForCategoriesCanBeAdded() async throws {
        panel.answers["get_live_categories"] = (503, "busy")
        let list = try await store.addPlaylist(xtream)
        defer { store.removePlaylist(list.id) }
        XCTAssertEqual(store.loadedChannels(list.id)?.count, 2)
        panel.answers["get_live_categories"] = (200, #"[{"category_id":"1","category_name":"News"}]"#)
        await store.refresh(list.id)
        XCTAssertEqual(store.loadedChannels(list.id)?.map(\.group), ["News", "News"])
    }

    func testAPanelWithoutCategoriesStillWorks() async throws {
        for answer in ["false", "{}", "[]"] {
            panel.answers["get_live_categories"] = (200, answer)
            let channels = try await XtreamClient.liveChannels(login, playlistID: "x").channels
            XCTAssertEqual(channels.count, 2, answer)
        }
    }

    /// Its whole channel list was loaded again every hour.
    func testAPanelWithoutGroupsIsAskedAsRarelyAsTheOthers() async throws {
        for (answer, again) in [((200, "[]"), 0), ((200, "false"), 0), ((200, "{}"), 0), ((503, "busy"), 1), ((200, #"{"error":"busy"}"#), 1)] {
            panel.answers["get_live_categories"] = answer
            let list = try await store.addPlaylist(xtream)
            defer { store.removePlaylist(list.id) }
            while store.loadingPlaylists.contains(list.id) || store.loadedChannels(list.id) == nil { try await Task.sleep(for: .milliseconds(20)) }
            // The first answer can be a mistake, so it is asked once more.
            store.refreshStale(now: Date() + 2 * 3600)
            try await Task.sleep(for: .milliseconds(600))
            let before = panel.asked("get_live_streams")
            store.refreshStale(now: Date() + 2 * 3600)
            try await Task.sleep(for: .milliseconds(600))
            XCTAssertEqual(panel.asked("get_live_streams") - before, again, "\(answer)")
            store.refreshStale(now: Date() + 13 * 3600)
            try await Task.sleep(for: .milliseconds(600))
            XCTAssertEqual(panel.asked("get_live_streams") - before, again + 1, "\(answer), half a day later")
        }
    }

    /// The tester's case: one empty answer kept the groups away for half a day.
    func testOneEmptyAnswerCostsTheGroupsAnHourAtMost() async throws {
        panel.answers["get_live_categories"] = (200, #"[{"category_id":"1","category_name":"News"}]"#)
        let list = try await store.addPlaylist(xtream)
        defer { store.removePlaylist(list.id) }
        while store.loadingPlaylists.contains(list.id) || store.loadedChannels(list.id) == nil { try await Task.sleep(for: .milliseconds(20)) }
        func groups() -> Set<String> { Set((store.loadedChannels(list.id) ?? []).map(\.group)) }
        let named = groups()
        XCTAssertNotEqual(named, [LiveChannel.uncategorized])
        let news = panel.answers["get_live_categories"]
        panel.answers["get_live_categories"] = (200, "[]")
        await store.refresh(list.id)
        XCTAssertEqual(groups(), [LiveChannel.uncategorized])
        panel.answers["get_live_categories"] = news
        store.refreshStale(now: Date() + 2 * 3600)
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertEqual(groups(), named)
    }

    // MARK: Programme information per channel

    func testAChannelScrolledPastIsAskedForAgain() async throws {
        let start = Int(Date().timeIntervalSince1970) - 600
        panel.answers["get_short_epg"] = (200, #"{"epg_listings":[{"start_timestamp":"\#(start)","stop_timestamp":"\#(start + 3600)","title":"TmV3cw=="}]}"#)
        let store = LiveTVStore.shared
        let list = try await store.addPlaylist(xtream)
        defer { store.removePlaylist(list.id) }
        let channel = try XCTUnwrap(store.loadedChannels(list.id)?.first)
        while store.guideLoading.contains(list.id) || panel.asked("/xmltv.php") == 0 { try await Task.sleep(for: .milliseconds(20)) }

        let row = Task { await store.loadShortGuideIfNeeded(for: channel) }
        while panel.asked("get_short_epg") == 0 { try await Task.sleep(for: .milliseconds(20)) }
        row.cancel()
        await row.value
        XCTAssertNil(store.now(for: channel))

        await store.loadShortGuideIfNeeded(for: channel)
        XCTAssertEqual(store.now(for: channel)?.title, "News")
        await store.loadShortGuideIfNeeded(for: channel)
        XCTAssertEqual(panel.asked("get_short_epg"), 2, "an answer still holds for half an hour")
    }

    // MARK: A guide without channels

    func testAGuideAddedBeforeTheChannelsFillsThem() async throws {
        panel.answers["/guide.xml"] = (200, guide("Evening news"))
        var draft = LivePlaylistDraft()
        draft.kind = .guide
        draft.epgURL = panel.root + "/guide.xml"
        let source = try await store.addPlaylist(draft)
        defer { store.removePlaylist(source.id) }
        try await loaded(source.id)
        XCTAssertNil(store.guideErrors[source.id], "the address is right; there are only no channels yet")

        let list = try await store.addPlaylist(xtream)
        defer { store.removePlaylist(list.id) }
        let channel = try XCTUnwrap(store.loadedChannels(list.id)?.first { $0.name == "One" })
        for _ in 0..<150 where store.now(for: channel) == nil { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(store.now(for: channel)?.title, "Evening news")
    }

    /// BUG 619: the old address answered last, and its guide counted as fresh for six hours.
    func testAnAddressChangedWhileTheGuideLoadsIsAsked() async throws {
        panel.answers["/slow.xml"] = (200, guide("Old programme"))
        panel.answers["/new.xml"] = (200, guide("New programme"))
        var draft = xtream
        draft.epgURL = panel.root + "/slow.xml"
        let list = try await store.addPlaylist(draft)
        defer { store.removePlaylist(list.id) }
        while panel.asked("/slow.xml") == 0 { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(store.guideLoading.contains(list.id))
        draft.epgURL = panel.root + "/new.xml"
        try await store.updatePlaylist(list.id, with: draft)
        for _ in 0..<150 where store.playlist(list.id)?.epgFetchedAt == nil || store.guideLoading.contains(list.id) { try await Task.sleep(for: .milliseconds(20)) }
        let channel = try XCTUnwrap(store.loadedChannels(list.id)?.first { $0.name == "One" })
        XCTAssertEqual(store.now(for: channel)?.title, "New programme")
        XCTAssertEqual(panel.asked("/new.xml"), 1)

        // An address that doesn't answer leaves no old guide that counts as fresh.
        draft.epgURL = panel.root + "/gone.xml"
        try await store.updatePlaylist(list.id, with: draft)
        while panel.asked("/gone.xml") == 0 || store.guideLoading.contains(list.id) { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertNil(store.playlist(list.id)?.epgFetchedAt)

        // The same when the address was changed on a linked device.
        draft.epgURL = panel.root + "/new.xml"
        try await store.updatePlaylist(list.id, with: draft)
        try await loaded(list.id)
        draft.epgURL = panel.root + "/gone-too.xml"
        store.adopt(draft, as: list.id)
        while panel.asked("/gone-too.xml") == 0 || store.guideLoading.contains(list.id) { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertNil(store.playlist(list.id)?.epgFetchedAt)
    }

    private func guide(_ title: String) -> String {
        let written = DateFormatter()
        (written.locale, written.timeZone, written.dateFormat) = (Locale(identifier: "en_US_POSIX"), TimeZone(identifier: "UTC"), "yyyyMMddHHmmss Z")
        return """
        <?xml version="1.0"?><tv><channel id="one"><display-name>One</display-name></channel>
        <programme start="\(written.string(from: Date() - 600))" stop="\(written.string(from: Date() + 3000))" channel="one"><title>\(title)</title></programme></tv>
        """
    }
    private func loaded(_ id: String) async throws {
        while store.guideLoading.contains(id) || store.playlist(id)?.epgFetchedAt == nil { try await Task.sleep(for: .milliseconds(20)) }
    }
    private var store: LiveTVStore { .shared }
}

/// Answers `player_api.php` by its action, "login" without one, and any other address by its path.
private final class Panel: @unchecked Sendable {
    private let listener: NWListener, lock = NSLock()
    private(set) var root = ""
    private var held: [String: (Int, String)] = [
        "login": (200, #"{"user_info":{"auth":1,"status":"Active"},"server_info":{}}"#),
        "get_live_categories": (200, #"[{"category_id":"1","category_name":"News"}]"#),
        "get_live_streams": (200, #"[{"stream_id":1,"name":"One","category_id":"1"},{"stream_id":2,"name":"Two","category_id":"1"}]"#),
    ]
    private var seen: [String] = []

    var answers: [String: (Int, String)] {
        get { lock.withLock { held } }
        set { lock.withLock { held = newValue } }
    }
    func asked(_ key: String) -> Int { lock.withLock { seen.filter { $0 == key }.count } }

    init() async throws {
        let settings = NWParameters.tcp
        settings.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: settings)
        listener.newConnectionHandler = { [weak self] line in line.start(queue: .global()); self?.answer(line) }
        try await withCheckedThrowingContinuation { (ready: CheckedContinuation<Void, Error>) in
            listener.stateUpdateHandler = { [listener] state in
                switch state {
                case .ready: listener.stateUpdateHandler = nil; ready.resume()
                case .failed(let error): listener.stateUpdateHandler = nil; ready.resume(throwing: error)
                default: break
                }
            }
            listener.start(queue: .global())
        }
        root = "http://127.0.0.1:\(listener.port?.rawValue ?? 0)"
    }
    func stop() { listener.cancel() }

    /// Every question here is one small GET.
    private func answer(_ line: NWConnection) {
        line.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, _, _ in
            guard let self, let data, let path = String(decoding: data, as: UTF8.self).split(separator: " ").dropFirst().first,
                  let url = URLComponents(string: String(path)) else { return line.cancel() }
            let key = url.path == "/player_api.php" ? url.queryItems?.first { $0.name == "action" }?.value ?? "login" : url.path
            let said = lock.withLock { () -> (Int, String) in self.seen.append(key); return self.held[key] ?? (404, "") }
            let text = "HTTP/1.1 \(said.0) OK\r\nContent-Length: \(said.1.utf8.count)\r\nConnection: close\r\n\r\n\(said.1)"
            let wait = key == "get_short_epg" || key == "/slow.xml" ? 0.4 : 0
            DispatchQueue.global().asyncAfter(deadline: .now() + wait) {
                line.send(content: Data(text.utf8), completion: .contentProcessed { _ in line.cancel() })
            }
        }
    }
}
