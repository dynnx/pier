import XCTest
@testable import Harbor

/// Rooms that need only a code. The message server here is a pretend one in memory: no test talks to a real one.
@MainActor
final class SimpleRoomTests: XCTestCase {
    private var people: [TogetherClient] = []
    private var server = PretendServer()

    override func tearDown() async throws {
        await MainActor.run { people.forEach { $0.leave() }; people = [] }
    }

    private func person(_ name: String) -> TogetherClient {
        let server = server
        let engine = SimpleRoomEngine(script: Self.script, dial: { url, _ in PretendWire(url.absoluteString, server) })
        let client = TogetherClient(url: "", clientId: "id-\(name)", name: name, color: "#e0a33e",
                                    makeSimple: { SimpleRoomSocket(code: $0, mode: $1, clientId: $2, engine: engine) })
        people.append(client)
        return client
    }

    /// The app's own copy, or the file itself when the tests run without the app.
    private nonisolated static func script() -> String? {
        ProcessInfo.processInfo.environment["SIMPLE_ROOM_JS"].flatMap { try? String(contentsOfFile: $0, encoding: .utf8) }
            ?? SimpleRoomEngine.bundledScript()
    }

    private func wait(_ what: String, seconds: Double = 8, until ok: () -> Bool) async {
        let end = Date().addingTimeInterval(seconds)
        while !ok() {
            if Date() > end { XCTFail("waited in vain for: \(what)"); return }
            try? await Task.sleep(nanoseconds: 10_000_000)
        }
    }

    func testCodes() {
        for _ in 0..<200 { XCTAssertTrue(TogetherCode.isSimple(TogetherCode.generateSimple())) }
        XCTAssertFalse(TogetherCode.isSimple("LTABCDEF"))
        XCTAssertFalse(TogetherCode.isSimple("ABCDEFG0"))
        XCTAssertFalse(TogetherCode.isSimple("ABCDEF"))
        XCTAssertEqual(TogetherCode.typed(" abcd-efgh "), "ABCDEFGH")
        XCTAssertEqual(TogetherCode.show("ABCDEFGH"), "ABCD-EFGH")
        XCTAssertEqual(TogetherCode.show("ABC234"), "ABC234")
        XCTAssertTrue(TogetherCode.isComplete("ABC234"))
        XCTAssertFalse(TogetherCode.isComplete("ABC2345"))
    }

    /// BUG 608: a longer text was cut to eight letters and taken as a code.
    func testOnlyAnExactlyFittingTextIsACode() {
        for text in ["ABCDEFGHJ", "ABCDEFGHJK", "ABCD-EFGH-J", "ABC2345", "ABCD.EFGH", "ABC.DE", "LTABCDEF", "ABCDEFG0", "ÄBCDEF", ""] {
            XCTAssertFalse(TogetherCode.isComplete(TogetherCode.typed(text)), text)
        }
        for text in [" ABCD-EFGH ", "abcd efgh", "-abcd–efgh-", "ABCDEFGH\n"] { XCTAssertEqual(TogetherCode.typed(text), "ABCDEFGH") }
        XCTAssertTrue(TogetherCode.isRelay(TogetherCode.typed(" abc-234 ")))
        XCTAssertFalse(TogetherCode.isRelay("ABCDEFGH"))
        for text in ["ABC", "ABC2345", "ABCDEFGHJ", "LTABCDEF", "ABCD.EFGH", "https://my"] { XCTAssertTrue(TogetherCode.isWrong(text), text) }
        for text in ["", "ABCDEFGH", "ABC234"] { XCTAssertFalse(TogetherCode.isWrong(text), text) }
        XCTAssertEqual(TogetherCode.field("abcd-efgh"), "ABCDEFGH")
        XCTAssertEqual(TogetherCode.field("https://my-relay"), "https://my-relay", "a link keeps its dashes")
        XCTAssertNil(TogetherInviteLink.parse("harbor://together?harbor-relay=wss://relay.example&harbor-room=ABC.DE"))
        XCTAssertEqual(TogetherInviteLink.parse("harbor://together?harbor-relay=wss://relay.example&harbor-room=abc234")?.room, "ABC234")
    }

    /// The same key as on a computer, worked out there.
    func testKeyIsTheSameAsOnAComputer() {
        let raw = SimpleRoomEngine.stretch(Data("ABCDEFGH".utf8), salt: Data("harbor-together|1".utf8), rounds: 600_000, count: 48)
        XCTAssertEqual(raw?.map { String(format: "%02x", $0) }.joined(), "f351b32ee9a8e38dd672f619c3d1dd07a0f1fc0465421657ff92725805bace701ed6dc56374b7502118e01a7ab7caac0")
    }

    func testAddressesAreReadLikeABrowserDoes() {
        let plain = SimpleRoomEngine.address("https://Image.TMDB.org/t/p/w500/a%20b.jpg?key=1")
        XCTAssertEqual(plain?["protocol"], "https:")
        XCTAssertEqual(plain?["hostname"], "image.tmdb.org")
        XCTAssertEqual(plain?["pathname"], "/t/p/w500/a%20b.jpg")
        XCTAssertEqual(plain?["port"], "")
        XCTAssertEqual(SimpleRoomEngine.address("https://me:pw@tmdb.org/a")?["username"], "me")
        XCTAssertEqual(SimpleRoomEngine.address("https://evil.example\\@tmdb.org/a") == nil, true)
        XCTAssertNil(SimpleRoomEngine.address("not an address"))
    }

