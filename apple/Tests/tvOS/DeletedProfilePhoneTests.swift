import XCTest
@testable import Harbor

/// An iPhone paired with a profile that was deleted later is told to pair again. It was kept in sync with whoever was open (BUG 657).
@MainActor
final class DeletedProfilePhoneTests: XCTestCase {
    private var settings: AppSettings { .shared }
    private var before = "", wasPast = false, held: [RemoteDevice] = [], mine: [String] = []

    override func setUp() async throws {
        (before, wasPast, held) = (settings.activeProfileID, AppGates.isPastGates, RemoteDevices.all)
        RemoteSync.shared.install()
        AppGates.isPastGates = true
    }
    override func tearDown() async throws {
        settings.switchProfile(to: before)
        for id in mine { settings.deleteProfile(id: id) }
        settings[.remoteDevices] = held
        RemoteDeviceNote.keep(new: [])
        AppGates.isPastGates = wasPast
    }
    private func add(_ name: String) -> String {
        mine.append(settings.addProfile(name: name).id)
        return mine.last!
    }
    private func pair(_ id: String, _ profile: String) throws -> RemoteDevice {
        try XCTUnwrap(RemoteDevices.device(token: RemoteDevices.add(id: id, name: "Made-up iPhone", profile: profile, key: "made-up")))
    }
    private func phone(_ id: String) throws -> RemoteDevice { try XCTUnwrap(RemoteDevices.all.first { $0.id == id }) }
    /// What the iPhone asks, with a choice of its own to hand over.
    private func ask(_ id: String) throws -> (status: Int, body: LinkValue?) {
        let now = LinkSync.now
        let line = LinkValue.object(["at": .number(now), "v": .object(["type": .string("movie"), "name": .string("Made-up"), "poster": .string("")]), "h": .number(1)])
        let given = RemoteSync.shared.answer(LinkValue.object(["v": .number(1), "items": .object(["watchlist|tt99998888": line])]).data, from: try phone(id))
        return (given.status, LinkValue(data: given.body))
    }
    private func vault(_ id: String) async throws -> Int {
        let get = PhoneLinkHTTPRequest(method: .get, path: "/remote/v1/vault", query: [:], headers: [:], body: Data())
        return await RemoteSync.shared.vault(get, from: try phone(id)).status
    }

    /// The power goes right after "Forget", or right after pairing: the settings never reached the disk, and Pier starts again (BUG 705).
    func testForgettingAndPairingOutliveAPowerCut() throws {
        func startAgain(with settingsOnDisk: [RemoteDevice]) {
            settings[.remoteDevices] = settingsOnDisk
            RemoteDeviceNote.now = RemoteDeviceNote.read()
        }
        settings[.remoteDevices] = []
        let id = settings.activeProfileID
        let stays = RemoteDevices.add(id: "made-up-stays", name: "Made-up", profile: id), goes = RemoteDevices.add(id: "made-up-goes", name: "Made-up", profile: id)
        let old = RemoteDevices.add(id: "made-up-again", name: "Made-up", profile: id), written = RemoteDevices.all
        RemoteDevices.forget("made-up-goes")
        let again = RemoteDevices.add(id: "made-up-again", name: "Made-up", profile: id)
        startAgain(with: written)
        XCTAssertNil(RemoteDevices.device(token: goes), "forgotten, also before anything else has run")
        XCTAssertNil(RemoteDevices.device(token: old), "its pairing was replaced")
        RemoteDevices.catchUp()
        XCTAssertFalse(RemoteDevices.all.contains { $0.id == "made-up-goes" })
        XCTAssertNotNil(RemoteDevices.device(token: again)); XCTAssertNotNil(RemoteDevices.device(token: stays))

        // A start in which the settings had arrived changes nothing.
        let now = RemoteDevices.all
        startAgain(with: now)
        RemoteDevices.catchUp()
        XCTAssertEqual(RemoteDevices.all, now)

        RemoteDevices.forgetAll()
        startAgain(with: now)
        RemoteDevices.catchUp()
        XCTAssertTrue(RemoteDevices.all.isEmpty)
        for token in [stays, goes, old, again] { XCTAssertNil(RemoteDevices.device(token: token)) }
    }

