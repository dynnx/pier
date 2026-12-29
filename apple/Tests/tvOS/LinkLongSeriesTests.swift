@testable import Harbor
import XCTest

/// A series taken off by hand on another device (BUG 884, 1221) while lists too long for one value (BUG 727) travel in the same messages.
@MainActor
final class LinkLongSeriesTests: XCTestCase {
    /// `parts`: with this version. `log`: 1060104 and the computer. `old`: up to 1.6.0, which only knows the newest list.
    enum Kind { case parts, log, old }

    @MainActor final class Side {
        let name: String, kind: Kind
        var ahead = 0.0
        var held: (name: String, rows: [String])?
        /// What this device calls its titles, where that isn't the usual name.
        var names: [String: String] = [:]
        /// All of them are called this.
        var film: String?
        /// It takes no more than this.
        var room = Int.max
        /// How many titles have made room here.
        var freed = 0
        /// It also takes titles without a name, and has those.
        var takesBare = false, bare: Set<String> = []
        var isClosed = false, lost: Double?
        var book = LinkBook(), disk: Data?, placed = 0
        /// Closed right before or after its store is written.
        var places: [String: Double] = [:], ended: Set<String> = [], placesRest: [String: Double]?
        var stops: Bool?, rest: (Data?, (name: String, rows: [String])?)?

        init(_ name: String, _ kind: Kind = .parts) { (self.name, self.kind) = (name, kind); open(0) }
        func store() { if let data = book.takeChanges() { disk = data } }
        func open(_ now: Double) {
            store()
            if let rest { (disk, held, self.rest) = (rest.0, rest.1, nil); places = placesRest! }
            book = LinkBook(data: disk, now: now)
            if kind != .old { book.save = { [unowned self] in store() } }
        }
        private func change(_ to: (name: String, rows: [String])?) {
            if stops == true { (stops, rest) = (nil, (disk, held)); placesRest = places }
            held = to
            placed += 1
            if stops == false { (stops, rest) = (nil, (disk, held)); placesRest = places }
        }
        func row(_ id: String) -> LinkValue {
            LinkSync.listRow(id: id, type: "movie", name: bare.contains(id) ? "" : names[id] ?? film ?? "The Name of the Film \(id)", poster: "https://images.metahub.space/poster/medium/\(id)/img")
        }
        var titles: [String] { held?.rows ?? [] }
        lazy var table: LinkTable = {
            var line = LinkLine(key: "list|", read: { [unowned self] in
                guard let held else { return [:] }
                let rows = held.rows.prefix(500).map(row), count = LinkSync.listCount(rows)
                var out: [String: LinkValue] = ["name": .string(held.name), "items": .array(Array(rows.prefix(count)))]
                if kind != .old, count < rows.count { out["more"] = .bool(true) }
                return ["list|a": .object(out)]
            }, write: { [unowned self] in
                guard let value = $0["list|a"] else { return }
                guard value["items"] != nil else { return change(nil) }
                let rows = LinkSync.listRows(value).map(\.id)
                change((value["name"]?.string ?? "", kind == .old ? rows : LinkSync.list(rows, held: titles, went: LinkSync.listCount(titles.map(row)), been: LinkSync.went("list|a"),
                                                                                         cut: LinkSync.isCut(value), off: LinkSync.takenOff(value), id: { $0 })))
            })
            line.lost = { [unowned self] in isClosed ? .infinity : lost }
            if kind == .old { return LinkTable([line]) }
            line = line.joined { [unowned self] _ in held.map { Set($0.rows) } }
            if kind == .log { return LinkTable([line]) }
            line.takesBare = takesBare
            line.freed = { [unowned self] in freed }
            line.whole = { [unowned self] _ in held.map { held in LinkWhole(name: held.name, ids: held.rows) { Dictionary(uniqueKeysWithValues: held.rows.map { ($0, self.row($0)) }) } } }
            line.place = { [unowned self] _, new in
                let rows = new.items(titles, id: { $0 }) { id, row in
                    if row["name"]?.string?.isEmpty != false { bare.insert(id) }
                    return id
                }
                change((new.name, Array(rows.prefix(room))))
            }
            var watch = LinkLine(key: "watch|", read: { [unowned self] in places.mapValues { .object(["p": .number($0)]) } }, write: { [unowned self] in
                for (key, value) in $0 { places[key] = value["p"]?.number }
                placed += 1
            })
            watch.byHand = true
            watch.finished = { [unowned self] in ended.contains($0) }
            return LinkTable([line, watch])
        }()
        func has(_ s: String) -> Bool { places.keys.contains { LinkHold.named($0) == "watch|" + s } }
        func off(_ s: String) { places = places.filter { LinkHold.named($0.key) != "watch|" + s } }
        func play(_ s: String, _ e: Int, _ p: Double) { off(s); ended.remove("watch|\(s)|1:\(e)"); places["watch|\(s)|1:\(e)"] = p }
        func add(_ title: String, at place: Int = 0) { let place = min(place, titles.count); if !titles.contains(title) { held?.rows.insert(title, at: place) } }
        func takeOff(_ title: String) { held?.rows.removeAll { $0 == title } }
    }

