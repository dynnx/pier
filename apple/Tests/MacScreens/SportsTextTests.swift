import AppKit
import SwiftUI
import Vision
import XCTest

/// BUG 844: the Sports pages at the largest text, read back from their pictures. Names follow the text size, both names of
/// one game keep one size, and nothing beside a column of its own is cut.
@MainActor
final class SportsTextTests: XCTestCase {
    /// Where the middle of each line of the last picture is.
    private var middles: [CGFloat] = []
    private var texts: [String] = []
    private var look: String { TextScale.isStudio ? "studio" : "classic" }
    private func host(_ view: some View, _ type: DynamicTypeSize, _ width: CGFloat) -> NSView {
        TextScale.now = type.isAccessibilitySize ? 2.2 : type == .xxxLarge ? 1.3 : 1
        let view = NSHostingView(rootView: view.padding(16).dynamicTypeSize(type).environment(\.colorScheme, .dark).frame(width: width).background(.black))
        view.frame = CGRect(x: 0, y: 0, width: width, height: 900)
        view.frame.size.height = view.fittingSize.height
        view.layoutSubtreeIfNeeded()
        return view
    }
    private func read(_ name: String, _ view: some View, _ type: DynamicTypeSize, _ width: CGFloat) throws -> String {
        let view = host(view, type, width)
        let picture = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(view.bounds.width * 2), pixelsHigh: Int(view.bounds.height * 2), bitsPerSample: 8, samplesPerPixel: 4,
                                                     hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
        picture.size = view.bounds.size
        view.cacheDisplay(in: view.bounds, to: picture)
        if let folder = ProcessInfo.processInfo.environment["PICTURES"] {
            try XCTUnwrap(picture.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: folder).appending(path: "row-\(name)-\(Int(width))-\(type.isAccessibilitySize ? "largest" : "usual").png"))
        }
        let request = VNRecognizeTextRequest()
        request.recognitionLanguages = ["en-US"]
        request.usesLanguageCorrection = false
        try VNImageRequestHandler(cgImage: XCTUnwrap(picture.cgImage)).perform([request])
        middles = (request.results ?? []).map { $0.boundingBox.midX * width }
        texts = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
        return texts.joined(separator: " ")
    }
    /// Every word whole and nothing ending in dots, in both looks.
    private func check(_ name: String, _ view: some View, _ words: [String], _ types: [DynamicTypeSize] = [.large, .accessibility5], looks: [Bool] = [true, false]) throws {
        for studio in looks {
            TextScale.isStudio = studio; defer { TextScale.isStudio = true }
            for type in types {
                for width in [CGFloat(320), 375] {
                    let found = try read("\(name)-\(look)", view, type, width)
                    for word in words { XCTAssertTrue(found.contains(word), "\(name), \(look), \(Int(width)), \(type), \(word): \(found)") }
                    XCTAssertFalse(found.contains("...") || found.contains("…"), "\(name), \(look), \(Int(width)), \(type), cut: \(found)")
                }
            }
        }
    }
    /// A tile stands in a sideways row.
    private func rail(@ViewBuilder _ tiles: @escaping () -> some View) -> some View { ScrollView(.horizontal) { HStack(alignment: .top, spacing: 12) { tiles() }.fixedSize(horizontal: false, vertical: true) } }

    private let long = ["Minnesota", "Timberwolves", "Oklahoma", "Thunder"], foxes = ["Harbor", "City", "Foxes", "Lake", "View", "Otters"]

    func testTheTopOfAMatch() throws {
        try check("match", SportsMatchHeader(game: .long, detail: nil), long + ["101", "98"], [.accessibility5])
        try check("match-foxes", SportsMatchHeader(game: .foxes, detail: nil), foxes)
        try check("top", SportsHeroCard(game: .long, reason: "Your team is on"), long + ["101", "NBA"], [.accessibility5])
        try check("esports", EsportsTop(match: .live), foxes + ["Champions"])
    }
    func testFights() throws {
        try check("fight", SportsBoutRow(game: .fight, weight: "Middleweight"), ["Khamzat", "Chimaev", "Alexander", "Volkanovski", "Middleweight"], [.accessibility5])
        try check("night", SportsFightNightRow(bouts: [.fight, .fight], showsLeague: true), ["Khamzat", "Chimaev", "Volkanovski", "2 fights"], [.accessibility5])
    }
    func testRows() throws {
        try check("row", SportsGameRow(game: .long), long + ["101", "98"], [.accessibility5])
        try check("row-esports", SportsEsportsRow(match: .live), foxes)
        try check("rank", SportsEsportsRankRow(row: .init(rank: 4, club: .init(title: .cs2, name: "Harbor City Foxes", region: "Europe"), points: 1840, change: 2, wins: 21, losses: 9)), ["Harbor", "City", "Foxes", "1,840"], [.accessibility5])
        try check("injury", SportsInjuryRows(rows: [.init(id: "1", name: "Giannis Antetokounmpo", position: "F", status: "Questionable", detail: "Knee", image: "")]), ["Giannis", "Antetokounmpo", "Questionable"], [.accessibility5])
        try check("board", SportsFieldBoard(game: .open), ["Schauffele", "-14"], [.accessibility5])
        try check("leaders", SportsLeadersBlock(game: .long, extras: .leaders), ["Edwards", "Gilgeous", "Points"], [.accessibility5])
    }
    /// The leagues that don't answer are named under the days, and no longer than that (BUG 924). The board is the app's own.
    func testALeagueThatDoesNotAnswerIsNamed() async throws {
        XCTAssertEqual(SportsSilentNote.pages, 3, "Sports in both looks, and Schedule")
        let board = SportsBoardStore.shared, before = board.ask, favorites = SportsFavoritesStore.shared, groups = favorites.groups
        defer { board.ask = before; favorites.choose(groups: groups) }
        favorites.choose(groups: ["football", "basketball", "baseball", "hockey", "soccer"])
        var silent: Set<String> = []
        board.ask = { leagues, _, _ in SportsBoardSlice(failedLeagues: leagues.map(\.key).filter(silent.contains)) }
        await board.refresh(force: true)
        XCTAssertEqual(host(SportsSilentNote(), .large, 320).frame.height, 32, "nothing to say, no room taken")
        silent = Set(favorites.leagues.prefix(5).map(\.key))
        await board.refresh(force: true)
        let text = try XCTUnwrap(SportsSilence.text(board.failedLeagues))
        XCTAssertTrue(text.hasSuffix("and 2 more"), text)
        try check("silent", SportsSilentNote(), text.replacing(",", with: "").components(separatedBy: " "))
        silent = []
        await board.refresh(force: true)
        XCTAssertEqual(try read("answers", SportsSilentNote(), .large, 320), "")
    }
    func testTables() throws {
        try check("table", SportsTableView(table: .east), ["Timberwolves", "Trail", "Blazers", "Western"], [.accessibility5])
        try check("numbers", SportsNumbersTable(labels: ["MIN", "PTS"], rows: [.init(id: "1", name: "Anthony Edwards", values: ["38", "41"])]), ["Anthony", "Edwards", "38", "41"], [.accessibility5])
    }
    func testTiles() throws {
        let team = SportsTeam(id: "1", leagueKey: "NBA", group: "basketball", name: "Minnesota Timberwolves", abbr: "MIN", logo: "")
        let card = SportsTeamCard(team: team, color: "", altColor: "", standing: "3rd in the West", record: "42-18", games: [.foxes])
        try check("tile", rail { SportsTeamTile(team: team, card: card, live: nil) }, ["Minnesota", "Timberwolves", "3rd in the", "West"], [.accessibility5])
        let club = SportsEsportsClub(title: .cs2, name: "Harbor City Foxes")
        try check("tile-esports", rail { SportsEsportsTeamTile(club: club) }, ["Harbor", "City", "Foxes", "scheduled"], [.accessibility5])
        try check("event", rail { SportsBigEventCard(event: .init(game: .long, reason: "Western Conference final", score: 1)) }, long + ["Western", "Conference"], [.accessibility5])
        try check("card", rail { SportsMatchCard(game: .long) }, long + ["101", "98"], [.accessibility5], looks: [true])
    }

    // BUG 857
    func testRankOfThreeDigits() throws {
        try check("rank-100", SportsEsportsRankRow(row: .init(rank: 100, club: .init(title: .cs2, name: "Foxes", region: "Europe"), points: 1840, change: 2)), ["100"])
    }
    func testRaceHeadings() throws {
        try check("race", SportsTableView(table: .race), ["GRID", "LAPS", "PTS", "Verstappen"])
        for studio in [true, false] {
            TextScale.isStudio = studio; defer { TextScale.isStudio = true }
            for type in [DynamicTypeSize.large, .accessibility5] { XCTAssertFalse(try read("race-\(look)", SportsTableView(table: .race), type, 320).contains("GRIDLAPS"), "\(look), \(type)") }
        }
    }
    func testTeamRecords() throws {
        try check("records", SportsRecords(records: [.init(label: "Overall", value: "42-18"), .init(label: "Home", value: "25-7"), .init(label: "Away", value: "17-11")]), ["42-18", "25-7", "17-11", "Overall", "Home", "Away"])
    }
    func testLongWordsInSentences() throws {
        let types = [DynamicTypeSize.large, .accessibility1, .accessibility5]
        var hockey = SportsGame.foxes; hockey.state = .live
        var detail = SportsMatchDetail(game: hockey)
        let play = SportsPlay(id: "1", kind: .goal, time: "P2 12:31", period: 2, title: "Goal", text: "Goaltender interference penalty on Andrei Vasilevskiy", homeScore: 3, awayScore: 2, isScoring: true)
        detail.extras.plays = [play]
        try check("plays", SportsPlaysSection(game: hockey, detail: detail), ["interference", "Vasilevskiy"], types)
        try check("swing", SportsSwingList(game: hockey, swings: [.init(index: 1, change: 0.21, play: play)], marker: .constant(1)), ["interference", "Vasilevskiy"], types)
        let cup = SportsSkatingEvent(discipline: .figure, series: "Championships", name: "European Championships", city: "Heerenveen", country: "NL", start: .init(year: 2027, month: 1, day: 12), end: .init(year: 2027, month: 1, day: 16), major: true, detail: "Relay")
        try check("skating", SportsSkatingRow(event: cup), ["Championships", "Heerenveen", "Relay"], [.accessibility1, .accessibility5])
        try check("skating-now", SportsSkatingRow(event: cup, isLive: true), ["Championships", "Heerenveen", "Relay"], [.accessibility1, .accessibility5])
        try check("fight-page", SportsFightTitle(text: "Khamzat Chimaev vs Alexander Volkanovski"), ["Khamzat", "Alexander", "Volkanovski"], types)
    }
    /// BUG 858: the classic card at the usual size has a third line for the name, and "Championships" whole.
    func testSkatingNamesAtTheUsualSize() throws {
        TextScale.isStudio = false; defer { TextScale.isStudio = true }
        for name in ["European Championships", "World Junior Synchronized Championships"] {
            let event = SportsSkatingEvent(discipline: .figure, series: "Championships", name: name, city: "Oslo", country: "NO", start: .init(year: 2027, month: 1, day: 12), end: .init(year: 2027, month: 1, day: 16), major: true)
            for width in [CGFloat(320), 375] {
                let found = try read("skating-\(name.split(separator: " ")[0])", SportsSkatingRow(event: event), .large, width)
                for word in name.split(separator: " ") { XCTAssertTrue(found.contains(word), "\(Int(width)), \(word): \(found)") }
            }
        }
    }

    /// BUG 857: the NHL's own play by play, below the page's plays.
    func testHockeyPlayByPlay() throws {
        var game = SportsGame.foxes; game.state = .live; game.home.abbr = "HOM"; game.away.abbr = "AWY"
        let feed = SportsLeagueFeedDetail(hockey: [.init(id: 1, period: 3, periodLabel: "3rd", clock: "18:40", kind: .goal, text: "Goal, Kirill Marchenko (wrist), assisted by Andrei Vasilevskiy", teamID: 1),
                                                   .init(id: 2, period: 3, periodLabel: "3rd", clock: "18:41", kind: .penalty, text: "Penalty, Andrei Vasilevskiy: interference goalkeeper, 2 min", teamID: 2)], homeTeamID: 1, awayTeamID: 2)
        try check("hockey", SportsHockeyBlock(game: game, events: feed.hockey, feed: feed).padding(.horizontal, 20), ["Marchenko", "Vasilevskiy", "interference", "goalkeeper"], [.large, .accessibility1, .accessibility5])
    }
    /// "On now" stays on one line and leaves the name whole, at the usual size too.
    func testSkatingOnNow() throws {
        for name in ["European Championships", "Men's World Cup"] {
            let event = SportsSkatingEvent(discipline: .figure, series: "", name: name, city: "Oslo", country: "NO", start: .init(year: 2027, month: 1, day: 12), end: .init(year: 2027, month: 1, day: 16), major: true)
            for studio in [true, false] {
                TextScale.isStudio = studio; defer { TextScale.isStudio = true }
                for width in [CGFloat(320), 375] {
                    let found = try read("now-\(name.count)-\(look)", SportsSkatingRow(event: event, isLive: true), .large, width)
                    for word in name.split(separator: " ").map(String.init) + [studio ? "On now" : "ON NOW"] { XCTAssertTrue(found.contains(word), "\(look), \(Int(width)), \(word): \(found)") }
                }
            }
        }
    }

    /// BUG 859: the dates of a skating event are never cut behind a long city.
    func testSkatingDates() throws {
        for city in ["Heerenveen", "Garmisch-Partenkirchen"] {
            let event = SportsSkatingEvent(discipline: .figure, series: "", name: "World Cup", city: city, country: "NL", start: .init(year: 2027, month: 1, day: 12), end: .init(year: 2027, month: 1, day: 16))
            try check("dates-\(city.prefix(4))", SportsSkatingRow(event: event), ["Jan 12", String(city.split(separator: "-").last!)])
            for studio in [true, false] {
                TextScale.isStudio = studio; defer { TextScale.isStudio = true }
                _ = try read("dates-line-\(look)", SportsSkatingRow(event: event), .large, 320)
                XCTAssertTrue(texts.contains { $0.contains("Jan 12") && $0.contains("16") }, "\(look): \(texts)")
            }
        }
    }
    /// BUG 878: the winners of a finished event are never cut.
    func testSkatingWinners() throws {
        let event = SportsSkatingEvent(discipline: .figure, series: "", name: "World Cup", city: "Oslo", country: "NO", start: .init(year: 2025, month: 1, day: 12), end: .init(year: 2025, month: 1, day: 16))
        let row = SportsSkatingRow(event: event, isOver: true, winners: [.init(category: "Ice dance", places: [.init(name: "Madison Chock / Evan Bates", nation: "USA")]), .init(category: "Men", places: [.init(name: "Ilia Malinin", nation: "USA")])])
        try check("winners", row, ["Madison", "Chock", "Evan", "Bates", "Malinin"])
        for (studio, width) in [(true, CGFloat(402)), (false, 402), (true, 874), (false, 874)] { TextScale.isStudio = studio; _ = try read("winners-\(look)", row, .large, width) }
        TextScale.isStudio = true
    }
    /// BUG 865: the date of a fight night stands in the middle, on both of its lines.
    func testFightDateIsCentred() throws {
        var fight = SportsGame.fight; fight.start = Date(timeIntervalSince1970: 1_798_927_200)
        for studio in [true, false] {
            TextScale.isStudio = studio; defer { TextScale.isStudio = true }
            _ = try read("fight-date-\(look)", FightDate(first: fight), .accessibility5, 320)
            XCTAssertGreaterThan(middles.count, 1)
            for middle in middles { XCTAssertEqual(middle, 160, accuracy: 4, look) }
        }
    }

    /// The names grow with the text, and both sides alike.
    func testNamesGrowTogether() throws {
        let views: [(String, AnyView)] = [("match", AnyView(SportsMatchHeader(game: .foxes, detail: nil))), ("fight", AnyView(SportsBoutRow(game: .foxes, weight: ""))), ("row", AnyView(SportsGameRow(game: .foxes))),
                                          ("top", AnyView(SportsHeroCard(game: .foxes))), ("esports", AnyView(EsportsTop(match: .live)))]
        for studio in [true, false] {
            TextScale.isStudio = studio; defer { TextScale.isStudio = true }
            for (name, view) in views {
                func sizes(_ type: DynamicTypeSize) throws -> [CGFloat] { Drawn.sizes = [:]; _ = try read("size-\(name)-\(look)", view, type, 375); return ["Harbor City Foxes", "Lake View Otters"].compactMap { Drawn.sizes[$0] } }
                let usual = try sizes(.large), large = try sizes(.accessibility5)
                XCTAssertEqual(large.count, 2, name)
                XCTAssertEqual(Set(large).count, 1, "\(name), \(look): \(large)")
                XCTAssertGreaterThan(large.first ?? 0, (usual.first ?? 0) * 1.15, "\(name), \(look)")
            }
        }
    }
    /// Tiles of one row are equally tall, whatever their names.
    func testTilesAreEquallyTall() {
        let clubs = ["Up", "Harbor City Foxes of the North"].map { SportsEsportsClub(title: .cs2, name: $0) }
        for studio in [true, false] {
            TextScale.isStudio = studio; defer { TextScale.isStudio = true }
            let heights = clubs.map { host(SportsEsportsTeamTile(club: $0), .accessibility5, 320).frame.height }, both = host(rail { ForEach(clubs) { SportsEsportsTeamTile(club: $0) } }, .accessibility5, 320).frame.height
            XCTAssertEqual(both, heights.max()!, accuracy: 1.5, "\(look): \(heights)")
        }
    }
}

