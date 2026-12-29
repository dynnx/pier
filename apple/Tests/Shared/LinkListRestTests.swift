@testable import Harbor
import XCTest

/// The phone, the Apple TV, an iPad and the file on GitHub, until nothing changes any more.
@MainActor
final class LinkListRestTests: XCTestCase {
    @MainActor private final class Side {
        let name: String, ahead: Double, isOld: Bool
        var lists: [String: LinkValue] = [:]
        var book = LinkBook()
        /// As in the app: titles with pictures, and only as many go along as fit.
        var isReal = false
        /// Of every title. Its length decides how much room is left over in what travels.
        var film = "The Name of a Film"
        /// When its store lost what it held.
        var lost: Double?
        /// The book as it was stored last.
        var disk: Data?
        /// The app is closed at the next write to its store, before or after it, and `rest` is what is left then.
        var stops: Bool?, rest: (disk: Data?, lists: [String: LinkValue])?
        func store() { if let data = book.takeChanges() { disk = data } }
        func open(_ now: Double) {
            store()
            if let rest { (disk, lists, self.rest) = (rest.disk, rest.lists, nil) }
            if let disk { book = LinkBook(data: disk, now: now) }
            if !isOld { book.save = { [unowned self] in store() } }
        }
        /// `isOld`: a version that only knows the newest list, and rewrites it without what it doesn't know.
        init(_ name: String, ahead: Double = 0, isOld: Bool = false) { self.name = name; self.ahead = ahead * 1000; self.isOld = isOld }
        var table: LinkTable {
            var line = LinkLine(key: "list|", read: { self.isReal ? self.lists.mapValues(self.sent) : self.lists }, write: {
                if self.stops == true { (self.stops, self.rest) = (nil, (self.disk, self.lists)) }
                defer { if self.stops == false { (self.stops, self.rest) = (nil, (self.disk, self.lists)) } }
                for (key, value) in $0 {
                    if self.isReal { self.take(value); continue }
                    self.lists[key] = value["name"].flatMap { name in value["items"].map { .object(["name": name, "items": $0]) } }
                }
            })
            line.lost = { self.lost }
            if !isOld { line = line.joined { _ in Set(self.titles) } }
            return LinkTable([line])
        }
        private func row(_ id: String) -> LinkValue {
            LinkSync.listRow(id: id, type: "movie", name: film, poster: "https://images.metahub.space/poster/medium/\(id)/img")
        }
        private func sent(_ list: LinkValue) -> LinkValue {
            let rows = titles.map(row), count = isOld ? rows.count : LinkSync.listCount(rows)
            var out: [String: LinkValue] = ["name": .string(named), "items": .array(Array(rows.prefix(count)))]
            if count < rows.count { out["more"] = .bool(true) }
            return .object(out)
        }
        private func take(_ value: LinkValue) {
            let rows = LinkSync.listRows(value).prefix(500).map(\.id)
            has(isOld ? rows : LinkSync.list(rows, held: titles, went: LinkSync.listCount(titles.map(row)), been: LinkSync.went("list|a"), cut: LinkSync.isCut(value),
                                             off: LinkSync.takenOff(value), id: { $0 }), named: value["name"]?.string)
        }
        var titles: [String] { (lists["list|a"]?["items"]?.array ?? []).compactMap { $0["id"]?.string } }
        var named: String { lists["list|a"]?["name"]?.string ?? "" }
        func has(_ titles: [String], named: String? = nil) {
            lists["list|a"] = .object(["name": .string(named ?? (self.named.isEmpty ? "Mine" : self.named)), "items": .array(titles.map { .object(["id": .string($0)]) })])
        }
        func add(_ title: String) { has([title] + titles) }
        func takeOff(_ title: String) { has(titles.filter { $0 != title }) }
    }

    @MainActor private final class Home {
        let sides: [Side]
        var file: [String: LinkItem] = [:], now = 1_800_000_000_000.0, writes = 0
        var phone: Side { sides[0] }
        var tv: Side { sides[1] }
        init(_ sides: [Side], _ titles: [String] = ["o1", "o2", "o3"], isReal: Bool = false) async throws {
            self.sides = sides
            for side in sides { side.isReal = isReal }
            sides[0].has(titles)
            for _ in 0..<3 { try await all() }
            writes = 0
        }
        func look(_ side: Side) { now += 1000; LinkSync.look(side.book, side.table, now: now + side.ahead) }
        func change(_ side: Side, _ change: (Side) -> Void) { look(side); change(side); look(side) }
        /// `fails`: what it writes doesn't get there.
        func gitHub(_ side: Side, fails: Bool = false) { autoreleasepool { oneRound(side, fails: fails) } }
        private func oneRound(_ side: Side, fails: Bool) {
            look(side)
            var tied: [String: Int] = [:]
            LinkSync.yield(side.book, side.table, to: file, tied: &tied)
            LinkSync.merge(side.book, side.table, file, from: "cloud", now: now + side.ahead)
            if side.rest != nil || fails { return restart(side) }
            let picked = LinkSync.pick(side.book, side.table, theirs: file.mapValues(\.at)) { _ in true }.items
            if !picked.isEmpty { writes += 1 }
            file.merge(picked) { $1 }
            LinkSync.wrote(picked, to: "cloud", side.book, side.table)
            restart(side)
        }
        func meet(_ side: Side) async throws {
            now += 1000
            let tv = tv, now = now
            do {
                try await LinkSync.exchange(side.book, side.table, peer: tv.name, now: { now + side.ahead }) {
                    if side.rest != nil { throw CancellationError() }
                    let answer = LinkSync.answer(.init(book: tv.book, table: tv.table, peer: side.name), $0, now: now + tv.ahead).body
                    if tv.rest != nil { throw CancellationError() }
                    return answer
                }
            } catch is CancellationError {}
            restart(side); restart(tv)
        }
        /// Closed and opened again: only what was stored is left.
        func restart(_ side: Side) { autoreleasepool { side.open(now) } }
        func all() async throws {
            for side in sides { gitHub(side) }
            for side in sides where sides.count > 1 && side !== tv { try await meet(side) }
        }
        /// Everyone syncs until three rounds change nothing. False when that never happens.
        func rests() async throws -> Bool {
            var calm = 0
            for _ in 0..<25 where calm < 3 {
                let books = sides.map(\.book.items), before = file, written = writes
                try await all()
                calm = books == sides.map(\.book.items) && before == file && written == writes ? calm + 1 : 0
            }
            return calm == 3
        }
        func check(_ titles: Set<String>?, _ what: String, line: UInt = #line) async throws {
            let isCalm = try await rests()
            XCTAssertTrue(isCalm, "never at rest: \(what)", line: line)
            let filed = Set(LinkSync.listRows(file["list|a"]?.v ?? .null).map(\.id))
            for side in sides {
                XCTAssertEqual(Set(side.titles), titles ?? filed, "\(side.name): \(what)", line: line)
                XCTAssertEqual(side.named, phone.named, "\(side.name): \(what)", line: line)
            }
            XCTAssertEqual(filed, titles ?? filed, "file: \(what)", line: line)
        }
    }

    func testPutOnMetAndTakenOffBeforeGitHubHears() async throws {
        for adder in 0...1 {
            for skew in [0.0, 240, -240] {
                let home = try await Home([Side("phone"), Side("tv", ahead: skew)])
                home.change(home.sides[adder]) { $0.add("X") }
                try await home.meet(home.phone)
                home.change(home.phone) { $0.takeOff("X") }
                try await home.check(["o1", "o2", "o3"], "taken off on the phone, clock \(skew)")
            }
        }
    }

    func testTakenOffWhereItWasPutOnStaysOff() async throws {
        let home = try await Home([Side("phone"), Side("tv")])
        home.change(home.tv) { $0.add("X") }
        try await home.meet(home.phone)
        home.change(home.tv) { $0.takeOff("X") }
        home.gitHub(home.tv)
        home.gitHub(home.phone)
        XCTAssertEqual(home.phone.titles, ["o1", "o2", "o3"])
        try await home.check(["o1", "o2", "o3"], "taken off on the TV")
    }

