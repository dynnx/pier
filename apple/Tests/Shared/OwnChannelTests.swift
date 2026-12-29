@testable import Harbor
import XCTest

/// The person's own TV channels. What every device shows was worked out by the computer version (`app/src/lib/own-channels`); the same must come out here.
@MainActor
final class OwnChannelTests: XCTestCase {
    private static let start = 1_792_519_200_000, hour = 3_600_000
    /// The channel as it is told (changed after 50 hours), and what the computer shows: before that around its start and far ahead, a sum of 3900 hours,
    /// and with the change.
    private static let computer: [(channel: String, first: String, far: String, long: UInt32, after: String, changed: UInt32)] = [
        (#"{"id":"abc123","name":"Evenings","seed":7,"count":false,"source":{"kind":"titles"},"lineups":[{"since":1792519200000,"order":"mixed","items":[{"i":"tt1","t":"movie","n":"tt1","m":100},{"i":"tt2","t":"movie","n":"tt2","m":91},{"i":"tt3","t":"movie","n":"tt3","m":133},{"i":"tt6","t":"movie","n":"tt6","m":88},{"i":"tt7","t":"movie","n":"tt7","m":121},{"i":"tt4","t":"series","n":"tt4","m":24,"e":[[1,2],[2,3]]},{"i":"tt5","t":"series","n":"tt5","m":47,"e":[[1,10]],"o":3}]},{"since":1792703700000,"made":1792699200000,"order":"mixed","items":[{"i":"tt2","t":"movie","n":"tt2","m":91},{"i":"tt3","t":"movie","n":"tt3","m":133},{"i":"tt6","t":"movie","n":"tt6","m":88},{"i":"tt7","t":"movie","n":"tt7","m":121},{"i":"tt4","t":"series","n":"tt4","m":24,"e":[[1,2],[2,3]],"o":2},{"i":"tt5","t":"series","n":"tt5","m":47,"e":[[1,10]],"o":5},{"i":"tt9","t":"movie","n":"tt9","m":80}]}],"at":1792519200000}"#,
         "-575:tt2 -484:tt5.1.2 -437:tt4.2.2 -413:tt6 -325:tt4.2.3 -301:tt5.1.3 -254:tt7 -133:tt3 0:tt4.1.1 24:tt1 124:tt5.1.4 171:tt7 292:tt5.1.5 339:tt6 427:tt4.1.2 451:tt5.1.6 498:tt4.2.1 522:tt2 613:tt3 746:tt5.1.7 793:tt6 881:tt4.2.2 905:tt5.1.8 952:tt7",
         "539871:tt3 540004:tt1 540104:tt5.1.6 540151:tt4.2.1 540175:tt3 540308:tt4.2.2 540332:tt5.1.7 540379:tt7 540500:tt2 540591:tt6 540679:tt5.1.8",
         3921148072,
         "2869:tt2 2960:tt4.1.2 2984:tt2 3075:tt4.2.1 3099:tt2 3190:tt5.1.6 3237:tt9 3317:tt5.1.7 3364:tt7 3485:tt4.2.2 3509:tt5.1.8 3556:tt4.2.3 3580:tt3 3713:tt6 3801:tt5.1.9",
         736396828),
        (#"{"id":"abc123","name":"Evenings","seed":4294967295,"count":false,"source":{"kind":"titles"},"lineups":[{"since":1792519200000,"order":"mixed","items":[{"i":"tt1","t":"movie","n":"tt1","m":100},{"i":"tt2","t":"movie","n":"tt2","m":91},{"i":"tt3","t":"movie","n":"tt3","m":133},{"i":"tt6","t":"movie","n":"tt6","m":88},{"i":"tt7","t":"movie","n":"tt7","m":121},{"i":"tt4","t":"series","n":"tt4","m":24,"e":[[1,2],[2,3]]},{"i":"tt5","t":"series","n":"tt5","m":47,"e":[[1,10]],"o":3}]},{"since":1792701060000,"made":1792699200000,"order":"mixed","items":[{"i":"tt2","t":"movie","n":"tt2","m":91},{"i":"tt3","t":"movie","n":"tt3","m":133},{"i":"tt6","t":"movie","n":"tt6","m":88},{"i":"tt7","t":"movie","n":"tt7","m":121},{"i":"tt4","t":"series","n":"tt4","m":24,"e":[[1,2],[2,3]],"o":2},{"i":"tt5","t":"series","n":"tt5","m":47,"e":[[1,10]],"o":6},{"i":"tt9","t":"movie","n":"tt9","m":80}]}],"at":1792519200000}"#,
         "-542:tt4.2.2 -518:tt6 -430:tt1 -330:tt5.1.2 -283:tt4.2.3 -259:tt5.1.3 -212:tt2 -121:tt7 0:tt1 100:tt4.1.1 124:tt5.1.4 171:tt4.1.2 195:tt5.1.5 242:tt6 330:tt3 463:tt5.1.6 510:tt2 601:tt4.2.1 625:tt7 746:tt4.2.2 770:tt7 891:tt5.1.7 938:tt3",
         "539992:tt4.1.2 540016:tt6 540104:tt5.1.6 540151:tt4.2.1 540175:tt2 540266:tt4.2.2 540290:tt7 540411:tt5.1.7 540458:tt3 540591:tt1 540691:tt4.2.3 540715:tt6",
         3757160890,
         "2863:tt7 2984:tt5.1.6 3031:tt2 3122:tt4.2.1 3146:tt5.1.7 3193:tt4.2.2 3217:tt5.1.8 3264:tt7 3385:tt6 3473:tt5.1.9 3520:tt3 3653:tt4.2.3 3677:tt9 3757:tt4.1.1 3781:tt9",
         1648971980),
        (#"{"id":"abc123","name":"Evenings","seed":123456789,"count":false,"source":{"kind":"titles"},"lineups":[{"since":1792519200000,"order":"mixed","items":[{"i":"tt1","t":"movie","n":"tt1","m":100},{"i":"tt2","t":"movie","n":"tt2","m":91},{"i":"tt3","t":"movie","n":"tt3","m":133},{"i":"tt6","t":"movie","n":"tt6","m":88},{"i":"tt7","t":"movie","n":"tt7","m":121},{"i":"tt4","t":"series","n":"tt4","m":24,"e":[[1,2],[2,3]]},{"i":"tt5","t":"series","n":"tt5","m":47,"e":[[1,10]],"o":3}]},{"since":1792701060000,"made":1792699200000,"order":"mixed","items":[{"i":"tt2","t":"movie","n":"tt2","m":91},{"i":"tt3","t":"movie","n":"tt3","m":133},{"i":"tt6","t":"movie","n":"tt6","m":88},{"i":"tt7","t":"movie","n":"tt7","m":121},{"i":"tt4","t":"series","n":"tt4","m":24,"e":[[1,2],[2,3]],"o":2},{"i":"tt5","t":"series","n":"tt5","m":47,"e":[[1,10]],"o":6},{"i":"tt9","t":"movie","n":"tt9","m":80}]}],"at":1792519200000}"#,
         "-575:tt6 -487:tt5.1.2 -440:tt4.2.2 -416:tt7 -295:tt5.1.3 -248:tt4.2.3 -224:tt2 -133:tt3 0:tt4.1.1 24:tt5.1.4 71:tt6 159:tt7 280:tt1 380:tt4.1.2 404:tt5.1.5 451:tt2 542:tt5.1.6 589:tt3 722:tt4.2.1 746:tt6 834:tt4.2.2 858:tt5.1.7 905:tt2",
         "539942:tt2 540033:tt5.1.5 540080:tt4.1.2 540104:tt3 540237:tt4.2.1 540261:tt5.1.6 540308:tt2 540399:tt5.1.7 540446:tt6 540534:tt4.2.2 540558:tt1 540658:tt4.2.3 540682:tt7",
         760132449,
         "2860:tt4.1.2 2884:tt1 2984:tt5.1.6 3031:tt4.2.1 3055:tt5.1.7 3102:tt7 3223:tt9 3303:tt2 3394:tt4.2.2 3418:tt5.1.8 3465:tt3 3598:tt5.1.9 3645:tt6 3733:tt4.2.3 3757:tt7",
         1140918979),
        (#"{"id":"abc123","name":"Evenings","seed":7,"count":false,"source":{"kind":"titles"},"lineups":[{"since":1792519200000,"order":"order","items":[{"i":"tt1","t":"movie","n":"tt1","m":100},{"i":"tt2","t":"movie","n":"tt2","m":91},{"i":"tt3","t":"movie","n":"tt3","m":133},{"i":"tt6","t":"movie","n":"tt6","m":88},{"i":"tt7","t":"movie","n":"tt7","m":121},{"i":"tt4","t":"series","n":"tt4","m":24,"e":[[1,2],[2,3]]},{"i":"tt5","t":"series","n":"tt5","m":47,"e":[[1,10]],"o":3}]},{"since":1792701600000,"made":1792699200000,"order":"order","items":[{"i":"tt2","t":"movie","n":"tt2","m":91},{"i":"tt3","t":"movie","n":"tt3","m":133},{"i":"tt6","t":"movie","n":"tt6","m":88},{"i":"tt7","t":"movie","n":"tt7","m":121},{"i":"tt4","t":"series","n":"tt4","m":24,"e":[[1,2],[2,3]]},{"i":"tt5","t":"series","n":"tt5","m":47,"e":[[1,10]]},{"i":"tt9","t":"movie","n":"tt9","m":80}],"from":694}],"at":1792519200000}"#,
         "-542:tt4.2.1 -518:tt4.2.2 -494:tt4.2.3 -470:tt5.1.1 -423:tt5.1.2 -376:tt5.1.3 -329:tt5.1.4 -282:tt5.1.5 -235:tt5.1.6 -188:tt5.1.7 -141:tt5.1.8 -94:tt5.1.9 -47:tt5.1.10 0:tt1 100:tt2 191:tt3 324:tt6 412:tt7 533:tt4.1.1 557:tt4.1.2 581:tt4.2.1 605:tt4.2.2 629:tt4.2.3 653:tt5.1.1 700:tt5.1.2 747:tt5.1.3 794:tt5.1.4 841:tt5.1.5 888:tt5.1.6 935:tt5.1.7",
         "539975:tt5.1.7 540022:tt5.1.8 540069:tt5.1.9 540116:tt5.1.10 540163:tt1 540263:tt2 540354:tt3 540487:tt6 540575:tt7 540696:tt4.1.1",
         767764861,
         "2875:tt4.2.3 2899:tt5.1.1 2946:tt5.1.2 2993:tt5.1.3 3040:tt5.1.4 3087:tt5.1.5 3134:tt5.1.6 3181:tt5.1.7 3228:tt5.1.8 3275:tt5.1.9 3322:tt5.1.10 3369:tt9 3449:tt2 3540:tt3 3673:tt6 3761:tt7",
         357125621),
    ]
    private func line(_ c: OwnChannel, _ from: Int, _ to: Int) -> String {
        c.slots(from: Self.start + from * Self.hour, to: Self.start + to * Self.hour).map { s in
            "\((s.start - Self.start) / 60_000):\(s.item.i)" + (s.season.map { ".\($0).\(s.episode!)" } ?? "")
        }.joined(separator: " ")
    }
    private func sum(_ text: String) -> UInt32 { text.utf8.reduce(5381) { ($0 &* 33) ^ UInt32($1) } }
    private func channel(_ text: String) throws -> OwnChannel { try XCTUnwrap(LinkValue(data: Data(text.utf8)).flatMap(OwnChannel.init)) }

