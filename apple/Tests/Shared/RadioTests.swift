import XCTest
@testable import Harbor

/// Live radio: which stations are shown to whom, how the directory is asked, and how favorites travel. The rules and examples are the computer's.
@MainActor
final class RadioTests: XCTestCase {
    private func uuid(_ n: Int) -> String { String(format: "00000000-0000-4000-8000-%012d", n) }
    private func row(_ n: Int, _ more: [String: LinkValue] = [:]) -> LinkValue {
        .object([
            "stationuuid": .string(uuid(n)), "name": .string("Harbor FM \(n)"), "url": .string("http://radio.example/\(n)"),
            "url_resolved": .string("https://stream.example/\(n).mp3"), "favicon": .string("https://radio.example/logo.png"),
            "tags": .string("jazz,Smooth Jazz"), "countrycode": .string("de"), "language": .string("german"), "codec": .string("MP3"),
        ].merging(more) { $1 })
    }
    private func station(_ n: Int) -> Station {
        Station(id: uuid(n), name: "Harbor FM \(n)", url: "https://stream.example/\(n)", logo: "https://stream.example/\(n).png", country: "DE", language: "german", tags: ["jazz"])
    }

    func testAStationIsReadAndOneThatCantBePlayedIsLeftOut() {
        let one = Station(directory: row(1))
        XCTAssertEqual(one?.id, uuid(1))
        XCTAssertEqual(one?.url, "https://stream.example/1.mp3")
        XCTAssertEqual(one?.country, "DE")
        XCTAssertEqual(one?.tags, ["jazz", "smooth jazz"])
        XCTAssertEqual(Station(directory: row(1, ["url_resolved": .string("")]))?.url, "http://radio.example/1")
        XCTAssertEqual(Station(directory: row(1, ["favicon": .string("http://radio.example/a.png")]))?.logo, "")
        XCTAssertEqual(Station(directory: row(1, ["name": .string("A\u{202E}b\u{0}  c")]))?.name, "A b c")
        XCTAssertEqual(Station(directory: row(1, ["codec": .string("OGG")]))?.isPlayable, false)
        XCTAssertNil(Station(directory: .null))
        XCTAssertNil(Station(directory: row(1, ["stationuuid": .string("1")])))
        XCTAssertNil(Station(directory: row(1, ["name": .string(" ")])))
        XCTAssertNil(Station(directory: row(1, ["url": .string("file:///etc/passwd"), "url_resolved": .string("javascript:alert(1)")])))
    }

    func testAStationCantLeadIntoTheHome() {
        for home in ["http://192.168.1.1/a", "http://localhost:80/a", "http://nas.local/a", "http://[::1]/a", "http://router/a", "http://fritz.box/a", "http://fritz.box./a",
                     "http://2130706433/a", "http://0x7f.1/a", "http://10.0.0.1:8000/", "http://printer.home/a"] {
            XCTAssertNil(Station(directory: row(1, ["url": .string(home), "url_resolved": .string(home)])), home)
        }
    }

    func testAChildGetsMusicNotTalkNotTheUnknown() {
        func ok(_ name: String, _ tags: String...) -> Bool { Station(id: uuid(1), name: name, tags: tags).suitsChild }
        XCTAssertTrue(ok("Harbor Jazz", "jazz"))
        XCTAssertTrue(ok("Hits", "adult contemporary", "hits"))
        XCTAssertTrue(ok("Kinderradio", "kinder"))
        XCTAssertTrue(ok("Harbor", "음악"))
        XCTAssertTrue(ok("Harbor", "音楽番組"))
        XCTAssertTrue(ok("Harbor", "Música"))
        XCTAssertFalse(ok("Harbor FM"))
        XCTAssertFalse(ok("Harbor FM", "local"))
        XCTAssertFalse(ok("Harbor", "pop", "news"))
        XCTAssertFalse(ok("Harbor", "talk radio"))
        XCTAssertFalse(ok("Politics now", "rock"))
        XCTAssertFalse(ok("Новости", "музыка"))
        XCTAssertFalse(ok("Uncensored rap", "hip hop", "hits"))
        XCTAssertFalse(ok("Rock 18+", "rock"))
        XCTAssertFalse(ok("Sexy lounge", "lounge", "music"))
        XCTAssertTrue(Station(id: uuid(1), name: "Harbor", tags: ["porn"]).isAdult)
        XCTAssertFalse(Station(id: uuid(1), name: "Harbor", tags: ["adult contemporary"]).isAdult)
        XCTAssertFalse(Station(id: uuid(1), name: "Sex Pistols Radio", tags: ["punk"]).isAdult)
    }

    // MARK: The directory

