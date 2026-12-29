"""Prints the parts of the app's pages that a test is about, word for word, inside a small stand-in of the page."""
import atexit
import io
import os
import sys

name, code = sys.argv[1:]
# What only some of the cut parts ask for, so that no test has to repeat it. A test's `Studio.on` stands for every area.
out, sys.stdout = sys.stdout, io.StringIO()


def extras():
    text = sys.stdout.getvalue()
    if "Studio.wins(" in text: text += """
extension Studio { enum Area { case homeRows, discover, books, live, sports, settings }; static func wins(_ area: Area) -> Bool { on } }"""
    if "Studio.titleDesign" in text: text += """
extension Studio { static let titleDesign = Font.Design.default }"""
    if "Radius.Classic." in text: text += """
extension Radius { enum Classic { static let md: CGFloat = 10, lg: CGFloat = 14, xl: CGFloat = 20, xxl: CGFloat = 28, art: CGFloat = 14 } }"""
    if "isClassicPage" in text: text += """
extension EnvironmentValues { @Entry var isClassicPage = false }"""
    if ".harborBarBackground(" in text: text += """
extension View { func harborBarBackground(_ edges: Edge.Set = .all) -> some View { background(.black, ignoresSafeAreaEdges: edges) } }"""
    if ".harborPlainBackground()" in text: text += """
extension View { func harborPlainBackground() -> some View { background { Color.black.ignoresSafeArea() } } }"""
    out.write(text)


atexit.register(extras)
app = code + "/iOS/Harbor/"


def lines(path):
    return open(path, encoding="utf-8").read().split("\n")


def block(path, start, after=""):
    """From the line that begins with `start` (below the one that begins with `after`) to the bracket that closes it."""
    rows = lines(path)
    at = next(i for i, r in enumerate(rows) if r.startswith(after)) if after else 0
    first = next(i for i in range(at, len(rows)) if rows[i].strip().startswith(start) and rows[i].endswith("{"))
    indent = rows[first][: len(rows[first]) - len(rows[first].lstrip())]
    last = next(i for i in range(first + 1, len(rows)) if rows[i] == indent + "}")
    text = "\n".join(rows[first:last + 1]).replace("private ", "")
    # Its size can come from the view around it.
    if start == "struct WholeWords" and any("@Entry var wordScale" in r for r in rows): text += "\nextension EnvironmentValues { @Entry var wordScale: CGFloat? }"
    return text


def inside(text):
    return "\n".join(text.split("\n")[1:-1])


if name == "LeavingAGameTests":
    page = app + "Features/Sports/SportsMatchView.swift"
    leave = [r.strip() for r in lines(page) if r.strip().startswith(".onDisappear {")]
    leave = [r[len(".onDisappear {"):-1] for r in leave]
    print(f"""import Foundation
@MainActor final class GamePage {{
    var starting: String?
    var opening: Task<Void, Never>?
    var playError: String?
    func leave() {{ {"; ".join(leave)} }}
{block(page, "private func play(")}
}}""")

elif name == "SavedMangaTests":
    page = app + "Features/Manga/MangaDetailView.swift"
    print(f"""import Foundation
@MainActor final class TitlePage: TitlePageState {{
{block(page, "private static func detail(of")}
{block(page, "private func load(")}
}}
extension MangaStore {{
{block(app + "Core/Manga/MangaStore.swift", "func chapters(for")}
}}""")

elif name == "StillBannerTests":
    home = block(app + "Features/Home/HomeView.swift", ".task(id:", "struct HeroCarousel")
    tile = block(app + "Features/Home/HomeTilesView.swift", ".task(id:", "struct HomeBannerTile")
    print(f"""import SwiftUI
final class HomeBanner: BannerState {{
    override func turn() async {{
{inside(home)}
    }}
}}
final class TileBanner: BannerState {{
    override func turn() async {{
{inside(tile)}
    }}
}}""")

elif name == "SetupReachTests":
    page = app + "Features/Manage/PierSetupView.swift"
    print(f"""import SwiftUI
{block(page, "private enum Chapter")}
struct SetupParts: View {{
    let part: String
    let tapped: (String) -> Void
    var chapter = Chapter.allCases[0], seen = Chapter.ready, isLarge = false
    func go(_ to: Chapter) {{ tapped("chapter \\(to.rawValue)") }}
    func back() {{ tapped("back") }}
    func next() {{ tapped("next") }}
    var body: some View {{
        switch part {{
        case "bar": bar
        case "actions": actions()
        default: sourceRow("Stremio", "Library", "play.rectangle.fill", on: false) {{ tapped("connect") }}
        }}
    }}
{block(page, "private var bar")}
{block(page, "private func actions(")}
    @ViewBuilder {block(page, "@ViewBuilder private func actionButtons(").strip()[len("@ViewBuilder "):]}
{block(page, "private func sourceRow(")}
}}""")

elif name == "LargeTextTests":
    page = app + "Features/Manage/PierSetupView.swift"
    history = app + "Features/Browse/LibraryHistoryView.swift"
    print(f"""import SwiftUI
struct SetupParts: View {{
    let part: String
    let cloud = Cloud()
    @State var sheet: Sheet?
    var body: some View {{
        if part == "caption" {{ caption("Tap the ones you love") }} else {{
{block(page, "Button { sheet = .github } label: {", "    @ViewBuilder private var sync")}
            .buttonStyle(.pressScale)
        }}
    }}
{block(page, "private func caption(")}
}}
struct HistoryRow: View {{
    let continuing: [LibraryEntry]
    var body: some View {{
{block(history, "ScrollView(.horizontal", "    private func studio(_ history")}
        .scrollClipDisabled()
    }}
}}
{block(history, "private struct StudioHistoryCard")}
{block(app + "Features/Detail/DetailExtras.swift", "struct DetailVideosRow")}""")