    /// The iPad was away for days, with something put on and something taken off.
    func testAwayForLong() async throws {
        let home = try await Home([Side("phone", ahead: 200), Side("tv"), Side("ipad", ahead: -200)])
        let pad = home.sides[2]
        home.change(pad) { $0.add("P") }
        home.change(pad) { $0.takeOff("o1") }
        for n in 0..<6 {
            home.now += 86_400_000
            let side = home.sides[n % 2]
            home.change(side) { $0.add("n\(n)") }
            home.gitHub(home.tv); home.gitHub(home.phone); try await home.meet(home.phone)
            if n > 2 { home.change(home.phone) { $0.takeOff("n\(n - 3)") } }
        }
        home.change(home.tv) { $0.has($0.titles, named: "Ours") }
        try await home.check(["P", "n3", "n4", "n5", "o2", "o3"], "back after days")
        XCTAssertEqual(pad.named, "Ours")
    }

    /// Put on again after it was taken off: the last one counts, also for who only hears of the first.
    func testPutOnAgain() async throws {
        let home = try await Home([Side("phone"), Side("tv"), Side("ipad")])
        home.change(home.phone) { $0.takeOff("o1") }
        try await home.meet(home.phone)
        home.change(home.tv) { $0.add("o1") }
        home.change(home.sides[2]) { $0.add("P") }
        try await home.check(["P", "o1", "o2", "o3"], "on again")
    }

    /// Every order of three steps, with two and three devices.
    func testEveryShortOrderComesToRest() async throws {
        for count in 2...3 {
            let steps = 3 * count + count - 1
            for code in 0..<(steps * steps * steps) {
                let codes = [code % steps, code / steps % steps, code / steps / steps]
                guard codes.contains(where: { $0 < 2 * count }) else { continue }
                let home = try await Home(["phone", "tv", "ipad"].prefix(count).map { Side($0) })
                var want: Set = ["o1", "o2", "o3"], new = 0, said: [String] = []
                for step in codes {
                    let side = home.sides[step % count]
                    switch step / count {
                    case 0: new += 1; want.insert("n\(new)"); said.append("\(side.name)+n\(new)"); home.change(side) { $0.add("n\(new)") }
                    case 1:
                        guard let title = side.titles.filter({ $0.hasPrefix("n") }).max() ?? side.titles.first else { continue }
                        want.remove(title); said.append("\(side.name)-\(title)"); home.change(side) { $0.takeOff(title) }
                    case 2: said.append(side.name + "~file"); home.gitHub(side)
                    default: let other = step == steps - 1 && count == 3 ? home.sides[2] : home.phone; said.append(other.name + "~tv"); try await home.meet(other)
                    }
                }
                try await home.check(want, said.joined(separator: " "))
            }
        }
    }

    /// An older version among them: it gets every list, its own changes arrive, and nobody writes for ever.
    func testAnOlderVersionInTheMix() async throws {
        for old in 0..<3 {
            for skew in [0.0, 200, -200] {
                let home = try await Home(["phone", "tv", "ipad"].enumerated().map { Side($1, ahead: $0 == 1 ? skew : 0, isOld: $0 == old) })
                let its = home.sides[old], new = home.sides[(old + 1) % 3], other = home.sides[(old + 2) % 3]
                home.change(new) { $0.add("X") }
                home.change(new) { $0.takeOff("o1") }
                try await home.check(["X", "o2", "o3"], "older \(its.name) takes both in")
                home.change(its) { $0.add("Y") }
                home.change(its) { $0.takeOff("X") }
                try await home.check(["Y", "o2", "o3"], "older \(its.name) is heard")
                home.change(its) { $0.add("Z") }
                home.gitHub(its)
                home.now += 600_000
                home.change(other) { $0.add("W") }
                try await home.check(["W", "Y", "Z", "o2", "o3"], "something new on both, the older one first")
                // At the same time on both: whatever comes out, all have the same.
                home.change(new) { $0.add("V") }
                home.change(its) { $0.takeOff("Y") }
                home.change(other) { $0.takeOff("o2") }
                try await home.check(nil, "all at once")
                XCTAssertTrue(its.titles.contains("o3"))
            }
        }
    }

    /// The order of the one who changed it last, whoever that is and whichever of them are older versions.
    func testAnOrderStays() async throws {
        for old in [[], [1], [0], [2], [1, 2], [0, 1]] as [Set<Int>] {
            for by in 0..<3 {
                for first in 0..<3 {
                    let what = "older \(old.sorted()), changed by \(first), then ordered by \(by)"
                    let home = try await Home(["phone", "tv", "mac"].enumerated().map { Side($1, isOld: old.contains($0)) }, ["A", "B", "C", "D"])
                    let side = home.sides[by]
                    func order(_ titles: [String], _ step: String, line: UInt = #line) async throws {
                        try await home.check(Set(titles), "\(step), \(what)", line: line)
                        for one in home.sides { XCTAssertEqual(one.titles, titles, "\(one.name): \(step), \(what)", line: line) }
                    }
                    home.change(home.sides[first]) { $0.add("E") }
                    try await order(["E", "A", "B", "C", "D"], "put on")
                    home.change(side) { $0.has(["D", "C", "B", "A", "E"]) }
                    try await order(["D", "C", "B", "A", "E"], "ordered")
                    home.change(side) { $0.has(["F", "A", "B", "C", "D", "E"]) }
                    try await order(["F", "A", "B", "C", "D", "E"], "ordered and put on")
                    home.change(side) { $0.has(["E", "D", "C", "A", "F"]) }
                    try await order(["E", "D", "C", "A", "F"], "ordered and taken off")
                    // On two at once: the later one.
                    home.change(home.sides[(by + 1) % 3]) { $0.has(["A", "C", "D", "E", "F"]) }
                    home.now += 60_000
                    home.change(side) { $0.has(["F", "E", "D", "C", "A"]) }
                    try await order(["F", "E", "D", "C", "A"], "ordered on two")
                    // Ordered here, and something else done elsewhere before: both count where both can say so.
                    guard old.isEmpty else { continue }
                    home.change(home.sides[(by + 1) % 3]) { $0.add("G") }
                    home.change(home.sides[(by + 2) % 3]) { $0.takeOff("D") }
                    home.change(side) { $0.has(["A", "C", "D", "E", "F"]) }
                    try await order(["G", "A", "C", "E", "F"], "ordered while others changed it")
                }
            }
        }
    }

    /// Lists as they were before this version, changed on both devices after both have it, and before they met again.
    func testBothHaveJustBeenUpdated() async throws {
        let home = try await Home([Side("phone"), Side("tv")])
        for side in home.sides { side.book = LinkBook(data: withoutKnown(side.book), now: home.now) }
        home.change(home.phone) { $0.add("A") }
        home.change(home.tv) { $0.add("B") }
        home.change(home.tv) { $0.takeOff("o2") }
        try await home.check(["A", "B", "o1", "o3"], "first change after the update")
    }
    private func withoutKnown(_ book: LinkBook) -> Data? {
        let rows = book.items.mapValues { LinkValue.object(["at": .number($0.at), "v": $0.v]) }
        return LinkValue.object(["items": .object(rows), "marks": .object(book.marks.mapValues(LinkValue.string)), "lines": .array(book.lines.map(LinkValue.string))]).data
    }

    /// The same long list on both before they first meet, on one of them grown from a short one its book had seen: titles that
    /// fall off the end of what travels there are no news, and stay where they are.
    func testAnOrderStaysWhereAListGrewBeforeTheyMet() async throws {
        for (grown, count) in [(0, 480), (1, 480), (0, 470), (0, 495), (1, 495), (0, 440)] {
            let all = (0..<count).map { "tt\(5_000_000 + $0)" }, sides = [Side("phone"), Side("tv")], side = sides[grown], other = sides[1 - grown]
            _ = try await Home([side], Array(all.prefix(60)), isReal: true)
            side.has(all, named: "Mine"); other.has(all, named: "Mine")
            let home = try await Home(sides, all, isReal: true), what = "\(count), grown on \(side.name)"
            for one in sides { XCTAssertEqual(one.titles, all, "\(one.name): met, \(what)") }
            home.change(side) { $0.has(["here"] + $0.titles.filter { $0 != all[1] }) }
            home.change(other) { $0.has(["there"] + $0.titles.filter { $0 != all[2] }) }
            let isCalm = try await home.rests(), rest = all.filter { $0 != all[1] && $0 != all[2] }
            XCTAssertTrue(isCalm, what)
            for one in sides {
                XCTAssertEqual(Set(one.titles.prefix(2)), ["here", "there"], "\(one.name): \(what)")
                XCTAssertEqual(Array(one.titles.dropFirst(2)), rest, "\(one.name): \(what)")
            }
            XCTAssertEqual(sides[0].titles, sides[1].titles, what)
        }
    }