    private final class Web: @unchecked Sendable {
        private let lock = NSLock()
        private var _asked: [URL] = []
        var answer: @Sendable (URL) -> LinkValue? = { _ in .array([]) }
        var clock = 1_800_000_000.0
        var asked: [URL] { lock.withLock { _asked } }
        func ask(_ url: URL) throws -> Data {
            lock.withLock { _asked.append(url) }
            guard let value = answer(url) else { throw URLError(.cannotConnectToHost) }
            return value.data
        }
    }
    nonisolated private static let servers = LinkValue.array(["three1.api.radio-browser.info", "one1.api.radio-browser.info", "two1.api.radio-browser.info", "evil.example"].map { .object(["name": .string($0)]) })
    private func directory(_ web: Web) -> StationDirectory {
        let name = "radio-tests-\(UUID().uuidString)", defaults = UserDefaults(suiteName: name)!
        addTeardownBlock { UserDefaults().removePersistentDomain(forName: name) }
        return StationDirectory(defaults: defaults, now: { Date(timeIntervalSince1970: web.clock) }) { url, _ in try web.ask(url) }
    }

    func testOnlyServersOfTheDirectoryAreAskedAndAnswersAreKept() async throws {
        let web = Web(), one = row(1), directory = directory(web)
        web.answer = { $0.path == "/json/servers" ? Self.servers : .array([one]) }
        let first = try await directory.search(.init(name: "a"))
        XCTAssertEqual(first.stations.count, 1)
        XCTAssertFalse(first.more)
        _ = try await directory.search(.init(name: "b"))
        _ = try await directory.search(.init(name: "b"))
        XCTAssertEqual(web.asked.count, 3)
        XCTAssertTrue(web.asked.dropFirst().allSatisfy { ["one1", "two1", "three1"].contains($0.host!.components(separatedBy: ".")[0]) })
        web.clock += 90_000
        _ = try await directory.search(.init(name: "b"))
        XCTAssertEqual(web.asked.count, 4, "the servers are held for the visit")
    }

    func testTheNextServerIsAskedAndWhenAllFailTheListIsAskedAgain() async throws {
        let web = Web(), two = row(2), directory = directory(web)
        nonisolated(unsafe) var failed = ""
        web.answer = { url in
            if url.path == "/json/servers" { return Self.servers }
            if failed.isEmpty { failed = url.host! }
            return url.host == failed ? nil : .array([two])
        }
        let found = try await directory.search(.init(name: "c"))
        XCTAssertEqual(found.stations.first?.id, uuid(2))
        web.answer = { $0.path == "/json/servers" ? Self.servers : nil }
        do { _ = try await directory.search(.init(name: "d")); XCTFail("nothing answered") } catch {}
        web.answer = { $0.path == "/json/servers" ? Self.servers : .array([two]) }
        let again = try await directory.search(.init(name: "d"))
        XCTAssertEqual(again.stations.count, 1)
        XCTAssertEqual(web.asked.filter { $0.path == "/json/servers" }.count, 2)
    }

