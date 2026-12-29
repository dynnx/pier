import XCTest
@testable import Harbor

/// torrent-kit, the one copy both apps link (Vendor/torrent-kit). What the Rust side reads and writes is JSON,
/// so these pin the field names on the Swift side and run the engine once without touching the network.
final class TorrentKitTests: XCTestCase {
    func testOptionsUseTheNamesTheEngineReads() throws {
        let data = try JSONEncoder().encode(TorrentKit.Options())
        let keys = Set((try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]).keys)
        XCTAssertEqual(keys, ["cacheDir", "maxCacheBytes", "uploadLimit", "downloadLimit", "maxPeers", "dht",
                              "allowInbound", "idlePauseSeconds"])
    }

    func testTorrentDecodesStreamUrl() throws {
        let json = #"{"infoHash":"0123456789abcdef0123456789abcdef01234567","name":"Show","files":[{"idx":2,"name":"a.mkv","length":700}],"fileIdx":2,"streamUrl":"http://127.0.0.1:7/stream/2"}"#
        let t = try JSONDecoder().decode(TorrentKit.Torrent.self, from: Data(json.utf8))
        XCTAssertEqual(t.files.first?.length, 700)
        XCTAssertEqual(t.fileIdx, 2)
        XCTAssertEqual(t.streamURL.absoluteString, "http://127.0.0.1:7/stream/2")
    }

    func testStatsStatesMatchTheEngine() throws {
        for state in ["starting", "live", "finished", "paused", "error"] {
            XCTAssertNotNil(TorrentKit.Stats.State(rawValue: state), state)
        }
    }

    /// Starts the engine with DHT off in a scratch folder, asks for an unknown torrent, cleans the cache, stops.
    func testEngineStartsAndStopsOffline() async throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: "torrentkit-test-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        var options = TorrentKit.Options()
        options.cacheDir = dir.path(percentEncoded: false)
        options.dht = false
        let port = try await TorrentKit.shared.start(options)
        XCTAssertGreaterThan(port, 0)
        do {
            _ = try await TorrentKit.shared.stats(String(repeating: "0", count: 40))
            XCTFail("an unknown torrent has no stats")
        } catch {}
        _ = try await TorrentKit.shared.sweep(maxBytes: 0)
        await TorrentKit.shared.stop()
    }
}
