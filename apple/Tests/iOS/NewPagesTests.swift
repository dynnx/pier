import MetalKit
import SwiftUI
import XCTest
@testable import Harbor

/// The welcome page, its question and the Sports page, drawn at the sizes of a small and a large iPhone, upright and on their
/// side. Everything stays inside the window. With PIER_PICTURES set, the pictures are kept in that folder.
@MainActor
final class NewPagesTests: XCTestCase {
    private var favorites = SportsFavorites()
    private var hides = false
    private var ask = SportsBoardStore.shared.ask
    private var theme: ThemePreset!

    override func setUp() async throws {
        favorites = SportsFavoritesStore.shared.favorites; hides = SportsSettings.shared.hidesScores; theme = ThemeStore.shared.preset
        ThemeStore.shared.select(.studio)
    }
    override func tearDown() async throws {
        // An empty board again: other tests look at the same one.
        SportsFavoritesStore.shared.adopt { $0.leagues = [] }; await SportsBoardStore.shared.refresh()
        SportsFavoritesStore.shared.adopt { $0 = favorites }; SportsSettings.shared.hidesScores = hides; SportsBoardStore.shared.ask = ask; ThemeStore.shared.select(theme)
    }

    private func draw(_ name: String, _ view: some View, _ width: CGFloat, _ height: CGFloat, wait: Double = 1.5) async throws -> UIImage {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: width, height: height)
        window.overrideUserInterfaceStyle = .dark
        window.rootViewController = UIHostingController(rootView: view)
        window.isHidden = false
        defer { window.isHidden = true; window.rootViewController = nil }
        try await Task.sleep(for: .seconds(wait))
        let format = UIGraphicsImageRendererFormat(); format.scale = 2
        let picture = UIGraphicsImageRenderer(size: window.bounds.size, format: format).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        if let folder = ProcessInfo.processInfo.environment["PIER_PICTURES"] { try picture.pngData()?.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png")) }
        return picture
    }

    private struct Page: View {
        let time: WelcomeTime
        @State var code = "en"
        @State var asking = false
        @State var learning = false
        @State var target = "es"
        var body: some View { WelcomePage(time: time, code: $code, asking: $asking, learning: $learning, target: $target, learned: nil, onNext: {}, onSkip: {}) }
    }

    func testTheOriginalFontAndPicturesAreInTheApp() {
        for weight in [400, 500, 600] {
            let font = WelcomeFont.font(40, weight: weight, for: "en")
            XCTAssertNotEqual(CTFontCopyFamilyName(font) as String, CTFontCopyFamilyName(WelcomeFont.font(40, weight: weight, for: "ru")) as String, "the page's own letters, not the system's")
        }
        for name in ["welcome/day", "welcome/day-boat", "welcome/day-pier", "welcome/night"] { XCTAssertNotNil(PierPictures.image(name, pixels: 200), name) }
        for group in SportsLeagueCatalog.groups { XCTAssertNotNil(PierPictures.image("sports/\(SportsPhoto.of(group: group.key))", pixels: 200), group.key) }
        for event in SportsCalendarSport.allCases.flatMap(SportsSkating.events) {
            if let rink = SportsPhoto.rink(event) { XCTAssertNotNil(PierPictures.url("sports/\(rink.hall)")); XCTAssertNotNil(PierPictures.url("sports/\(rink.boards)")) }
            else { XCTAssertNotNil(PierPictures.url("sports/\(SportsPhoto.snow(event))")) }
        }
    }

    // MARK: What setup saves

    private func setup(_ ui: String, learning: String) -> PierSetupState {
        let state = PierSetupState()
        state.greeting = ui; state.keep(learning: !learning.isEmpty); state.film = Welcome.guess(ui: ui, learned: learning)
        return state
    }

