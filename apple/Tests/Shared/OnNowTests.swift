import XCTest
@testable import Harbor

/// Live TV, "On now": which programmes lead, how a channel is called, and what stays away. The computer's own tests
/// (`app/tests/live-on-now.test.ts`), with made-up channels.
final class OnNowTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_798_335_000)
    private var made = 0

    private func channel(_ name: String, group: String? = nil, guide: String? = nil) -> OnNow.Channel {
        made += 1
        return OnNow.Channel(id: "s::\(made)", name: name, group: group, guideID: guide)
    }
    private func show(_ title: String, _ from: Double, _ to: Double, category: String? = nil, icon: String? = nil) -> OnNow.Programme {
        OnNow.Programme(title: title, category: category, icon: icon, start: now.addingTimeInterval(from * 60), end: now.addingTimeInterval(to * 60))
    }
    private func listed(_ name: String, _ programmes: [OnNow.Programme] = [], kind: OnNow.Kind? = nil, mine: Bool = false, guide: String? = nil) -> OnNow.Listed {
        let channel = channel(name, guide: guide)
        return OnNow.Listed(channel: channel, label: OnNow.label(channel), kind: kind ?? OnNow.kind(of: channel), isMine: mine, programmes: programmes)
    }
    private func on(_ list: OnNow.Listed...) -> [OnNow.Playing] { list.map { OnNow.playing($0, at: now) } }
    private func label(_ name: String, guide: String? = nil) -> OnNow.Label { OnNow.label(channel(name, guide: guide)) }

    func testAChannelIsCalledWhatPeopleCallIt() {
        let espn = label("ESPN (United States) (432p)")
        XCTAssertEqual([espn.name, espn.quality, espn.country], ["ESPN", "432p", "US"])
        XCTAssertEqual(espn.lines, 432)
        XCTAssertEqual(label("US: Harbor One FHD").name, "Harbor One")
        XCTAssertEqual(label("|UK| Harbor One ᴴᴰ").name, "Harbor One")
        XCTAssertEqual(label("|UK| Harbor One ᴴᴰ").quality, "HD")
        XCTAssertEqual(label("DE - Küstenkanal HEVC").name, "Küstenkanal")
        XCTAssertTrue(label("Harbor One (720p) [Geo-blocked]").isLimited)
        XCTAssertEqual(label("Harbor One (720p) [Not 24/7]").name, "Harbor One")
        XCTAssertEqual(label("## Harbor One ##").name, "Harbor One")
        XCTAssertEqual(label("DE • Kanal Eins").name, "Kanal Eins")
        XCTAssertEqual(label("Harbor One HD RAW").name, "Harbor One")
        XCTAssertEqual(label("ESPN", guide: "ESPN.nl@SD").country, "NL")
    }

    func testWhatBelongsToTheNameStays() {
        for name in ["Harbor One (East)", "It Takes Two", "No Limits TV", "America Today", "قناة الميناء", "Kanal 4", "France 24", "HD", "24/7 Boats",
                     "WWE Raw", "Monday Night Raw", "India - A Love Story", "NO - LIMIT", "France: 24"] {
            XCTAssertEqual(label(name).name, name)
        }
    }

    func testTheCountryShowsOnlyToTellTwoApart() {
        let labels = [label("ESPN (United States)"), label("ESPN (Netherlands)"), label("Harbor One (Canada)")]
        XCTAssertEqual(OnNow.needsCountry(labels), ["ESPN"])
    }

    func testEqualChannelsShowOnceWithTheBestStream() {
        var low = listed("ESPN (United States) (432p)", [show("Game", -10, 20)])
        let high = listed("ESPN (United States) (1080p)"), blocked = listed("ESPN (United States) (2160p) [Geo-blocked]"), other = listed("ESPN (Netherlands) (360p)")
        let once = OnNow.onceEach([low, blocked, high, other])
        XCTAssertEqual(once.map(\.channel.id), [high.channel.id, other.channel.id])
        XCTAssertEqual(once.first?.programmes.count, 1)
        low.isMine = true
        XCTAssertEqual(OnNow.onceEach([high, low]).first?.channel.id, low.channel.id)
        // Local stations share a name; neither may show the other's programme.
        let ny = listed("ABC (720p)", [show("NY News", -5, 25)], guide: "WABC.us")
        var la = listed("ABC (1080p)", guide: "KABC.us")
        XCTAssertEqual(OnNow.onceEach([ny, la]).map(\.channel.id), [ny.channel.id])
        la.programmes = [show("LA News", -5, 25)]
        XCTAssertEqual(OnNow.onceEach([ny, la]).count, 2)
        XCTAssertEqual(OnNow.onceEach([listed("A&E"), listed("AE")]).count, 2)
        XCTAssertEqual(OnNow.onceEach([listed("CNN"), listed("US: CNN HD")]).count, 1)
    }

    func testTheLeadIsAProgrammeNeverAChannelInFrontOfOne() {
        let items = on(listed("Sign Only", mine: true), listed("Harbor News", [show("Evening News", -5, 25)], kind: .news),
                       listed("Harbor Movies", [show("The Long Tide", -30, 60, icon: "http://made.test/p.jpg")], kind: .movies))
        XCTAssertEqual(OnNow.pickLead(items, at: now, count: 3).map(\.label.name), ["Harbor Movies", "Harbor News", "Sign Only"])
    }

    func testOneNameAndOneProgrammeOnlyOnceOnTop() {
        let items = on(listed("ESPN (United States)", [show("Game A", -5, 90)]), listed("ESPN (Netherlands)", [show("Game B", -5, 90)]),
                       listed("Harbor Sports", [show("Game A", -5, 90)]), listed("Harbor Movies", [show("The Long Tide", -30, 60)], kind: .movies))
        let names = OnNow.pickLead(items, at: now, count: 6).map(\.label.name)
        XCTAssertEqual(names.filter { $0 == "ESPN" }.count, 1)
        XCTAssertEqual(names.count, 2)
    }

    func testAGuideThatSaysNothingIsNoProgramme() {
        for title in ["No information", "TBA", "To Be Announced", "Harbor One", "...", "", "Keine Informationen"] {
            XCTAssertNil(on(listed("Harbor One (1080p)", [show(title, -5, 25)]))[0].current, title)
        }
        for title in ["Unknown Waters", "Program der Woche", "برنامج المساء", "1917", "No Guide Dogs"] {
            XCTAssertNotNil(on(listed("Harbor One", [show(title, -5, 25)]))[0].current, title)
        }
    }

    func testADayLongEntryShowsNoBarAndDoesNotLead() {
        let items = on(listed("Boats", [show("Boats all day", -600, 800)]), listed("Harbor One", [show("Quiz", -5, 25)]))
        XCTAssertNil(items[0].progress)
        XCTAssertEqual(OnNow.pickLead(items, at: now, count: 1)[0].label.name, "Harbor One")
    }

    func testAWrongClockLeavesNoProgramme() {
        let item = OnNow.playing(listed("Harbor One", [show("Quiz", -5, 25)]), at: now.addingTimeInterval(400 * 86_400))
        XCTAssertNil(item.current); XCTAssertNil(item.next); XCTAssertNil(item.progress)
    }

    func testTheTopStaysWhileItsProgrammeRunsAndMovesOnWhenItEnds() {
        let a = listed("Harbor One", [show("Quiz", -5, 25), show("Film", 25, 90)]), b = listed("Harbor Two", [show("Drama", -5, 60)])
        let c = listed("Harbor Three", [show("Boats", -5, 60, icon: "x")])
        let first = OnNow.pickLead(on(a, b), at: now, count: 2)
        XCTAssertEqual(first[0].current?.title, "Quiz")
        let richer = on(a, b, c)
        XCTAssertEqual(OnNow.keepLead(first, OnNow.pickLead(richer, at: now, count: 2), richer)[0].current?.title, "Quiz")
        let later = now.addingTimeInterval(26 * 60), after = [a, b, c].map { OnNow.playing($0, at: later) }
        let next = OnNow.keepLead(first, OnNow.pickLead(after, at: later, count: 2), after)
        XCTAssertNotEqual(next[0].current?.title, "Quiz")
        XCTAssertEqual(Set(next.map(\.id)).count, next.count)
    }

    func testAChannelWithoutAProgrammeGivesWayWhenTheGuideArrives() {
        let a = listed("Harbor One"), before = OnNow.pickLead(on(a), at: now, count: 1), items = on(a, listed("Harbor Two", [show("Drama", -5, 60)]))
        XCTAssertEqual(OnNow.keepLead(before, OnNow.pickLead(items, at: now, count: 1), items)[0].current?.title, "Drama")
    }

    func testRowsGoByTheProgramme() {
        let items = on(listed("Movies A", [show("Film A", -5, 60)]), listed("Movies B", [show("Film B", -5, 60)]), listed("Movies C", [show("Film C", -5, 60)]),
                       listed("Movies D", [show("Reef", -5, 60, category: "Documentary")]), listed("Movies E"))
        let rows = OnNow.rows(items)
        XCTAssertEqual(rows.map(\.kind), [.movies, .other])
        XCTAssertEqual(rows.map(\.items.count), [3, 1])
    }

    func testStartingSoon() {
        let items = on(listed("One", [show("Quiz", -5, 25), show("Film", 25, 90)]), listed("Two", [show("Quiz 2", -5, 10), show("Drama", 10, 90)]),
                       listed("Three", [show("Boats", -5, 15), show("Boats", 15, 90)]), listed("Four", [show("Late", -5, 70), show("Later", 70, 90)]))
        XCTAssertEqual(OnNow.startingSoon(items, at: now, limit: 8).map(\.programme.title), ["Drama", "Film"])
        XCTAssertEqual(OnNow.later(items[0], at: now, limit: 5).map(\.title), ["Film"])
    }

    @MainActor func testAdultChannelsNeverReachThePageNotEvenAFavorite() async {
        for junk in ["Adultos", "ADULT_18", "XXX_VOD", "Взрослые", "Playboy TV", "======"] { XCTAssertTrue(OnNow.isJunk(junk), junk) }
        for fine in ["Adult Swim", "Sex Education 24/7", "Middlesex", "Channel 118+"] { XCTAssertFalse(OnNow.isJunk(fine), fine) }
        let list = [channel("Red Room XXX", group: "Movies", guide: "a"), channel("Night", group: "Adult 18+", guide: "b"), channel("Middlesex TV", group: "Movies", guide: "c")]
        let out = await OnNow.gather(OnNow.index(list), mine: list, at: now) { _ in [show("Film", -5, 25)] }
        let hidden = await OnNow.gather([:], mine: list, shown: [], at: now) { _ in [show("Film", -5, 25)] }
        XCTAssertTrue(hidden.isEmpty, "a favorite in a hidden group")
        XCTAssertEqual(out.map(\.channel.name), ["Middlesex TV"])
    }

    func testAChildSeesOnlyWhatIsForChildren() {
        let list = [listed("Kids One", [show("The Haunting", -5, 25, category: "Horror")]), listed("Kids Two", [show("Bunny", -5, 25), show("Saw", 25, 90, category: "Movie")]),
                    listed("Junior Doctors", [show("Ward 6", -5, 25)]), listed("Movies", [show("Film", -5, 25)])]
        let page = OnNow.page(list, at: now, isChild: true, before: [])
        XCTAssertEqual(page.lead.map(\.current?.title), ["Bunny"])
        XCTAssertTrue(page.soon.isEmpty)
        XCTAssertEqual(page.rows.flatMap(\.items).map(\.current?.title), ["Bunny"])
        XCTAssertTrue(OnNow.later(page.lead[0], at: now, limit: 5).isEmpty)
    }

    @MainActor func testOldEntriesDoNotHideTheOneThatIsOn() async {
        let list = (0..<60).map { channel("Sports \($0)", group: "Sports", guide: "s\($0)") }
        let out = await OnNow.gather(OnNow.index(list), mine: [], at: now) { [$0.guideID == "s59" ? show("Cup", -5, 25) : show("Old", -90, -30)] }
        XCTAssertTrue(out.contains { OnNow.playing($0, at: now).current?.title == "Cup" })
    }

    @MainActor func testElevenThousandChannels() async {
        let groups = ["Sports", "Movies", "News", "General"]
        let list = (0..<11_511).map { channel("Channel \($0) (\($0 % 2 == 1 ? "720p" : "1080p"))", group: groups[$0 % 4], guide: "c\($0)") }
        let start = Date()
        let out = await OnNow.gather(OnNow.index(list), mine: [], at: now) { Int($0.guideID!.dropFirst())! % 3 == 0 ? [show("Show \($0.id)", -5, 25)] : [] }
        XCTAssertLessThan(out.count, 400)
        XCTAssertLessThan(Date().timeIntervalSince(start), 3)
        let tick = Date()
        XCTAssertFalse(OnNow.page(out, at: now, isChild: false, before: []).rows.isEmpty)
        XCTAssertLessThan(Date().timeIntervalSince(tick), 0.4)
    }
}
