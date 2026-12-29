import AppKit
import SwiftUI
import Vision
import XCTest

/// Rows of the Studio look on small phones, read back from their pictures: no word is cut.
@MainActor
final class SmallRowsTests: XCTestCase {
    private func read(_ name: String, _ view: some View, _ type: DynamicTypeSize, _ width: CGFloat) throws -> String { try lines(name, view, type, width).joined(separator: " ") }
    private func lines(_ name: String, _ view: some View, _ type: DynamicTypeSize, _ width: CGFloat) throws -> [String] { try found(name, view, type, width).map(\.text) }
    private func found(_ name: String, _ view: some View, _ type: DynamicTypeSize, _ width: CGFloat) throws -> [(text: String, left: CGFloat)] {
        TextScale.now = type.isAccessibilitySize ? 2.2 : type == .xxxLarge ? 1.3 : 1
        let view = NSHostingView(rootView: view.padding(.horizontal, 16).padding(.vertical, 12).dynamicTypeSize(type).environment(\.colorScheme, .dark).frame(width: width).background(.black))
        view.frame = CGRect(x: 0, y: 0, width: width, height: 900)
        view.frame.size.height = view.fittingSize.height
        view.layoutSubtreeIfNeeded()
        // Two dots for a point, as on the phone: small letters are read right.
        let picture = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(view.bounds.width * 2), pixelsHigh: Int(view.bounds.height * 2), bitsPerSample: 8, samplesPerPixel: 4,
                                                     hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
        picture.size = view.bounds.size
        view.cacheDisplay(in: view.bounds, to: picture)
        if let folder = ProcessInfo.processInfo.environment["PICTURES"] {
            try XCTUnwrap(picture.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: folder).appending(path: "row-\(name)-\(Int(width))-\(type.isAccessibilitySize ? "largest" : type == .xxxLarge ? "large" : "usual").png"))
        }
        let request = VNRecognizeTextRequest()
        request.recognitionLanguages = ["en-US"]
        request.usesLanguageCorrection = false
        try VNImageRequestHandler(cgImage: XCTUnwrap(picture.cgImage)).perform([request])
        return (request.results ?? []).compactMap { line in line.topCandidates(1).first.map { ($0.string, line.boundingBox.minX * width) } }
    }
    private func check(_ name: String, _ view: some View, _ words: [String], _ types: [DynamicTypeSize] = [.large, .accessibility5]) throws {
        for type in types {
            for width in [CGFloat(320), 360, 375, 402] {
                let found = try read(name, view, type, width)
                for word in words { XCTAssertTrue(found.contains(word), "\(name), \(Int(width)), \(type), \(word): \(found)") }
            }
        }
    }

    /// BUG 830: Paste squeezed Save and Cancel until they were empty.
    func testTheRelayButtons() throws { try check("relay", Relay(), ["Save", "Paste", "Cancel"]) }
    func testTheOtherPairs() throws {
        try check("invitation", Invitation(), ["Join", "Not now"])
        try check("free", FreeChannels(), ["Choose", "Not now"])
        try check("channel", ChannelButtons(), ["Watch", "Favorited"])
    }

    /// BUG 831: "101...", "Q..." and "Tomorro/w".
    func testTheTopOfAMatch() throws {
        try check("live", Match(game: .live), ["101", "98", "Q4 2:31"])
        try check("coming", Match(game: .coming), ["10:30", "PM", "Tomorrow"])
    }

    /// BUG 832: cut beside Remove at the usual text.
    func testALongSourceName() throws {
        try check("source", AddedSource(source: ("Award winners and hidden gems of the last twenty years", 0)), ["Award", "hidden", "twenty", "years", "Remove"])
    }

    /// BUG 835: "downloade/d" and "GB free on this de..." at the largest text.
    func testTheDownloadsPage() throws {
        let words = ["Thunderbirds", "downloaded", "Paused", "Remaining"]
        let row = StudioTransferRow(item: DownloadItem(state: .paused, media: .init(name: "Thunderbirds Remaining downloaded"))) {} menu: { EmptyView() }
        try check("download", row, words, [.accessibility5])
        try check("download-failed", StudioTransferRow(item: DownloadItem(state: .failed, media: .init(name: "Metropolis"))) {} menu: { EmptyView() }, ["Metropolis", "downloaded", "another", "source"])
        try check("downloads-top", StudioPageHeader(title: "Downloads", count: 12, caption: "Using 12.4 GB · 31.68 GB free on this device") { StudioIcon(symbol: "ellipsis") }, ["Downloads", "Using", "31.68", "GB free", "device"])
    }
    /// The rows of the other pages, made of the same part.
    func testAStudioRow() throws {
        try check("manga", StudioRow(title: "Manga chapters", detail: "12 still to save · 482.6 MB") { StudioIcon(symbol: "book") }, ["Manga", "chapters", "still", "save", "482.6"])
        try check("offline", StudioRow(title: "Extraordinary Adventures of Adèle", detail: "All movies of this collection") { StudioIcon(symbol: "book") } trailing: { StudioIcon(symbol: "chevron") }, ["Extraordinary", "Adventures", "collection"], [.accessibility5])
    }

    /// BUG 836: the heading over the best source and the line under "Esports" were cut at the largest text.
    func testTheHeadingsOfSources() throws {
        try check("best", SourceHeading(title: "Best match", detail: "Comet on ElfHosted"), ["Best match", "Comet", "ElfHosted"])
        try check("esports", StudioPageHeader(title: "Esports", caption: "Schedules, rankings, teams and official streams."), ["Schedules", "rankings", "official", "streams"])
    }
    /// BUG 836: "· Multi, English" on a second line.
    func testNoLineBeginsWithTheDot() throws {
        for type in [DynamicTypeSize.large, .accessibility5] {
            for width in stride(from: CGFloat(type == .large ? 150 : 200), through: 400, by: 25) {
                let found = try lines("dot", WholeWords("13 GB · Multi, English · 24 seeders · Paused", studio: 13), type, width)
                XCTAssertFalse(found.isEmpty)
                for line in found { XCTAssertFalse("·•.-*".contains(line.first ?? "?"), "\(Int(width)), \(type): \(found)") }
            }
        }
    }

    /// BUG 837: under each other the buttons stood in the middle of a card whose words begin on the left.
    func testStackedButtonsBeginOnTheLeft() throws {
        func check(_ name: String, _ view: some View, _ words: [String]) throws {
            let found = try found(name, view, .accessibility5, 320)
            let lefts = try words.map { word in try XCTUnwrap(found.first { $0.text == word } ?? found.first { $0.text.contains(word) }, "\(word): \(found)").left }
            XCTAssertLessThan(lefts.max()! - lefts.min()!, 12, "\(name): \(lefts)")
        }
        try check("offer", SportsSkatingOffer(), ["Add it", "No thanks"])
        try check("room", RoomButtons(), ["Try again", "Leave"])
        try check("invitation-classic", ClassicInvitation(), ["Join", "Not now"])
    }

    /// BUG 838: "Trail Blaz..." and "Portland Tr..." at the usual text.
    func testLongTeamNames() throws {
        let names = ["Memphis", "Grizzlies", "Portland", "Trail", "Blazers"]
        try check("match-live", Match(game: .live), names + ["101", "98"])
        try check("match-coming", Match(game: .coming), names)
        try check("game-live", GameRow(game: .live), names + ["101", "98", "Q4 2:31"])
        try check("game-coming", GameRow(game: .coming), names + ["42-18"])
        try check("game-classic", ClassicGameRow(game: .live), names + ["101", "98"])
        try check("game-classic-coming", ClassicGameRow(game: .coming), names + ["42-18"])
        try check("game-classic-long", ClassicGameRow(game: .long), ["Minnesota", "Timberwolves", "Oklahoma", "Thunder", "101", "98"])
        try check("game-long", GameRow(game: .long), ["Minnesota", "Timberwolves", "Oklahoma", "Thunder"])
        try check("match-long", Match(game: .long), ["Minnesota", "Timberwolves", "Oklahoma", "Thunder"])
        try check("top", TopGame(game: .long), ["Minnesota", "Timberwolves", "Oklahoma", "Thunder"])
        try check("top-live", TopGame(game: .live), names)
        try check("fight", SportsBoutRow(game: .fight, weight: "Middleweight"), ["Khamzat", "Chimaev", "Volkanovski"], [.large])
    }

    /// BUG 845: in the list of games "Tomorro/w" beside "Harbo..." and "Lake...".
    func testTheDayBesideTheTeams() throws {
        try check("game-day", GameRow(game: .foxes), ["Harbor", "City", "Foxes", "Lake", "View", "Otters", "Tomorrow", "1:00 PM"], [.large, .xxxLarge, .accessibility1, .accessibility5])
    }

    /// BUG 838: two names of one game looked unlike, the one with the longer word smaller.
    func testBothNamesOfAGameAreEquallyLarge() throws {
        let views: [(String, AnyView)] = [("match", AnyView(Match(game: .long))), ("row", AnyView(GameRow(game: .long))), ("row-live", AnyView(GameRow(game: .live))), ("row-classic", AnyView(ClassicGameRow(game: .long))), ("row-classic-live", AnyView(ClassicGameRow(game: .live))), ("top", AnyView(TopGame(game: .long))), ("fight", AnyView(SportsBoutRow(game: .fight, weight: "Middleweight")))]
        for (name, view) in views {
            for type in [DynamicTypeSize.large, .accessibility5] {
                for width in stride(from: CGFloat(300), through: 440, by: 10) {
                    Drawn.sizes = [:]
                    _ = try lines("pair-\(name)", view, type, width)
                    XCTAssertEqual(Drawn.sizes.count, 2, name)
                    XCTAssertGreaterThan(Drawn.sizes.values.min() ?? 0, 10, "\(name), \(Int(width)), \(type): too small, \(Drawn.sizes)")
                    XCTAssertEqual(Set(Drawn.sizes.values).count, 1, "\(name), \(Int(width)), \(type): \(Drawn.sizes)")
                }
            }
        }
    }

    /// BUG 840: in the classic look the words under a manga stayed as small as ever beside the grown ones of a film.
    func testTheWordsUnderAMangaGrow() throws {
        func height(_ type: DynamicTypeSize, _ width: CGFloat?) -> CGFloat {
            TextScale.now = type.isAccessibilitySize ? 2.2 : 1
            return NSHostingController(rootView: MangaCard(manga: .init(title: "Extraordinary"), width: width, caption: "2 chapters").dynamicTypeSize(type)).sizeThatFits(in: CGSize(width: 130, height: 5000)).height
        }
        XCTAssertGreaterThan(height(.accessibility5, nil), height(.large, nil) + 8)
        // Cards of a row are equally tall, whatever their names.
        let tall = [("Up", "1 chapter"), ("The Extraordinary Adventures of a Boy", "12 chapters")].map { name, caption in
            NSHostingController(rootView: MangaCard(manga: .init(title: name), width: 118, caption: caption).dynamicTypeSize(.accessibility5)).sizeThatFits(in: CGSize(width: 118, height: 5000)).height
        }
        XCTAssertEqual(tall[0], tall[1], accuracy: 0.5)
        try check("mangas", HStack(alignment: .top) { MangaCard(manga: .init(title: "Extraordinary Friends"), caption: "2 chapters"); MangaCard(manga: .init(title: "Moonlight"), caption: "1 chapter") }, ["Extraordinary", "Friends", "chapters", "Moonlight"], [.accessibility5])
    }

    /// BUG 841: a long heading beside "See all" ended in dots at the largest text.
    func testALongHeadingBesideSeeAll() throws {
        let title = "Recommended Documentaries and Extraordinary Adventures", words = ["Recommended", "Documentaries", "Extraordinary", "Adventures"]
        for look in [true, false] {
            TextScale.isStudio = look
            defer { TextScale.isStudio = true }
            let name = look ? "studio" : "classic"
            try check("heading-\(name)", SectionHeader(title: title, subtitle: "Because you watched Metropolis yesterday", destination: 1), words + ["Because", "Metropolis", "yesterday", "See all"], [.accessibility5])
            try check("heading-short-\(name)", SectionHeader(title: "Popular", destination: 1), ["Popular", "See all"])
            try check("heading-alone-\(name)", SectionHeader(title: title), words, [.accessibility5])
            try check("comics-\(name)", ComicHeading(server: .init(name: "Extraordinary Comics Library")), ["Extraordinary", "Comics", "Library", "See all"], [.accessibility5])
        }
        TextScale.isStudio = false; defer { TextScale.isStudio = true }
        try check("rankings", RankHeading(), ["Counter-", "Strike", "rankings", "See all"], [.accessibility5])
    }

    /// BUG 853: beside a long heading the caption was one letter at the usual text.
    func testTheCaptionOfALongHeading() throws {
        try check("caption-long", SectionHeader(title: "Extraordinary Adventures", subtitle: "Because you watched it", destination: 1), ["Extraordinary Advent", "Because you watched it", "See all"], [.large])
        try check("caption-too-long", SectionHeader(title: "Recommended Documentaries and Extraordinary Adventures", subtitle: "Because you watched it", destination: 1), ["Recommended", "Because you watched it", "See all"], [.large])
        try check("caption-short", SectionHeader(title: "Popular", subtitle: "This week", destination: 1), ["Popular", "This week", "See all"], [.large])
    }

    /// BUG 846: "VALOR/ANT", "Counte/r-Strik...", "Spo..." and "Harbor City Fo..." at the largest text.
    func testTheSportsSetup() throws {
        for look in [true, false] {
            TextScale.isStudio = look; defer { TextScale.isStudio = true }
            try check("setup-\(look ? "studio" : "classic")", SetupTiles(names: ["VALORANT", "Counter-Strike", "Basketball", "Figure skating", "Motorsports", "Soccer"]), ["VALORANT", "Counter-", "Strike", "Basketball", "Figure", "skating", "Motorsports", "Soccer"])
        }
    }
    func testTheNamesOnTop() throws {
        try check("bar", BarTitle(title: "Sports").frame(width: 84), ["Sports"])
        for esports in [true, false] {
            try check("team-\(esports)", TeamHeading(team: ("Harbor City Foxes", 1), isEsports: esports), ["Harbor", "City", "Foxes"])
            try check("team-long-\(esports)", TeamHeading(team: ("Minnesota Timberwolves", 1), isEsports: esports), ["Minnesota", "Timberwolves"])
        }
    }
}