elif name == "FirstPageTests":
    stages = app + "../../Shared/Setup/PierSetupStages.swift"
    print("import SwiftUI\n" + "\n".join(block(stages, start).replace("private struct", "struct", 1)
          for start in ("struct SetupGreeting", "private struct GreetingButton", "struct SetupFlatButtonStyle")))

elif name == "PlayerTitleTests":
    page, over = app + "Player/PlayerControls.swift", app + "Player/PlayerOverlays.swift"
    print(f"""import SwiftUI
enum PlayerControls {{
{next(r for r in lines(page) if "static func titleStandsBelow(" in r)}
}}
{block(page, "struct PlayerTitleLine").replace("verticalSizeClass", "testHeight")}
struct ClassicTop: View {{
    let vm: PlayerViewModel, height: UserInterfaceSizeClass?
    @Environment(\\.dynamicTypeSize) private var typeSize
    func close() {{}}
    var body: some View {{ topBar }}
{block(page, "private var topBar")}
{block(page, "private var heading")}
    func topRow(withTitle: Bool) -> some View {{
        HStack(spacing: 12) {{ Button44(); if withTitle {{ heading }}; Spacer(minLength: 8); Button44(); Button44(); Button44(); Button44() }}
    }}
}}
struct StudioTop: View {{
    let vm: PlayerViewModel, height: UserInterfaceSizeClass?
    @Environment(\\.dynamicTypeSize) private var typeSize
    func close() {{}}
    var corner: some View {{ HStack(spacing: 0) {{ Button44(); Button44(); Button44() }}.padding(.trailing, -12) }}
    var body: some View {{ topBar }}
{block(page, "private var topBar", "private struct StudioPlayerControls")}
{block(page, "private var heading", "private struct StudioPlayerControls")}
}}
{block(over, "struct PlayerErrorView").replace("verticalSizeClass", "testHeight").replace(".title3.weight(.semibold)", ".studio(20, .semibold)").replace(".subheadline", ".studio(15)")}
{block(over, "struct PlayerErrorPage").replace("verticalSizeClass", "testHeight")}""")
    stats = block(over, "struct PlayerStatsOverlay")
    rest = ", bottomHeight: bottom, transport: transport" if "bottomHeight" in stats else ""
    print(f"""{stats}
func statistics(_ vm: PlayerViewModel, top: CGFloat, bottom: CGFloat, transport: CGSize?) -> some View {{ PlayerStatsOverlay(vm: vm, topEnd: top{rest}) }}""")