    /// Lists that are too long to travel whole, and hundreds of titles at once.
    func testLongLists() async throws {
        let home = try await Home([Side("phone"), Side("tv"), Side("ipad")], (0..<498).map { "tt\(1_000_000 + $0)" })
        home.change(home.phone) { $0.has(["A1", "A2", "A3"] + $0.titles.prefix(497)) }
        home.change(home.tv) { $0.has(["B1", "B2"] + $0.titles) }
        home.change(home.sides[2]) { $0.takeOff("tt1000001") }
        try await home.check(nil, "past the end")
        XCTAssertTrue(Set(home.phone.titles).isSuperset(of: ["A1", "A2", "A3", "B1", "B2"]))
        home.change(home.tv) { $0.has(Array($0.titles.prefix(40))) }
        home.change(home.phone) { $0.add("C") }
        try await home.check(nil, "hundreds taken off")
        XCTAssertEqual(home.phone.titles.count, 41)
        XCTAssertLessThan(home.file["list|a"]!.v.data.count, 64 * 1024)
    }

    /// A list with pictures that outgrows what can travel, next to an older Mac that shows and sends only what it got:
    /// nothing goes missing on the phone, whether the two talk to each other or an iPad comes back that knew the shorter list.
    func testLongListsWithAnOlderVersion() async throws {
        for size in [300, 400, 500, 1000] {
            for direct in [true, false] {
                let what = "\(size) titles, \(direct ? "directly" : "through an iPad that was away")"
                let home = try await Home([Side("phone"), Side("mac", isOld: true), Side("ipad")], (0..<size).map { "tt\(1_000_000 + $0)" }, isReal: true)
                let mac = home.tv, pad = home.sides[2]
                var want = Set(home.phone.titles)
                for n in 0..<100 { home.change(home.phone) { $0.add("tt\(2_000_000 + n)") }; want.insert("tt\(2_000_000 + n)") }
                home.gitHub(home.phone); home.gitHub(mac)
                XCTAssertGreaterThan(mac.titles.count, min(size + 99, 440), what)
                home.change(mac) { $0.add("tt3000000") }
                want.insert("tt3000000")
                if direct { try await home.meet(home.phone) } else { home.gitHub(mac); home.gitHub(pad) }
                var isCalm = try await home.rests()
                XCTAssertTrue(isCalm, what)
                XCTAssertEqual(want.subtracting(home.phone.titles), [], what)
                XCTAssertEqual(Set(home.phone.titles).subtracting(want), [], what)
                // Taken off on the phone: gone everywhere, whatever the length.
                home.change(home.phone) { $0.takeOff("tt2000050") }
                isCalm = try await home.rests()
                XCTAssertTrue(isCalm, what)
                XCTAssertFalse(home.sides.contains { $0.titles.contains("tt2000050") }, what)
                // Taken off on the Mac: heard as long as the whole list travels.
                guard size == 300 else { continue }
                home.change(mac) { $0.takeOff("tt1000007") }
                isCalm = try await home.rests()
                XCTAssertTrue(isCalm, what)
                XCTAssertFalse(home.sides.contains { $0.titles.contains("tt1000007") }, what)
            }
        }
    }

    /// Titles that only move past what can travel, up or down, are still on the list; one that is taken off is not.
    func testMovedPastWhatTravels() async throws {
        for size in [300, 500, 1000] {
            for isUp in [true, false] {
                for count in [1, 10, 150] {
                    let what = "\(count) of \(size) titles moved \(isUp ? "up" : "down")"
                    let home = try await Home([Side("phone"), Side("tv"), Side("ipad")], (0..<size).map { "tt\(1_000_000 + $0)" }, isReal: true)
                    let had = home.phone.titles, pad = Set(home.sides[2].titles)
                    home.change(home.phone) { $0.has(isUp ? Array(had.suffix(count) + had.dropLast(count)) : Array(had.dropFirst(count) + had.prefix(count))) }
                    let order = home.phone.titles
                    var isCalm = try await home.rests()
                    XCTAssertTrue(isCalm, what)
                    XCTAssertEqual(home.phone.titles, order, what)
                    XCTAssertTrue(pad.isSubset(of: home.sides[2].titles), what)
                    // Moved and taken off at once, also the last one that travels.
                    let sent = LinkSync.listRows(home.phone.book.items["list|a"]!.v).map(\.id), gone: Set = [sent[7], sent.last!]
                    home.change(home.phone) { $0.has([$0.titles[20]] + $0.titles.filter { !gone.contains($0) && $0 != order[20] }) }
                    home.change(home.tv) { $0.add("X") }
                    isCalm = try await home.rests()
                    XCTAssertTrue(isCalm, what)
                    XCTAssertEqual(Set(home.phone.titles), Set(had).subtracting(gone).union(["X"]), what)
                    for side in home.sides { XCTAssertTrue(gone.isDisjoint(with: side.titles), "\(side.name): \(what)") }
                }
            }
        }
    }

    /// A title that went along before and moved past the end since, by a move or by what was added above it: when it is taken
    /// off, the others hear of it too (BUG 580).
    func testTakenOffBeyondTheEnd() async throws {
        for size in [500, 600, 1000] {
            for isPushed in [false, true] {
                for remover in 0...2 {
                    let what = "\(size) titles, \(isPushed ? "pushed" : "moved") past the end, taken off on \(remover)"
                    let home = try await Home([Side("phone"), Side("tv"), Side("ipad")], (0..<size).map { "tt\(1_000_000 + $0)" }, isReal: true)
                    let had = home.phone.titles, sent = LinkSync.listRows(home.phone.book.items["list|a"]!.v).map(\.id)
                    let gone = isPushed ? sent.last! : had[0], added = (0..<150).map { "tt\(2_000_000 + $0)" }
                    home.change(home.phone) { $0.has(isPushed ? added + had : Array(had.dropFirst()) + [gone]) }
                    var isCalm = try await home.rests()
                    XCTAssertTrue(isCalm, what)
                    for side in home.sides { XCTAssertTrue(side.titles.contains(gone), "\(side.name): \(what)") }

                    let all = home.sides.map { Set($0.titles) }
                    home.change(home.sides[remover]) { $0.takeOff(gone) }
                    isCalm = try await home.rests()
                    XCTAssertTrue(isCalm, what)
                    for (side, before) in zip(home.sides, all) { XCTAssertEqual(Set(side.titles), before.subtracting([gone]), "\(side.name): \(what)") }

                    // Put back on top later, it is there again everywhere.
                    home.change(home.phone) { $0.add(gone) }
                    isCalm = try await home.rests()
                    XCTAssertTrue(isCalm, what)
                    for side in home.sides { XCTAssertTrue(side.titles.contains(gone), "\(side.name), again: \(what)") }
                }
            }
        }
    }

    /// What a store lost past the end wasn't taken off by anyone.
    func testLostBeyondTheEnd() async throws {
        let home = try await Home([Side("phone"), Side("tv")], (0..<600).map { "tt\(1_000_000 + $0)" }, isReal: true)
        let had = home.phone.titles
        home.change(home.phone) { $0.has(Array(had.dropFirst()) + [had[0]]) }
        var isCalm = try await home.rests()
        XCTAssertTrue(isCalm)
        let onTV = Set(home.tv.titles)
        home.phone.has(Array(home.phone.titles.prefix(300)))
        home.phone.lost = 1
        isCalm = try await home.rests()
        XCTAssertTrue(isCalm)
        XCTAssertTrue(onTV.contains(had[0]))
        XCTAssertEqual(Set(home.tv.titles), onTV, "nothing was taken off")
    }

