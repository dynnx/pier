import Network
import XCTest
@testable import Harbor

/// Which other Piers the cast list shows, with a made-up network.
@MainActor
final class CastListTests: XCTestCase {
    private final class Fake {
        var places: [HarborPlace] = []
        /// "host:port" to who answers there.
        var there: [String: HarborAddress.Info] = [:]
        var asked = 0, stopped = 0
        var hear: (@MainActor ([HarborPeer]) -> Void)?
        var blocked: (@MainActor () -> Void)?
        var waits: [Double] = []
        private var sleepers: [CheckedContinuation<Void, Never>] = []

        @MainActor func cast() -> HarborCast {
            HarborCast(HarborCast.Network(
                browse: { hear, blocked in
                    self.asked += 1; self.hear = hear; self.blocked = blocked
                    return { self.stopped += 1 }
                },
                info: { host, port in await self.info("\(host):\(port)") },
                places: { self.places },
                wait: { seconds in await self.sleep(seconds) }))
        }
        @MainActor private func info(_ at: String) -> HarborAddress.Info? { there[at] }
        @MainActor private func sleep(_ seconds: Double) async {
            waits.append(seconds)
            await withCheckedContinuation { sleepers.append($0) }
        }
        /// The pause is over.
        @MainActor func tick() async {
            await settle()
            let all = sleepers
            sleepers = []
            all.forEach { $0.resume() }
            await settle()
        }
        @MainActor func settle() async { for _ in 0..<40 { await Task.yield(); try? await Task.sleep(for: .milliseconds(1)) } }
    }

    private func place(_ id: String, _ name: String = "PC", _ port: Int = 51512, host: String = "192.168.1.9", kind: String? = "mac") -> HarborPlace {
        HarborPlace(id: id, name: name, kind: kind, host: host, port: port)
    }
    private func info(_ id: String, _ name: String = "PC", kind: String? = nil) -> HarborAddress.Info {
        HarborAddress.Info(app: "HarborTV", id: id, name: name, kind: kind)
    }
    private func announced(_ id: String, _ name: String = "PC") -> HarborPeer {
        HarborPeer(id: id, name: name, kind: "mac", endpoint: .service(name: name, type: "_harbor-link._tcp", domain: "local.", interface: nil))
    }

    func testAPairedOneThatIsNotAnnouncedIsListedByItsAddress() async {
        let net = Fake(); net.places = [place("pc")]; net.there = ["192.168.1.9:51512": info("pc", "Desk PC")]
        let cast = net.cast(); cast.begin(); await net.settle()
        XCTAssertEqual(cast.peers.map(\.id), ["pc"])
        XCTAssertEqual(cast.peers.first?.name, "Desk PC", "its name of today")
        XCTAssertEqual(cast.peers.first?.brand, "Computer", "what it is comes from the pairing, its answer doesn't say")
        cast.end(); XCTAssertEqual(cast.peers, [])
        await net.tick()
    }

    func testAsleepOrSomebodyElseThereIsNotListed() async {
        let net = Fake(); net.places = [place("pc"), place("tv", "TV", 9, host: "192.168.1.10")]
        net.there = ["192.168.1.10:9": info("another")]
        let cast = net.cast(); cast.begin(); await net.settle()
        XCTAssertEqual(cast.peers, [])
        cast.end(); await net.tick()
    }

    func testAnnouncedAndKnownIsOneEntryAndTheAnnouncedOneCounts() async {
        let net = Fake(); net.places = [place("pc")]; net.there = ["192.168.1.9:51512": info("pc")]
        let cast = net.cast(); cast.begin(); await net.settle()
        XCTAssertEqual(cast.peers.first?.isByAddress, true)
        net.hear?([announced("pc"), announced("pc"), announced(HarborCastHost.deviceID, "me")])
        XCTAssertEqual(cast.peers.map(\.id), ["pc"])
        XCTAssertEqual(cast.peers.first?.isByAddress, false)
        // Announced from a new address while nobody answers at the old one.
        net.there = [:]; await net.tick()
        net.hear?([announced("pc")])
        XCTAssertEqual(cast.peers.map(\.isByAddress), [false])
        cast.end(); await net.tick()
    }