elif name == "SmallRowsTests":
    controls, sports = app + "UI/Studio/StudioControls.swift", app + "Features/Sports/"
    parts = ["struct StudioPillStyle", "struct ButtonRow", "private struct NarrowestFit", "private struct StudioPillLabel", "extension ButtonStyle where Self == StudioPillStyle"]
    together, guide, home = app + "Features/Together/TogetherView.swift", app + "LiveTV/LiveTVGuideView.swift", app + "Features/Home/HomeTilesEditor.swift"
    relay = "\n".join(r for r in block(together, "private var studioRelay:").split("\n") if not r.strip().startswith((".textInput", ".autocorrection", ".keyboardType", ".focused(")))
    main = block(guide, "@ViewBuilder private var mainActions") if "var mainActions" in open(guide, encoding="utf-8").read() else ""
    source = next(r for r in lines(home) if "HomeTileName(source.title" in r)
    downloads = app + "Features/Downloads/DownloadsView.swift"
    manga = app + "Features/Manga/MangaView.swift"
    if "var classicWords" in open(manga, encoding="utf-8").read():
        mangaWords = "@ViewBuilder " + block(manga, "private var classicWords:").strip().replace("var classicWords", "var words")
    else:
        card = block(manga, "struct MangaCard").split("private var classic")[-1].split("var classic: some View {")[-1]
        at = card.index("            VStack(alignment: .leading, spacing: 1) {")
        mangaWords = "var words: some View {\n" + card[at:card.index("        .frame(width: width)", at)].rstrip().rsplit("}", 1)[0] + "}"
    page, comics, esports = app + "UI/Studio/StudioPage.swift", app + "Features/Manga/ComicsView.swift", sports + "SportsEsportsView.swift"
    has_row = "struct HeadingRow" in open(page, encoding="utf-8").read()
    comic = block(comics, "private struct ComicSourceRail")
    comic = comic[comic.index("HeadingRow(" if has_row else "HStack(alignment: .firstTextBaseline)"):comic.index("            if let problem")]
    rank = block(esports, "struct SportsEsportsRankCard").split("route: .esportsRanking(title)) } else { ")[1].split("                VStack(spacing: 0) {")[0].rstrip()[:-1]
    rank = rank.replace("value: SportsRoute.esportsRanking(title)", "value: title.name").replace(".tint(Color.accent)", "")
    headings = "\n".join([block(page, "struct HeadingRow") if has_row else "", block(page, "struct StudioSectionTitle"), block(page, "struct StudioSeeAll"), block(app + "UI/Components.swift", "struct SectionHeader"),
                          block(app + "UI/Components.swift", "extension SectionHeader where"), block(esports, "struct SportsEsportsHeading").replace("SportsSectionTitle(title: title, note: note)", "EmptyView()")]) + f"""
struct ComicHeading: View {{
    let server: ComicServer, items = [1]
    var body: some View {{ {comic} }}
}}
struct RankHeading: View {{
    let title = (name: "Counter-Strike", id: 2), ranking = (source: "HLTV", id: 1)
    var body: some View {{ {rank} }}
}}"""
    new = "var studioTeams" in open(sports + "SportsView.swift", encoding="utf-8").read()
    header = "struct SportsMatchHeader"
    games = sports + "SportsComponents.swift"
    row = "\n".join("@ViewBuilder " + block(games, p, "struct SportsGameRow").strip() for p in ["private var classic:", "private func classicRow(", "private var classicStar:", "private func line("]
                    if p in open(games, encoding="utf-8").read().split("struct SportsGameRow")[1])
    classicRow = f"""struct ClassicGameRow: View {{
    let game: SportsGame, showsLeague = false
    var settings: SportsSettings {{ .shared }}
    @Environment(\\.dynamicTypeSize) var typeSize
    var body: some View {{ classic }}
{row}
}}"""
    cards = app + "UI/Studio/StudioCards.swift"
    setup, team = sports + "SportsSetupView.swift", sports + "SportsEsportsPages.swift"
    grid = next(r.strip() for r in lines(setup) if "{ gameTiles; sportTiles }" in r).split("{ gameTiles")[0]
    barTitle = next(r for r in lines(page) if r.strip().startswith("Text(title).font(.studio") and "(16, .semibold)" in r)
    teamName = lambda file: next(r for r in lines(file) if "(team.name" in r and "Studio.titleSize" in r)
    setupParts = f"""struct SetupTiles: View {{
    let names: [String], onDone: (() -> Void)? = nil
    func apply() {{}}
    @Environment(\\.dynamicTypeSize) var typeSize
    var body: some View {{ if Studio.on {{ studioGroup("Games") {{ tiles }} }} else {{ {grid} {{ tiles }} }} }}
    var tiles: some View {{ ForEach(names, id: \\.self) {{ name in tile(name, "star", .orange, on: name == names[0]) {{}} }} }}
{block(setup, "private func studioGroup<")}
{block(setup, "private func tile(")}
}}
extension SetupTiles {{
{block(setup, "fileprivate func studioTile(").replace("filefunc", "func")}
}}
struct BarTitle: View {{ let title: String; var body: some View {{ {barTitle} }} }}
struct TeamHeading: View {{
    let team: (name: String, id: Int), isEsports: Bool
    @Environment(\\.dynamicTypeSize) var typeSize
    var body: some View {{ HStack(spacing: 16) {{ Color.gray.frame(width: 72, height: 72); VStack(alignment: .leading) {{ if isEsports {{ {teamName(team)} }} else {{ {teamName(sports + "SportsTeamView.swift")} }} }}; Spacer(minLength: 0) }} }}
}}"""
    # The test hears which size each text was drawn at.
    whole = block(cards, "struct WholeWords").replace(".frame(idealWidth: word * scale)", ".frame(idealWidth: word * scale).background(Canvas { _, _ in Drawn.sizes[text] = points * scale })")
    if "struct SameWordSize" in open(cards, encoding="utf-8").read(): whole += "\n" + block(cards, "struct SameWordSize")
    text = open(games, encoding="utf-8").read()
    if "enum SportsType {" in text: whole += "\n" + text[text.index("enum SportsType {"):text.index("extension Font.Design {")].replace("private ", "")
    print("import SwiftUI\n" + whole + "\n" + "\n".join(block(controls, p) for p in parts) + f"""
struct Relay: View {{
    @State var relayDraft = "wss://relay.example"
    @State var health: (ok: Bool, message: String)?
    @State var editingRelay = true
    let testing = false, store = RoomStore()
    func saveRelay() {{}}
    var body: some View {{ studioRelay }}
{relay}
}}
struct Invitation: View {{
    let store = RoomStore()
    func about(_ link: TogetherInviteLink) -> String {{ "It runs on a relay." }}
    var body: some View {{ studioPending(TogetherInviteLink()) }}
{block(together, "private func studioPending(")}
}}
struct ClassicInvitation: View {{
    let store = RoomStore()
    func about(_ link: TogetherInviteLink) -> String {{ "It runs on a relay." }}
    var body: some View {{ pendingCard(TogetherInviteLink()) }}
{block(together, "private func pendingCard(")}
}}
{block(app + "UI/Theme.swift", "struct PrimaryPillStyle")}
{block(app + "UI/Theme.swift", "struct GlassPillStyle")}
struct RoomButtons: View {{
    @State var confirmLeave = false
    let store = RoomStore(), joinable: String? = nil, copied = false
    func copyCode() {{}}
    var body: some View {{ studioRoomButtons.frame(maxWidth: .infinity, alignment: .leading) }}
{block(together, "@ViewBuilder private var studioRoomButtons")}
{block(together, "private var studioLeave:")}
}}
struct FreeChannels: View {{
    @State var suggestions = (isDismissed: false, 0)
    func choose() {{}}
    var body: some View {{ studio }}
{block(app + "LiveTV/LiveSuggestionViews.swift", "private var studio:", "struct LiveSuggestionsCard")}
}}
struct ChannelButtons: View {{
    let channel = LiveChannel(), store = ChannelStore()
    func watch(_ channel: LiveChannel) {{}}
    func hideGroup() {{}}
    func showGroup() {{}}
    var body: some View {{ ViewThatFits(in: .horizontal) {{ actions(showsHide: true); actions(showsHide: false) }} }}
{main}
{block(guide, "private func actions(showsHide")}
}}
struct Match: View {{
    let game: SportsGame, open = true
    @Environment(\\.dynamicTypeSize) var typeSize
    var scorers: some View {{ EmptyView() }}
    var body: some View {{ studio }}
{block(sports + "SportsMatchView.swift", "private var studio:", header)}
@ViewBuilder {block(sports + "SportsMatchView.swift", "private var studioScore", header).strip()}
@ViewBuilder {block(sports + "SportsMatchView.swift", "private func side(", header).strip()}
}}
{block(sports + "SportsSkatingView.swift", "struct SportsSkatingOffer")}
{block(sports + "SportsComponents.swift", "struct SportsSideLine")}
struct GameRow: View {{
    let game: SportsGame, showsLeague = false
    var settings: SportsSettings {{ .shared }}
    @Environment(\\.dynamicTypeSize) var typeSize
    var star: some View {{ EmptyView() }}
    var body: some View {{ studio }}
{block(sports + "SportsComponents.swift", "private var studio:", "struct SportsGameRow")}
@ViewBuilder {block(sports + "SportsComponents.swift", "private var sides:", "struct SportsGameRow").strip()}
{block(sports + "SportsComponents.swift", "private var status:", "struct SportsGameRow")}
}}
{classicRow}
struct TopGame: View {{
    let game: SportsGame, score = "101 – 98"
    @Environment(\\.dynamicTypeSize) var typeSize
    var isLarge: Bool {{ typeSize.isAccessibilitySize }}
    var body: some View {{ {'studioTeams' if new else 'HStack(spacing: 8) { studioSide(game.home); studioScore; studioSide(game.away) }'}.padding(16) }}
{block(sports + "SportsView.swift", "private var studioTeams:").replace("var studioTeams", "@ViewBuilder var studioTeams") if new else ""}
{block(sports + "SportsView.swift", "private var studioScore:")}
{block(sports + "SportsView.swift", "private func studioSide(")}
}}
{block(sports + "SportsFightViews.swift", "private struct SportsBoutRow")}
struct SportsStatusText: View {{
    let game: SportsGame
    var size: CGFloat = 12
    @Environment(\\.dynamicTypeSize) var typeSize
    var body: some View {{ studio }}
{block(sports + "SportsComponents.swift", "private var studio:", "struct SportsStatusText")}
}}
{block(sports + "SportsComponents.swift", "struct SportsLivePill")}
struct SourceHeading: View {{
    let title, detail: String
    @Environment(\\.dynamicTypeSize) var typeSize
    var body: some View {{ studioSource(title, detail: detail).frame(maxWidth: .infinity, alignment: .leading) }}
{block(app + "Features/Detail/StreamPickerView.swift", "private func studioSource(")}
}}
struct MangaWords: View {{
    let manga: MangaSummary, width: CGFloat?, caption: String?
    @Environment(\\.dynamicTypeSize) var typeSize
    @Environment(\\.studioCardRoom) var room
    var body: some View {{ words }}
{mangaWords}
}}
{headings}
{setupParts}
{block(downloads, "struct StudioTransferRow")}
{block(downloads, "struct DownloadDetailLines")}
{block(app + "UI/Studio/StudioPage.swift", "struct StudioPageHeader")}
{block(app + "UI/Studio/StudioPage.swift", "extension StudioPageHeader where")}
{block(app + "UI/Studio/StudioCards.swift", "struct StudioRow<")}
{block(app + "UI/Studio/StudioCards.swift", "extension StudioRow where")}
{block(app + "UI/Studio/StudioCards.swift", "struct StudioProgressLine")}
{block(home, "struct HomeTileName")}
{block(home, "struct HomeTileLine")}
struct AddedSource: View {{
    let source: (title: String, id: Int)
    var body: some View {{ HomeTileLine {{
{source}
    }} end: {{ Button("Remove") {{}}.buttonStyle(.borderless) }} }}
}}""")