// MARK: What the files ask of the rest of Pier

typealias UIFont = NSFont
enum Drawn { nonisolated(unsafe) static var sizes: [String: CGFloat] = [:] }
enum TextScale { nonisolated(unsafe) static var now: CGFloat = 1; nonisolated(unsafe) static var isStudio = true }
struct UIFontMetrics {
    static let `default` = UIFontMetrics(forTextStyle: .body)
    init(forTextStyle: NSFont.TextStyle) {}
    func scaledValue(for size: CGFloat) -> CGFloat { size * (TextScale.now > 1 ? 3.1 : 1) }
}
extension Color {
    static let success = Color.green, edgeSoft = Color.gray, ink = Color.white, inkMuted = Color(white: 0.7), inkSubtle = Color(white: 0.6), canvas = Color.black, canvasBase = Color.black, surface = Color(white: 0.1)
    static let hairline = Color.gray, elevated = Color(white: 0.2), raised = Color(white: 0.3), danger = Color.red
}
extension Font {
    static func studio(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size * TextScale.now, weight: weight) }
    static func studioCompact(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size * min(TextScale.now, 1.3), weight: weight) }
}
extension Animation { static let studioBase = Animation.default; static func harbor(_ time: Double = 0.3) -> Animation { .easeOut(duration: time) } }
enum Studio {
    static var on: Bool { TextScale.isStudio }
    static let titleSize: CGFloat = 26, sectionSize: CGFloat = 19, bodySize: CGFloat = 15, labelSize: CGFloat = 14, metaSize: CGFloat = 13, microSize: CGFloat = 11.5
    static func points(_ size: CGFloat) -> CGFloat { size * TextScale.now }
}
enum Spacing { static let page: CGFloat = 0 }   // the test has its own margin
struct GrowingWords: ViewModifier { func body(content: Content) -> some View { content.multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true) } }
extension View { func harborCard(fill: Color) -> some View { background(fill, in: RoundedRectangle(cornerRadius: 12)) } }
extension View { func studioGroup() -> some View { background(Color.surface, in: RoundedRectangle(cornerRadius: 12)) } }
struct StudioDimStyle: ButtonStyle { func makeBody(configuration: Configuration) -> some View { configuration.label } }
extension ButtonStyle where Self == StudioDimStyle { static var pressScale: StudioDimStyle { .init() } }
struct StudioIcon: View { let symbol: String; var body: some View { Color.gray.frame(width: 40, height: 40) } }
enum Haptics { static func tap() {}; static func success() {}; static func select() {} }
enum Radius { static let lg: CGFloat = 14 }
enum SportsGap { static let rail: CGFloat = 12 }