    func testTwoPiersOnOneComputerAreTwoEntries() async {
        let net = Fake(); net.places = [place("pc", "PC", 51512), place("beta", "PC (Beta)", 51513), place("old", "Old", 51513)]
        net.there = ["192.168.1.9:51512": info("pc"), "192.168.1.9:51513": info("beta", "PC (Beta)")]
        let cast = net.cast(); cast.begin(); await net.settle()
        XCTAssertEqual(cast.peers.map(\.id), ["pc", "beta"])
        cast.end(); await net.tick()
    }

    func testOneThatWakesUpAppearsAndOneThatSleepsGoesWhileTheListIsOpen() async {
        let net = Fake(); net.places = [place("pc")]
        let cast = net.cast(); cast.begin()
        for _ in 0..<3 { await net.tick() }
        XCTAssertFalse(cast.looking); XCTAssertEqual(cast.peers, [])
        net.there = ["192.168.1.9:51512": info("pc")]; await net.tick()
        XCTAssertEqual(cast.peers.map(\.id), ["pc"])
        net.there = [:]; await net.tick()
        XCTAssertEqual(cast.peers, [])
        cast.end(); await net.tick()
    }

    func testItAsksThreeTimesAndAgainWhenTold() async {
        let net = Fake(); let cast = net.cast(); cast.begin(); await net.settle()
        XCTAssertEqual(net.asked, 1); XCTAssertTrue(cast.looking)
        cast.begin(); await net.settle(); XCTAssertEqual(net.asked, 1, "opened twice is one search")
        await net.tick(); XCTAssertEqual(net.asked, 2); XCTAssertTrue(cast.looking)
        await net.tick(); XCTAssertEqual(net.asked, 3); XCTAssertTrue(cast.looking)
        await net.tick(); XCTAssertFalse(cast.looking)
        await net.tick(); XCTAssertEqual(net.asked, 3)
        XCTAssertEqual(net.stopped, 2, "one listener at a time")
        cast.searchAgain(); await net.settle()
        XCTAssertTrue(cast.looking); XCTAssertEqual(net.asked, 4)
        net.hear?([announced("pc")]); XCTAssertEqual(cast.peers.count, 1)
        cast.end(); XCTAssertEqual(net.stopped, 4); XCTAssertFalse(cast.looking)
        await net.tick(); XCTAssertEqual(net.asked, 4, "closed is closed")
    }

    func testTheListDoesNotBlinkBetweenTwoQuestionsButOneThatLeftGoes() async {
        let net = Fake(); let cast = net.cast(); cast.begin(); await net.settle()
        let first = net.hear
        first?([announced("pc"), announced("tv", "TV")]); await net.tick()
        XCTAssertEqual(cast.peers.count, 2, "asked again, not answered yet")
        first?([]); XCTAssertEqual(cast.peers.count, 2, "the old listener has no say any more")
        net.hear?([announced("tv", "TV")]); XCTAssertEqual(cast.peers.count, 2, "the first part of an answer")
        net.hear?([announced("tv", "TV"), announced("pc")]); net.hear?([announced("tv", "TV")])
        XCTAssertEqual(cast.peers.map(\.id), ["tv"], "seen leaving")
        await net.tick(); await net.tick()
        XCTAssertFalse(cast.looking); XCTAssertEqual(cast.peers.map(\.id), ["tv"], "the last answer got lost, the earlier ones count")
        cast.searchAgain(); for _ in 0..<3 { await net.tick() }
        XCTAssertEqual(cast.peers, [], "a whole new search heard nothing")
        cast.end(); await net.tick()
    }

