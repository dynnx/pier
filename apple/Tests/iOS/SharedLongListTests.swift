@testable import Harbor
import XCTest

/// A list of 700 titles beside a series that is taken off by hand, where somebody else uses the same Stremio account: the list and the
/// series both end up right on both devices, and the other person's place stays (BUG 884 and the long lists together).
@MainActor
final class SharedLongListTests: XCTestCase {
    @MainActor private final class Server {
        var items: [String: [String: Any]] = [:], puts = 0
        func answer(_ path: String, _ body: [String: Any]) -> Any {
            guard path.hasPrefix("datastore") else { return NSNull() }
            if path == "datastoreGet" { return body["all"] as? Bool == true ? Array(items.values) : (body["ids"] as? [String] ?? []).compactMap { items[$0] } }
            for item in body["changes"] as? [[String: Any]] ?? [] { items[item["_id"] as! String] = item; puts += 1 }
            return ["success": true]
        }
    }
    /// This person's other device, over the home network.
    @MainActor private final class Other {
        var rows: [String]?, places: [String: Double] = [:], book = LinkBook()
        private func row(_ id: String) -> LinkValue { LinkSync.listRow(id: id, type: "movie", name: "The Name of the Film \(id)", poster: "https://images.metahub.space/poster/medium/\(id)/img") }
        lazy var table: LinkTable = {
            var list = LinkLine(key: "list|", read: { [unowned self] in
                guard let rows else { return [:] }
                let first = rows.prefix(500).map(row), count = LinkSync.listCount(first)
                var out: [String: LinkValue] = ["name": .string("Mine"), "items": .array(Array(first.prefix(count)))]
                if count < first.count { out["more"] = .bool(true) }
                return ["list|a": .object(out)]
            }, write: { [unowned self] in
                guard let value = $0["list|a"] else { return }
                guard value["items"] != nil else { return rows = nil }
                let held = rows ?? []
                rows = LinkSync.list(LinkSync.listRows(value).map(\.id), held: held, went: LinkSync.listCount(held.map(row)), been: LinkSync.went("list|a"),
                                     cut: LinkSync.isCut(value), off: LinkSync.takenOff(value), id: { $0 })
            }).joined { [unowned self] _ in rows.map(Set.init) }
            list.whole = { [unowned self] _ in rows.map { rows in LinkWhole(name: "Mine", ids: rows) { Dictionary(uniqueKeysWithValues: rows.map { ($0, self.row($0)) }) } } }
            list.place = { [unowned self] _, new in rows = new.items(rows ?? [], id: { $0 }) { id, _ in id } }
            var watch = LinkLine(key: "watch|", read: { [unowned self] in
                places.mapValues { .object(["type": .string("series"), "name": .string("Test"), "poster": .string(""), "position": .number($0), "duration": .number(2400)]) }
            }, write: { [unowned self] in for (key, value) in $0 { places[key] = value["position"]?.number } })
            watch.byHand = true
            return LinkTable([list, watch])
        }()
        func has(_ show: String) -> Bool { places.keys.contains { LinkHold.named($0) == "watch|" + show } }
        func play(_ show: String, _ episode: Int, _ position: Double) { places = ["watch|\(show)|\(show):1:\(episode)": position] }
        func look() { LinkSync.look(book, table, now: LinkSync.now) }
    }

    private var server = Server(), other = Other(), before = "", made: [String] = []
    private var store: LibraryStore { .shared }
    private let show = "tt9702", all = (0..<700).map { "tt\(100_000 + $0)" }

