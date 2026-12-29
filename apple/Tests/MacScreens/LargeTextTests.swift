import AppKit
import SwiftUI
import XCTest

/// Text at the largest sizes takes the lines it needs instead of ending in "...".
@MainActor
final class LargeTextTests: XCTestCase {
    private func height(_ view: some View, _ size: DynamicTypeSize, width: CGFloat? = nil) -> CGFloat {
        TextScale.now = size.isAccessibilitySize ? 2.2 : 1
        return NSHostingController(rootView: view.dynamicTypeSize(size)).sizeThatFits(in: CGSize(width: width ?? 1000, height: 10_000)).height
    }
    private func card(_ title: String, _ detail: String? = nil, tag: String? = nil) -> StudioLandscapeCard { StudioLandscapeCard(title: title, tag: tag, detail: detail, image: nil) }
    private let long = "The Lord of the Rings: The Fellowship of the Ring"

    func testACardShowsMoreOfALongTitle() {
        let short = height(card("Up"), .accessibility5)
        XCTAssertGreaterThan(height(card(long), .accessibility5), short + 60, "three lines")
        XCTAssertGreaterThan(height(card("Up", long), .accessibility5), height(card("Up", "Up"), .accessibility5) + 25, "and a second one below")
        XCTAssertGreaterThan(height(card("Up", long, tag: "S02E03"), .accessibility5), height(card("Up", "Up", tag: "S02E03"), .accessibility5) + 25)
    }

    func testAtTheUsualSizesACardIsAsItWas() {
        for size in [DynamicTypeSize.xSmall, .large, .xxxLarge] {
            XCTAssertEqual(height(card(long), size), height(card("Up"), size))
            XCTAssertEqual(height(card("Up", long, tag: "S02E03"), size), height(card("Up", "Up", tag: "S02E03"), size))
        }
    }

    func testAWordIsNeverBroken() {
        func words(_ text: String, _ size: DynamicTypeSize, _ width: CGFloat) -> CGFloat { height(StudioCardText(title: text), size, width: width) }
        // As wide as a small poster: the long word alone stays on one line, no taller than a short one.
        XCTAssertLessThanOrEqual(words("Extraordinary", .accessibility5, 118), words("Up", .accessibility5, 118))
        XCTAssertGreaterThan(words("Up and up and up and up", .accessibility5, 118), words("Up", .accessibility5, 118) + 25, "other words still wrap")
        XCTAssertEqual(words("Extraordinary", .large, 118), words("Up", .large, 118))
        func beside(_ text: String, _ size: DynamicTypeSize) -> CGFloat { height(WholeWords(text, points: 21, hidesWhenTooLong: true) { .system(size: $0) }, size, width: 58) }
        XCTAssertEqual(beside("Extraordinary", .accessibility5), 0, "nothing rather than a broken word")
        XCTAssertGreaterThan(beside("Up", .accessibility5), 15)
        XCTAssertGreaterThan(beside("Extraordinary", .large), 15, "the usual sizes are as they were")
        let points = Studio.points(13)
        XCTAssertGreaterThan(WholeWords.longestWord("The Extraordinary Up", points: points), WholeWords.longestWord("The Up", points: points) * 2)
        for title in ["進撃の巨人進撃の巨人", "ฉลาดเกมส์โกงและเพื่อนของเขา", "ຄົນຮັກຂອງຂ້ອຍ", "ချစ်သူများနေ့", "រឿងព្រេងខ្មែរ"] {
            XCTAssertEqual(WholeWords.longestWord(title, points: points), 0, "\(title) wraps without spaces")
        }
    }

    // MARK: The two rows of wide cards, as their pages build them

    private let film = LibraryEntry("Up", nil), episode = LibraryEntry("The Lord of the Rings: The Fellowship of the Ring", "S02E03")
    private var window: NSWindow?
    override func tearDown() async throws { window?.orderOut(nil) }