elif name == "PinPageTests":
    gate, sheet = app + "Features/Parental/PinGate.swift", block(app + "Features/Profiles/ProfileViews.swift", "PinPage {", "struct ProfilePinSheet")
    title = block(gate, "struct PinTitle") if "struct PinTitle" in open(gate, encoding="utf-8").read() else ""
    # Here the text styles don't follow the text size, so the note gets a font that does.
    words = sheet.split("} entry: {")[0].split("PinPage {")[1].replace(".font(.subheadline)", ".modifier(Subheadline())")
    print(f"""import SwiftUI
{block(app + "UI/Studio/StudioCards.swift", "struct WholeWords")}
{block(gate, "struct PinPage").replace("verticalSizeClass", "testHeight")}
{title}
{block(gate, "struct PinHint") if "struct PinHint" in open(gate, encoding="utf-8").read() else ""}
{block(gate, "struct PinButtonName")}
{block(app + "Features/Manage/ManageSupport.swift", "extension WholeWords")}
{block(app + "Features/Manage/ManageSupport.swift", "struct AccentButtonStyle")}
struct SheetPage: View {{
    let title: String, note: ProfileNote, wait: () -> Double; var error: String? = nil
    var body: some View {{
        PinPage {{ {words} }} entry: {{ PadBelow() }}
    }}
}}""")

elif name == "PinDotsTests":
    theme, light = app + "UI/Theme.swift", code + "/Shared/Look/GroundLight.swift"
    # The quiet text of a theme goes by the light behind the pages; older code has none.
    ground = block(light, "struct GroundLook") + "\n" + block(light, "extension GroundColor.RGB").replace("UIColor(color)", "UIColor(color).usingColorSpace(.sRGB)!") if os.path.exists(light) else ""
    print(f"""import AppKit
import SwiftUI
typealias UIColor = NSColor
{block(app + "Features/Parental/PinGate.swift", "struct PinDots")}
{block(app + "UI/PortableTheme.swift", "struct RGBA")}
{block(theme, "struct ThemePalette")}
{block(theme, "enum ThemePreset")}
extension Color {{
{block(theme, "static func oklch(")}
}}
{ground}""")

elif name == "TimeUpTests":
    kids = app + "Features/Kids/KidsViews.swift"
    parts = "\n".join(block(kids, f"private var {p}: some View") for p in ["timeIsUp", "timeIsUpWords"] if f"    private var {p}: some View {{" in lines(kids))
    print("import SwiftUI\nstruct TimeUp: View {\n@State var asksForMore = false\nvar clock: KidsClock { .shared }\nvar body: some View { timeIsUp }\n" + parts.replace(".font(.body)", ".font(kidsFont(.body))") + "\n}")