    func testTwoPeopleMeetAndNothingReadableLeavesTheApp() async {
        let code = TogetherCode.generateSimple()
        let ana = person("Ana"), ben = person("Ben")
        var heard: [String] = [], invited: [TogetherPlayInvite] = []
        ben.onEvent = {
            if case .chat(_, let name, let text, _) = $0 { heard.append("\(name): \(text)") }
            if case .invite(_, _, let invite, _) = $0 { invited.append(invite) }
        }
        ana.join(code, mode: .start)
        await wait("the room opens") { ana.snapshot.connection == .joined }
        ben.join(code)
        await wait("Ben is in") { ben.snapshot.connection == .joined && ana.snapshot.participants.count == 2 }
        XCTAssertEqual(ana.snapshot.hostClientId, "id-Ana")

        ana.sendChat("Ready? 🍿")
        await wait("the chat arrives") { !heard.isEmpty }
        XCTAssertEqual(heard, ["Ana: Ready? 🍿"])

        ana.sendInvite(TogetherPlayInvite(mediaId: "tt0111161", mediaType: "movie", mediaTitle: "A film",
                                          posterUrl: "http://192.168.1.20:8096/poster?api_key=secret"))
        await wait("the invite arrives") { !invited.isEmpty }
        XCTAssertEqual(invited.first?.mediaId, "tt0111161")
        XCTAssertEqual(invited.first?.posterUrl, "https://images.metahub.space/poster/medium/tt0111161/img")

        let sent = String(decoding: server.seen.joined(), as: UTF8.self)
        for word in [code, "Ana", "Ready", "tt0111161", "secret"] { XCTAssertFalse(sent.contains(word), word) }
    }

    func testTheSameNameTwiceKeepsBothInTheRoom() async {
        let code = TogetherCode.generateSimple()
        let first = person("Sam"), second = person("Sam")
        let other = TogetherClient(url: "", clientId: "id-other", name: "Sam", color: nil, makeSimple: { [server] in
            SimpleRoomSocket(code: $0, mode: $1, clientId: $2,
                             engine: SimpleRoomEngine(script: Self.script, dial: { url, _ in PretendWire(url.absoluteString, server) }))
        })
        people.append(other)
        _ = second
        first.join(code, mode: .start)
        await wait("the room opens") { first.snapshot.connection == .joined }
        other.join(code)
        await wait("both names differ") { Set(first.snapshot.participants.map(\.name)) == ["Sam", "Sam (2)"] }
    }

    func testNoRoomWithThisCode() async {
        let ana = person("Ana")
        ana.join(TogetherCode.generateSimple())
        await wait("the answer", seconds: 16) { ana.snapshot.connection == .error }
        XCTAssertEqual(ana.snapshot.lastError, SimpleRoomText.noRoom)
    }

    func testTheRoomGoesOnWhenItsOwnerLeaves() async {
        let code = TogetherCode.generateSimple()
        let ana = person("Ana"), ben = person("Ben"), cleo = person("Cleo")
        ana.join(code, mode: .start)
        await wait("the room opens") { ana.snapshot.connection == .joined }
        ben.join(code)
        await wait("Ben is in") { ben.snapshot.connection == .joined }
        cleo.join(code)
        await wait("Cleo is in") { cleo.snapshot.connection == .joined && ben.snapshot.participants.count == 3 }
        ana.leave()
        await wait("two are left", seconds: 20) {
            ben.snapshot.participants.count == 2 && cleo.snapshot.participants.count == 2
                && ben.snapshot.hostClientId != nil && ben.snapshot.hostClientId != "id-Ana"
        }
        var heard: [String] = []
        cleo.onEvent = { if case .chat(_, _, let text, _) = $0 { heard.append(text) } }
        ben.sendChat("Still here")
        await wait("chat still works") { heard == ["Still here"] }
    }

    /// Only the owner heard a guest's goodbye: when both left at once, the guest stayed on everybody's list.
    func testAGuestWhoLeavesTogetherWithTheOwnerIsGone() async {
        let code = TogetherCode.generateSimple()
        let ana = person("Ana"), ben = person("Ben"), cleo = person("Cleo"), dee = person("Dee")
        ana.join(code, mode: .start)
        await wait("the room opens") { ana.snapshot.connection == .joined }
        for guest in [ben, cleo, dee] {
            guest.join(code)
            await wait("a guest is in") { guest.snapshot.connection == .joined }
        }
        await wait("everyone sees everyone") { people.allSatisfy { $0.snapshot.participants.count == 4 } }
        ana.leave()
        dee.leave()
        await wait("two are left", seconds: 15) {
            [ben, cleo].allSatisfy {
                $0.snapshot.participants.map(\.id).sorted() == ["id-Ben", "id-Cleo"] && $0.snapshot.hostClientId == "id-Ben"
            }
        }
    }