    /// The others only got the first part of a long list. What they change in it says nothing about the rest, which moves up
    /// as titles above it go.
    func testTheRestOfALongListStays() async throws {
        for size in [500, 600, 700] {
            for other in 1...2 {
                let what = "\(size) titles, changed on \(other)"
                let home = try await Home([Side("phone"), Side("tv"), Side("ipad")], (0..<size).map { "tt\(1_000_000 + $0)" }, isReal: true)
                var expected = Set(home.phone.titles)
                XCTAssertEqual(expected.count, size)
                for n in 0..<6 {
                    let gone = home.sides[other].titles[10 + n]
                    home.change(home.sides[other]) { $0.takeOff(gone) }
                    expected.remove(gone)
                    if n == 3 {
                        home.change(home.sides[other]) { $0.add("new") }
                        expected.insert("new")
                    }
                    let isCalm = try await home.rests()
                    XCTAssertTrue(isCalm, what)
                    XCTAssertEqual(expected.subtracting(home.phone.titles), [], "lost in round \(n): \(what)")
                    XCTAssertEqual(Set(home.phone.titles).subtracting(expected), [], "came back in round \(n): \(what)")
                }
            }
        }
    }

    /// Moved past the end and then taken off: what travels is the same before and after, and still it goes everywhere (BUG 580).
    func testMovedToTheEndAndTakenOff() async throws {
        for (count, moved, film) in [(510, 1, 0), (510, 3, 0), (1000, 1, 0), (1000, 3, 0)] + (0..<8).map({ (600, 1, $0) }) {
            let what = "\(count) titles, \(moved) moved, name \(film)"
            let sides = [Side("phone"), Side("tv"), Side("ipad")]
            for side in sides { side.film += String(repeating: "x", count: film) }
            let home = try await Home(sides, many(count), isReal: true)
            let phone = home.phone, gone = Array(phone.titles.prefix(moved)), had = home.sides.map { Set($0.titles) }
            home.change(phone) { $0.has(Array($0.titles.dropFirst(moved)) + gone) }
            try await calm(home, what)
            home.change(phone) { $0.has($0.titles.filter { !gone.contains($0) }) }
            try await calm(home, what)
            for (side, had) in zip(home.sides, had) {
                XCTAssertEqual(gone.filter(side.titles.contains), [], "\(side.name): \(what)")
                XCTAssertEqual(had.subtracting(gone).subtracting(side.titles), [], "lost on \(side.name): \(what)")
            }
        }
    }

    /// Taken off, and then put back on the phone past the end, where no other device sees it: what somebody else changes in the
    /// list doesn't take it off again (BUG 628).
    func testPutBackPastTheEnd() async throws {
        for count in [510, 600, 1000] {
            for way in 0...2 {
                let what = "\(count) titles, way \(way)"
                let home = try await Home([Side("phone"), Side("tv"), Side("ipad")], many(count), isReal: true)
                let phone = home.phone, pad = home.sides[2], back = phone.titles[0]
                home.change(phone) { $0.takeOff(back) }
                try await calm(home, what)
                for side in home.sides { XCTAssertFalse(side.titles.contains(back), "\(side.name): \(what)") }
                // At once, seen on top first, or on top when the iPad already has it.
                if way > 0 { home.change(phone) { $0.add(back) } }
                if way == 2 { home.gitHub(phone); home.gitHub(pad) }
                home.change(phone) { $0.has($0.titles.filter { $0 != back } + [back]) }
                for n in 0..<3 {
                    let had = home.sides.map { Set($0.titles) }, other = pad.titles[20 + n]
                    home.change(pad) { $0.takeOff(other) }
                    try await calm(home, what)
                    XCTAssertTrue(phone.titles.contains(back), "lost in round \(n): \(what)")
                    for (side, had) in zip(home.sides, had) {
                        XCTAssertFalse(side.titles.contains(other), "\(side.name), round \(n): \(what)")
                        XCTAssertEqual(had.subtracting([other]).subtracting(side.titles), [], "lost on \(side.name), round \(n): \(what)")
                    }
                }
                // Nearer to the top it is there everywhere, and taken off it goes everywhere.
                home.change(phone) { $0.has([back] + $0.titles.filter { $0 != back }) }
                try await calm(home, what)
                for side in home.sides { XCTAssertTrue(side.titles.contains(back), "\(side.name), on top: \(what)") }
                home.change(pad) { $0.takeOff(back) }
                try await calm(home, what)
                for side in home.sides { XCTAssertFalse(side.titles.contains(back), "\(side.name), off again: \(what)") }
            }
        }
    }

    /// The same, and then it is taken off once more while it is still past the end.
    func testPutBackPastTheEndAndTakenOffAgain() async throws {
        for isSeen in [false, true] {
            let home = try await Home([Side("phone"), Side("tv"), Side("ipad")], many(600), isReal: true)
            let phone = home.phone, back = phone.titles[0]
            home.change(phone) { $0.takeOff(back) }
            try await calm(home, "off")
            if isSeen { home.change(phone) { $0.add(back) } }
            home.change(phone) { $0.has($0.titles.filter { $0 != back } + [back]) }
            try await calm(home, "back")
            XCTAssertTrue(phone.titles.contains(back))
            home.change(phone) { $0.takeOff(back) }
            try await calm(home, "off again")
            home.change(home.tv) { $0.takeOff($0.titles[5]) }
            try await calm(home, "something else")
            for side in home.sides { XCTAssertFalse(side.titles.contains(back), side.name) }
        }
    }

    /// Closed after the store has what came in and before the book knows: what somebody else took off isn't told as taken off
    /// now, or it would take away what is put back past the end in between (BUG 628).
    func testClosedWhileTitlesTakenOffElsewhereComeIn() async throws {
        for count in [60, 510, 600] {
            for isChanged in [false, true] {
                let what = "\(count) titles, \(isChanged ? "changed" : "not changed") before it is opened"
                let home = try await Home([Side("phone"), Side("tv"), Side("ipad")], many(count), isReal: true)
                let phone = home.phone, pad = home.sides[2], back = phone.titles[40], off = [back, phone.titles[41]]
                home.change(pad) { $0.has($0.titles.filter { !off.contains($0) }) }
                home.gitHub(pad)
                home.change(phone) { $0.takeOff($0.titles[7]) }
                phone.stops = false
                home.gitHub(phone)
                XCTAssertFalse(phone.titles.contains(back), what)
                if isChanged { phone.add("mine") }
                home.change(pad) { $0.has($0.titles + [back]) }
                try await calm(home, what)
                XCTAssertTrue(pad.titles.contains(back), "lost: \(what)")
                for side in home.sides {
                    XCTAssertFalse(side.titles.contains(off[1]), "\(side.name): \(what)")
                    if isChanged { XCTAssertTrue(side.titles.contains("mine"), "\(side.name): \(what)") }
                }
            }
        }
    }

    /// An older version changes the list before it hears of what was put on it elsewhere, and its list then lacks that: nobody
    /// took it off (BUG 671). What it did have is still taken off by it, at once or after it came back.
    func testAnOlderVersionThatHasNotHeardYet() async throws {
        for count in [3, 50, 330] {
            for isOff in [false, true] {
                for round in 0..<2 {
                    let what = "\(count) titles, \(isOff ? "one off" : "one on"), \(round) rounds before"
                    let home = try await Home([Side("phone"), Side("tv"), Side("ipad"), Side("mac", isOld: true)], many(count), isReal: true)
                    let phone = home.phone, mac = home.sides[3], new = ["n1", "n2", "n3"]
                    func gitHub() async throws {
                        for _ in 0..<4 { for side in home.sides { home.gitHub(side) } }
                    }
                    if round > 0 { home.change(mac) { $0.add("before") }; try await gitHub() }
                    var want = Set(phone.titles + new)
                    home.change(phone) { $0.has(new + $0.titles) }
                    let gone = mac.titles[1]
                    home.change(mac) { if isOff { $0.takeOff(gone) } else { $0.add("m1") } }
                    if isOff { want.remove(gone) } else { want.insert("m1") }
                    home.gitHub(phone); home.gitHub(mac)
                    try await gitHub()
                    for side in home.sides { XCTAssertEqual(Set(side.titles), want, "\(side.name): \(what)") }
                    // It changed the list once more since: now it is known to have them.
                    home.change(mac) { $0.add("m2") }
                    try await gitHub()
                    home.change(mac) { $0.takeOff("n2") }
                    try await gitHub()
                    want.insert("m2"); want.remove("n2")
                    for side in home.sides { XCTAssertEqual(Set(side.titles), want, "\(side.name), taken off: \(what)") }
                }
            }
        }
    }