// MARK: Games

extension SportsGame {
    static func make(_ league: String, _ state: SportsGameState, _ a: String, _ b: String, _ scores: (String, String) = ("", ""), _ detail: String = "") -> SportsGame {
        SportsGame(id: a, league: league, state: state, detail: detail, home: .init(id: "a", name: a, score: scores.0, record: state == .pre ? "42-18" : nil), away: .init(id: "b", name: b, score: scores.1, record: state == .pre ? "30-30" : nil),
                   start: Date().addingTimeInterval(state == .pre ? 86400 : -3600))
    }
    static let nba = SportsLeagueCatalog.league(key: "NBA")!.tag, ufc = SportsLeagueCatalog.league(key: "UFC")?.tag ?? "", pga = SportsLeagueCatalog.league(key: "PGA")?.tag ?? ""
    static let long = make(nba, .live, "Minnesota Timberwolves", "Oklahoma City Thunder", ("101", "98"), "Q4 2:31")
    static let foxes = make(nba, .pre, "Harbor City Foxes", "Lake View Otters")
    static let fight = make(ufc, .pre, "Khamzat Chimaev", "Alexander Volkanovski")
    static let open: SportsGame = { var g = make(pga, .live, "", ""); g.field = [.init(id: "1", name: "Xander Schauffele", score: "-14")]; return g }()
}
extension SportsEsportsMatch {
    static let live = SportsEsportsMatch(matchID: "1", title: .cs2, state: .live, start: Date(), eventID: "", eventName: "Champions Tour", teams: [.init(id: "", name: "Harbor City Foxes", score: 1), .init(id: "", name: "Lake View Otters", score: 0)], bestOf: 3, sourceURL: "")
}
extension SportsMatchExtras {
    static let leaders: SportsMatchExtras = { var x = SportsMatchExtras()
        x.homeLeaders = [.init(category: "Points", value: "41", name: "Anthony Edwards", detail: "", athleteID: "1", image: "")]
        x.awayLeaders = [.init(category: "Points", value: "38", name: "Shai Gilgeous-Alexander", detail: "", athleteID: "2", image: "")]; return x }()
}
extension SportsStandingsTable {
    static let east: SportsStandingsTable = {
        let names = ["gamesPlayed": "GP", "wins": "W", "losses": "L", "pointDifferential": "DIFF", "winPercent": "PCT", "streak": "STRK"]
        func row(_ n: Int, _ name: String) -> SportsStandingsRow { .init(teamID: "\(n)", name: name, shortName: name, abbr: "", logo: "", rank: n, note: "", cells: names.keys.map { .init(name: $0, label: $0, abbr: "", display: ["winPercent": ".700", "pointDifferential": "+320"][$0] ?? "42") }) }
        return .init(leagueTag: SportsGame.nba, leagueName: "NBA", sport: "basketball", season: "", columns: names.map { .init(name: $0, label: $0, abbr: $1) },
                     groups: [.init(id: "w", name: "Western Conference", rows: [row(1, "Timberwolves"), row(12, "Trail Blazers")])])
    }()
}