    func testAPhoneOfADeletedProfileHasToPairAgain() async throws {
        let gone = add("Gone"), open = add("Open"), other = add("Other")
        settings.switchProfile(to: open)
        // The stores follow the switch a moment later; until then every phone is asked to wait.
        try await Task.sleep(for: .seconds(1.8))
        _ = try pair("made-up-gone", gone); _ = try pair("made-up-open", open); _ = try pair("made-up-other", other)
        XCTAssertEqual(try ask("made-up-gone").status, 409, "still there: another profile is open")

        settings.deleteProfile(id: gone); mine.removeAll { $0 == gone }
        let (status, body) = try ask("made-up-gone")
        XCTAssertEqual(status, 401); XCTAssertEqual(body?["error"]?.string, "pair")
        XCTAssertNil(body?["items"], "nothing of the person who is open")
        XCTAssertFalse(RemoteSync.shared.openForCloud().book.items.keys.contains("watchlist|tt99998888"), "and nothing comes from it")
        RemoteSync.shared.closeForCloud()
        let sealed = try await vault("made-up-gone")
        XCTAssertEqual(sealed, 401, "keys neither")
        XCTAssertEqual(try phone("made-up-gone").profile, gone, "it doesn't become the open person's")
        XCTAssertNil(try phone("made-up-gone").syncedAt)

        // The others are not touched, and pairing again lets it in.
        XCTAssertEqual(try ask("made-up-other").status, 409)
        XCTAssertEqual(try ask("made-up-open").status, 200)
        _ = try pair("made-up-gone", open)
        XCTAssertEqual(try ask("made-up-gone").status, 200)
    }

    /// An older Pier gave the iPhone of a deleted profile to whoever was open, and wrote nothing down about it. So one paired before
    /// gets nothing of theirs until it is kept by hand, and nobody is forgotten (BUG 705).
    func testAPhoneFromBeforeWaitsUntilItIsKept() async throws {
        let open = add("Open"), other = add("Other")
        settings.switchProfile(to: open)
        try await Task.sleep(for: .seconds(1.8))
        for (id, profile) in [("made-up-old", open), ("made-up-elsewhere", other), ("made-up-free", open)] {
            _ = try pair(id, profile)
            RemoteDevices.update(id) { $0.sure = nil }
        }
        RemoteDevices.update("made-up-free") { $0.profile = nil }
        _ = try pair("made-up-new", open)
        // As the older version saved them.
        let saved = try JSONEncoder().encode(RemoteDevices.all)
        XCTAssertEqual(String(decoding: saved, as: UTF8.self).components(separatedBy: "\"sure\"").count, 2, "only the new one is marked")
        settings[.remoteDevices] = try JSONDecoder().decode([RemoteDevice].self, from: saved)

        let (status, body) = try ask("made-up-old")
        XCTAssertEqual(status, 409); XCTAssertEqual(body?["error"]?.string, "unsure")
        XCTAssertNil(body?["items"])
        XCTAssertFalse(RemoteSync.shared.openForCloud().book.items.keys.contains("watchlist|tt99998888"), "and nothing comes from it")
        RemoteSync.shared.closeForCloud()
        let sealed = try await vault("made-up-old")
        XCTAssertEqual(sealed, 409, "keys neither")
        func manga(_ id: String) async throws -> Int { await RemoteServer.shared.manga("sync", [:], from: try phone(id)).status }
        var read = try await manga("made-up-old")
        XCTAssertEqual(read, 409, "nor what is read")
        read = try await manga("made-up-elsewhere")
        XCTAssertEqual(read, 409, "another person's iPhone")
        XCTAssertEqual(RemoteDevices.all.count, 4, "nobody is forgotten")

        XCTAssertEqual(try ask("made-up-new").status, 200)
        XCTAssertEqual(try ask("made-up-free").status, 200, "it never was anybody's: the first sync decides, as before")
        XCTAssertEqual(try ask("made-up-free").status, 200, "and stays so")

        RemoteDevices.keep("made-up-old")
        XCTAssertEqual(try ask("made-up-old").status, 200)
        read = try await manga("made-up-old")
        XCTAssertNotEqual(read, 409)

        // One that belongs to somebody else is asked about when that profile is open.
        XCTAssertFalse(RemoteDevices.isUnsure(try phone("made-up-elsewhere")))
        settings.switchProfile(to: other)
        XCTAssertTrue(RemoteDevices.isUnsure(try phone("made-up-elsewhere")))
    }
}