    /// Put on, synced and taken off again on the same device before it hears from GitHub again: it stays off, also with only one device.
    func testPutOnSyncedAndTakenOffAtOnce() async throws {
        for (kind, others) in [("alone", []), ("two", ["tv"]), ("an older one", ["mac"]), ("both", ["tv", "mac"])] {
            for count in [0, 1, 3, 330] {
                for heard in [false, true] {
                    let what = "\(kind), \(count) titles, \(heard ? "heard by all" : "only sent")"
                    let home = try await Home([Side("phone")] + others.map { Side($0, isOld: $0 == "mac") }, many(count), isReal: true)
                    let phone = home.phone, want = Set(phone.titles)
                    func gitHub() { for side in home.sides { home.gitHub(side) } }
                    for title in ["x1", "x2"] {
                        home.change(phone) { $0.add(title) }
                        home.gitHub(phone)
                        if heard { gitHub() }
                        home.change(phone) { $0.takeOff(title) }
                        for _ in 0..<4 { gitHub() }
                        for side in home.sides { XCTAssertEqual(Set(side.titles), want, "\(side.name), \(title): \(what)") }
                    }
                    // Another one takes it off as soon as it has it.
                    for other in home.sides.dropFirst() {
                        home.change(phone) { $0.add("y") }
                        home.gitHub(phone); home.gitHub(other)
                        XCTAssertTrue(other.titles.contains("y"), what)
                        home.change(other) { $0.takeOff("y") }
                        home.gitHub(other); home.gitHub(phone)
                        // Without a log it may just not have heard of it, so it comes back once (BUG 843).
                        if other.isOld {
                            for _ in 0..<3 { gitHub() }
                            XCTAssertTrue(other.titles.contains("y"), what)
                            home.change(other) { $0.takeOff("y") }
                        }
                        for _ in 0..<3 { gitHub() }
                        for side in home.sides { XCTAssertEqual(Set(side.titles), want, "\(side.name), off on \(other.name): \(what)") }
                    }
                }
            }
        }
    }

    /// The older version did hear of them, and all it does is take one off. It looks the same when it had not heard of it and put
    /// something else on and off, so the title comes back once (BUG 843). Taken off again it stays off, and one it did send goes at once.
    func testAnOlderVersionTakesOffWhatWasJustPutOn() async throws {
        for count in [3, 50, 330] {
            let home = try await Home([Side("phone"), Side("tv"), Side("mac", isOld: true)], many(count), isReal: true)
            let phone = home.phone, mac = home.sides[2]
            func gitHub() async throws {
                for _ in 0..<4 { for side in home.sides { home.gitHub(side) } }
            }
            var want = Set(phone.titles + ["n1", "n2", "n3"])
            home.change(phone) { $0.has(["n1", "n2", "n3"] + $0.titles) }
            try await gitHub()
            for title in ["n1", "n2", "n4"] {
                if title == "n4" { home.change(phone) { $0.add(title) }; try await gitHub() }
                XCTAssertTrue(mac.titles.contains(title), "\(title), \(count) titles")
                home.change(mac) { $0.takeOff(title) }
                try await gitHub()
                if title != "n2" {
                    want.insert(title)
                    for side in home.sides { XCTAssertEqual(Set(side.titles), want, "\(side.name): \(title) back once, \(count) titles") }
                    home.change(mac) { $0.takeOff(title) }
                    try await gitHub()
                }
                want.remove(title)
                for side in home.sides { XCTAssertEqual(Set(side.titles), want, "\(side.name): \(title) taken off, \(count) titles") }
            }
            // Put on once more by a newer one, it starts from the beginning.
            home.change(phone) { $0.add("n1") }
            try await gitHub()
            home.change(mac) { $0.takeOff("n1") }
            try await gitHub()
            for side in home.sides { XCTAssertTrue(side.titles.contains("n1"), "\(side.name): \(count) titles") }
        }
    }

    /// What is remembered about a title that came back never takes the place of a title (BUG 843): somebody who doesn't know that
    /// field would put the title back, and so on.
    func testWhatCameBackTakesNoTitlesPlace() throws {
        for length in stride(from: 40, through: 80, by: 1) {
            let rows = many(499).map { LinkSync.listRow(id: $0, type: "movie", name: String(repeating: "n", count: length), poster: "https://images.metahub.space/poster/medium/\($0)/img") }
            func list(_ rows: [LinkValue], _ log: LinkLog?) -> LinkValue {
                var out: [String: LinkValue] = ["name": .string("Mine"), "items": .array(rows)]
                out["log"] = log?.value
                return .object(out)
            }
            var log = LinkLog(since: 1000)
            let new = many(10)
            for id in new { log.on[id] = 2000 }
            let count = LinkSync.listCount(rows, room: 64 * 1024 - log.value.data.count), some = Array(rows.prefix(count))
            let mine = LinkItem(at: 2000, v: list(some, log)), theirs = LinkItem(at: 3000, v: list(Array(some.dropFirst(10)), nil))
            var base = LinkKnown(mine)
            base.unseen = Set(new)
            let both = LinkSync.join(base: base, mine: mine, theirs: theirs)
            XCTAssertEqual(LinkSync.listRows(both).count, count, "names of \(length)")
            XCTAssertLessThanOrEqual(both.data.count, 64 * 1024)
            XCTAssertEqual(LinkLog(both)?.again, Set(new), "there is always some room left for these")
        }
    }

    /// Before it hears of a new title, somebody puts another on a version without a log and takes it off again. Nobody took
    /// the new one off (BUG 843).
    func testAnOlderVersionPutsOnAndTakesOffBeforeItHears() async throws {
        for count in [1, 3, 50, 330] {
            for (stops, others) in [(false, ["tv"]), (true, ["tv"]), (false, [])] {
                for isTwice in [false, true] {
                    let what = "\(count) titles, \(others.count) more, \(stops ? "closed between" : "open"), \(isTwice ? "with one it sent" : "alone")"
                    let home = try await Home([Side("phone")] + others.map { Side($0) } + [Side("mac", isOld: true)], many(count), isReal: true)
                    let phone = home.phone, mac = home.sides[home.sides.count - 1]
                    func gitHub() { for _ in 0..<4 { for side in home.sides { home.gitHub(side) } } }
                    home.change(mac) { $0.add("before") }
                    gitHub()
                    home.change(phone) { $0.add("n1") }
                    home.gitHub(phone)
                    if stops { for side in home.sides where !side.isOld { side.open(home.now) } }
                    home.change(mac) { $0.add("mistake") }
                    if isTwice { home.gitHub(mac); home.change(phone) { $0.add("n2") }; home.gitHub(phone) }
                    home.change(mac) { $0.takeOff("mistake") }
                    let want = Set(phone.titles).subtracting(["mistake"])
                    gitHub()
                    if stops { for side in home.sides where !side.isOld { side.open(home.now) } }
                    gitHub()
                    for side in home.sides { XCTAssertEqual(Set(side.titles), want, "\(side.name): \(what)") }
                }
            }
        }
    }

    /// One device hears an older version's list and can't write what it makes of it, but tells the next one directly. That one then
    /// reads the same list on GitHub: it was left out once, not twice (BUG 890).
    func testTheSameListOfAnOlderVersionHeardTwice() async throws {
        for count in [1, 3, 50, 330] {
            for first in 0...1 {
                let home = try await Home([Side("phone"), Side("tv"), Side("mac", isOld: true)], many(count), isReal: true)
                let phone = home.phone, mac = home.sides[2]
                home.change(phone) { $0.add("new") }
                home.gitHub(phone); home.gitHub(home.tv)
                home.change(mac) { $0.add("mistake") }
                home.change(mac) { $0.takeOff("mistake") }
                home.gitHub(mac)
                home.gitHub(home.sides[first], fails: true)
                try await home.meet(phone)
                home.gitHub(home.sides[1 - first])
                try await home.check(Set(many(count) + ["new"]), "\(count) titles, heard first on \(home.sides[first].name)")
            }
        }
    }