// The classic look
extension Font {
    static func displayPoints(_ size: CGFloat) -> CGFloat { size * min(TextScale.now, 1.5) }
    static func growing(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: displayPoints(size), weight: weight) }
    static func displayExactly(_ size: CGFloat, weight: Font.Weight = .medium) -> Font { .system(size: size, weight: weight) }
    static func display(_ size: CGFloat, weight: Font.Weight = .medium) -> Font { .system(size: displayPoints(size), weight: weight) }
}
enum StudioCardRoom { case none, title, titleAndDetail }
extension EnvironmentValues { @Entry var studioCardRoom = StudioCardRoom.none }
struct MangaSummary { let title: String; var id: String { title } }
/// The covers are left out: the words are what is measured.
struct MangaCard: View {
    let manga: MangaSummary
    var width: CGFloat? = nil
    var caption: String? = nil
    @Environment(\.dynamicTypeSize) var typeSize
    @Environment(\.studioCardRoom) var room
    var body: some View { MangaWords(manga: manga, width: width, caption: caption).frame(width: width) }
}

// Headings
struct ComicServer { let name: String }
struct MangaSourceRoute: Hashable { let name: String; init(server: ComicServer) { name = server.name } }
extension View { func readingSmallButton() -> some View { font(.system(size: 13 * TextScale.now)) } }
extension Font { static func sportsHeading(_ size: CGFloat, weight: Font.Weight = .medium) -> Font { .display(size, weight: weight) } }