extension SportsStandingsTable {
    static let race: SportsStandingsTable = {
        let names = [("grid", "GRID", "12"), ("laps", "LAPS", "58"), ("racePoints", "PTS", "25")]
        return .init(leagueTag: "", leagueName: "", sport: "racing", season: "", columns: names.map { .init(name: $0.0, label: $0.0, abbr: $0.1) },
                     groups: [.init(id: "r", name: "Result", rows: [.init(teamID: "", name: "Max Verstappen", shortName: "Max Verstappen", abbr: "", logo: "", rank: 1, note: "", cells: names.map { .init(name: $0.0, label: $0.0, abbr: "", display: $0.2) })])])
    }()
}

// MARK: What the files ask of the rest of Pier

extension SportsPlay { var isKey: Bool { true }; var symbol: String { "circle.fill" } }
extension SportsSkatingDiscipline { var color: Color { .cyan } }

final class SportsReminders {
    @MainActor static let shared = SportsReminders()
    func isSet(_ event: SportsSkatingEvent) -> Bool { false }
    func toggle(_ event: SportsSkatingEvent) async {}
}
struct Chip: View { let title: String, isSelected: Bool, action: () -> Void; var body: some View { Text(title) } }
struct HarborSegments<Value>: View {
    init(_ title: String, selection: Binding<Value>, options: [(Value, String)]) {}
    var body: some View { EmptyView() }
}