    /// Taken off on one device while it is past the end on the other, which then moves it up again before it hears of that: it was
    /// there all along, so nobody put it back (BUG 662).
    func testMovedDownAndUpWhileTakenOffElsewhere() async throws {
        for count in [510, 520, 600] {
            for isTogether in [false, true] {
                let what = "\(count) titles, \(isTogether ? "at once" : "one after the other")"
                let home = try await Home([Side("phone"), Side("tv"), Side("ipad")], many(count), isReal: true)
                let phone = home.phone, pad = home.sides[2], gone = Set(phone.titles[60..<63]), all = Set(phone.titles), had = Set(pad.titles)
                if isTogether { home.change(pad) { $0.has($0.titles.filter { !gone.contains($0) }) } }
                home.change(phone) { $0.has(Array($0.titles.dropFirst(80) + $0.titles.prefix(80))) }
                if !isTogether { home.change(pad) { $0.has($0.titles.filter { !gone.contains($0) }) } }
                home.gitHub(phone)
                home.change(phone) { $0.has(Array($0.titles.dropFirst(130) + $0.titles.prefix(130))) }
                try await calm(home, what)
                for side in home.sides { XCTAssertEqual(gone.intersection(side.titles), [], "\(side.name): \(what)") }
                XCTAssertEqual(all.subtracting(gone).subtracting(phone.titles), [], "lost: \(what)")
                XCTAssertEqual(had.subtracting(gone).subtracting(pad.titles), [], "lost on the iPad: \(what)")
            }
        }
    }

    // MARK: Whole or only a part (BUG 600)

    private func many(_ count: Int, from: Int = 1_000_000) -> [String] { (0..<count).map { "tt\(from + $0)" } }
    private func calm(_ home: Home, _ what: String, line: UInt = #line) async throws {
        let isCalm = try await home.rests()
        XCTAssertTrue(isCalm, "never at rest: \(what)", line: line)
    }

    /// A long list is made short on the device that has all of it, and then an older version takes something off: it stays off.
    func testAnOlderVersionIsHeardOnceTheListIsShort() async throws {
        for stop in [nil, true, false] as [Bool?] {
            for maker in [0, 2] {
                let what = "stop \(stop.map(String.init) ?? "none"), made short on \(maker)"
                // The iPad knows it all from the start when it is the one that makes it short.
                let home = try await Home([Side("phone"), Side("mac", isOld: true), Side("ipad")], many(300), isReal: true)
                let phone = home.phone, mac = home.tv, pad = home.sides[2]
                home.change(phone) { $0.has(self.many(300, from: 2_000_000) + $0.titles) }
                try await calm(home, what)
                if maker == 2 { pad.has(phone.titles); pad.book = LinkBook(data: phone.book.copy, now: home.now) }
                let side = home.sides[maker]
                for one in [phone, pad] where one !== side { one.stops = stop }
                home.change(side) { $0.has(Array($0.titles.prefix(100))) }
                try await calm(home, what)
                XCTAssertEqual(Set(mac.titles).count, 100, what)
                for one in [phone, pad] where maker == 0 { XCTAssertFalse(LinkSync.isCut(one.book.items["list|a"]!.v), "\(one.name): \(what)") }
                guard maker == 0 else { continue }
                var want = Set(phone.titles)
                XCTAssertEqual(want.count, 100, what)
                for n in 0..<3 {
                    let gone = mac.titles[20 + n]
                    home.change(mac) { $0.takeOff(gone) }
                    want.remove(gone)
                    try await calm(home, what)
                    for one in home.sides { XCTAssertEqual(Set(one.titles), want, "\(one.name), round \(n): \(what)") }
                    home.change(phone) { $0.add("new\(n)") }
                    try await calm(home, what)
                    home.change(mac) { $0.takeOff("new\(n)") }
                    try await calm(home, what)
                    for one in home.sides { XCTAssertEqual(Set(one.titles), want, "\(one.name), added in round \(n): \(what)") }
                }
            }
        }
    }

    /// Made short on a device that only had the first part: the rest is still there for everyone, and it says so.
    func testAPartNeverSaysToBeTheWhole() async throws {
        for stop in [nil, true, false] as [Bool?] {
            for isWithOld in [false, true] {
                let what = "stop \(stop.map(String.init) ?? "none"), \(isWithOld ? "with" : "without") an older version"
                let home = try await Home([Side("phone"), Side("tv"), Side("mac", isOld: isWithOld)], many(600), isReal: true)
                let phone = home.phone, tv = home.tv, all = Set(phone.titles)
                XCTAssertTrue(tv.book.part.contains("list|a"), what)
                XCTAssertFalse(phone.book.part.contains("list|a"), what)
                let had = Set(tv.titles)
                phone.stops = stop
                home.change(tv) { $0.has(Array($0.titles.prefix(100))) }
                let gone = had.subtracting(tv.titles)
                XCTAssertTrue(LinkSync.isCut(tv.book.items["list|a"]!.v), what)
                try await calm(home, what)
                XCTAssertEqual(all.subtracting(gone).subtracting(phone.titles), [], "lost: \(what)")
                XCTAssertEqual(Set(phone.titles).intersection(gone), [], "came back: \(what)")
            }
        }
    }

    /// A device with a part takes most of that off, and what is left still doesn't fit: the others get more of it again (BUG 665).
    func testAPartIsFilledUpAgain() async throws {
        for stop in [nil, true, false] as [Bool?] {
            for keep in [0, 50] {
                let what = "stop \(stop.map(String.init) ?? "none"), \(keep) left"
                let home = try await Home([Side("phone"), Side("tv"), Side("ipad")], many(1000), isReal: true)
                let phone = home.phone, pad = home.sides[2], all = Set(phone.titles), had = Set(pad.titles)
                phone.stops = stop
                home.change(pad) { $0.has(Array($0.titles.prefix(keep))) }
                let gone = had.subtracting(pad.titles)
                try await calm(home, what)
                XCTAssertEqual(Set(phone.titles), all.subtracting(gone), what)
                for side in [home.tv, pad] {
                    XCTAssertGreaterThan(side.titles.count, 350, "\(side.name): \(what)")
                    XCTAssertEqual(gone.intersection(side.titles), [], "\(side.name): \(what)")
                    XCTAssertTrue(side.book.part.contains("list|a"), "\(side.name): \(what)")
                }
                // Nobody did anything: what is taken off now goes everywhere.
                guard let next = pad.titles.dropLast(4).last else { continue }
                home.change(pad) { $0.takeOff(next) }
                try await calm(home, what)
                for side in home.sides { XCTAssertFalse(side.titles.contains(next), "\(side.name): \(what)") }
            }
        }
    }

    /// A title is put on the part before it hears that the list was filled up again: it doesn't end up past the end, where it would
    /// live on this device only (BUG 718).
    func testPutOnWhileThePartIsFilledUp() async throws {
        for (count, off) in [(520, 25), (600, 25), (600, 100)] {
            for isLast in [false, true] {
                let what = "\(count) titles, \(off) off, put on \(isLast ? "last" : "first")"
                let home = try await Home([Side("phone"), Side("tv")], many(count), isReal: true), phone = home.phone, tv = home.tv
                let gone = Set(tv.titles.enumerated().filter { $0.offset % (tv.titles.count / off) == 0 }.map(\.element))
                home.change(tv) { $0.has($0.titles.filter { !gone.contains($0) }) }
                home.gitHub(tv); home.gitHub(phone)
                home.change(tv) { $0.has(isLast ? $0.titles + ["new"] : ["new"] + $0.titles) }
                for _ in 0..<5 { home.gitHub(tv); home.gitHub(phone) }
                for side in home.sides {
                    XCTAssertTrue(side.titles.contains("new"), "\(side.name): \(what)")
                    XCTAssertTrue(gone.isDisjoint(with: side.titles), "\(side.name): \(what)")
                }
                home.change(phone) { $0.takeOff("new") }
                for _ in 0..<4 { home.gitHub(phone); home.gitHub(tv) }
                for side in home.sides { XCTAssertFalse(side.titles.contains("new"), "\(side.name), taken off: \(what)") }
            }
        }
    }