    func testSkippingKeepsTheLanguageThatWasLearned() {
        // Reads Japanese and learns it: the page offers English instead, which nobody asked for.
        let same = setup("ja", learning: "ja")
        XCTAssertEqual(same.film, "en")
        Welcome.skip(same, learned: "ja")
        XCTAssertEqual(Welcome.subling(same, learned: "ja"), .keep)
        // Through Japanese to Spanish.
        let state = setup("en", learning: "ja")
        for ui in ["ja", "es"] { state.greeting = ui; state.film = Welcome.toLearn(after: state.film, ui: ui, hasChosen: false, learned: "ja") }
        XCTAssertEqual(state.film, "ja")
        XCTAssertEqual(Welcome.toLearn(after: "ko", ui: "es", hasChosen: true, learned: "ja"), "ko")
        state.film = "fr"
        Welcome.skip(state, learned: "ja")
        XCTAssertEqual(Welcome.subling(state, learned: "ja"), .on(target: "ja", native: "es"))
        // Never used it: skipping turns nothing on.
        let new = setup("en", learning: ""); new.learn = true
        Welcome.skip(new, learned: "")
        XCTAssertEqual(Welcome.subling(new, learned: ""), .keep)
    }

    func testEnglishIsTranslatedIntoThePagesOwnLanguage() {
        for ui in ["ru", "pl", "tr", "ar", "hi", "vi", "id"] {
            let state = setup(ui, learning: ""); state.learn = true; state.film = "en"
            XCTAssertEqual(Welcome.subling(state, learned: ""), .on(target: "en", native: ui))
        }
    }