// Downloads
struct DownloadItem {
    enum State { case completed, downloading, paused, failed }
    struct Media { let name: String; var isEpisode = false, episodeTitle: String?, season: Int?, episode: Int? }
    let state: State, media: Media
    var bytesReceived: Int64 = 1_240_000_000, bytesTotal: Int64 = 4_800_000_000, quality: String? = "1080p", error: String? = "The file could not be downloaded. Try another source."
    var fraction: Double { 0.26 }
    var displayTitle: String { media.name }
}
enum DownloadTrouble { static func words(_ text: String) -> String { text } }
final class DownloadStore { static let shared = DownloadStore(); func poster(for item: DownloadItem) -> URL? { nil } }
struct RemoteImage<Placeholder: View>: View { let url: URL?, maxPoints: CGFloat; @ViewBuilder let placeholder: () -> Placeholder; var body: some View { placeholder() } }
struct StudioIconButton: View { let symbol, label: String; var size: CGFloat = 40; let action: () -> Void; var body: some View { Circle().fill(Color.elevated).frame(width: size, height: size) } }
extension Int64 { var byteString: String { ByteCountFormatter.string(fromByteCount: self, countStyle: .file) } }
extension String { var nilIfEmpty: String? { isEmpty ? nil : self } }

// Watch Together
enum UIPasteboard { static let general = (hasStrings: true, hasURLs: false) }
/// The system's own button: its letters follow the text size and it doesn't get narrower.
struct PasteButton: View {
    init(payloadType: String.Type, onPaste: @escaping ([String]) -> Void) {}
    var body: some View { Label("Paste", systemImage: "doc.on.clipboard").font(.system(size: 17 * (TextScale.now > 1 ? 2.4 : 1))).fixedSize().padding(.horizontal, 14).padding(.vertical, 8).background(Color.elevated, in: Capsule()) }
}
struct TogetherInviteLink { let room = "ABC123", webURL = "https://pier.example/room" }
enum TogetherCode { static func show(_ code: String) -> String { code } }
enum TogetherWire { static let publicRelay = "" }
final class RoomStore { var pendingLink: TogetherInviteLink?; func join(link: TogetherInviteLink) {}
    enum Connection { case joined, error }
    let connection = Connection.error, snapshot = (lastError: "The relay did not answer." as String?, 0), inviteLink: TogetherInviteLink? = nil
    func retry() {}
}