    /// The next one's first word overtook the last words of the one who left: with somebody that person stayed on the list, as host.
    func testLastWordsThatComeLateStillCount() async {
        let code = TogetherCode.generateSimple()
        let ana = person("Ana"), ben = person("Ben"), cleo = person("Cleo")
        ana.join(code, mode: .start)
        await wait("the room opens") { ana.snapshot.connection == .joined }
        let anas = server.wires
        ben.join(code)
        await wait("Ben is in") { ben.snapshot.connection == .joined }
        let two = server.wires
        cleo.join(code)
        await wait("Cleo is in") { cleo.snapshot.connection == .joined && ben.snapshot.participants.count == 3 }
        let cleos = server.wires.filter { wire in !two.contains { $0 === wire } }
        // Later than the next one's second word too: the first can be lost.
        server.late = { from, to in anas.contains { $0 === from } && cleos.contains { $0 === to } ? 4_000 : 0 }
        ana.leave()
        await wait("Ben has the room") { ben.snapshot.participants.count == 2 && ben.snapshot.hostClientId == "id-Ben" }
        await wait("Cleo knows it too", seconds: 5) {
            cleo.snapshot.participants.map(\.id).sorted() == ["id-Ben", "id-Cleo"] && cleo.snapshot.hostClientId == "id-Ben"
        }
    }

    func testInviteLinks() {
        let link = TogetherInviteLink(relayURL: "", room: "ABCDEFGH")
        XCTAssertEqual(link.webURL, "https://dynnx.github.io/harbor-together/#ABCD-EFGH")
        XCTAssertEqual(link.deepLink, "harbor://together?code=ABCD-EFGH")
        for text in [link.webURL, link.deepLink, "Join my Pier room ABCD-EFGH \(link.webURL)", "harbor://together?code=abcdefgh"] {
            XCTAssertEqual(TogetherInviteLink.parseAny(text), link, text)
        }
        XCTAssertNil(TogetherInviteLink.parseAny("harbor://together?code=ABCDEF"))
        XCTAssertNil(TogetherInviteLink.parseAny("https://example.com/harbor-together/#ABCD-EFGH"))
        let relay = TogetherInviteLink(relayURL: "wss://relay.example.workers.dev", room: "ABC234")
        XCTAssertEqual(TogetherInviteLink.parseAny(relay.webURL), relay)
        XCTAssertEqual(TogetherInviteLink.parseAny(relay.deepLink), relay)
    }

    func testASixLetterCodeWithoutARelayAsksForTheLink() {
        let ana = person("Ana")
        ana.join("ABC234")
        XCTAssertEqual(ana.snapshot.connection, .error)
        XCTAssertEqual(ana.snapshot.lastError, SimpleRoomText.needsLink)
    }
}

/// Takes MQTT packets and hands every message to whoever asked for its topic.
@MainActor
private final class PretendServer {
    var wires: [PretendWire] = []
    var seen: [Data] = []
    /// Milliseconds a message from one to another takes longer than usual.
    var late: (PretendWire, PretendWire) -> Int = { _, _ in 0 }
}

@MainActor
private final class PretendWire: SimpleRoomWire {
    var onOpen: (() -> Void)?
    var onBytes: ((Data) -> Void)?
    var onClose: (() -> Void)?
    let address: String
    let server: PretendServer
    var topics: Set<String> = []

    init(_ address: String, _ server: PretendServer) {
        self.address = address
        self.server = server
    }

    func start() {
        later {
            self.server.wires.append(self)
            self.onOpen?()
        }
    }

    private func later(_ more: Int = 0, _ work: @escaping @MainActor () -> Void) {
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(more + Int.random(in: 1...6))) { MainActor.assumeIsolated(work) }
    }

    func send(_ data: Data) {
        let packet = [UInt8](data)
        var at = 1
        while packet[at] & 128 != 0 { at += 1 }
        let body = Array(packet[(at + 1)...])
        switch packet[0] >> 4 {
        case 1: reply([0x20, 2, 0, 0])
        case 8:
            var i = 2
            while i < body.count {
                let n = Int(body[i]) << 8 | Int(body[i + 1])
                topics.insert(String(decoding: body[(i + 2)..<(i + 2 + n)], as: UTF8.self))
                i += 3 + n
            }
            reply([0x90, 3, body[0], body[1], 0])
        case 12: reply([0xD0, 0])
        case 3:
            server.seen.append(data)
            let n = Int(body[0]) << 8 | Int(body[1])
            let topic = String(decoding: body[2..<(2 + n)], as: UTF8.self)
            for wire in server.wires where wire.address == address && wire.topics.contains(topic) { wire.reply(packet, late: server.late(self, wire)) }
        default: break
        }
    }

    private func reply(_ bytes: [UInt8], late: Int = 0) { later(late) { self.onBytes?(Data(bytes)) } }

    func close() {
        server.wires.removeAll { $0 === self }
        onOpen = nil
        onBytes = nil
        onClose = nil
    }
}
