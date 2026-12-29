@testable import Harbor
import XCTest

/// Channels keep their ids when a playlist changes around them (BUG 236).
final class ChannelIDsTests: XCTestCase {
    private typealias Saved = IPTVChannelIDs.Saved

    private func channel(_ key: String, _ place: Int, name: String? = nil, url: String? = nil) -> IPTVChannel {
        IPTVChannel(id: "pl-1::\(key)::\(place)", tvgID: name == nil ? nil : key, name: name ?? key, logo: nil, group: nil, url: url ?? "http://tv.example/\(name ?? key)")
    }

    func testAChannelAddedAtTheTopChangesNoOther() {
        let before = [channel("one", 1), channel("two", 2), channel("two", 3, name: "two HD"), channel("three", 5)]
        let after = [channel("zero", 1)] + [channel("one", 2), channel("two", 3), channel("two", 4, name: "two HD"), channel("three", 9)]
        let a = IPTVChannelIDs.number(before), b = IPTVChannelIDs.number(after)
        XCTAssertEqual(a.channels.map(\.id), ["pl-1::one::#1", "pl-1::two::#1", "pl-1::two::two HD::#1", "pl-1::three::#1"])
        XCTAssertEqual(Array(b.channels.map(\.id).dropFirst()), a.channels.map(\.id))
        XCTAssertEqual(a.places, [1, 2, 3, 5])
        XCTAssertEqual(IPTVChannelIDs.number(a.channels).channels, a.channels, "twice is the same as once")
        XCTAssertEqual(a.channels[0].playlistID, "pl-1")
    }

    func testOthersKeepTheirs() {
        let xtream = IPTVChannel(id: "pl-1::xt::4711", tvgID: nil, name: "A", logo: nil, group: nil, url: "http://tv.example/a")
        XCTAssertEqual(IPTVChannelIDs.number([xtream]).channels, [xtream])
        XCTAssertNil(IPTVChannelIDs.old("pl-1::xt::4711"))
        XCTAssertNil(IPTVChannelIDs.old("pl-1::a::#3"))
        XCTAssertNil(IPTVChannelIDs.old("pl-1"))
        XCTAssertNil(IPTVChannelIDs.old("pl-1::7"))
        XCTAssertEqual(IPTVChannelIDs.old("pl-1::News::24::7")?.key, "News::24", "a name can hold the sign between the parts")
        XCTAssertEqual(IPTVChannelIDs.old("pl-1::ch-12::12")?.key, "ch")
        XCTAssertEqual(IPTVChannelIDs.old("pl-1::ch-12::13")?.key, "ch-12")
        XCTAssertNil(IPTVChannelIDs.number([channel("a", 3)]).channels[0].xtreamStreamID)
    }

    func testFromTheCacheEachFindsItself() {
        let list = IPTVChannelIDs.number([channel("a", 1, name: "x"), channel("a", 2, name: "x"), channel("b", 3), channel("a", 7, name: "x")])
        let new = IPTVChannelIDs.renames(["pl-1::a::2": Saved(), "pl-1::a::7": Saved(name: "called otherwise"), "pl-1::b::3": Saved(), "pl-1::gone::4": Saved(name: "gone")], in: list, isSame: true)
        XCTAssertEqual(new, ["pl-1::a::2": "pl-1::a::x::#2", "pl-1::a::7": "pl-1::a::x::#3", "pl-1::b::3": "pl-1::b::#1"])
    }

    func testFromAPlaylistThatHasChanged() {
        let list = IPTVChannelIDs.number([
            channel("new", 1), channel("sport", 2, name: "Sport 1"), channel("sport", 3, name: "Sport 2"), channel("renamed-id", 4, name: "News", url: "http://tv.example/news-1"),
            channel("many", 5, name: "Many", url: "http://tv.example/m1"), channel("many", 50, name: "Many", url: "http://tv.example/m2"), channel("many", 90, name: "Many", url: "http://tv.example/m3"),
        ])
        func find(_ id: String, _ name: String? = nil, _ url: String? = nil) -> String? {
            IPTVChannelIDs.renames([id: Saved(name: name, url: url)], in: list, isSame: false)[id]
        }
        // At the place Sport 2 had is Sport 1 now.
        XCTAssertEqual(find("pl-1::sport::2", "Sport 2"), "pl-1::sport::Sport 2::#1", "by its key and name")
        XCTAssertEqual(find("pl-1::news::3", "News", "http://tv.example/news-1"), "pl-1::renamed-id::News::#1", "by its address")
        XCTAssertEqual(find("pl-1::many::40", "Many"), "pl-1::many::Many::#2", "the nearest")
        XCTAssertEqual(find("pl-1::many::40", "Many", "http://tv.example/m3"), "pl-1::many::Many::#3", "the one with the same address")
        XCTAssertEqual(find("pl-1::many::88"), "pl-1::many::Many::#3", "only an id was saved")
        XCTAssertNil(find("pl-1::gone::3", "Gone", "http://tv.example/gone"))
        XCTAssertNil(find("pl-1::sport::2", "Sport 3", "http://tv.example/s3"), "two with its key, neither with its name: no guess")
    }

    func testAnotherWithTheSameTVGuideIDMovesNoStar() {
        let before = IPTVChannelIDs.number([channel("two", 1, name: "two"), channel("two", 2, name: "two HD")])
        let after = IPTVChannelIDs.number([channel("two", 1, name: "two 4K"), channel("two", 2, name: "two"), channel("two", 3, name: "two HD")])
        let star = before.channels[1]
        XCTAssertEqual(after.channels.first { $0.id == star.id }?.name, "two HD")
        XCTAssertEqual(IPTVChannelIDs.renames([star.id: Saved(name: star.name, url: star.url)], in: after, isSame: false), [:])
    }

