@testable import Harbor
import Network
import XCTest

/// The real store with a playlist server on this device: saved by an older version, read from the cache, downloaded changed, and
/// opened again (BUG 236).
@MainActor
final class IPTVStoreTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var store: IPTVStore { .shared }
    private var before = "", mine: [String] = [], plans: [LivePlannedRecording] = []
    private var server: PlaylistServer!
    private let list = "pl-test-236"

    override func setUp() async throws {
        before = settings.activeProfileID
        plans = settings[.livePlannedRecordings]
        server = try await PlaylistServer.start()
    }
    override func tearDown() async throws {
        server.stop()
        settings.switchProfile(to: before)
        for id in mine { settings.deleteProfile(id: id) }
        DiskCache.data.remove(IPTVDiskFormat.channelsKey(list))
        settings[.livePlannedRecordings] = plans
        LiveRecordingScheduler.shared.reload()
        try await Task.sleep(for: .milliseconds(200))
    }

    private func file(_ rows: [(id: String, name: String)]) -> String {
        "#EXTM3U\n" + rows.map { "#EXTINF:-1 tvg-id=\"\($0.id)\",\($0.name)\nhttp://tv.example/\($0.name.replacingOccurrences(of: " ", with: "-")).ts\n" }.joined()
    }
    private func parsed(_ text: String) -> [IPTVChannel] {
        var parser = M3UParser(playlistID: list)
        parser.consume(Data(text.utf8))
        parser.finish()
        return parser.drain()
    }
    private func wait(_ what: String, _ check: () -> Bool) async throws {
        for _ in 0..<200 where !check() { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertTrue(check(), what)
    }
    private func name(_ id: String?) -> String? { id.flatMap { id in store.liveChannels(of: list).first { $0.id == id }?.name } }

    func testWhatWasSavedStaysWithItsChannel() async throws {
        let old = file([("cnn.us", "CNN"), ("cnn.us", "CNN HD"), ("fox.us", "Fox"), ("cnn.us", "CNN 4K")])
        let channels = parsed(old), star = channels[3], pin = channels[1]
        XCTAssertNotNil(IPTVChannelIDs.old(star.id), "as older versions saved it")

        let anna = settings.addProfile(name: "Anna").id, ben = settings.addProfile(name: "Ben").id
        mine = [anna, ben]
        var playlist = IPTVPlaylist(id: list, name: "Test", url: server.address)
        playlist.epgHeaderChecked = true
        DiskCache.data.write(IPTVDiskFormat.channelsKey(list), IPTVDiskFormat.encode(channels: channels, signature: playlist.signature, savedAt: Date(), epgURL: nil))
        settings.set(.iptvPlaylists, [playlist], of: anna)
        settings.set(.iptvFavorites, [IPTVFavorite(star)], of: anna)
        settings.set(.iptvPinnedChannels, [pin.id], of: anna)
        let start = Date() + 5 * 86400
        settings[.livePlannedRecordings] = [LivePlannedRecording(show: LiveShow(channel: IPTVFavorite(star), title: "News", start: start, end: start + 60), headers: [:], padBefore: 0, padAfter: 0)]
        LiveRecordingScheduler.shared.reload()

        func check(_ when: String) {
            XCTAssertEqual(name(store.favorites.first?.id), "CNN 4K", "star, \(when)")
            XCTAssertEqual(name(store.pinnedChannels.first), "CNN HD", "pin, \(when)")
            XCTAssertEqual(name(LiveRecordingScheduler.shared.planned.first?.show.channel.id), "CNN 4K", "planned, \(when)")
        }
        settings.switchProfile(to: anna)
        store.start()
        try await wait("the cache is read") { store.hasLoaded(list) }
        check("from the cache")
        XCTAssertEqual(server.asked, 0, "it isn't old yet")

        // One more CNN above all others, and one more station.
        server.body = file([("cnn.us", "CNN UHD"), ("new.us", "New"), ("cnn.us", "CNN"), ("cnn.us", "CNN HD"), ("fox.us", "Fox"), ("cnn.us", "CNN 4K")])
        await store.refresh(list)
        XCTAssertEqual(store.liveChannels(of: list).count, 6)
        check("after the download")
        XCTAssertEqual(settings.value(.iptvFavorites, of: anna).map(\.id), store.favorites.map(\.id), "saved too")

        // As after a restart: everything from the disk again.
        settings.switchProfile(to: ben)
        try await wait("Ben has no playlist") { store.playlists.isEmpty }
        settings.switchProfile(to: anna)
        try await wait("read again") { store.hasLoaded(list) }
        XCTAssertEqual(store.liveChannels(of: list).count, 6)
        check("opened again")
        XCTAssertEqual(server.asked, 1)
    }

    /// An "every time" rule looks every two minutes (BUG 238).
    func testASlowPlaylistIsNotStartedOver() async throws {
        let text = file([("one.tv", "One")])
        let anna = settings.addProfile(name: "Anna").id
        mine = [anna]
        var playlist = IPTVPlaylist(id: list, name: "Test", url: server.address)
        playlist.epgHeaderChecked = true
        DiskCache.data.write(IPTVDiskFormat.channelsKey(list), IPTVDiskFormat.encode(channels: parsed(text), signature: playlist.signature,
                                                                                    savedAt: Date() - IPTVStore.playlistLifetime - 60, epgURL: nil))
        settings.set(.iptvPlaylists, [playlist], of: anna)
        (server.body, server.delay) = (file([("one.tv", "One"), ("two.tv", "Two")]), 1.5)
        settings.switchProfile(to: anna)
        store.start()
        try await wait("it is being downloaded") { server.asked > 0 }
        for _ in 0..<3 {
            store.start()
            try await Task.sleep(for: .milliseconds(200))
        }
        try await wait("done") { store.liveChannels(of: list).count == 2 }
        XCTAssertEqual(server.asked, 1)
    }
}

/// Answers every request with `body`, on this device only.
final class PlaylistServer: @unchecked Sendable {
    private let listener: NWListener, lock = NSLock()
    private var text = "", count = 0, wait: TimeInterval = 0
    var body: String { get { lock.withLock { text } } set { lock.withLock { text = newValue } } }
    /// Seconds before it answers.
    var delay: TimeInterval { get { lock.withLock { wait } } set { lock.withLock { wait = newValue } } }
    var asked: Int { lock.withLock { count } }
    var address: String { "http://127.0.0.1:\(listener.port?.rawValue ?? 0)/list.m3u" }

    private init() throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
    }
    static func start() async throws -> PlaylistServer {
        let server = try PlaylistServer()
        server.listener.newConnectionHandler = { [weak server] connection in
            connection.start(queue: .global())
            connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { _, _, _, _ in
                guard let server else { return connection.cancel() }
                server.lock.withLock { server.count += 1 }
                DispatchQueue.global().asyncAfter(deadline: .now() + server.delay) {
                    let body = Data(server.body.utf8)
                    let head = "HTTP/1.1 200 OK\r\nContent-Type: audio/x-mpegurl\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n"
                    connection.send(content: Data(head.utf8) + body, completion: .contentProcessed { _ in connection.cancel() })
                }
            }
        }
        server.listener.start(queue: .global())
        for _ in 0..<100 where (server.listener.port?.rawValue ?? 0) == 0 { try await Task.sleep(for: .milliseconds(20)) }
        return server
    }
    func stop() { listener.cancel() }
}