    func testClosedWhileLookingAnAddressUpAddsNothing() async {
        let net = Fake(); let cast = net.cast(); cast.begin()
        cast.typed = "127.0.0.1:9"; cast.addTyped(); XCTAssertTrue(cast.isAdding)
        cast.end(); XCTAssertFalse(cast.isAdding)
        cast.begin(); try? await Task.sleep(for: .seconds(1))
        XCTAssertEqual(cast.peers, []); XCTAssertNil(cast.addProblem)
        cast.end(); await net.tick()
    }

    func testNotAllowedToSearchIsSaidAndGoesAwayOnceAllowed() async {
        let net = Fake(); let cast = net.cast(); cast.begin(); await net.settle()
        net.blocked?()
        XCTAssertEqual(cast.problem, HarborCastHost.blockedText); XCTAssertFalse(cast.looking)
        await net.tick(); net.hear?([announced("pc")])
        XCTAssertNil(cast.problem); XCTAssertEqual(cast.peers.count, 1)
        cast.end(); await net.tick()
    }

    func testWhyATitleCantGoIsAlwaysOnePlainLine() {
        for one in [HarborCastRefusal.live, .file, .unknown] {
            XCTAssertFalse(one.words.isEmpty); XCTAssertFalse(one.words.contains("\n")); XCTAssertLessThan(one.words.count, 110)
        }
    }

    func testOnlyAddressesAtHome() {
        XCTAssertEqual(HarborAddress.home(" http://192.168.1.5:51512/remote ")?.port, 51512)
        XCTAssertEqual(HarborAddress.home("192.168.1.5")?.port, 8787)
        for bad in ["", "8.8.8.8:80", "example.com", "192.168.1", "192.168.1.5:99999", "https://192.168.1.5"] { XCTAssertNil(HarborAddress.home(bad), bad) }
    }
}

/// The same list against a real little Pier on this machine.
@MainActor
final class CastAddressTests: XCTestCase {
    /// Answers like the desktop: /info, a code, and a title for whoever has the token.
    private final class Pier: @unchecked Sendable {
        let listener = try! NWListener(using: .tcp, on: .any)
        var id: String
        var knows = true
        var asked: [String] = [], tokens: [String] = []
        init(_ id: String) { self.id = id }
        var port: Int { Int(listener.port!.rawValue) }
        func start() async {
            listener.newConnectionHandler = { [self] one in one.start(queue: .main); read(one, Data()) }
            listener.start(queue: .main)
            for _ in 0..<200 where listener.port == nil || listener.port == .any { try? await Task.sleep(for: .milliseconds(10)) }
        }
        private func read(_ one: NWConnection, _ old: Data) {
            one.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [self] data, _, done, _ in
                let all = old + (data ?? Data()), text = String(decoding: all, as: UTF8.self)
                guard let head = text.range(of: "\r\n\r\n") else { if !done { read(one, all) }; return }
                let lines = text[..<head.lowerBound].split(separator: "\r\n")
                let length = lines.first { $0.lowercased().hasPrefix("content-length:") }.flatMap { Int($0.split(separator: ":")[1].trimmingCharacters(in: .whitespaces)) } ?? 0
                guard text[head.upperBound...].utf8.count >= length else { read(one, all); return }
                let path = String(lines[0].split(separator: " ")[1])
                asked.append(path)
                let token = lines.first { $0.lowercased().hasPrefix("authorization:") }.map(String.init)
                if token != nil { tokens.append(path) }
                var status = 200, body = "{}"
                switch path {
                case "/remote/v1/info": body = #"{"app":"HarborTV","api":1,"sync":1,"id":"\#(id)","name":"Test PC (Beta)"}"#
                case "/remote/v1/pair/finish": body = #"{"token":"new-token"}"#; knows = true
                case "/remote/v1/open": if !knows { status = 401; body = #"{"error":"unpaired"}"# }
                default: break
                }
                one.send(content: Data("HTTP/1.1 \(status) X\r\nContent-Type: application/json\r\nContent-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n\(body)".utf8),
                         completion: .contentProcessed { _ in one.cancel() })
            }
        }
    }