    /// Several with the same name too: only the address tells them apart.
    func testTheAddressPutsANewIDRight() {
        func many(_ n: Int, _ place: Int) -> IPTVChannel { channel("many", place, name: "Many", url: "http://tv.example/m\(n)") }
        let after = IPTVChannelIDs.number([many(0, 1), many(1, 2), many(2, 3), channel("other", 4, name: "Now called this", url: "http://tv.example/o")])
        func find(_ id: String, _ url: String?) -> String? { IPTVChannelIDs.renames([id: Saved(name: "Many", url: url)], in: after, isSame: false)[id] }
        XCTAssertEqual(find("pl-1::many::Many::#1", "http://tv.example/m1"), "pl-1::many::Many::#2")
        XCTAssertNil(find("pl-1::many::Many::#1", "http://tv.example/m0"), "is right")
        XCTAssertNil(find("pl-1::many::Many::#1", "http://tv.example/new-token"), "every address changed")
        XCTAssertNil(find("pl-1::many::Many::#1", nil))
        XCTAssertEqual(find("pl-1::many::Many::#7", nil), "pl-1::many::Many::#3", "there are fewer now")
        XCTAssertEqual(find("pl-1::other::Its old name::#1", "http://tv.example/o"), "pl-1::other::Now called this::#1")
        XCTAssertNil(find("pl-1::gone::Gone::#1", "http://tv.example/gone"))
    }

    /// The cache has new ids and something old arrives (a backup, or what found nothing the first time).
    func testAnOldIDWithACacheThatHasNewOnes() {
        let file = [channel("two", 3, name: "two"), channel("two", 4, name: "two HD"), channel("two", 5, name: "two 4K"), channel("one", 6)]
        let cached = IPTVChannelIDs.number(IPTVChannelIDs.number(file).channels)
        XCTAssertFalse(cached.hasPlaces)
        // Place 1 of the live ones is "two HD"; in the file it was "two".
        XCTAssertEqual(IPTVChannelIDs.renames(["pl-1::two::1": Saved(name: "two 4K")], in: cached, isSame: true), ["pl-1::two::1": "pl-1::two::two 4K::#1"])
        XCTAssertEqual(IPTVChannelIDs.renames(["pl-1::two::1": Saved()], in: cached, isSame: true), [:], "waits for the next download")
        XCTAssertEqual(IPTVChannelIDs.renames(["pl-1::one::1": Saved()], in: cached, isSame: true), ["pl-1::one::1": "pl-1::one::#1"], "the only one")
    }

    func testWhatWasSavedGoesAlong() {
        let new = ["pl-1::A|B::3": "pl-1::A|B::#1", "pl-1::A|B::4": "pl-1::A|B::#1"], start = Date(timeIntervalSince1970: 1_800_000_000)
        XCTAssertEqual(IPTVChannelIDs.renamed(["pl-1::A|B::3", "x", "pl-1::A|B::4"], new), ["pl-1::A|B::#1", "x"])
        let show = LiveShow(channel: IPTVFavorite(channel("A|B", 3)), title: "The Show", start: start, end: start.addingTimeInterval(60))
        XCTAssertEqual(show.renamed(new).id, "pl-1::A|B::#1|1800000000")
        XCTAssertEqual(IPTVChannelIDs.renamed(key: show.id, new), show.renamed(new).id, "a showing that was skipped")
        XCTAssertEqual(IPTVChannelIDs.channel(inKey: show.id), "pl-1::A|B::3")
        let rule = LiveShowRule(channel: channel("A|B", 3), title: "The Show!")
        let plan = LivePlannedRecording(show: show, headers: ["User-Agent": "x"], padBefore: 1, padAfter: 5, ruleID: rule.id).renamed(new)
        XCTAssertEqual(plan.ruleID, rule.renamed(new).id, "still belongs to its rule")
        XCTAssertEqual(plan.id, show.renamed(new).id)
        func stat(_ id: String, _ count: Int, _ at: Double) -> IPTVChannelStat {
            IPTVChannelStat(id: id, name: "", logo: nil, group: nil, url: "u", count: count, lastAt: Date(timeIntervalSince1970: at))
        }
        XCTAssertEqual(IPTVChannelIDs.renamed([stat("pl-1::A|B::3", 2, 5), stat("y", 1, 4), stat("pl-1::A|B::4", 3, 9)], new), [stat("pl-1::A|B::#1", 5, 9), stat("y", 1, 4)])
    }

    /// As the parser really makes them.
    func testParsedPlaylist() {
        func ids(_ entries: [String]) -> [String] {
            var parser = M3UParser(playlistID: "pl-1")
            parser.consume(Data(("#EXTM3U\n" + entries.joined(separator: "\n") + "\n").utf8))
            parser.finish()
            let all = parser.drain()
            XCTAssertEqual(all.count, entries.count)
            return IPTVChannelIDs.number(all).channels.map(\.id)
        }
        let own = ["#EXTINF:-1 tvg-id=\"one.tv\",One\nhttp://tv.example/1.ts", "#EXTINF:-1,Two\nhttp://tv.example/2.ts"]
        XCTAssertEqual(ids(["#EXTINF:-1,Zero\nhttp://tv.example/0.ts"] + own).suffix(2), ids(own)[...])
    }
}