typealias UIFont = NSFont
enum HTTP {
    enum Failure: Error { case decoding(String), offline }
    static func data(_ url: String, headers: [String: String] = [:], ttl: TimeInterval = 0, timeout: TimeInterval = 0) async throws -> Data { throw Failure.offline }
}
struct DiskCache { static let data = DiskCache()
    func load<T: Decodable>(_ type: T.Type, _ file: String, maxAge: TimeInterval = 0) -> T? { nil }
    func save<T: Encodable>(_ file: String, _ value: T) {}
}
final class SportsSettings {
    @MainActor static let shared = SportsSettings()
    var hidesScores = false, revealed: Set<String> = [], esportsTitles: [String] = [], oddsVisible = false, marketOddsVisible = false, showsScoreStrip = false
    func shows(_ game: SportsGame) -> Bool { true }
}
extension String { var nilIfEmpty: String? { isEmpty ? nil : self } }
enum SportsReminderStarts { static func joined(_ lists: [[SportsGame]]) -> [SportsGame] { lists.flatMap { $0 } } }
enum Storage {
    static func restoreSynced<T>(_ type: T.Type, from file: String, empty: T) -> T { empty }
    static func restore<T>(_ type: T.Type, from file: String) -> T? { nil }
    static func isClosed(_ file: String) -> Bool { false }
    static func save<T>(_ value: T, to file: String) {}
}
enum SportsWidgetSync { static func push() {} }
enum HTTPError: Error { case badURL, status(Int), empty, addonError }
enum SportsKick { static func isChannel(_ s: String) -> Bool { true } }