elif name == "WhoseAccountTests":
    media = block(app + "Core/Playback.swift", "struct MediaRef")
    print("import Foundation\n" + media)

elif name == "LastSaveTests":
    store, vm = app + "Core/Profiles/ProfileStore.swift", app + "Player/PlayerViewModel.swift"
    library = app + "Core/LibraryStore.swift"
    # Who goes and who comes. What is cleared away of the deleted one afterwards has no part in it.
    delete = block(store, "func delete(")
    end = "isPicking = hasSeveral || hasPin(activeID) }"
    delete = delete[:delete.index(end) + len(end)] + "\n}"
    # The player up to its last save, without what it stops of the phone.
    close = block(vm, "func close()")
    end = "if started { reportEnded(finished: isFinished) }"
    close = close[:close.index(end) + len(end)] + "\nif Self.current === self { Self.current = nil }\n}"
    rest = open(vm, encoding="utf-8").read()
    rest = rest[rest.index("    // MARK: Progress reporting"):]
    assert "PlayerPresenter.shared.reporter = LibraryStore.shared" in block(store, "private func reopenStores()")
    print(f"""import SwiftUI
extension ProfileStore {{
{block(store, "func switchTo(")}
{delete}
{block(store, "private func put(")}
{block(store, "func lockArrived(")}
}}
extension LibraryStore: PlaybackReporting {{
{block(library, "func playbackProgress(")}
{block(library, "func playbackEnded(")}
}}
struct Cover: View {{
    @Bindable var presenter = PlayerPresenter.shared
    var body: some View {{ if let request = presenter.current {{
{block(app + "App/HarborApp.swift", "Group {", "struct PlayerCover")}
    .id(request.id) }} }}
}}
@MainActor @Observable final class PlayerViewModel: PlayerState {{
    @ObservationIgnored static weak var current: PlayerViewModel?
{close}
{rest}""")

elif name == "LockPageTests":
    lock = app + "Features/Profiles/ArrivedLockSheet.swift"
    text = open(lock, encoding="utf-8").read()
    tells = block(lock, ("private " if "private struct TellsProblem" in text else "") + "struct TellsProblem") if "struct TellsProblem" in text else ""
    if "extension WholeWords" in open(lock, encoding="utf-8").read(): tells += "\n" + block(lock, "private extension WholeWords")
    after = block(lock, "struct RecoveryCodeSheet: View").replace("NavigationStack {", "Group {")
    # It opens on the page with the recovery code, a wrong one typed, and the test taps Unlock. No font here follows the text size.
    page = block(lock, "struct ArrivedLockSheet: View")
    for old, new in [("var page = Page.ways", "var page = Opens.page"), ("var step: UnlockStep?", "var step = Opens.step"), ('var typed = ""', 'var typed = "AAAA-BBBB-CCCC-DDDD"'),
                     (".task(id: page) { await follow() }", ".onReceive(NotificationCenter.default.publisher(for: .tapUnlock)) { if $0.object as? String == owner.id { if page == .passphrase { usePassphrase() } else { useCode() } } }.onReceive(NotificationCenter.default.publisher(for: .tapBack)) { if $0.object as? String == owner.id { go(page == .ways ? .code : .ways) } }.onReceive(NotificationCenter.default.publisher(for: .tapIn)) { if $0.object as? String == owner.id { go(.passphrase) } }"),
                     ("NavigationStack {", "Group {"), (".textInputAutocapitalization(.characters)", ""), (".font(.system(size: 17, design: .monospaced))", "")]:
        assert old in page, old
        page = page.replace(old, new)
    # The page for a lost PIN; the test taps its button, and "No PIN" once it is let in.
    lost = block(app + "Core/Profiles/LostPin.swift", "struct LostPinSheet: View").replace("NavigationStack {", "Group {")
    tap = "usePasscode()" if "func usePasscode()" in lost else """Task { passed = await LostPin.passes(profile); problem = passed ? nil : "That didn't work, so the profile stays locked." }"""
    assert ".presentationDetents([.large])" in lost
    lost = lost.replace(".presentationDetents([.large])", ".onReceive(NotificationCenter.default.publisher(for: .tapUnlock)) { if $0.object as? String == profile.id { if passed { finish(nil) } else { " + tap + " } } }")
    pin = app + "Features/Parental/PinGate.swift"
    lost += "\n" + block(pin, "struct PinTitle") + "\n" + block(pin, "struct PinButtonName") + "\nextension EnvironmentValues { @Entry var pinTitleScale: CGFloat = 1; @Entry var pinIsTight = false; @Entry var pinIsShort = false }"
    lost += "\n" + block(app + "Features/Manage/ManageSupport.swift", "struct AccentButtonStyle").replace(".font(.headline)", ".font(.system(size: TextScale.now > 1 ? 53 : 17, weight: .semibold))")
    # What a new profile's page says, by whether a PIN here counts.
    # An older copy has one name for the way on, in the page itself.
    unproven = app + "Core/Profiles/UnprovenProfiles.swift"
    wayOn = block(unproven, "func wayOn(") if "func wayOn(" in open(unproven, encoding="utf-8").read() else ""
    held = "".join(line for line in open(unproven, encoding="utf-8") if "static var said" in line)
    tells += "\nextension ProfileStore {\n" + held + wayOn + "\n" + block(unproven, "func askNote(") + "\n}"
    print("import SwiftUI\n" + block(app + "UI/Studio/StudioCards.swift", "struct WholeWords") + "\n" + tells + "\n" + (page + "\n" + after + "\n" + lost).replace(".font(.subheadline)", ".font(.system(size: TextScale.now > 1 ? 49 : 15))"))