    override func setUp() async throws {
        before = ProfileStore.shared.activeID
        let probe = "sharedLongListTests.probe", canKeep = Keychain.replace("1", for: probe)
        _ = Keychain.replace(nil, for: probe)
        try XCTSkipUnless(canKeep, "This build has no Keychain")
        server = Server()
        other = Other()
        StremioAccount.pretend = { [server] in server.answer($0, $1) }
        // The other person is at episode 3.
        server.items[show] = record(3, 900, ago: 60)
        for key in ["pretend-key-000001", "pretend-key-000002"] {
            made.append(ProfileStore.shared.add(Profile(id: "", name: "Test " + key.suffix(1))).id)
            ProfileStore.shared.switchTo(made.last!)
            StremioAccount.shared.adoptShared(.object(["authKey": .string(key), "email": .string("both@example.com")]), syncs: false)
            await StremioAccount.shared.sync()
        }
        await again()
        XCTAssertEqual(place, "3")
        other.rows = all
    }
    override func tearDown() async throws {
        await rest()
        for id in made { ProfileStore.shared.switchTo(id); StremioAccount.shared.signOut() }
        ProfileStore.shared.switchTo(before)
        for id in made { ProfileStore.shared.delete(id) }
        StremioAccount.pretend = nil
    }
    private func record(_ episode: Int, _ position: Double, ago: Double) -> [String: Any] {
        let at = StremioChange.time(Date().addingTimeInterval(-ago))
        return ["_id": show, "name": "Test", "type": "series", "removed": false, "temp": false, "_ctime": at, "_mtime": at,
                "state": ["timeOffset": position * 1000, "duration": 2_400_000, "video_id": "\(show):1:\(episode)", "lastWatched": at] as [String: Any]]
    }
    private func rest() async {
        var quiet = 0
        for _ in 0..<300 where quiet < 5 { quiet = StremioAccount.shared.hasWaiting ? 0 : quiet + 1; try? await Task.sleep(for: .milliseconds(20)) }
    }
    private func again() async {
        await rest()
        await StremioAccount.shared.sync()
        store.flush()
        LibraryStore.useActiveProfile(); StremioAccount.useActiveProfile()
        await StremioAccount.shared.sync()
        await rest()
    }
    /// Pier closed and opened, with the other person there for a moment: library, lists and book come from their files.
    private func restart() async {
        ProfileStore.shared.switchTo(made[0])
        await rest()
        ProfileStore.shared.switchTo(made[1])
        await again()
    }
    private func meet() async throws {
        try await Task.sleep(for: .milliseconds(5))
        other.look()
        try await LinkSync.exchange(other.book, other.table, peer: "phone") { sent in
            let (book, table, _) = LinkCenter.shared.openForCloud()
            let out = LinkSync.answer(.init(book: book, table: table, peer: "other"), sent, now: LinkSync.now).body
            LinkCenter.shared.closeForCloud(news: false)
            return out
        }
        await rest()
    }
    private func play(_ episode: Int, _ position: Double) {
        store.playbackEnded(media: MediaRef(metaId: show, type: "series", videoId: "\(show):1:\(episode)", name: "Test", season: 1, episode: episode), position: position, duration: 2400, finished: false)
    }
    private var ids: [String] { ListsStore.shared.lists.first { $0.id.lowercased() == "a" }?.items.map(\.id) ?? [] }
    /// The episode this person is at on this device.
    private var place: String { store.continueWatching.first { $0.id == show }?.progress.map { String($0.videoId.split(separator: ":").last!) } ?? "none" }
    /// The episode and the time the account has.
    private var account: String {
        let state = server.items[show]?["state"] as? [String: Any] ?? [:]
        return "\((state["video_id"] as? String ?? "").suffix(1)) at \(((state["timeOffset"] as? NSNumber)?.intValue ?? -1) / 1000)"
    }
    private func drop(_ title: String) { ListsStore.shared.remove(title, from: ListsStore.shared.lists[0].id) }

    /// Titles and the series taken off there and a title taken off here, all in one exchange, or one after the other.
    private func takenOffThere(together: Bool) async throws {
        other.play(show, 1, 500)
        try await meet(); try await meet(); await restart()
        XCTAssertEqual(ids, all)
        server.puts = 0
        drop(all[600])
        other.play(show, 1, 600)
        if together { other.look(); try await Task.sleep(for: .milliseconds(5)) }
        other.places = [:]
        other.rows = ["tt5"] + (other.rows ?? []).filter { ![all[650], all[3]].contains($0) }
        if !together { try await meet(); await restart() }
        try await meet(); try await meet()
        let want = ["tt5"] + all.filter { ![all[600], all[650], all[3]].contains($0) }
        for step in ["taken off", "opened again"] {
            XCTAssertEqual(ids, want, step)
            XCTAssertEqual(place, "none", step)
            XCTAssertEqual(account, "3 at 900", step)
            XCTAssertEqual(server.puts, 0, step)
            if step == "taken off" { await restart(); try await meet() }
        }
        XCTAssertEqual(other.rows, want)
        XCTAssertFalse(other.has(show))
        ProfileStore.shared.switchTo(made[0]); await again()
        XCTAssertEqual(place, "3", "the other person's own list")
        ProfileStore.shared.switchTo(made[1]); await again()
        // Watched on after that, it counts again everywhere.
        play(4, 700); await again(); try await meet()
        XCTAssertEqual(ids, want)
        XCTAssertEqual(place, "4")
        XCTAssertEqual(account, "4 at 700")
        XCTAssertTrue(other.has(show))
    }
    func testTakenOffThereInOneExchange() async throws { try await takenOffThere(together: true) }
    func testTakenOffThereOneAfterTheOther() async throws { try await takenOffThere(together: false) }

    /// Taken off here: the other device loses the title and the series, whichever episode it is at.
    func testTakenOffHere() async throws {
        try await meet(); try await meet()
        play(3, 950); await again(); try await meet()
        XCTAssertTrue(other.has(show))
        other.play(show, 5, 900); other.look()
        try await Task.sleep(for: .milliseconds(20))
        store.hideFromContinue(show); drop(all[650]); await rest()
        try await meet(); await restart(); try await meet()
        let want = all.filter { $0 != all[650] }
        XCTAssertEqual(ids, want)
        XCTAssertEqual(other.rows, want)
        XCTAssertFalse(other.has(show))
        XCTAssertEqual(place, "none")
    }

    /// The whole list deleted there while the series is taken off.
    func testTheListAndTheSeriesTakenAwayThere() async throws {
        other.play(show, 1, 500)
        try await meet(); try await meet()
        XCTAssertEqual(ids, all)
        other.places = [:]; other.rows = nil; server.puts = 0
        try await meet(); await restart(); try await meet()
        XCTAssertEqual(ids, [])
        XCTAssertNil(other.rows)
        XCTAssertEqual(place, "none")
        XCTAssertEqual(account, "3 at 900")
        XCTAssertEqual(server.puts, 0)
    }
}