enum Drawn { nonisolated(unsafe) static var sizes: [String: CGFloat] = [:] }
enum TextScale { nonisolated(unsafe) static var now: CGFloat = 1; nonisolated(unsafe) static var isStudio = true }
struct UIFontMetrics {
    static let `default` = UIFontMetrics()
    init() {}
    init(forTextStyle: NSFont.TextStyle) {}
    func scaledValue(for size: CGFloat) -> CGFloat { size * (TextScale.now > 1.4 ? 3.1 : TextScale.now) }
}
extension Color {
    static let success = Color.green, edgeSoft = Color.gray, ink = Color.white, inkMuted = Color(white: 0.75), inkSubtle = Color(white: 0.65), canvas = Color.black, surface = Color(white: 0.1), elevated = Color(white: 0.2)
    static let hairline = Color.gray, raised = Color(white: 0.3), danger = Color.red, accent = Color.orange, accentSoft = Color.brown, onAccent = Color.black, harborGold = Color.yellow
}
extension Font {
    static func studio(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size * TextScale.now, weight: weight) }
    static func displayExactly(_ size: CGFloat, weight: Font.Weight = .medium) -> Font { .system(size: size, weight: weight) }
    static func displayPoints(_ size: CGFloat) -> CGFloat { size * min(TextScale.now, 1.5) }
    static func display(_ size: CGFloat, weight: Font.Weight = .medium) -> Font { .system(size: displayPoints(size), weight: weight) }
}
extension Animation { static let studioBase = Animation.default; static func harbor(_ time: Double = 0.3) -> Animation { .easeOut(duration: time) } }
enum Studio {
    static var on: Bool { TextScale.isStudio }
    static let titleSize: CGFloat = 26, sectionSize: CGFloat = 19, bodySize: CGFloat = 15, labelSize: CGFloat = 14, metaSize: CGFloat = 13, microSize: CGFloat = 11.5, headerGap: CGFloat = 12, cardGap: CGFloat = 12
    static let wash = Color(white: 0.15)
    static func points(_ size: CGFloat) -> CGFloat { size * TextScale.now }
}
enum Spacing { static let page: CGFloat = 0, rail: CGFloat = 12 }
enum Radius { static let sm: CGFloat = 8, md: CGFloat = 10, art: CGFloat = 10, lg: CGFloat = 14, xl: CGFloat = 18 }
enum Haptics { static func success() {}; static func select() {} }
extension View { func studioGroup() -> some View { background(Color.surface, in: RoundedRectangle(cornerRadius: 12)) } }
struct StudioDimStyle: ButtonStyle { func makeBody(configuration: Configuration) -> some View { configuration.label } }
extension ButtonStyle where Self == StudioDimStyle { static var pressScale: StudioDimStyle { .init() } }
struct RemoteImage<Placeholder: View>: View {
    let url: URL?; var contentMode = ContentMode.fill, maxPoints: CGFloat = 0, fallback: URL? = nil; @ViewBuilder let placeholder: () -> Placeholder
    var body: some View { placeholder() }
}
struct StudioArtPill: View { let text, symbol: String; var body: some View { Text(text) } }
extension View { func studioRise(_ index: Int) -> some View { self } }
final class SportsWatchFinder {
    static let shared = SportsWatchFinder()
    func hasChannels() async -> Bool? { nil }
    func channelMatches(for game: SportsGame, limit: Int) async -> [SportsChannelMatch] { [] }
    func sportsChannels(limit: Int) async -> [SportsChannelCandidate] { [] }
}
extension View {
    func studioBarTitle(_ title: String) -> some View { self }
    func harborCard(fill: Color) -> some View { background(fill, in: RoundedRectangle(cornerRadius: 12)) }
}
struct StudioSeeAll: View { var body: some View { Text("See all") } }
struct StudioSectionTitle<Trailing: View>: View { let title: String; var caption: String?; @ViewBuilder let trailing: () -> Trailing; var body: some View { Text(title) } }
struct SportsScoreBreakdown: View { let game: SportsGame; var body: some View { EmptyView() } }
struct SportsEsportsArt: View { let title: SportsEsportsTitle; var body: some View { Color.clear } }
extension SportsEsportsTitle {
    var accent: Color { SportsRGB(hex: accentHex)?.color ?? .white }
    @MainActor var label: Color { Studio.on ? .inkSubtle : accent }
}