    private func until(_ what: String, _ done: () -> Bool) async {
        for _ in 0..<600 where !done() { try? await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(done(), what)
    }
    private func quiet() -> HarborCast {
        HarborCast(HarborCast.Network(browse: { _, _ in {} }, info: { await HarborAddress.info($0, $1) }, places: { HarborCastHost.places },
                                      wait: { try? await Task.sleep(for: .seconds($0 / 50)) }))
    }
    private func job(_ sent: @escaping (HarborPeer) -> Void) -> HarborCast.Job {
        HarborCast.Job(title: { HarborCastTitle(type: "movie", ids: ["tt0000001"], name: "Made up", poster: nil, season: nil, episode: nil, position: 5) },
                       pause: {}, resume: {}, sent: sent)
    }

    func testAddedByAddressPairedAndThenListedWithoutBeingAnnounced() async {
        let id = "test-\(UUID().uuidString)", pier = Pier(id); await pier.start()
        defer { HarborCastHost.forget(id); pier.listener.cancel() }
        let cast = quiet(); cast.begin()
        cast.typed = "127.0.0.1:\(pier.port)"; cast.addTyped()
        await until("listed") { cast.peers.map(\.id) == [id] }
        XCTAssertEqual(cast.typed, ""); XCTAssertFalse(cast.isPaired(cast.peers[0]))
        XCTAssertFalse(pier.asked.contains("/remote/v1/pair/start"), "adding shows no code over there")
        XCTAssertEqual(cast.peers[0].brand, "Pier", "not taken for an Apple TV")
        try? await Task.sleep(for: .seconds(1)); XCTAssertEqual(cast.peers.map(\.id), [id], "stays through the next looks")
        var went = 0
        cast.pick(cast.peers[0], job { _ in went += 1 })
        await until("asks for the code") { if case .code = cast.stage { true } else { false } }
        cast.submit(code: "1234"); await until("sent") { went == 1 }
        cast.end()
        XCTAssertEqual(HarborCastHost.places.first { $0.id == id }?.port, pier.port, "remembered")
        let later = quiet(); later.begin(); await until("listed next time") { later.peers.map(\.id).contains(id) }
        // Forgotten over there: it asks for a code again instead of only failing.
        pier.knows = false
        later.pick(later.peers.first { $0.id == id }!, job { _ in went += 1 })
        await until("new code") { if case .code = later.stage { true } else { false } }
        XCTAssertNotNil(later.problem); XCTAssertNil(HarborCastHost.token(for: id))
        later.back(); try? await Task.sleep(for: .seconds(1))
        XCTAssertTrue(later.peers.contains { $0.id == id }, "Back, and it is still there to be chosen again")
        later.pick(later.peers.first { $0.id == id }!, job { _ in went += 1 })
        await until("code again") { if case .code = later.stage { true } else { false } }
        later.submit(code: "1234"); await until("sent again") { went == 2 }
        later.end()
    }

    func testATokenIsNotSentToSomebodyElseAtThatAddress() async {
        let id = "test-\(UUID().uuidString)", pier = Pier(id); await pier.start()
        defer { HarborCastHost.forget(id); pier.listener.cancel() }
        let peer = HarborPeer(id: id, name: "PC", kind: "mac", endpoint: .hostPort(host: "127.0.0.1", port: .init(rawValue: UInt16(pier.port))!), isByAddress: true)
        HarborCastHost.keep("secret-made-up", for: peer, host: "127.0.0.1", port: pier.port, key: nil)
        let cast = quiet(); cast.begin(); await until("listed") { cast.peers.contains { $0.id == id } }
        let listed = cast.peers.first { $0.id == id }!
        pier.id = "somebody-else"
        cast.pick(listed, job { _ in XCTFail("sent") }); await until("said") { cast.problem != nil }
        // The iPhone's remote follows a paired screen by itself (/state); the cast list must not send anything there.
        XCTAssertEqual(pier.tokens.filter { $0 != "/remote/v1/state" }, []); XCTAssertFalse(pier.asked.contains("/remote/v1/open"))
        cast.end()
    }

    func testANewAddressIsRememberedOnceATitleWentThere() async {
        let id = "test-\(UUID().uuidString)", pier = Pier(id); await pier.start()
        defer { HarborCastHost.forget(id); pier.listener.cancel() }
        let peer = HarborPeer(id: id, name: "PC", kind: "mac", endpoint: .hostPort(host: "127.0.0.1", port: .init(rawValue: UInt16(pier.port))!))
        HarborCastHost.keep("made-up", for: peer, host: "127.0.0.1", port: 9, key: nil)
        let cast = quiet(); cast.begin()
        cast.typed = "127.0.0.1:\(pier.port)"; cast.addTyped(); await until("listed") { cast.peers.contains { $0.id == id } }
        XCTAssertTrue(cast.isPaired(cast.peers.first { $0.id == id }!), "still paired, no new code")
        var went = false
        cast.pick(cast.peers.first { $0.id == id }!, job { _ in went = true }); await until("sent") { went }
        XCTAssertEqual(HarborCastHost.places.first { $0.id == id }?.port, pier.port)
        cast.end()
    }

    func testATypedAddressStaysWhileItsOldOneIsStillBeingAsked() async {
        let id = "test-\(UUID().uuidString)", pier = Pier(id); await pier.start()
        defer { pier.listener.cancel() }
        let old = HarborPlace(id: id, name: "PC", kind: "mac", host: "192.168.1.250", port: 1)
        let cast = HarborCast(HarborCast.Network(browse: { _, _ in {} }, info: { host, port in
            guard host == "127.0.0.1" else { try? await Task.sleep(for: .seconds(1)); return nil }
            return await HarborAddress.info(host, port)
        }, places: { [old] }, wait: { try? await Task.sleep(for: .seconds($0 / 50)) }))
        cast.begin(); cast.typed = "127.0.0.1:\(pier.port)"; cast.addTyped()
        await until("listed") { cast.peers.map(\.id) == [id] }
        for _ in 0..<150 { try? await Task.sleep(for: .milliseconds(10)); if cast.peers.map(\.id) != [id] { XCTFail("went away"); break } }
        XCTAssertEqual(cast.peers.first?.brand, "Computer", "what it is comes from the pairing")
        cast.end()
    }

    func testAnAnnouncementThatLeadsNowhereFallsBackToTheKnownAddress() async {
        let id = "test-\(UUID().uuidString)", pier = Pier(id); await pier.start()
        defer { HarborCastHost.forget(id); pier.listener.cancel() }
        let gone = HarborPeer(id: id, name: "PC", kind: "mac", endpoint: .hostPort(host: "127.0.0.1", port: 9))
        HarborCastHost.keep("made-up", for: gone, host: "127.0.0.1", port: pier.port, key: nil)
        let cast = quiet(); cast.begin()
        var went = false
        cast.pick(gone, job { _ in went = true })
        // Closed and opened again before the answer: it still counts.
        cast.end(); cast.begin()
        await until("sent") { went }
        cast.end()
    }

    func testWrongAddressesAndThisDevice() async {
        let pier = Pier(HarborCastHost.deviceID); await pier.start(); defer { pier.listener.cancel() }
        let cast = quiet(); cast.begin()
        for (text, words) in [("8.8.8.8:80", "Type the address"), ("127.0.0.1:9", "isn't answering at 127.0.0.1:9"), ("127.0.0.1:\(pier.port)", "That is this")] {
            cast.typed = text; cast.addTyped(); await until(text) { cast.addProblem?.contains(words) == true && !cast.isAdding }
            XCTAssertEqual(cast.typed, text, "stays, to be corrected"); XCTAssertEqual(cast.peers, [])
        }
        cast.end()
    }
}