    @MainActor final class Home {
        let sides: [Side]
        var items: [String: LinkItem] = [:], files = LongFiles(), now = 1_800_000_000_000.0, writes = 0
        /// The files with parts can't be read, or what is written to them doesn't get there.
        var isLate = false, dropsParts = false
        /// GitHub's answers say what time it is, and the devices have heard one since they were opened.
        var tellsTime = false, haveHeard = true
        private func hear(_ side: Side) {
            if tellsTime { LinkClock.hear(date: nil, reset: "\((haveHeard ? now : now + side.ahead) / 1000)", now: now + side.ahead) }
        }
        /// Nobody closes the app between two rounds.
        var staysOpen = false

        init(_ sides: [Side], _ titles: Int, rounds: Int = 3) async throws {
            self.sides = sides
            sides[0].held = ("Mine", (0..<titles).map { "t\($0)" })
            for _ in 0..<rounds { try await all() }
        }
        func look(_ side: Side) { now += 1000; hear(side); autoreleasepool { LinkSync.look(side.book, side.table, now: now + side.ahead) } }
        func change(_ side: Side, _ what: (Side) -> Void) { look(side); what(side); look(side) }
        /// As `CloudSync.round`. `between`: somebody else, after this one has read and before it writes.
        func gitHub(_ side: Side, between: () -> Void = {}) { autoreleasepool { oneRound(side, between: between) } }
        private func oneRound(_ side: Side, between: () -> Void) {
            hear(side)
            look(side)
            let now = now + side.ahead, all: (String) -> Bool = { _ in true }
            var tied: [String: Int] = [:]
            LinkSync.yield(side.book, side.table, to: items, tied: &tied)
            guard side.kind == .parts else {
                LinkSync.merge(side.book, side.table, items, from: "cloud", now: now)
                if side.rest != nil { return side.open(now) }
                let news = LinkSync.pick(side.book, side.table, theirs: items.mapValues(\.at), allowed: all).items
                between()
                if !news.isEmpty { writes += 1 }
                items.merge(news) { $1 }
                LinkSync.wrote(news, to: "cloud", side.book, side.table)
                return side.open(now)
            }
            var long = files
            long.isUnsure = isLate
            long.merge(side.book, side.table, items, allowed: all, now: now)
            if side.rest != nil { return side.open(now) }
            let waiting = long.waiting(side.book), before = long
            long.take(side.book, side.table, allowed: all, now: now)
            let news = LinkSync.pick(side.book, side.table, theirs: items.mapValues(\.at)) { !waiting.contains($0) }.items
            between()
            var new = files.files, isThere = true
            for (n, file) in long.files where file != before.files[n] { if dropsParts { isThere = false } else { new[n] = file; writes += 1 } }
            files = LongFiles(new)
            if isThere {
                if !news.isEmpty { writes += 1 }
                items.merge(news) { $1 }
                LinkSync.wrote(news, to: "cloud", side.book, side.table)
            }
            LinkSync.letGo(side.book)
            if !staysOpen { side.open(now) }
        }
        func meet(_ a: Side, _ b: Side) async throws {
            now += 1000
            let now = now
            do {
                try await LinkSync.exchange(a.book, a.table, peer: b.name, now: { [unowned self] in hear(a); return now + a.ahead }) {
                    XCTAssertLessThan($0.data.count, LinkSync.bodyMax)
                    if a.rest != nil { throw CancellationError() }
                    var body = $0.object!
                    if a.kind != .parts { body["parts"] = nil }
                    hear(b)
                    let answer = autoreleasepool { [body] in LinkSync.answer(.init(book: b.book, table: b.table, peer: a.name), .object(body), now: now + b.ahead).body }
                    if b.rest != nil { throw CancellationError() }
                    guard b.kind != .parts else { return answer }
                    var out = answer.object!
                    out["parts"] = nil
                    return .object(out)
                }
            } catch is CancellationError {}
            autoreleasepool { a.open(now); b.open(now) }
            // What the round itself used is given back only once this lets go of the main thread.
            try await Task.sleep(for: .milliseconds(1))
        }
        func all() async throws { for side in sides { gitHub(side) } }
        func rests() async throws -> Bool {
            var calm = 0
            for _ in 0..<20 where calm < 2 {
                let before = writes, stores = sides.map(\.placed)
                try await all()
                calm = before == writes && stores == sides.map(\.placed) ? calm + 1 : 0
            }
            return calm == 2
        }
    }