    /// Something is put on the part while the whole one is away. Once that has made the list short, everybody has the whole.
    func testAPartBecomesWholeAgain() async throws {
        for stop in [nil, true, false] as [Bool?] {
            let what = "stop \(stop.map(String.init) ?? "none")"
            let home = try await Home([Side("phone"), Side("tv"), Side("ipad")], many(600), isReal: true)
            home.change(home.tv) { $0.add("X") }
            home.gitHub(home.tv)
            try await home.meet(home.sides[2])
            home.phone.stops = stop
            home.change(home.phone) { $0.has(Array($0.titles.prefix(100))) }
            home.sides[2].stops = stop
            try await calm(home, what)
            for side in home.sides {
                XCTAssertEqual(Set(side.titles).count, 101, "\(side.name): \(what)")
                XCTAssertTrue(side.titles.contains("X"), "\(side.name): \(what)")
                XCTAssertEqual(side.book.part, [], "\(side.name): \(what)")
                XCTAssertFalse(LinkSync.isCut(side.book.items["list|a"]!.v), "\(side.name): \(what)")
            }
        }
    }

    /// Hundreds put on at once, so that what travels only has some of them, while another device adds one of its own.
    func testHundredsPutOnAtOnce() async throws {
        for stop in [nil, true, false] as [Bool?] {
            for importer in 0...2 {
                let what = "stop \(stop.map(String.init) ?? "none"), on \(importer)"
                let home = try await Home([Side("phone"), Side("tv"), Side("ipad")], many(100), isReal: true)
                let side = home.sides[importer], other = home.sides[(importer + 1) % 3]
                home.change(side) { $0.has(self.many(500, from: 2_000_000) + $0.titles) }
                home.change(other) { $0.add("X") }
                for one in home.sides { one.stops = stop }
                try await calm(home, what)
                let want = Set(many(100) + many(500, from: 2_000_000) + ["X"])
                XCTAssertEqual(want.subtracting(side.titles), [], what)
                XCTAssertEqual(Set(many(100) + ["X"]).subtracting(other.titles), [], what)
                // And what the one with a part of it does then says nothing about the rest.
                let gone = Set(other.titles.dropFirst(50))
                home.change(other) { $0.has(Array($0.titles.prefix(50))) }
                try await calm(home, what)
                XCTAssertEqual(want.subtracting(gone).subtracting(side.titles), [], "lost: \(what)")
                XCTAssertEqual(gone.intersection(side.titles), [], "came back: \(what)")
            }
        }
    }

    /// The book of the version before doesn't say that it has a part, and after a change made there not even that the list is cut off.
    func testABookFromBeforeThisVersion() async throws {
        for isMarked in [true, false] {
            for stop in [nil, true, false] as [Bool?] {
                let what = "\(isMarked ? "marked" : "not marked"), stop \(stop.map(String.init) ?? "none")"
                let home = try await Home([Side("phone"), Side("tv")], many(600), isReal: true)
                let phone = home.phone, tv = home.tv, all = Set(phone.titles)
                tv.has(Array(tv.titles.prefix(470)))
                home.look(tv)
                try await calm(home, what)
                let start = Set(phone.titles)
                XCTAssertEqual(all.subtracting(start).count, all.subtracting(tv.titles).intersection(all.subtracting(start)).count, what)
                var raw = LinkValue(data: tv.book.copy!)!.object!
                raw["part"] = nil
                if !isMarked {
                    var items = raw["items"]!.object!, item = items["list|a"]!.object!, value = item["v"]!.object!
                    value["more"] = nil
                    item["v"] = .object(value); items["list|a"] = .object(item); raw["items"] = .object(items)
                }
                tv.book = LinkBook(data: LinkValue.object(raw).data, now: home.now)
                XCTAssertEqual(tv.book.part, ["list|a"], what)
                let gone = tv.titles[30]
                phone.stops = stop
                home.change(tv) { $0.takeOff(gone) }
                XCTAssertTrue(LinkSync.isCut(tv.book.items["list|a"]!.v), what)
                try await calm(home, what)
                XCTAssertEqual(Set(phone.titles), start.subtracting([gone]), what)
            }
        }
        // One that is short and whole is no part.
        let home = try await Home([Side("phone"), Side("tv")], many(100), isReal: true)
        var raw = LinkValue(data: home.tv.book.copy!)!.object!
        raw["part"] = nil
        XCTAssertEqual(LinkBook(data: LinkValue.object(raw).data, now: home.now).part, [])
        XCTAssertEqual(LinkValue(data: home.tv.book.copy!)!["part"], .array([]), "written also when there is none")
    }

    /// The book is stored with what came in before the store gets it. After a restart the store gets it again, and nothing of it
    /// is taken for a change made here.
    func testClosedWhileAListComesIn() async throws {
        for isBefore in [true, false] {
            for size in [3, 100, 600] {
                let what = "\(size) titles, closed \(isBefore ? "before" : "after") the store had it"
                let home = try await Home([Side("phone"), Side("tv"), Side("ipad")], many(size), isReal: true)
                let tv = home.tv, gone = home.phone.titles[1]
                home.change(home.phone) { $0.takeOff(gone); $0.add("X") }
                home.gitHub(home.phone)
                tv.stops = isBefore
                home.gitHub(tv)
                XCTAssertNil(tv.stops, "it was closed")
                let at = tv.book.items["list|a"]!.at
                home.look(tv)
                XCTAssertEqual(tv.book.items["list|a"]!.at, at, what)
                XCTAssertTrue(tv.titles.contains("X"), what)
                try await calm(home, what)
                for side in home.sides {
                    XCTAssertTrue(side.titles.contains("X"), "\(side.name): \(what)")
                    XCTAssertFalse(side.titles.contains(gone), "\(side.name): \(what)")
                }
                XCTAssertEqual(home.phone.titles.count, size, what)
            }
        }
    }

    /// Closed right after the book was written down for a list: what else came in with it is asked for again.
    func testWhatComesInWithAListIsAskedForAgain() {
        for isBrief in [false, true] {
            let title = "watch|tt1", list = { (id: String) in LinkValue.object(["name": .string("Mine"), "items": .array([.object(["id": .string(id)])])]) }
            var stores: [String: LinkValue] = [:]
            let table = LinkTable(["list|", "watch|"].map { start in
                let line = LinkLine(key: start, read: { stores.filter { $0.key.hasPrefix(start) } }, write: { stores.merge($0) { $1 } })
                return start == "list|" ? line.joined { _ in Set(LinkSync.listRows(stores["list|a"] ?? .null).map(\.id)) } : line
            })
            var book = LinkBook(), disk: (Data?, [String: LinkValue])?
            // So many that the Apple TV's book goes without what its stores have.
            if isBrief { for n in 0...LinkSync.maxItems { stores["watch|x\(n)"] = .number(1) } }
            LinkSync.look(book, table, now: 1000)
            LinkSync.merge(book, table, ["list|a": LinkItem(at: 2000, v: list("o1")), title: LinkItem(at: 2000, v: .number(1))], now: 2000)
            book.save = { if disk == nil { disk = (book.takeChanges(brief: isBrief), stores) } }
            let news = ["list|a": LinkItem(at: 3000, v: list("o2")), title: LinkItem(at: 3000, v: .number(2))]
            LinkSync.merge(book, table, news, now: 3000)
            XCTAssertEqual(stores[title], .number(2))
            guard let disk else { return XCTFail("not written down") }
            stores = disk.1
            XCTAssertEqual(stores[title], .number(1), "closed before its store had it")
            book = LinkBook(data: disk.0, now: 4000)
            LinkSync.look(book, table, now: 4000)
            XCTAssertEqual(book.items[title]?.at, 2000, "not here yet, brief: \(isBrief)")
            LinkSync.merge(book, table, news, now: 5000)
            XCTAssertEqual(stores[title], .number(2), "brief: \(isBrief)")
            XCTAssertEqual(book.items[title]?.at, 3000)
            XCTAssertTrue(LinkSync.listRows(stores["list|a"] ?? .null).map(\.id).contains("o2"))
        }
    }