    func testASearchSaysWhatIsWantedAndNothingElse() {
        let path = StationDirectory.path(.init(name: " Kiel & Ö ", country: "DE", language: "german", kind: "hiphop"), page: 2)
        let items = URLComponents(string: "https://a.example" + path)!.queryItems!
        XCTAssertEqual(Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") }), [
            "hidebroken": "true", "order": "clickcount", "reverse": "true", "limit": "60", "offset": "120", "name": "Kiel & Ö",
            "countrycode": "DE", "language": "german", "languageExact": "true", "tag": "hip",
        ])
    }

    func testAFullPageSaysThereIsMoreWhateverWasLeftOut() async throws {
        let web = Web(), directory = directory(web), rows = LinkValue.array((0..<60).map { row($0, $0 < 5 ? ["tags": .string("porn")] : [:]) })
        web.answer = { $0.path == "/json/servers" ? Self.servers : rows }
        let page = try await directory.search(.init(name: "full"))
        XCTAssertEqual(page.stations.count, 55)
        XCTAssertTrue(page.more)
    }

    func testLanguagesAreRealOnesOnce() async throws {
        let web = Web(), directory = directory(web)
        web.answer = { url in
            url.path == "/json/servers" ? Self.servers : .array([("german", "de", 9), ("deutsch", "de", 3), ("all of them", "", 5), ("", "fr", 1)].map {
                .object(["name": .string($0.0), "iso_639": .string($0.1), "stationcount": .number(Double($0.2))])
            })
        }
        let found = try await directory.languages(Locale(identifier: "en"))
        XCTAssertEqual(found, [.init(id: "german", title: "German", count: 9)])
    }

    // MARK: Favorites on every device

    private struct Device {
        var book = StationBook()
        mutating func sync(_ file: inout [String: LinkItem]) -> Int {
            let news = book.round(file)
            file.merge(news) { $1 }
            return news.count
        }
        var names: [String] { book.favorites.map(\.name) }
        /// Kept and read again, as after a restart.
        mutating func restart() throws { book = try JSONDecoder().decode(StationBook.self, from: JSONEncoder().encode(book)) }
    }

    func testAFavoriteTravelsByItsIdAndComesOffEverywhere() throws {
        var a = Device(), b = Device(), file: [String: LinkItem] = [:]
        a.book.toggle(station(1), now: 1000)
        XCTAssertEqual(a.sync(&file), 1)
        XCTAssertFalse(String(decoding: LinkSync.value(file).data, as: UTF8.self).contains("://"))
        XCTAssertEqual(a.sync(&file), 0)
        XCTAssertEqual(b.sync(&file), 0)
        XCTAssertEqual(b.names, ["Harbor FM 1"])
        XCTAssertEqual(b.book.favorites[0].url, "")
        var renamed = station(1); renamed.name = "New name"
        b.book.refresh([renamed])
        XCTAssertEqual(b.book.favorites[0].url, "https://stream.example/1")
        XCTAssertEqual(b.names, ["Harbor FM 1"], "two devices would keep telling each other a new name")
        XCTAssertEqual(b.sync(&file), 0)
        try b.restart()
        b.book.toggle(station(1), now: 5000)
        XCTAssertEqual(b.sync(&file), 1)
        try a.restart()
        XCTAssertEqual(a.sync(&file), 0)
        XCTAssertEqual(a.names, [])
        // Chosen again: it goes out again, also with a clock that runs behind.
        a.book.toggle(station(1), now: 2000)
        XCTAssertEqual(a.sync(&file), 1)
        XCTAssertEqual(b.sync(&file), 0)
        XCTAssertEqual(b.names, ["Harbor FM 1"])
        XCTAssertEqual(b.sync(&file) + a.sync(&file), 0)
    }

    func testFavoritesFromBeforeSigningInAreJoinedNotLost() {
        var a = Device(), b = Device(), file: [String: LinkItem] = [:]
        a.book.toggle(station(1), now: 1000)
        b.book.toggle(station(2), now: 2000)
        _ = a.sync(&file); _ = b.sync(&file); _ = a.sync(&file)
        XCTAssertEqual(a.names, ["Harbor FM 2", "Harbor FM 1"])
        XCTAssertEqual(b.names, a.names)
        // A store that was lost takes nothing off anywhere.
        a.book = StationBook()
        XCTAssertEqual(a.sync(&file), 0)
        XCTAssertEqual(a.names, ["Harbor FM 2", "Harbor FM 1"])
    }

    func testAFileThatWouldTakeOffFarTooMuchDoesnt() {
        var a = Device(), file: [String: LinkItem] = [:]
        for n in 0..<30 { a.book.toggle(station(n), now: Double(1000 + n)) }
        _ = a.sync(&file)
        for key in file.keys { file[key] = LinkItem(at: 9000, v: .null) }
        a.book.toggle(station(40), now: 9500)
        _ = a.sync(&file)
        XCTAssertEqual(a.names.count, 31)
        XCTAssertEqual(file["radio|" + uuid(40)]?.v.isNull, false)
    }

    func testWhatANewerPierKeepsInALineStays() {
        var a = Device(), file: [String: LinkItem] = [:]
        a.book.toggle(station(1), now: 1000)
        _ = a.sync(&file)
        file["radio|" + uuid(1)] = LinkItem(at: 1500, v: .object((file["radio|" + uuid(1)]!.v.object ?? [:]).merging(["note": .string("later")]) { $1 }))
        a.book.toggle(station(1), now: 2000)
        a.book.toggle(station(1), now: 3000)
        _ = a.sync(&file)
        XCTAssertEqual(file["radio|" + uuid(1)]?.v["note"]?.string, "later")
    }

    func testRecentsStayHereAndEndSomewhere() throws {
        var a = Device(), file: [String: LinkItem] = [:]
        for n in 0..<30 { a.book.remember(station(n), now: Double(n)) }
        a.book.remember(station(20), now: 99)
        XCTAssertEqual(a.book.recents.count, 24)
        XCTAssertEqual(a.book.recents.first?.id, uuid(20))
        XCTAssertEqual(a.sync(&file), 0)
        try a.restart()
        XCTAssertEqual(a.book.recents.count, 24)
    }

    func testTheExamplesEveryAppIsTestedAgainst() throws {
        let raw = LinkValue(data: try Data(contentsOf: Self.examples))
        let rounds = try XCTUnwrap(raw?["rounds"]?.array)
        XCTAssertGreaterThan(rounds.count, 10)
        func items(_ value: LinkValue?) -> [String: LinkItem] { (value?.object ?? [:]).mapValues { LinkItem(at: $0["at"]?.number ?? 0, v: $0["v"] ?? .null) } }
        for one in rounds {
            let name = one["name"]?.string ?? "", keys = ["file", "local", "known", "gone"].flatMap { (one[$0]?.object ?? [:]).keys }
            for prefix in Set(keys.map { $0.components(separatedBy: "|")[0] + "|" }) {
                func mine<V>(_ all: [String: V]) -> [String: V] { all.filter { $0.key.hasPrefix(prefix) } }
                let known = one["known"]?.object.map(OwnLines.known)
                let round = OwnLines.round(prefix, items(one["file"]), local: mine(items(one["local"])), known: known.map(mine),
                                           gone: mine((one["gone"]?.object ?? [:]).compactMapValues(\.number)), timed: prefix == "rate|")
                XCTAssertEqual(round.news, mine(items(one["news"])), name)
                XCTAssertEqual(round.take, mine(items(one["take"])), name)
            }
        }
    }
    private static let examples = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "../../../tools/parity/examples/own.json").standardized
}