elif name == "SettingsRowTests":
    manage, settings, pin = app + "Features/Manage/ManageSupport.swift", app + "Features/Manage/SettingsView.swift", app + "Features/Parental/PinGate.swift"
    parts = [(app + "UI/Studio/StudioCards.swift", ["struct WholeWords"]),
             (manage, ["extension WholeWords", "struct IconColumn", "struct SettingsRowStack", "struct UsualLines", "struct SettingsIcon", "struct SettingsRowText", "struct AccentButtonStyle"]),
             (settings, ["struct SettingsLinkLabel", "struct SettingsStudioSymbol", "struct SettingsStudioLabel", "struct SettingLabel", "struct SettingToggle"]),
             (app + "UI/Studio/StudioControls.swift", ["struct StudioToggleStyle", "struct StudioToggles", "private struct LookToggleStyle"]),
             (pin, ["struct PinPage", "struct PinTitle", "struct PinButtonName"]),
             (app + "Features/Downloads/DownloadsView.swift", ["struct DownloadDetailLines"])]
    print("import SwiftUI\n" + "\n".join(block(file, start) for file, starts in parts for start in starts)
          .replace("verticalSizeClass", "testHeight").replace(".scrollIndicatorsFlash(onAppear: true)", ""))
    # Older code has the system's own choices, and one layout for every switch.
    new = any("struct SettingPicker<" in r for r in lines(settings))
    print("\n".join([block(settings, "struct SettingPicker<"), block(settings, "extension SettingPicker"), block(settings, "struct SettingPickerTitle"), block(app + "UI/Studio/StudioControls.swift", "private struct LookToggle:")])
          if new else "typealias SettingPicker = Picker")
    print("extension EnvironmentValues { @Entry var isSettingsRow = false }")
    for name, file in [("ServerRow", "OwnServers/OwnServersView.swift"), ("YearRow", "Manage/YearInReviewView.swift")]:
        print(f"""struct {name}: View {{
    let title, detail: String
    @Environment(\\.dynamicTypeSize) var typeSize
    var body: some View {{ row(title, detail, "star") }}
{block(app + "Features/" + file, "private func row(")}
}}""")

elif name == "SourceRowsTests":
    picker, manage = app + "Features/Detail/StreamPickerView.swift", app + "Features/Manage/ManageSupport.swift"
    rows = "\n".join(block(picker, start) for start in ["struct StreamRow", "struct FlowBadges"])
    # In older code the rule is one line, and a row can't leave the sentence out.
    rule = next(r for r in lines(picker) if "static func childFindsNothing(" in r)
    rule = rule if rule.endswith("}") else block(picker, "static func childFindsNothing(")
    studio = next(r for r in lines(app + "UI/Studio/Studio.swift") if "static func studio(" in r)
    if not studio.endswith("}"): studio = block(app + "UI/Studio/Studio.swift", "static func studio(")
    # The drawings of the voices; older code has none.
    drawn = code + "/Shared/Languages/MainVoice.swift"
    voices = "\n".join(block(drawn, start) for start in ["extension SourceVoice.Kind", "extension SourceVoice {", "extension LanguageWish", "struct VoiceGlyph", "struct VoiceIcon"]) if os.path.exists(drawn) else ""
    why = ", saysWhy: saysWhy" if "var saysWhy" in rows else ""
    print(f"""import SwiftUI
@MainActor enum StreamPickerView {{
{rule}
}}
@MainActor func childsRow(_ s: ScoredStream, saysWhy: Bool) -> StreamRow {{ StreamRow(stream: s, isBest: false, isResolving: false{why}) {{}} }}
{block(app + "UI/Studio/StudioCards.swift", "struct WholeWords")}
{block(app + "UI/Components.swift", "struct Badge")}
{block(manage, "struct UsualLines")}
{rows.replace(" || stream.stream.ytId != nil || stream.stream.externalUrl != nil", "").replace(" || s.ytId != nil || s.externalUrl != nil", "")}
struct DownloadRow: View {{
    let title, detail: String
    var size: String?
    @Environment(\\.dynamicTypeSize) var typeSize
    var body: some View {{ label(title, detail, size, busy: false) }}
{block(app + "Features/Downloads/DownloadSheet.swift", "private func label(")}
}}
extension Studio {{
{block(app + "UI/Studio/Studio.swift", "static func points(")}
{next(r for r in lines(app + "UI/Studio/Studio.swift") if "static func steadyPoints(" in r)}
}}
extension Font {{
{studio}
{next(r for r in lines(app + "UI/Studio/Studio.swift") if "static func steady(" in r)}
}}
{voices}""")

elif name == "PlayerPanelRowTests":
    parts = app + "Player/PlayerComponents.swift"
    print("import SwiftUI\n" + block(app + "UI/Studio/StudioCards.swift", "struct WholeWords") + "\n"
          + "\n".join(block(parts, start) for start in ["enum PlayerPanelText", "struct PlayerPanelRow", "extension PlayerPanelRow", "extension Font"]))