    /// Closed before the store had what came in, and then the person changes that same list before the next look: that counts as
    /// well, and so does what came in (BUG 635).
    func testChangedAfterItWasClosedInBetween() async throws {
        let changes: [(String, (Side, String) -> Void)] = [
            ("put on", { side, _ in side.add("Y") }),
            ("taken off", { side, last in side.takeOff(last) }),
            ("both and named", { side, last in side.takeOff(last); side.add("Y"); side.has(side.titles, named: "Yours") }),
        ]
        for size in [4, 100, 600] {
            for (name, change) in changes {
                let what = "\(size) titles, \(name)"
                let home = try await Home([Side("phone"), Side("tv"), Side("ipad")], many(size), isReal: true)
                let tv = home.tv, had = home.sides.map { Set($0.titles) }, gone = home.phone.titles[1], own = home.phone.titles[2]
                home.change(home.phone) { $0.takeOff(gone); $0.add("X") }
                home.gitHub(home.phone)
                tv.stops = true
                home.gitHub(tv)
                XCTAssertNil(tv.stops, "it was closed")
                XCTAssertTrue(tv.titles.contains(gone), "its store didn't have it yet")
                change(tv, own)
                home.look(tv)
                try await calm(home, what)
                for (side, had) in zip(home.sides, had) {
                    XCTAssertTrue(side.titles.contains("X"), "\(side.name): \(what)")
                    XCTAssertFalse(side.titles.contains(gone), "\(side.name): \(what)")
                    XCTAssertEqual(side.titles.contains("Y"), name != "taken off", "\(side.name): \(what)")
                    XCTAssertEqual(side.titles.contains(own), name == "put on", "\(side.name): \(what)")
                    XCTAssertEqual(side.named, name == "both and named" ? "Yours" : "Mine", "\(side.name): \(what)")
                    XCTAssertEqual(had.subtracting([gone, own]).subtracting(side.titles), [], "lost on \(side.name): \(what)")
                }
            }
        }
    }

    /// The same, with the whole list taken away here, or taken away elsewhere and changed here since.
    func testTakenAwayAfterItWasClosedInBetween() async throws {
        for isHere in [true, false] {
            let home = try await Home([Side("phone"), Side("tv"), Side("ipad")], isReal: false)
            let tv = home.tv
            home.change(home.phone) { if isHere { $0.add("X") } else { $0.lists = [:] } }
            home.gitHub(home.phone)
            tv.stops = true
            home.gitHub(tv)
            XCTAssertNil(tv.stops, "it was closed")
            XCTAssertEqual(tv.titles.count, 3)
            if isHere { tv.lists = [:] } else { tv.add("Y") }
            home.look(tv)
            try await calm(home, "here: \(isHere)")
            for side in home.sides { XCTAssertEqual(side.titles, isHere ? [] : ["Y", "o1", "o2", "o3"], "\(side.name), here: \(isHere)") }
        }
    }

    /// A title put on here and not sent yet, while a list an older version changed for the first time gets its log on another device:
    /// nobody took it off (BUG 902). The same when it was sent and the older version wrote over it.
    func testPutOnHereWhileAListOfAnOlderVersionGetsItsLog() async throws {
        let kinds: [(String, (Side) -> Void)] = [("add", { $0.add("X") }), ("off", { $0.takeOff($0.titles.last!) }), ("both", { $0.takeOff($0.titles.last!); $0.add("X") })]
        for size in [3, 50, 330] {
            for (old, first) in kinds {
                for (new, second) in kinds.map({ ($0.0, $0.1) }) + [("move", { $0.has([$0.titles.last!] + $0.titles.dropLast()) })] {
                    for early in ["not heard", "heard in between", "sent before", "never met"] {
                        let what = "\(size) titles, the old one: \(old), then: \(new), \(early)"
                        let home = try await Home([Side("phone"), Side("ipad"), Side("mac", isOld: true)], many(size), isReal: true)
                        let phone = home.phone, pad = home.tv, mac = home.sides[2], gone = phone.titles[0], off = phone.titles.last!
                        home.change(pad) { $0.add("A") }
                        // The older one hasn't seen it and writes over it.
                        if early == "sent before" { home.gitHub(pad) }
                        if early == "never met" {
                            pad.store()
                            pad.disk = pad.disk.flatMap(LinkValue.init(data:)).map { LinkValue.object(($0.object ?? [:]).filter { $0.key != "known" }).data }
                            home.restart(pad)
                        }
                        home.change(mac) { first($0) }
                        home.gitHub(mac)
                        if early == "heard in between" { home.gitHub(pad, fails: true) }
                        home.gitHub(phone)
                        home.change(phone) { second($0); $0.takeOff(gone) }
                        for side in [phone, pad, mac, phone] { home.gitHub(side) }
                        for side in home.sides {
                            XCTAssertTrue(side.titles.contains("A"), "\(side.name): \(what)")
                            XCTAssertFalse(side.titles.contains(gone), "\(side.name): \(what)")
                            // What the older one really took off, everybody had, so it stays off.
                            XCTAssertEqual(side.titles.contains(off), old == "add" && new != "off" && new != "both", "\(side.name): \(what)")
                        }
                        home.change(phone) { $0.takeOff("A") }
                        try await calm(home, what)
                        for side in home.sides { XCTAssertFalse(side.titles.contains("A"), "\(side.name), taken off: \(what)") }
                    }
                }
            }
        }
    }

    /// A store that writes its file a moment after the book: closed in between, its old state is told as the newest. Written before
    /// the book, nothing is (BUG 635). That the apps do it in this order is for their own tests.
    func testTheStoreIsWrittenBeforeTheBook() {
        for isFirst in [false, true] {
            var memory: [String: LinkValue] = ["watch|tt1": .number(1)], file = memory
            let table = LinkTable([LinkLine(key: "watch|", read: { memory }, write: { memory.merge($0) { $1 } })])
            var book = LinkBook(), disk: Data?
            LinkSync.look(book, table, now: 1000)
            LinkSync.look(book, table, now: 2000)
            LinkSync.merge(book, table, ["watch|tt1": LinkItem(at: 3000, v: .number(2))], now: 3000)
            if isFirst { file = memory }
            disk = book.takeChanges()
            memory = file
            book = LinkBook(data: disk, now: 9000)
            LinkSync.look(book, table, now: 9000)
            XCTAssertEqual(book.items["watch|tt1"]?.v, .number(isFirst ? 2 : 1))
            XCTAssertEqual(book.items["watch|tt1"]?.at, isFirst ? 3000 : 9000, "told as a change made here")
        }
    }

    /// The same way round, but somebody really took a title off on the older version: one it had sent goes at once, any other comes back
    /// once and goes the second time. Also when a device is closed while it stores what it heard (BUG 890).
    func testReallyTakenOffOnAnOlderVersionAndHeardTwice() async throws {
        for count in [3, 330] {
            for first in 0...1 {
                for (closed, isStored) in [(nil, false), (first, true), (first, false), (1 - first, true), (1 - first, false)] as [(Int?, Bool)] {
                    if count > 3, closed == 1 - first { continue }
                    for off in ["mistake", "new", "before"] {
                        let what = "\(off), \(count) titles, heard first on \(first), closed \(closed.map(String.init) ?? "nobody") \(isStored ? "after" : "before") storing"
                        let home = try await Home([Side("phone"), Side("tv"), Side("mac", isOld: true)], many(count), isReal: true)
                        let phone = home.phone, mac = home.sides[2]
                        func gitHub() { for _ in 0..<4 { for side in home.sides { home.gitHub(side) } } }
                        home.change(mac) { $0.add("before") }
                        gitHub()
                        home.change(phone) { $0.add("new") }
                        home.gitHub(phone); home.gitHub(home.tv)
                        if off == "mistake" { home.change(mac) { $0.add(off) } } else { gitHub() }
                        XCTAssertTrue(mac.titles.contains(off), what)
                        home.change(mac) { $0.takeOff(off) }
                        home.gitHub(mac)
                        if let closed { home.sides[closed].stops = !isStored }
                        home.gitHub(home.sides[first], fails: true)
                        try await home.meet(phone)
                        home.gitHub(home.sides[1 - first])
                        for side in home.sides { side.stops = nil }
                        gitHub()
                        var want = Set(many(count) + ["new", "before"])
                        if off == "before" { want.remove(off) }
                        for side in home.sides { XCTAssertEqual(Set(side.titles), want, "\(side.name): \(what)") }
                        // It has sent this one itself by now, or it came back already: this time it goes at once.
                        let next = "new"
                        home.change(mac) { $0.takeOff(next) }
                        gitHub()
                        try await home.check(want.subtracting([next]), "\(next) taken off, \(what)")
                    }
                }
            }
        }
    }
}

private extension LinkBook {
    /// What would be stored, with nothing kept back.
    var copy: Data? { forget("nothing"); return takeChanges() }
}