// Live TV
struct LiveChannel { static let uncategorized = ""; let group = "News" }
struct ChannelStore { let visibleGroups = [1, 2]; func isFavourite(_ channel: LiveChannel) -> Bool { true }; func toggleFavourite(_ channel: LiveChannel) {} }
struct MultiviewMenuButton: View { let channel: LiveChannel; var body: some View { EmptyView() } }

// Sports
enum SportsCalendarSport { case ice; var symbol: String { "snowflake" }; var title: String { "Figure skating" }; var blurb: String { "The Grand Prix and the championships." } }
final class SportsFavoritesStore {
    static let shared = SportsFavoritesStore()
    static func team(from side: SportsSide, in game: SportsGame) -> String? { nil }
    func involvesFollowedTeam(_ game: SportsGame) -> Bool { false }
    func setWatches(_ sport: SportsCalendarSport, _ on: Bool) {}
}
final class SportsSettings { static let shared = SportsSettings(); func shows(_ game: SportsGame) -> Bool { true } }
extension Font.Weight { static let sportsBold = Font.Weight.bold }
extension View { func sportsCard() -> some View { studioGroup() } }
extension Color { static let accent = Color.orange, accentSoft = Color.brown, onAccent = Color.black }
struct SportsSide { let name, score: String; let winner = false; let logoURL: URL? = nil, isAthlete = false, rank: Int? = nil, record: String? = "42-18" }
struct SportsGame {
    enum State { case pre, live, post }
    let state: State, home, away: SportsSide, start: Date?, detail: String
    var isLive: Bool { state == .live }
    let timeSet = true, isFieldEvent = false, title = "", moment: String? = nil
    static let live = SportsGame(state: .live, home: .init(name: "Memphis Grizzlies", score: "101"), away: .init(name: "Portland Trail Blazers", score: "98"), start: nil, detail: "Q4 2:31")
    static let long = SportsGame(state: .live, home: .init(name: "Minnesota Timberwolves", score: "101"), away: .init(name: "Oklahoma City Thunder", score: "98"), start: nil, detail: "Q4 2:31")
    static let fight = SportsGame(state: .live, home: .init(name: "Khamzat Chimaev", score: ""), away: .init(name: "Alexander Volkanovski", score: ""), start: nil, detail: "")
    static let foxes = SportsGame(state: .pre, home: .init(name: "Harbor City Foxes", score: ""), away: .init(name: "Lake View Otters", score: ""), start: Date().addingTimeInterval(86400), detail: "Tomorrow · 1:00 PM")
    var field: [SportsSide] { [] }
    var leagueDef: (name: String, id: Int)? { ("NBA", 0) }
    static let coming = SportsGame(state: .pre, home: .init(name: "Memphis Grizzlies", score: ""), away: .init(name: "Portland Trail Blazers", score: ""),
                                   start: Calendar.current.date(bySettingHour: 22, minute: 30, second: 0, of: Date().addingTimeInterval(86400)), detail: "")
}
enum SportsFormat { static func stage(_ game: SportsGame) -> String? { nil }; static func broadcasts(_ game: SportsGame, limit: Int = 3) -> String? { nil }; static func day(_ date: Date) -> String { "Tomorrow" }; static func status(_ game: SportsGame) -> String { game.detail } }
enum SportsCricket { static func short(_ score: String) -> String { score } }
struct SportsScoreBreakdown: View { let game: SportsGame; var body: some View { EmptyView() } }
struct SportsLogo: View { let url: URL?, name: String, size: CGFloat, portrait: Bool; var body: some View { Circle().fill(.gray).frame(width: size, height: size) } }
enum SportsRoute: Hashable { case team(String) }