    private func check(_ home: Home, _ titles: [String]? = nil, _ what: String = "", line: UInt = #line) async throws {
        let rests = try await home.rests()
        XCTAssertTrue(rests, "never at rest \(what)", line: line)
        let want = titles ?? home.sides[0].titles
        for side in home.sides where side.kind == .parts {
            XCTAssertEqual(side.titles.count, want.count, "\(side.name) \(what)", line: line)
            XCTAssertTrue(side.titles == want, "\(side.name) \(what): lacks \(Set(want).subtracting(side.titles).sorted().prefix(5)), too many \(Set(side.titles).subtracting(want).sorted().prefix(5))", line: line)
        }
    }
    private func titles(_ n: Int) -> [String] { (0..<n).map { "t\($0)" } }


    struct Dice: RandomNumberGenerator { var s: UInt64; mutating func next() -> UInt64 { s &+= 0x9E3779B97F4A7C15; var z = s; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) } }
    private func series(_ home: Home, _ s: String, _ key: String?, _ what: String) {
        for side in home.sides {
            if let key { XCTAssertNotNil(side.places[key], "\(side.name) lacks \(key) \(what) has \(side.places)") }
            else { XCTAssertFalse(side.has(s), "\(side.name) still has \(s) \(what): \(side.places)") }
        }
    }
    private func evening(_ seed: UInt64, _ n: Int, _ count: Int) async throws {
        var dice = Dice(s: seed)
        let sides = ["A", "B", "C"].prefix(n).map { Side($0) }, home = try await Home(sides, count)
        var last: [String: String?] = [:], want = Set(titles(count)), log = ""
        for step in 0..<45 {
            let side = sides.randomElement(using: &dice)!, s = ["tt1", "tt2", "tt3"].randomElement(using: &dice)!
            switch Int.random(in: 0..<12, using: &dice) {
            case 0, 1:
                let e = Int.random(in: 1...3, using: &dice)
                home.change(side) { $0.play(s, e, Double(step + 1)) }
                last[s] = .some("watch|\(s)|1:\(e)"); log += " \(side.name)play\(s)\(e)"
            case 2, 3:
                home.look(side)
                if side.has(s) { home.change(side) { $0.off(s) }; last[s] = .some(nil); log += " \(side.name)off\(s)" }
            case 4, 5:
                let gone = side.titles.shuffled(using: &dice).prefix(Int.random(in: 1...40, using: &dice))
                home.change(side) { for id in gone { $0.takeOff(id) } }
                want.subtract(gone); log += " \(side.name)rows"
            case 6:
                home.change(side) { $0.add("n\(step)", at: Int.random(in: 0...300, using: &dice)) }; want.insert("n\(step)")
            case 7:
                side.stops = Bool.random(using: &dice); log += " \(side.name)crash"
                home.gitHub(side); side.stops = nil
            case 8:
                home.isLate = true; home.gitHub(side); home.isLate = false
            case 9 where n > 1:
                let other = sides.filter { $0 !== side }.randomElement(using: &dice)!
                try await home.meet(side, other); log += " \(side.name)meet\(other.name)"
            default: home.gitHub(side); log += " \(side.name)hub"
            }
        }
        let rests = try await home.rests()
        XCTAssertTrue(rests, "never at rest \(seed)")
        for side in sides { XCTAssertTrue(Set(side.titles) == want, "list \(side.name) seed \(seed): lacks \(want.subtracting(side.titles).count) too many \(Set(side.titles).subtracting(want).count)") }
        for (s, key) in last { series(home, s, key, "seed \(seed)\(log)") }
    }
    func testEveningsOfTwo() async throws { for seed in 1...20 { try await evening(UInt64(seed), 2, [230, 520, 700][seed % 3]) } }
    func testEveningsOfThree() async throws { for seed in 100...115 { try await evening(UInt64(seed), 3, [230, 520, 700][seed % 3]) } }

    /// One message with a long list and a removal by hand, over the account and directly, and closed while the list is handed over.
    func testOneMessageWithBoth() async throws {
        for direct in [false, true] { for stop in [nil, true, false] as [Bool?] {
            let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 700), what = "direct \(direct) stop \(String(describing: stop))"
            home.change(a) { $0.play("tt1", 1, 5) }
            try await home.all(); try await home.all()
            XCTAssertTrue(b.has("tt1"), what)
            home.change(b) { $0.play("tt1", 2, 6) }
            home.change(a) { $0.off("tt1"); $0.takeOff("t650"); $0.takeOff("t3"); $0.add("new") }
            b.stops = stop
            if direct { try await home.meet(a, b) } else { home.gitHub(a); home.gitHub(b) }
            b.stops = nil
            try await check(home, ["new"] + titles(700).filter { $0 != "t650" && $0 != "t3" }, what)
            series(home, "tt1", nil, what)
        } }
    }
    /// The same removal first without its reason, then with it, together with a long list, closed in between.
    func testTheSameRemovalFirstWithoutItsReason() async throws {
        for stop in [nil, true, false] as [Bool?] {
            let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 700), what = "stop \(String(describing: stop))"
            home.change(a) { $0.play("tt1", 1, 5) }
            try await home.all(); try await home.all()
            home.change(b) { $0.play("tt1", 2, 6) }
            home.change(a) { $0.off("tt1"); $0.takeOff("t650") }
            let item = a.book.items["watch|tt1|1:1"]!
            XCTAssertTrue(item.v.isNull && item.byHand, what)
            LinkSync.merge(b.book, b.table, ["watch|tt1|1:1": LinkItem(at: item.at, v: .null)], from: "Z", now: home.now)
            XCTAssertNotNil(b.places["watch|tt1|1:2"], what)
            b.open(home.now)
            home.gitHub(a); b.stops = stop; home.gitHub(b); b.stops = nil
            try await check(home, titles(700).filter { $0 != "t650" }, what)
            series(home, "tt1", nil, what)
        }
    }
    /// The last episode ends while a long list is taken away and made again: the other one's episode stays, the list's removal still counts.
    func testAnEpisodeThatEndedWhileTheListIsTakenAway() async throws {
        let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 700)
        home.change(a) { $0.play("tt1", 3, 5) }
        try await home.all(); try await home.all()
        home.change(b) { $0.play("tt1", 2, 6) }
        home.look(a)
        a.ended.insert("watch|tt1|1:3"); a.places["watch|tt1|1:3"] = nil; a.held = nil
        home.look(a)
        XCTAssertEqual(a.book.items["watch|tt1|1:3"]?.byHand, false)
        XCTAssertEqual(a.book.items["list|a"]?.v.isNull, true)
        let rests = try await home.rests()
        XCTAssertTrue(rests)
        XCTAssertNil(b.held); XCTAssertNil(a.held)
        XCTAssertNotNil(b.places["watch|tt1|1:2"]); XCTAssertNotNil(a.places["watch|tt1|1:2"])
    }
}