elif name == "SportsTextTests":
    # The parts of the Sports pages with a name beside something else, over the app's real models.
    sports = app + "Features/Sports/"
    taken = {
        "SportsFightViews.swift": ["struct SportsFightNightRow", "private struct SportsBoutRow", "private struct SportsBigEventCard"],
        "SportsEsportsView.swift": ["struct SportsEsportsRow", "struct SportsEsportsForm", "struct SportsEsportsTeamTile", "struct SportsEsportsFollowTile", "struct SportsEsportsRankRow"],
        "SportsHomeRows.swift": ["struct SportsTeamTile", "private struct SportsClipCard"],
        "SportsMatchView.swift": ["struct SportsMatchHeader", "struct SportsInjuryRows", "struct SportsFieldBoard", "struct SportsLeadersBlock"],
        "SportsMatchTabs.swift": ["struct SportsNumbersTable", "struct SportsPlaysSection"],
        "SportsView.swift": ["struct SportsHeroCard", "struct SportsTeamBubble"],
        "SportsTeamView.swift": ["struct SportsTeamRow"],
        "SportsLeagueFeedViews.swift": ["private struct SportsHockeyBlock"],
        "SportsSkatingView.swift": ["struct SportsSkatingRow"],
        "SportsGameExtras.swift": ["struct SportsSwingList"],
    }
    views = "\n".join(block(sports + file, start) for file, starts in taken.items() for start in starts)
    # The older pages wrote these two in place.
    team, fights = sports + "SportsTeamView.swift", sports + "SportsFightViews.swift"
    if "struct SportsRecords: View {" in lines(team): views += "\n" + block(team, "struct SportsRecords")
    else: views += "\nstruct SportsRecords: View { let records: [SportsStatPair]; var body: some View { if Studio.on {\n" + block(team, "HStack(alignment: .top, spacing: 24)") + "\n} else {\n" + block(team, "HStack(spacing: 22)") + "\n} } }"
    if "struct SportsFightTitle: View {" in lines(fights): views += "\n" + block(fights, "struct SportsFightTitle")
    else: views += "\nstruct SportsFightTitle: View { let text: String; var body: some View { " + next(r.strip() for r in lines(fights) if r.strip().startswith("Text(game.context?.name ?? game.title).font(Studio.on")).replace("game.context?.name ?? game.title", "text") + " } }"
    # Which leagues don't answer, and on how many of the pages that stands: Sports in both looks, and Schedule. Older pages don't say it.
    scores = sports + "SportsView.swift"
    tells = any(r.startswith("struct SportsSilentNote") for r in lines(scores))
    views += "\n" + (block(scores, "struct SportsSilentNote") if tells else "struct SportsSilentNote: View { var body: some View { EmptyView() } }")
    told = sum("{ SportsSilentNote() }" in r for f in ["SportsView.swift", "SportsScheduleView.swift"] for r in lines(sports + f))
    views += f"\nextension SportsSilentNote {{ static let pages = {told} }}"
    date = next(r.strip() for r in lines(fights) if r.strip().startswith("if let start = first.start"))
    views += "\nstruct FightDate: View { let first: SportsGame; var body: some View { VStack { " + date + " } } }"
    skating = sports + "SportsSkatingView.swift"
    if any(r.startswith("private struct SportsPillAndName") for r in lines(skating)): views += "\n" + block(skating, "private struct SportsPillAndName")
    pages = sports + "SportsEsportsPages.swift"
    match = "struct SportsEsportsMatchView"
    parts = [("", "private func studioHeader("), ("", "private func header("), ("@ViewBuilder ", "private func duel("), ("", "private func side("), ("", "private func info(")]
    here = open(pages, encoding="utf-8").read()
    top = "\n".join(before + block(pages, start, match).strip() for before, start in parts if start in here)
    cards = app + "UI/Studio/StudioCards.swift"
    components = open(sports + "SportsComponents.swift", encoding="utf-8").read()
    where, menu = components.index("    @MainActor @ViewBuilder\n    var destination"), components.index("struct SportsGameMenu: View {")
    components = components[:where] + "}\n" + components[components.index("\n}\n", where) + 3:menu] + "struct SportsGameMenu: View { let game: SportsGame; var body: some View { EmptyView() } }\n" + components[components.index("\n}\n", menu) + 3:]
    whole = block(cards, "struct WholeWords").replace(".frame(idealWidth: word * scale)", ".frame(idealWidth: word * scale).background(Canvas { _, _ in Drawn.sizes[text] = points * scale })")
    print("import Charts\n" + components + "\n" + views + "\n" + whole + "\n" + block(cards, "struct SameWordSize") + "\n" + block(cards, "struct StudioRoom<") + "\n" + next(r for r in lines(cards) if r.startswith("struct StudioRoomLines")) + f"""
struct EsportsTop: View {{
    let match: SportsEsportsMatch, spoils = true, store = SportsEsportsStore.shared
    @Environment(\\.dynamicTypeSize) var typeSize
    var isTall: Bool {{ typeSize.isAccessibilitySize }}
    var body: some View {{ if Studio.on {{ studioHeader(match) }} else {{ header(match) }} }}
{top}
}}""")

elif name == "SportsButtonsTests":
    controls, team = app + "UI/Studio/StudioControls.swift", app + "Features/Sports/SportsEsportsPages.swift"
    parts = ["struct StudioPillStyle", "struct ButtonRow", "private struct NarrowestFit", "struct PillLabel", "private struct LeastWidth", "private struct StudioPillLabel", "extension ButtonStyle where Self == StudioPillStyle"]
    done = block(app + "Features/Sports/SportsSetupView.swift", "private func studioDone(")
    show = 'Button("Show everything") { favorites.showEverything(); onDone() }'
    assert show in done
    print("import SwiftUI\n" + block(app + "UI/Studio/StudioCards.swift", "struct WholeWords") + "\n" + "\n".join(block(controls, p) for p in parts) + f"""
extension SetupBar {{
{done.replace(show, "Button {} label: { MeasuredWords() }")}
}}
struct TeamButtons: View {{
    let on: Bool
    var body: some View {{
{block(team, "ButtonRow(mayWrap: true) {", "    private func studioHeader").replace("store.toggle(team); Haptics.success()", "")}
    }}
}}""")