    func testEveryMinuteIsTheSameAsOnTheComputer() throws {
        for row in Self.computer {
            let both = try channel(row.channel)
            var c = both
            c.lineups.removeLast()
            XCTAssertEqual(line(c, -9, 16), row.first)
            XCTAssertEqual(line(c, 9000, 9012), row.far)
            XCTAssertEqual(sum(line(c, -900, 3000)), row.long)
            XCTAssertEqual(line(both, 48, 64), row.after)
            XCTAssertEqual(sum(line(both, 0, 3000)), row.changed)
            // The same change made here.
            let items = c.lineups[0].items.filter { $0.i != "tt1" } + [film("tt9", 80)]
            XCTAssertEqual(c.carriedOver(Self.start + 50 * Self.hour, order: c.lineups[0].order, items: items), both.lineups[1])
        }
    }

    private let now = 1_793_000_000_000
    private func film(_ id: String, _ m: Int = 90) -> OwnChannel.Item { .init(i: id, t: "movie", n: id, m: m) }
    private func make(_ items: [OwnChannel.Item], id: String = "abc123", name: String = "Evenings", at: Int? = nil) -> OwnChannel {
        let since = now - 2 * 86_400_000
        return OwnChannel(id: id, name: name, seed: 5, count: false, source: .init(kind: "titles"), lineups: [.init(since: since, order: "mixed", items: items, made: since)], at: at ?? since)
    }
    private var five: OwnChannel { make((1...5).map { film("tt\($0)", 67 + $0 * 13) }) }

