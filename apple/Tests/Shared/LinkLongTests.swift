@testable import Harbor
import XCTest

/// Lists too long for one value (BUG 727): their parts, the short form for older versions, and what may count as taken off.
@MainActor
final class LinkLongTests: XCTestCase {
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
        /// As the apps are: one up to 1.6.0 sends all it has, and every one takes the first 500 of what is sent as `list|`.
        var isReal = false
        /// How many titles have made room here.
        var freed = 0
        /// It also takes titles without a name, and has those.
        var takesBare = false, bare: Set<String> = []
        var isClosed = false, lost: Double?
        var book = LinkBook(), disk: Data?, placed = 0
        /// Closed right before or after its store is written.
        var stops: Bool?, rest: (Data?, (name: String, rows: [String])?)?

        init(_ name: String, _ kind: Kind = .parts) { (self.name, self.kind) = (name, kind); open(0) }
        func store() { if let data = book.takeChanges() { disk = data } }
        func open(_ now: Double) {
            store()
            if let rest { (disk, held, self.rest) = (rest.0, rest.1, nil) }
            book = LinkBook(data: disk, now: now)
            if kind != .old { book.save = { [unowned self] in store() } }
        }
        private func change(_ to: (name: String, rows: [String])?) {
            if stops == true { (stops, rest) = (nil, (disk, held)) }
            held = to
            placed += 1
            if stops == false { (stops, rest) = (nil, (disk, held)) }
        }
        func row(_ id: String) -> LinkValue {
            LinkSync.listRow(id: id, type: "movie", name: bare.contains(id) ? "" : names[id] ?? film ?? (isReal ? "Film \(id)" : "The Name of the Film \(id)"), poster: isReal ? "" : "https://images.metahub.space/poster/medium/\(id)/img")
        }
        var titles: [String] { held?.rows ?? [] }
        lazy var table: LinkTable = {
            var line = LinkLine(key: "list|", read: { [unowned self] in
                guard let held else { return [:] }
                let rows = held.rows.prefix(isReal && kind == .old ? .max : 500).map(row), count = isReal && kind == .old ? rows.count : LinkSync.listCount(rows)
                var out: [String: LinkValue] = ["name": .string(held.name), "items": .array(Array(rows.prefix(count)))]
                if kind != .old, count < rows.count { out["more"] = .bool(true) }
                return ["list|a": .object(out)]
            }, write: { [unowned self] in
                guard let value = $0["list|a"] else { return }
                guard value["items"] != nil else { return change(nil) }
                let rows = Array(LinkSync.listRows(value).map(\.id).prefix(isReal ? 500 : .max))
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
            return LinkTable([line])
        }()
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

    // MARK: Beside one that sends all of a long list (BUG 956)

    private func real(_ name: String, _ kind: Kind = .parts) -> Side { let side = Side(name, kind); side.isReal = true; return side }
    /// The same device with another version.
    private func updated(_ was: Side, _ kind: Kind = .parts) -> Side {
        was.store()
        let side = real(was.name, kind)
        (side.disk, side.held, side.ahead) = (was.disk, was.held, was.ahead)
        return side
    }
    private func goOn(_ home: Home, _ sides: [Side]) async throws -> Home {
        let next = try await Home(sides, 0, rounds: 0)
        for (side, was) in zip(sides, home.sides) { side.held = was.held }
        (next.items, next.files, next.now) = (home.items, home.files, home.now + 1000)
        for side in sides { side.open(next.now) }
        return next
    }

    /// The person does something right after the list has come in, before anything has looked at it again.
    func testWhatNeverCameHereIsNotTakenOffHere() async throws {
        for kind in [Kind.parts, .log] { for near in [false, true] { for ahead in near ? [0.0] : [0.0, 1] { for count in [501, 700] { for did in 0..<4 {
            let what = "\(kind), \(near ? "at home" : "GitHub"), \(ahead) h, \(count) titles, \(did)"
            let phone = real("phone", .old), pad = real("pad", kind)
            pad.ahead = ahead * 3_600_000
            let home = try await Home([phone, pad], count, rounds: 0)
            var want = Set(titles(count))
            if near { try await home.meet(pad, phone) } else { home.gitHub(phone); home.gitHub(pad) }
            XCTAssertEqual(LinkSync.listRows(near ? phone.book.items["list|a"]!.v : home.items["list|a"]!.v).count, count, what)
            XCTAssertGreaterThanOrEqual(pad.titles.count, 500, what)
            if did != 1 { pad.add("L"); want.insert("L") }
            if did != 0 { pad.takeOff("t3"); want.remove("t3") }
            if did == 3 { pad.takeOff("t499"); want.remove("t499") }
            home.look(pad)
            let next = try await goOn(home, [updated(phone), pad])
            for _ in 0..<2 { if near { try await next.meet(pad, next.sides[0]) }; _ = try await next.rests() }
            for side in next.sides where side.kind == .parts { XCTAssertEqual(Set(side.titles).symmetricDifference(want).sorted(), [], "\(side.name), \(what)") }
            let rests = try await next.rests()
            XCTAssertTrue(rests, what)
        } } } } }
    }
    /// Changed with the older version, which was closed before it wrote that down.
    func testAnUpdateTakesNothingOff() async throws {
        for kind in [Kind.parts, .log] { for count in [501, 520, 700] {
            let phone = real("phone", .old), pad = real("pad", .old), home = try await Home([phone, pad], count, rounds: 0)
            home.gitHub(phone); home.gitHub(pad)
            XCTAssertEqual(pad.titles.count, 500)
            pad.add("L")
            pad.takeOff("t3")
            // This one did have all of them.
            phone.takeOff("t600")
            let next = try await goOn(home, [updated(phone), updated(pad, kind)])
            next.gitHub(next.sides[1])
            _ = try await next.rests()
            let want = Set(titles(count) + ["L"]).subtracting(["t3", "t600"])
            for side in next.sides where side.kind == .parts { XCTAssertEqual(Set(side.titles).symmetricDifference(want).sorted(), [], "\(side.name), \(kind), \(count)") }
        } }
    }
    /// What a person does take off stays off, wherever it stood.
    func testTakenOffByHandStaysOff() async throws {
        for near in [false, true] { for count in [40, 700] { for first in [Kind.old, .parts] { for soon in [false, true] {
            let what = "\(near ? "at home" : "GitHub"), \(count) titles, \(first), \(soon)"
            let phone = real("phone", first), pad = real("pad"), home = try await Home([phone, pad], count, rounds: 0)
            func round() async throws { if near { try await home.meet(pad, phone) } else { home.gitHub(phone); home.gitHub(pad) } }
            try await round()
            if !soon { try await round(); if first == .parts { XCTAssertEqual(pad.titles.count, count, what) } }
            let off = ["t3", "t20", "t600", "t650", "t699"].filter(pad.titles.contains)
            off.forEach(pad.takeOff)
            home.look(pad)
            let next = try await goOn(home, [updated(phone), pad])
            for _ in 0..<3 { if near { try await next.meet(pad, next.sides[0]) }; _ = try await next.rests() }
            let want = Set(titles(count)).subtracting(off)
            for side in next.sides { XCTAssertEqual(Set(side.titles).symmetricDifference(want).sorted(), [], "\(side.name), \(what)") }
        } } } }
    }

    /// One without parts that has all of it, as the computer, hears of it when `list|` is written next.
    func testTakenOffPastTheEndIsHeardByAll() async throws {
        for near in [false, true] { for ahead in [0.0, 1, -1] {
            let what = "\(near ? "at home" : "GitHub"), \(ahead) h", phone = real("phone"), pad = real("pad", .log)
            pad.ahead = ahead * 3_600_000
            let home = try await Home([phone, pad], 700, rounds: 0)
            pad.held = phone.held
            func rest() async throws { for _ in 0..<2 { if near { try await home.meet(pad, phone) } else { _ = try await home.rests() } } }
            try await rest()
            XCTAssertEqual([phone, pad].map(\.titles.count), [700, 700], what)
            var want = Set(titles(700))
            for off in [["t600"], ["t3", "t650", "t651"], ["t699"]] {
                home.change(phone) { side in off.forEach(side.takeOff) }
                want.subtract(off)
                try await rest()
                XCTAssertTrue(Set(pad.titles).isSuperset(of: want), what)
                home.change(phone) { $0.add("L" + off[0]) }
                want.insert("L" + off[0])
                try await rest()
                for side in [phone, pad] { XCTAssertEqual(Set(side.titles).symmetricDifference(want).sorted(), [], "\(side.name), \(off), \(what)") }
            }
            if !near { let rests = try await home.rests(); XCTAssertTrue(rests, what) }
        } }
    }

    // MARK: Between devices with this version

    // BUG 727
    func testAllOfALongListArrives() async throws {
        let home = try await Home([Side("A"), Side("B"), Side("C")], 1200)
        try await check(home, titles(1200))
        let (a, b) = (home.sides[0], home.sides[1])
        home.change(b) { $0.takeOff("t900"); $0.takeOff("t3"); $0.add("new", at: 1000) }
        home.change(a) { $0.takeOff("t1100"); $0.add("top") }
        var want = titles(1200).filter { !["t900", "t3", "t1100"].contains($0) }
        want.insert("new", at: 1000)
        try await check(home, ["top"] + want)
        XCTAssertLessThanOrEqual(home.items["list|a"]!.v.data.count, 64 * 1024)
        XCTAssertEqual(LinkSync.listRows(home.items["list|a"]!.v).first?.id, "top")
        XCTAssertEqual(home.items["list|a"]!.v["more"]?.bool, true)
    }
    func testANameAndAnOrderTravel() async throws {
        let home = try await Home([Side("A"), Side("B")], 800)
        home.change(home.sides[1]) { $0.held!.name = "Other"; $0.held!.rows.swapAt(0, 700); let last = $0.held!.rows.remove(at: 5); $0.held!.rows.append(last) }
        let want = home.sides[1].titles
        try await check(home, want)
        XCTAssertEqual(home.sides[0].held?.name, "Other")
        XCTAssertEqual(home.items["list|a"]?.v["name"]?.string, "Other")
    }
    // BUG 665, 867: many taken off at once, and put on again elsewhere meanwhile.
    func testManyTakenOffAndSomePutBack() async throws {
        let home = try await Home([Side("A"), Side("B"), Side("C")], 700)
        let (a, b) = (home.sides[0], home.sides[1])
        home.change(a) { $0.held!.rows.removeFirst(400) }
        home.gitHub(a)
        home.change(b) { $0.takeOff("t10"); $0.takeOff("t650") }
        home.change(b) { $0.add("t10") }
        try await check(home, ["t10"] + titles(700).dropFirst(400).filter { $0 != "t650" })
        home.change(a) { $0.held!.rows.removeAll() }
        try await check(home, [])
        XCTAssertNotNil(b.held)
    }
    func testTheWholeListTakenAway() async throws {
        let home = try await Home([Side("A"), Side("B")], 600)
        home.change(home.sides[1]) { $0.held = nil }
        try await check(home, [])
        XCTAssertNil(home.sides[0].held)
        XCTAssertEqual(home.items["list|a"]?.v, .null)
        XCTAssertTrue(home.files.files.values.allSatisfy { $0.items.values.allSatisfy { $0["v"] == .null } })
        // Ninety days later nothing is left of it.
        home.now += 91 * 86_400_000
        try await check(home, [])
        XCTAssertTrue(home.files.files.values.allSatisfy { $0.items.isEmpty })
    }
    func testOneThatWasAwayDoesNotBringTheListBack() async throws {
        let home = try await Home([Side("A"), Side("B")], 600)
        let (a, b) = (home.sides[0], home.sides[1])
        home.change(a) { $0.held = nil }
        home.gitHub(a)
        home.change(b) { $0.add("late", at: 550) }
        try await check(home, ["late"])
    }
    func testAListThatGetsShortKeepsItsParts() async throws {
        let home = try await Home([Side("A"), Side("B")], 600)
        home.change(home.sides[0]) { $0.held!.rows.removeLast(590) }
        try await check(home, titles(10))
        XCTAssertNil(home.items["list|a"]?.v["more"])
        XCTAssertFalse(home.files.files.isEmpty)
    }
    func testAShortListHasNoParts() async throws {
        let home = try await Home([Side("A"), Side("B")], 150)
        try await check(home, titles(150))
        XCTAssertTrue(home.files.files.isEmpty)
        XCTAssertTrue(home.sides[0].book.long.isEmpty)
    }
    // Both had it before they met.
    func testTwoThatMeetForTheFirstTime() async throws {
        let (a, b) = (Side("A"), Side("B"))
        b.held = ("Mine", titles(900).reversed() + ["b"])
        let home = try await Home([a, b], 700)
        try await check(home)
        XCTAssertEqual(Set(a.titles), Set(titles(900) + ["b"]))
    }

    // MARK: Directly

    func testDirectlyWithoutAnAccount() async throws {
        let (a, b) = (Side("A"), Side("B")), home = try await Home([a], 1500, rounds: 0)
        for _ in 0..<2 { try await home.meet(a, b) }
        XCTAssertEqual(b.titles, titles(1500))
        home.change(b) { $0.takeOff("t1400"); $0.add("new") }
        home.change(a) { $0.takeOff("t1") }
        for _ in 0..<2 { try await home.meet(a, b) }
        let want = ["new"] + titles(1500).filter { !["t1400", "t1"].contains($0) }
        XCTAssertTrue(a.titles == want && b.titles == want)
        let placed = a.placed + b.placed
        for _ in 0..<2 { try await home.meet(a, b) }
        XCTAssertEqual(placed, a.placed + b.placed)
    }
    func testDirectlyWithAnOlderOne() async throws {
        for kind in [Kind.log, .old] {
            let (a, b) = (Side("A"), Side("B", kind)), home = try await Home([a], 900, rounds: 0)
            for _ in 0..<3 { try await home.meet(a, b); try await home.meet(b, a) }
            XCTAssertEqual(a.titles, titles(900))
            home.change(b) { $0.takeOff("t5") }
            for _ in 0..<3 { try await home.meet(a, b); try await home.meet(b, a) }
            XCTAssertEqual(a.titles.contains("t5"), kind == .old, "without a log nothing counts there")
            XCTAssertTrue(Set(a.titles).isSuperset(of: titles(900).filter { $0 != "t5" }))
        }
    }

    // MARK: Older versions

    func testOneWithALogTakesOffAndPutsOn() async throws {
        let (a, l) = (Side("A"), Side("L", .log)), home = try await Home([a, Side("B"), l], 900)
        home.change(l) { $0.takeOff("t7"); $0.add("new") }
        try await check(home, ["new"] + titles(900).filter { $0 != "t7" })
        home.change(a) { $0.takeOff("t8"); $0.takeOff("t800") }
        try await check(home, ["new"] + titles(900).filter { !["t7", "t8", "t800"].contains($0) })
        XCTAssertFalse(l.titles.contains("t8"))
    }
    /// The older one put something on last and its clock is ahead: what is put on elsewhere after that looks older than its list, and
    /// reached it only with the next change (BUG 935).
    func testAnOlderOneAheadHearsOfWhatWasPutOnAfterIt() async throws {
        for hours in [0.0, 1, 23, 8760] {
            for (count, news) in [(700, 1), (520, 30), (700, 400)] {
                for tells in [false, true] {
                    let (a, b, l) = (Side("A"), Side("B"), Side("L", .log)), what = "\(hours) h ahead, \(count) titles, \(news) new, \(tells)"
                    defer { LinkClock.hear(date: nil, reset: "1", now: 1000) }
                    l.ahead = hours * 3_600_000
                    let home = try await Home([a, b, l], count)
                    home.tellsTime = tells
                    home.change(a) { $0.takeOff("t5") }
                    home.change(b) { $0.takeOff("t600"); $0.takeOff("t400") }
                    try await home.all()
                    home.change(l) { $0.add("last") }
                    home.gitHub(l)
                    let new = (0..<news).map { "new\($0)" }
                    home.gitHub(b)
                    home.change(b) { side in new.forEach { side.add($0) } }
                    home.gitHub(b)
                    home.gitHub(l)
                    if news < 100 { XCTAssertEqual(new.filter { !l.titles.contains($0) }, [], what) }
                    let want = new.reversed() + ["last"] + titles(count).filter { !["t5", "t400", "t600"].contains($0) }
                    try await check(home, want, what)
                    if news < 100 { XCTAssertEqual(new.filter { !l.titles.contains($0) }, [], what) }
                    XCTAssertEqual(l.titles.filter(["t5", "t400", "t600"].contains), [], "came back: \(what)")
                    // Taken off again on the older one it goes everywhere, and stays off.
                    guard news < 100, hours < 24 else { continue }
                    home.change(l) { $0.takeOff("new0") }
                    try await check(home, want.filter { $0 != "new0" }, "taken off, \(what)")
                }
            }
        }
    }
    func testAnOldOneLosesNothing() async throws {
        let (a, o) = (Side("A"), Side("O", .old)), home = try await Home([a, Side("B"), o], 900)
        XCTAssertGreaterThan(o.titles.count, 250)
        home.change(o) { $0.takeOff("t7"); $0.add("new") }
        try await check(home, ["new"] + titles(900))
        home.change(a) { $0.takeOff("t7") }
        try await check(home, ["new"] + titles(900).filter { $0 != "t7" })
        XCTAssertFalse(o.titles.contains("t7"))
    }
    // With parts and short enough for the old one: what it takes off counts, a title it never heard of comes back once.
    func testAnOldOneTakesOffFromAShortOne() async throws {
        let (a, o) = (Side("A"), Side("O", .old)), home = try await Home([a, Side("B"), o], 230)
        XCTAssertFalse(a.book.long.isEmpty)
        home.change(o) { $0.takeOff("t7") }
        try await check(home, titles(230).filter { $0 != "t7" })
        home.change(a) { $0.add("new") }
        home.gitHub(a)
        home.change(o) { $0.takeOff("t8") }
        home.gitHub(o)
        try await check(home, ["new"] + titles(230).filter { !["t7", "t8"].contains($0) })
        // The first time it was left out together with another one, which says nothing about it. Left out alone it comes back once.
        home.change(o) { $0.takeOff("new") }
        try await check(home, ["new"] + titles(230).filter { !["t7", "t8"].contains($0) })
        home.change(o) { $0.takeOff("new") }
        try await check(home, titles(230).filter { !["t7", "t8"].contains($0) })
    }
    // It twice sends the list without a title it never heard of, and that the title came back wasn't on GitHub in between (BUG 917).
    func testAnOldOneThatNeverHeardTwice() async throws {
        for first in 0...1 {
            for second in 0...1 {
                let o = Side("O", .old), sides = [Side("A"), Side("B"), o], home = try await Home(sides, 230)
                func mistake() {
                    home.change(o) { $0.add("mistake") }
                    home.change(o) { $0.takeOff("mistake") }
                    home.gitHub(o)
                }
                home.change(sides[0]) { $0.add("new") }
                home.gitHub(sides[0]); home.gitHub(sides[1])
                mistake()
                home.dropsParts = true
                home.gitHub(sides[first])
                home.dropsParts = false
                try await home.meet(sides[0], sides[1])
                mistake()
                home.gitHub(sides[second]); home.gitHub(sides[1 - second])
                try await check(home, ["new"] + titles(230), "\(first) \(second)")
                XCTAssertTrue(o.titles.contains("new"))
                home.change(o) { $0.takeOff("new") }
                try await check(home, titles(230), "taken off, \(first) \(second)")
            }
        }
    }
    // Rule 1 of "without a log": every part has to be read in the same round.
    func testNothingCountsWhileTheFilesAreLate() async throws {
        let (a, o) = (Side("A"), Side("O", .old)), home = try await Home([a, o], 230)
        home.change(o) { $0.takeOff("t7") }
        home.gitHub(o)
        home.isLate = true
        let files = home.files, items = home.items
        home.change(a) { $0.add("new") }
        home.gitHub(a)
        XCTAssertEqual(a.titles.count, 231)
        XCTAssertEqual(home.files, files)
        XCTAssertEqual(home.items, items)
        home.isLate = false
        try await check(home, ["new"] + titles(230).filter { $0 != "t7" })
    }

    // MARK: Files

    func testWhatDidNotGetThereIsWrittenAgain() async throws {
        let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 700)
        home.dropsParts = true
        home.change(a) { $0.add("new"); $0.takeOff("t600") }
        home.gitHub(a)
        XCTAssertFalse(LinkSync.listRows(home.items["list|a"]!.v).contains { $0.id == "new" }, "the short form waits for the parts")
        home.dropsParts = false
        try await check(home, ["new"] + titles(700).filter { $0 != "t600" })
    }
    func testTwoThatWriteAtOnce() async throws {
        let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 700)
        home.change(a) { $0.add("a"); $0.takeOff("t600") }
        home.change(b) { $0.add("b"); $0.takeOff("t601") }
        home.gitHub(a) { home.gitHub(b) }
        try await check(home)
        XCTAssertEqual(Set(a.titles), Set(["a", "b"] + titles(700)).subtracting(["t600", "t601"]))
    }
    func testAPartTwice() async throws {
        let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 700)
        let key = "list.part|a|3", old = home.files.files[0]!.items[key]!
        let gone = LinkSync.listRows(old["v"]!)[0].id
        home.change(a) { $0.takeOff(gone) }
        home.gitHub(a)
        var second = CloudFile()
        second.put(key, old)
        home.files = LongFiles(home.files.files.merging([1: second]) { a, _ in a })
        try await check(home, titles(700).filter { $0 != gone })
        XCTAssertEqual(home.files.files[1]!.items.count, 0)
        XCTAssertNotNil(home.files.files[0]!.items[key])
    }
    func testAPartNobodyCanReadStays() async throws {
        let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 700)
        let bad = LinkValue.object(["at": .number(5), "v": .string("from later")])
        var file = home.files.files[0]!
        file.put("list.part|a|3", bad)
        home.files = LongFiles([0: file])
        home.change(a) { $0.takeOff("t650"); $0.add("new") }
        try await check(home, ["new"] + titles(700).filter { $0 != "t650" })
        XCTAssertEqual(home.files.files[0]!.items["list.part|a|3"], bad)
    }
    func testWhatAPartHasBesidesStays() async throws {
        let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 700)
        var file = home.files.files[0]!, row = file.items["list.part|a|3"]!.object!, v = row["v"]!.object!
        v["later"] = .string("yes")
        row["v"] = .object(v)
        file.put("list.part|a|3", .object(row))
        home.files = LongFiles([0: file])
        home.change(a) { list in for id in self.titles(300) { list.takeOff(id) } }
        try await check(home, titles(700).filter { Int($0.dropFirst())! >= 300 })
        XCTAssertEqual(home.files.files[0]!.items["list.part|a|3"]?["v"]?["later"]?.string, "yes")
    }
    func testFilesGetFull() async throws {
        var full = CloudFile()
        for n in 0..<14 { full.put("other|\(n)", .object(["at": .number(1), "v": .string(String(repeating: "x", count: 63_000))])) }
        let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 1000, rounds: 0)
        home.files = LongFiles([0: full])
        try await check(home, titles(1000))
        XCTAssertLessThanOrEqual(home.files.files[0]!.size, LongFiles.room)
        XCTAssertNotNil(home.files.files[1])
        XCTAssertEqual(home.files.files[0]!.items.keys.filter { $0.hasPrefix("other|") }.count, 14)
    }

    // MARK: Stops

    func testClosedWhileAListIsHandedOver() async throws {
        for stops in [true, false] {
            let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 700)
            home.change(a) { $0.add("new"); $0.takeOff("t650"); $0.takeOff("t2") }
            home.gitHub(a)
            b.stops = stops
            home.gitHub(b)
            XCTAssertNil(b.stops)
            // And the person goes on with it.
            home.change(b) { $0.takeOff("t3") }
            try await check(home, ["new"] + titles(700).filter { !["t650", "t2", "t3"].contains($0) }, "\(stops)")
        }
    }
    func testWhileTheStoreIsClosed() async throws {
        let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 700)
        b.isClosed = true
        home.change(a) { $0.add("new"); $0.takeOff("t650") }
        home.gitHub(a); home.gitHub(b); home.gitHub(b)
        b.isClosed = false
        b.takeOff("t4")
        try await check(home, ["new"] + titles(700).filter { !["t650", "t4"].contains($0) })
    }
    func testAStoreThatLostItsListGetsItBack() async throws {
        let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 700)
        (b.held, b.lost) = (("Mine", titles(100)), home.now)
        home.look(b)
        home.gitHub(b)
        XCTAssertEqual(b.titles, titles(700))
        try await check(home, titles(700))
        (b.held, b.lost) = (nil, home.now)
        try await check(home, titles(700))
    }
    func testAStoreWithoutRoomTakesNothingOff() async throws {
        let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 700)
        b.room = 720
        home.change(a) { list in for n in 0..<50 { list.add("n\(n)", at: 300) } }
        for _ in 0..<4 { try await home.all() }
        XCTAssertEqual(b.titles.count, 720)
        home.change(b) { $0.takeOff("t1") }
        for _ in 0..<4 { try await home.all() }
        XCTAssertEqual(a.titles.count, 749)
        XCTAssertFalse(a.titles.contains("t1"))
        // It isn't asked again and again.
        home.staysOpen = true
        try await home.all()
        let placed = b.placed
        for _ in 0..<3 { try await home.all() }
        XCTAssertEqual(b.placed, placed)
    }
    func testChangedForThisDeviceOnly() async throws {
        let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 700)
        LinkSync.quietly([(b.book, b.table)], now: home.now) { b.takeOff("t5"); b.takeOff("t650") }
        for _ in 0..<3 { try await home.all() }
        XCTAssertEqual(b.titles.count, 698)
        XCTAssertEqual(a.titles.count, 700)
        home.change(b) { $0.takeOff("t6") }
        for _ in 0..<3 { try await home.all() }
        XCTAssertEqual(a.titles.count, 699)
        XCTAssertEqual(b.titles.count, 697)
    }

    // MARK: The rules, one by one

    func testWhereATitleGoes() {
        for (id, n) in [("tt0000001", 4), ("tt0000002", 13), ("tt0000009", 12), ("kitsu:42", 5), ("tmdb:movie:603", 3), ("é", 1)] { XCTAssertEqual(LongList.part(id), n, id) }
        XCTAssertEqual(LinkSync.part("list.part|3f2a|12")?.list, "list|3f2a")
        XCTAssertEqual(LinkSync.part("list.part|3f2a|12")?.n, 12)
        XCTAssertNil(LinkSync.part("list.part|3f2a|16"))
        XCTAssertEqual(LinkSync.part("list|3f2a", 12), "list.part|3f2a|12")
    }
    private func title(_ at: Double, _ number: Double = 1024, _ placed: Double = 1, again: Double = 0) -> LongList.Title { .init(at: at, place: .init(number: number, at: placed), again: again) }
    private func joined(_ a: LongList, _ b: LongList) -> LongList {
        var (x, y) = (a, b)
        x.join(b, today: 1e12); y.join(a, today: 1e12)
        XCTAssertTrue(x.isSame(as: y))
        XCTAssertEqual(x.rows, y.rows)
        XCTAssertEqual(x.digest, y.digest)
        return x
    }
    // Rules 1 and 2 of the third reading.
    func testTheSameTitleInTwoCopies() {
        var (a, b) = (LongList(), LongList())
        a.titles = ["x": title(5, 10, 3, again: 7), "y": title(5, 20, 3), "z": title(9)]
        b.titles = ["x": title(5, 9, 3), "y": title(6, 1, 2, again: 2)]
        b.off = ["z": 9]
        func row(_ name: String, _ poster: String) -> LinkValue { .object(["id": .string("x"), "name": .string(name), "poster": .string(poster)]) }
        (a.rows["x"], b.rows["x"]) = (row("", "p"), row("Name", ""))
        var both = joined(a, b)
        XCTAssertEqual(both.titles, ["x": title(5, 9, 3, again: 7), "y": title(6, 20, 3, again: 2), "z": title(9)])
        XCTAssertEqual(both.rows["x"], row("Name", "p"))
        (a.rows["x"], b.rows["x"]) = (row("Zed", "p"), row("Name", "q"))
        both = joined(a, b)
        XCTAssertEqual(both.rows["x"], row("Name", "p"))
    }
    // Rule 3: only when it differs after it was made to fit, and the latest titles go in first.
    func testAPartThatIsFull() {
        var list = LongList()
        let ids = (0..<40_000).map { "tt\($0)" }.filter { LongList.part($0) == 2 }
        for (n, id) in ids.enumerated() { list.titles[id] = title(n < 5 ? 100 : 1, Double(n)) }
        list.off["tt_off"] = 50
        list.long = 7
        let row: (String) -> LinkValue? = { .object(["id": .string($0), "name": .string("A film with a name")]) }
        let new = list.written([2], row: row)[2]!
        XCTAssertLessThanOrEqual(new.v.data.count, LongList.partMax)
        let sent = Set(LinkSync.listRows(new.v).map(\.id))
        XCTAssertLessThan(sent.count, ids.count)
        XCTAssertTrue(sent.isSuperset(of: ids.prefix(5)))
        XCTAssertEqual(sent.subtracting(ids.prefix(5)), Set(ids.dropFirst(5).sorted().prefix(sent.count - 5)))
        var back = LongList()
        XCTAssertTrue(back.read(new.row, 2))
        back.join(list, today: 1000)
        XCTAssertEqual(back.written([2], row: row)[2], new)
    }
    // Rule 4
    func testTheShortFormIsLaterThanAllItGoesBy() {
        var list = LongList()
        list.titles = ["x": title(900), "y": title(5, 2048, 950)]
        (list.name, list.nameAt) = ("Mine", 970)
        let held = LinkItem(at: 800, v: .object(["name": .string("Was"), "items": .array([])]))
        XCTAssertEqual(list.front(held, now: 100, row: { _ in nil })?.at, 970)
        list.nameAt = 1
        XCTAssertEqual(list.front(held, now: 100, row: { _ in nil })?.at, 950)
        XCTAssertEqual(list.front(LinkItem(at: 960, v: held.v), now: 100, row: { _ in nil })?.at, 961, "it lacks both, and the one it replaces is older")
        let both = LinkItem(at: 980, v: .object(["name": .string("Mine"), "items": .array(["x", "y"].map { .object(["id": .string($0)]) })]))
        XCTAssertNil(list.front(both, now: 2000, row: { _ in nil }), "nothing in it is later")
        XCTAssertEqual(list.front(nil, now: 2000, row: { _ in nil })?.at, 2000)
    }
    /// Written again only for a title its writer can't have known, and not without end (BUG 935).
    func testAPartOfAListIsOnlyWrittenAgainForWhatItsWriterDidNotKnow() {
        var list = LongList()
        list.titles = Dictionary(uniqueKeysWithValues: (0..<700).map { ("t\($0)", title(1, 3072 + Double($0))) })
        list.titles["last"] = title(950, 2048)
        (list.name, list.nameAt) = ("Mine", 1)
        let there = LinkSync.listRows(list.front(nil, now: 930, row: { _ in nil })!.v).map(\.id)
        list.titles["new"] = title(900, 1024)
        func held(_ at: Double) -> LinkItem {
            var log = LinkLog(since: 1)
            log.on = Dictionary(uniqueKeysWithValues: there.map { ($0, at) }).filter { $0.value > 1 }
            log.on["last"] = 950
            return LinkItem(at: 960, v: .object(["name": .string("Mine"), "items": .array(there.map { .object(["id": .string($0)]) }), "more": .bool(true), "log": log.value]))
        }
        func front(_ at: Double = 1) -> LinkItem? { list.front(held(at), now: 930, row: { _ in nil }) }
        XCTAssertEqual(front()?.at, 961)
        XCTAssertNil(front(940), "an older version has room for the latest first: it may know this one")
        list.titles["new"]!.place.number = 3072 + Double(there.count) - 1.5
        XCTAssertNil(front(), "past the end there")
        list.titles["new"]!.place.number = 1024
        for _ in 0..<3 {
            XCTAssertNotNil(front())
            if let new = front() { list.tell(held(1), new) }
        }
        XCTAssertNil(front())
        list.titles["new"]!.at = 910
        XCTAssertNotNil(front(), "put on anew")
    }
    // Rule 6
    func testNamesComeFromTheParts() async throws {
        let (a, tv) = (Side("A"), Side("TV"))
        tv.takesBare = true
        let home = try await Home([a, tv], 700)
        tv.bare = Set(titles(700))
        home.change(tv) { $0.takeOff("t3") }
        try await check(home, titles(700).filter { $0 != "t3" })
        XCTAssertTrue(LinkSync.listRows(home.items["list|a"]!.v).allSatisfy { $0.row["name"]?.string?.isEmpty == false })
        for file in home.files.files.values { for row in file.items.values { XCTAssertTrue(LinkSync.listRows(row["v"]!).allSatisfy { $0.row["name"]?.string?.isEmpty == false }) } }
        // While the files are late, the short form waits.
        home.isLate = true
        home.change(tv) { $0.takeOff("t4") }
        home.gitHub(tv)
        XCTAssertTrue(LinkSync.listRows(home.items["list|a"]!.v).allSatisfy { $0.row["name"]?.string?.isEmpty == false })
    }
    // "Reading" 5
    func testARemovalFromFarAheadWaits() {
        let day = 86_400_000.0
        var list = LongList()
        list.titles = ["x": title(5), "y": title(20 * day)]
        list.off = ["x": 20 * day, "y": 21 * day]
        list.tidy(today: 10 * day)
        XCTAssertEqual(Set(list.titles.keys), ["x"])
        XCTAssertEqual(list.off.count, 2)
        list.tidy(today: 20 * day)
        XCTAssertTrue(list.titles.isEmpty)
    }
    // A device whose clock is days ahead takes titles off before it has heard the time: they wait until that day everywhere, and nobody
    // writes the files in turns (146).
    func testNobodyWritesInTurnsWhileARemovalWaits() async throws {
        defer { LinkClock.hear(date: nil, reset: "1", now: 1000) }
        let day = 86_400_000.0
        for days in [25.0 / 24, 3, 30] {
            let (a, b, c) = (Side("A"), Side("B"), Side("C")), home = try await Home([a, b, c], 700)
            home.tellsTime = true
            // `late` and `back` were put on after the first sync, the others were there from the start.
            home.change(b) { $0.add("late"); $0.add("back") }
            try await check(home, ["back", "late"] + titles(700))
            a.ahead = days * day
            home.haveHeard = false
            home.change(a) { for id in ["late", "back", "t5", "t650"] { $0.takeOff(id) } }
            home.haveHeard = true
            try await check(home, ["back", "late"] + titles(700), "it waits, \(days)")
            // Somebody new, who has none of it yet, gets all of it.
            c.held = nil
            (c.book, c.disk) = (LinkBook(), nil)
            try await check(home, ["back", "late"] + titles(700), "somebody new, \(days)")
            // Taken off and put on again meanwhile: that is what somebody wanted last.
            home.change(b) { $0.takeOff("back"); $0.takeOff("t650") }
            home.change(b) { $0.add("back") }
            try await check(home, ["back", "late"] + titles(700), "put on again, \(days)")
            XCTAssertTrue(b.titles.contains("back"))
            home.now += days * day
            try await check(home, ["back"] + titles(700).filter { !["t5", "t650"].contains($0) }, "its day has come, \(days)")
        }
    }
    // Once it has heard the time, what such a device does counts at once.
    func testAClockThatIsDaysWrongAndHasHeardTheTime() async throws {
        defer { LinkClock.hear(date: nil, reset: "1", now: 1000) }
        for hours in [-720.0, -72, -25, -23, 1, 23, 25, 72, 720] {
            let (a, b, c) = (Side("A"), Side("B"), Side("C")), home = try await Home([a, b, c], 700)
            home.tellsTime = true
            b.ahead = hours * 3_600_000
            home.change(b) { side in for n in 100..<110 { side.takeOff("t\(n)") } }
            let left = titles(700).filter { id in !(100..<110).contains { id == "t\($0)" } }
            try await check(home, left, "\(hours)")
            home.change(a) { $0.add("t105"); $0.add("new") }
            try await check(home, ["new", "t105"] + left, "\(hours)")
            home.change(b) { $0.takeOff("new") }
            try await check(home, ["t105"] + left, "\(hours)")
            // Taken off by somebody whose clock is right.
            home.change(c) { $0.takeOff("t300"); $0.takeOff("t105") }
            try await home.meet(a, b)
            try await home.meet(c, b)
            try await check(home, left.filter { $0 != "t300" }, "\(hours)")
            let writes = home.writes
            for _ in 0..<3 { try await home.all() }
            XCTAssertEqual(home.writes, writes, "\(hours)")
        }
    }
    // A store that was full asks for the rest once there is room again, also without a new start (999, 1192).
    func testRoomMadeLaterIsUsed() async throws {
        let (a, b) = (Side("A"), Side("B")), home = try await Home([a, b], 700)
        home.staysOpen = true
        b.room = 720
        home.change(a) { list in for n in 0..<150 { list.add("n\(n)", at: 300) } }
        for _ in 0..<4 { try await home.all() }
        XCTAssertEqual(b.titles.count, 720)
        // A few titles less somewhere are no reason to ask again.
        var placed = b.placed
        b.freed = 20
        try await home.all()
        XCTAssertEqual(b.placed, placed)
        b.room = .max
        b.freed = 60
        try await check(home, a.titles)
        XCTAssertEqual(b.titles.count, 850)
        // One title short: room for one is enough.
        b.room = 850
        home.change(a) { $0.add("last") }
        for _ in 0..<3 { try await home.all() }
        XCTAssertEqual(b.titles.count, 850)
        placed = b.placed
        for _ in 0..<3 { try await home.all() }
        XCTAssertEqual(b.placed, placed)
        (b.room, b.freed) = (851, 61)
        try await check(home, a.titles)
        XCTAssertEqual(b.titles.count, 851)
    }
    func testWhatIsKeptIsReadAgain() {
        var list = LongList()
        list.titles = ["x": title(5, 10.25, 3, again: 7), "y": title(6, 20, 2)]
        (list.off, list.name, list.nameAt, list.long, list.gone, list.since) = (["z": 4], "Mine", 3, 8, 2, 5)
        list.missing = ["y"]
        list.rows = ["y": .object(["name": .string("Why")])]
        list.shown = .init(ids: ["x"], name: "Was")
        list.told = .init(at: 6, times: 2)
        list.last = .init(at: 9, name: "Mine", ids: ["y", "x"], unseen: ["x"], isLong: true, hasOrder: false)
        XCTAssertEqual(LinkValue(data: list.value.data).flatMap(LongList.init), list)
    }

    // MARK: Many evenings

    private struct Dice: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E37_79B9_7F4A_7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9; z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB; return z ^ (z >> 31) }
    }
    /// Nothing that somebody put on last may be missing in the end. `exact`: nor may anything be there that was taken off last.
    private func evening(_ seed: UInt64, _ kinds: [Kind], _ count: Int, many: Bool, exact: Bool, hours: Double? = nil) async throws {
        var dice = Dice(state: seed &* 7919)
        let sides = kinds.enumerated().map { Side("\($0.offset)", $0.element) }, home = try await Home(sides, count)
        defer { LinkClock.hear(date: nil, reset: "1", now: 1000) }
        if let hours { (home.tellsTime, sides[1].ahead) = (true, hours * 3_600_000) }
        let every = titles(count) + (0..<20).map { "n\($0)" }
        var last: [String: Bool] = Dictionary(uniqueKeysWithValues: titles(count).map { ($0, true) })
        for _ in 0..<30 {
            let side = sides.randomElement(using: &dice)!
            home.isLate = Int.random(in: 0..<5, using: &dice) == 0
            home.dropsParts = Int.random(in: 0..<6, using: &dice) == 0
            switch Int.random(in: 0..<9, using: &dice) {
            case 0, 1:
                let id = every.randomElement(using: &dice)!
                if side.kind != .old { home.change(side) { if !$0.titles.contains(id) { $0.add(id); last[id] = true } } }
                else { home.change(side) { if !$0.titles.contains(id), last[id] != false { $0.add(id); last[id] = true } } }
            case 2, 3:
                let few = many ? Int.random(in: 1..<60, using: &dice) : 1, from = Int.random(in: 0..<max(1, side.titles.count), using: &dice)
                let ids = Array(side.titles.dropFirst(from).prefix(few))
                home.change(side) { side in for id in ids { side.takeOff(id); last[id] = side.kind == .old ? last[id] == true ? nil : last[id] : false } }
            case 4 where exact: side.stops = Bool.random(using: &dice)
            case 5:
                let other = sides.randomElement(using: &dice)!
                if other !== side { home.gitHub(side) { home.gitHub(other) } }
            case 6 where kinds.allSatisfy { $0 == .parts }:
                let other = sides.randomElement(using: &dice)!
                if other !== side { try await home.meet(side, other) }
            default: home.gitHub(side)
            }
        }
        (home.isLate, home.dropsParts) = (false, false)
        for side in sides { side.stops = nil }
        let rests = try await home.rests()
        XCTAssertTrue(rests, "\(seed) \(kinds) never at rest")
        for side in sides where side.kind == .parts {
            let here = Set(side.titles)
            XCTAssertEqual(here.count, side.titles.count, "\(seed): twice")
            let lost = last.filter { $0.value && !here.contains($0.key) }.keys.sorted()
            XCTAssertTrue(lost.isEmpty, "\(seed) \(kinds) \(side.name) lost \(lost.prefix(8))")
            if exact { let back = here.filter { last[$0] != true }.sorted(); XCTAssertTrue(back.isEmpty, "\(seed) \(side.name) has \(back.prefix(8)) again") }
            XCTAssertEqual(side.titles, sides[0].kind == .parts ? sides[0].titles : side.titles, "\(seed): another order")
        }
    }
    func testEveningsOfTwo() async throws { for seed in 1...12 { try await evening(UInt64(seed), [.parts, .parts], [230, 520, 700][seed % 3], many: seed % 2 == 0, exact: true) } }
    func testEveningsOfThree() async throws { for seed in 100...108 { try await evening(UInt64(seed), [.parts, .parts, .parts], [230, 520, 700][seed % 3], many: seed % 2 == 0, exact: true) } }
    // One of them has a clock that is days wrong, and hears the time from GitHub.
    func testEveningsWithAWrongClock() async throws {
        for (n, hours) in [-720.0, -72, -25, 25, 72, 720].enumerated() {
            for seed in 1...3 { try await evening(UInt64(400 + n * 10 + seed), [.parts, .parts, .parts], seed % 2 == 0 ? 230 : 700, many: seed == 2, exact: true, hours: hours) }
        }
    }
    func testEveningsWithAnOldOne() async throws { for seed in 200...212 { try await evening(UInt64(seed), [.parts, .parts, .old], [215, 440, 520][seed % 3], many: seed % 2 == 0, exact: false) } }
    func testEveningsWithALog() async throws { for seed in 300...312 { try await evening(UInt64(seed), [.parts, .parts, .log], [215, 440, 520][seed % 3], many: seed % 2 == 0, exact: false) } }

    /// A tester's evenings: many titles taken off at once on lists of every length, with an evening that lost some before (BUG 665, 867).
    private struct Plain: RandomNumberGenerator {
        var state: UInt64
        init(_ n: Int) { state = UInt64(n) &* 0x9E37_79B9_7F4A_7C15 | 1 }
        mutating func next() -> UInt64 { state ^= state << 13; state ^= state >> 7; state ^= state << 17; return state }
    }
    private func manyOff(_ seed: Int, _ count: Int) async throws {
        var dice = Plain(seed)
        let start = (0..<count).map { "tt90\(10000 + $0)" }, sides = [Side("phone"), Side("tv"), Side("ipad")], tv = sides[1]
        tv.ahead = [0, 0, 120, -120].randomElement(using: &dice)! * 1000
        let film = ["Up", "The Name of a Film", "A Very Long Name of a Film That Goes On for Quite a While, Part Two"].randomElement(using: &dice)!
        for side in sides { side.film = film }
        let home = try await Home(sides, 0, rounds: 0)
        sides[0].held = ("Mine", start)
        func everyone() async throws { try await home.all(); for side in sides where side !== tv { try await home.meet(side, tv) } }
        for _ in 0..<3 { try await everyone() }
        var last: [String: Bool] = [:], fresh = 0
        for _ in 0..<Int.random(in: 4...16, using: &dice) {
            let side = sides.randomElement(using: &dice)!
            switch Int.random(in: 0..<10, using: &dice) {
            case 0..<3:
                fresh += 1
                let new = "tt91\(10000 + fresh)"
                home.change(side) { $0.add(new) }
                last[new] = true
            case 3, 4:
                guard let one = side.titles.randomElement(using: &dice) else { continue }
                home.change(side) { $0.takeOff(one) }
                last[one] = false
            case 5:
                let many = Set(side.titles.shuffled(using: &dice).prefix(Int.random(in: 60...140, using: &dice)))
                home.change(side) { $0.held!.rows.removeAll(where: many.contains) }
                for one in many { last[one] = false }
            case 6: home.gitHub(side)
            case 7: if side !== tv { try await home.meet(side, tv) }
            case 8: side.open(home.now)
            default: try await everyone()
            }
        }
        for _ in 0..<2 { try await everyone() }
        let rests = try await home.rests(), want = Set(start.filter { last[$0] != false } + last.filter(\.value).map(\.key))
        XCTAssertTrue(rests, "\(seed) never at rest")
        for side in sides {
            let here = Set(side.titles)
            XCTAssertTrue(here == want && side.titles.count == here.count, "\(seed) \(side.name): \(want.subtracting(here).count) lost, \(here.subtracting(want).count) back")
        }
    }
    func testManyTakenOffAtOnceAtEveryLength() async throws { for count in [466] + stride(from: 60, through: 520, by: 20) { try await manyOff(3000 + count, count) } }
}