elif name == "UpdateInBetweenTests":
    shared = code + "/Shared/ForeignAddons/ForeignFormats.swift"
    manga, foreign = app + "Core/Manga/Extensions/MangaExtensionStore.swift", app + "Core/ForeignAddons/ForeignAddons.swift"
    tv = code + "/tvOS/HarborTV/Services/"
    tv_manga, tv_foreign = tv + "Manga/Extensions/MangaExtensions.swift", tv + "ForeignAddons/ForeignAddons.swift"
    print(f"""import Foundation
{block(shared, "enum DownloadedPlace")}
{block(manga, "struct MangaExtensionManifest")}
extension MangaExtensionStore {{
{block(manga, "struct Installed")}
{block(manga, "func install(")}
}}
extension ForeignAddons {{
{block(foreign, "func add(")}
{block(foreign, "func keep(")}
{block(foreign, "func update(")}
}}
extension TVManga {{
{block(tv_manga, "private nonisolated static func fetch(")}
{block(tv_manga, "static func install(")}
}}
extension TVForeign {{
{block(tv_foreign, "static func add(")}
{block(tv_foreign, "static func update(")}
}}""")

elif name == "ServerKeyBackupTests":
    snapshot = block(app + "Features/Manage/SettingsData.swift", "struct SettingsSnapshot")
    # The settings it copies, each with its type and something in it.
    plain = {"Bool": "false", "Int": "10", "Double": "1", "String": '""', "[String]": "[]", "[StreamCustomFilter]": "[]", "AccentPreset": ".amber", "QualityCap": ".any", "MainVoice": "MainVoice.allCases[0]"}
    held = [r.strip()[4:-1].split(": ") for r in snapshot.split("\n") if r.startswith("    var ") and r.endswith("?")]
    fields = "\n".join(f"    var {one}: {kind} = {plain[kind]}" for names, kind in held for one in names.split(", "))
    base = block(app + "Core/Settings.swift", "var streamingServerBase: String?")
    # The address as the app keeps it, with what follows from a new one.
    settings = lines(app + "Core/Settings.swift")
    if any("var streamingServerNeedsKey" in r for r in settings):
        own = block(app + "Core/Settings.swift", "var streamingServerURL: String").replace("String {", 'String = "" {', 1).replace('d.set(streamingServerURL, forKey: "streamingServerURL")', "")
        fields = fields.replace('    var streamingServerURL: String = ""', own + "\n    var streamingServerNeedsKey = false")
    section = block(app + "Features/Manage/SettingsPlayback.swift", "struct StreamingServerSection")
    for gone in [".keyboardType(.URL)", ".textInputAutocapitalization(.never)", ".keepsCursorInView(settings.streamingServerURL)"]: section = section.replace(gone, "")
    # No font here follows the text size.
    section = section.replace(".font(.callout.monospaced())", ".font(.system(size: 16 * TextScale.now, design: .monospaced))").replace(".font(.callout)", ".font(.system(size: 16 * TextScale.now))").replace("usual: .callout)", "usual: .system(size: 16 * TextScale.now))")
    status = block(app + "Features/Manage/ManageSupport.swift", "struct StatusLine").replace(".font(.footnote)", ".font(.system(size: 13 * TextScale.now))")
    # An older page has its words straight in the button.
    words = "\n".join([block(app + "UI/Studio/StudioCards.swift", "struct WholeWords"), block(app + "Features/Manage/ManageSupport.swift", "extension WholeWords"), block(app + "Features/Manage/ManageSupport.swift", "struct SettingsHeader")])
    if "chosenLanguages" in snapshot: fields += "\n    var chosenLanguages: [String]?"
    if "ThemeStore" in snapshot: words += "\n@MainActor final class ThemeStore { static let shared = ThemeStore(); var accentIsOverridden = false; func restoreAccent(_ accent: AccentPreset, wasPicked: Bool?) {} }"
    if "MainVoice?" in snapshot: words += "\nenum MainVoice: String, CaseIterable, Codable { case none, sub, dub }"
    print(f"import Observation\nimport SwiftUI\n@MainActor @Observable final class AppSettings {{\n{fields}\n{base}\n}}\n{snapshot}\n{section}\n{status}\n{words}")

elif name == "PastedLinkTests":
    rail = block(app + "Features/Manga/MangaEntryView.swift", ".task(id: query) {", "struct MangaSearchRail")
    sites = [r for r in lines(code + "/Shared/ForeignAddons/ForeignSite.swift") if r.strip().startswith(("func search(", "func channels("))]
    print(f"""import Foundation
extension AddonCatalogs {{
{block(app + "Core/AddonStore.swift", "func catalog(")}
}}
extension KidsGate {{
{block(app + "Features/Kids/KidsGate.swift", "static func search(")}
}}
extension Comics {{
{block(app + "Core/Manga/Comics.swift", "static func search(")}
}}
extension MangaCatalog {{
{block(app + "Core/Manga/MangaCatalog.swift", "static func search(")}
}}
extension AniListStore {{
{block(app + "Core/Trackers/AniListStore.swift", "func search(")}
}}
extension MangaSourcePage {{
{block(app + "Features/Manga/MangaView.swift", "func reload(")}
}}
extension OtherSource {{
    func ask() async {{
{inside(rail)}
    }}
}}
extension BookLibrary {{
{block(app + "Features/Books/BooksView.swift", "private static func find(")}
}}
extension MediaServerClient {{
{block(app + "Core/MediaServers/MediaServerClient.swift", "func items(in")}
}}
extension AudiobookshelfClient {{
{block(app + "Core/OwnServers/AudiobookshelfClient.swift", "func search(")}
}}
extension CommunityAddonsAPI {{
{block(app + "Features/Community/CommunityAddonsAPI.swift", "static func list(")}
}}
extension ForeignSiteRunner {{
{chr(10).join(sites)}
}}
extension SportsESPNClient {{
{block(code + "/Shared/Sports/SportsProfiles.swift", "func search(")}
}}""")