    func testSlotsFollowEachOtherAndALookUpAgrees() throws {
        for row in Self.computer {
            let c = try channel(row.channel), slots = c.slots(from: Self.start, to: Self.start + 480 * Self.hour)
            for (a, b) in zip(slots, slots.dropFirst()) {
                XCTAssertEqual(a.end, b.start)
                XCTAssertEqual(c.slot(at: a.start), a)
                XCTAssertEqual(c.slot(at: a.end - 1), a)
                XCTAssertEqual(c.slot(after: a), b)
            }
        }
        XCTAssertNil(make([]).slot(at: now), "nothing in it, no programme")
    }

    func testTuningIn() throws {
        let tune = try XCTUnwrap(OwnTune(five, now: now)), slot = try XCTUnwrap(five.slot(at: now)), next = try XCTUnwrap(five.slot(after: slot))
        XCTAssertEqual(tune.start(now + 20_000), now + 20_000 - slot.start, "also when the source took a while")
        XCTAssertEqual(OwnTune(five, now: now, fromStart: true)?.start(now), 0)
        for minutes in [4, -15] {
            let on = tune.next(on: five, now: next.start + minutes * 60_000)
            XCTAssertEqual([on?.slot, on?.at], [next.start, 0], "from its beginning when it is about time")
        }
        let late = tune.next(on: five, now: next.start + 30 * 60_000)
        XCTAssertEqual([late?.slot, late?.at], [next.start, nil], "live after a long pause")
        XCTAssertNil(tune.next(on: nil, now: now), "deleted while it played")
        XCTAssertTrue(OwnTune.endedAtOnce(duration: 95 * 60, start: 100 * 60))
        XCTAssertFalse(OwnTune.endedAtOnce(duration: 0, start: 40 * 60), "not known yet")
    }