    /// Every language can be reached in the list, also on a small phone on its side.
    func testTheListOfAllLanguagesScrollsWhereItDoesNotFit() async throws {
        for (name, width, height, scrolls) in [("small-side", 667.0, 375.0, true), ("large", 440.0, 956.0, false)] {
            let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
            let window = UIWindow(windowScene: scene)
            window.frame = CGRect(x: 0, y: 0, width: width, height: height)
            window.rootViewController = UIHostingController(rootView: WelcomePage(time: .night, code: .constant("en"), asking: .constant(false), learning: .constant(false), target: .constant("ja"), learned: nil, onNext: {}, onSkip: {}, listed: true))
            window.isHidden = false
            defer { window.isHidden = true; window.rootViewController = nil }
            try await Task.sleep(for: .seconds(1))
            func all(_ view: UIView) -> [UIScrollView] { ((view as? UIScrollView).map { [$0] } ?? []) + view.subviews.flatMap(all) }
            let tallest = all(window).filter { $0.bounds.height > 200 }.map { ($0.contentSize.height, $0.bounds.height) }.max { $0.0 < $1.0 }
            let (content, room) = try XCTUnwrap(tallest)
            if scrolls { XCTAssertGreaterThan(content, 550) } else if UIApplication.shared.preferredContentSizeCategory < .accessibilityMedium { XCTAssertLessThanOrEqual(content, room + 1) } else { XCTAssertGreaterThan(content, 1000, "large text: one language a line") }
            if let folder = ProcessInfo.processInfo.environment["PIER_PICTURES"] {
                try UIGraphicsImageRenderer(size: window.bounds.size).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }.pngData()?.write(to: URL(fileURLWithPath: folder).appendingPathComponent("list-\(name).png"))
            }
        }
    }

    // MARK: The moving water

    func testTheWordWarmsUpByNightAndIsThereAtOnceOtherwise() {
        func run(_ light: WelcomeLight, _ seconds: Double) { for i in 0 ... Int(seconds * 60) { light.step(100 + Double(i) / 60) } }
        let night = WelcomeLight(time: .night, still: false, quick: false)
        XCTAssertEqual(night.lit, 0)
        run(night, 0.6); XCTAssertEqual(night.lit, 0)
        run(night, 1.4); XCTAssertGreaterThan(night.lit, 0.2); XCTAssertLessThan(night.lit, 1)
        run(night, 1.4); XCTAssertEqual(night.lit, 1)
        for light in [WelcomeLight(time: .day, still: false, quick: false), WelcomeLight(time: .night, still: true, quick: false), WelcomeLight(time: .night, still: false, quick: true)] { XCTAssertEqual(light.lit, 1) }
        // Reduced motion: nothing moves, whatever the clock says.
        let still = WelcomeLight(time: .night, still: true, quick: false), at = still.t
        run(still, 2); XCTAssertEqual(still.t, at); XCTAssertEqual(still.bob, 0)
    }

    func testAnotherLanguageComesOnlyOnceTheWordIsOut() {
        let light = WelcomeLight(time: .night, still: false, quick: true)
        defer { light.stop() }
        var litThen: Double?
        light.say { litThen = light.lit }
        light.stop()
        for i in 0 ... 60 { light.step(100 + Double(i) / 60) }
        XCTAssertLessThan(try XCTUnwrap(litThen), 0.2)
        XCTAssertEqual(light.lit, 1)
    }

    func testTheWaterMirrorsTheWordAndTurnsRoundForArabic() throws {
        func side(_ image: CGImage, _ channel: Int) throws -> (left: Int, right: Int) {
            let data = try XCTUnwrap(image.dataProvider?.data) as Data
            var sums = (left: 0, right: 0)
            for y in stride(from: 0, to: image.height, by: 4) { for x in stride(from: 0, to: image.width, by: 4) {
                let v = Int(data[y * image.bytesPerRow + x * 4 + channel])
                if x < image.width / 2 { sums.left += v } else { sums.right += v }
            } }
            return sums
        }
        let word = WelcomeWord.of("M.", code: "en")
        let there = try XCTUnwrap(word.papers(mirrored: false)), back = try XCTUnwrap(word.papers(mirrored: true))
        for (a, b, channel) in [(there.word, back.word, 0), (there.light, back.light, 0), (there.light, back.light, 1)] {
            let a = try side(a, channel), b = try side(b, channel)
            XCTAssertGreaterThan(a.left, a.right, "the M has more ink than the dot")
            XCTAssertGreaterThan(b.right, b.left)
        }
    }

    func testTheWaterMoves() async throws {
        for time in [WelcomeTime.day, .night] {
            for still in [false, true] {
                let light = WelcomeLight(time: time, still: still, quick: false), isLive = expectation(description: "\(time) \(still)")
                let drawing = WelcomeWaterDrawing(time: time, light: light) { if $0 { isLive.fulfill() } }
                let view = MTKView(frame: CGRect(x: 0, y: 0, width: 390, height: 844), device: drawing.device)
                view.autoResizeDrawable = false; view.isPaused = true
                drawing.attach(view)
                let size = CGSize(width: 390, height: 844), word = WelcomeWord.of("Hello", code: "en")
                drawing.set(word, Welcome.night(size, wide: word.wide, tallScript: false), size, mirrored: false, aside: 0)
                XCTAssertEqual(view.drawableSize.width / view.drawableSize.height, 390 / 844, accuracy: 0.01)
                await fulfillment(of: [isLive], timeout: 60)
            }
        }
    }

    func testEveryTeamOfferedIsThere() {
        XCTAssertEqual(SportsFollowTiles.offers.compactMap { SportsLeagueCatalog.league(tag: $0.tag) }.count, 8)
    }

    func testTheWelcomePage() async throws {
        for (size, width, height) in [("small", 375.0, 667.0), ("large", 440.0, 956.0), ("small-side", 667.0, 375.0), ("large-side", 956.0, 440.0)] {
            for (name, time) in [("day", WelcomeTime.day), ("night", .night)] {
                _ = try await draw("welcome-\(name)-\(size)", Page(time: time), width, height, wait: 4)
                _ = try await draw("question-\(name)-\(size)", Page(time: time, asking: true), width, height)
                _ = try await draw("question-learning-\(name)-\(size)", Page(time: time, asking: true, learning: true), width, height)
            }
        }
        for code in ["ar", "hi", "ja", "de", "ru"] {
            _ = try await draw("welcome-night-\(code)", Page(time: .night, code: code), 393, 852, wait: 4)
            _ = try await draw("question-day-\(code)", Page(time: .day, code: code, asking: true, learning: true), 393, 852)
        }
    }

    // MARK: Sports

    private func team(_ name: String, _ abbr: String, _ color: String, _ alt: String = "", score: String = "", record: String? = nil, id: String = "") -> SportsSide {
        SportsSide(id: id.isEmpty ? abbr : id, name: name, abbr: abbr, score: score, record: record, color: color, altColor: alt)
    }
    private func game(_ id: String, _ league: String, _ state: SportsGameState, _ detail: String, _ away: SportsSide, _ home: SportsSide, hours: Double, on: String = "") -> SportsGame {
        SportsGame(id: id, league: league, state: state, detail: detail, home: home, away: away, start: Date().addingTimeInterval(hours * 3600), broadcasts: on.isEmpty ? [] : [on])
    }
    private var busy: SportsPageData {
        var race = SportsGame(id: "r", league: "NASCAR", state: .live, detail: "Lap 112 of 200", home: SportsSide(), away: SportsSide(), start: Date().addingTimeInterval(-3600), broadcasts: ["FOX"])
        race.context = SportsEventContext(id: "r", name: "Winter 400"); race.field = ["Car 24", "Car 9", "Car 5"].map { SportsSide(name: $0) }
        return SportsPageData(today: [
            game("1", "NBA", .live, "3:41 - 4th", team("Boston Celtics", "BOS", "008348", score: "88", record: "21-8"), team("Los Angeles Lakers", "LAL", "552583", score: "91", record: "19-10"), hours: -2, on: "ABC"),
            game("2", "NFL", .live, "8:12 - 3rd", team("Detroit Lions", "DET", "0076b6", score: "17"), team("Green Bay Packers", "GB", "204e32", score: "20"), hours: -2, on: "FOX"),
            game("3", "NHL", .live, "11:05 - 2nd", team("Boston Bruins", "BOS", "fdb71a", score: "3"), team("Detroit Red Wings", "DET", "e30526", score: "3"), hours: -1, on: "ESPN"),
            race, game("4", "EPL", .live, "67'", team("Queanbeyan-Palerang Regional United", "QPR", "e20520", score: "2"), team("Brighton & Hove Albion", "BHA", "0606fa", score: "1"), hours: -1, on: "NBC"),
            game("5", "NBA", .pre, "", team("Miami Heat", "MIA", "98002e"), team("New York Knicks", "NY", "1d428a"), hours: 0.2, on: "ESPN"),
            game("6", "NHL", .pre, "", team("Toronto Maple Leafs", "TOR", "003e7e"), team("Colorado Avalanche", "COL", "860038"), hours: 0.3, on: "TNT"),
            game("7", "NBA", .post, "Final", team("Chicago Bulls", "CHI", "ce1141", score: "101"), team("Toronto Raptors", "TOR", "d91244", score: "99"), hours: -6),
        ], upcoming: [game("8", "NFL", .pre, "", team("Seattle Seahawks", "SEA", "002a5c"), team("San Francisco 49ers", "SF", "aa0000"), hours: 50, on: "NBC")], events: SportsSkating.events(.snow))
    }

    private struct Sports: View {
        let data: SportsPageData
        var hasTeams = false
        var matches: [SportsEsportsMatch] = []
        var race = SportsTitleRace.Shown()
        var body: some View {
            let lead = SportsPage.lead(today: data.today, upcoming: data.upcoming, events: data.events, follows: { $0.id == "1" || $0.id == "8" })
            let on = SportsToday.also(data.today, events: data.events, matches: matches, lead: lead, follows: { _ in false }, followsMatch: { _ in false }, now: data.now), coming = SportsPage.coming(data.upcoming, events: data.events, lead: lead)
            NavigationStack {
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.section) {
                        if data.hasLoaded { SportsPageSummary(data: data, next: data.upcoming.first) }
                        SportsPageTop(top: SportsPage.top(lead: lead, hasLoaded: data.hasLoaded, hasFailed: data.hasFailed), now: data.now,
                                      aside: data.hasLoaded ? lead.flatMap { SportsToday.aside($0, shows: !SportsSettings.shared.hidesScores, race: race.rows, year: race.year, today: data.today, upcoming: data.upcoming, now: data.now) } : nil)
                        if !on.isEmpty { SportsAlsoOnNow(items: on, now: data.now) }
                        SportsTodayRows(games: data.today, now: data.now)
                        if hasTeams {
                            let celtics = SportsTeam(id: "BOS", leagueKey: "NBA", group: "basketball", name: "Boston Celtics", abbr: "BOS", logo: "")
                            let card = SportsTeamCard(team: celtics, color: "008348", altColor: "", standing: "2nd in Atlantic Division", record: "21-8", games: data.today)
                            SportsTeamCards(teams: [celtics], cards: [celtics.uid: card], live: data.today.filter(\.isLive))
                        }
                        if !coming.isEmpty { SportsComingCards(items: coming) }
                        SportsTitleTable(race: race, isHidden: SportsSettings.shared.hidesScores)
                        let missed = SportsToday.missed(data.today, follows: { _ in false }, now: data.now)
                        if !missed.isEmpty { SportsMissedRows(games: missed) }
                    }
                    .padding(.vertical, 12)
                }
                .background(Color.canvasBase).toolbar(.hidden, for: .navigationBar)
            }
        }
    }

    func testTheStartScreen() async throws {
        for (size, width, height) in [("phone", 393.0, 852.0), ("pad", 1024.0, 768.0)] { _ = try await draw("opening-\(size)", PierOpening(), width, height, wait: 0.7) }
    }

    /// Somebody who follows Formula 1, esports and winter sports: nothing else is on the page.
    func testAPageOfRacesMatchesAndSnow() async throws {
        SportsSettings.shared.hidesScores = false
        let names = ["Ada North", "Ben Rivers", "Cleo Marsh", "Dan Holt", "Eva Lind", "Finn Weber", "Gus Orr", "Hana Mori", "Ivo Petrov", "Jan Vos", "Kai Berg", "Lea Costa"]
        let rows = names.enumerated().map { index, name in
            SportsStandingsRow(teamID: "", name: name, shortName: "", abbr: "", logo: "", rank: index + 1, note: "Team \(index / 2 + 1)", cells: [SportsStandingsCell(name: "racePoints", label: "", abbr: "", value: nil, display: String(312 - index * 23))])
        }
        var live = SportsGame(id: "f", league: "F1", state: .live, detail: "Lap 34", home: SportsSide(name: names[1]), away: SportsSide(name: names[0]), start: Date().addingTimeInterval(-3600))
        live.context = SportsEventContext(id: "f", name: "Winter Grand Prix", venue: "Harbour Circuit"); live.field = ([names[1], names[0]] + names.dropFirst(2)).map { SportsSide(name: $0) }; live.lap = 34
        var over = live; over.id = "o"; over.state = .post; over.lap = nil; over.league = "NASCAR"; over.start = Date().addingTimeInterval(-30 * 3600); over.context?.name = "Coast Race"
        var next = live; next.id = "n"; next.state = .pre; next.lap = nil; next.league = "NASCAR"; next.start = Date().addingTimeInterval(900); next.context?.name = "Night Race"
        let matches = [("Red Kites", 1, "Blue Owls", 1, SportsEsportsTitle.valorant), ("North", 2, "Tide Academy", 0, .cs2)].enumerated().map { index, one in
            SportsEsportsMatch(matchID: "\(index)", title: one.4, state: .live, start: Date(), eventID: "", eventName: "Winter Cup", teams: [SportsEsportsTeam(id: "a\(index)", name: one.0, score: one.1), SportsEsportsTeam(id: "b\(index)", name: one.2, score: one.3)], bestOf: index == 0 ? 3 : 5, sourceURL: "")
        }
        let race = SportsTitleRace.Shown(rows: SportsToday.titleRace(rows, order: live.field.map(\.name)), isCounting: true, year: "2026")
        var snow = SportsSkating.events(.snow); snow[0].start = SportsDates.western().dateComponents([.year, .month, .day], from: Date().addingTimeInterval(-86400)); snow[0].end = SportsDates.western().dateComponents([.year, .month, .day], from: Date().addingTimeInterval(86400))
        let data = SportsPageData(today: [live, over, next], events: snow)
        for (size, width) in [("small", 375.0), ("large", 440.0)] { _ = try await draw("sports-mine-\(size)", Sports(data: data, hasTeams: false, matches: matches, race: race), width, 2600, wait: 2.5) }
        _ = try await draw("sports-mine-snow", Sports(data: SportsPageData(events: snow), race: race), 393, 1800, wait: 2.5)
        SportsSettings.shared.hidesScores = true
        _ = try await draw("sports-mine-hidden", Sports(data: data, matches: matches, race: race), 393, 2400, wait: 2.5)
        SportsSettings.shared.hidesScores = false
        XCTAssertTrue(SportsFollowTiles.offered(["F1", "NASCAR"].compactMap { SportsLeagueCatalog.league(tag: $0) }).isEmpty)
    }

    func testTheSportsPage() async throws {
        SportsSettings.shared.hidesScores = false
        var rink = SportsPageData(events: SportsSkating.events(.ice)); rink.now = Date()
        for (size, width) in [("small", 375.0), ("large", 440.0), ("side", 852.0)] {
            _ = try await draw("sports-busy-\(size)", Sports(data: busy, hasTeams: true), width, 2700, wait: 2.5)
            _ = try await draw("sports-quiet-rink-\(size)", Sports(data: rink), width, 2300, wait: 2.5)
        }
        _ = try await draw("sports-empty", Sports(data: SportsPageData()), 393, 1100)
        _ = try await draw("sports-offline", Sports(data: SportsPageData(hasLoaded: false, hasFailed: true)), 393, 1100)
        _ = try await draw("sports-loading", Sports(data: SportsPageData(hasLoaded: false)), 393, 1100)
        var before = busy; before.today = Array(before.today[4 ... 5])
        _ = try await draw("sports-before-start", Sports(data: before, hasTeams: true), 393, 1200)
        SportsSettings.shared.hidesScores = true
        _ = try await draw("sports-hidden", Sports(data: busy, hasTeams: true), 393, 1400)
    }

    /// The real page, with the scores given here.
    func testTheRealPageShowsWhatTheBoardHas() async throws {
        SportsSettings.shared.hidesScores = false
        let made = busy
        SportsFavoritesStore.shared.adopt { $0.leagues = ["NBA", "NFL", "NHL", "EPL", "NASCAR"]; $0.personalized = true; $0.chosen = true; $0.teams = []; $0.calendarSports = ["snow"] }
        SportsBoardStore.shared.ask = { leagues, _, _ in
            let tags = Set(leagues.map(\.tag))
            return SportsBoardSlice(games: (made.today + made.upcoming).filter { tags.contains($0.league) })
        }
        await SportsBoardStore.shared.refresh(force: true)
        XCTAssertFalse(SportsBoardStore.shared.today.isEmpty)
        let picture = try await draw("sports-real-page", NavigationStack { SportsView() }.environment(AppRouter()), 393, 852, wait: 5)
        XCTAssertGreaterThan(Set(picture.cgImage?.dataProvider?.data.map { [UInt8]($0 as Data) } ?? []).count, 100, "something is drawn")
    }

    // MARK: The banner of Home (BUG 993)

    func testTheBannerNeverStretchesAPoster() {
        let poster = "https://example.invalid/poster.jpg"
        XCTAssertNil(BannerArt.wide(MetaItem(id: "mal:1", type: "series", name: "A", poster: poster, background: poster)))
        XCTAssertNil(BannerArt.wide(MetaItem(id: "kitsu:1", type: "series", name: "A", poster: poster)))
        XCTAssertNil(BannerArt.wide(MetaItem(id: "anilist:1", type: "series", name: "A", background: "https://s4.anilist.co/file/anilistcdn/media/anime/banner/1.jpg")), "a thin strip")
        XCTAssertEqual(BannerArt.wide(MetaItem(id: "tt1", type: "movie", name: "A", poster: poster, background: "https://images.metahub.space/background/medium/tt1/img"))?.absoluteString,
                       "https://images.metahub.space/background/large/tt1/img")
        XCTAssertEqual(BannerArt.wide(MetaItem(id: "tt1", type: "movie", name: "A", poster: poster, background: poster))?.absoluteString, "https://images.metahub.space/background/large/tt1/img")
        XCTAssertEqual(BannerArt.wide(MetaItem(id: "tt1", type: "movie", name: "A", background: "https://example.invalid/wide.jpg"))?.absoluteString, "https://example.invalid/wide.jpg")
    }
}