    /// Shows a row on a page as wide as an iPhone, in a clear window far outside every screen, and says how tall it is.
    @discardableResult private func show(_ row: some View, _ size: DynamicTypeSize) async throws -> CGFloat {
        TextScale.now = size.isAccessibilitySize ? 2.2 : 1
        (Seen.cards, Seen.pictures, Seen.row) = ([:], 0, 0)
        let page = ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                row.coordinateSpace(.named("row")).onGeometryChange(for: CGFloat.self) { $0.size.height } action: { Seen.row = $0 }
                Text("Today").font(.studio(20, .semibold)).foregroundStyle(.white).padding(.horizontal, 20)
            }
            .padding(.vertical, 20)
        }
        let host = NSHostingView(rootView: page.frame(width: 390, height: 480).background(.black).dynamicTypeSize(size))
        let window = NSWindow(contentRect: CGRect(x: -20_000, y: -20_000, width: 390, height: 480), styleMask: .borderless, backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.alphaValue = 0
        window.contentView = host
        window.orderFrontRegardless()
        self.window?.orderOut(nil)
        self.window = window
        for _ in 0..<5 { host.layoutSubtreeIfNeeded(); try await Task.sleep(for: .milliseconds(60)) }
        return Seen.row
    }
    /// The cards on screen from left to right.
    private var cards: [CGRect] { Seen.cards.values.sorted { $0.minX < $1.minX } }

    func testInARowEveryCardShowsItsWordsAndNoneHangsOut() async throws {
        let rows: [(String, AnyView, CGFloat)] = [
            ("history", AnyView(HistoryRow(continuing: [film, episode])), height(StudioLandscapeCard(title: episode.name, tag: "S02E03", detail: "Up", image: nil, width: 236), .accessibility5)),
            ("trailers", AnyView(DetailVideosRow(videos: [MetaTrailer(ytId: "a", title: "Up"), MetaTrailer(ytId: "b", title: long)]) { _ in }), height(StudioLandscapeCard(title: long, image: nil, width: 240), .accessibility5)),
        ]
        for (name, row, alone) in rows {
            try await show(row, .accessibility5)
            XCTAssertEqual(cards.count, 2, name)
            let last = try XCTUnwrap(cards.last)
            XCTAssertEqual(last.height, alone, accuracy: 1, "\(name): behind a short first card a long title still gets its lines")
            for card in cards { XCTAssertLessThanOrEqual(card.maxY, Seen.row + 0.5, "\(name): nothing hangs out below") }
            XCTAssertEqual(cards[0].minY, last.minY, accuracy: 0.5, "\(name): the pictures stand in one line")
        }
    }

    func testAtTheUsualSizesARowIsAsItWas() async throws {
        let one = height(StudioLandscapeCard(title: "Up", tag: "S02E03", detail: "Up", image: nil, width: 236), .large)
        let tall = try await show(HistoryRow(continuing: [episode, film]), .large)
        XCTAssertEqual(tall, one, accuracy: 0.5)
        XCTAssertEqual(cards.map(\.minX), [20, 20 + 236 + 16])
    }

    func testALongRowLoadsOnlyThePicturesNearTheScreen() async throws {
        try await show(HistoryRow(continuing: [film] + (0..<300).map { LibraryEntry("Show \($0)", "S01E01") } + [episode]), .accessibility5)
        XCTAssertGreaterThan(Seen.pictures, 1)
        XCTAssertLessThan(Seen.pictures, 20)
        XCTAssertGreaterThanOrEqual(Seen.row + 0.5, height(StudioLandscapeCard(title: episode.name, tag: "S02E03", detail: "Up", image: nil, width: 236), .accessibility5), "there is room for the last one before it is seen")
    }

    /// PICTURES=folder run.sh LargeTextTests draws the rows and setup's two parts for a demo.
    func testDrawPictures() async throws {
        guard let folder = ProcessInfo.processInfo.environment["PICTURES"] else { throw XCTSkip("only when asked") }
        let rows: [(String, AnyView)] = [
            ("continue-watching", AnyView(HistoryRow(continuing: [LibraryEntry("Night Train", nil), LibraryEntry("The Very Long Way Around the Mountain", "S02E03")]))),
            ("trailers", AnyView(DetailVideosRow(videos: [MetaTrailer(ytId: "a", title: "Teaser"), MetaTrailer(ytId: "b", title: "Behind the scenes: building the train station")]) { _ in })),
            ("setup", AnyView(VStack(spacing: 20) { SetupParts(part: "caption"); SetupParts(part: "button") }.padding(.horizontal, 20))),
        ]
        for (name, row) in rows {
            // Two narrower cards' worth to the left, so that the second card is in view.
            try await show(name == "setup" ? row : AnyView(row.frame(width: 560).offset(x: -130)), .accessibility5)
            let host = try XCTUnwrap(window?.contentView), picture = try XCTUnwrap(host.bitmapImageRepForCachingDisplay(in: host.bounds))
            host.cacheDisplay(in: host.bounds, to: picture)
            try XCTUnwrap(picture.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: folder).appending(path: name + ".png"))
        }
    }

    func testSetupsSignInButtonAndCaptionGrow() {
        XCTAssertEqual(height(SetupParts(part: "button"), .large, width: 300), 52)
        XCTAssertGreaterThan(height(SetupParts(part: "button"), .accessibility5, width: 300), 70)
        // "Sign in with" above, "GitHub" below, each whole: a word broken in two would add a line on a narrow iPhone.
        for width in [CGFloat(230), 260, 280] { XCTAssertEqual(height(SetupParts(part: "button"), .accessibility5, width: width), height(SetupParts(part: "button"), .accessibility5, width: 300), "\(width)") }
        XCTAssertEqual(height(SetupParts(part: "caption"), .large, width: 300), 56, "28 and the room around it")
        XCTAssertGreaterThan(height(SetupParts(part: "caption"), .accessibility5, width: 260), 80)
    }
}