    func testATitleNobodyHasIsPassedOverAndItStopsWhenNothingPlays() throws {
        var tune = try XCTUnwrap(OwnTune(five, now: now)), seen = [tune.slot]
        while !tune.givesUp(on: five), seen.count < 20 {
            tune = try XCTUnwrap(tune.next(on: five, now: now + seen.count * 1000, failed: true))
            seen.append(tune.slot)
        }
        XCTAssertEqual([seen.count, Set(seen).count], [5, 5], "one try for each title, never the same one twice")
        XCTAssertEqual(tune.next(on: five, now: now)?.failed, 0, "one that played starts the count again")
    }

    func testWhatAnotherDeviceSentIsCheckedFirst() throws {
        XCTAssertNil(LinkValue(data: Data(#"{"id":"abc123","name":"x"}"#.utf8)).flatMap(OwnChannel.init))
        let bad = try channel(#"{"id":"abc123","name":"x","seed":1.5,"at":9,"lineups":[{"since":5,"order":"weird","items":[{"i":"tt1","t":"movie","n":"ok","m":90},{"i":"tt2","t":"movie","n":"no time","m":0},{"i":"tt3","t":"series","n":"no episodes","m":20},{"i":4,"t":"movie","m":20},{"i":"tt5","t":"movie","n":"","m":20,"p":"javascript:alert(1)"},{"i":"tt6","t":"series","n":"odd","m":20,"e":[[1],[2,1e99],7,[1,4]]}]}]}"#)
        XCTAssertEqual(bad.lineups[0].items.map(\.i), ["tt1", "tt5", "tt6"])
        XCTAssertNil(bad.lineups[0].items[1].p)
        XCTAssertEqual(bad.lineups[0].items[2].e, [[1, 4]])
        XCTAssertEqual(bad.seed, 1)
        let whole = five
        XCTAssertEqual(LinkValue(whole).flatMap(OwnChannel.init), whole)
    }

    func testThousandsOfTitlesStayQuick() throws {
        let value = try XCTUnwrap(LinkValue(make((0..<4000).map { film("tt\($0)", 90 + $0 % 40) }))), c = try XCTUnwrap(OwnChannel(value))
        XCTAssertEqual(c.lineups[0].items.count, 100)
        let begun = Date()
        _ = c.slots(from: now + 9000 * Self.hour, to: now + 9168 * Self.hour)
        for h in 0..<200 { _ = c.slot(at: now + h * 40 * Self.hour) }
        XCTAssertLessThan(Date().timeIntervalSince(begun), 2)
    }

    func testChangingAChannel() throws {
        let slot = try XCTUnwrap(five.slot(at: now)), new = five.changed(now, order: "mixed", items: five.lineups[0].items + [film("tt9", 80)])
        XCTAssertEqual(new.slot(at: now), slot, "what runs goes on to its end")
        XCTAssertEqual([new.lineups.count, new.lineups[1].since, new.at], [2, slot.end, now])
        let back = new.changed(now + 1000, order: "mixed", items: five.lineups[0].items)
        XCTAssertEqual(back.lineups, five.lineups, "put back as it was before it began")
        XCTAssertEqual(OwnChannel.mark(of: ["tt5", "kitsu:1", "tt10"]), "3-1bg6eoa")
        let show = OwnChannel.Item(id: "kitsu:1", isMovie: false, name: "Show", poster: "https://example.test/a.jpg", minutes: nil, seasons: [0, 1, 1, 2], isAnime: true)
        XCTAssertEqual(show, .init(i: "kitsu:1", t: "series", n: "Show", p: "https://example.test/a.jpg", m: 24, g: 1, e: [[1, 2], [2, 1]]))
        XCTAssertNil(OwnChannel.Item(id: "tt2", isMovie: false, name: "Not out", poster: nil, minutes: 40, seasons: [], isAnime: false))
    }

    func testABigChannelGetsSmallerNotLost() {
        var items = (0..<100).map { film("kitsu:\($0)") }
        for i in items.indices { items[i].p = "https://example.test/" + String(repeating: "x", count: 300) + "/\(i).jpg" }
        let tidy = make(items).tidied(now)
        XCTAssertEqual(tidy.lineups[0].items.count, 100)
        XCTAssertLessThan(LinkValue(tidy)?.data.count ?? .max, 24 * 1024)
    }

    // MARK: Between devices

    @MainActor private final class Device {
        let book = LinkBook()
        var mine = OwnChannelBook(), knows: Bool
        init(knows: Bool = true) { self.knows = knows }
        var table: LinkTable { LinkTable(knows ? [OwnChannelBook.line(read: { self.mine }, write: { self.mine = $0 })] : []) }
    }
    private var clock = 1_793_000_000_000.0
    private func meet(_ a: Device, _ b: Device) async throws {
        clock += 1000
        let at = clock
        try await LinkSync.exchange(a.book, a.table, now: { at }) { LinkSync.answer(.init(book: b.book, table: b.table), $0, now: at).body }
    }

    func testTheNewestChangeWinsAndADeletionIsTold() async throws {
        let a = Device(), b = Device()
        a.mine.channels = [make([film("tt1")], at: now)]
        try await meet(a, b)
        XCTAssertEqual(b.mine.channels, a.mine.channels)
        // Changed on both while apart: the later one counts, whoever asks first.
        a.mine.channels = [make([film("tt1")], name: "Later", at: now + 5000)]
        b.mine.channels = [make([film("tt1")], name: "Earlier", at: now + 4000)]
        clock += 10_000
        try await meet(b, a)
        try await meet(a, b)
        XCTAssertEqual([a.mine.channels[0].name, b.mine.channels[0].name], ["Later", "Later"])
        clock += 10_000
        b.mine.delete("abc123", now: Int(clock))
        try await meet(b, a)
        XCTAssertEqual(a.mine.channels, [])
        XCTAssertEqual(b.mine.channels, [])
    }

    func testLostStorageDeletesNothingElsewhere() async throws {
        let a = Device(), b = Device()
        a.mine.channels = [make([film("tt1")], at: now)]
        try await meet(a, b)
        b.mine = OwnChannelBook()
        try await meet(b, a)
        XCTAssertEqual(a.mine.channels.count, 1)
    }

    /// The apps before this one pass it on unread, and what only a newer Pier knows of stays in it.
    func testAnOlderVersionBetweenTwoDevicesAndAfterItsUpdate() async throws {
        let a = Device(), old = Device(knows: false), b = Device()
        a.mine.channels = [make([film("tt1")], at: now)]
        try await meet(a, old)
        try await meet(old, b)
        XCTAssertEqual(b.mine.channels.count, 1)
        guard case .object(var newer)? = old.book.items["channel|abc123"]?.v else { return XCTFail("not passed on") }
        newer["later"] = .string("kept")
        old.book.items["channel|abc123"] = LinkItem(at: Double(now + 9000), v: .object(newer.merging(["at": .number(Double(now + 9000))]) { $1 }))
        clock += 20_000
        old.knows = true
        LinkSync.look(old.book, old.table, now: clock)
        XCTAssertEqual(old.mine.channels.first?.at, now + 9000, "there right after the update")
        try await meet(old, b)
        XCTAssertEqual(b.book.items["channel|abc123"]?.v["later"], .string("kept"))
    }
}
