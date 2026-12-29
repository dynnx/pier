import SwiftUI
import XCTest
@testable import Harbor

/// The welcome page, its question and the new Sports page on the Apple TV.
@MainActor final class SamePagesTests: XCTestCase {
    private var calendar: Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "UTC")!; return c }
    /// Tuesday 15 December 2026, noon UTC.
    private let now = Date(timeIntervalSince1970: 1_797_336_000)

    private func game(_ id: String, _ state: SportsGameState, hours: Double?, league: String = "NBA", mine: Bool = false, away: String = "Miami Heat") -> SportsGame {
        var game = SportsGame(id: id, league: league, state: state, detail: "", home: SportsSide(id: mine ? "mine" : "2", name: "New York Knicks", score: "10"), away: SportsSide(id: "1", name: away, score: "8"))
        game.start = hours.map { now.addingTimeInterval($0 * 3600) }
        return game
    }
    private func front(_ today: [SportsGame], _ upcoming: [SportsGame] = [], events: [SportsSkatingEvent] = [], loaded: Bool = true, failed: Bool = false, teams: Bool = true) -> SportsFront {
        SportsFront(today: today, upcoming: upcoming, events: events, hasLoaded: loaded, failed: failed, hasTeams: teams, follows: { $0.home.id == "mine" }, now: now, calendar: calendar)
    }

    // MARK: Setup

    /// Somebody who has Pier already never sees the welcome page, and a child's profile doesn't either.
    func testOnlyANewGrownUpSeesTheWelcome() {
        XCTAssertTrue(SetupGate.shows(done: false, isKid: false))
        XCTAssertFalse(SetupGate.shows(done: true, isKid: false))
        XCTAssertFalse(SetupGate.shows(done: true, isKid: true))
        XCTAssertFalse(SetupGate.shows(done: false, isKid: true))
    }

    func testTheClockPicksThePicture() {
        for hour in 0..<24 { XCTAssertEqual(WelcomeTime(hour: hour), (7..<19).contains(hour) ? .day : .night, "\(hour)") }
    }

    func testThePicturesAreInTheApp() {
        for name in ["welcome-day", "welcome-day-boat", "welcome-day-pier", "welcome-night"] { XCTAssertNotNil(Bundle.main.url(forResource: name, withExtension: "webp"), name) }
        var names = Set(SportsLeagueCatalog.leagues.map { SportsPhoto.of(group: $0.group, league: $0.tag) })
        names.formUnion(SportsLeagueCatalog.populatedGroups.map { SportsExploreTiles.photo($0.key) })
        for sport in SportsCalendarSport.allCases {
            names.insert(SportsExploreTiles.photo(sport.groupKey))
            for event in SportsSkating.events(sport) {
                if let rink = SportsPhoto.rink(event) { names.formUnion([rink.hall, rink.boards]) } else { names.insert(SportsPhoto.snow(event)) }
            }
        }
        for name in names { XCTAssertNotNil(SportsPictureShelf.url(name), name) }
    }

    /// The languages that can be learned: each has a name to show in every language of the welcome page.
    func testEveryLanguageHasWords() {
        for code in Welcome.order {
            let words = WelcomeWords.of(code)
            for text in [words.goOn, words.all, words.skip, words.question, words.just, words.learn, words.back] { XCTAssertFalse(text.isEmpty, code) }
            XCTAssertFalse(Welcome.hello(code).isEmpty, code)
        }
    }

    // MARK: Sports, never an empty page

    func testAPageWithoutScoresSaysWhatIsWrong() {
        let waiting = front([], loaded: false)
        XCTAssertEqual(waiting.top, .loading); XCTAssertFalse(waiting.showsStarters)
        let offline = front([], loaded: false, failed: true)
        XCTAssertEqual(offline.top, .offline); XCTAssertTrue(offline.showsStarters)
        let empty = front([])
        XCTAssertEqual(empty.top, .empty); XCTAssertTrue(empty.showsStarters)
    }

    func testTheSeasonStandsInWithoutScores() {
        let events = SportsSkating.events(.snow)
        XCTAssertTrue(events.contains { $0.startDate(calendar) > now })
        let front = front([], events: events, loaded: false, failed: true)
        XCTAssertEqual(front.top, .picture)
        XCTAssertFalse(front.coming.isEmpty)
        XCTAssertFalse(front.coming.contains { $0.id == front.lead?.id })
        XCTAssertEqual(front.coming.map(\.start), front.coming.map(\.start).sorted())
    }

    func testTheGameOnTopIsNotThereTwice() {
        let mine = game("mine", .live, hours: -1, mine: true), other = game("other", .live, hours: -1), later = game("later", .pre, hours: 3), over = game("over", .post, hours: -5)
        let busy = front([other, over, later, mine])
        XCTAssertEqual(busy.lead?.id, mine.uid)
        XCTAssertEqual(busy.live.map(\.id), ["other"]); XCTAssertEqual(busy.later.map(\.id), ["later"]); XCTAssertEqual(busy.finished.map(\.id), ["over"])
        XCTAssertFalse(busy.showsStarters); XCTAssertTrue(front([mine], teams: false).showsStarters)
        let quiet = front([later, over])
        XCTAssertEqual(quiet.lead?.id, later.uid); XCTAssertTrue(quiet.later.isEmpty)
        XCTAssertEqual(SportsFront.allLive([other, over, later, mine]) { $0.home.id == "mine" }.map(\.id), ["mine", "other"])
    }

    func testTheNextGamesOfYourTeams() {
        var off = game("off", .pre, hours: 5, mine: true); off.postponed = true
        let front = front([game("a", .pre, hours: 6, mine: true), game("x", .pre, hours: 2)], [game("c", .pre, hours: 60, mine: true), game("b", .pre, hours: 30, mine: true), off])
        XCTAssertEqual(front.mine.map(\.id), ["a", "b", "c"])
    }

    func testTeamsHaveTheirShortName() {
        XCTAssertEqual(SportsNick.short(SportsSide(id: "1", name: "Wolverhampton Wanderers", abbr: "WOL", score: "0"), league: "EPL"), "WOL")
        XCTAssertEqual(SportsNick.short(SportsSide(id: "1", name: "Detroit Lions", abbr: "DET", score: "0"), league: "NFL"), "Lions")
        XCTAssertEqual(SportsNick.of("Los Angeles Lakers", league: "NBA"), "Lakers")
        XCTAssertEqual(SportsNick.of("Portland Trail Blazers", league: "NBA"), "Trail Blazers")
        XCTAssertEqual(SportsNick.of("Toronto Maple Leafs", league: "NHL"), "Maple Leafs")
        XCTAssertEqual(SportsNick.of("Manchester United", league: "EPL"), "Manchester United")
        XCTAssertEqual(SportsNick.of("Alabama Crimson Tide", league: "NCAAF"), "Alabama Crimson Tide")
    }

    /// Each half has its own team's color, not both mixed: the home side of this one is green.
    func testTheBigPictureHasEachTeamsOwnColor() throws {
        let renderer = ImageRenderer(content: SportsDuelScene(game: game("a", .live, hours: -1), away: "552583", home: "008348").frame(width: 400, height: 200))
        let picture = try XCTUnwrap(renderer.uiImage?.cgImage)
        var home = [UInt8](repeating: 0, count: 4)
        let one = try XCTUnwrap(CGContext(data: &home, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        // The right half, shrunk to one pixel.
        let half = try XCTUnwrap(picture.cropping(to: CGRect(x: picture.width * 3 / 5, y: 0, width: picture.width * 2 / 5, height: picture.height)))
        one.interpolationQuality = .medium
        one.draw(half, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        XCTAssertGreaterThan(Int(home[1]), Int(home[2]) + 10, "green, not blue: \(home)")
    }

    func testHiddenScoresAreHiddenOnTheCards() {
        let settings = SportsSettings.shared, before = settings.hidesScores
        defer { settings.hidesScores = before }
        let team = SportsTeam(id: "mine", leagueKey: "NBA", group: "basketball", name: "New York Knicks", abbr: "NYK", logo: "")
        var last = game("last", .post, hours: -40, mine: true); last.home.score = "112"; last.away.score = "104"
        let card = SportsTeamCard(team: team, color: "006bb6", altColor: "f58426", standing: "2nd in Atlantic Division", record: "18-9", games: [last]), live = game("live", .live, hours: -1, mine: true)
        settings.hidesScores = false
        XCTAssertEqual(live.scoreText(live.home), "10")
        XCTAssertEqual(SportsTeamCardWords.lines(team: team, card: card, live: live, failed: false), ["Live vs Heat", "Won 112–104 vs Heat"])
        settings.hidesScores = true
        XCTAssertEqual(live.scoreText(live.home), "•")
        XCTAssertEqual(SportsTeamCardWords.lines(team: team, card: card, live: live, failed: false), ["Live vs Heat", "Last result hidden"])
        XCTAssertEqual(SportsTeamCardWords.standing(team: team, card: card), "18-9 · 2nd in Atlantic Division")
        XCTAssertEqual(SportsTeamCardWords.lines(team: team, card: nil, live: nil, failed: true), ["Games could not be loaded."])
    }

    /// The teams on offer are the leagues' own, and following one brings its league.
    func testTheTeamsOnOffer() {
        XCTAssertEqual(SportsFirstTeams.all.count, 8)
        for offer in SportsFirstTeams.all { XCTAssertNotNil(SportsLeagueCatalog.league(key: offer.team.leagueKey), offer.team.name); XCTAssertFalse(offer.team.group.isEmpty) }
        for key in SportsExploreTiles.first { XCTAssertNotNil(SportsLeagueCatalog.group(key), key) }
    }

    // MARK: Transparency

    func testTheBackgroundTakesTheTeamsColors() async throws {
        let url = try XCTUnwrap(LivingColor.url(colors: ["008348", "552583"]))
        let loaded = await LivingColor.picture(url), picture = try XCTUnwrap(loaded?.cgImage)
        let light = GroundPainter.light(of: picture, tones: HarborTheme.studio.look.tones, shape: 16 / 9)
        let dots = try XCTUnwrap(light?.cgImage?.dataProvider?.data as Data?)
        func violet(_ x: Int) -> Int { let i = (90 * 320 + x) * 4; return Int(dots[i + 2]) - Int(dots[i + 1]) }
        XCTAssertGreaterThan(violet(300), 10, "the right team is violet")
        XCTAssertLessThan(violet(12), violet(300) - 10, "the left one is not")
    }

    // MARK: Banner pictures (BUG 993)

    /// A poster over the whole width was a stretched, blurry picture. It is only soft color there now; a wide picture stays as it is.
    func testAPosterIsNeverStretchedOverTheBanner() async throws {
        func contrast(_ size: CGSize, banner: Bool) async throws -> Int {
            let format = UIGraphicsImageRendererFormat(); format.scale = 1
            let stripes = UIGraphicsImageRenderer(size: size, format: format).pngData { c in
                UIColor.black.setFill(); c.fill(CGRect(origin: .zero, size: size)); UIColor.white.setFill()
                for y in stride(from: 0, to: size.height, by: 8) { c.fill(CGRect(x: 0, y: y, width: size.width, height: 4)) }
            }
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("banner-\(UUID().uuidString).png")
            try stripes.write(to: url); defer { try? FileManager.default.removeItem(at: url) }
            let loaded = await ImageLoader.shared.load(url, maxPixel: 1920); _ = try XCTUnwrap(loaded)
            let picture = RemoteImage(url: url, maxPixel: 1920) { Color.red }
            let renderer = ImageRenderer(content: (banner ? picture.asBanner() : picture).frame(width: 960, height: 300)); renderer.scale = 1
            let image = try XCTUnwrap(renderer.cgImage)
            var bytes = [UInt8](repeating: 0, count: 960 * 300 * 4)
            let context = try XCTUnwrap(CGContext(data: &bytes, width: 960, height: 300, bitsPerComponent: 8, bytesPerRow: 960 * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
            context.draw(image, in: CGRect(x: 0, y: 0, width: 960, height: 300))
            let column = (100..<200).map { Int(bytes[($0 * 960 + 480) * 4]) }
            return column.max()! - column.min()!
        }
        let before = try await contrast(CGSize(width: 200, height: 300), banner: false)
        let poster = try await contrast(CGSize(width: 200, height: 300), banner: true)
        let wide = try await contrast(CGSize(width: 960, height: 540), banner: true)
        XCTAssertGreaterThan(before, 150); XCTAssertLessThan(poster, 60); XCTAssertGreaterThan(wide, 150)
    }
}