// MARK: What the files ask of the rest of Pier

enum TextScale { nonisolated(unsafe) static var now: CGFloat = 1 }
extension Font { static func studio(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size * TextScale.now, weight: weight) } }
enum Studio { static let on = true, headerGap: CGFloat = 12, bodySize: CGFloat = 15, metaSize: CGFloat = 13, microSize: CGFloat = 11.5, cardGap: CGFloat = 16, onArt = Color.black
    static func points(_ size: CGFloat) -> CGFloat { size * TextScale.now }
}
typealias UIFont = NSFont
enum Spacing { static let page: CGFloat = 20, rail: CGFloat = 12 }
enum Radius { static let lg: CGFloat = 12 }
enum Sheet { case github }
struct Cloud { let code: String? = nil, isStarting = false }
/// What was laid out: each card's place in its row, the row's height, and how many pictures were asked for.
@MainActor enum Seen { static var cards: [CGFloat: CGRect] = [:], row: CGFloat = 0, pictures = 0 }
struct PressScale: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.onGeometryChange(for: CGRect.self) { $0.frame(in: .named("row")) } action: { Seen.cards[$0.minX] = $0 }
    }
}
extension ButtonStyle where Self == PressScale { static var pressScale: PressScale { PressScale() } }
extension Color { static let ink = Color.white, inkMuted = Color.gray, inkSubtle = Color.gray, canvas = Color.black, elevated = Color.gray, surface = Color.gray }
struct Skeleton: View { let radius: CGFloat; var body: some View { Color.gray } }
struct RemoteImage<Placeholder: View>: View {
    let url: URL?, maxPoints: CGFloat
    @ViewBuilder var placeholder: () -> Placeholder
    init(url: URL?, maxPoints: CGFloat, @ViewBuilder placeholder: @escaping () -> Placeholder) { (self.url, self.maxPoints, self.placeholder) = (url, maxPoints, placeholder) }
    var body: some View { placeholder().onAppear { Seen.pictures += 1 } }
}
extension RemoteImage where Placeholder == Color { init(url: URL?, maxPoints: CGFloat) { self.init(url: url, maxPoints: maxPoints) { Color.gray } } }
struct SectionHeader: View { let title: String; var body: some View { Text(title).font(.studio(20, .semibold)).foregroundStyle(Color.ink).padding(.horizontal, 20) } }
struct MetaTrailer { let ytId: String, title: String? }
struct LibraryEntry: Identifiable {
    struct Meta: Hashable { let libraryLine: String? = "Film" }
    struct Progress { let studioTag: String?, shownEpisodeTitle: String? = "Up", upNext = false, studioLeft: String? = "24 min left", fraction = 0.4 }
    let name: String, progress: Progress?, meta = Meta(), episodeStillURL: URL? = nil, backdropURL: URL? = nil
    var id: String { name }
    init(_ name: String, _ tag: String?) { (self.name, progress) = (name, tag.map { Progress(studioTag: $0) }) }
}
@MainActor final class LibraryStore { static let shared = LibraryStore(); func hideFromContinue(_ id: String) {} }
extension String { var nilIfEmpty: String? { isEmpty ? nil : self } }
extension Animation { static let studioBase = Animation.default }
extension View { func studioRise(_ index: Int) -> some View { self } }
